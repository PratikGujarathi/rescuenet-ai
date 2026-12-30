import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertOctagon,
  AlertTriangle,
  Building2,
  ChevronDown,
  CloudRain,
  Clock,
  Info,
  Loader2,
  MapPin,
  Minus,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../../contexts/AuthContext';
import { getResourceTypeIcon } from '../../lib/domainIcons';
import type { EmergencyRequest } from '../../lib/requestService';
import type { ReliefResource } from '../../lib/resourceService';
import type { ReliefShelter } from '../../lib/shelterService';
import type { UserProfile } from '../../lib/userService';
import {
  fetchEarlyWarningAlerts,
  getHighestImdLevel,
  type ImdRainLevel,
} from '../../lib/alertsService';
import {
  buildTemplateForecastBriefing,
  calculateDemandForecast,
  getDemandTypeLabel,
  isHeavyRainRisk,
  requestForecastBriefing,
  type ForecastBriefingResult,
  type ForecastDemandType,
  type ForecastItemRow,
  type ForecastTrend,
} from '../../lib/forecasting';

interface ForecastTabProps {
  profile: UserProfile;
  requests: EmergencyRequest[];
  resources: ReliefResource[];
  shelters: ReliefShelter[];
  duplicateIds: Set<string>;
  loading: boolean;
  resourcesLoading: boolean;
  sheltersLoading: boolean;
  nowMs: number;
}

type HorizonKey = '3h' | '6h';

function DemandIcon({
  demandType,
  className = 'w-4 h-4 shrink-0',
}: {
  demandType: ForecastDemandType;
  className?: string;
}) {
  if (demandType === 'shelter_places') {
    return <Building2 className={className} aria-hidden="true" />;
  }
  const Icon = getResourceTypeIcon(demandType);
  return <Icon className={className} aria-hidden="true" />;
}

function TrendBadge({ trend, label }: { trend: ForecastTrend; label: string }) {
  if (trend === 'rising') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded px-1.5 py-0.5 whitespace-nowrap">
        <TrendingUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  if (trend === 'falling') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5 whitespace-nowrap">
        <TrendingDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5 whitespace-nowrap">
      <Minus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

interface RainRiskInfo {
  city: string;
  level: ImdRainLevel;
  peakRainMm: number;
}

export function ForecastTab({
  profile,
  requests,
  resources,
  shelters,
  duplicateIds,
  loading,
  resourcesLoading,
  sheltersLoading,
  nowMs,
}: ForecastTabProps) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();

  const [selectedCity, setSelectedCity] = useState<string>('all');
  const [horizon, setHorizon] = useState<HorizonKey>('3h');
  const [briefingLoading, setBriefingLoading] = useState(false);
  const [briefing, setBriefing] = useState<ForecastBriefingResult | null>(null);
  const [rainRisk, setRainRisk] = useState<RainRiskInfo | null>(null);
  const rainCacheRef = useRef<Map<string, RainRiskInfo | null>>(new Map());

  const summary = useMemo(
    () => calculateDemandForecast(requests, resources, shelters, duplicateIds, nowMs),
    [requests, resources, shelters, duplicateIds, nowMs]
  );

  // Also include cities from active resources/shelters so admins can filter broadly
  const cityOptions = useMemo(() => {
    const set = new Set<string>(summary.cities);
    for (const r of resources) {
      if (r.active && r.city.trim()) {
        set.add(r.city.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [summary.cities, resources]);

  useEffect(() => {
    if (selectedCity !== 'all' && !cityOptions.includes(selectedCity)) {
      setSelectedCity('all');
    }
  }, [selectedCity, cityOptions]);

  // Clear stale briefing when filter or language changes
  useEffect(() => {
    setBriefing(null);
  }, [selectedCity, i18n.language]);

  const filteredAreas = useMemo(() => {
    if (selectedCity === 'all') {
      return summary.areas;
    }
    return summary.areas.filter(
      (a) => a.city.trim().toLowerCase() === selectedCity.trim().toLowerCase()
    );
  }, [summary.areas, selectedCity]);

  const filteredWarnings = useMemo(() => {
    return summary.warnings.filter((w) => {
      if (selectedCity !== 'all' && w.city.trim().toLowerCase() !== selectedCity.trim().toLowerCase()) {
        return false;
      }
      return horizon === '3h' ? w.gap3h > 0 || w.gap6h > 0 : w.gap6h > 0;
    });
  }, [summary.warnings, selectedCity, horizon]);

  const allActionableItems = useMemo(() => {
    const list: ForecastItemRow[] = [];
    for (const area of filteredAreas) {
      if (area.hasEnoughData) {
        list.push(...area.items);
      }
    }
    return list.sort((a, b) => {
      if (b.gap3h !== a.gap3h) {
        return b.gap3h - a.gap3h;
      }
      if (b.gap6h !== a.gap6h) {
        return b.gap6h - a.gap6h;
      }
      return b.predicted6h - a.predicted6h;
    });
  }, [filteredAreas]);

  // Pick a target city/state for the heavy-rain weather check
  const rainTarget = useMemo(() => {
    const targetCity =
      selectedCity !== 'all'
        ? selectedCity
        : filteredAreas[0]?.city || profile.scopeCity || '';
    if (!targetCity) {
      return null;
    }
    const matchingArea = filteredAreas.find(
      (a) => a.city.trim().toLowerCase() === targetCity.trim().toLowerCase()
    );
    const state = matchingArea?.stateName || profile.scopeState || '';
    if (!state) {
      return null;
    }
    return {
      state,
      city: targetCity,
      lat: matchingArea?.centerLat,
      lng: matchingArea?.centerLng,
    };
  }, [selectedCity, filteredAreas, profile.scopeCity, profile.scopeState]);

  useEffect(() => {
    if (!user || !rainTarget) {
      setRainRisk(null);
      return;
    }
    const cacheKey = `${rainTarget.state.toLowerCase()}||${rainTarget.city.toLowerCase()}`;
    if (rainCacheRef.current.has(cacheKey)) {
      setRainRisk(rainCacheRef.current.get(cacheKey) ?? null);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    void user
      .getIdToken()
      .then((idToken) =>
        fetchEarlyWarningAlerts(
          idToken,
          {
            state: rainTarget.state,
            city: rainTarget.city,
            lat: rainTarget.lat,
            lng: rainTarget.lng,
          },
          controller.signal
        )
      )
      .then((resp) => {
        if (cancelled) {
          return;
        }
        if (resp.forecast.status !== 'ok' || resp.forecast.days.length === 0) {
          rainCacheRef.current.set(cacheKey, null);
          setRainRisk(null);
          return;
        }
        const highestLevel = getHighestImdLevel(resp.forecast.days);
        const peakRainMm = resp.forecast.days.reduce(
          (max, d) => (d.rainMm > max ? d.rainMm : max),
          0
        );
        const info: RainRiskInfo | null = isHeavyRainRisk(highestLevel)
          ? { city: rainTarget.city, level: highestLevel, peakRainMm: Math.round(peakRainMm) }
          : null;
        rainCacheRef.current.set(cacheKey, info);
        setRainRisk(info);
      })
      .catch(() => {
        if (!cancelled) {
          setRainRisk(null);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [user, rainTarget]);

  const chartData = useMemo(() => {
    return allActionableItems.slice(0, 8).map((item) => ({
      name: `${getDemandTypeLabel(item.demandType, t)} (${item.areaName})`,
      shortName:
        item.areaName.length > 14
          ? `${item.demandType === 'shelter_places' ? t('forecast.shelterShort') : t(`resources.types.${item.demandType}`)} · ${item.areaName.slice(0, 12)}…`
          : `${item.demandType === 'shelter_places' ? t('forecast.shelterShort') : t(`resources.types.${item.demandType}`)} · ${item.areaName}`,
      currentNeed: item.currentNeed,
      predicted: horizon === '3h' ? item.predicted3h : item.predicted6h,
      available: item.available,
    }));
  }, [allActionableItems, horizon, t]);

  const handleRequestBriefing = async () => {
    if (briefingLoading || allActionableItems.length === 0) {
      return;
    }
    setBriefingLoading(true);
    const rainLevel = rainRisk?.level ?? null;

    try {
      if (!user) {
        setBriefing({
          tips: buildTemplateForecastBriefing(allActionableItems, rainLevel, t),
          source: 'template',
          errorCode: 'AUTH_MISSING',
        });
        return;
      }

      const idToken = await user.getIdToken();
      const res = await requestForecastBriefing(
        idToken,
        i18n.language,
        allActionableItems,
        rainLevel
      );
      if (res.ok) {
        setBriefing({
          tips: res.tips,
          source: 'gemini',
        });
      } else {
        setBriefing({
          tips: buildTemplateForecastBriefing(allActionableItems, rainLevel, t),
          source: 'template',
          errorCode: res.errorCode,
        });
      }
    } catch {
      setBriefing({
        tips: buildTemplateForecastBriefing(allActionableItems, rainLevel, t),
        source: 'template',
        errorCode: 'CLIENT_ERROR',
      });
    } finally {
      setBriefingLoading(false);
    }
  };

  const formatRunOutText = (hours: number | null): string => {
    if (hours === null) {
      return '—';
    }
    if (hours === 0) {
      return t('forecast.runOutNow');
    }
    return t('forecast.runOutIn', { hours });
  };

  const isLoadingAny = loading || resourcesLoading || sheltersLoading;

  if (isLoadingAny) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 flex flex-col items-center justify-center gap-3 text-slate-600">
        <Loader2 className="w-6 h-6 animate-spin text-navy-800" aria-hidden="true" />
        <p className="text-sm">{t('requests.loading')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                {t('forecast.title')}
              </h2>
              <span className="text-[11px] font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded px-2 py-0.5">
                {t('forecast.estimateLabel')}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-slate-600">{t('forecast.subtitle')}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Horizon toggle */}
            <div
              className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-lg"
              role="group"
              aria-label={t('forecast.horizonLabel')}
            >
              <button
                type="button"
                onClick={() => setHorizon('3h')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  horizon === '3h'
                    ? 'bg-white text-navy-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('forecast.horizon3h')}
              </button>
              <button
                type="button"
                onClick={() => setHorizon('6h')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  horizon === '6h'
                    ? 'bg-white text-navy-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('forecast.horizon6h')}
              </button>
            </div>

            {/* City filter */}
            {(profile.role === 'admin' || cityOptions.length > 1) && (
              <select
                aria-label={t('forecast.cityFilter')}
                value={selectedCity}
                onChange={(e) => setSelectedCity(e.target.value)}
                className="min-h-[36px] text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
              >
                <option value="all">{t('shortage.allCities')}</option>
                {cityOptions.map((city) => (
                  <option key={city} value={city}>
                    {city}
                  </option>
                ))}
              </select>
            )}

            {/* AI briefing button */}
            <button
              type="button"
              onClick={() => void handleRequestBriefing()}
              disabled={briefingLoading || allActionableItems.length === 0}
              className="inline-flex items-center justify-center gap-1.5 min-h-[36px] text-xs font-semibold px-3.5 py-1.5 rounded-lg bg-navy-900 text-white hover:bg-navy-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              {briefingLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>
                {briefingLoading ? t('forecast.briefingLoading') : t('forecast.briefingButton')}
              </span>
            </button>
          </div>
        </div>

        {/* How is this calculated? */}
        <details className="group bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
          <summary className="cursor-pointer list-none flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 select-none">
            <span className="inline-flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
              <span>{t('forecast.howTitle')}</span>
            </span>
            <ChevronDown
              className="w-4 h-4 text-slate-500 transition-transform group-open:rotate-180 shrink-0"
              aria-hidden="true"
            />
          </summary>
          <p className="mt-2 text-xs text-slate-600 leading-relaxed">
            {t('forecast.howBody')}
          </p>
        </details>

        {/* AI briefing output */}
        {briefing && (
          <div
            className={`px-4 py-3.5 rounded-xl border ${
              briefing.source === 'gemini'
                ? 'bg-blue-50/70 border-blue-200'
                : 'bg-amber-50/70 border-amber-200'
            }`}
            role="region"
            aria-label={t('forecast.briefingTitle')}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Sparkles
                    className={`w-3.5 h-3.5 shrink-0 ${
                      briefing.source === 'gemini' ? 'text-navy-800' : 'text-amber-800'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="text-xs font-semibold text-slate-900">
                    {briefing.source === 'gemini'
                      ? t('forecast.briefingSourceGemini')
                      : t('forecast.briefingSourceTemplate')}
                  </span>
                  {briefing.source === 'template' && (
                    <span className="text-[11px] text-amber-800">
                      {t('forecast.briefingFallbackNote')}
                    </span>
                  )}
                </div>
                <ul className="space-y-1 list-disc pl-4 text-xs text-slate-800 leading-relaxed">
                  {briefing.tips.map((tip, idx) => (
                    <li key={`${idx}-${tip.slice(0, 14)}`}>{tip}</li>
                  ))}
                </ul>
              </div>
              <button
                type="button"
                onClick={() => setBriefing(null)}
                className="p-1 text-slate-500 hover:text-slate-800 rounded"
                aria-label={t('shortage.dismissAdvice')}
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Heavy rain risk note */}
      {rainRisk && (
        <div
          role="status"
          className="flex items-start gap-3 p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-950"
        >
          <CloudRain className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5 text-xs sm:text-sm">
            <p className="font-semibold">
              {t('forecast.rainRiskTitle', {
                level: t(`alerts.imd.${rainRisk.level}`),
                city: rainRisk.city,
                rainMm: rainRisk.peakRainMm,
              })}
            </p>
            <p className="text-xs text-amber-900/90">{t('forecast.rainRiskBody')}</p>
          </div>
        </div>
      )}

      {/* Early warning cards first */}
      {filteredWarnings.length > 0 && (
        <section className="space-y-3" aria-labelledby="forecast-warnings-heading">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3
              id="forecast-warnings-heading"
              className="text-sm font-semibold text-slate-900 flex items-center gap-2"
            >
              <AlertOctagon className="w-4 h-4 text-red-600 shrink-0" aria-hidden="true" />
              <span>{t('forecast.warningsTitle', { count: filteredWarnings.length })}</span>
            </h3>
            <span className="text-xs text-slate-500">{t('forecast.estimateLabel')}</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {filteredWarnings.slice(0, 6).map((w) => {
              const within3h = w.gap3h > 0;
              const predicted = within3h ? w.predicted3h : w.predicted6h;
              const gap = within3h ? w.gap3h : w.gap6h;
              const resourceLabel = getDemandTypeLabel(w.demandType, t);

              return (
                <article
                  key={w.key}
                  className={`rounded-xl border p-4 space-y-2.5 ${
                    within3h
                      ? 'bg-red-50/60 border-red-200'
                      : 'bg-amber-50/60 border-amber-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <DemandIcon
                        demandType={w.demandType}
                        className={`w-4 h-4 mt-0.5 shrink-0 ${
                          within3h ? 'text-red-700' : 'text-amber-700'
                        }`}
                      />
                      <h4 className="text-sm font-semibold text-slate-900 leading-snug">
                        {t(
                          within3h
                            ? 'forecast.warningCard3h'
                            : 'forecast.warningCard6h',
                          { resource: resourceLabel, area: w.areaName }
                        )}
                      </h4>
                    </div>
                    <TrendBadge trend={w.trend} label={t(`forecast.trends.${w.trend}`)} />
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="bg-white/80 border border-slate-200/80 rounded-lg px-2 py-1.5">
                      <p className="text-[11px] text-slate-500">
                        {within3h ? t('forecast.pred3hShort') : t('forecast.pred6hShort')}
                      </p>
                      <p className="text-sm font-bold text-slate-900 tabular-nums">{predicted}</p>
                    </div>
                    <div className="bg-white/80 border border-slate-200/80 rounded-lg px-2 py-1.5">
                      <p className="text-[11px] text-slate-500">{t('shortage.colAvailable')}</p>
                      <p className="text-sm font-bold text-slate-800 tabular-nums">{w.available}</p>
                    </div>
                    <div className="bg-white/80 border border-red-200/80 rounded-lg px-2 py-1.5">
                      <p className="text-[11px] text-slate-500">{t('forecast.expectedGap')}</p>
                      <p className="text-sm font-bold text-red-700 tabular-nums">-{gap}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>{w.city}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 font-medium text-red-800 tabular-nums">
                      <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>{formatRunOutText(w.runOutHours)}</span>
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* One simple chart */}
      {chartData.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {t('forecast.chartTitle', {
                  horizon: horizon === '3h' ? t('forecast.horizon3h') : t('forecast.horizon6h'),
                })}
              </h3>
              <p className="text-xs text-slate-500">{t('forecast.estimateLabel')}</p>
            </div>
          </div>

          <div className="h-72 sm:h-80 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartData}
                margin={{ top: 8, right: 12, left: -12, bottom: 28 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="shortName"
                  tick={{ fill: '#334155', fontSize: 11 }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                  interval={0}
                  angle={-18}
                  textAnchor="end"
                  height={56}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: '#475569', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: '#F1F5F9' }}
                  contentStyle={{
                    borderRadius: '0.75rem',
                    border: '1px solid #CBD5E1',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar
                  dataKey="currentNeed"
                  name={t('forecast.colCurrentNeed')}
                  fill="#64748B"
                  radius={[4, 4, 0, 0]}
                />
                <Bar
                  dataKey="predicted"
                  name={horizon === '3h' ? t('forecast.colPred3h') : t('forecast.colPred6h')}
                  fill="#DC2626"
                  radius={[4, 4, 0, 0]}
                />
                <Bar
                  dataKey="available"
                  name={t('shortage.colAvailable')}
                  fill="#059669"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {/* Area-wise breakdown */}
      {filteredAreas.length === 0 ? (
        <section className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <AlertTriangle className="w-6 h-6 text-slate-400 mx-auto" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-slate-900">{t('forecast.emptyTitle')}</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">{t('forecast.emptyBody')}</p>
        </section>
      ) : (
        <div className="space-y-4">
          {filteredAreas.map((area) => (
            <section
              key={area.id}
              className="bg-white border border-slate-200 rounded-xl overflow-hidden"
            >
              <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <MapPin className="w-4 h-4 text-navy-800 shrink-0" aria-hidden="true" />
                    <h3 className="text-sm sm:text-base font-bold text-slate-900">
                      {area.areaName}
                    </h3>
                    <span className="text-xs text-slate-500">{area.city}</span>
                  </div>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {t('forecast.areaMeta', {
                      count: area.requestCount,
                      recent: area.recentRequestCount,
                    })}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {area.hasEnoughData && (
                    <TrendBadge
                      trend={area.overallTrend}
                      label={t(`forecast.trends.${area.overallTrend}`)}
                    />
                  )}
                  <span className="text-[11px] text-slate-500 hidden sm:inline">
                    {t('forecast.estimateLabel')}
                  </span>
                </div>
              </div>

              {!area.hasEnoughData ? (
                <div className="p-6 text-center space-y-1">
                  <p className="text-sm font-semibold text-slate-700">
                    {t('forecast.notEnoughDataTitle')}
                  </p>
                  <p className="text-xs text-slate-500">
                    {t('forecast.notEnoughDataBody', { count: area.requestCount })}
                  </p>
                </div>
              ) : area.items.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  {t('forecast.noMappedDemand')}
                </div>
              ) : (
                <>
                  {/* Desktop table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-white text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
                          <th className="py-2.5 px-5">{t('shortage.colResource')}</th>
                          <th className="py-2.5 px-3">{t('forecast.colTrend')}</th>
                          <th className="py-2.5 px-3 text-right">{t('forecast.colCurrentNeed')}</th>
                          <th className="py-2.5 px-3 text-right">{t('forecast.colPred3h')}</th>
                          <th className="py-2.5 px-3 text-right">{t('forecast.colPred6h')}</th>
                          <th className="py-2.5 px-3 text-right">{t('shortage.colAvailable')}</th>
                          <th className="py-2.5 px-3 text-right">{t('forecast.expectedGap')}</th>
                          <th className="py-2.5 px-5 text-right">{t('forecast.colRunOut')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {area.items.map((row) => {
                          const activeGap = horizon === '3h' ? row.gap3h : row.gap6h;
                          return (
                            <tr
                              key={row.key}
                              className={
                                row.riskLevel === 'shortage_3h'
                                  ? 'bg-red-50/35'
                                  : row.riskLevel === 'shortage_6h'
                                    ? 'bg-amber-50/35'
                                    : 'hover:bg-slate-50/60'
                              }
                            >
                              <td className="py-3 px-5">
                                <div className="flex items-center gap-2">
                                  <DemandIcon
                                    demandType={row.demandType}
                                    className="w-4 h-4 text-navy-800 shrink-0"
                                  />
                                  <span className="text-sm font-medium text-slate-900">
                                    {getDemandTypeLabel(row.demandType, t)}
                                  </span>
                                </div>
                              </td>
                              <td className="py-3 px-3">
                                <TrendBadge
                                  trend={row.trend}
                                  label={t(`forecast.trends.${row.trend}`)}
                                />
                              </td>
                              <td className="py-3 px-3 text-right text-sm text-slate-700 tabular-nums">
                                {row.currentNeed}
                              </td>
                              <td className="py-3 px-3 text-right text-sm font-semibold text-slate-900 tabular-nums">
                                {row.predicted3h}
                              </td>
                              <td className="py-3 px-3 text-right text-sm font-semibold text-slate-900 tabular-nums">
                                {row.predicted6h}
                              </td>
                              <td className="py-3 px-3 text-right text-sm font-semibold text-slate-800 tabular-nums">
                                {row.available}
                              </td>
                              <td
                                className={`py-3 px-3 text-right text-sm font-bold tabular-nums ${
                                  activeGap > 0 ? 'text-red-700' : 'text-slate-400'
                                }`}
                              >
                                {activeGap > 0 ? `-${activeGap}` : '0'}
                              </td>
                              <td className="py-3 px-5 text-right text-xs font-medium text-slate-700 tabular-nums whitespace-nowrap">
                                {formatRunOutText(row.runOutHours)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile cards */}
                  <ul className="md:hidden divide-y divide-slate-100">
                    {area.items.map((row) => {
                      const activeGap = horizon === '3h' ? row.gap3h : row.gap6h;
                      return (
                        <li
                          key={row.key}
                          className={`px-4 py-3.5 space-y-2.5 ${
                            row.riskLevel === 'shortage_3h'
                              ? 'bg-red-50/35'
                              : row.riskLevel === 'shortage_6h'
                                ? 'bg-amber-50/35'
                                : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <DemandIcon
                                demandType={row.demandType}
                                className="w-4 h-4 text-navy-800 shrink-0"
                              />
                              <span className="text-sm font-semibold text-slate-900">
                                {getDemandTypeLabel(row.demandType, t)}
                              </span>
                            </div>
                            <TrendBadge
                              trend={row.trend}
                              label={t(`forecast.trends.${row.trend}`)}
                            />
                          </div>

                          <div className="grid grid-cols-4 gap-1.5 text-center">
                            <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-1.5 py-1.5">
                              <p className="text-[10px] text-slate-500">{t('forecast.nowShort')}</p>
                              <p className="text-xs font-bold text-slate-800 tabular-nums">
                                {row.currentNeed}
                              </p>
                            </div>
                            <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-1.5 py-1.5">
                              <p className="text-[10px] text-slate-500">{t('forecast.pred3hShort')}</p>
                              <p className="text-xs font-bold text-slate-900 tabular-nums">
                                {row.predicted3h}
                              </p>
                            </div>
                            <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-1.5 py-1.5">
                              <p className="text-[10px] text-slate-500">{t('forecast.pred6hShort')}</p>
                              <p className="text-xs font-bold text-slate-900 tabular-nums">
                                {row.predicted6h}
                              </p>
                            </div>
                            <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-1.5 py-1.5">
                              <p className="text-[10px] text-slate-500">{t('shortage.colAvailable')}</p>
                              <p className="text-xs font-bold text-slate-800 tabular-nums">
                                {row.available}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span
                              className={`font-bold tabular-nums ${
                                activeGap > 0 ? 'text-red-700' : 'text-emerald-700'
                              }`}
                            >
                              {t('forecast.expectedGap')} ({horizon}):{' '}
                              {activeGap > 0 ? `-${activeGap}` : '0'}
                            </span>
                            <span className="text-slate-600 tabular-nums">
                              {formatRunOutText(row.runOutHours)}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
