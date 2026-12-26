import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Loader2,
  MapPin,
  Users,
} from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { RequestStatusBadge } from '../components/RequestStatusBadge';
import { PriorityBadge } from '../components/PriorityBadge';
import { RequestTimeline } from '../components/RequestTimeline';
import { LeafletPinMap } from '../components/map/LeafletPinMap';
import { useAuth } from '../contexts/AuthContext';
import {
  formatRequestTimestamp,
  subscribeMyRequests,
  updateRequestStatus,
  type EmergencyRequest,
} from '../lib/requestService';
import {
  subscribeMyAssignments,
  type ResourceAssignment,
} from '../lib/resourceService';
import { deletePublicPin } from '../lib/publicPinService';

export function MyRequestsPage() {
  const { t } = useTranslation();
  const { user } = useAuth();

  const [requests, setRequests] = useState<EmergencyRequest[]>([]);
  const [assignments, setAssignments] = useState<ResourceAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!user) {
      return;
    }
    setLoading(true);
    setErrorKey(null);
    const unsubRequests = subscribeMyRequests(
      user.uid,
      (items) => {
        setRequests(items);
        setLoading(false);
        setExpandedId((prev) => prev ?? items[0]?.id ?? null);
      },
      () => {
        setErrorKey('requests.loadError');
        setLoading(false);
      }
    );
    const unsubAssignments = subscribeMyAssignments(
      user.uid,
      (items) => {
        setAssignments(items);
      },
      () => {
        // Non-blocking: request list remains usable even if assignment types fail to load
      }
    );
    return () => {
      unsubRequests();
      unsubAssignments();
    };
  }, [user]);

  const getActiveTypesForRequest = (requestId: string): string[] => {
    const types = new Set<string>();
    for (const asg of assignments) {
      if (asg.requestId === requestId && asg.status === 'active') {
        types.add(asg.resourceType);
      }
    }
    return Array.from(types);
  };

  const handleCancel = async (req: EmergencyRequest) => {
    if (!user || req.status !== 'pending') {
      return;
    }
    setBusyId(req.id);
    setErrorKey(null);
    try {
      await updateRequestStatus(req.id, 'cancelled', user.uid);
      // Best-effort cleanup of the approximate public map pin (may not exist yet if never analysed)
      try {
        await deletePublicPin(req.id);
      } catch {
        // Non-blocking: coordinator dashboard also cleans up stale cancelled pins
      }
      setConfirmCancelId(null);
    } catch {
      setErrorKey('requests.updateError');
    } finally {
      setBusyId(null);
    }
  };

  const renderFlags = (req: EmergencyRequest) => {
    const labels: string[] = [];
    if (req.flags.lifeInDanger) {
      labels.push(t('requestForm.flags.lifeInDanger'));
    }
    if (req.flags.medicalNeed) {
      labels.push(t('requestForm.flags.medicalNeed'));
    }
    if (req.flags.vulnerableGroup) {
      labels.push(t('requestForm.flags.vulnerableGroup'));
    }
    if (labels.length === 0) {
      return null;
    }
    return (
      <p className="text-xs font-medium text-red-700">
        {labels.join(' · ')}
      </p>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('pages.myRequests.title')}
        subtitle={t('pages.myRequests.subtitle')}
      />

      {errorKey && (
        <div
          role="alert"
          className="flex items-center gap-2.5 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
        >
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" aria-hidden="true" />
          <span>{t(errorKey)}</span>
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 flex flex-col items-center justify-center gap-3 text-slate-600">
          <Loader2 className="w-6 h-6 animate-spin text-navy-800" aria-hidden="true" />
          <p className="text-sm">{t('requests.loading')}</p>
        </div>
      ) : requests.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title={t('pages.myRequests.emptyTitle')}
          body={t('requests.myEmptyBody')}
          actionLabel={t('pages.myRequests.emptyAction')}
          actionTo="/request-help"
        />
      ) : (
        <div className="space-y-4">
          {requests.map((req) => {
            const isExpanded = expandedId === req.id;
            const isConfirming = confirmCancelId === req.id;
            const isBusy = busyId === req.id;
            const assignedTypes = getActiveTypesForRequest(req.id);

            return (
              <article
                key={req.id}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden"
              >
                <div className="p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-bold text-sm text-navy-900 tabular-nums">
                          {req.shortId}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {formatRequestTimestamp(req.createdAt)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                          <span>
                            {req.city}, {req.stateName}
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                          <span>{t('requests.peopleCount', { count: req.peopleCount })}</span>
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {req.priority && <PriorityBadge level={req.priority} />}
                      <RequestStatusBadge status={req.status} />
                    </div>
                  </div>

                  {req.status === 'assigned' && assignedTypes.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-blue-900 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
                      <span>{t('matching.citizenAssignedLabel')}:</span>
                      <span className="font-semibold">
                        {assignedTypes.map((typeKey) => t(`resources.types.${typeKey}`)).join(', ')}
                      </span>
                    </div>
                  )}

                  <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                    {req.description}
                  </p>

                  {renderFlags(req)}

                  <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : req.id)}
                      className="inline-flex items-center gap-1.5 text-sm font-medium text-navy-800 hover:text-navy-900 min-h-[38px]"
                    >
                      <span>{isExpanded ? t('requests.hideDetails') : t('requests.showDetails')}</span>
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>

                    {req.status === 'pending' && (
                      <div className="flex items-center gap-2">
                        {isConfirming ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleCancel(req)}
                              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                            >
                              {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                              <span>{t('requests.confirmCancel')}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmCancelId(null)}
                              className="inline-flex items-center min-h-[38px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                            >
                              {t('common.cancel')}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmCancelId(req.id)}
                            className="inline-flex items-center min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg transition-colors whitespace-nowrap"
                          >
                            {t('requests.cancelRequest')}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {isExpanded && (
                  <div className="p-5 bg-slate-50 border-t border-slate-200 grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="space-y-4">
                      {req.landmark && (
                        <div className="text-sm">
                          <p className="text-xs font-medium text-slate-500">
                            {t('requestForm.landmarkLabel')}
                          </p>
                          <p className="text-slate-800 mt-0.5">{req.landmark}</p>
                        </div>
                      )}
                      <div className="text-sm">
                        <p className="text-xs font-medium text-slate-500">
                          {t('requestForm.phoneLabel')}
                        </p>
                        <p className="text-slate-800 mt-0.5 tabular-nums">{req.phone}</p>
                      </div>
                      <div className="pt-2 border-t border-slate-200">
                        <h3 className="text-sm font-semibold text-slate-900 mb-3">
                          {t('requests.timelineTitle')}
                        </h3>
                        <RequestTimeline history={req.statusHistory} />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <LeafletPinMap
                        value={{ lat: req.lat, lng: req.lng }}
                        interactive={false}
                        heightClass="h-56"
                        ariaLabel={`${req.shortId} ${t('requestForm.mapLabel')}`}
                      />
                      <p className="text-xs text-slate-500 tabular-nums">
                        {req.lat.toFixed(5)}, {req.lng.toFixed(5)}
                      </p>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
