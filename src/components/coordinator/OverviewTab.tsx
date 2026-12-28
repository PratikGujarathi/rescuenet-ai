import { lazy, Suspense, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  ClipboardList,
  Loader2,
  MapPin,
  Package,
  Truck,
  Users,
} from 'lucide-react';
import { PriorityBadge } from '../PriorityBadge';
import { RequestStatusBadge } from '../RequestStatusBadge';
import { REQUEST_CATEGORIES, type TriagePriority } from '../../lib/scoring';
import { formatResourceLocation, type ReliefResource } from '../../lib/resourceService';
import { getCategoryIcon, getResourceTypeIcon } from '../../lib/domainIcons';
import type { EmergencyRequest } from '../../lib/requestService';
import type { CategoryChartDatum, DailyChartDatum, PriorityChartDatum } from './OverviewCharts';
import { ResourceShortagePanel } from './ResourceShortagePanel';
import { EscalationBadge } from './EscalationBadge';
import type { EscalationState } from '../../lib/escalation';

const LazyOverviewCharts = lazy(() => import('./OverviewCharts'));

export interface EnrichedRequestEntry {
  req: EmergencyRequest;
  effectivePriority: TriagePriority | null;
  liveScore: number;
  escalation?: EscalationState | null;
}

interface OverviewTabProps {
  entries: EnrichedRequestEntry[];
  resources: ReliefResource[];
  activeSheltersCount: number;
  loading: boolean;
  resourcesLoading: boolean;
  sheltersLoading: boolean;
  nowMs: number;
  onOpenRequest: (req: EmergencyRequest) => void;
  onGoToResources: () => void;
}

const PRIORITY_COLORS: Record<TriagePriority, string> = {
  critical: '#DC2626',
  high: '#EA580C',
  medium: '#D97706',
  low: '#2563EB',
};

function toLocalDateKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function OverviewTab({
  entries,
  resources,
  activeSheltersCount,
  loading,
  resourcesLoading,
  sheltersLoading,
  nowMs,
  onOpenRequest,
  onGoToResources,
}: OverviewTabProps) {
  const { t, i18n } = useTranslation();

  const todayKey = useMemo(() => toLocalDateKey(nowMs), [nowMs]);

  const metrics = useMemo(() => {
    let pending = 0;
    let assigned = 0;
    let resolvedToday = 0;
    let criticalOpen = 0;
    let peopleAffected = 0;

    for (const { req, effectivePriority } of entries) {
      if (req.status === 'pending') {
        pending += 1;
        peopleAffected += req.peopleCount;
        if (effectivePriority === 'critical') {
          criticalOpen += 1;
        }
      } else if (req.status === 'assigned') {
        assigned += 1;
        peopleAffected += req.peopleCount;
        if (effectivePriority === 'critical') {
          criticalOpen += 1;
        }
      } else if (req.status === 'resolved') {
        const updatedMs = req.updatedAt?.toMillis() ?? req.createdAt?.toMillis();
        if (updatedMs && toLocalDateKey(updatedMs) === todayKey) {
          resolvedToday += 1;
        }
      }
    }

    return { pending, assigned, resolvedToday, criticalOpen, peopleAffected };
  }, [entries, todayKey]);

  const categoryData = useMemo<CategoryChartDatum[]>(() => {
    const counts = new Map<string, number>();
    let uncategorised = 0;

    for (const { req } of entries) {
      if (req.status === 'cancelled') {
        continue;
      }
      if (req.category) {
        counts.set(req.category, (counts.get(req.category) ?? 0) + 1);
      } else {
        uncategorised += 1;
      }
    }

    const list: CategoryChartDatum[] = REQUEST_CATEGORIES.map((cat) => ({
      key: cat,
      label: t(`categories.${cat}`),
      count: counts.get(cat) ?? 0,
    }));

    if (uncategorised > 0) {
      list.push({
        key: 'unanalysed',
        label: t('analysis.unanalysed'),
        count: uncategorised,
      });
    }

    return list;
  }, [entries, t]);

  const priorityData = useMemo<PriorityChartDatum[]>(() => {
    const counts: Record<TriagePriority, number> = {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
    };

    for (const { req, effectivePriority } of entries) {
      if (req.status === 'cancelled') {
        continue;
      }
      if (effectivePriority) {
        counts[effectivePriority] += 1;
      }
    }

    return (['critical', 'high', 'medium', 'low'] as TriagePriority[]).map((p) => ({
      key: p,
      label: t(`priority.${p}`),
      count: counts[p],
      color: PRIORITY_COLORS[p],
    }));
  }, [entries, t]);

  const dailyData = useMemo<DailyChartDatum[]>(() => {
    const days: DailyChartDatum[] = [];
    const indexByKey = new Map<string, number>();
    const baseDate = new Date(nowMs);
    baseDate.setHours(0, 0, 0, 0);

    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date(baseDate);
      d.setDate(baseDate.getDate() - i);
      const key = toLocalDateKey(d.getTime());
      const label = d.toLocaleDateString(i18n.language || undefined, {
        month: 'short',
        day: 'numeric',
      });
      indexByKey.set(key, days.length);
      days.push({ dateKey: key, label, count: 0 });
    }

    for (const { req } of entries) {
      const ms = req.createdAt?.toMillis() ?? req.updatedAt?.toMillis();
      if (!ms) {
        continue;
      }
      const key = toLocalDateKey(ms);
      const idx = indexByKey.get(key);
      if (idx !== undefined) {
        days[idx].count += 1;
      }
    }

    return days;
  }, [entries, nowMs, i18n.language]);

  const topUrgent = useMemo(() => {
    return entries
      .filter(({ req }) => req.status === 'pending' || req.status === 'assigned')
      .sort((a, b) => {
        const aEscalated = Boolean(a.escalation?.isEscalated);
        const bEscalated = Boolean(b.escalation?.isEscalated);
        if (aEscalated !== bEscalated) {
          return aEscalated ? -1 : 1;
        }
        if (aEscalated && bEscalated) {
          return (b.escalation?.elapsedMs ?? 0) - (a.escalation?.elapsedMs ?? 0);
        }
        if (b.liveScore !== a.liveScore) {
          return b.liveScore - a.liveScore;
        }
        const aMs = a.req.createdAt?.toMillis() ?? 0;
        const bMs = b.req.createdAt?.toMillis() ?? 0;
        return aMs - bMs;
      })
      .slice(0, 5);
  }, [entries]);

  const activeResources = useMemo(() => {
    return [...resources]
      .filter((r) => r.active)
      .sort((a, b) => {
        const aRatio = a.total > 0 ? a.available / a.total : 1;
        const bRatio = b.total > 0 ? b.available / b.total : 1;
        return aRatio - bRatio;
      });
  }, [resources]);

  const hasNonCancelled = useMemo(
    () => entries.some(({ req }) => req.status !== 'cancelled'),
    [entries]
  );

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 flex flex-col items-center justify-center gap-3 text-slate-600">
        <Loader2 className="w-6 h-6 animate-spin text-navy-800" aria-hidden="true" />
        <p className="text-sm">{t('requests.loading')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 6 Overview KPI cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 text-slate-600">
            <span className="text-xs sm:text-sm font-medium">{t('overview.metrics.pending')}</span>
            <ClipboardList className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-bold text-slate-900 tabular-nums">
            {metrics.pending}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 text-slate-600">
            <span className="text-xs sm:text-sm font-medium">{t('overview.metrics.assigned')}</span>
            <Truck className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-bold text-navy-900 tabular-nums">
            {metrics.assigned}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 text-slate-600">
            <span className="text-xs sm:text-sm font-medium">
              {t('overview.metrics.resolvedToday')}
            </span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-bold text-emerald-700 tabular-nums">
            {metrics.resolvedToday}
          </p>
        </div>

        <div className="bg-white border border-red-200/80 rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 text-slate-600">
            <span className="text-xs sm:text-sm font-medium">
              {t('overview.metrics.criticalOpen')}
            </span>
            <AlertOctagon className="w-4 h-4 text-red-600 shrink-0" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-bold text-red-700 tabular-nums">
            {metrics.criticalOpen}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 text-slate-600">
            <span className="text-xs sm:text-sm font-medium">
              {t('overview.metrics.peopleAffected')}
            </span>
            <Users className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-bold text-slate-900 tabular-nums">
            {metrics.peopleAffected}
          </p>
        </div>

        <div className="bg-white border border-emerald-200/80 rounded-xl p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2 text-slate-600">
            <span className="text-xs sm:text-sm font-medium">
              {t('pages.coordinator.metrics.activeShelters')}
            </span>
            <Building2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl sm:text-3xl font-bold text-emerald-700 tabular-nums">
            {sheltersLoading ? '—' : activeSheltersCount}
          </p>
        </div>
      </div>

      {/* Resource shortage alert panel (Estimate) */}
      <ResourceShortagePanel
        entries={entries}
        resources={resources}
        resourcesLoading={resourcesLoading}
      />

      {/* Lazy-loaded analytics charts */}
      <Suspense
        fallback={
          <div className="bg-white border border-slate-200 rounded-xl p-10 flex items-center justify-center gap-2 text-sm text-slate-600">
            <Loader2 className="w-5 h-5 animate-spin text-navy-800" aria-hidden="true" />
            <span>{t('overview.loadingCharts')}</span>
          </div>
        }
      >
        <LazyOverviewCharts
          categoryData={categoryData}
          priorityData={priorityData}
          dailyData={dailyData}
          hasAnyRequests={hasNonCancelled}
        />
      </Suspense>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Top 5 most urgent */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">{t('overview.topUrgentTitle')}</h3>
            <p className="text-xs text-slate-500 mt-0.5">{t('overview.topUrgentSubtitle')}</p>
          </div>

          {topUrgent.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              {t('overview.topUrgentEmpty')}
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {topUrgent.map(({ req, effectivePriority, liveScore, escalation }) => (
                <li key={req.id} className={escalation?.isEscalated ? 'bg-red-50/35' : ''}>
                  <button
                    type="button"
                    onClick={() => onOpenRequest(req)}
                    className="w-full text-left px-5 py-3.5 hover:bg-slate-50/80 transition-colors flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-navy-900 tabular-nums">
                          {req.shortId}
                        </span>
                        {escalation && <EscalationBadge state={escalation} compact />}
                        {req.category && (() => {
                          const CatIcon = getCategoryIcon(req.category);
                          return (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600">
                              <CatIcon className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                              <span>{t(`categories.${req.category}`)}</span>
                            </span>
                          );
                        })()}
                        {liveScore >= 0 && (
                          <span className="text-xs font-semibold text-slate-800 tabular-nums">
                            {liveScore}/100
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 truncate">{req.description}</p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>
                            {req.city}, {req.stateName}
                          </span>
                        </span>
                        <span className="tabular-nums">
                          {t('requests.peopleCount', { count: req.peopleCount })}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {effectivePriority && <PriorityBadge level={effectivePriority} />}
                      <RequestStatusBadge status={req.status} />
                      <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Resource stock */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {t('overview.resourceStockTitle')}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {t('overview.resourceStockSubtitle')}
              </p>
            </div>
            <button
              type="button"
              onClick={onGoToResources}
              className="text-xs font-semibold text-navy-800 hover:underline whitespace-nowrap"
            >
              {t('overview.manageResources')}
            </button>
          </div>

          {resourcesLoading ? (
            <div className="p-8 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              <span>{t('requests.loading')}</span>
            </div>
          ) : activeResources.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <Package className="w-6 h-6 text-slate-400 mx-auto" aria-hidden="true" />
              <p className="text-xs text-slate-500">{t('overview.resourceStockEmpty')}</p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {activeResources.map((res) => {
                const pct =
                  res.total > 0 ? Math.max(0, Math.min(100, Math.round((res.available / res.total) * 100))) : 0;
                const isLowStock = res.total > 0 && res.available / res.total < 0.2;
                const TypeIcon = getResourceTypeIcon(res.type);

                return (
                  <li key={res.id} className="px-5 py-3.5 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate flex items-center gap-1.5">
                          <TypeIcon className="w-3.5 h-3.5 text-navy-800 shrink-0" aria-hidden="true" />
                          <span className="truncate">{res.name}</span>
                        </p>
                        <p className="text-xs text-slate-500">
                          {t(`resources.types.${res.type}`)} · {formatResourceLocation(res)}
                        </p>
                      </div>
                      <div className="text-right shrink-0 space-y-0.5">
                        <p
                          className={`text-sm font-bold tabular-nums ${
                            isLowStock ? 'text-red-700' : 'text-slate-900'
                          }`}
                        >
                          {res.available} / {res.total}
                        </p>
                        {isLowStock && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700">
                            <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>{t('overview.lowStock')}</span>
                          </span>
                        )}
                      </div>
                    </div>

                    <div
                      className="w-full h-2 bg-slate-100 rounded-full overflow-hidden"
                      role="progressbar"
                      aria-valuenow={pct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={res.name}
                    >
                      <div
                        className={`h-full rounded-full transition-all ${
                          isLowStock ? 'bg-red-600' : pct < 50 ? 'bg-amber-500' : 'bg-emerald-600'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
