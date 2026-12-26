import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Layers,
  MapPin,
  Users,
} from 'lucide-react';
import { PriorityBadge } from '../PriorityBadge';
import { RequestStatusBadge } from '../RequestStatusBadge';
import { EmptyState } from '../EmptyState';
import { IncidentClusterMap } from '../map/IncidentClusterMap';
import { formatRequestTimestamp, type EmergencyRequest } from '../../lib/requestService';
import type { IncidentCluster } from '../../lib/clustering';
import type { TriagePriority } from '../../lib/scoring';

interface IncidentsTabProps {
  clusters: IncidentCluster[];
  duplicateIds: Set<string>;
  priorities: Map<string, TriagePriority | null>;
  loading: boolean;
  onOpenRequest: (req: EmergencyRequest) => void;
}

export function IncidentsTab({
  clusters,
  duplicateIds,
  priorities,
  loading,
  onOpenRequest,
}: IncidentsTabProps) {
  const { t } = useTranslation();
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-600">
        {t('requests.loading')}
      </div>
    );
  }

  if (clusters.length === 0) {
    return (
      <EmptyState
        icon={Layers}
        title={t('incidents.emptyTitle')}
        body={t('incidents.emptyBody')}
      />
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-xs sm:text-sm text-slate-600">{t('incidents.subtitle')}</p>

      {clusters.map((cluster, index) => {
        const isExpanded = expandedId === cluster.id || (expandedId === null && index === 0);
        const categoryEntries = Object.entries(cluster.categoryCounts).filter(
          ([, count]) => typeof count === 'number' && count > 0
        ) as Array<[string, number]>;

        return (
          <article
            key={cluster.id}
            className="bg-white border border-slate-200 rounded-xl overflow-hidden"
          >
            <div className="p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-bold text-navy-900">
                      {t('incidents.groupLabel', { num: index + 1 })}
                    </h3>
                    <span className="text-xs text-slate-500 font-mono tabular-nums">
                      ({cluster.anchor.shortId})
                    </span>
                    {cluster.duplicateCount > 0 && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2 py-0.5 whitespace-nowrap">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                        <span>{t('incidents.possibleDuplicate')}</span>
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-600">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                      <span>
                        {cluster.anchor.city}, {cluster.anchor.stateName}
                      </span>
                    </span>
                    <span className="tabular-nums font-medium text-slate-800">
                      {t('incidents.totalRequests', { count: cluster.totalRequests })}
                    </span>
                    <span className="inline-flex items-center gap-1 tabular-nums font-medium text-slate-800">
                      <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                      <span>{t('incidents.totalPeople', { count: cluster.totalPeople })}</span>
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {cluster.highestPriority && <PriorityBadge level={cluster.highestPriority} />}
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? '__none__' : cluster.id)}
                    className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-navy-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <span>{isExpanded ? t('requests.hideDetails') : t('incidents.showGroup')}</span>
                    {isExpanded ? (
                      <ChevronUp className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                <span className="font-medium text-slate-500">{t('incidents.categoriesLabel')}:</span>
                {categoryEntries.map(([cat, count]) => (
                  <span
                    key={cat}
                    className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 tabular-nums"
                  >
                    {cat === 'unclassified' ? t('analysis.unanalysed') : t(`categories.${cat}`)}:{' '}
                    <strong className="text-slate-900">{count}</strong>
                  </span>
                ))}
              </div>
            </div>

            {isExpanded && (
              <div className="p-5 bg-slate-50 border-t border-slate-200 grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="space-y-2.5">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {t('incidents.requestsInGroup')}
                  </h4>
                  <ul className="divide-y divide-slate-200 bg-white border border-slate-200 rounded-xl overflow-hidden">
                    {cluster.requests.map((req) => {
                      const reqPriority = priorities.get(req.id) ?? null;
                      const isDup = duplicateIds.has(req.id);
                      return (
                        <li key={req.id}>
                          <button
                            type="button"
                            onClick={() => onOpenRequest(req)}
                            className="w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors space-y-1.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-bold text-navy-900 tabular-nums">
                                  {req.shortId}
                                </span>
                                {isDup && (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 whitespace-nowrap">
                                    <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" aria-hidden="true" />
                                    <span>{t('incidents.possibleDuplicate')}</span>
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5">
                                {reqPriority && <PriorityBadge level={reqPriority} />}
                                <RequestStatusBadge status={req.status} />
                              </div>
                            </div>
                            <p className="text-xs text-slate-700 line-clamp-2">{req.description}</p>
                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 tabular-nums">
                              <span>{t('requests.peopleCount', { count: req.peopleCount })}</span>
                              {req.category && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{t(`categories.${req.category}`)}</span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span>{formatRequestTimestamp(req.createdAt)}</span>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>

                <div className="space-y-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {t('incidents.mapLabel')}
                  </h4>
                  <IncidentClusterMap
                    anchor={cluster.anchor}
                    requests={cluster.requests}
                    priorities={priorities}
                    heightClass="h-64"
                    ariaLabel={t('incidents.groupLabel', { num: index + 1 })}
                    onSelectRequest={onOpenRequest}
                  />
                  <p className="text-[11px] text-slate-500">{t('incidents.radiusNote')}</p>
                </div>
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
