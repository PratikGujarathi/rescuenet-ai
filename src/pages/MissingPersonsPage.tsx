import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  FilePlus2,
  Loader2,
  MapPin,
  PhoneCall,
  Search,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { MissingStatusBadge } from '../components/MissingStatusBadge';
import { IndiaLocationSelector } from '../components/location/IndiaLocationSelector';
import { LeafletPinMap } from '../components/map/LeafletPinMap';
import { useAuth } from '../contexts/AuthContext';
import { extractFirestoreErrorCode } from '../lib/firebase';
import { EMPTY_INDIA_LOCATION, type IndiaLocationValue } from '../lib/indiaLocations';
import {
  compressPhotoToJpegUnder100KB,
  PhotoValidationError,
} from '../lib/imageCompress';
import { formatRequestTimestamp } from '../lib/requestService';
import {
  createMissingPersonReport,
  createSighting,
  formatMissingLocation,
  MISSING_GENDERS,
  subscribeMissingIndex,
  subscribeMyMissingCases,
  subscribeMySightings,
  updateMissingPersonStatus,
  validateMissingPersonInput,
  validateSightingInput,
  withdrawMissingPhotoConsent,
  type MissingIndexEntry,
  type MissingPersonCase,
  type MissingPersonGender,
  type SightingReport,
} from '../lib/missingPersonsService';

type PageTab = 'search' | 'report' | 'mine';

function toLocalDateTimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function MissingPersonsPage() {
  const { t } = useTranslation();
  const { user } = useAuth();

  const [activeTab, setActiveTab] = useState<PageTab>('search');

  // Data streams
  const [indexItems, setIndexItems] = useState<MissingIndexEntry[]>([]);
  const [indexLoading, setIndexLoading] = useState(true);
  const [indexError, setIndexError] = useState(false);

  const [myCases, setMyCases] = useState<MissingPersonCase[]>([]);
  const [myCasesLoading, setMyCasesLoading] = useState(true);

  const [mySightings, setMySightings] = useState<SightingReport[]>([]);

  // Search filters
  const [searchQuery, setSearchQuery] = useState('');
  const [searchLocation, setSearchLocation] = useState<IndiaLocationValue>(EMPTY_INDIA_LOCATION);

  // Report form state
  const [name, setName] = useState('');
  const [ageStr, setAgeStr] = useState('');
  const [gender, setGender] = useState<MissingPersonGender>('female');
  const [description, setDescription] = useState('');
  const [clothing, setClothing] = useState('');
  const [reportLocation, setReportLocation] = useState<IndiaLocationValue>(EMPTY_INDIA_LOCATION);
  const [area, setArea] = useState('');
  const [areaLookingUp, setAreaLookingUp] = useState(false);
  const areaManualRef = useRef(false);
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [lastSeenDateTime, setLastSeenDateTime] = useState(() => toLocalDateTimeInput(new Date()));
  const [relation, setRelation] = useState('');
  const [phone, setPhone] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [photoSizeBytes, setPhotoSizeBytes] = useState<number | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoErrorKey, setPhotoErrorKey] = useState<string | null>(null);
  const [photoConsent, setPhotoConsent] = useState(false);
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [reportError, setReportError] = useState<{ key: string; code?: string } | null>(null);
  const [reportSuccess, setReportSuccess] = useState(false);

  // Enlarged thumbnail preview modal in search results
  const [enlargedPhoto, setEnlargedPhoto] = useState<{ url: string; name: string } | null>(null);

  // Close own case & withdraw photo consent confirmation
  const [confirmCloseId, setConfirmCloseId] = useState<string | null>(null);
  const [closingId, setClosingId] = useState<string | null>(null);
  const [confirmWithdrawId, setConfirmWithdrawId] = useState<string | null>(null);
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);
  const [mineSuccessKey, setMineSuccessKey] = useState<string | null>(null);
  const [mineError, setMineError] = useState<{ key: string; code?: string } | null>(null);

  // Sighting modal state
  const [sightingOpen, setSightingOpen] = useState(false);
  const [sightingTarget, setSightingTarget] = useState<MissingIndexEntry | null>(null);
  const [sightingLocation, setSightingLocation] = useState<IndiaLocationValue>(EMPTY_INDIA_LOCATION);
  const [sightingPlace, setSightingPlace] = useState('');
  const [sightingTime, setSightingTime] = useState(() => toLocalDateTimeInput(new Date()));
  const [sightingNote, setSightingNote] = useState('');
  const [sightingPhone, setSightingPhone] = useState('');
  const [sightingSaving, setSightingSaving] = useState(false);
  const [sightingError, setSightingError] = useState<{ key: string; code?: string } | null>(null);
  const [sightingSuccess, setSightingSuccess] = useState(false);

  useEffect(() => {
    setIndexLoading(true);
    setIndexError(false);
    const unsubIndex = subscribeMissingIndex(
      (items) => {
        setIndexItems(items);
        setIndexLoading(false);
      },
      () => {
        setIndexError(true);
        setIndexLoading(false);
      }
    );

    if (!user) {
      setMyCases([]);
      setMySightings([]);
      setMyCasesLoading(false);
      return () => {
        unsubIndex();
      };
    }

    setMyCasesLoading(true);
    const unsubMine = subscribeMyMissingCases(
      user.uid,
      (items) => {
        setMyCases(items);
        setMyCasesLoading(false);
      },
      () => {
        setMyCasesLoading(false);
      }
    );

    const unsubSightings = subscribeMySightings(
      user.uid,
      (items) => {
        setMySightings(items);
      },
      () => {
        // Non-blocking
      }
    );

    return () => {
      unsubIndex();
      unsubMine();
      unsubSightings();
    };
  }, [user]);

  useEffect(() => {
    if (!sightingOpen && !enlargedPhoto) {
      return;
    }
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSightingOpen(false);
        setEnlargedPhoto(null);
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [sightingOpen, enlargedPhoto]);

  const searchCity = searchLocation.isOtherCity
    ? searchLocation.customCity.trim()
    : searchLocation.city.trim();

  const filteredIndex = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return indexItems.filter((item) => {
      if (q && !item.name.toLowerCase().includes(q)) {
        return false;
      }
      if (
        searchLocation.stateName &&
        item.stateName.toLowerCase() !== searchLocation.stateName.toLowerCase()
      ) {
        return false;
      }
      if (searchCity && item.city.toLowerCase() !== searchCity.toLowerCase()) {
        return false;
      }
      return true;
    });
  }, [indexItems, searchQuery, searchLocation.stateName, searchCity]);

  const handlePhotoChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    setPhotoErrorKey(null);
    setPhotoBusy(true);
    try {
      const result = await compressPhotoToJpegUnder100KB(file);
      setPhotoDataUrl(result.dataUrl);
      setPhotoSizeBytes(result.sizeBytes);
    } catch (error) {
      setPhotoDataUrl(null);
      setPhotoSizeBytes(null);
      if (error instanceof PhotoValidationError) {
        if (error.code === 'INVALID_TYPE') {
          setPhotoErrorKey('missing.photo.invalidType');
        } else if (error.code === 'FILE_TOO_LARGE' || error.code === 'COMPRESS_TOO_LARGE') {
          setPhotoErrorKey('missing.photo.tooLarge');
        } else {
          setPhotoErrorKey('missing.photo.failed');
        }
      } else {
        setPhotoErrorKey('missing.photo.failed');
      }
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleSubmitReport = async (event: FormEvent) => {
    event.preventDefault();
    if (!user) {
      return;
    }
    setReportError(null);
    setReportSuccess(false);

    const resolvedCity = reportLocation.isOtherCity
      ? reportLocation.customCity.trim()
      : reportLocation.city.trim();

    const parsedAge = ageStr.trim() === '' ? Number.NaN : Number(ageStr);

    const input = {
      name,
      age: parsedAge,
      gender,
      description,
      clothing,
      stateCode: reportLocation.stateCode,
      stateName: reportLocation.stateName.trim(),
      city: resolvedCity,
      area,
      lat: pin?.lat ?? null,
      lng: pin?.lng ?? null,
      lastSeenDateTime,
      relation,
      phone,
      photoDataUrl,
      photoConsent: Boolean(photoConsent && photoDataUrl && parsedAge >= 18),
      consentAccepted,
    };

    const validationError = validateMissingPersonInput(input);
    if (validationError) {
      setReportError({ key: validationError });
      return;
    }

    setSubmitting(true);
    try {
      await createMissingPersonReport(user.uid, input);
      setName('');
      setAgeStr('');
      setGender('female');
      setDescription('');
      setClothing('');
      setArea('');
      areaManualRef.current = false;
      setPin(null);
      setLastSeenDateTime(toLocalDateTimeInput(new Date()));
      setRelation('');
      setPhone('');
      setPhotoDataUrl(null);
      setPhotoSizeBytes(null);
      setPhotoErrorKey(null);
      setPhotoConsent(false);
      setConsentAccepted(false);
      setReportSuccess(true);
      setActiveTab('mine');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      setReportError({
        key: 'missing.errors.submitFailed',
        code: extractFirestoreErrorCode(error),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseOwnCase = async (record: MissingPersonCase) => {
    if (!user) {
      return;
    }
    setClosingId(record.id);
    setMineError(null);
    setMineSuccessKey(null);
    try {
      await updateMissingPersonStatus(record, 'closed', user.uid);
      setConfirmCloseId(null);
    } catch (error) {
      setMineError({
        key: 'missing.errors.updateFailed',
        code: extractFirestoreErrorCode(error),
      });
    } finally {
      setClosingId(null);
    }
  };

  const handleWithdrawConsent = async (record: MissingPersonCase) => {
    if (!user) {
      return;
    }
    setWithdrawingId(record.id);
    setMineError(null);
    setMineSuccessKey(null);
    try {
      await withdrawMissingPhotoConsent(record);
      setConfirmWithdrawId(null);
      setMineSuccessKey('missing.withdrawSuccess');
    } catch (error) {
      setMineError({
        key: 'missing.errors.updateFailed',
        code: extractFirestoreErrorCode(error),
      });
    } finally {
      setWithdrawingId(null);
    }
  };

  const openSightingModal = (target: MissingIndexEntry | null) => {
    setSightingTarget(target);
    setSightingPlace('');
    setSightingTime(toLocalDateTimeInput(new Date()));
    setSightingNote('');
    setSightingPhone('');
    setSightingError(null);
    setSightingSuccess(false);
    if (target) {
      setSightingLocation({
        stateCode: '',
        stateName: target.stateName,
        city: target.city,
        isOtherCity: false,
        customCity: '',
      });
    } else {
      setSightingLocation(searchLocation);
    }
    setSightingOpen(true);
  };

  const handleSubmitSighting = async (event: FormEvent) => {
    event.preventDefault();
    if (!user) {
      return;
    }
    setSightingError(null);

    const resolvedState = sightingTarget ? sightingTarget.stateName : sightingLocation.stateName.trim();
    const resolvedCity = sightingTarget
      ? sightingTarget.city
      : sightingLocation.isOtherCity
        ? sightingLocation.customCity.trim()
        : sightingLocation.city.trim();

    const input = {
      caseId: sightingTarget ? sightingTarget.id : null,
      place: sightingPlace,
      seenDateTime: sightingTime,
      note: sightingNote,
      phone: sightingPhone,
      stateName: resolvedState,
      city: resolvedCity,
    };

    const validationError = validateSightingInput(input);
    if (validationError) {
      setSightingError({ key: validationError });
      return;
    }

    setSightingSaving(true);
    try {
      await createSighting(user.uid, input);
      setSightingOpen(false);
      setSightingSuccess(true);
    } catch (error) {
      setSightingError({
        key: 'missing.sightings.errors.submitFailed',
        code: extractFirestoreErrorCode(error),
      });
    } finally {
      setSightingSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('pages.missingPersons.title')}
        subtitle={t('pages.missingPersons.subtitle')}
      />

      {/* Mandatory Police / Childline guidance */}
      <div className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-sm font-medium text-amber-950">{t('missing.helplineNotice')}</p>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <a
            href="tel:112"
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-bold text-white bg-red-700 hover:bg-red-800 rounded-lg tabular-nums whitespace-nowrap"
          >
            <PhoneCall className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>112</span>
          </a>
          <a
            href="tel:1098"
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-bold text-amber-950 bg-amber-200 hover:bg-amber-300 rounded-lg tabular-nums whitespace-nowrap"
          >
            <PhoneCall className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Childline 1098</span>
          </a>
        </div>
      </div>

      {reportSuccess && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900"
        >
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
            <p>{t('missing.reportSuccess')}</p>
          </div>
          <button
            type="button"
            onClick={() => setReportSuccess(false)}
            aria-label={t('nav.close')}
            className="text-emerald-700 hover:text-emerald-900"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {sightingSuccess && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900"
        >
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
            <p>{t('missing.sightings.submitSuccess')}</p>
          </div>
          <button
            type="button"
            onClick={() => setSightingSuccess(false)}
            aria-label={t('nav.close')}
            className="text-emerald-700 hover:text-emerald-900"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="inline-flex items-center gap-1 p-1 bg-slate-200/80 rounded-xl overflow-x-auto max-w-full">
        <button
          type="button"
          onClick={() => setActiveTab('search')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'search'
              ? 'bg-white text-navy-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('missing.tabs.search')}</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('report')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'report'
              ? 'bg-white text-navy-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <FilePlus2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('missing.tabs.report')}</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('mine')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'mine'
              ? 'bg-white text-navy-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Users className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('missing.tabs.mine')}</span>
          <span className="text-xs font-medium text-slate-500 tabular-nums">({myCases.length})</span>
        </button>
      </div>

      {/* Tab 1: Search verified adult cases */}
      {activeTab === 'search' && (
        <div className="space-y-4">
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs sm:text-sm text-slate-600">{t('missing.searchPrivacyNote')}</p>
              <button
                type="button"
                onClick={() => openSightingModal(null)}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 text-xs sm:text-sm font-semibold text-navy-900 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
              >
                <Eye className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{t('missing.sightings.haveInfoButton')}</span>
              </button>
            </div>

            <label className="block space-y-1.5 text-sm">
              <span className="font-medium text-slate-800">{t('missing.searchNameLabel')}</span>
              <div className="relative">
                <Search
                  className="w-4 h-4 text-slate-400 pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('missing.searchNamePlaceholder')}
                  className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                />
              </div>
            </label>

            <IndiaLocationSelector value={searchLocation} onChange={setSearchLocation} />
          </section>

          {indexError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
              <p>{t('missing.errors.loadFailed')}</p>
            </div>
          )}

          {indexLoading ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 flex flex-col items-center justify-center gap-3 text-slate-600">
              <Loader2 className="w-6 h-6 animate-spin text-navy-800" aria-hidden="true" />
              <p className="text-sm">{t('missing.loading')}</p>
            </div>
          ) : filteredIndex.length === 0 ? (
            <EmptyState
              icon={Users}
              title={t('missing.emptySearchTitle')}
              body={t('missing.emptySearchBody')}
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredIndex.map((entry) => (
                <article
                  key={entry.id}
                  className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
                >
                  <div className="flex items-start gap-4">
                    {entry.thumbnail ? (
                      <button
                        type="button"
                        onClick={() =>
                          setEnlargedPhoto({ url: entry.thumbnail!, name: entry.name })
                        }
                        aria-label={t('missing.enlargePhoto', { name: entry.name })}
                        className="w-20 h-20 rounded-xl overflow-hidden border border-slate-200 bg-slate-100 shrink-0 hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-navy-800"
                      >
                        <img
                          src={entry.thumbnail}
                          alt={entry.name}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ) : (
                      <div
                        className="w-20 h-20 rounded-xl border border-dashed border-slate-300 bg-slate-50 flex flex-col items-center justify-center shrink-0 text-slate-400"
                        aria-label={t('missing.noPhotoPlaceholder')}
                      >
                        <Users className="w-6 h-6" aria-hidden="true" />
                      </div>
                    )}

                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-base font-bold text-slate-900 break-words">
                            {entry.name}
                          </h3>
                          <p className="text-xs sm:text-sm text-slate-600 tabular-nums">
                            {t('missing.ageYears', { age: entry.age })}
                          </p>
                        </div>
                        <MissingStatusBadge status={entry.status} />
                      </div>
                      <p className="flex items-center gap-1.5 text-xs sm:text-sm text-slate-600">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                        <span>
                          {entry.city}, {entry.stateName}
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2">
                    {entry.coordinatorPhone && (
                      <a
                        href={`tel:${entry.coordinatorPhone}`}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 text-xs sm:text-sm font-semibold text-navy-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <PhoneCall className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>{t('missing.callCoordinator')}</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => openSightingModal(entry)}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 text-xs sm:text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Eye className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>{t('missing.sightings.haveInfoButton')}</span>
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Report missing person */}
      {activeTab === 'report' && (
        <form
          onSubmit={handleSubmitReport}
          className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5 max-w-3xl"
        >
          <div>
            <h2 className="text-lg font-bold text-slate-900">{t('missing.reportTitle')}</h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">{t('missing.reportSubtitle')}</p>
          </div>

          {reportError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-0.5">
                <p>{t(reportError.key)}</p>
                {reportError.code && (
                  <p className="text-xs font-mono text-red-700">
                    {t('analysis.errorCodeLabel', { code: reportError.code })}
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block space-y-1.5 text-sm sm:col-span-2">
              <span className="font-medium text-slate-800">{t('missing.fields.name')}</span>
              <input
                type="text"
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('missing.placeholders.name')}
                className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
              />
            </label>

            <label className="block space-y-1.5 text-sm">
              <span className="font-medium text-slate-800">{t('missing.fields.age')}</span>
              <input
                type="number"
                min={0}
                max={120}
                step={1}
                value={ageStr}
                onChange={(e) => setAgeStr(e.target.value)}
                className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-navy-800/30"
              />
            </label>
          </div>

          {ageStr !== '' && Number(ageStr) < 18 && Number.isInteger(Number(ageStr)) && Number(ageStr) >= 0 && (
            <p className="text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2">
              {t('missing.minorNoticeForm')}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium text-slate-800">{t('missing.fields.gender')}</span>
              <select
                value={gender}
                onChange={(e) => setGender(e.target.value as MissingPersonGender)}
                className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
              >
                {MISSING_GENDERS.map((g) => (
                  <option key={g} value={g}>
                    {t(`missing.gender.${g}`)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5 text-sm">
              <span className="font-medium text-slate-800">{t('missing.fields.lastSeenAt')}</span>
              <input
                type="datetime-local"
                value={lastSeenDateTime}
                onChange={(e) => setLastSeenDateTime(e.target.value)}
                className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
              />
            </label>
          </div>

          <label className="block space-y-1.5 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-slate-800">{t('missing.fields.description')}</span>
              <span className="text-xs text-slate-500 tabular-nums">{description.length}/1000</span>
            </div>
            <textarea
              rows={3}
              maxLength={1000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('missing.placeholders.description')}
              className="w-full px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
            />
          </label>

          <label className="block space-y-1.5 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-slate-800">{t('missing.fields.clothing')}</span>
              <span className="text-xs text-slate-500 tabular-nums">{clothing.length}/300</span>
            </div>
            <input
              type="text"
              maxLength={300}
              value={clothing}
              onChange={(e) => setClothing(e.target.value)}
              placeholder={t('missing.placeholders.clothing')}
              className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
            />
          </label>

          <div className="space-y-3 pt-2 border-t border-slate-100">
            <h3 className="text-sm font-semibold text-slate-900">{t('missing.lastSeenSectionTitle')}</h3>
            <IndiaLocationSelector value={reportLocation} onChange={setReportLocation} />

            <label className="block space-y-1.5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-slate-800">{t('resources.areaLabel')}</span>
                <span className="text-xs text-slate-500 tabular-nums">{area.length}/150</span>
              </div>
              <input
                type="text"
                maxLength={150}
                value={area}
                onChange={(e) => {
                  areaManualRef.current = true;
                  setArea(e.target.value);
                }}
                placeholder={t('resources.areaPlaceholder')}
                className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
              />
              <span className="block text-xs text-slate-500">
                {areaLookingUp ? t('resources.areaLookingUp') : t('resources.areaHint')}
              </span>
            </label>

            <div className="space-y-1.5">
              <p className="text-sm font-medium text-slate-800">{t('missing.fields.mapPin')}</p>
              <LeafletPinMap
                value={pin}
                onChange={(coords) => {
                  areaManualRef.current = false;
                  setPin(coords);
                }}
                onPlaceNameResolved={(resolvedArea, source) => {
                  if (source === 'search') {
                    areaManualRef.current = false;
                    setArea(resolvedArea.slice(0, 150));
                  } else if (!areaManualRef.current) {
                    setArea(resolvedArea.slice(0, 150));
                  }
                }}
                onReverseLookupStateChange={setAreaLookingUp}
                interactive
                heightClass="h-60"
                ariaLabel={t('missing.fields.mapPin')}
                searchCity={
                  reportLocation.isOtherCity
                    ? reportLocation.customCity.trim()
                    : reportLocation.city.trim()
                }
                searchState={reportLocation.stateName}
                searchStateCode={reportLocation.stateCode}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
            <label className="block space-y-1.5 text-sm">
              <span className="font-medium text-slate-800">{t('missing.fields.relation')}</span>
              <input
                type="text"
                maxLength={80}
                value={relation}
                onChange={(e) => setRelation(e.target.value)}
                placeholder={t('missing.placeholders.relation')}
                className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
              />
            </label>

            <label className="block space-y-1.5 text-sm">
              <span className="font-medium text-slate-800">{t('requestForm.phoneLabel')}</span>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder={t('requestForm.phonePlaceholder')}
                className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-navy-800/30"
              />
            </label>
          </div>

          {/* Optional photo compressed to JPEG under 100 KB */}
          <div className="space-y-2 pt-2 border-t border-slate-100">
            <p className="text-sm font-medium text-slate-800">{t('missing.photo.label')}</p>
            <p className="text-xs text-slate-500">{t('missing.photo.hint')}</p>

            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 min-h-[40px] px-4 py-2 text-sm font-semibold text-navy-900 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer">
                {photoBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <Upload className="w-4 h-4 shrink-0" aria-hidden="true" />
                )}
                <span>{photoBusy ? t('missing.photo.compressing') : t('missing.photo.chooseButton')}</span>
                <input
                  type="file"
                  accept="image/*"
                  disabled={photoBusy}
                  onChange={(e) => void handlePhotoChange(e)}
                  className="sr-only"
                />
              </label>

              {photoDataUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setPhotoDataUrl(null);
                    setPhotoSizeBytes(null);
                    setPhotoErrorKey(null);
                    setPhotoConsent(false);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('missing.photo.remove')}</span>
                </button>
              )}
            </div>

            {photoErrorKey && (
              <p role="alert" className="text-xs font-medium text-red-700">
                {t(photoErrorKey)}
              </p>
            )}

            {photoDataUrl && (
              <div className="flex items-center gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                <img
                  src={photoDataUrl}
                  alt={t('missing.photo.label')}
                  className="w-16 h-16 rounded-lg object-cover border border-slate-200 bg-white shrink-0"
                />
                <p className="text-xs text-emerald-800 font-medium tabular-nums">
                  {t('missing.photo.ready', {
                    kb: photoSizeBytes ? (photoSizeBytes / 1024).toFixed(1) : '—',
                  })}
                </p>
              </div>
            )}
          </div>

          {/* Consents */}
          <div className="space-y-2.5">
            <label className="flex items-start gap-2.5 p-3.5 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer text-sm text-slate-800">
              <input
                type="checkbox"
                checked={consentAccepted}
                onChange={(e) => setConsentAccepted(e.target.checked)}
                className="w-4 h-4 mt-0.5 rounded border-slate-300 text-navy-900 focus:ring-navy-800 shrink-0"
              />
              <span>{t('missing.consentLabel')}</span>
            </label>

            {(() => {
              const parsedAge = ageStr.trim() === '' ? Number.NaN : Number(ageStr);
              const isMinorEntry =
                Number.isInteger(parsedAge) && parsedAge >= 0 && parsedAge < 18;
              const disabled = isMinorEntry || !photoDataUrl;
              return (
                <label
                  className={`flex items-start gap-2.5 p-3.5 rounded-lg border text-sm ${
                    disabled
                      ? 'bg-slate-50/70 border-slate-200 text-slate-400 cursor-not-allowed'
                      : 'bg-blue-50/50 border-blue-200 text-slate-800 cursor-pointer'
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={!disabled && photoConsent}
                    onChange={(e) => setPhotoConsent(e.target.checked)}
                    className="w-4 h-4 mt-0.5 rounded border-slate-300 text-navy-900 focus:ring-navy-800 shrink-0 disabled:opacity-50"
                  />
                  <span className="space-y-0.5">
                    <span className="block">{t('missing.photoConsentLabel')}</span>
                    <span className="block text-xs text-slate-500">
                      {isMinorEntry
                        ? t('missing.photoConsentMinorNote')
                        : t('missing.photoConsentHint')}
                    </span>
                  </span>
                </label>
              );
            })()}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting || photoBusy}
              className="inline-flex items-center gap-2 min-h-[44px] px-6 py-2.5 text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-xl transition-colors"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              <span>{submitting ? t('requestForm.submitting') : t('missing.submitButton')}</span>
            </button>
          </div>
        </form>
      )}

      {/* Tab 3: My reports + timeline */}
      {activeTab === 'mine' && (
        <div className="space-y-6">
          {mineError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-0.5">
                <p>{t(mineError.key)}</p>
                {mineError.code && (
                  <p className="text-xs font-mono text-red-700">
                    {t('analysis.errorCodeLabel', { code: mineError.code })}
                  </p>
                )}
              </div>
            </div>
          )}

          {mineSuccessKey && (
            <div
              role="status"
              className="flex items-center justify-between gap-2 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900"
            >
              <span>{t(mineSuccessKey)}</span>
              <button
                type="button"
                onClick={() => setMineSuccessKey(null)}
                aria-label={t('nav.close')}
                className="text-emerald-700 hover:text-emerald-900"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}

          <section className="space-y-3">
            <h2 className="text-base font-semibold text-slate-900">{t('missing.tabs.mine')}</h2>
            {myCasesLoading ? (
              <div className="bg-white border border-slate-200 rounded-xl p-10 flex flex-col items-center justify-center gap-3 text-slate-600">
                <Loader2 className="w-6 h-6 animate-spin text-navy-800" aria-hidden="true" />
                <p className="text-sm">{t('missing.loading')}</p>
              </div>
            ) : myCases.length === 0 ? (
              <EmptyState
                icon={Users}
                title={t('missing.emptyMineTitle')}
                body={t('missing.emptyMineBody')}
              />
            ) : (
              <div className="space-y-4">
                {myCases.map((record) => {
                  const isTerminal = record.status === 'reunited' || record.status === 'closed';
                  const isBusy = closingId === record.id;
                  const isWithdrawing = withdrawingId === record.id;

                  return (
                    <article
                      key={record.id}
                      className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          {record.photo && (
                            <img
                              src={record.photo}
                              alt={record.name}
                              className="w-16 h-16 rounded-lg object-cover border border-slate-200 bg-slate-100 shrink-0"
                            />
                          )}
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-base font-bold text-slate-900">{record.name}</h3>
                              <span className="text-xs text-slate-600 tabular-nums">
                                {t('missing.ageYears', { age: record.age })}
                              </span>
                              <MissingStatusBadge status={record.status} />
                            </div>
                            <p className="text-xs text-slate-600">
                              {formatMissingLocation(record)} ·{' '}
                              {formatRequestTimestamp(record.lastSeenAt)}
                            </p>
                            {!isTerminal && record.photoConsent === true && record.age >= 18 && (
                              <p className="text-xs font-medium text-blue-800">
                                {t('missing.photoConsentActiveBadge')}
                              </p>
                            )}
                          </div>
                        </div>

                        {!isTerminal && (
                          <div className="flex flex-wrap items-center gap-2">
                            {record.photoConsent === true &&
                              record.age >= 18 &&
                              (confirmWithdrawId === record.id ? (
                                <div className="flex flex-wrap items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 text-xs text-amber-900">
                                  <span>{t('missing.withdrawConfirmText')}</span>
                                  <button
                                    type="button"
                                    disabled={isWithdrawing}
                                    onClick={() => void handleWithdrawConsent(record)}
                                    className="inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 font-semibold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-60 rounded-md"
                                  >
                                    {isWithdrawing && (
                                      <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                                    )}
                                    <span>{t('missing.confirmWithdraw')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmWithdrawId(null)}
                                    className="min-h-[30px] px-2 py-1 font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                                  >
                                    {t('common.cancel')}
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmCloseId(null);
                                    setConfirmWithdrawId(record.id);
                                  }}
                                  className="min-h-[34px] px-3 py-1 text-xs font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg"
                                >
                                  {t('missing.withdrawConsent')}
                                </button>
                              ))}

                            {confirmCloseId === record.id ? (
                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleCloseOwnCase(record)}
                                  className="inline-flex items-center gap-1 min-h-[34px] px-3 py-1 text-xs font-semibold text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-lg"
                                >
                                  {isBusy && (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                  )}
                                  <span>{t('missing.confirmCloseCase')}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmCloseId(null)}
                                  className="min-h-[34px] px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
                                >
                                  {t('common.cancel')}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmWithdrawId(null);
                                  setConfirmCloseId(record.id);
                                }}
                                className="min-h-[34px] px-3 py-1 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg"
                              >
                                {t('missing.closeCase')}
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      <p className="text-sm text-slate-700 whitespace-pre-wrap">{record.description}</p>

                      <div className="pt-2 border-t border-slate-100 space-y-1.5">
                        <p className="text-xs font-semibold text-slate-700">
                          {t('requests.timelineTitle')}
                        </p>
                        <ol className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                          {(record.statusHistory ?? []).map((entry, idx) => (
                            <li key={`${entry.status}-${idx}`} className="inline-flex items-center gap-1.5">
                              {idx > 0 && <span aria-hidden="true">→</span>}
                              <span className="font-semibold text-slate-800">
                                {t(`missing.status.${entry.status}`)}
                              </span>
                              <span className="tabular-nums text-slate-500">
                                ({formatRequestTimestamp(entry.at)})
                              </span>
                            </li>
                          ))}
                        </ol>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {mySightings.length > 0 && (
            <section className="space-y-3">
              <h2 className="text-base font-semibold text-slate-900">
                {t('missing.sightings.mySightingsTitle')}
              </h2>
              <div className="space-y-2.5">
                {mySightings.map((s) => (
                  <article
                    key={s.id}
                    className="bg-white border border-slate-200 rounded-xl p-4 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900 text-sm">{s.place}</span>
                      <span className="text-slate-500 tabular-nums">
                        {formatRequestTimestamp(s.seenAt)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      {s.city}, {s.stateName}
                    </p>
                    <p className="text-sm text-slate-700">{s.note}</p>
                  </article>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Sighting modal ("I have information") */}
      {sightingOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t('missing.sightings.modalTitle')}
        >
          <div
            className="absolute inset-0 bg-slate-900/50 backdrop-blur-[2px]"
            onClick={() => setSightingOpen(false)}
          />
          <form
            onSubmit={handleSubmitSighting}
            className="relative bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto"
          >
            <div className="sticky top-0 bg-white border-b border-slate-200 px-5 py-4 flex items-center justify-between gap-3 z-10">
              <h2 className="text-lg font-bold text-navy-900">
                {t('missing.sightings.modalTitle')}
              </h2>
              <button
                type="button"
                onClick={() => setSightingOpen(false)}
                aria-label={t('nav.close')}
                className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {sightingTarget && (
                <p className="text-xs sm:text-sm font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
                  {t('missing.sightings.regardingCase', {
                    name: sightingTarget.name,
                    city: sightingTarget.city,
                  })}
                </p>
              )}

              {sightingError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-xs sm:text-sm text-red-800"
                >
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-0.5">
                    <p>{t(sightingError.key)}</p>
                    {sightingError.code && (
                      <p className="font-mono text-xs text-red-700">
                        {t('analysis.errorCodeLabel', { code: sightingError.code })}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {!sightingTarget && (
                <IndiaLocationSelector value={sightingLocation} onChange={setSightingLocation} />
              )}

              <label className="block space-y-1.5 text-sm">
                <span className="font-medium text-slate-800">{t('missing.sightings.placeLabel')}</span>
                <input
                  type="text"
                  maxLength={200}
                  value={sightingPlace}
                  onChange={(e) => setSightingPlace(e.target.value)}
                  placeholder={t('missing.sightings.placePlaceholder')}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                />
              </label>

              <label className="block space-y-1.5 text-sm">
                <span className="font-medium text-slate-800">{t('missing.sightings.timeLabel')}</span>
                <input
                  type="datetime-local"
                  value={sightingTime}
                  onChange={(e) => setSightingTime(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                />
              </label>

              <label className="block space-y-1.5 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800">{t('missing.sightings.noteLabel')}</span>
                  <span className="text-xs text-slate-500 tabular-nums">{sightingNote.length}/1000</span>
                </div>
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={sightingNote}
                  onChange={(e) => setSightingNote(e.target.value)}
                  placeholder={t('missing.sightings.notePlaceholder')}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                />
              </label>

              <label className="block space-y-1.5 text-sm">
                <span className="font-medium text-slate-800">{t('requestForm.phoneLabel')}</span>
                <input
                  type="tel"
                  value={sightingPhone}
                  onChange={(e) => setSightingPhone(e.target.value)}
                  placeholder={t('requestForm.phonePlaceholder')}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                />
              </label>
            </div>

            <div className="sticky bottom-0 bg-slate-50 border-t border-slate-200 px-5 py-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSightingOpen(false)}
                className="min-h-[40px] px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={sightingSaving}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-5 py-2 text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-lg"
              >
                {sightingSaving && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                <span>
                  {sightingSaving ? t('requestForm.submitting') : t('missing.sightings.submitButton')}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}
      {enlargedPhoto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/75"
          role="dialog"
          aria-modal="true"
          aria-label={enlargedPhoto.name}
          onClick={() => setEnlargedPhoto(null)}
        >
          <div
            className="relative max-w-md w-full bg-white rounded-2xl p-4 shadow-2xl space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-bold text-slate-900 truncate">{enlargedPhoto.name}</p>
              <button
                type="button"
                onClick={() => setEnlargedPhoto(null)}
                aria-label={t('nav.close')}
                className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <img
              src={enlargedPhoto.url}
              alt={enlargedPhoto.name}
              className="w-full max-h-[70vh] object-contain rounded-xl bg-slate-100"
            />
          </div>
        </div>
      )}
    </div>
  );
}
