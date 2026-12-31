import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ClipboardList,
  Clock,
  ExternalLink,
  History,
  LayoutGrid,
  List,
  Loader2,
  Lock,
  Map as MapIcon,
  Printer,
  Send,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { subscribeScopedRequests, type EmergencyRequest } from '../lib/requestService';
import {
  assignResourceTransaction,
  resolveRequestWithAssignmentsTransaction,
  subscribeScopedAssignments,
  subscribeScopedResources,
  type ReliefResource,
  type ResourceAssignment,
} from '../lib/resourceService';
import { subscribeScopedShelters, type ReliefShelter } from '../lib/shelterService';
import {
  subscribeScopedRoadReports,
  updateRoadReportStatus,
  type RoadReport,
} from '../lib/roadReportService';
import {
  subscribeScopedMissingCases,
  updateMissingPersonStatus,
  type MissingPersonCase,
} from '../lib/missingPersonsService';
import { normalizeIndianMobile } from '../lib/validation';
import { upsertPublicPinFromRequest } from '../lib/publicPinService';
import { createThumbnailUnder40KB } from '../lib/imageCompress';
import {
  buildCopilotCatalog,
  executeReadTool,
  getRequestCode,
  isActionTool,
  parseCommandWithFallback,
  requestCopilotCommand,
  resolvePendingAction,
  type CopilotActivityItem,
  type CopilotExecutionResult,
  type CopilotPendingAction,
  type CopilotResultItem,
  type CopilotToolName,
} from '../lib/copilot';
import { CopilotResultMap } from '../components/copilot/CopilotResultMap';

type ViewMode = 'table' | 'cards' | 'map';

const BADGE_CLASSES: Record<NonNullable<CopilotResultItem['badgeTone']>, string> = {
  red: 'bg-red-50 text-red-700 border-red-200',
  orange: 'bg-orange-50 text-orange-700 border-orange-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  blue: 'bg-blue-50 text-blue-700 border-blue-200',
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-200',
};

const EXAMPLE_COMMAND_KEYS = [
  'unresolvedCritical',
  'availableResources',
  'lowWaterShelters',
  'verificationQueue',
  'shortagesForecast',
  'situationReport',
] as const;

export function MissionControlPage() {
  const { t, i18n } = useTranslation();
  const { user, profile } = useAuth();

  const [requests, setRequests] = useState<EmergencyRequest[]>([]);
  const [resources, setResources] = useState<ReliefResource[]>([]);
  const [assignments, setAssignments] = useState<ResourceAssignment[]>([]);
  const [shelters, setShelters] = useState<ReliefShelter[]>([]);
  const [roadReports, setRoadReports] = useState<RoadReport[]>([]);
  const [missingCases, setMissingCases] = useState<MissingPersonCase[]>([]);
  const [loadError, setLoadError] = useState(false);

  const [command, setCommand] = useState('');
  const [running, setRunning] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('table');

  const [lastSource, setLastSource] = useState<'gemini' | 'template' | null>(null);
  const [lastFallbackCode, setLastFallbackCode] = useState<string | null>(null);
  const [lastTool, setLastTool] = useState<CopilotToolName | null>(null);
  const [notice, setNotice] = useState<{
    tone: 'info' | 'warning' | 'error' | 'success';
    text: string;
  } | null>(null);

  const [readResult, setReadResult] = useState<CopilotExecutionResult | null>(null);
  const [pendingAction, setPendingAction] = useState<CopilotPendingAction | null>(null);
  const [executingAction, setExecutingAction] = useState(false);
  const [coordinatorPhone, setCoordinatorPhone] = useState('');
  const [adultPublishConsent, setAdultPublishConsent] = useState(false);

  const [activityLog, setActivityLog] = useState<CopilotActivityItem[]>([]);

  useEffect(() => {
    if (!profile) {
      return;
    }
    setLoadError(false);
    const onErr = () => setLoadError(true);
    const unsubs = [
      subscribeScopedRequests(profile, setRequests, onErr),
      subscribeScopedResources(profile, setResources, onErr),
      subscribeScopedAssignments(profile, setAssignments, onErr),
      subscribeScopedShelters(profile, setShelters, onErr),
      subscribeScopedRoadReports(profile, setRoadReports, onErr),
      subscribeScopedMissingCases(profile, setMissingCases, onErr),
    ].filter((u): u is () => void => typeof u === 'function');

    return () => {
      for (const unsub of unsubs) {
        unsub();
      }
    };
  }, [profile]);

  const liveData = useMemo(
    () => ({
      requests,
      resources,
      assignments,
      shelters,
      roadReports,
      missingCases,
    }),
    [requests, resources, assignments, shelters, roadReports, missingCases]
  );

  const { catalog, maps } = useMemo(() => buildCopilotCatalog(liveData), [liveData]);

  const appendLog = useCallback(
    (entry: Omit<CopilotActivityItem, 'id' | 'timestampIso'>) => {
      setActivityLog((prev) =>
        [
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            timestampIso: new Date().toISOString(),
            ...entry,
          },
          ...prev,
        ].slice(0, 40)
      );
    },
    []
  );

  const scopeLabel = useMemo(() => {
    if (!profile) return '';
    if (profile.role === 'admin') {
      return t('copilot.scopeAllIndia');
    }
    if (profile.scopeCity && profile.scopeState) {
      return `${profile.scopeCity}, ${profile.scopeState}`;
    }
    return profile.scopeState || t('copilot.scopeAssigned');
  }, [profile, t]);

  const runCommand = useCallback(
    async (rawText: string) => {
      const trimmed = rawText.trim();
      if (!trimmed || running) {
        return;
      }

      setRunning(true);
      setNotice(null);
      setPendingAction(null);
      setCoordinatorPhone('');
      setAdultPublishConsent(false);
      setLastFallbackCode(null);

      try {
        let decision = null;

        if (user) {
          try {
            const idToken = await user.getIdToken();
            const aiRes = await requestCopilotCommand(idToken, i18n.language, trimmed, catalog);
            if (aiRes.ok) {
              decision = aiRes.decision;
            } else {
              setLastFallbackCode(aiRes.errorCode);
              decision = parseCommandWithFallback(trimmed, catalog, aiRes.errorCode);
            }
          } catch {
            setLastFallbackCode('AUTH_TOKEN_ERROR');
            decision = parseCommandWithFallback(trimmed, catalog, 'AUTH_TOKEN_ERROR');
          }
        } else {
          decision = parseCommandWithFallback(trimmed, catalog, 'NO_USER');
        }

        // If Gemini asked for clarification even though the command has a clear type/selector, resolve via local parser
        if (decision.source === 'gemini' && decision.outcome === 'clarify') {
          const fallbackDecision = parseCommandWithFallback(trimmed, catalog);
          if (fallbackDecision.outcome === 'tool_call' && fallbackDecision.tool) {
            decision = fallbackDecision;
          }
        }

        setLastSource(decision.source);
        setLastTool(decision.tool);

        if (decision.outcome === 'unsupported') {
          const msg = decision.message || t('copilot.messages.unsupported');
          setReadResult(null);
          setNotice({ tone: 'warning', text: msg });
          appendLog({
            command: trimmed,
            outcome: 'unsupported',
            tool: null,
            source: decision.source,
            summary: msg,
          });
          return;
        }

        if (decision.outcome === 'clarify' || !decision.tool) {
          const msg = decision.message || t('copilot.messages.clarify');
          setReadResult(null);
          setNotice({ tone: 'info', text: msg });
          appendLog({
            command: trimmed,
            outcome: 'clarify',
            tool: null,
            source: decision.source,
            summary: msg,
          });
          return;
        }

        if (isActionTool(decision.tool)) {
          const actionRes = resolvePendingAction(decision.tool, decision.params, liveData, maps);
          if (!actionRes.ok) {
            const msg = actionRes.messageVars
              ? t(actionRes.messageKey, actionRes.messageVars)
              : t(actionRes.messageKey);
            setNotice({ tone: 'warning', text: msg });
            appendLog({
              command: trimmed,
              outcome: 'clarify',
              tool: decision.tool,
              source: decision.source,
              summary: msg,
            });
            return;
          }

          setPendingAction(actionRes.action);
          const summary = t('copilot.messages.confirmRequired', {
            tool: t(`copilot.tools.${decision.tool}`),
          });
          setNotice({ tone: 'info', text: summary });
          appendLog({
            command: trimmed,
            outcome: 'tool_call',
            tool: decision.tool,
            source: decision.source,
            summary,
          });
          return;
        }

        const result = executeReadTool(decision.tool, decision.params, liveData, Date.now());
        setReadResult(result);
        if (result.tool === 'get_situation_report') {
          setViewMode('cards');
        } else if (result.mapMarkers.length > 0 && viewMode === 'map') {
          setViewMode('map');
        } else {
          setViewMode('table');
        }

        const countSummary =
          result.tool === 'get_situation_report'
            ? t('copilot.messages.reportReady')
            : result.tool === 'get_shortages_and_forecast'
              ? t('copilot.messages.shortageReady', {
                  shortages: result.shortageRows?.length ?? 0,
                  warnings: result.forecastWarnings?.length ?? 0,
                })
              : t('copilot.messages.resultsReady', { count: result.items.length });

        appendLog({
          command: trimmed,
          outcome: 'tool_call',
          tool: decision.tool,
          source: decision.source,
          summary: countSummary,
        });
      } finally {
        setRunning(false);
      }
    },
    [appendLog, catalog, i18n.language, liveData, maps, running, t, user, viewMode]
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runCommand(command);
  };

  const handleCancelAction = () => {
    if (!pendingAction) return;
    appendLog({
      command: t(`copilot.tools.${pendingAction.tool}`),
      outcome: 'cancelled',
      tool: pendingAction.tool,
      source: 'user',
      summary: t('copilot.messages.actionCancelled'),
    });
    setPendingAction(null);
    setCoordinatorPhone('');
    setAdultPublishConsent(false);
    setNotice({ tone: 'info', text: t('copilot.messages.actionCancelled') });
  };

  const handleConfirmAction = async () => {
    if (!pendingAction || !user || !profile || executingAction) {
      return;
    }

    if (
      pendingAction.tool === 'verify_missing_person' &&
      pendingAction.requiresAdultPublishConsent
    ) {
      if (!adultPublishConsent) {
        setNotice({ tone: 'warning', text: t('copilot.confirm.consentRequired') });
        return;
      }
      if (coordinatorPhone.trim() && !normalizeIndianMobile(coordinatorPhone)) {
        setNotice({ tone: 'warning', text: t('copilot.confirm.invalidPhone') });
        return;
      }
    }

    setExecutingAction(true);
    setNotice(null);

    try {
      let summary = '';

      if (pendingAction.tool === 'assign_resource') {
        await assignResourceTransaction(
          pendingAction.request.id,
          pendingAction.resource.id,
          pendingAction.quantity,
          user.uid
        );
        await upsertPublicPinFromRequest(pendingAction.request, { status: 'assigned' }).catch(
          () => undefined
        );
        summary = t('copilot.messages.assignedSuccess', {
          qty: pendingAction.quantity,
          resource: pendingAction.resource.name,
          id: getRequestCode(pendingAction.request),
        });
      } else if (pendingAction.tool === 'resolve_request') {
        const res = await resolveRequestWithAssignmentsTransaction(
          profile,
          pendingAction.request.id,
          user.uid
        );
        await upsertPublicPinFromRequest(pendingAction.request, { status: 'resolved' }).catch(
          () => undefined
        );
        summary = t('copilot.messages.resolvedSuccess', {
          id: getRequestCode(pendingAction.request),
          returned: res.returnedCount,
          consumed: res.consumedCount,
        });
      } else if (
        pendingAction.tool === 'verify_road_report' ||
        pendingAction.tool === 'clear_road_report'
      ) {
        const nextStatus = pendingAction.tool === 'verify_road_report' ? 'verified' : 'cleared';
        await updateRoadReportStatus(pendingAction.report.id, nextStatus, user.uid);
        summary = t('copilot.messages.roadUpdatedSuccess', {
          ref: pendingAction.roadRef,
          status: nextStatus,
        });
      } else if (pendingAction.tool === 'verify_missing_person') {
        const normalizedPhone = coordinatorPhone.trim()
          ? normalizeIndianMobile(coordinatorPhone) ?? undefined
          : undefined;
        let thumbnailDataUrl: string | null = null;
        if (
          pendingAction.requiresAdultPublishConsent &&
          pendingAction.record.photoConsent &&
          pendingAction.record.photo
        ) {
          const thumb = await createThumbnailUnder40KB(pendingAction.record.photo).catch(
            () => null
          );
          thumbnailDataUrl = thumb?.dataUrl ?? null;
        }
        await updateMissingPersonStatus(
          pendingAction.record,
          'verified',
          user.uid,
          pendingAction.requiresAdultPublishConsent
            ? { coordinatorPhone: normalizedPhone, thumbnailDataUrl }
            : undefined
        );
        summary = t('copilot.messages.missingVerifiedSuccess', {
          ref: pendingAction.missingRef,
        });
      }

      appendLog({
        command: t(`copilot.tools.${pendingAction.tool}`),
        outcome: 'executed',
        tool: pendingAction.tool,
        source: 'user',
        summary,
      });
      setPendingAction(null);
      setCoordinatorPhone('');
      setAdultPublishConsent(false);
      setNotice({ tone: 'success', text: summary });
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('copilot.messages.actionFailed');
      setNotice({ tone: 'error', text: msg });
      appendLog({
        command: t(`copilot.tools.${pendingAction.tool}`),
        outcome: 'error',
        tool: pendingAction.tool,
        source: 'user',
        summary: msg,
      });
    } finally {
      setExecutingAction(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Header */}
      <section className="rounded-xl bg-navy-900 text-white p-5 sm:p-6 shadow-sm print:bg-white print:text-slate-900 print:border print:border-slate-300">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <Terminal className="w-5 h-5 text-amber-400 shrink-0 print:hidden" />
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight">
                {t('copilot.title')}
              </h1>
              <span className="inline-flex items-center gap-1 rounded border border-white/20 bg-white/10 px-2 py-0.5 text-xs font-medium text-white print:border-slate-400 print:text-slate-800">
                <Lock className="w-3 h-3" />
                {t('copilot.readOnlyBadge')}
              </span>
            </div>
            <p className="text-sm text-slate-300 print:text-slate-600">{t('copilot.subtitle')}</p>
          </div>

          <div className="flex flex-col items-start sm:items-end gap-1.5 text-xs shrink-0">
            <span className="inline-flex items-center gap-1.5 rounded border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-1 font-medium text-emerald-200 print:border-slate-400 print:text-slate-800">
              <ShieldCheck className="w-3.5 h-3.5" />
              {t('copilot.scopeLabel')}: {scopeLabel}
            </span>
            <Link
              to="/coordinator"
              className="inline-flex items-center gap-1 text-slate-300 hover:text-white underline underline-offset-2 print:hidden"
            >
              {t('nav.coordinator')}
              <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </section>

      {loadError && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 flex items-center gap-2 print:hidden">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{t('copilot.errors.loadWarning')}</span>
        </div>
      )}

      {/* Command bar + examples */}
      <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4 print:hidden">
        <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-3">
          <label htmlFor="copilot-command" className="sr-only">
            {t('copilot.inputLabel')}
          </label>
          <input
            id="copilot-command"
            type="text"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            maxLength={400}
            placeholder={t('copilot.inputPlaceholder')}
            className="flex-1 rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-500 focus:border-navy-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-navy-700/20"
            disabled={running || executingAction}
          />
          <button
            type="submit"
            disabled={running || executingAction || command.trim().length < 2}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-navy-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shrink-0"
          >
            {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {running ? t('copilot.running') : t('copilot.runButton')}
          </button>
        </form>

        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            {t('copilot.examplesTitle')}
          </div>
          <div className="flex flex-wrap gap-2">
            {EXAMPLE_COMMAND_KEYS.map((key) => {
              const exText = t(`copilot.examples.${key}`);
              return (
                <button
                  key={key}
                  type="button"
                  disabled={running || executingAction}
                  onClick={() => {
                    setCommand(exText);
                    void runCommand(exText);
                  }}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 hover:border-slate-300 transition-colors disabled:opacity-50 text-left"
                >
                  {exText}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-500">
          <span>{t('copilot.privacyNote')}</span>
          {lastSource && (
            <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-medium text-slate-700">
              {lastSource === 'gemini' ? t('copilot.sourceAi') : t('copilot.sourceTemplate')}
              {lastFallbackCode ? ` (${lastFallbackCode})` : ''}
            </span>
          )}
        </div>
      </section>

      {/* Notice banner */}
      {notice && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm flex items-start gap-2.5 print:hidden ${
            notice.tone === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : notice.tone === 'error'
                ? 'border-red-200 bg-red-50 text-red-900'
                : notice.tone === 'warning'
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-blue-200 bg-blue-50 text-blue-900'
          }`}
        >
          {notice.tone === 'success' ? (
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          ) : notice.tone === 'error' || notice.tone === 'warning' ? (
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          ) : (
            <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0" />
          )}
          <span className="flex-1">{notice.text}</span>
        </div>
      )}

      {/* Confirmation card for action tools (one action at a time) */}
      {pendingAction && (
        <section className="rounded-xl border-2 border-amber-400 bg-amber-50/60 p-5 shadow-sm space-y-4 print:hidden">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-amber-800">
                <ShieldAlert className="w-4 h-4" />
                {t('copilot.confirm.title')}
              </div>
              <h2 className="text-base font-bold text-slate-900">
                {t(`copilot.tools.${pendingAction.tool}`)}
              </h2>
            </div>
            <Link
              to={pendingAction.linkTo}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline shrink-0"
            >
              {t('copilot.openRecord')}
              <ExternalLink className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="rounded-lg border border-amber-200 bg-white p-4 text-sm space-y-2">
            {pendingAction.tool === 'assign_resource' && (
              <>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">{t('copilot.confirm.request')}</span>
                  <span className="font-semibold text-slate-900">
                    {getRequestCode(pendingAction.request)} ·{' '}
                    {pendingAction.request.landmark?.trim()
                      ? `${pendingAction.request.landmark.trim()}, `
                      : ''}
                    {pendingAction.request.city}
                  </span>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">{t('copilot.confirm.resource')}</span>
                  <span className="font-semibold text-slate-900">
                    {pendingAction.resource.name} ({t(`resources.types.${pendingAction.resource.type}`)})
                  </span>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">{t('copilot.confirm.area')}</span>
                  <span className="font-medium text-slate-800">
                    {pendingAction.resource.area?.trim() || pendingAction.resource.city || t('copilot.confirm.noArea')}
                  </span>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">{t('copilot.confirm.distance')}</span>
                  <span className="font-medium text-slate-800">
                    {pendingAction.distanceKm !== null
                      ? `${pendingAction.distanceKm.toFixed(1)} km`
                      : '—'}
                  </span>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">{t('copilot.confirm.quantity')}</span>
                  <span className="font-semibold text-slate-900">
                    {pendingAction.quantity} ({pendingAction.resource.available}{' '}
                    {t('copilot.confirm.availableNow')})
                  </span>
                </div>
                {pendingAction.candidates.length > 1 && (
                  <div className="pt-2 border-t border-slate-100">
                    <label
                      htmlFor="copilot-resource-select"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      {t('copilot.confirm.changeResource')}
                    </label>
                    <select
                      id="copilot-resource-select"
                      value={pendingAction.resource.id}
                      onChange={(e) => {
                        const chosen = pendingAction.candidates.find(
                          (c) => c.resource.id === e.target.value
                        );
                        if (!chosen) return;
                        setPendingAction((prev) => {
                          if (!prev || prev.tool !== 'assign_resource') return prev;
                          return {
                            ...prev,
                            resource: chosen.resource,
                            distanceKm: chosen.distanceKm,
                            quantity: Math.max(
                              1,
                              Math.min(prev.quantity, chosen.resource.available)
                            ),
                          };
                        });
                      }}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-navy-700 focus:outline-none focus:ring-2 focus:ring-navy-700/20"
                    >
                      {pendingAction.candidates.map((cand) => {
                        const areaText = cand.resource.area?.trim() || cand.resource.city;
                        const distText =
                          cand.distanceKm !== null ? ` · ${cand.distanceKm.toFixed(1)} km` : '';
                        return (
                          <option key={cand.resource.id} value={cand.resource.id}>
                            {cand.resource.name} ({areaText}
                            {distText} · {cand.resource.available}{' '}
                            {t('copilot.confirm.availableNow')})
                          </option>
                        );
                      })}
                    </select>
                  </div>
                )}
              </>
            )}

            {pendingAction.tool === 'resolve_request' && (
              <>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">{t('copilot.confirm.request')}</span>
                  <span className="font-semibold text-slate-900">
                    {getRequestCode(pendingAction.request)} · {pendingAction.request.city}
                  </span>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">{t('copilot.confirm.activeAssignments')}</span>
                  <span className="font-semibold text-slate-900">
                    {pendingAction.activeAssignmentCount}
                  </span>
                </div>
                <p className="text-xs text-slate-600 pt-1">
                  {t('copilot.confirm.resolveNote')}
                </p>
              </>
            )}

            {(pendingAction.tool === 'verify_road_report' ||
              pendingAction.tool === 'clear_road_report') && (
              <>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">{t('copilot.confirm.roadReport')}</span>
                  <span className="font-semibold text-slate-900">
                    {pendingAction.roadRef} · {pendingAction.report.city}
                  </span>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">{t('copilot.confirm.currentStatus')}</span>
                  <span className="font-medium text-slate-800">{pendingAction.report.status}</span>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">{t('copilot.confirm.newStatus')}</span>
                  <span className="font-semibold text-emerald-700">
                    {pendingAction.tool === 'verify_road_report' ? 'verified' : 'cleared'}
                  </span>
                </div>
                {pendingAction.report.description && (
                  <p className="text-xs text-slate-600 pt-1">{pendingAction.report.description}</p>
                )}
              </>
            )}

            {pendingAction.tool === 'verify_missing_person' && (
              <>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">{t('copilot.confirm.missingCase')}</span>
                  <span className="font-semibold text-slate-900">
                    {pendingAction.missingRef} · {pendingAction.record.name} (
                    {pendingAction.record.age})
                  </span>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">{t('copilot.confirm.location')}</span>
                  <span className="font-medium text-slate-800">
                    {pendingAction.record.city}, {pendingAction.record.stateName}
                  </span>
                </div>
                {pendingAction.requiresAdultPublishConsent ? (
                  <div className="pt-2 border-t border-slate-100 space-y-2.5">
                    <label className="block text-xs font-medium text-slate-700">
                      {t('copilot.confirm.coordinatorPhoneOptional')}
                      <input
                        type="tel"
                        value={coordinatorPhone}
                        onChange={(e) => setCoordinatorPhone(e.target.value)}
                        placeholder="+91XXXXXXXXXX"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                      />
                    </label>
                    <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={adultPublishConsent}
                        onChange={(e) => setAdultPublishConsent(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300"
                      />
                      <span>{t('copilot.confirm.adultConsentLabel')}</span>
                    </label>
                  </div>
                ) : (
                  <p className="text-xs text-slate-600 pt-1">{t('copilot.confirm.minorNote')}</p>
                )}
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={executingAction}
              onClick={() => void handleConfirmAction()}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
            >
              {executingAction ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              {t('copilot.confirm.executeButton')}
            </button>
            <button
              type="button"
              disabled={executingAction}
              onClick={handleCancelAction}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <XCircle className="w-4 h-4" />
              {t('common.cancel')}
            </button>
          </div>
        </section>
      )}

      {/* Results Area */}
      {readResult && (
        <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="font-display text-lg font-bold text-slate-900">
                {t(`copilot.tools.${readResult.tool}`)}
                {readResult.cityFilter ? ` — ${readResult.cityFilter}` : ''}
              </h2>
              {lastTool && (
                <p className="text-xs text-slate-500">
                  {t('copilot.liveDataDisclaimer')}
                </p>
              )}
            </div>

            <div className="flex items-center gap-2 print:hidden">
              {readResult.tool === 'get_situation_report' ? (
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Printer className="w-3.5 h-3.5" />
                  {t('copilot.printReport')}
                </button>
              ) : (
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                  {(
                    [
                      { id: 'table', icon: List, label: t('copilot.views.table') },
                      { id: 'cards', icon: LayoutGrid, label: t('copilot.views.cards') },
                      { id: 'map', icon: MapIcon, label: t('copilot.views.map') },
                    ] as const
                  ).map(({ id, icon: Icon, label }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setViewMode(id)}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        viewMode === id
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Printable Situation Report — Verified vs Reported strictly separate */}
          {readResult.tool === 'get_situation_report' && readResult.situationReport && (
            <div className="space-y-4">
              <div className="text-xs text-slate-500">
                {t('copilot.report.generatedAt')}:{' '}
                {new Date(readResult.situationReport.generatedAtIso).toLocaleString()}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-lg border-2 border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-emerald-900 uppercase tracking-wide">
                      {t('copilot.report.verifiedTitle')}
                    </h3>
                    <ShieldCheck className="w-4 h-4 text-emerald-700" />
                  </div>
                  <dl className="grid grid-cols-2 gap-3 text-sm">
                    <div>
                      <dt className="text-xs text-emerald-800">{t('copilot.report.verifiedRoads')}</dt>
                      <dd className="text-xl font-bold text-emerald-950">
                        {readResult.situationReport.verified.verifiedBlockedRoads}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-emerald-800">{t('copilot.report.resolvedToday')}</dt>
                      <dd className="text-xl font-bold text-emerald-950">
                        {readResult.situationReport.verified.resolvedToday}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-emerald-800">{t('copilot.report.shelterOccupancy')}</dt>
                      <dd className="text-xl font-bold text-emerald-950">
                        {readResult.situationReport.verified.shelterOccupied} /{' '}
                        {readResult.situationReport.verified.shelterCapacity}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-emerald-800">{t('copilot.report.shelterFree')}</dt>
                      <dd className="text-xl font-bold text-emerald-950">
                        {readResult.situationReport.verified.shelterFree}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-emerald-800">{t('copilot.report.assignedUnits')}</dt>
                      <dd className="text-xl font-bold text-emerald-950">
                        {readResult.situationReport.verified.activeAssignedUnits}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-emerald-800">{t('copilot.report.lowWaterShelters')}</dt>
                      <dd className="text-xl font-bold text-emerald-950">
                        {readResult.situationReport.verified.lowWaterShelters}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="rounded-lg border-2 border-amber-200 bg-amber-50/40 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-amber-900 uppercase tracking-wide">
                      {t('copilot.report.reportedTitle')}
                    </h3>
                    <AlertTriangle className="w-4 h-4 text-amber-700" />
                  </div>
                  <dl className="grid grid-cols-2 gap-3 text-sm">
                    <div>
                      <dt className="text-xs text-amber-800">{t('copilot.report.openRequests')}</dt>
                      <dd className="text-xl font-bold text-amber-950">
                        {readResult.situationReport.reported.openRequests}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-amber-800">{t('copilot.report.criticalOpen')}</dt>
                      <dd className="text-xl font-bold text-red-700">
                        {readResult.situationReport.reported.criticalOpen}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-amber-800">{t('copilot.report.escalatedOpen')}</dt>
                      <dd className="text-xl font-bold text-red-700">
                        {readResult.situationReport.reported.escalatedOpen}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-amber-800">{t('copilot.report.peopleInOpen')}</dt>
                      <dd className="text-xl font-bold text-amber-950">
                        {readResult.situationReport.reported.peopleInOpenRequests}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-amber-800">{t('copilot.report.unverifiedRoads')}</dt>
                      <dd className="text-xl font-bold text-amber-950">
                        {readResult.situationReport.reported.unverifiedRoadReports}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-amber-800">{t('copilot.report.pendingMissing')}</dt>
                      <dd className="text-xl font-bold text-amber-950">
                        {readResult.situationReport.reported.pendingMissingCases}
                      </dd>
                    </div>
                  </dl>
                  <p className="text-xs text-amber-900">
                    {t('copilot.report.duplicatesNote', {
                      count: readResult.situationReport.reported.possibleDuplicatesExcluded,
                    })}
                  </p>
                </div>
              </div>
              <p className="text-xs font-medium text-slate-600">
                {t('copilot.report.neverSumNote')}
              </p>
            </div>
          )}

          {/* Extra notice for low-water shelters with missing data */}
          {readResult.tool === 'get_low_water_shelters' &&
            typeof readResult.noWaterDataCount === 'number' &&
            readResult.noWaterDataCount > 0 && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                {t('copilot.messages.noWaterDataNote', { count: readResult.noWaterDataCount })}
              </div>
            )}

          {/* Forecast warnings section for shortages & forecast */}
          {readResult.tool === 'get_shortages_and_forecast' &&
            readResult.forecastWarnings &&
            readResult.forecastWarnings.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-amber-900">
                  {t('copilot.forecastWarningsTitle')}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {readResult.forecastWarnings.slice(0, 6).map((w) => (
                    <div
                      key={w.key}
                      className="rounded border border-amber-200 bg-white px-3 py-2 text-xs space-y-0.5"
                    >
                      <div className="font-semibold text-slate-900">
                        {w.demandType} · {w.areaName}
                      </div>
                      <div className="text-slate-600">
                        3h: {w.predicted3h} · 6h: {w.predicted6h} · avail: {w.available}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

          {/* Standard list/cards/map display */}
          {readResult.tool !== 'get_situation_report' && (
            <>
              {viewMode === 'map' ? (
                <CopilotResultMap
                  markers={readResult.mapMarkers}
                  emptyLabel={t('copilot.emptyMap')}
                />
              ) : readResult.items.length === 0 ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600">
                  {t('copilot.emptyResults')}
                </div>
              ) : viewMode === 'table' ? (
                <>
                  <div className="md:hidden grid grid-cols-1 gap-3">
                    {readResult.items.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            {item.ref && (
                              <div className="font-mono text-[11px] text-slate-500">{item.ref}</div>
                            )}
                            <div className="font-semibold text-sm text-slate-900">{item.title}</div>
                            <div className="text-xs text-slate-500">{item.subtitle}</div>
                          </div>
                          {item.badge && (
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[11px] font-medium shrink-0 ${
                                BADGE_CLASSES[item.badgeTone ?? 'slate']
                              }`}
                            >
                              {item.badge}
                            </span>
                          )}
                        </div>
                        {item.meta && item.meta.length > 0 && (
                          <div className="text-xs text-slate-600">{item.meta.join(' · ')}</div>
                        )}
                        <Link
                          to={item.linkTo}
                          className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline print:hidden"
                        >
                          {t('copilot.openRecord')}
                          <ExternalLink className="w-3 h-3" />
                        </Link>
                      </div>
                    ))}
                  </div>
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-sm border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
                          <th className="py-2 pr-3">{t('copilot.columns.ref')}</th>
                          <th className="py-2 pr-3">{t('copilot.columns.item')}</th>
                          <th className="py-2 pr-3">{t('copilot.columns.status')}</th>
                          <th className="py-2 pr-3">{t('copilot.columns.details')}</th>
                          <th className="py-2 text-right print:hidden">{t('copilot.columns.link')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {readResult.items.map((item) => (
                          <tr key={item.id} className="hover:bg-slate-50">
                            <td className="py-2.5 pr-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                              {item.ref ?? '—'}
                            </td>
                            <td className="py-2.5 pr-3">
                              <div className="font-medium text-slate-900">{item.title}</div>
                              <div className="text-xs text-slate-500">{item.subtitle}</div>
                            </td>
                            <td className="py-2.5 pr-3 whitespace-nowrap">
                              {item.badge && (
                                <span
                                  className={`inline-block rounded border px-2 py-0.5 text-xs font-medium ${
                                    BADGE_CLASSES[item.badgeTone ?? 'slate']
                                  }`}
                                >
                                  {item.badge}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 pr-3 text-xs text-slate-600">
                              {item.meta?.join(' · ') || '—'}
                            </td>
                            <td className="py-2.5 text-right whitespace-nowrap print:hidden">
                              <Link
                                to={item.linkTo}
                                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
                              >
                                {t('copilot.openRecord')}
                                <ExternalLink className="w-3 h-3" />
                              </Link>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {readResult.items.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 flex flex-col justify-between gap-2"
                    >
                      <div className="space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-semibold text-sm text-slate-900">{item.title}</div>
                          {item.badge && (
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[11px] font-medium shrink-0 ${
                                BADGE_CLASSES[item.badgeTone ?? 'slate']
                              }`}
                            >
                              {item.badge}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-600">{item.subtitle}</div>
                        {item.meta && item.meta.length > 0 && (
                          <div className="text-[11px] text-slate-500">{item.meta.join(' · ')}</div>
                        )}
                      </div>
                      <Link
                        to={item.linkTo}
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline print:hidden"
                      >
                        {t('copilot.openRecord')}
                        <ExternalLink className="w-3 h-3" />
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* Session Activity Log + Capabilities */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 print:hidden">
        <section className="lg:col-span-2 rounded-xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-bold text-slate-900 inline-flex items-center gap-2">
              <History className="w-4 h-4 text-slate-600" />
              {t('copilot.activityLogTitle')}
            </h2>
            <span className="text-xs text-slate-500">{activityLog.length}</span>
          </div>

          {activityLog.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              {t('copilot.activityLogEmpty')}
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
              {activityLog.map((item) => (
                <li key={item.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-medium text-slate-900 truncate">{item.command}</div>
                    <div className="text-slate-600">{item.summary}</div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0 text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {new Date(item.timestampIso).toLocaleTimeString()}
                    </span>
                    <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-medium text-slate-700">
                      {item.outcome}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5 space-y-3">
          <h2 className="font-display text-base font-bold text-slate-900 inline-flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-slate-600" />
            {t('copilot.guardrailsTitle')}
          </h2>
          <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-4">
            <li>{t('copilot.guardrails.readTools')}</li>
            <li>{t('copilot.guardrails.actionTools')}</li>
            <li>{t('copilot.guardrails.confirmFirst')}</li>
            <li>{t('copilot.guardrails.noDeleteRoles')}</li>
            <li>{t('copilot.guardrails.noPiiToAi')}</li>
            <li>{t('copilot.guardrails.userAccessOnly')}</li>
          </ul>
        </section>
      </div>
    </div>
  );
}
