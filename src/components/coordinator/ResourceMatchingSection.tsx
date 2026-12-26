import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  MapPin,
  Package,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import type { EmergencyRequest } from '../../lib/requestService';
import type { UserProfile } from '../../lib/userService';
import type { TriagePriority } from '../../lib/scoring';
import type { LocalizedReason } from '../../lib/keywordFallback';
import { extractFirestoreErrorCode } from '../../lib/firebase';
import { getResourceTypeIcon } from '../../lib/domainIcons';
import {
  assignResourceTransaction,
  CATEGORY_SUGGESTED_RESOURCE_TYPES,
  fetchMatchReason,
  formatDistance,
  formatResourceLocation,
  getSuggestedMatchesByType,
  getTopMatchingResources,
  isReturnableResourceType,
  RESOURCE_TYPES,
  unassignResourceTransaction,
  type MatchedResource,
  type MatchReasonOutcome,
  type ReliefResource,
  type ResourceAssignment,
  type ResourceType,
} from '../../lib/resourceService';
import { upsertPublicPinFromRequest } from '../../lib/publicPinService';

interface ResourceMatchingSectionProps {
  request: EmergencyRequest;
  effectivePriority: TriagePriority | null;
  profile: UserProfile;
  userId: string;
  getIdToken: () => Promise<string>;
  resources: ReliefResource[];
  requestAssignments: ResourceAssignment[];
}

function getLocalizedText(reason: LocalizedReason, language: string): string {
  const code = language.slice(0, 2).toLowerCase();
  if (code === 'hi') {
    return reason.hi || reason.en;
  }
  if (code === 'gu') {
    return reason.gu || reason.en;
  }
  return reason.en;
}

export function ResourceMatchingSection({
  request,
  effectivePriority,
  profile,
  userId,
  getIdToken,
  resources,
  requestAssignments,
}: ResourceMatchingSectionProps) {
  const { t, i18n } = useTranslation();

  const suggestedTypes = request.category
    ? CATEGORY_SUGGESTED_RESOURCE_TYPES[request.category] ?? []
    : [];
  const hasSuggestedTypes = suggestedTypes.length > 0;

  const [manualType, setManualType] = useState<ResourceType | 'all'>('all');
  const [showManual, setShowManual] = useState(!hasSuggestedTypes);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [unassigningId, setUnassigningId] = useState<string | null>(null);
  const [confirmUnassignId, setConfirmUnassignId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ key: string; code?: string } | null>(null);
  const [actionSuccessKey, setActionSuccessKey] = useState<string | null>(null);

  const [reasonCache, setReasonCache] = useState<Record<string, MatchReasonOutcome>>({});
  const [loadingReasonKey, setLoadingReasonKey] = useState<string | null>(null);
  const requestedKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setManualType('all');
    setShowManual(!hasSuggestedTypes);
    setActionError(null);
    setActionSuccessKey(null);
    setConfirmUnassignId(null);
  }, [request.id, hasSuggestedTypes]);

  const activeAssignments = useMemo(
    () => requestAssignments.filter((a) => a.status === 'active'),
    [requestAssignments]
  );

  // Ordered nearest available resource for EACH suggested type for this category
  const suggestedMatches = useMemo(
    () => getSuggestedMatchesByType(request, resources, profile),
    [request, resources, profile]
  );

  const suggestedResourceIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of suggestedMatches) {
      if (entry.match) {
        ids.add(entry.match.resource.id);
      }
    }
    return ids;
  }, [suggestedMatches]);

  // Manual pool so coordinators can pick ANY resource (other type or additional unit)
  const manualMatches = useMemo(() => {
    const all = getTopMatchingResources(request, resources, profile, manualType, 12);
    if (manualType === 'all' && hasSuggestedTypes) {
      return all.filter((m) => !suggestedResourceIds.has(m.resource.id)).slice(0, 6);
    }
    return all.slice(0, 6);
  }, [request, resources, profile, manualType, hasSuggestedTypes, suggestedResourceIds]);

  // Best match for AI one-line reason: first available suggested match (in order), or first manual match
  const bestMatch: MatchedResource | null = useMemo(() => {
    for (const entry of suggestedMatches) {
      if (entry.match) {
        return entry.match;
      }
    }
    return manualMatches[0] ?? null;
  }, [suggestedMatches, manualMatches]);

  const bestMatchKey = bestMatch
    ? `${request.id}:${bestMatch.resource.id}:${bestMatch.resource.available}:${request.category ?? 'none'}`
    : null;

  const isOpenRequest = request.status === 'pending' || request.status === 'assigned';

  // Fetch Gemini one-line match reason strictly for the #1 best match (once per match state)
  useEffect(() => {
    if (!isOpenRequest || !bestMatch || !bestMatchKey) {
      return;
    }
    if (reasonCache[bestMatchKey] || requestedKeysRef.current.has(bestMatchKey)) {
      return;
    }
    requestedKeysRef.current.add(bestMatchKey);
    let cancelled = false;
    setLoadingReasonKey(bestMatchKey);

    void getIdToken()
      .then((token) => fetchMatchReason(token, request, effectivePriority, bestMatch))
      .then((outcome) => {
        if (!cancelled) {
          setReasonCache((prev) => ({ ...prev, [bestMatchKey]: outcome }));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setReasonCache((prev) => ({
            ...prev,
            [bestMatchKey]: { reason: null, source: 'template', errorCode: 'NETWORK_ERROR' },
          }));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingReasonKey((prev) => (prev === bestMatchKey ? null : prev));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpenRequest, bestMatch, bestMatchKey, getIdToken, request, effectivePriority, reasonCache]);

  const handleAssign = async (res: ReliefResource, keySuffix: string) => {
    const qtyKey = `${keySuffix}:${res.id}`;
    const rawQty = quantities[qtyKey] ?? '1';
    const qty = Number(rawQty);
    if (!Number.isInteger(qty) || qty < 1 || qty > res.available) {
      setActionError({ key: 'matching.invalidQuantity' });
      setActionSuccessKey(null);
      return;
    }

    setAssigningId(qtyKey);
    setActionError(null);
    setActionSuccessKey(null);
    try {
      await assignResourceTransaction(request.id, res.id, qty, userId);
      try {
        await upsertPublicPinFromRequest(request, {
          status: 'assigned',
          priority: effectivePriority ?? request.priority,
        });
      } catch {
        // Non-blocking: assignment itself succeeded
      }
      setActionSuccessKey('matching.assignSuccess');
      setQuantities((prev) => ({ ...prev, [qtyKey]: '1' }));
    } catch (error) {
      const msg = error instanceof Error ? error.message : '';
      if (msg === 'INSUFFICIENT_STOCK' || msg === 'STOCK_OUT_OF_BOUNDS') {
        setActionError({ key: 'matching.insufficientStock' });
      } else if (msg === 'RESOURCE_INACTIVE') {
        setActionError({ key: 'matching.resourceInactive' });
      } else {
        setActionError({
          key: 'matching.assignError',
          code: extractFirestoreErrorCode(error),
        });
      }
    } finally {
      setAssigningId(null);
    }
  };

  const handleUnassign = async (assignment: ResourceAssignment) => {
    setUnassigningId(assignment.id);
    setActionError(null);
    setActionSuccessKey(null);
    try {
      await unassignResourceTransaction(profile, assignment, userId);
      const remainingActiveCount = activeAssignments.filter((a) => a.id !== assignment.id).length;
      try {
        await upsertPublicPinFromRequest(request, {
          status: remainingActiveCount > 0 ? 'assigned' : 'pending',
          priority: effectivePriority ?? request.priority,
        });
      } catch {
        // Non-blocking: unassign itself succeeded
      }
      setConfirmUnassignId(null);
      setActionSuccessKey('matching.unassignSuccess');
    } catch (error) {
      setActionError({
        key: 'matching.unassignError',
        code: extractFirestoreErrorCode(error),
      });
    } finally {
      setUnassigningId(null);
    }
  };

  const bestMatchOutcome = bestMatchKey ? reasonCache[bestMatchKey] : undefined;

  const renderMatchCard = (
    match: MatchedResource,
    keySuffix: string,
    isBest: boolean,
    orderIndex?: number
  ) => {
    const { resource, distanceMeters } = match;
    const TypeIcon = getResourceTypeIcon(resource.type);
    const qtyKey = `${keySuffix}:${resource.id}`;
    const qtyStr = quantities[qtyKey] ?? '1';
    const isAssigning = assigningId === qtyKey;
    const returnable = isReturnableResourceType(resource.type);

    return (
      <li
        key={qtyKey}
        className={`rounded-xl border p-3.5 space-y-2.5 ${
          isBest ? 'border-navy-800/30 bg-blue-50/30' : 'border-slate-200 bg-white'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              {typeof orderIndex === 'number' && (
                <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                  {orderIndex + 1}.
                </span>
              )}
              <TypeIcon className="w-4 h-4 text-navy-800 shrink-0" aria-hidden="true" />
              <span className="text-sm font-semibold text-slate-900">{resource.name}</span>
              {isBest && (
                <span className="text-[11px] font-semibold text-navy-900 bg-blue-100 border border-blue-200 rounded px-1.5 py-0.5 whitespace-nowrap">
                  {t('matching.bestMatch')}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-600">
              <span className="font-medium text-slate-700">
                {t(`resources.types.${resource.type}`)}
              </span>
              <span aria-hidden="true">·</span>
              <span>{returnable ? t('resources.returnable') : t('resources.consumable')}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 tabular-nums">
                <MapPin className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                <span>{formatDistance(distanceMeters)}</span>
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums font-medium text-slate-800">
                {t('matching.stockLabel', {
                  available: resource.available,
                  total: resource.total,
                })}
              </span>
            </div>
            <p className="text-xs text-slate-500">{formatResourceLocation(resource)}</p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label className="sr-only" htmlFor={`qty-${qtyKey}`}>
              {t('matching.quantityLabel')}
            </label>
            <input
              id={`qty-${qtyKey}`}
              type="number"
              min={1}
              max={resource.available}
              step={1}
              value={qtyStr}
              onChange={(e) =>
                setQuantities((prev) => ({ ...prev, [qtyKey]: e.target.value }))
              }
              className="w-16 min-h-[34px] px-2 py-1 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-900 tabular-nums"
            />
            <button
              type="button"
              disabled={isAssigning || assigningId !== null}
              onClick={() => void handleAssign(resource, keySuffix)}
              className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 text-xs font-semibold text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              {isAssigning && (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
              )}
              <span>{t('matching.confirmAssign')}</span>
            </button>
          </div>
        </div>

        {isBest && (
          <div className="flex items-start gap-2 text-xs text-slate-700 bg-white border border-slate-200 rounded-lg px-3 py-2">
            <Sparkles className="w-3.5 h-3.5 text-navy-800 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5">
              {loadingReasonKey === bestMatchKey ? (
                <span className="text-slate-500">{t('matching.loadingReason')}</span>
              ) : bestMatchOutcome?.source === 'gemini' && bestMatchOutcome.reason ? (
                <p>{getLocalizedText(bestMatchOutcome.reason, i18n.language)}</p>
              ) : (
                <p>
                  {t('matching.templateReason', {
                    type: t(`resources.types.${resource.type}`),
                    distance: formatDistance(distanceMeters),
                    available: resource.available,
                    people: request.peopleCount,
                  })}
                </p>
              )}
              {bestMatchOutcome?.source === 'template' && bestMatchOutcome.errorCode && (
                <span className="inline-block font-mono text-[10px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
                  {t('matching.templateBadge')} · {bestMatchOutcome.errorCode}
                </span>
              )}
            </div>
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="border border-slate-200 rounded-xl p-4 space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-slate-900">{t('matching.title')}</h3>
        <p className="text-xs text-slate-500 mt-0.5">
          {hasSuggestedTypes ? t('matching.multiSubtitle') : t('matching.manualHint')}
        </p>
      </div>

      {actionError && (
        <div
          role="alert"
          className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800"
        >
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <p>{t(actionError.key)}</p>
            {actionError.code && (
              <p className="font-mono text-[11px] text-red-700">
                {t('analysis.errorCodeLabel', { code: actionError.code })}
              </p>
            )}
          </div>
        </div>
      )}

      {actionSuccessKey && (
        <div className="flex items-center gap-2 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
          <span>{t(actionSuccessKey)}</span>
        </div>
      )}

      {/* Active assignments for this request (multiple supported) */}
      {activeAssignments.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-700">
            {t('matching.activeAssignments')} ({activeAssignments.length})
          </p>
          <ul className="space-y-2">
            {activeAssignments.map((asg) => {
              const isBusy = unassigningId === asg.id;
              const isConfirming = confirmUnassignId === asg.id;
              const linkedResource = resources.find((r) => r.id === asg.resourceId);
              const locationLabel = linkedResource
                ? formatResourceLocation(linkedResource)
                : `${asg.city}, ${asg.stateName}`;
              const TypeIcon = getResourceTypeIcon(asg.resourceType);

              return (
                <li
                  key={asg.id}
                  className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 text-xs"
                >
                  <div className="space-y-0.5">
                    <p className="font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                      <TypeIcon className="w-3.5 h-3.5 text-navy-800 shrink-0" aria-hidden="true" />
                      <span>{asg.resourceName}</span>
                      <span className="font-normal text-slate-500">
                        ({t(`resources.types.${asg.resourceType}`)})
                      </span>
                    </p>
                    <p className="inline-flex items-center gap-1 text-slate-600">
                      <MapPin className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                      <span>{locationLabel}</span>
                    </p>
                    <p className="text-slate-600 tabular-nums">
                      {t('matching.assignedQty', { count: asg.quantity })} ·{' '}
                      {isReturnableResourceType(asg.resourceType)
                        ? t('resources.returnable')
                        : t('resources.consumable')}
                    </p>
                  </div>

                  {isOpenRequest && (
                    <div className="flex items-center gap-1.5">
                      {isConfirming ? (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleUnassign(asg)}
                            className="inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 rounded-md whitespace-nowrap"
                          >
                            {isBusy && <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />}
                            <span>{t('matching.confirmUnassign')}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmUnassignId(null)}
                            className="min-h-[32px] px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
                          >
                            {t('common.cancel')}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmUnassignId(asg.id)}
                          className="inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-md whitespace-nowrap"
                        >
                          <RotateCcw className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>{t('matching.unassign')}</span>
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Ordered suggested resources (one nearest available per suggested type) */}
      {isOpenRequest && hasSuggestedTypes && (
        <div className="space-y-2.5">
          <p className="text-xs font-semibold text-slate-700">{t('matching.suggestedOrderLabel')}</p>
          <ul className="space-y-2.5">
            {suggestedMatches.map((entry, idx) => {
              if (entry.match) {
                const isBest = bestMatch?.resource.id === entry.match.resource.id && bestMatchKey !== null;
                return renderMatchCard(entry.match, `suggested-${entry.type}`, isBest, idx);
              }
              const MissingIcon = getResourceTypeIcon(entry.type);
              return (
                <li
                  key={`missing-${entry.type}`}
                  className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-3.5 py-2.5 text-xs text-slate-600"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[11px] font-bold text-slate-400 tabular-nums">
                      {idx + 1}.
                    </span>
                    <MissingIcon className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                    <span className="font-medium text-slate-700">
                      {t(`resources.types.${entry.type}`)}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500 whitespace-nowrap">
                    {t('matching.typeUnavailable')}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Manual resource picker (always accessible so coordinator can assign any other resource) */}
      {isOpenRequest && (
        <div className="space-y-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {hasSuggestedTypes ? (
              <button
                type="button"
                onClick={() => setShowManual((prev) => !prev)}
                className="text-xs font-semibold text-navy-800 hover:underline"
              >
                {showManual ? t('matching.hideManualPicker') : t('matching.pickAnotherResource')}
              </button>
            ) : (
              <p className="text-xs font-semibold text-slate-700">
                {t('matching.pickResourceTitle')}
              </p>
            )}

            {showManual && (
              <label className="inline-flex items-center gap-2 text-xs text-slate-600">
                <span className="font-medium">{t('resources.typeLabel')}</span>
                <select
                  value={manualType}
                  onChange={(e) => setManualType(e.target.value as ResourceType | 'all')}
                  className="min-h-[34px] px-2 py-1 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                >
                  <option value="all">{t('resources.allTypes')}</option>
                  {RESOURCE_TYPES.map((rt) => (
                    <option key={rt} value={rt}>
                      {t(`resources.types.${rt}`)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {showManual && (
            manualMatches.length === 0 ? (
              <div className="flex items-center gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                <Package className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                <span>{t('matching.noMatches')}</span>
              </div>
            ) : (
              <ul className="space-y-2.5">
                {manualMatches.map((match) =>
                  renderMatchCard(
                    match,
                    `manual-${manualType}`,
                    !hasSuggestedTypes && bestMatch?.resource.id === match.resource.id
                  )
                )}
              </ul>
            )
          )}
        </div>
      )}
    </div>
  );
}
