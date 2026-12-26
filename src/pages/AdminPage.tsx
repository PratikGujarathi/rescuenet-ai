import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  Shield,
  UserMinus,
  UserX,
  XCircle,
} from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { UserAvatar } from '../components/UserAvatar';
import { useAuth } from '../contexts/AuthContext';
import {
  approveCoordinatorApplication,
  listActiveCoordinators,
  listCoordinatorApplications,
  rejectCoordinatorApplication,
  removeCoordinatorRole,
  type ApplicationStatus,
  type CoordinatorApplication,
  type UserProfile,
} from '../lib/userService';
import { FIELD_LIMITS } from '../lib/validation';

type FilterTab = 'all' | ApplicationStatus;

function AppStatusLabel({ status }: { status: ApplicationStatus }) {
  const { t } = useTranslation();
  if (status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{t('coordinatorApp.status.approved')}</span>
      </span>
    );
  }
  if (status === 'rejected') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-red-50 text-red-700 border border-red-200 whitespace-nowrap">
        <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{t('coordinatorApp.status.rejected')}</span>
      </span>
    );
  }
  if (status === 'removed') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-300 whitespace-nowrap">
        <UserX className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{t('coordinatorApp.status.removed')}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
      <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{t('coordinatorApp.status.pending')}</span>
    </span>
  );
}

export function AdminPage() {
  const { t } = useTranslation();
  const { user } = useAuth();

  const [applications, setApplications] = useState<CoordinatorApplication[]>([]);
  const [coordinators, setCoordinators] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [successKey, setSuccessKey] = useState<string | null>(null);

  const [filter, setFilter] = useState<FilterTab>('pending');
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [confirmRemoveUid, setConfirmRemoveUid] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorKey(null);
    try {
      const [apps, coords] = await Promise.all([
        listCoordinatorApplications(),
        listActiveCoordinators(),
      ]);
      setApplications(apps);
      setCoordinators(coords);
    } catch {
      setErrorKey('admin.loadError');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredApplications = useMemo(() => {
    if (filter === 'all') {
      return applications;
    }
    return applications.filter((app) => app.status === filter);
  }, [applications, filter]);

  const handleApprove = async (application: CoordinatorApplication) => {
    if (!user) {
      return;
    }
    setBusyUid(application.uid);
    setErrorKey(null);
    setSuccessKey(null);
    try {
      await approveCoordinatorApplication(
        user.uid,
        application,
        reviewNotes[application.uid] ?? ''
      );
      setSuccessKey('admin.approvedSuccess');
      await loadData();
    } catch {
      setErrorKey('admin.actionError');
    } finally {
      setBusyUid(null);
    }
  };

  const handleReject = async (application: CoordinatorApplication) => {
    if (!user) {
      return;
    }
    setBusyUid(application.uid);
    setErrorKey(null);
    setSuccessKey(null);
    try {
      await rejectCoordinatorApplication(
        user.uid,
        application.uid,
        reviewNotes[application.uid] ?? ''
      );
      setSuccessKey('admin.rejectedSuccess');
      await loadData();
    } catch {
      setErrorKey('admin.actionError');
    } finally {
      setBusyUid(null);
    }
  };

  const handleRemoveCoordinator = async (targetUid: string) => {
    if (!user) {
      return;
    }
    setBusyUid(targetUid);
    setErrorKey(null);
    setSuccessKey(null);
    try {
      await removeCoordinatorRole(user.uid, targetUid);
      setConfirmRemoveUid(null);
      setSuccessKey('admin.removedSuccess');
      await loadData();
    } catch {
      setErrorKey('admin.actionError');
    } finally {
      setBusyUid(null);
    }
  };

  const formatScope = (state?: string, city?: string, wholeState?: boolean) => {
    if (!state) {
      return t('coordinatorApp.allRegions');
    }
    if (wholeState || !city) {
      return `${state} (${t('coordinatorApp.wholeStateShort')})`;
    }
    return `${city}, ${state}`;
  };

  const tabs: { key: FilterTab; labelKey: string }[] = [
    { key: 'pending', labelKey: 'coordinatorApp.status.pending' },
    { key: 'approved', labelKey: 'coordinatorApp.status.approved' },
    { key: 'rejected', labelKey: 'coordinatorApp.status.rejected' },
    { key: 'removed', labelKey: 'coordinatorApp.status.removed' },
    { key: 'all', labelKey: 'admin.filterAll' },
  ];

  return (
    <div className="space-y-8">
      <PageHeader
        title={t('pages.admin.title')}
        subtitle={t('pages.admin.subtitle')}
        action={
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-2 min-h-[40px] px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{t('admin.refresh')}</span>
          </button>
        }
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

      {successKey && (
        <div
          role="status"
          className="flex items-center gap-2.5 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
          <span>{t(successKey)}</span>
        </div>
      )}

      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-slate-900">
            {t('admin.applicationsTitle')}
          </h2>

          <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start overflow-x-auto max-w-full">
            {tabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilter(tab.key)}
                className={`px-3 py-1.5 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  filter === tab.key
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t(tab.labelKey)}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 flex items-center justify-center gap-3 text-slate-600">
            <Loader2 className="w-5 h-5 animate-spin text-navy-800" aria-hidden="true" />
            <span className="text-sm">{t('admin.loading')}</span>
          </div>
        ) : filteredApplications.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl px-6 py-12 text-center">
            <Shield className="w-8 h-8 text-slate-400 mx-auto mb-3" aria-hidden="true" />
            <p className="text-base font-semibold text-slate-900">{t('admin.noApplicationsTitle')}</p>
            <p className="mt-1 text-sm text-slate-600">{t('admin.noApplicationsBody')}</p>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredApplications.map((app) => {
              const isBusy = busyUid === app.uid;
              return (
                <article
                  key={app.uid}
                  className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-slate-900">
                        {app.applicantName}
                      </h3>
                      <p className="text-sm text-slate-600 break-all">{app.applicantEmail}</p>
                    </div>
                    <AppStatusLabel status={app.status} />
                  </div>

                  <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm pt-2 border-t border-slate-100">
                    <div>
                      <dt className="text-xs text-slate-500">{t('coordinatorApp.fields.orgName')}</dt>
                      <dd className="font-medium text-slate-900 mt-0.5">{app.organizationName}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">{t('coordinatorApp.fields.orgId')}</dt>
                      <dd className="font-medium text-slate-900 mt-0.5">{app.organizationId}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">{t('coordinatorApp.fields.scope')}</dt>
                      <dd className="font-medium text-slate-900 mt-0.5">
                        {formatScope(app.scopeState, app.scopeCity, app.wholeState)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-slate-500">{t('coordinatorApp.fields.phone')}</dt>
                      <dd className="font-medium text-slate-900 mt-0.5 tabular-nums">{app.phone}</dd>
                    </div>
                  </dl>

                  {app.reviewNote && (
                    <p className="text-xs sm:text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
                      <span className="font-medium text-slate-700">
                        {t('coordinatorApp.reviewNoteLabel')}:{' '}
                      </span>
                      {app.reviewNote}
                    </p>
                  )}

                  <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center gap-3">
                    <input
                      type="text"
                      maxLength={FIELD_LIMITS.reviewNoteMax}
                      value={reviewNotes[app.uid] ?? ''}
                      onChange={(event) =>
                        setReviewNotes((prev) => ({
                          ...prev,
                          [app.uid]: event.target.value,
                        }))
                      }
                      placeholder={t('admin.reviewNotePlaceholder')}
                      aria-label={t('admin.reviewNotePlaceholder')}
                      className="flex-1 min-h-[40px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-navy-700"
                    />

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy || app.status === 'approved'}
                        onClick={() => void handleApprove(app)}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
                      >
                        {isBusy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                        <span>{t('admin.approve')}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy || app.status === 'rejected'}
                        onClick={() => void handleReject(app)}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 text-sm font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap"
                      >
                        <span>{t('admin.reject')}</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="space-y-4 pt-2">
        <h2 className="text-lg font-semibold text-slate-900">
          {t('admin.activeCoordinatorsTitle')}
        </h2>

        {loading ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 flex items-center justify-center gap-3 text-slate-600">
            <Loader2 className="w-5 h-5 animate-spin text-navy-800" aria-hidden="true" />
            <span className="text-sm">{t('admin.loading')}</span>
          </div>
        ) : coordinators.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl px-6 py-10 text-center">
            <p className="text-base font-semibold text-slate-900">
              {t('admin.noCoordinatorsTitle')}
            </p>
            <p className="mt-1 text-sm text-slate-600">{t('admin.noCoordinatorsBody')}</p>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
            {coordinators.map((coord) => {
              const isBusy = busyUid === coord.uid;
              const confirming = confirmRemoveUid === coord.uid;
              return (
                <div
                  key={coord.uid}
                  className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <UserAvatar name={coord.name} photoURL={coord.photoURL} sizeClass="w-10 h-10" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">{coord.name}</p>
                      <p className="text-xs text-slate-600 truncate">{coord.email}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {formatScope(coord.scopeState, coord.scopeCity)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {confirming ? (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRemoveCoordinator(coord.uid)}
                          className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                        >
                          {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                          <span>{t('admin.confirmRemove')}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmRemoveUid(null)}
                          className="inline-flex items-center justify-center min-h-[38px] px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                        >
                          {t('common.cancel')}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmRemoveUid(coord.uid)}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <UserMinus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{t('admin.removeCoordinator')}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
