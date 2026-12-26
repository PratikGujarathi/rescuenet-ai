import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  RotateCcw,
  ShieldCheck,
  UserX,
  XCircle,
} from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import { PageHeader } from '../components/PageHeader';
import { SearchableSelect } from '../components/location/SearchableSelect';
import { useAuth } from '../contexts/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  getCitiesByIndianState,
  getIndianStates,
  OTHER_CITY_VALUE,
  type LocationOption,
} from '../lib/indiaLocations';
import {
  submitCoordinatorApplication,
  type ApplicationStatus,
  type CoordinatorApplication,
} from '../lib/userService';
import { FIELD_LIMITS, VALIDATION_PATTERNS } from '../lib/validation';

function StatusBadge({ status }: { status: ApplicationStatus }) {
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

export function ApplyCoordinatorPage() {
  const { t } = useTranslation();
  const { user, profile } = useAuth();
  const orgNameId = useId();
  const orgIdFieldId = useId();
  const phoneId = useId();
  const wholeStateId = useId();
  const customCityId = useId();

  const [application, setApplication] = useState<CoordinatorApplication | null>(null);
  const [loadingApp, setLoadingApp] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showResubmitForm, setShowResubmitForm] = useState(false);

  const [organizationName, setOrganizationName] = useState('');
  const [organizationId, setOrganizationId] = useState('');
  const [phone, setPhone] = useState('');
  const [stateCode, setStateCode] = useState('');
  const [stateName, setStateName] = useState('');
  const [wholeState, setWholeState] = useState(false);
  const [city, setCity] = useState('');
  const [isOtherCity, setIsOtherCity] = useState(false);
  const [customCity, setCustomCity] = useState('');

  const [states, setStates] = useState<LocationOption[]>([]);
  const [cities, setCities] = useState<LocationOption[]>([]);
  const [loadingStates, setLoadingStates] = useState(true);
  const [loadingCities, setLoadingCities] = useState(false);
  const [locationError, setLocationError] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState(false);

  const [reloadTick, setReloadTick] = useState(0);

  const fetchApplication = useCallback(() => {
    setReloadTick((prev) => prev + 1);
  }, []);

  useEffect(() => {
    if (!user) {
      return;
    }
    setLoadingApp(true);
    setLoadError(null);
    const path = `coordinatorApplications/${user.uid}`;
    const unsubscribe = onSnapshot(
      doc(db, 'coordinatorApplications', user.uid),
      (snap) => {
        const existing = snap.exists() ? (snap.data() as CoordinatorApplication) : null;
        setApplication(existing);
        if (existing) {
          setOrganizationName(existing.organizationName);
          setOrganizationId(existing.organizationId);
          setPhone(existing.phone);
          setStateCode(existing.scopeStateCode);
          setStateName(existing.scopeState);
          setWholeState(existing.wholeState);
          if (!existing.wholeState && existing.scopeCity) {
            setCity(existing.scopeCity);
            setIsOtherCity(false);
            setCustomCity('');
          }
        }
        setLoadingApp(false);
      },
      (error) => {
        setLoadError('coordinatorApp.loadError');
        setLoadingApp(false);
        handleFirestoreError(error, OperationType.GET, path);
      }
    );
    return unsubscribe;
  }, [user, reloadTick]);

  const effectiveStatus: ApplicationStatus | null = application
    ? application.status === 'approved' &&
      profile?.role !== 'coordinator' &&
      profile?.role !== 'admin'
      ? 'removed'
      : application.status
    : null;

  const canResubmit = effectiveStatus === 'rejected' || effectiveStatus === 'removed';

  const loadStates = useCallback(async () => {
    setLoadingStates(true);
    setLocationError(false);
    try {
      setStates(await getIndianStates());
    } catch {
      setLocationError(true);
    } finally {
      setLoadingStates(false);
    }
  }, []);

  useEffect(() => {
    void loadStates();
  }, [loadStates]);

  const loadCities = useCallback(async (code: string) => {
    if (!code) {
      setCities([]);
      return;
    }
    setLoadingCities(true);
    setLocationError(false);
    try {
      setCities(await getCitiesByIndianState(code));
    } catch {
      setLocationError(true);
    } finally {
      setLoadingCities(false);
    }
  }, []);

  useEffect(() => {
    void loadCities(stateCode);
  }, [stateCode, loadCities]);

  const handleStateChange = (nextCode: string, option?: LocationOption) => {
    setStateCode(nextCode);
    setStateName(option?.label ?? '');
    setCity('');
    setIsOtherCity(false);
    setCustomCity('');
  };

  const handleCityChange = (nextCity: string) => {
    if (nextCity === OTHER_CITY_VALUE) {
      setCity(OTHER_CITY_VALUE);
      setIsOtherCity(true);
      return;
    }
    setCity(nextCity);
    setIsOtherCity(false);
    setCustomCity('');
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!user || !profile) {
      return;
    }
    setFormError(null);
    setSubmitSuccess(false);

    const orgNameTrimmed = organizationName.trim();
    const orgIdTrimmed = organizationId.trim();
    const phoneTrimmed = phone.trim();
    const resolvedCity = wholeState ? '' : (isOtherCity ? customCity.trim() : city.trim());

    if (orgNameTrimmed.length < FIELD_LIMITS.organizationNameMin) {
      setFormError('coordinatorApp.errors.orgName');
      return;
    }
    if (orgIdTrimmed.length < FIELD_LIMITS.organizationIdMin) {
      setFormError('coordinatorApp.errors.orgId');
      return;
    }
    if (!stateCode || !stateName) {
      setFormError('coordinatorApp.errors.state');
      return;
    }
    if (!wholeState && !resolvedCity) {
      setFormError('coordinatorApp.errors.city');
      return;
    }
    if (!VALIDATION_PATTERNS.phone.test(phoneTrimmed)) {
      setFormError('coordinatorApp.errors.phone');
      return;
    }

    setSubmitting(true);
    try {
      const isResubmit = application !== null && canResubmit;
      await submitCoordinatorApplication(
        user,
        profile,
        {
          organizationName: orgNameTrimmed,
          organizationId: orgIdTrimmed,
          scopeState: stateName,
          scopeStateCode: stateCode,
          scopeCity: resolvedCity,
          wholeState,
          phone: phoneTrimmed,
        },
        isResubmit
      );
      setShowResubmitForm(false);
      setSubmitSuccess(true);
    } catch {
      setFormError('coordinatorApp.errors.submitFailed');
    } finally {
      setSubmitting(false);
    }
  };

  if (profile?.role === 'coordinator' || profile?.role === 'admin') {
    const scopeLabel = profile.scopeState
      ? profile.scopeCity
        ? `${profile.scopeCity}, ${profile.scopeState}`
        : `${profile.scopeState} (${t('coordinatorApp.wholeStateShort')})`
      : t('coordinatorApp.allRegions');

    return (
      <div className="space-y-6 max-w-3xl">
        <PageHeader
          title={t('coordinatorApp.title')}
          subtitle={t('coordinatorApp.subtitle')}
        />
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                {profile.role === 'admin'
                  ? t('coordinatorApp.alreadyAdminTitle')
                  : t('coordinatorApp.alreadyCoordinatorTitle')}
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                {t('coordinatorApp.assignedScope')}: <span className="font-medium text-slate-900">{scopeLabel}</span>
              </p>
            </div>
          </div>

          <div className="pt-2 flex flex-wrap gap-3">
            <Link
              to="/coordinator"
              className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 rounded-lg transition-colors"
            >
              {t('nav.coordinator')}
            </Link>
            {profile.role === 'admin' && (
              <Link
                to="/admin"
                className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
              >
                {t('nav.admin')}
              </Link>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader
        title={t('coordinatorApp.title')}
        subtitle={t('coordinatorApp.subtitle')}
      />

      {loadingApp ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 flex flex-col items-center justify-center gap-3 text-slate-600">
          <Loader2 className="w-6 h-6 animate-spin text-navy-800" aria-hidden="true" />
          <p className="text-sm">{t('coordinatorApp.loading')}</p>
        </div>
      ) : loadError ? (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-red-800"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-600" aria-hidden="true" />
            <span>{t(loadError)}</span>
          </span>
          <button
            type="button"
            onClick={() => void fetchApplication()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-red-200 rounded-md text-red-700 hover:bg-red-100 self-start sm:self-auto"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t('location.retry')}</span>
          </button>
        </div>
      ) : (
        <>
          {submitSuccess && (
            <div
              role="status"
              className="flex items-center gap-2.5 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
              <span>{t('coordinatorApp.submitSuccess')}</span>
            </div>
          )}

          {application && effectiveStatus && !showResubmitForm && (
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    {t('coordinatorApp.currentStatusTitle')}
                  </h2>
                  <p className="text-sm text-slate-600 mt-0.5">
                    {effectiveStatus === 'pending'
                      ? t('coordinatorApp.pendingHint')
                      : effectiveStatus === 'rejected'
                        ? t('coordinatorApp.rejectedHint')
                        : effectiveStatus === 'removed'
                          ? t('coordinatorApp.removedHint')
                          : t('coordinatorApp.approvedHint')}
                  </p>
                </div>
                <StatusBadge status={effectiveStatus} />
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <div>
                  <dt className="text-slate-500">{t('coordinatorApp.fields.orgName')}</dt>
                  <dd className="font-medium text-slate-900 mt-0.5">{application.organizationName}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t('coordinatorApp.fields.orgId')}</dt>
                  <dd className="font-medium text-slate-900 mt-0.5">{application.organizationId}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t('coordinatorApp.fields.scope')}</dt>
                  <dd className="font-medium text-slate-900 mt-0.5">
                    {application.wholeState
                      ? `${application.scopeState} (${t('coordinatorApp.wholeStateShort')})`
                      : `${application.scopeCity}, ${application.scopeState}`}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t('coordinatorApp.fields.phone')}</dt>
                  <dd className="font-medium text-slate-900 mt-0.5 tabular-nums">{application.phone}</dd>
                </div>
              </dl>

              {application.reviewNote && (
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-sm">
                  <p className="font-medium text-slate-700 mb-1">
                    {t('coordinatorApp.reviewNoteLabel')}
                  </p>
                  <p className="text-slate-600">{application.reviewNote}</p>
                </div>
              )}

              {canResubmit && (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSubmitSuccess(false);
                      setFormError(null);
                      setShowResubmitForm(true);
                    }}
                    className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 rounded-lg transition-colors"
                  >
                    {t('coordinatorApp.applyAgain')}
                  </button>
                </div>
              )}
            </section>
          )}

          {(!application || showResubmitForm) && (
            <form
              onSubmit={handleSubmit}
              className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5"
              noValidate
            >
              <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs sm:text-sm text-amber-900">
                {t('coordinatorApp.noAadhaarNotice')}
              </div>

              {formError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
                >
                  <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" aria-hidden="true" />
                  <span>{t(formError)}</span>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor={orgNameId} className="block text-sm font-medium text-slate-800 mb-1.5">
                    {t('coordinatorApp.fields.orgName')}
                  </label>
                  <input
                    id={orgNameId}
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.organizationNameMax}
                    value={organizationName}
                    onChange={(event) => setOrganizationName(event.target.value)}
                    placeholder={t('coordinatorApp.placeholders.orgName')}
                    className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 hover:border-slate-400 focus:outline-none focus:border-navy-700 focus:ring-2 focus:ring-blue-100"
                  />
                </div>

                <div>
                  <label htmlFor={orgIdFieldId} className="block text-sm font-medium text-slate-800 mb-1.5">
                    {t('coordinatorApp.fields.orgId')}
                  </label>
                  <input
                    id={orgIdFieldId}
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.organizationIdMax}
                    value={organizationId}
                    onChange={(event) => setOrganizationId(event.target.value)}
                    placeholder={t('coordinatorApp.placeholders.orgId')}
                    className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 hover:border-slate-400 focus:outline-none focus:border-navy-700 focus:ring-2 focus:ring-blue-100"
                  />
                  <p className="mt-1 text-xs text-slate-500">{t('coordinatorApp.orgIdHint')}</p>
                </div>
              </div>

              {locationError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-center justify-between gap-2">
                  <span>{t('location.errorTitle')}</span>
                  <button
                    type="button"
                    onClick={() => (states.length === 0 ? void loadStates() : void loadCities(stateCode))}
                    className="font-medium underline"
                  >
                    {t('location.retry')}
                  </button>
                </div>
              )}

              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <SearchableSelect
                    label={t('location.stateLabel')}
                    placeholder={t('location.statePlaceholder')}
                    searchPlaceholder={t('location.stateSearchPlaceholder')}
                    noResultsText={t('location.noResults')}
                    clearAriaLabel={t('location.clear')}
                    options={states}
                    value={stateCode}
                    onChange={handleStateChange}
                    loading={loadingStates}
                    loadingText={t('location.loadingStates')}
                  />

                  <SearchableSelect
                    label={t('location.cityLabel')}
                    placeholder={
                      wholeState
                        ? t('coordinatorApp.wholeStateShort')
                        : stateCode
                          ? t('location.cityPlaceholder')
                          : t('location.citySelectStateFirst')
                    }
                    searchPlaceholder={t('location.citySearchPlaceholder')}
                    noResultsText={t('location.noResults')}
                    clearAriaLabel={t('location.clear')}
                    options={cities}
                    value={wholeState ? '' : city}
                    onChange={handleCityChange}
                    disabled={!stateCode || wholeState}
                    loading={loadingCities}
                    loadingText={t('location.loadingCities')}
                    pinnedLastOption={{
                      value: OTHER_CITY_VALUE,
                      label: t('location.otherOption'),
                    }}
                  />
                </div>

                <label
                  htmlFor={wholeStateId}
                  className="inline-flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer select-none"
                >
                  <input
                    id={wholeStateId}
                    type="checkbox"
                    checked={wholeState}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setWholeState(checked);
                      if (checked) {
                        setCity('');
                        setIsOtherCity(false);
                        setCustomCity('');
                      }
                    }}
                    className="w-4 h-4 rounded border-slate-300 text-navy-900 focus:ring-blue-500"
                  />
                  <span>{t('coordinatorApp.wholeStateOption')}</span>
                </label>

                {!wholeState && isOtherCity && (
                  <div>
                    <label
                      htmlFor={customCityId}
                      className="block text-sm font-medium text-slate-800 mb-1.5"
                    >
                      {t('location.otherCityLabel')}
                    </label>
                    <input
                      id={customCityId}
                      type="text"
                      maxLength={FIELD_LIMITS.scopeCityMax}
                      value={customCity}
                      onChange={(event) => setCustomCity(event.target.value)}
                      placeholder={t('location.otherCityPlaceholder')}
                      className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 hover:border-slate-400 focus:outline-none focus:border-navy-700 focus:ring-2 focus:ring-blue-100"
                    />
                  </div>
                )}
              </div>

              <div>
                <label htmlFor={phoneId} className="block text-sm font-medium text-slate-800 mb-1.5">
                  {t('coordinatorApp.fields.phone')}
                </label>
                <input
                  id={phoneId}
                  type="tel"
                  required
                  maxLength={FIELD_LIMITS.phoneMax}
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  placeholder={t('coordinatorApp.placeholders.phone')}
                  className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 hover:border-slate-400 focus:outline-none focus:border-navy-700 focus:ring-2 focus:ring-blue-100 tabular-nums"
                />
              </div>

              <div className="pt-2 flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-2 min-h-[44px] px-6 py-2.5 text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 disabled:cursor-not-allowed rounded-lg transition-colors"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                  <span>
                    {submitting
                      ? t('coordinatorApp.submitting')
                      : canResubmit
                        ? t('coordinatorApp.resubmitButton')
                        : t('coordinatorApp.submitButton')}
                  </span>
                </button>

                {showResubmitForm && (
                  <button
                    type="button"
                    onClick={() => setShowResubmitForm(false)}
                    className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
                  >
                    {t('common.cancel')}
                  </button>
                )}
              </div>
            </form>
          )}
        </>
      )}
    </div>
  );
}
