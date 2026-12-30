import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  BarChart3,
  Building2,
  CheckCircle2,
  Layers,
  LayoutDashboard,
  Loader2,
  MapPin,
  Package,
  PhoneCall,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { PriorityBadge } from '../components/PriorityBadge';
import { RequestStatusBadge } from '../components/RequestStatusBadge';
import { RequestTimeline } from '../components/RequestTimeline';
import { LeafletPinMap } from '../components/map/LeafletPinMap';
import { ResourcesTab } from '../components/coordinator/ResourcesTab';
import { IncidentsTab } from '../components/coordinator/IncidentsTab';
import { OverviewTab } from '../components/coordinator/OverviewTab';
import { SheltersTab } from '../components/coordinator/SheltersTab';
import { RoadReportsTab } from '../components/coordinator/RoadReportsTab';
import { MissingPersonsTab } from '../components/coordinator/MissingPersonsTab';
import { ForecastTab } from '../components/coordinator/ForecastTab';
import { ImpactTab } from '../components/coordinator/ImpactTab';
import { ResourceMatchingSection } from '../components/coordinator/ResourceMatchingSection';
import { EscalationBadge } from '../components/coordinator/EscalationBadge';
import { useAuth } from '../contexts/AuthContext';
import { extractFirestoreErrorCode } from '../lib/firebase';
import { getCategoryIcon } from '../lib/domainIcons';
import {
  calculatePriorityScore,
  REQUEST_CATEGORIES,
  TRIAGE_PRIORITIES,
  type RequestCategory,
  type TriagePriority,
} from '../lib/scoring';
import {
  analyzeRequestWithFallback,
  formatRequestTimestamp,
  getEffectivePriority,
  getLiveScoreBreakdown,
  overrideRequestPriority,
  saveRequestAnalysis,
  subscribeScopedRequests,
  type EmergencyRequest,
  type RequestStatus,
} from '../lib/requestService';
import {
  resolveRequestWithAssignmentsTransaction,
  subscribeScopedAssignments,
  subscribeScopedResources,
  type ReliefResource,
  type ResourceAssignment,
} from '../lib/resourceService';
import {
  deletePublicPin,
  isEligibleForPublicPin,
  subscribePublicPins,
  upsertPublicPinFromRequest,
  type PublicPin,
} from '../lib/publicPinService';
import {
  subscribeScopedShelters,
  type ReliefShelter,
} from '../lib/shelterService';
import {
  subscribeScopedRoadReports,
  type RoadReport,
} from '../lib/roadReportService';
import {
  subscribeScopedMissingCases,
  subscribeScopedSightings,
  type MissingPersonCase,
  type SightingReport,
} from '../lib/missingPersonsService';
import { clusterActiveRequests, detectPossibleDuplicates } from '../lib/clustering';
import { getRequestEscalationState } from '../lib/escalation';

type MainTab =
  | 'overview'
  | 'requests'
  | 'incidents'
  | 'forecast'
  | 'impact'
  | 'resources'
  | 'shelters'
  | 'roadReports'
  | 'missingPersons';
type StatusFilter = 'all' | RequestStatus;
type PriorityFilter = 'all' | TriagePriority;
type CategoryFilter = 'all' | RequestCategory;

function getLocalizedReason(
  reason: { en: string; hi: string; gu: string },
  language: string
): string {
  const code = language.slice(0, 2).toLowerCase();
  if (code === 'hi') {
    return reason.hi || reason.en;
  }
  if (code === 'gu') {
    return reason.gu || reason.en;
  }
  return reason.en;
}

export function CoordinatorPage() {
  const { t, i18n } = useTranslation();
  const { user, profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const [mainTab, setMainTab] = useState<MainTab>('overview');
  const [requests, setRequests] = useState<EmergencyRequest[]>([]);
  const [resources, setResources] = useState<ReliefResource[]>([]);
  const [shelters, setShelters] = useState<ReliefShelter[]>([]);
  const [roadReports, setRoadReports] = useState<RoadReport[]>([]);
  const [missingCases, setMissingCases] = useState<MissingPersonCase[]>([]);
  const [missingSightings, setMissingSightings] = useState<SightingReport[]>([]);
  const [assignments, setAssignments] = useState<ResourceAssignment[]>([]);
  const [publicPins, setPublicPins] = useState<PublicPin[]>([]);
  const [publicPinsLoaded, setPublicPinsLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [resourcesLoading, setResourcesLoading] = useState(true);
  const [sheltersLoading, setSheltersLoading] = useState(true);
  const [roadReportsLoading, setRoadReportsLoading] = useState(true);
  const [missingLoading, setMissingLoading] = useState(true);
  const [sightingsLoading, setSightingsLoading] = useState(true);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [escalatedOnly, setEscalatedOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmResolveId, setConfirmResolveId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [queueTick, setQueueTick] = useState(0);
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [reanalyzingId, setReanalyzingId] = useState<string | null>(null);

  const [overridePriority, setOverridePriority] = useState<TriagePriority>('high');
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideErrorKey, setOverrideErrorKey] = useState<string | null>(null);
  const [overrideSaved, setOverrideSaved] = useState(false);
  const [savingOverride, setSavingOverride] = useState(false);

  const attemptedIdsRef = useRef<Set<string>>(new Set());
  const backfilledPinIdsRef = useRef<Set<string>>(new Set());
  const isAnalyzingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const hasCriticalPending = useMemo(
    () =>
      requests.some((req) => {
        if (req.status !== 'pending') {
          return false;
        }
        return getEffectivePriority(req, nowMs) === 'critical';
      }),
    [requests, nowMs]
  );

  // Tick every second when Critical pending requests exist for live countdown; otherwise every 60s
  useEffect(() => {
    const intervalMs = hasCriticalPending ? 1000 : 60000;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [hasCriticalPending]);

  useEffect(() => {
    if (!profile) {
      return;
    }
    setLoading(true);
    setResourcesLoading(true);
    setErrorKey(null);
    const unsubRequests = subscribeScopedRequests(
      profile,
      (items) => {
        setRequests(items);
        setLoading(false);
      },
      () => {
        setErrorKey('requests.loadError');
        setLoading(false);
      }
    );

    const unsubResources = subscribeScopedResources(
      profile,
      (items) => {
        setResources(items);
        setResourcesLoading(false);
      },
      () => {
        setResourcesLoading(false);
      }
    );

    const unsubAssignments = subscribeScopedAssignments(
      profile,
      (items) => {
        setAssignments(items);
      },
      () => {
        // Non-blocking error; individual actions report exact error codes
      }
    );

    const unsubPublicPins = subscribePublicPins(
      (items) => {
        setPublicPins(items);
        setPublicPinsLoaded(true);
      },
      () => {
        setPublicPinsLoaded(true);
      }
    );

    setSheltersLoading(true);
    const unsubShelters = subscribeScopedShelters(
      profile,
      (items) => {
        setShelters(items);
        setSheltersLoading(false);
      },
      () => {
        setSheltersLoading(false);
      }
    );

    setRoadReportsLoading(true);
    const unsubRoadReports = subscribeScopedRoadReports(
      profile,
      (items) => {
        setRoadReports(items);
        setRoadReportsLoading(false);
      },
      () => {
        setRoadReportsLoading(false);
      }
    );

    setMissingLoading(true);
    const unsubMissingCases = subscribeScopedMissingCases(
      profile,
      (items) => {
        setMissingCases(items);
        setMissingLoading(false);
      },
      () => {
        setMissingLoading(false);
      }
    );

    setSightingsLoading(true);
    const unsubMissingSightings = subscribeScopedSightings(
      profile,
      (items) => {
        setMissingSightings(items);
        setSightingsLoading(false);
      },
      () => {
        setSightingsLoading(false);
      }
    );

    if (!unsubRequests) {
      setRequests([]);
      setLoading(false);
    }
    if (!unsubResources) {
      setResources([]);
      setResourcesLoading(false);
    }
    if (!unsubShelters) {
      setShelters([]);
      setSheltersLoading(false);
    }
    if (!unsubRoadReports) {
      setRoadReports([]);
      setRoadReportsLoading(false);
    }
    if (!unsubMissingCases) {
      setMissingCases([]);
      setMissingLoading(false);
    }
    if (!unsubMissingSightings) {
      setMissingSightings([]);
      setSightingsLoading(false);
    }

    return () => {
      unsubRequests?.();
      unsubResources?.();
      unsubAssignments?.();
      unsubPublicPins();
      unsubShelters?.();
      unsubRoadReports?.();
      unsubMissingCases?.();
      unsubMissingSightings?.();
    };
  }, [profile]);

  // Deep-link from Escalation Banner (?tab=requests&escalated=1) or status/priority params
  useEffect(() => {
    const tabParam = searchParams.get('tab');
    const statusParam = searchParams.get('status');
    const priorityParam = searchParams.get('priority');
    const escalatedParam = searchParams.get('escalated');
    if (!tabParam && !statusParam && !priorityParam && !escalatedParam) {
      return;
    }

    const allowedTabs: MainTab[] = [
      'overview',
      'requests',
      'incidents',
      'forecast',
      'impact',
      'resources',
      'shelters',
      'roadReports',
      'missingPersons',
    ];
    if (tabParam && allowedTabs.includes(tabParam as MainTab)) {
      setMainTab(tabParam as MainTab);
    }

    if (escalatedParam === '1' || escalatedParam === 'true') {
      setMainTab('requests');
      setStatusFilter('pending');
      setPriorityFilter('critical');
      setCategoryFilter('all');
      setEscalatedOnly(true);
    } else {
      setEscalatedOnly(false);
      const allowedStatuses: StatusFilter[] = ['all', 'pending', 'assigned', 'resolved', 'cancelled'];
      if (statusParam && allowedStatuses.includes(statusParam as StatusFilter)) {
        setStatusFilter(statusParam as StatusFilter);
      }
      const allowedPriorities: PriorityFilter[] = ['all', 'critical', 'high', 'medium', 'low'];
      if (priorityParam && allowedPriorities.includes(priorityParam as PriorityFilter)) {
        setPriorityFilter(priorityParam as PriorityFilter);
      }
    }

    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('tab');
    nextParams.delete('status');
    nextParams.delete('priority');
    nextParams.delete('escalated');
    setSearchParams(nextParams, { replace: true });
  }, [searchParams, setSearchParams]);

  // Deep-link from Live Map popup (?request=<id>)
  useEffect(() => {
    const reqParam = searchParams.get('request');
    if (!reqParam || loading) {
      return;
    }
    const found = requests.find((r) => r.id === reqParam);
    if (found) {
      setSelectedId(found.id);
      setConfirmResolveId(null);
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('request');
      setSearchParams(nextParams, { replace: true });
    }
  }, [searchParams, setSearchParams, requests, loading]);

  // Backfill missing publicPins (and remove stale pins for cancelled requests) once on dashboard load
  useEffect(() => {
    if (loading || !publicPinsLoaded || !profile) {
      return;
    }
    if (profile.role !== 'coordinator' && profile.role !== 'admin') {
      return;
    }
    const pinMap = new Map<string, PublicPin>();
    for (const pin of publicPins) {
      pinMap.set(pin.id, pin);
    }

    const tasks: Array<Promise<void>> = [];
    for (const req of requests) {
      if (backfilledPinIdsRef.current.has(req.id)) {
        continue;
      }
      const existingPin = pinMap.get(req.id);
      if (req.status === 'cancelled') {
        if (existingPin) {
          backfilledPinIdsRef.current.add(req.id);
          tasks.push(deletePublicPin(req.id).catch(() => undefined));
        }
        continue;
      }

      if (isEligibleForPublicPin(req.status, req.updatedAt, nowMs)) {
        const effectivePriority = getEffectivePriority(req, nowMs);
        const isMissing = !existingPin;
        const isDrifted =
          Boolean(existingPin) &&
          (existingPin!.status !== req.status ||
            existingPin!.category !== req.category ||
            existingPin!.priority !== effectivePriority);

        if (isMissing || isDrifted) {
          backfilledPinIdsRef.current.add(req.id);
          tasks.push(
            upsertPublicPinFromRequest(req, {
              status: req.status,
              category: req.category,
              priority: effectivePriority,
            }).catch(() => undefined)
          );
        }
      }
    }

    if (tasks.length > 0) {
      void Promise.allSettled(tasks);
    }
  }, [loading, publicPinsLoaded, publicPins, requests, profile, nowMs]);

  const runAnalysis = useCallback(
    async (req: EmergencyRequest, isManual: boolean) => {
      if (!user) {
        return;
      }
      if (isManual) {
        setReanalyzingId(req.id);
      } else {
        setAnalyzingId(req.id);
      }
      setErrorKey(null);
      setErrorCode(null);

      try {
        const idToken = await user.getIdToken();
        const outcome = await analyzeRequestWithFallback(idToken, req);
        await saveRequestAnalysis(req, user.uid, outcome, profile?.role);
        if (isEligibleForPublicPin(req.status, req.updatedAt, Date.now())) {
          const createdAtMs = req.createdAt?.toMillis() ?? req.updatedAt?.toMillis() ?? Date.now();
          const breakdown = calculatePriorityScore({
            geminiDangerToLife: outcome.result.dangerToLife,
            geminiMedicalNeed: outcome.result.medicalNeed,
            geminiVulnerablePeople: outcome.result.vulnerablePeople,
            flagLifeInDanger: req.flags.lifeInDanger,
            flagMedicalNeed: req.flags.medicalNeed,
            flagVulnerableGroup: req.flags.vulnerableGroup,
            peopleCount: req.peopleCount,
            createdAtMs,
            nowMs: Date.now(),
          });
          try {
            await upsertPublicPinFromRequest(req, {
              status: req.status,
              category: outcome.result.category,
              priority: req.priorityOverride ? req.priorityOverride.priority : breakdown.priority,
            });
          } catch {
            // Non-blocking: request analysis already saved
          }
        }
      } catch (error) {
        const code = extractFirestoreErrorCode(error);
        if (mountedRef.current) {
          setErrorKey('analysis.analysisError');
          setErrorCode(code);
        }
      } finally {
        if (mountedRef.current) {
          if (isManual) {
            setReanalyzingId((prev) => (prev === req.id ? null : prev));
          } else {
            setAnalyzingId((prev) => (prev === req.id ? null : prev));
          }
        }
      }
    },
    [user, profile?.role]
  );

  const pendingAnalysisList = useMemo(
    () =>
      requests.filter(
        (r) =>
          (r.status === 'pending' || r.status === 'assigned') &&
          r.priority === null &&
          !attemptedIdsRef.current.has(r.id)
      ),
    [requests]
  );

  // Sequentially auto-analyse unprioritised pending/assigned requests in scope, one at a time, never twice
  useEffect(() => {
    if (loading || !user || !profile) {
      return;
    }
    if (profile.role !== 'coordinator' && profile.role !== 'admin') {
      return;
    }
    if (isAnalyzingRef.current) {
      return;
    }
    const next = requests.find(
      (r) =>
        (r.status === 'pending' || r.status === 'assigned') &&
        r.priority === null &&
        !attemptedIdsRef.current.has(r.id)
    );
    if (!next) {
      return;
    }

    attemptedIdsRef.current.add(next.id);
    isAnalyzingRef.current = true;
    void runAnalysis(next, false).finally(() => {
      isAnalyzingRef.current = false;
      if (mountedRef.current) {
        setQueueTick((n) => n + 1);
      }
    });
  }, [requests, loading, user, profile, runAnalysis, queueTick]);

  const enrichedRequests = useMemo(
    () =>
      requests.map((req) => {
        const liveBreakdown = getLiveScoreBreakdown(req, nowMs);
        const effectivePriority = getEffectivePriority(req, nowMs);
        const liveScore = liveBreakdown?.totalScore ?? req.priorityScore ?? -1;
        const escalation = getRequestEscalationState(req, effectivePriority, nowMs);
        return { req, liveBreakdown, effectivePriority, liveScore, escalation };
      }),
    [requests, nowMs]
  );

  const openCount = useMemo(
    () => requests.filter((r) => r.status === 'pending' || r.status === 'assigned').length,
    [requests]
  );

  const criticalCount = useMemo(
    () =>
      enrichedRequests.filter(
        ({ req, effectivePriority }) =>
          req.status !== 'resolved' &&
          req.status !== 'cancelled' &&
          effectivePriority === 'critical'
      ).length,
    [enrichedRequests]
  );

  const duplicateIds = useMemo(() => detectPossibleDuplicates(requests), [requests]);

  const clusters = useMemo(
    () => clusterActiveRequests(requests, nowMs, duplicateIds),
    [requests, nowMs, duplicateIds]
  );

  const priorityMap = useMemo(() => {
    const map = new Map<string, TriagePriority | null>();
    for (const entry of enrichedRequests) {
      map.set(entry.req.id, entry.effectivePriority);
    }
    return map;
  }, [enrichedRequests]);

  const activeResourceCount = useMemo(
    () => resources.filter((r) => r.active).length,
    [resources]
  );

  const activeSheltersCount = useMemo(
    () => shelters.filter((s) => s.active).length,
    [shelters]
  );

  const unverifiedRoadReportsCount = useMemo(
    () => roadReports.filter((r) => r.status === 'reported').length,
    [roadReports]
  );

  const resolvedCount = useMemo(
    () => requests.filter((r) => r.status === 'resolved').length,
    [requests]
  );

  const filteredItems = useMemo(() => {
    if (escalatedOnly) {
      return enrichedRequests
        .filter(({ escalation }) => Boolean(escalation?.isEscalated))
        .sort((a, b) => (b.escalation?.elapsedMs ?? 0) - (a.escalation?.elapsedMs ?? 0));
    }

    const getPriorityRank = (priority: TriagePriority | null): number => {
      if (priority === 'critical') {
        return 0;
      }
      if (priority === null) {
        return 1; // Not yet analysed comes just after Critical
      }
      if (priority === 'high') {
        return 2;
      }
      if (priority === 'medium') {
        return 3;
      }
      return 4;
    };

    const filtered = enrichedRequests.filter(({ req, effectivePriority }) => {
      if (statusFilter !== 'all' && req.status !== statusFilter) {
        return false;
      }
      if (priorityFilter !== 'all' && effectivePriority !== priorityFilter) {
        return false;
      }
      if (categoryFilter !== 'all' && req.category !== categoryFilter) {
        return false;
      }
      return true;
    });

    return filtered.sort((a, b) => {
      const aOpen = a.req.status === 'pending' || a.req.status === 'assigned';
      const bOpen = b.req.status === 'pending' || b.req.status === 'assigned';
      if (aOpen !== bOpen) {
        return aOpen ? -1 : 1;
      }

      const aCreatedMs = a.req.createdAt?.toMillis() ?? a.req.updatedAt?.toMillis() ?? 0;
      const bCreatedMs = b.req.createdAt?.toMillis() ?? b.req.updatedAt?.toMillis() ?? 0;

      // Resolved and cancelled requests always come last, newest first regardless of priority
      if (!aOpen && !bOpen) {
        return bCreatedMs - aCreatedMs;
      }

      // Open requests: Critical, unanalysed, High, Medium, Low; newest first inside each group
      const rankDiff = getPriorityRank(a.effectivePriority) - getPriorityRank(b.effectivePriority);
      if (rankDiff !== 0) {
        return rankDiff;
      }
      return bCreatedMs - aCreatedMs;
    });
  }, [enrichedRequests, statusFilter, priorityFilter, categoryFilter, escalatedOnly]);

  const selectedEntry = useMemo(
    () => enrichedRequests.find((item) => item.req.id === selectedId) ?? null,
    [enrichedRequests, selectedId]
  );

  // Sync override form defaults when switching the opened request
  useEffect(() => {
    if (!selectedEntry) {
      return;
    }
    setOverridePriority(selectedEntry.effectivePriority ?? 'medium');
    setOverrideReason(selectedEntry.req.priorityOverride?.reason ?? '');
    setOverrideErrorKey(null);
    setOverrideSaved(false);
  }, [selectedEntry?.req.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selectedEntry) {
      return;
    }
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedId(null);
        setConfirmResolveId(null);
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [selectedEntry]);

  const handleMarkResolved = async (req: EmergencyRequest) => {
    if (!user || !profile) {
      return;
    }
    setBusyId(req.id);
    setErrorKey(null);
    setErrorCode(null);
    try {
      await resolveRequestWithAssignmentsTransaction(profile, req.id, user.uid);
      try {
        await upsertPublicPinFromRequest(req, {
          status: 'resolved',
          priority: getEffectivePriority(req, Date.now()),
        });
      } catch {
        // Non-blocking: request resolution already saved
      }
      setConfirmResolveId(null);
    } catch (error) {
      setErrorKey('requests.updateError');
      setErrorCode(extractFirestoreErrorCode(error));
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveOverride = async (req: EmergencyRequest) => {
    if (!user) {
      return;
    }
    const trimmed = overrideReason.trim();
    if (trimmed.length < 3) {
      setOverrideErrorKey('analysis.overrideReasonError');
      setOverrideSaved(false);
      return;
    }
    setSavingOverride(true);
    setOverrideErrorKey(null);
    setOverrideSaved(false);
    try {
      await overrideRequestPriority(req.id, user.uid, overridePriority, trimmed);
      if (isEligibleForPublicPin(req.status, req.updatedAt, Date.now())) {
        try {
          await upsertPublicPinFromRequest(req, {
            status: req.status,
            priority: overridePriority,
          });
        } catch {
          // Non-blocking: override already saved
        }
      }
      setOverrideSaved(true);
    } catch {
      setOverrideErrorKey('analysis.overrideError');
    } finally {
      setSavingOverride(false);
    }
  };

  const scopeLabel = profile?.scopeState
    ? profile.scopeCity
      ? `${profile.scopeCity}, ${profile.scopeState}`
      : `${profile.scopeState} (${t('coordinatorApp.wholeStateShort')})`
    : t('coordinatorApp.allRegions');

  const filterTabs: { key: StatusFilter; labelKey: string }[] = [
    { key: 'all', labelKey: 'admin.filterAll' },
    { key: 'pending', labelKey: 'requests.status.pending' },
    { key: 'assigned', labelKey: 'requests.status.assigned' },
    { key: 'resolved', labelKey: 'requests.status.resolved' },
    { key: 'cancelled', labelKey: 'requests.status.cancelled' },
  ];

  const getFlagLabels = (req: EmergencyRequest) => {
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
    return labels;
  };

  const remainingAutoCount = pendingAnalysisList.length + (analyzingId ? 1 : 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('pages.coordinator.title')}
        subtitle={t('pages.coordinator.subtitle')}
      />

      {profile && (
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-semibold text-slate-900">{t(`roles.${profile.role}`)}</span>
          <span aria-hidden="true">·</span>
          <span>
            {t('coordinatorApp.assignedScope')}:{' '}
            <span className="font-medium text-slate-900">{scopeLabel}</span>
          </span>
        </div>
      )}

      {errorKey && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
        >
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <p>{t(errorKey)}</p>
            {errorCode && (
              <p className="text-xs font-mono text-red-700/90 tabular-nums">
                {t('analysis.errorCodeLabel', { code: errorCode })}
              </p>
            )}
          </div>
        </div>
      )}

      {mainTab !== 'overview' && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs sm:text-sm font-medium text-slate-600">
              {t('pages.coordinator.metrics.openRequests')}
            </p>
            <p className="mt-2 text-2xl sm:text-3xl font-bold text-slate-900 tabular-nums">
              {loading ? '—' : openCount}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs sm:text-sm font-medium text-slate-600">
              {t('pages.coordinator.metrics.criticalCases')}
            </p>
            <p className="mt-2 text-2xl sm:text-3xl font-bold text-red-700 tabular-nums">
              {loading ? '—' : criticalCount}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs sm:text-sm font-medium text-slate-600">
              {t('resources.activeResourcesMetric')}
            </p>
            <p className="mt-2 text-2xl sm:text-3xl font-bold text-navy-900 tabular-nums">
              {resourcesLoading ? '—' : activeResourceCount}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs sm:text-sm font-medium text-slate-600">
              {t('pages.coordinator.metrics.activeShelters')}
            </p>
            <p className="mt-2 text-2xl sm:text-3xl font-bold text-emerald-700 tabular-nums">
              {sheltersLoading ? '—' : activeSheltersCount}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 col-span-2 lg:col-span-1">
            <p className="text-xs sm:text-sm font-medium text-slate-600">
              {t('pages.coordinator.metrics.resolvedToday')}
            </p>
            <p className="mt-2 text-2xl sm:text-3xl font-bold text-emerald-700 tabular-nums">
              {loading ? '—' : resolvedCount}
            </p>
          </div>
        </div>
      )}

      {/* Main workspace tabs */}
      <div className="inline-flex items-center gap-1 p-1 bg-slate-200/80 rounded-xl overflow-x-auto max-w-full print:hidden">
        <button
          type="button"
          onClick={() => setMainTab('overview')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            mainTab === 'overview'
              ? 'bg-white text-navy-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <BarChart3 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('coordinatorTabs.overview')}</span>
        </button>
        <button
          type="button"
          onClick={() => setMainTab('requests')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            mainTab === 'requests'
              ? 'bg-white text-navy-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <LayoutDashboard className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('coordinatorTabs.requests')}</span>
          <span className="text-xs font-medium text-slate-500 tabular-nums">({openCount})</span>
        </button>
        <button
          type="button"
          onClick={() => setMainTab('incidents')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            mainTab === 'incidents'
              ? 'bg-white text-navy-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Layers className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('coordinatorTabs.incidents')}</span>
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            ({clusters.length})
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMainTab('forecast')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            mainTab === 'forecast'
              ? 'bg-white text-navy-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <TrendingUp className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('coordinatorTabs.forecast')}</span>
        </button>
        <button
          type="button"
          onClick={() => setMainTab('impact')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            mainTab === 'impact'
              ? 'bg-white text-navy-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Activity className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('coordinatorTabs.impact')}</span>
        </button>
        <button
          type="button"
          onClick={() => setMainTab('resources')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            mainTab === 'resources'
              ? 'bg-white text-navy-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Package className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('coordinatorTabs.resources')}</span>
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            ({resources.length})
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMainTab('shelters')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            mainTab === 'shelters'
              ? 'bg-white text-navy-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Building2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('coordinatorTabs.shelters')}</span>
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            ({shelters.length})
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMainTab('roadReports')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            mainTab === 'roadReports'
              ? 'bg-white text-navy-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('coordinatorTabs.roadReports')}</span>
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            ({unverifiedRoadReportsCount > 0 ? unverifiedRoadReportsCount : roadReports.length})
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMainTab('missingPersons')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            mainTab === 'missingPersons'
              ? 'bg-white text-navy-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Users className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('coordinatorTabs.missingPersons')}</span>
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            ({missingCases.length})
          </span>
        </button>
      </div>

      {mainTab === 'overview' && (
        <OverviewTab
          entries={enrichedRequests}
          resources={resources}
          activeSheltersCount={activeSheltersCount}
          loading={loading}
          resourcesLoading={resourcesLoading}
          sheltersLoading={sheltersLoading}
          nowMs={nowMs}
          onOpenRequest={(req) => {
            setConfirmResolveId(null);
            setSelectedId(req.id);
          }}
          onGoToResources={() => setMainTab('resources')}
        />
      )}

      {mainTab === 'incidents' && (
        <IncidentsTab
          clusters={clusters}
          duplicateIds={duplicateIds}
          priorities={priorityMap}
          loading={loading}
          onOpenRequest={(req) => {
            setConfirmResolveId(null);
            setSelectedId(req.id);
          }}
        />
      )}

      {mainTab === 'forecast' && profile && (
        <ForecastTab
          profile={profile}
          requests={requests}
          resources={resources}
          shelters={shelters}
          duplicateIds={duplicateIds}
          loading={loading}
          resourcesLoading={resourcesLoading}
          sheltersLoading={sheltersLoading}
          nowMs={nowMs}
        />
      )}

      {mainTab === 'impact' && profile && (
        <ImpactTab
          profile={profile}
          requests={requests}
          roadReports={roadReports}
          shelters={shelters}
          assignments={assignments}
          duplicateIds={duplicateIds}
          loading={loading}
          roadReportsLoading={roadReportsLoading}
          sheltersLoading={sheltersLoading}
          nowMs={nowMs}
        />
      )}

      {mainTab === 'resources' && profile && user && (
        <ResourcesTab
          profile={profile}
          userId={user.uid}
          resources={resources}
          loading={resourcesLoading}
        />
      )}

      {mainTab === 'shelters' && profile && user && (
        <SheltersTab
          profile={profile}
          userId={user.uid}
          shelters={shelters}
          loading={sheltersLoading}
        />
      )}

      {mainTab === 'roadReports' && user && (
        <RoadReportsTab
          userId={user.uid}
          reports={roadReports}
          loading={roadReportsLoading}
        />
      )}

      {mainTab === 'missingPersons' && user && (
        <MissingPersonsTab
          userId={user.uid}
          cases={missingCases}
          sightings={missingSightings}
          loading={missingLoading}
          sightingsLoading={sightingsLoading}
        />
      )}

      {mainTab === 'requests' && (
      <section className="space-y-4">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-slate-900">
              {t('pages.coordinator.queueTitle')}
            </h2>

            <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start overflow-x-auto max-w-full">
              {filterTabs.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setEscalatedOnly(false);
                    setStatusFilter(tab.key);
                  }}
                  className={`px-3 py-1.5 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    !escalatedOnly && statusFilter === tab.key
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t(tab.labelKey)}
                </button>
              ))}
            </div>
          </div>

          {escalatedOnly && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs sm:text-sm text-red-900">
              <span className="font-semibold">
                {t('escalation.filterActiveBanner', { count: filteredItems.length })}
              </span>
              <button
                type="button"
                onClick={() => {
                  setEscalatedOnly(false);
                  setStatusFilter('all');
                  setPriorityFilter('all');
                  setCategoryFilter('all');
                }}
                className="text-xs font-semibold text-red-800 hover:underline whitespace-nowrap"
              >
                {t('escalation.clearFilter')}
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 text-xs sm:text-sm text-slate-600">
                <span className="font-medium">{t('coordinatorTriage.priorityFilter')}</span>
                <select
                  value={priorityFilter}
                  onChange={(e) => {
                    setEscalatedOnly(false);
                    setPriorityFilter(e.target.value as PriorityFilter);
                  }}
                  className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                >
                  <option value="all">{t('coordinatorTriage.allPriorities')}</option>
                  {TRIAGE_PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {t(`priority.${p}`)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="inline-flex items-center gap-2 text-xs sm:text-sm text-slate-600">
                <span className="font-medium">{t('coordinatorTriage.categoryFilter')}</span>
                <select
                  value={categoryFilter}
                  onChange={(e) => {
                    setEscalatedOnly(false);
                    setCategoryFilter(e.target.value as CategoryFilter);
                  }}
                  className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                >
                  <option value="all">{t('coordinatorTriage.allCategories')}</option>
                  {REQUEST_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {t(`categories.${cat}`)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <p className="text-xs text-slate-500">
              {escalatedOnly
                ? t('escalation.sortNoteEscalated')
                : t('coordinatorTriage.sortNote')}
            </p>
          </div>

          {analyzingId && !loading && (
            <div className="flex items-center gap-2 text-xs sm:text-sm text-navy-900 bg-blue-50 border border-blue-200 rounded-lg px-3.5 py-2">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
              <span>{t('analysis.queueProgress', { done: remainingAutoCount })}</span>
            </div>
          )}
        </div>

        {loading ? (
          <div className="bg-white border border-slate-200 rounded-xl p-12 flex flex-col items-center justify-center gap-3 text-slate-600">
            <Loader2 className="w-6 h-6 animate-spin text-navy-800" aria-hidden="true" />
            <p className="text-sm">{t('requests.loading')}</p>
          </div>
        ) : filteredItems.length === 0 ? (
          <EmptyState
            icon={LayoutDashboard}
            title={t('pages.coordinator.emptyTitle')}
            body={t('requests.coordEmptyBody')}
          />
        ) : (
          <div className="space-y-3">
            {filteredItems.map(({ req, liveBreakdown, effectivePriority, liveScore, escalation }) => {
              const flags = getFlagLabels(req);
              const isBusyAnalyzing = analyzingId === req.id || reanalyzingId === req.id;
              const needsReview = Boolean(req.analysis?.needsReview);
              const isEscalated = Boolean(escalation?.isEscalated);

              return (
                <article
                  key={req.id}
                  className={`rounded-xl p-5 space-y-3 transition-colors border ${
                    isEscalated
                      ? 'bg-red-50/35 border-red-300 hover:border-red-400'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="text-sm font-bold text-navy-900 tabular-nums">
                          {req.shortId}
                        </span>
                        {duplicateIds.has(req.id) && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 whitespace-nowrap">
                            <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" aria-hidden="true" />
                            <span>{t('incidents.possibleDuplicate')}</span>
                          </span>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {formatRequestTimestamp(req.createdAt)}
                        </span>
                        {req.category && (() => {
                          const CatIcon = getCategoryIcon(req.category);
                          return (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                                <CatIcon className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                                <span>{t(`categories.${req.category}`)}</span>
                              </span>
                            </>
                          );
                        })()}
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
                      {escalation && <EscalationBadge state={escalation} />}
                      {effectivePriority ? (
                        <PriorityBadge level={effectivePriority} />
                      ) : isBusyAnalyzing ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-slate-100 text-slate-700 border border-slate-200 whitespace-nowrap">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          <span>{t('analysis.analyzing')}</span>
                        </span>
                      ) : req.status !== 'cancelled' ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-slate-50 text-slate-600 border border-slate-200 whitespace-nowrap">
                          {t('analysis.unanalysed')}
                        </span>
                      ) : null}
                      <RequestStatusBadge status={req.status} />
                    </div>
                  </div>

                  <p className="text-sm text-slate-800 line-clamp-2 leading-relaxed">
                    {req.description}
                  </p>

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600">
                    {liveScore >= 0 && (
                      <span className="font-semibold text-slate-900 tabular-nums">
                        {t('analysis.scoreLabel')}: {liveScore}/100
                      </span>
                    )}
                    {liveBreakdown && req.analysis && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {req.analysis.source === 'gemini'
                            ? t('analysis.sourceAi')
                            : t('analysis.sourceFallback')}
                        </span>
                      </>
                    )}
                    {req.priorityOverride && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-navy-800">
                          {t('analysis.overrideBadge')}
                        </span>
                      </>
                    )}
                    {needsReview && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                          <span>{t('analysis.needsReview')}</span>
                          {req.analysis?.errorCode && (
                            <span className="font-mono text-[11px] font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 tabular-nums">
                              {req.analysis.errorCode}
                            </span>
                          )}
                        </span>
                      </>
                    )}
                  </div>

                  {flags.length > 0 && (
                    <p className="text-xs font-medium text-red-700">{flags.join(' · ')}</p>
                  )}

                  <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={`tel:${req.phone}`}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs sm:text-sm font-medium text-navy-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors tabular-nums whitespace-nowrap"
                      >
                        <PhoneCall className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{req.phone}</span>
                      </a>

                      {needsReview && req.status !== 'cancelled' && (
                        <button
                          type="button"
                          disabled={isBusyAnalyzing}
                          onClick={() => void runAnalysis(req, true)}
                          className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 shrink-0 ${isBusyAnalyzing ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          <span>{t('analysis.retry')}</span>
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setConfirmResolveId(null);
                        setSelectedId(req.id);
                      }}
                      className="inline-flex items-center justify-center min-h-[38px] px-4 py-1.5 text-xs sm:text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 rounded-lg transition-colors whitespace-nowrap"
                    >
                      {t('requests.openDetails')}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
      )}

      {selectedEntry && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={selectedEntry.req.shortId}
        >
          <div
            className="absolute inset-0 bg-slate-900/50 backdrop-blur-[2px]"
            onClick={() => {
              setSelectedId(null);
              setConfirmResolveId(null);
            }}
          />
          <div className="relative bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="sticky top-0 bg-white border-b border-slate-200 px-5 py-4 flex items-center justify-between gap-3 z-10">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-navy-900 tabular-nums">
                  {selectedEntry.req.shortId}
                </h2>
                {duplicateIds.has(selectedEntry.req.id) && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5 whitespace-nowrap">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                    <span>{t('incidents.possibleDuplicate')}</span>
                  </span>
                )}
                {selectedEntry.escalation && (
                  <EscalationBadge state={selectedEntry.escalation} />
                )}
                {selectedEntry.effectivePriority && (
                  <PriorityBadge level={selectedEntry.effectivePriority} />
                )}
                <RequestStatusBadge status={selectedEntry.req.status} />
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedId(null);
                  setConfirmResolveId(null);
                }}
                aria-label={t('nav.close')}
                className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-5">
              <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-wrap">
                {selectedEntry.req.description}
              </p>

              {getFlagLabels(selectedEntry.req).length > 0 && (
                <p className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2">
                  {getFlagLabels(selectedEntry.req).join(' · ')}
                </p>
              )}

              {/* Triage & Score breakdown */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold text-slate-900">
                      {t('analysis.breakdownTitle')}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                      {selectedEntry.req.category && (
                        <span className="font-semibold text-slate-800">
                          {t(`categories.${selectedEntry.req.category}`)}
                        </span>
                      )}
                      {selectedEntry.req.analysis && (
                        <>
                          {selectedEntry.req.category && <span aria-hidden="true">·</span>}
                          <span>
                            {selectedEntry.req.analysis.source === 'gemini'
                              ? t('analysis.sourceAi')
                              : t('analysis.sourceFallback')}
                          </span>
                        </>
                      )}
                      {selectedEntry.req.analysis?.needsReview && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
                            <span>{t('analysis.needsReview')}</span>
                            {selectedEntry.req.analysis.errorCode && (
                              <span className="font-mono text-[11px] font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 tabular-nums">
                                {selectedEntry.req.analysis.errorCode}
                              </span>
                            )}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {selectedEntry.req.status !== 'cancelled' && (
                    <button
                      type="button"
                      disabled={
                        analyzingId === selectedEntry.req.id ||
                        reanalyzingId === selectedEntry.req.id
                      }
                      onClick={() => void runAnalysis(selectedEntry.req, true)}
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-navy-900 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 shrink-0 ${
                          analyzingId === selectedEntry.req.id ||
                          reanalyzingId === selectedEntry.req.id
                            ? 'animate-spin'
                            : ''
                        }`}
                        aria-hidden="true"
                      />
                      <span>
                        {selectedEntry.req.analysis?.needsReview
                          ? t('analysis.retry')
                          : t('analysis.reanalyze')}
                      </span>
                    </button>
                  )}
                </div>

                {selectedEntry.req.analysis?.reason && (
                  <div className="text-sm text-slate-800 bg-white border border-slate-200 rounded-lg px-3.5 py-2.5">
                    <p className="text-xs font-medium text-slate-500 mb-0.5">
                      {t('analysis.reasonLabel')}
                    </p>
                    <p>
                      {getLocalizedReason(selectedEntry.req.analysis.reason, i18n.language)}
                    </p>
                  </div>
                )}

                {selectedEntry.liveBreakdown ? (
                  <dl className="divide-y divide-slate-200 text-sm">
                    <div className="py-2 flex items-center justify-between gap-2">
                      <dt className="text-slate-700">{t('analysis.dangerLabel')}</dt>
                      <dd className="font-medium text-slate-900 tabular-nums">
                        {t('analysis.points', { count: selectedEntry.liveBreakdown.dangerPoints })}
                      </dd>
                    </div>
                    <div className="py-2 flex items-center justify-between gap-2">
                      <dt className="text-slate-700">{t('analysis.medicalLabel')}</dt>
                      <dd className="font-medium text-slate-900 tabular-nums">
                        {t('analysis.points', { count: selectedEntry.liveBreakdown.medicalPoints })}
                      </dd>
                    </div>
                    <div className="py-2 flex items-center justify-between gap-2">
                      <dt className="text-slate-700">{t('analysis.vulnerableLabel')}</dt>
                      <dd className="font-medium text-slate-900 tabular-nums">
                        {t('analysis.points', {
                          count: selectedEntry.liveBreakdown.vulnerablePoints,
                        })}
                      </dd>
                    </div>
                    <div className="py-2 flex items-center justify-between gap-2">
                      <dt className="text-slate-700">
                        {t('analysis.peopleLabel', { count: selectedEntry.req.peopleCount })}
                      </dt>
                      <dd className="font-medium text-slate-900 tabular-nums">
                        {t('analysis.points', { count: selectedEntry.liveBreakdown.peoplePoints })}
                      </dd>
                    </div>
                    <div className="py-2 flex items-center justify-between gap-2">
                      <dt className="text-slate-700">
                        {t('analysis.waitingLabel', {
                          minutes: selectedEntry.liveBreakdown.waitingMinutes,
                        })}
                      </dt>
                      <dd className="font-medium text-slate-900 tabular-nums">
                        {t('analysis.points', {
                          count: selectedEntry.liveBreakdown.waitingPoints,
                        })}
                      </dd>
                    </div>
                    <div className="pt-2.5 flex items-center justify-between gap-2 font-bold text-slate-900">
                      <dt>{t('analysis.scoreTotal')}</dt>
                      <dd className="text-base tabular-nums">
                        {selectedEntry.liveBreakdown.totalScore} / 100
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="text-xs text-slate-500">{t('analysis.unanalysed')}</p>
                )}

                {selectedEntry.req.priorityOverride && (
                  <div className="bg-white border border-navy-800/20 rounded-lg px-3.5 py-2.5 text-xs space-y-1">
                    <div className="flex flex-wrap items-center gap-2 font-semibold text-navy-900">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{t('analysis.currentOverrideLabel')}</span>
                      <span aria-hidden="true">·</span>
                      <span>{t(`priority.${selectedEntry.req.priorityOverride.priority}`)}</span>
                      {selectedEntry.req.priorityOverride.overriddenAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-normal text-slate-500 tabular-nums">
                            {formatRequestTimestamp(
                              selectedEntry.req.priorityOverride.overriddenAt
                            )}
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-slate-700">{selectedEntry.req.priorityOverride.reason}</p>
                  </div>
                )}
              </div>

              {/* Manual priority override */}
              {selectedEntry.req.status !== 'cancelled' && (
                <div className="border border-slate-200 rounded-xl p-4 space-y-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      {t('analysis.overrideTitle')}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">{t('analysis.overrideHint')}</p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="block space-y-1 text-xs font-medium text-slate-700">
                      <span>{t('analysis.overridePriorityLabel')}</span>
                      <select
                        value={overridePriority}
                        onChange={(e) => {
                          setOverridePriority(e.target.value as TriagePriority);
                          setOverrideSaved(false);
                        }}
                        className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                      >
                        {TRIAGE_PRIORITIES.map((p) => (
                          <option key={p} value={p}>
                            {t(`priority.${p}`)}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block sm:col-span-2 space-y-1 text-xs font-medium text-slate-700">
                      <span>{t('analysis.overrideReasonLabel')}</span>
                      <textarea
                        rows={2}
                        maxLength={400}
                        value={overrideReason}
                        onChange={(e) => {
                          setOverrideReason(e.target.value);
                          setOverrideErrorKey(null);
                          setOverrideSaved(false);
                        }}
                        placeholder={t('analysis.overrideReasonPlaceholder')}
                        className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                      />
                    </label>
                  </div>

                  {overrideErrorKey && (
                    <p className="text-xs font-medium text-red-700">{t(overrideErrorKey)}</p>
                  )}
                  {overrideSaved && (
                    <p className="text-xs font-medium text-emerald-700">
                      {t('analysis.overrideSaved')}
                    </p>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={savingOverride}
                      onClick={() => void handleSaveOverride(selectedEntry.req)}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 text-xs sm:text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                    >
                      {savingOverride && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      )}
                      <span>
                        {savingOverride
                          ? t('analysis.overrideSaving')
                          : t('analysis.overrideSave')}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* Resource matching & assignment */}
              {profile && user && selectedEntry.req.status !== 'cancelled' && (
                <ResourceMatchingSection
                  request={selectedEntry.req}
                  effectivePriority={selectedEntry.effectivePriority}
                  profile={profile}
                  userId={user.uid}
                  getIdToken={() => user.getIdToken()}
                  resources={resources}
                  requestAssignments={assignments.filter(
                    (a) => a.requestId === selectedEntry.req.id
                  )}
                />
              )}

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm pt-2 border-t border-slate-100">
                <div>
                  <dt className="text-xs text-slate-500">{t('location.selectedSummary')}</dt>
                  <dd className="font-medium text-slate-900 mt-0.5">
                    {selectedEntry.req.city}, {selectedEntry.req.stateName}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">{t('requestForm.peopleLabel')}</dt>
                  <dd className="font-medium text-slate-900 mt-0.5 tabular-nums">
                    {selectedEntry.req.peopleCount}
                  </dd>
                </div>
                {selectedEntry.req.landmark && (
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-slate-500">{t('requestForm.landmarkLabel')}</dt>
                    <dd className="font-medium text-slate-900 mt-0.5">
                      {selectedEntry.req.landmark}
                    </dd>
                  </div>
                )}
              </dl>

              <LeafletPinMap
                value={{ lat: selectedEntry.req.lat, lng: selectedEntry.req.lng }}
                interactive={false}
                heightClass="h-60"
                ariaLabel={`${selectedEntry.req.shortId} ${t('requestForm.mapLabel')}`}
              />

              <div className="pt-2 border-t border-slate-100">
                <h3 className="text-sm font-semibold text-slate-900 mb-3">
                  {t('requests.timelineTitle')}
                </h3>
                <RequestTimeline history={selectedEntry.req.statusHistory} />
              </div>
            </div>

            <div className="sticky bottom-0 bg-slate-50 border-t border-slate-200 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
              <a
                href={`tel:${selectedEntry.req.phone}`}
                className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2 text-sm font-semibold text-navy-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors tabular-nums"
              >
                <PhoneCall className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  {t('requests.callPhone')} ({selectedEntry.req.phone})
                </span>
              </a>

              {selectedEntry.req.status !== 'resolved' &&
                selectedEntry.req.status !== 'cancelled' && (
                  <div className="flex items-center gap-2">
                    {confirmResolveId === selectedEntry.req.id ? (
                      <>
                        <button
                          type="button"
                          disabled={busyId === selectedEntry.req.id}
                          onClick={() => void handleMarkResolved(selectedEntry.req)}
                          className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                        >
                          {busyId === selectedEntry.req.id && (
                            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                          )}
                          <span>{t('requests.confirmResolve')}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === selectedEntry.req.id}
                          onClick={() => setConfirmResolveId(null)}
                          className="inline-flex items-center min-h-[42px] px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                        >
                          {t('common.cancel')}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmResolveId(selectedEntry.req.id)}
                        className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>{t('requests.markResolved')}</span>
                      </button>
                    )}
                  </div>
                )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
