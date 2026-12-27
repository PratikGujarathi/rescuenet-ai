import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  CloudRain,
  ExternalLink,
  Info,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Thermometer,
  Waves,
  Wind,
} from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { IndiaLocationSelector } from '../components/location/IndiaLocationSelector';
import { useAuth } from '../contexts/AuthContext';
import {
  EMPTY_INDIA_LOCATION,
  getIndianCityCoords,
  type IndiaLocationValue,
} from '../lib/indiaLocations';
import {
  buildCompactExplainPayload,
  fetchAlertsSummary,
  fetchEarlyWarningAlerts,
  filterAndSortActiveAlerts,
  getCurrentSafetyLevel,
  getHighestImdLevel,
  loadLastAlertLocation,
  OPEN_METEO_URL,
  resolveSelectedCity,
  SACHET_URL,
  saveLastAlertLocation,
  type EarlyWarningResponse,
  type ImdRainLevel,
} from '../lib/alertsService';
import {
  isEligibleForPublicPin,
  subscribePublicPins,
  type PublicPin,
} from '../lib/publicPinService';

function formatAlertDate(raw: string | null, lang: string): string | null {
  if (!raw) {
    return null;
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return raw;
  }
  try {
    return new Intl.DateTimeFormat(lang === 'hi' ? 'hi-IN' : lang === 'gu' ? 'gu-IN' : 'en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(parsed);
  } catch {
    return raw;
  }
}

function formatForecastDay(rawDate: string, lang: string): string {
  const parsed = new Date(`${rawDate}T00:00:00+05:30`);
  if (Number.isNaN(parsed.getTime())) {
    return rawDate;
  }
  try {
    return new Intl.DateTimeFormat(lang === 'hi' ? 'hi-IN' : lang === 'gu' ? 'gu-IN' : 'en-IN', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }).format(parsed);
  } catch {
    return rawDate;
  }
}

function getSeverityBadgeClass(severity: string | null): string {
  const norm = (severity ?? '').toLowerCase();
  if (norm === 'extreme') {
    return 'bg-red-100 text-red-900 border-red-300';
  }
  if (norm === 'severe') {
    return 'bg-orange-100 text-orange-900 border-orange-300';
  }
  if (norm === 'moderate') {
    return 'bg-amber-100 text-amber-900 border-amber-300';
  }
  return 'bg-slate-100 text-slate-800 border-slate-300';
}

function getImdBadgeClass(level: ImdRainLevel): string {
  switch (level) {
    case 'extremely_heavy':
      return 'bg-red-100 text-red-900 border-red-300';
    case 'very_heavy':
      return 'bg-orange-100 text-orange-900 border-orange-300';
    case 'heavy':
      return 'bg-amber-100 text-amber-900 border-amber-300';
    case 'light_moderate':
      return 'bg-blue-50 text-blue-900 border-blue-200';
    default:
      return 'bg-emerald-50 text-emerald-900 border-emerald-200';
  }
}

export function AlertsPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();

  const [location, setLocation] = useState<IndiaLocationValue>(
    () => loadLastAlertLocation() ?? EMPTY_INDIA_LOCATION
  );
  const [data, setData] = useState<EarlyWarningResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [publicPins, setPublicPins] = useState<PublicPin[]>([]);
  const [pinsError, setPinsError] = useState(false);

  const [explainLoading, setExplainLoading] = useState(false);
  const [explainResult, setExplainResult] = useState<{
    text: string;
    source: 'ai' | 'template';
    errorCode?: string;
  } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const abortRef = useRef<AbortController | null>(null);
  const explainAbortRef = useRef<AbortController | null>(null);

  const selectedCity = resolveSelectedCity(location);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const unsubscribe = subscribePublicPins(
      (items) => {
        setPinsError(false);
        setPublicPins(items);
      },
      () => {
        setPinsError(true);
      }
    );
    return () => unsubscribe();
  }, []);

  const handleLocationChange = (next: IndiaLocationValue) => {
    setLocation(next);
    saveLastAlertLocation(next);
    setExplainResult(null);
  };

  const loadAlerts = useCallback(
    async (target: IndiaLocationValue) => {
      if (!user || !target.stateName.trim()) {
        setData(null);
        setFetchError(null);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      setFetchError(null);
      setExplainResult(null);

      try {
        const cityName = resolveSelectedCity(target);
        let coords: { lat: number; lng: number } | null = null;
        if (cityName && !target.isOtherCity) {
          coords = await getIndianCityCoords(target.stateCode, target.stateName, cityName);
        }

        const idToken = await user.getIdToken();
        if (controller.signal.aborted) {
          return;
        }

        const result = await fetchEarlyWarningAlerts(
          idToken,
          {
            state: target.stateName,
            city: cityName || undefined,
            lat: coords?.lat,
            lng: coords?.lng,
          },
          controller.signal
        );

        if (!controller.signal.aborted) {
          setNowMs(Date.now());
          setData(result);
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return;
        }
        const code = error instanceof Error ? error.message : 'REQUEST_FAILED';
        if (!controller.signal.aborted) {
          setFetchError(code);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [user]
  );

  useEffect(() => {
    if (!location.stateName.trim()) {
      setData(null);
      setFetchError(null);
      return;
    }
    const timer = setTimeout(() => {
      void loadAlerts(location);
    }, location.isOtherCity ? 450 : 0);

    return () => clearTimeout(timer);
  }, [location, loadAlerts]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      explainAbortRef.current?.abort();
    };
  }, []);

  const activeOfficialAlerts = useMemo(() => {
    if (!data || data.official.status !== 'ok') {
      return [];
    }
    return filterAndSortActiveAlerts(data.official.alerts, nowMs);
  }, [data, nowMs]);

  const recentIncidentsCount = useMemo(() => {
    if (!location.stateName.trim()) {
      return 0;
    }
    const stateLower = location.stateName.trim().toLowerCase();
    const cityLower = selectedCity.toLowerCase();
    return publicPins.filter((pin) => {
      if (!isEligibleForPublicPin(pin.status, pin.updatedAt, nowMs)) {
        return false;
      }
      if (pin.stateName.trim().toLowerCase() !== stateLower) {
        return false;
      }
      if (cityLower && pin.city.trim().toLowerCase() !== cityLower) {
        return false;
      }
      return true;
    }).length;
  }, [publicPins, location.stateName, selectedCity, nowMs]);

  const highestImdLevel: ImdRainLevel = useMemo(() => {
    if (!data || data.forecast.status !== 'ok') {
      return 'none';
    }
    return getHighestImdLevel(data.forecast.days);
  }, [data]);

  const safetyLevel = useMemo(() => {
    if (!data) {
      return 'normal';
    }
    return getCurrentSafetyLevel(data.official.status, activeOfficialAlerts.length, highestImdLevel);
  }, [data, activeOfficialAlerts.length, highestImdLevel]);

  const safetyTips = useMemo(() => {
    const raw = t(`alerts.safetyTips.${safetyLevel}`, { returnObjects: true });
    return Array.isArray(raw) ? raw.map(String) : [];
  }, [t, safetyLevel]);

  const locationDisplay = selectedCity
    ? `${selectedCity}, ${location.stateName}`
    : location.stateName;

  const buildTemplateSummary = useCallback(
    (sourceData: EarlyWarningResponse, activeAlerts: typeof activeOfficialAlerts): string => {
      const parts: string[] = [];
      const placeLabel = sourceData.location.city
        ? `${sourceData.location.city}, ${sourceData.location.state}`
        : sourceData.location.state;

      if (sourceData.official.status === 'unavailable') {
        parts.push(t('alerts.template.officialUnavailable', { place: placeLabel }));
      } else if (activeAlerts.length > 0) {
        const top = activeAlerts[0];
        parts.push(
          t('alerts.template.officialActive', {
            count: activeAlerts.length,
            place: placeLabel,
            top: top.title.slice(0, 140),
            severity: top.severity || t('categories.other'),
          })
        );
      } else {
        parts.push(t('alerts.template.officialNone', { place: placeLabel }));
      }

      if (sourceData.forecast.status === 'ok' && sourceData.forecast.days.length > 0) {
        const peakDay = sourceData.forecast.days.reduce((best, cur) =>
          cur.rainMm > best.rainMm ? cur : best
        );
        parts.push(
          t('alerts.template.forecastPeak', {
            rain: peakDay.rainMm.toFixed(1),
            level: t(`alerts.imd.${peakDay.imdLevel}`),
          })
        );
      } else {
        parts.push(t('alerts.template.forecastUnavailable'));
      }

      if (sourceData.river.status === 'ok' && sourceData.river.trend) {
        parts.push(
          t('alerts.template.riverEstimate', {
            trend: t(`alerts.riverTrend.${sourceData.river.trend}`),
          })
        );
      }

      if (!pinsError) {
        parts.push(t('alerts.template.incidentsCount', { count: recentIncidentsCount }));
      }

      return parts.join(' ');
    },
    [t, pinsError, recentIncidentsCount]
  );

  const handleExplainSimply = async () => {
    if (!user || !data) {
      return;
    }
    explainAbortRef.current?.abort();
    const controller = new AbortController();
    explainAbortRef.current = controller;

    // Re-filter right before sending so stale cached alerts are never summarized
    const freshActive =
      data.official.status === 'ok'
        ? filterAndSortActiveAlerts(data.official.alerts, Date.now())
        : [];

    setExplainLoading(true);
    setExplainResult(null);

    try {
      const idToken = await user.getIdToken();
      const payload = buildCompactExplainPayload({
        language: i18n.language,
        data,
        activeAlerts: freshActive,
        recentIncidentsCount,
      });
      const response = await fetchAlertsSummary(idToken, payload, controller.signal);
      if (!controller.signal.aborted) {
        setExplainResult({ text: response.summary, source: 'ai' });
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError' && controller.signal.aborted) {
        return;
      }
      if (!controller.signal.aborted) {
        const errorCode = error instanceof Error ? error.message : 'GEMINI_ERROR';
        setExplainResult({
          text: buildTemplateSummary(data, freshActive),
          source: 'template',
          errorCode,
        });
      }
    } finally {
      if (!controller.signal.aborted) {
        setExplainLoading(false);
      }
    }
  };

  const updatedLabel = data ? formatAlertDate(data.updatedAt, i18n.language) : null;

  return (
    <div className="space-y-6">
      <PageHeader title={t('alerts.title')} subtitle={t('alerts.subtitle')} />

      {/* Location selector & Refresh bar */}
      <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 space-y-4">
        <IndiaLocationSelector value={location} onChange={handleLocationChange} />

        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs sm:text-sm text-slate-600">
            <MapPin className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
            {location.stateName ? (
              <span>
                <span className="font-medium text-slate-900">{locationDisplay}</span>
                {updatedLabel ? ` · ${t('alerts.lastUpdated', { time: updatedLabel })}` : ''}
              </span>
            ) : (
              <span>{t('alerts.selectPrompt')}</span>
            )}
          </div>

          {location.stateName && (
            <button
              type="button"
              onClick={() => void loadAlerts(location)}
              disabled={loading}
              className="inline-flex items-center gap-2 min-h-[40px] px-4 py-2 text-sm font-medium text-navy-900 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 border border-slate-200 rounded-lg transition-colors whitespace-nowrap"
            >
              <RefreshCw
                className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{loading ? t('alerts.loading') : t('alerts.refresh')}</span>
            </button>
          )}
        </div>
      </section>

      {!location.stateName && (
        <section className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
          <AlertTriangle className="w-10 h-10 text-slate-400 mx-auto mb-3" aria-hidden="true" />
          <h2 className="text-base font-semibold text-slate-900">{t('alerts.emptySelectTitle')}</h2>
          <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
            {t('alerts.emptySelectBody')}
          </p>
        </section>
      )}

      {location.stateName && loading && !data && (
        <section className="bg-white border border-slate-200 rounded-2xl p-10 text-center">
          <Loader2 className="w-7 h-7 text-navy-800 animate-spin mx-auto mb-3" aria-hidden="true" />
          <p className="text-sm text-slate-600">{t('alerts.loadingData')}</p>
        </section>
      )}

      {location.stateName && fetchError && !loading && (
        <section
          role="alert"
          className="bg-red-50 border border-red-200 rounded-2xl p-5 space-y-3"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <h2 className="text-sm sm:text-base font-semibold text-red-900">
                {t('alerts.officialUnavailableTitle')}
              </h2>
              <p className="text-sm text-red-800">{t('alerts.officialUnavailableBody')}</p>
              <p className="text-xs text-red-700">
                {t('analysis.errorCodeLabel', { code: fetchError })}
              </p>
            </div>
          </div>
          <a
            href={SACHET_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-red-700 hover:bg-red-800 rounded-lg transition-colors"
          >
            <span>{t('alerts.visitSachet')}</span>
            <ExternalLink className="w-4 h-4" aria-hidden="true" />
          </a>
        </section>
      )}

      {location.stateName && data && (
        <div className="space-y-6">
          {/* Quick summary strip: Recent incidents + Explain simply */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-slate-500">
                  {selectedCity
                    ? t('alerts.recentIncidentsCityTitle')
                    : t('alerts.recentIncidentsStateTitle')}
                </p>
                <p className="mt-1 text-3xl font-bold text-slate-900 tabular-nums">
                  {pinsError ? '—' : recentIncidentsCount}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  {t('alerts.recentIncidentsNote', { place: locationDisplay })}
                </p>
              </div>
              <Link
                to="/live-map"
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-navy-900 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0 transition-colors"
              >
                <span>{t('alerts.viewLiveMap')}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>

            <div className="md:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-navy-800" aria-hidden="true" />
                    <span>{t('alerts.explainTitle')}</span>
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-600">{t('alerts.explainSubtitle')}</p>
                </div>

                <button
                  type="button"
                  onClick={() => void handleExplainSimply()}
                  disabled={explainLoading}
                  className="inline-flex items-center gap-2 min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                >
                  {explainLoading ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-4 h-4" aria-hidden="true" />
                  )}
                  <span>
                    {explainLoading ? t('alerts.explaining') : t('alerts.explainButton')}
                  </span>
                </button>
              </div>

              {explainResult && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                        explainResult.source === 'ai'
                          ? 'bg-blue-50 text-blue-900 border-blue-200'
                          : 'bg-amber-50 text-amber-900 border-amber-200'
                      }`}
                    >
                      {explainResult.source === 'ai'
                        ? t('alerts.aiBadge')
                        : t('alerts.templateBadge')}
                    </span>
                    {explainResult.errorCode && (
                      <span className="text-[11px] text-slate-500">
                        {t('analysis.errorCodeLabel', { code: explainResult.errorCode })}
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-slate-800 leading-relaxed">{explainResult.text}</p>
                </div>
              )}
            </div>
          </div>

          {/* Section 1: Official alerts */}
          <section
            aria-labelledby="official-alerts-heading"
            className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2
                  id="official-alerts-heading"
                  className="text-lg font-bold text-slate-900 flex items-center gap-2"
                >
                  <ShieldAlert className="w-5 h-5 text-red-700 shrink-0" aria-hidden="true" />
                  <span>{t('alerts.officialSectionTitle')}</span>
                </h2>
                <p className="mt-1 text-xs sm:text-sm text-slate-600">
                  {t('alerts.officialSectionNote')}
                </p>
              </div>
              <a
                href={data.sources.sachetUrl || SACHET_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-navy-800 hover:underline whitespace-nowrap"
              >
                <span>NDMA SACHET</span>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            </div>

            {data.official.status === 'unavailable' ? (
              <div
                role="alert"
                className="rounded-xl bg-amber-50 border border-amber-300 p-4 sm:p-5 space-y-3"
              >
                <div className="flex items-start gap-3">
                  <AlertTriangle
                    className="w-5 h-5 text-amber-700 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-amber-950">
                      {t('alerts.officialUnavailableTitle')}
                    </p>
                    <p className="text-sm text-amber-900">
                      {t('alerts.officialUnavailableBody')}
                    </p>
                  </div>
                </div>
                <a
                  href={SACHET_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-amber-800 hover:bg-amber-900 rounded-lg transition-colors"
                >
                  <span>{t('alerts.visitSachet')}</span>
                  <ExternalLink className="w-4 h-4" aria-hidden="true" />
                </a>
              </div>
            ) : activeOfficialAlerts.length === 0 ? (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 flex items-start gap-3">
                <CheckCircle2
                  className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="text-sm text-emerald-900">
                  <p className="font-semibold">{t('alerts.officialNoneTitle')}</p>
                  <p className="mt-0.5 text-emerald-800">
                    {t('alerts.officialNoneBody', { place: locationDisplay })}
                  </p>
                </div>
              </div>
            ) : (
              <ul className="space-y-3">
                {activeOfficialAlerts.map((alert) => {
                  const formattedTime = formatAlertDate(alert.time, i18n.language);
                  const formattedExpires = formatAlertDate(alert.expires, i18n.language);
                  return (
                    <li
                      key={alert.id}
                      className="rounded-xl border border-red-200 bg-red-50/40 p-4 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <h3 className="text-sm sm:text-base font-semibold text-slate-900 leading-snug">
                          {alert.title}
                        </h3>
                        {alert.severity && (
                          <span
                            className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold border whitespace-nowrap ${getSeverityBadgeClass(alert.severity)}`}
                          >
                            {t('alerts.severityLabel')}: {alert.severity}
                          </span>
                        )}
                      </div>

                      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs sm:text-sm text-slate-700">
                        {alert.area && (
                          <div>
                            <dt className="inline font-medium text-slate-900">
                              {t('alerts.areaLabel')}:{' '}
                            </dt>
                            <dd className="inline">{alert.area}</dd>
                          </div>
                        )}
                        {formattedTime && (
                          <div>
                            <dt className="inline font-medium text-slate-900">
                              {t('alerts.timeLabel')}:{' '}
                            </dt>
                            <dd className="inline">{formattedTime}</dd>
                          </div>
                        )}
                        {alert.sender && (
                          <div>
                            <dt className="inline font-medium text-slate-900">
                              {t('alerts.issuerLabel')}:{' '}
                            </dt>
                            <dd className="inline">{alert.sender}</dd>
                          </div>
                        )}
                        {formattedExpires && (
                          <div>
                            <dt className="inline font-medium text-slate-900">
                              {t('alerts.expiresLabel')}:{' '}
                            </dt>
                            <dd className="inline">{formattedExpires}</dd>
                          </div>
                        )}
                      </dl>

                      <div>
                        <a
                          href={alert.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-red-800 hover:text-red-900 hover:underline"
                        >
                          <span>{t('alerts.sourceLink')}</span>
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        </a>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Section 2: Forecast indication (not an official warning) */}
          <section
            aria-labelledby="forecast-heading"
            className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4"
          >
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2
                  id="forecast-heading"
                  className="text-lg font-bold text-slate-900 flex items-center gap-2"
                >
                  <CloudRain className="w-5 h-5 text-blue-700 shrink-0" aria-hidden="true" />
                  <span>{t('alerts.forecastSectionTitle')}</span>
                </h2>
              </div>

              <p className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
                <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t('alerts.forecastDisclaimer')}</span>
              </p>

              <p className="text-xs text-slate-600">{t('alerts.imdLegend')}</p>
            </div>

            {!data.location.hasCoords ? (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-sm text-slate-700">
                {t('alerts.forecastSelectCityHint')}
              </div>
            ) : data.forecast.status === 'unavailable' ? (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-sm text-slate-700">
                {t('alerts.forecastUnavailable')}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {data.forecast.days.map((day) => (
                  <article
                    key={day.date}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-semibold text-slate-900">
                        {formatForecastDay(day.date, i18n.language)}
                      </h3>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold border whitespace-nowrap ${getImdBadgeClass(day.imdLevel)}`}
                      >
                        {t(`alerts.imd.${day.imdLevel}`)}
                      </span>
                    </div>

                    <div className="space-y-2 text-sm text-slate-700">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-slate-600">
                          <CloudRain className="w-4 h-4 text-blue-600" aria-hidden="true" />
                          <span>{t('alerts.rainLabel')}</span>
                        </span>
                        <span className="font-semibold text-slate-900 tabular-nums">
                          {day.rainMm.toFixed(1)} mm
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-slate-600">
                          <Wind className="w-4 h-4 text-slate-500" aria-hidden="true" />
                          <span>{t('alerts.windLabel')}</span>
                        </span>
                        <span className="font-semibold text-slate-900 tabular-nums">
                          {day.windKmh.toFixed(1)} km/h
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-slate-600">
                          <Thermometer className="w-4 h-4 text-orange-600" aria-hidden="true" />
                          <span>{t('alerts.tempLabel')}</span>
                        </span>
                        <span className="font-semibold text-slate-900 tabular-nums">
                          {day.tempMinC.toFixed(0)}° / {day.tempMaxC.toFixed(0)}°C
                        </span>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* River trend estimate + Safety tips */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <section
              aria-labelledby="river-heading"
              className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-3"
            >
              <h2
                id="river-heading"
                className="text-lg font-bold text-slate-900 flex items-center gap-2"
              >
                <Waves className="w-5 h-5 text-blue-700 shrink-0" aria-hidden="true" />
                <span>{t('alerts.riverTitle')}</span>
              </h2>
              <p className="text-xs sm:text-sm text-slate-600">{t('alerts.riverEstimateNote')}</p>

              {!data.location.hasCoords ? (
                <p className="text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded-xl p-4">
                  {t('alerts.forecastSelectCityHint')}
                </p>
              ) : data.river.status === 'ok' && data.river.trend ? (
                <div
                  className={`rounded-xl border p-4 flex items-center gap-3 ${
                    data.river.trend === 'rising'
                      ? 'bg-orange-50 border-orange-200 text-orange-950'
                      : data.river.trend === 'falling'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                        : 'bg-blue-50 border-blue-200 text-blue-950'
                  }`}
                >
                  {data.river.trend === 'rising' ? (
                    <ArrowUpRight className="w-6 h-6 text-orange-700 shrink-0" aria-hidden="true" />
                  ) : data.river.trend === 'falling' ? (
                    <ArrowDownRight
                      className="w-6 h-6 text-emerald-700 shrink-0"
                      aria-hidden="true"
                    />
                  ) : (
                    <ArrowRight className="w-6 h-6 text-blue-700 shrink-0" aria-hidden="true" />
                  )}
                  <div>
                    <p className="text-base font-bold">
                      {t(`alerts.riverTrend.${data.river.trend}`)}
                    </p>
                    <p className="text-xs opacity-90">{t('alerts.riverEstimateTag')}</p>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-xl p-4">
                  {data.river.status === 'unavailable'
                    ? t('alerts.riverUnavailable')
                    : t('alerts.riverNoData')}
                </p>
              )}
            </section>

            <section
              aria-labelledby="safety-tips-heading"
              className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="safety-tips-heading" className="text-lg font-bold text-slate-900">
                  {t('alerts.safetyTipsTitle')}
                </h2>
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold bg-slate-100 text-slate-800 border border-slate-200">
                  {t(`alerts.safetyLevelLabel.${safetyLevel}`)}
                </span>
              </div>

              <ul className="space-y-2 text-sm text-slate-700 list-disc pl-5">
                {safetyTips.map((tip, idx) => (
                  <li key={idx} className="leading-relaxed">
                    {tip}
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      )}

      {/* Required credits */}
      <footer className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
        <span>
          {t('alerts.creditsPrefix')}{' '}
          <a
            href={SACHET_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-navy-800 hover:underline"
          >
            NDMA SACHET
          </a>
          {' · '}
          <a
            href={OPEN_METEO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-navy-800 hover:underline"
          >
            {t('alerts.openMeteoCredit')}
          </a>
        </span>
        {updatedLabel && <span>{t('alerts.lastUpdated', { time: updatedLabel })}</span>}
      </footer>
    </div>
  );
}
