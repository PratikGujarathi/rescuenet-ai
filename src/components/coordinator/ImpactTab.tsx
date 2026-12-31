import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Calculator,
  ChevronDown,
  Info,
  Loader2,
  MapPin,
  Printer,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import type { UserProfile } from '../../lib/userService';
import type { EmergencyRequest } from '../../lib/requestService';
import type { ResourceAssignment } from '../../lib/resourceService';
import type { ReliefShelter } from '../../lib/shelterService';
import type { RoadReport } from '../../lib/roadReportService';
import {
  fetchEarlyWarningAlerts,
  filterAndSortActiveAlerts,
} from '../../lib/alertsService';
import {
  buildTemplateImpactSummary,
  calculateDisasterImpact,
  HOUSEHOLD_SIZE_ASSUMPTION,
  IMPACT_LEVEL_HEX,
  requestImpactSummary,
  SERVICE_DISRUPTION_TYPES,
  type ImpactLevel,
  type ImpactSummaryResult,
  type ImpactTimeRange,
} from '../../lib/impact';
import { ImpactAreaMap } from './ImpactAreaMap';

interface ImpactTabProps {
  profile: UserProfile;
  requests: EmergencyRequest[];
  roadReports: RoadReport[];
  shelters: ReliefShelter[];
  assignments: ResourceAssignment[];
  duplicateIds: Set<string>;
  loading: boolean;
  roadReportsLoading: boolean;
  sheltersLoading: boolean;
  nowMs: number;
}

const LEVEL_BADGE_CLASSES: Record<ImpactLevel, string> = {
  severe: 'bg-red-50 text-red-800 border-red-200',
  high: 'bg-orange-50 text-orange-800 border-orange-200',
  moderate: 'bg-amber-50 text-amber-800 border-amber-200',
  low: 'bg-blue-50 text-blue-800 border-blue-200',
};

const MAX_ALERT_LOCATIONS = 5;

export function ImpactTab({
  profile,
  requests,
  roadReports,
  shelters,
  assignments,
  duplicateIds,
  loading,
  roadReportsLoading,
  sheltersLoading,
  nowMs,
}: ImpactTabProps) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();

  const [timeRange, setTimeRange] = useState<ImpactTimeRange>('24h');
  const [selectedCity, setSelectedCity] = useState<string>('all');
  const [isPrinting, setIsPrinting] = useState(false);

  const [activeAlertsCount, setActiveAlertsCount] = useState(0);
  const [alertsUnavailable, setAlertsUnavailable] = useState(false);
  const [alertsLoading, setAlertsLoading] = useState(false);

  const [aiLoading, setAiLoading] = useState(false);
  const [aiResult, setAiResult] = useState<ImpactSummaryResult | null>(null);

  const alertsCacheRef = useRef<
    Map<string, { status: 'ok' | 'unavailable'; alertIds: string[] }>
  >(new Map());

  const isAdmin = profile.role === 'admin';

  // Available city options from requests, shelters, road reports, and coordinator profile
  const cityOptions = useMemo(() => {
    const map = new Map<string, { city: string; stateName: string }>();
    const add = (city?: string | null, stateName?: string | null) => {
      const cleanCity = (city ?? '').trim();
      if (!cleanCity) {
        return;
      }
      const key = cleanCity.toLowerCase();
      if (!map.has(key)) {
        map.set(key, { city: cleanCity, stateName: (stateName ?? '').trim() });
      }
    };

    if (!isAdmin && profile.scopeCity) {
      add(profile.scopeCity, profile.scopeState);
    }
    for (const r of requests) {
      add(r.city, r.stateName);
    }
    for (const s of shelters) {
      add(s.city, s.stateName);
    }
    for (const road of roadReports) {
      add(road.city, road.stateName);
    }

    return Array.from(map.values()).sort((a, b) => a.city.localeCompare(b.city));
  }, [isAdmin, profile.scopeCity, profile.scopeState, requests, shelters, roadReports]);

  // Reset city filter if removed
  useEffect(() => {
    if (
      selectedCity !== 'all' &&
      !cityOptions.some((c) => c.city.toLowerCase() === selectedCity.toLowerCase())
    ) {
      setSelectedCity('all');
    }
  }, [cityOptions, selectedCity]);

  // Clear AI summary whenever scope/time/language changes so text never goes stale
  useEffect(() => {
    setAiResult(null);
  }, [timeRange, selectedCity, i18n.language]);

  // Keep calculation formula & breakdown open while printing
  useEffect(() => {
    const onBeforePrint = () => setIsPrinting(true);
    const onAfterPrint = () => setIsPrinting(false);
    window.addEventListener('beforeprint', onBeforePrint);
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      window.removeEventListener('beforeprint', onBeforePrint);
      window.removeEventListener('afterprint', onAfterPrint);
    };
  }, []);

  // Determine target locations for active official NDMA SACHET alerts
  const alertTargets = useMemo(() => {
    if (selectedCity !== 'all') {
      const match = cityOptions.find(
        (c) => c.city.toLowerCase() === selectedCity.toLowerCase()
      );
      if (match && match.stateName) {
        return [{ state: match.stateName, city: match.city }];
      }
      if (!isAdmin && profile.scopeState) {
        return [{ state: profile.scopeState, city: selectedCity }];
      }
      return [];
    }

    if (!isAdmin && profile.scopeState) {
      return [{ state: profile.scopeState, city: profile.scopeCity || undefined }];
    }

    const targets: Array<{ state: string; city?: string }> = [];
    const seen = new Set<string>();
    for (const c of cityOptions) {
      if (!c.stateName) {
        continue;
      }
      const key = `${c.stateName.toLowerCase()}||${c.city.toLowerCase()}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      targets.push({ state: c.stateName, city: c.city });
      if (targets.length >= MAX_ALERT_LOCATIONS) {
        break;
      }
    }
    return targets;
  }, [selectedCity, cityOptions, isAdmin, profile.scopeState, profile.scopeCity]);

  // Fetch & cache active official alerts (non-expired only)
  useEffect(() => {
    if (!user || alertTargets.length === 0) {
      setActiveAlertsCount(0);
      setAlertsUnavailable(false);
      setAlertsLoading(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    const loadAlerts = async () => {
      setAlertsLoading(true);
      let anyUnavailable = false;
      const uniqueIds = new Set<string>();

      let idToken = '';
      try {
        idToken = await user.getIdToken();
      } catch {
        if (!cancelled) {
          setActiveAlertsCount(0);
          setAlertsUnavailable(true);
          setAlertsLoading(false);
        }
        return;
      }

      for (const target of alertTargets) {
        if (cancelled) {
          return;
        }
        const cacheKey = `${target.state.toLowerCase()}||${(target.city ?? '').toLowerCase()}`;
        const cached = alertsCacheRef.current.get(cacheKey);
        if (cached) {
          if (cached.status === 'unavailable') {
            anyUnavailable = true;
          } else {
            for (const id of cached.alertIds) {
              uniqueIds.add(id);
            }
          }
          continue;
        }

        try {
          const resp = await fetchEarlyWarningAlerts(
            idToken,
            { state: target.state, city: target.city },
            controller.signal
          );
          if (resp.official.status !== 'ok') {
            anyUnavailable = true;
            alertsCacheRef.current.set(cacheKey, { status: 'unavailable', alertIds: [] });
          } else {
            const active = filterAndSortActiveAlerts(resp.official.alerts, Date.now());
            const ids = active.map((a) => a.id || `${a.title}|${a.time ?? ''}`);
            alertsCacheRef.current.set(cacheKey, { status: 'ok', alertIds: ids });
            for (const id of ids) {
              uniqueIds.add(id);
            }
          }
        } catch {
          if (!controller.signal.aborted) {
            anyUnavailable = true;
          }
        }
      }

      if (!cancelled) {
        setActiveAlertsCount(uniqueIds.size);
        setAlertsUnavailable(anyUnavailable);
        setAlertsLoading(false);
      }
    };

    void loadAlerts();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [user, alertTargets]);

  const result = useMemo(
    () =>
      calculateDisasterImpact({
        requests,
        roadReports,
        shelters,
        assignments,
        duplicateIds,
        selectedCity,
        timeRange,
        activeOfficialAlertsCount: activeAlertsCount,
        nowMs,
      }),
    [
      requests,
      roadReports,
      shelters,
      assignments,
      duplicateIds,
      selectedCity,
      timeRange,
      activeAlertsCount,
      nowMs,
    ]
  );

  const scopeLabel = useMemo(() => {
    if (selectedCity !== 'all') {
      return selectedCity;
    }
    if (isAdmin) {
      return t('impact.scopeAllRegions');
    }
    const parts = [profile.scopeCity, profile.scopeState].filter(Boolean);
    return parts.length > 0 ? parts.join(', ') : t('impact.scopeAssignedRegion');
  }, [selectedCity, isAdmin, profile.scopeCity, profile.scopeState, t]);

  const handleGenerateSummary = useCallback(async () => {
    if (aiLoading) {
      return;
    }
    setAiLoading(true);
    try {
      if (!user) {
        setAiResult({
          sections: buildTemplateImpactSummary(result, t),
          source: 'template',
          errorCode: 'NO_AUTH',
        });
        return;
      }

      const idToken = await user.getIdToken();
      const response = await requestImpactSummary(
        idToken,
        i18n.language,
        result,
        scopeLabel
      );

      if (response.ok) {
        setAiResult({
          sections: response.sections,
          source: 'gemini',
        });
      } else {
        setAiResult({
          sections: buildTemplateImpactSummary(result, t),
          source: 'template',
          errorCode: response.errorCode,
        });
      }
    } catch {
      setAiResult({
        sections: buildTemplateImpactSummary(result, t),
        source: 'template',
        errorCode: 'CLIENT_ERROR',
      });
    } finally {
      setAiLoading(false);
    }
  }, [aiLoading, user, i18n.language, result, scopeLabel, t]);

  const handlePrint = () => {
    setIsPrinting(true);
    // Allow React to flush open details before printing
    window.setTimeout(() => {
      window.print();
    }, 60);
  };

  const isAnyLoading = loading || roadReportsLoading || sheltersLoading;
  const generatedAtLabel = useMemo(
    () => new Date(nowMs).toLocaleString(i18n.language),
    [nowMs, i18n.language]
  );

  return (
    <div className="space-y-6">
      {/* Print-only report header */}
      <div className="hidden print:block border-b-2 border-slate-900 pb-4 mb-4 space-y-1">
        <h2 className="text-xl font-bold text-slate-900">{t('impact.printHeaderTitle')}</h2>
        <p className="text-xs text-slate-700">
          {t('impact.printMeta', {
            time: generatedAtLabel,
            scope: scopeLabel,
            range:
              timeRange === '24h'
                ? t('impact.timeRange24h')
                : t('impact.timeRange7d'),
          })}
        </p>
        <p className="text-xs font-semibold text-slate-900 pt-1">
          {t('impact.notOfficialNote')}
        </p>
      </div>

      {/* Header & Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-slate-900">{t('impact.title')}</h2>
          <p className="text-sm text-slate-600">{t('impact.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 print:hidden">
          {/* Time range toggle */}
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg border border-slate-200">
            <button
              type="button"
              onClick={() => setTimeRange('24h')}
              className={`px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors whitespace-nowrap ${
                timeRange === '24h'
                  ? 'bg-white text-navy-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('impact.timeRange24h')}
            </button>
            <button
              type="button"
              onClick={() => setTimeRange('7d')}
              className={`px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors whitespace-nowrap ${
                timeRange === '7d'
                  ? 'bg-white text-navy-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t('impact.timeRange7d')}
            </button>
          </div>

          {/* City filter */}
          {(isAdmin || cityOptions.length > 1) && (
            <label className="inline-flex items-center gap-1.5 text-xs sm:text-sm text-slate-700">
              <span className="font-medium sr-only">{t('impact.cityFilter')}</span>
              <select
                value={selectedCity}
                onChange={(e) => setSelectedCity(e.target.value)}
                aria-label={t('impact.cityFilter')}
                className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-navy-800/30"
              >
                <option value="all">{t('impact.allCities')}</option>
                {cityOptions.map((c) => (
                  <option key={c.city} value={c.city}>
                    {c.city}
                  </option>
                ))}
              </select>
            </label>
          )}

          {/* AI summary button */}
          <button
            type="button"
            onClick={() => void handleGenerateSummary()}
            disabled={aiLoading || isAnyLoading}
            className="inline-flex items-center gap-2 min-h-[38px] px-3.5 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
          >
            {aiLoading ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>
              {aiLoading ? t('impact.aiSummaryLoading') : t('impact.aiSummaryButton')}
            </span>
          </button>

          {/* Print report button */}
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-2 min-h-[38px] px-3.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <Printer className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t('impact.printReport')}</span>
          </button>
        </div>
      </div>

      {/* Explicit separation notice & skipped duplicates note */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-lg bg-slate-100 border border-slate-200 text-xs text-slate-700">
        <span className="inline-flex items-center gap-2">
          <Info className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
          <span>{t('impact.separateNotice')}</span>
        </span>
        {result.excludedDuplicatesCount > 0 && (
          <span className="font-medium text-slate-600">
            {t('impact.excludedDuplicates', { count: result.excludedDuplicatesCount })}
          </span>
        )}
      </div>

      {isAnyLoading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 flex flex-col items-center justify-center gap-3 text-slate-600">
          <Loader2 className="w-6 h-6 animate-spin text-navy-800" aria-hidden="true" />
          <p className="text-sm">{t('impact.loading')}</p>
        </div>
      ) : (
        <>
          {/* AI Summary Box (kept strictly separate into 3 colour-coded rows) */}
          {aiResult && (
            <section className="bg-white border border-slate-300 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 inline-flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-navy-800 shrink-0" aria-hidden="true" />
                  <span>{t('impact.aiSummaryTitle')}</span>
                </h3>
                <span className="text-xs font-medium px-2.5 py-1 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                  {aiResult.source === 'gemini'
                    ? t('impact.sourceGemini')
                    : t('impact.sourceTemplate')}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-lg bg-emerald-50/70 border border-emerald-200 space-y-1">
                  <p className="text-xs font-bold uppercase tracking-wide text-emerald-800">
                    {t('impact.sections.verified')}
                  </p>
                  <p className="text-sm text-emerald-950 leading-relaxed">
                    {aiResult.sections.verified}
                  </p>
                </div>
                <div className="p-3.5 rounded-lg bg-amber-50/70 border border-amber-200 space-y-1">
                  <p className="text-xs font-bold uppercase tracking-wide text-amber-800">
                    {t('impact.sections.reported')}
                  </p>
                  <p className="text-sm text-amber-950 leading-relaxed">
                    {aiResult.sections.reported}
                  </p>
                </div>
                <div className="p-3.5 rounded-lg bg-indigo-50/70 border border-indigo-200 border-dashed space-y-1">
                  <p className="text-xs font-bold uppercase tracking-wide text-indigo-800">
                    {t('impact.sections.estimated')}
                  </p>
                  <p className="text-sm text-indigo-950 leading-relaxed">
                    {aiResult.sections.estimated}
                  </p>
                </div>
              </div>
            </section>
          )}

          {/* 1. VERIFIED SECTION (Emerald) */}
          <section className="bg-emerald-50/60 border-2 border-emerald-300 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0" aria-hidden="true" />
                <h3 className="text-base font-bold text-emerald-950">
                  {t('impact.sections.verified')}
                </h3>
              </div>
              <span className="text-xs font-medium text-emerald-800">
                {t('impact.sections.verifiedHint')}
              </span>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="bg-white border border-emerald-200 rounded-lg p-3.5">
                <p className="text-xs font-medium text-slate-600">
                  {t('impact.verified.blockedRoads')}
                </p>
                <p className="mt-1.5 text-2xl font-bold text-emerald-900 tabular-nums">
                  {result.verified.blockedRoads}
                </p>
              </div>

              <div className="bg-white border border-emerald-200 rounded-lg p-3.5">
                <p className="text-xs font-medium text-slate-600">
                  {t('impact.verified.shelterOccupancy')}
                </p>
                <p className="mt-1.5 text-2xl font-bold text-emerald-900 tabular-nums">
                  {result.verified.shelterOccupied}
                </p>
                <p className="mt-0.5 text-xs text-slate-600 tabular-nums">
                  {t('impact.verified.shelterFreeSub', {
                    free: result.verified.shelterFreePlaces,
                    capacity: result.verified.shelterCapacity,
                  })}
                </p>
              </div>

              <div className="bg-white border border-emerald-200 rounded-lg p-3.5">
                <p className="text-xs font-medium text-slate-600">
                  {t('impact.verified.resolvedRequests')}
                </p>
                <p className="mt-1.5 text-2xl font-bold text-emerald-900 tabular-nums">
                  {result.verified.resolvedRequests}
                </p>
              </div>

              <div className="bg-white border border-emerald-200 rounded-lg p-3.5">
                <p className="text-xs font-medium text-slate-600">
                  {t('impact.verified.assignedResources')}
                </p>
                <p className="mt-1.5 text-2xl font-bold text-emerald-900 tabular-nums">
                  {result.verified.assignedResourceUnits}
                </p>
              </div>

              <div className="bg-white border border-emerald-200 rounded-lg p-3.5 col-span-2 lg:col-span-1">
                <p className="text-xs font-medium text-slate-600">
                  {t('impact.verified.activeOfficialAlerts')}
                </p>
                <p className="mt-1.5 text-2xl font-bold text-emerald-900 tabular-nums">
                  {alertsLoading ? '—' : result.verified.activeOfficialAlerts}
                </p>
                {alertsUnavailable && !alertsLoading && (
                  <p className="mt-0.5 text-xs text-amber-800">
                    {t('impact.alertsUnavailable')}
                  </p>
                )}
              </div>
            </div>
          </section>

          {/* 2. REPORTED, NOT VERIFIED SECTION (Amber) */}
          <section className="bg-amber-50/60 border-2 border-amber-300 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0" aria-hidden="true" />
                <h3 className="text-base font-bold text-amber-950">
                  {t('impact.sections.reported')}
                </h3>
              </div>
              <span className="text-xs font-medium text-amber-800">
                {t('impact.sections.reportedHint')}
              </span>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-white border border-amber-200 rounded-lg p-3.5">
                <p className="text-xs font-medium text-slate-600">
                  {t('impact.reported.peopleOpen')}
                </p>
                <p className="mt-1.5 text-2xl font-bold text-amber-900 tabular-nums">
                  {result.reported.peopleInOpenRequests}
                </p>
                <p className="mt-0.5 text-xs text-slate-600 tabular-nums">
                  {t('impact.reported.openRequestsSub', {
                    count: result.reported.openRequestsCount,
                  })}
                </p>
              </div>

              <div className="bg-white border border-amber-200 rounded-lg p-3.5">
                <p className="text-xs font-medium text-slate-600">
                  {t('impact.reported.unverifiedRoads')}
                </p>
                <p className="mt-1.5 text-2xl font-bold text-amber-900 tabular-nums">
                  {result.reported.unverifiedRoadReports}
                </p>
              </div>

              <div className="bg-white border border-amber-200 rounded-lg p-3.5">
                <p className="text-xs font-medium text-slate-600">
                  {t('impact.reported.collapseOrFire')}
                </p>
                <p className="mt-1.5 text-2xl font-bold text-amber-900 tabular-nums">
                  {result.reported.collapseOrFireReports}
                </p>
              </div>

              <div className="bg-white border border-amber-200 rounded-lg p-3.5">
                <p className="text-xs font-medium text-slate-600">
                  {t('impact.reported.serviceDisruptionsTotal')}
                </p>
                <p className="mt-1.5 text-2xl font-bold text-amber-900 tabular-nums">
                  {result.reported.totalDisruptionReports}
                </p>
              </div>
            </div>

            {/* Service disruption breakdown by keyword category (EN/HI/GU) */}
            <div className="bg-white border border-amber-200 rounded-lg p-3.5 space-y-2">
              <p className="text-xs font-semibold text-amber-950">
                {t('impact.reported.disruptionBreakdown')}
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                {SERVICE_DISRUPTION_TYPES.map((type) => (
                  <div
                    key={type}
                    className="flex items-center justify-between px-3 py-2 rounded-md bg-amber-50/70 border border-amber-200/80 text-xs"
                  >
                    <span className="font-medium text-slate-800">
                      {t(`impact.disruptions.${type}`)}
                    </span>
                    <span className="font-bold text-amber-900 tabular-nums">
                      {result.reported.disruptionCounts[type]}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* 3. ESTIMATED SECTION (Indigo dashed) */}
          <section className="bg-indigo-50/60 border-2 border-dashed border-indigo-300 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calculator className="w-5 h-5 text-indigo-700 shrink-0" aria-hidden="true" />
                <h3 className="text-base font-bold text-indigo-950">
                  {t('impact.sections.estimated')}
                </h3>
              </div>
              <span className="text-xs font-medium text-indigo-800">
                {t('impact.sections.estimatedHint')}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="bg-white border border-indigo-200 rounded-lg p-4">
                <p className="text-xs font-medium text-slate-600">
                  {t('impact.estimated.households')}
                </p>
                <p className="mt-1.5 text-2xl font-bold text-indigo-900 tabular-nums">
                  {result.estimated.estimatedHouseholds}
                </p>
                <p className="mt-1 text-xs text-indigo-800">
                  {t('impact.estimated.householdsAssumption', {
                    people: result.reported.peopleInOpenRequests,
                    size: HOUSEHOLD_SIZE_ASSUMPTION,
                  })}
                </p>
              </div>

              <div className="bg-white border border-indigo-200 rounded-lg p-4">
                <p className="text-xs font-medium text-slate-600">
                  {t('impact.estimated.shelterNeedVsAvailable')}
                </p>
                <div className="mt-1.5 flex flex-wrap items-baseline gap-4">
                  <div>
                    <span className="text-xs text-slate-500 block">
                      {t('impact.estimated.needed')}
                    </span>
                    <span className="text-2xl font-bold text-indigo-900 tabular-nums">
                      {result.estimated.shelterPlacesNeeded}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-slate-500 block">
                      {t('impact.estimated.available')}
                    </span>
                    <span className="text-2xl font-bold text-emerald-700 tabular-nums">
                      {result.estimated.shelterFreePlacesAvailable}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-slate-500 block">
                      {t('impact.estimated.gap')}
                    </span>
                    <span
                      className={`text-2xl font-bold tabular-nums ${
                        result.estimated.shelterPlacesGap > 0
                          ? 'text-red-700'
                          : 'text-emerald-700'
                      }`}
                    >
                      {result.estimated.shelterPlacesGap}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Map coloured by impact level */}
          <ImpactAreaMap areas={result.areas} />

          {/* Affected areas sorted by impact score */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-slate-900 inline-flex items-center gap-2">
                <MapPin className="w-4 h-4 text-navy-800 shrink-0" aria-hidden="true" />
                <span>{t('impact.areasTitle')}</span>
                <span className="text-sm font-normal text-slate-500 tabular-nums">
                  ({result.areas.length})
                </span>
              </h3>
              <span className="text-xs text-slate-500">{t('impact.areasSortNote')}</span>
            </div>

            {result.areas.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-600">
                {t('impact.emptyAreas')}
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {result.areas.map((area) => (
                  <article key={area.id} className="p-4 sm:p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-sm sm:text-base font-bold text-slate-900">
                            {area.areaName}
                          </h4>
                          <span className="text-xs text-slate-500">
                            {area.city}
                            {area.stateName ? `, ${area.stateName}` : ''}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-bold ${LEVEL_BADGE_CLASSES[area.level]}`}
                        >
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: IMPACT_LEVEL_HEX[area.level] }}
                            aria-hidden="true"
                          />
                          <span>{t(`impact.levels.${area.level}`)}</span>
                        </span>
                        <span className="text-sm font-bold text-slate-900 tabular-nums">
                          {area.score}/100
                        </span>
                      </div>
                    </div>

                    {/* Three strictly separated columns inside each area */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                      <div className="px-3 py-2 rounded-lg bg-emerald-50/70 border border-emerald-200 space-y-1">
                        <p className="font-bold uppercase tracking-wide text-emerald-800 text-[11px]">
                          {t('impact.sections.verified')}
                        </p>
                        <p className="text-emerald-950 tabular-nums">
                          {t('impact.area.verifiedRoads')}:{' '}
                          <strong>{area.verifiedBlockedRoads}</strong>
                        </p>
                        <p className="text-emerald-950 tabular-nums">
                          {t('impact.area.resolved')}:{' '}
                          <strong>{area.verifiedResolvedRequests}</strong>
                        </p>
                      </div>

                      <div className="px-3 py-2 rounded-lg bg-amber-50/70 border border-amber-200 space-y-1">
                        <p className="font-bold uppercase tracking-wide text-amber-800 text-[11px]">
                          {t('impact.sections.reported')}
                        </p>
                        <p className="text-amber-950 tabular-nums">
                          {t('impact.area.reportedPeople')}:{' '}
                          <strong>{area.reportedPeopleOpen}</strong> ·{' '}
                          {t('impact.area.criticalOpen')}:{' '}
                          <strong>{area.reportedCriticalOpen}</strong>
                        </p>
                        <p className="text-amber-950 tabular-nums">
                          {t('impact.area.unverifiedRoads')}:{' '}
                          <strong>{area.unverifiedRoadReports}</strong> ·{' '}
                          {t('impact.area.collapseFire')}:{' '}
                          <strong>{area.reportedCollapseOrFire}</strong>
                        </p>
                      </div>

                      <div className="px-3 py-2 rounded-lg bg-indigo-50/70 border border-indigo-200 border-dashed space-y-1">
                        <p className="font-bold uppercase tracking-wide text-indigo-800 text-[11px]">
                          {t('impact.sections.estimated')}
                        </p>
                        <p className="text-indigo-950 tabular-nums">
                          {t('impact.area.households')}:{' '}
                          <strong>{area.estimatedHouseholds}</strong>
                        </p>
                        <p className="text-indigo-800 text-[11px]">
                          {t('impact.estimated.shortAssumption', {
                            size: HOUSEHOLD_SIZE_ASSUMPTION,
                          })}
                        </p>
                      </div>
                    </div>

                    {area.disruptionTypes.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-slate-600 font-medium">
                          {t('impact.area.disruptionsLabel')}:
                        </span>
                        {area.disruptionTypes.map((dt) => (
                          <span
                            key={dt}
                            className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-medium border border-amber-200"
                          >
                            {t(`impact.disruptions.${dt}`)}
                          </span>
                        ))}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* How is this calculated? (Formula + per-area breakdown table) */}
          <details
            open={isPrinting ? true : undefined}
            className="bg-white border border-slate-200 rounded-xl group"
          >
            <summary className="px-5 py-4 cursor-pointer list-none flex items-center justify-between gap-2 text-sm font-semibold text-slate-900 hover:bg-slate-50 rounded-xl">
              <span>{t('impact.howTitle')}</span>
              <ChevronDown
                className="w-4 h-4 text-slate-500 transition-transform group-open:rotate-180 print:hidden"
                aria-hidden="true"
              />
            </summary>

            <div className="px-5 pb-5 pt-1 border-t border-slate-200 space-y-4 text-xs sm:text-sm text-slate-700">
              <p className="leading-relaxed">{t('impact.howFormula')}</p>

              <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 text-xs">
                <li className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <strong className="text-slate-900 block">
                    {t('impact.breakdown.people')}
                  </strong>
                  <span>{t('impact.formulaDetail.people')}</span>
                </li>
                <li className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <strong className="text-slate-900 block">
                    {t('impact.breakdown.critical')}
                  </strong>
                  <span>{t('impact.formulaDetail.critical')}</span>
                </li>
                <li className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <strong className="text-slate-900 block">
                    {t('impact.breakdown.collapseOrFire')}
                  </strong>
                  <span>{t('impact.formulaDetail.collapseOrFire')}</span>
                </li>
                <li className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <strong className="text-slate-900 block">
                    {t('impact.breakdown.blockedRoads')}
                  </strong>
                  <span>{t('impact.formulaDetail.blockedRoads')}</span>
                </li>
                <li className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <strong className="text-slate-900 block">
                    {t('impact.breakdown.disruptions')}
                  </strong>
                  <span>{t('impact.formulaDetail.disruptions')}</span>
                </li>
              </ul>

              <p className="text-xs text-slate-600">{t('impact.levelThresholds')}</p>

              {result.areas.length > 0 && (
                <>
                  <div className="md:hidden divide-y divide-slate-200 border border-slate-200 rounded-lg">
                    {result.areas.map((area) => (
                      <div key={area.id} className="p-3 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900">
                            {area.areaName}{' '}
                            <span className="text-slate-500 font-normal">({area.city})</span>
                          </span>
                          <span className="font-bold text-slate-900 tabular-nums shrink-0">
                            {area.breakdown.total}/100
                          </span>
                        </div>
                        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-slate-600">
                          <div className="flex justify-between gap-1">
                            <dt>{t('impact.breakdown.people')}</dt>
                            <dd className="tabular-nums font-medium">{area.breakdown.people}/30</dd>
                          </div>
                          <div className="flex justify-between gap-1">
                            <dt>{t('impact.breakdown.critical')}</dt>
                            <dd className="tabular-nums font-medium">{area.breakdown.critical}/25</dd>
                          </div>
                          <div className="flex justify-between gap-1">
                            <dt>{t('impact.breakdown.collapseOrFire')}</dt>
                            <dd className="tabular-nums font-medium">{area.breakdown.collapseOrFire}/20</dd>
                          </div>
                          <div className="flex justify-between gap-1">
                            <dt>{t('impact.breakdown.blockedRoads')}</dt>
                            <dd className="tabular-nums font-medium">{area.breakdown.blockedRoads}/15</dd>
                          </div>
                          <div className="flex justify-between gap-1">
                            <dt>{t('impact.breakdown.disruptions')}</dt>
                            <dd className="tabular-nums font-medium">{area.breakdown.disruptions}/10</dd>
                          </div>
                        </dl>
                      </div>
                    ))}
                  </div>
                  <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-lg">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
                        <tr>
                          <th className="py-2.5 px-3 font-semibold">
                            {t('impact.breakdown.area')}
                          </th>
                          <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                            {t('impact.breakdown.people')} (/30)
                          </th>
                          <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                            {t('impact.breakdown.critical')} (/25)
                          </th>
                          <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                            {t('impact.breakdown.collapseOrFire')} (/20)
                          </th>
                          <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                            {t('impact.breakdown.blockedRoads')} (/15)
                          </th>
                          <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                            {t('impact.breakdown.disruptions')} (/10)
                          </th>
                          <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                            {t('impact.breakdown.total')} (/100)
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {result.areas.map((area) => (
                          <tr key={area.id} className="hover:bg-slate-50/70">
                            <td className="py-2 px-3 font-medium text-slate-900">
                              {area.areaName}{' '}
                              <span className="text-slate-500 font-normal">
                                ({area.city})
                              </span>
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums">
                              {area.breakdown.people}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums">
                              {area.breakdown.critical}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums">
                              {area.breakdown.collapseOrFire}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums">
                              {area.breakdown.blockedRoads}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums">
                              {area.breakdown.disruptions}
                            </td>
                            <td className="py-2 px-3 text-right font-bold text-slate-900 tabular-nums">
                              {area.breakdown.total}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          </details>

          {/* Footer disclaimer */}
          <p className="text-xs text-slate-600 text-center pt-1">
            {t('impact.notOfficialNote')}
          </p>
        </>
      )}
    </div>
  );
}
