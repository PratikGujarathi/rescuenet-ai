import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  HeartHandshake,
  Link2,
  Loader2,
  MapPin,
  PhoneCall,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { EmptyState } from '../EmptyState';
import { MissingStatusBadge } from '../MissingStatusBadge';
import { extractFirestoreErrorCode } from '../../lib/firebase';
import { createThumbnailUnder40KB } from '../../lib/imageCompress';
import { normalizeIndianMobile } from '../../lib/validation';
import { formatRequestTimestamp } from '../../lib/requestService';
import {
  formatMissingLocation,
  linkSightingToCase,
  MISSING_STATUSES,
  updateMissingPersonStatus,
  type MissingPersonCase,
  type MissingPersonStatus,
  type SightingReport,
} from '../../lib/missingPersonsService';

interface MissingPersonsTabProps {
  userId: string;
  cases: MissingPersonCase[];
  sightings: SightingReport[];
  loading: boolean;
  sightingsLoading: boolean;
}

type InnerView = 'cases' | 'sightings';

export function MissingPersonsTab({
  userId,
  cases,
  sightings,
  loading,
  sightingsLoading,
}: MissingPersonsTabProps) {
  const { t } = useTranslation();

  const [innerView, setInnerView] = useState<InnerView>('cases');
  const [statusFilter, setStatusFilter] = useState<'all' | MissingPersonStatus>('all');
  const [busyCaseId, setBusyCaseId] = useState<string | null>(null);
  const [confirmTerminal, setConfirmTerminal] = useState<{
    caseId: string;
    status: 'reunited' | 'closed';
  } | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [verifyModal, setVerifyModal] = useState<{
    record: MissingPersonCase;
    targetStatus: 'verified' | 'information_received';
  } | null>(null);
  const [coordPhone, setCoordPhone] = useState('');
  const [coordPhoneAgreed, setCoordPhoneAgreed] = useState(false);
  const [verifyErrorKey, setVerifyErrorKey] = useState<string | null>(null);

  const [linkDraftBySighting, setLinkDraftBySighting] = useState<Record<string, string>>({});
  const [busySightingId, setBusySightingId] = useState<string | null>(null);

  const [errorBanner, setErrorBanner] = useState<{ key: string; code?: string } | null>(null);
  const [successMsgKey, setSuccessMsgKey] = useState<string | null>(null);

  const caseMap = useMemo(() => {
    const map = new Map<string, MissingPersonCase>();
    for (const c of cases) {
      map.set(c.id, c);
    }
    return map;
  }, [cases]);

  const sightingsByCase = useMemo(() => {
    const map = new Map<string, SightingReport[]>();
    for (const s of sightings) {
      if (!s.caseId) {
        continue;
      }
      const list = map.get(s.caseId) ?? [];
      list.push(s);
      map.set(s.caseId, list);
    }
    return map;
  }, [sightings]);

  const filteredCases = useMemo(
    () => cases.filter((c) => statusFilter === 'all' || c.status === statusFilter),
    [cases, statusFilter]
  );

  const openVerifyModal = (
    record: MissingPersonCase,
    targetStatus: 'verified' | 'information_received'
  ) => {
    setVerifyErrorKey(null);
    setCoordPhoneAgreed(false);
    setVerifyModal({ record, targetStatus });
  };

  const handleConfirmVerify = async () => {
    if (!verifyModal) {
      return;
    }
    const { record, targetStatus } = verifyModal;
    const isAdult = record.age >= 18;

    let normalizedPhone: string | undefined;
    if (isAdult) {
      const parsed = normalizeIndianMobile(coordPhone);
      if (!parsed) {
        setVerifyErrorKey('missing.coord.phoneInvalid');
        return;
      }
      if (!coordPhoneAgreed) {
        setVerifyErrorKey('missing.coord.phoneConsentRequired');
        return;
      }
      normalizedPhone = parsed;
    }

    setBusyCaseId(record.id);
    setVerifyErrorKey(null);
    setErrorBanner(null);
    setSuccessMsgKey(null);
    try {
      let thumbnailDataUrl: string | null = null;
      if (isAdult && record.photoConsent === true && record.photo) {
        try {
          const thumb = await createThumbnailUnder40KB(record.photo);
          thumbnailDataUrl = thumb.dataUrl;
        } catch {
          setVerifyErrorKey('missing.coord.thumbnailError');
          setBusyCaseId(null);
          return;
        }
      }

      await updateMissingPersonStatus(record, targetStatus, userId, {
        coordinatorPhone: normalizedPhone,
        thumbnailDataUrl,
      });

      setVerifyModal(null);
      if (isAdult) {
        setSuccessMsgKey(
          thumbnailDataUrl
            ? 'missing.coord.verifiedAdultWithPhotoSuccess'
            : 'missing.coord.verifiedAdultSuccess'
        );
      } else {
        setSuccessMsgKey('missing.coord.verifiedMinorSuccess');
      }
    } catch (error) {
      setErrorBanner({
        key: 'missing.errors.updateFailed',
        code: extractFirestoreErrorCode(error),
      });
    } finally {
      setBusyCaseId(null);
    }
  };

  const handleStatusUpdate = async (record: MissingPersonCase, nextStatus: MissingPersonStatus) => {
    setBusyCaseId(record.id);
    setErrorBanner(null);
    setSuccessMsgKey(null);
    try {
      await updateMissingPersonStatus(record, nextStatus, userId);
      setConfirmTerminal(null);
      if (nextStatus === 'verified') {
        setSuccessMsgKey(
          record.age >= 18
            ? 'missing.coord.verifiedAdultSuccess'
            : 'missing.coord.verifiedMinorSuccess'
        );
      } else if (nextStatus === 'reunited' || nextStatus === 'closed') {
        setSuccessMsgKey('missing.coord.closedSuccess');
      } else {
        setSuccessMsgKey('missing.coord.statusUpdated');
      }
    } catch (error) {
      setErrorBanner({
        key: 'missing.errors.updateFailed',
        code: extractFirestoreErrorCode(error),
      });
    } finally {
      setBusyCaseId(null);
    }
  };

  const handleLinkSighting = async (sighting: SightingReport) => {
    const selectedCaseId =
      linkDraftBySighting[sighting.id] !== undefined
        ? linkDraftBySighting[sighting.id]
        : sighting.caseId ?? '';

    setBusySightingId(sighting.id);
    setErrorBanner(null);
    setSuccessMsgKey(null);
    try {
      await linkSightingToCase(sighting.id, selectedCaseId || null);
      setSuccessMsgKey('missing.sightings.linkedSuccess');
    } catch (error) {
      setErrorBanner({
        key: 'missing.sightings.errors.linkFailed',
        code: extractFirestoreErrorCode(error),
      });
    } finally {
      setBusySightingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setInnerView('cases')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors whitespace-nowrap ${
              innerView === 'cases'
                ? 'bg-white text-navy-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t('missing.coord.casesTab')}</span>
            <span className="text-xs font-medium text-slate-500 tabular-nums">({cases.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setInnerView('sightings')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors whitespace-nowrap ${
              innerView === 'sightings'
                ? 'bg-white text-navy-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Eye className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{t('missing.coord.sightingsTab')}</span>
            <span className="text-xs font-medium text-slate-500 tabular-nums">
              ({sightings.length})
            </span>
          </button>
        </div>

        {innerView === 'cases' && (
          <label className="inline-flex items-center gap-2 text-xs sm:text-sm text-slate-600">
            <span className="font-medium">{t('liveMap.statusFilter')}</span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | MissingPersonStatus)}
              className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-navy-800/30"
            >
              <option value="all">{t('admin.filterAll')}</option>
              {MISSING_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {t(`missing.status.${st}`)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {errorBanner && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
        >
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <p>{t(errorBanner.key)}</p>
            {errorBanner.code && (
              <p className="text-xs font-mono text-red-700/90 tabular-nums">
                {t('analysis.errorCodeLabel', { code: errorBanner.code })}
              </p>
            )}
          </div>
        </div>
      )}

      {successMsgKey && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900"
        >
          <span>{t(successMsgKey)}</span>
          <button
            type="button"
            onClick={() => setSuccessMsgKey(null)}
            aria-label={t('nav.close')}
            className="text-emerald-700 hover:text-emerald-900"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {innerView === 'cases' ? (
        loading ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 flex flex-col items-center justify-center gap-3 text-slate-600">
            <Loader2 className="w-6 h-6 animate-spin text-navy-800" aria-hidden="true" />
            <p className="text-sm">{t('missing.loading')}</p>
          </div>
        ) : filteredCases.length === 0 ? (
          <EmptyState
            icon={Users}
            title={t('missing.coord.emptyCasesTitle')}
            body={t('missing.coord.emptyCasesBody')}
          />
        ) : (
          <div className="space-y-4">
            {filteredCases.map((record) => {
              const isBusy = busyCaseId === record.id;
              const isMinor = record.age < 18;
              const linked = sightingsByCase.get(record.id) ?? [];
              const isConfirming = confirmTerminal?.caseId === record.id;

              return (
                <article
                  key={record.id}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="flex items-start gap-4 min-w-0">
                      {record.photo ? (
                        <button
                          type="button"
                          onClick={() => setPhotoPreviewUrl(record.photo ?? null)}
                          className="w-20 h-20 rounded-xl overflow-hidden border border-slate-200 shrink-0 bg-slate-100 hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-navy-800"
                          aria-label={t('missing.coord.viewPhoto')}
                        >
                          <img
                            src={record.photo}
                            alt={record.name}
                            className="w-full h-full object-cover"
                          />
                        </button>
                      ) : (
                        <div className="w-20 h-20 rounded-xl border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center shrink-0 text-slate-400">
                          <Users className="w-6 h-6" aria-hidden="true" />
                        </div>
                      )}

                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-bold text-slate-900">{record.name}</h3>
                          <span className="text-xs font-medium text-slate-600 tabular-nums">
                            {t('missing.ageYears', { age: record.age })}
                          </span>
                          <span className="text-xs text-slate-500">
                            {t(`missing.gender.${record.gender}`)}
                          </span>
                          <MissingStatusBadge status={record.status} />
                        </div>

                        {isMinor ? (
                          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-800 bg-red-50 border border-red-200 rounded px-2 py-0.5">
                            <ShieldAlert className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{t('missing.minorPrivateBadge')}</span>
                          </p>
                        ) : record.photo ? (
                          <p
                            className={`inline-flex items-center gap-1.5 text-xs font-medium rounded px-2 py-0.5 border ${
                              record.photoConsent === true
                                ? 'text-blue-900 bg-blue-50 border-blue-200'
                                : 'text-slate-600 bg-slate-50 border-slate-200'
                            }`}
                          >
                            <span>
                              {record.photoConsent === true
                                ? t('missing.coord.photoConsentYes')
                                : t('missing.coord.photoConsentNo')}
                            </span>
                          </p>
                        ) : null}

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                            <span>{formatMissingLocation(record)}</span>
                          </span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                            <span>
                              {t('missing.lastSeenLabel')}: {formatRequestTimestamp(record.lastSeenAt)}
                            </span>
                          </span>
                        </div>
                      </div>
                    </div>

                    <a
                      href={`tel:${record.phone}`}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs sm:text-sm font-semibold text-navy-900 bg-slate-100 hover:bg-slate-200 rounded-lg tabular-nums shrink-0 self-start whitespace-nowrap"
                    >
                      <PhoneCall className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {t('missing.coord.callReporter')} ({record.relation})
                      </span>
                    </a>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm bg-slate-50 border border-slate-100 rounded-lg p-3.5">
                    <div>
                      <p className="text-xs font-semibold text-slate-500 mb-0.5">
                        {t('missing.fields.description')}
                      </p>
                      <p className="text-slate-800 whitespace-pre-wrap">{record.description}</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-500 mb-0.5">
                        {t('missing.fields.clothing')}
                      </p>
                      <p className="text-slate-800">{record.clothing || '—'}</p>
                    </div>
                  </div>

                  {/* Linked sightings */}
                  {linked.length > 0 && (
                    <div className="bg-purple-50/60 border border-purple-200 rounded-lg p-3.5 space-y-2">
                      <p className="text-xs font-bold text-purple-900">
                        {t('missing.coord.linkedSightingsTitle', { count: linked.length })}
                      </p>
                      <ul className="divide-y divide-purple-200/70">
                        {linked.map((s) => (
                          <li key={s.id} className="py-2 first:pt-0 last:pb-0 text-xs sm:text-sm space-y-0.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900">{s.place}</span>
                              <div className="flex items-center gap-2">
                                <span className="text-xs text-slate-500 tabular-nums">
                                  {formatRequestTimestamp(s.seenAt)}
                                </span>
                                <a
                                  href={`tel:${s.phone}`}
                                  className="inline-flex items-center gap-1 text-xs font-semibold text-navy-800 hover:underline tabular-nums"
                                >
                                  <PhoneCall className="w-3 h-3 shrink-0" aria-hidden="true" />
                                  <span>{s.phone}</span>
                                </a>
                              </div>
                            </div>
                            <p className="text-slate-700">{s.note}</p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Status timeline */}
                  {record.statusHistory?.length > 0 && (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                      <span className="font-semibold text-slate-700">
                        {t('requests.timelineTitle')}:
                      </span>
                      {record.statusHistory.map((h, idx) => (
                        <span key={`${h.status}-${idx}`} className="inline-flex items-center gap-1">
                          {idx > 0 && <span aria-hidden="true">→</span>}
                          <span className="font-medium text-slate-700">
                            {t(`missing.status.${h.status}`)}
                          </span>
                          <span className="tabular-nums">({formatRequestTimestamp(h.at)})</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Coordinator status actions */}
                  <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2">
                    {isConfirming && confirmTerminal ? (
                      <div className="flex flex-wrap items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-xs text-amber-900 w-full sm:w-auto justify-between">
                        <span>{t('missing.coord.terminalWarning')}</span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleStatusUpdate(record, confirmTerminal.status)}
                            className="inline-flex items-center gap-1 min-h-[32px] px-3 py-1 font-semibold text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-md"
                          >
                            {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                            <span>{t('missing.coord.confirmAction')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmTerminal(null)}
                            className="min-h-[32px] px-2.5 py-1 font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                          >
                            {t('common.cancel')}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {record.status === 'reported' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openVerifyModal(record, 'verified')}
                            className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg"
                          >
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{t('missing.coord.verifyButton')}</span>
                          </button>
                        )}
                        {(record.status === 'verified' || record.status === 'reported') && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              if (record.status === 'reported') {
                                openVerifyModal(record, 'information_received');
                              } else {
                                void handleStatusUpdate(record, 'information_received');
                              }
                            }}
                            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-purple-900 bg-purple-50 hover:bg-purple-100 border border-purple-200 disabled:opacity-60 rounded-lg"
                          >
                            <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{t('missing.coord.infoReceivedButton')}</span>
                          </button>
                        )}
                        {record.status !== 'reunited' && record.status !== 'closed' && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmTerminal({ caseId: record.id, status: 'reunited' })}
                              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 disabled:opacity-60 rounded-lg"
                            >
                              <HeartHandshake className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>{t('missing.coord.reunitedButton')}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmTerminal({ caseId: record.id, status: 'closed' })}
                              className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 disabled:opacity-60 rounded-lg"
                            >
                              <XCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>{t('missing.closeCase')}</span>
                            </button>
                          </>
                        )}
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : sightingsLoading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 flex flex-col items-center justify-center gap-3 text-slate-600">
          <Loader2 className="w-6 h-6 animate-spin text-navy-800" aria-hidden="true" />
          <p className="text-sm">{t('missing.loading')}</p>
        </div>
      ) : sightings.length === 0 ? (
        <EmptyState
          icon={Eye}
          title={t('missing.coord.emptySightingsTitle')}
          body={t('missing.coord.emptySightingsBody')}
        />
      ) : (
        <div className="space-y-3">
          {sightings.map((s) => {
            const currentCase = s.caseId ? caseMap.get(s.caseId) : undefined;
            const draftValue =
              linkDraftBySighting[s.id] !== undefined ? linkDraftBySighting[s.id] : s.caseId ?? '';
            const isBusy = busySightingId === s.id;

            return (
              <article
                key={s.id}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">{s.place}</h3>
                      <span className="text-xs text-slate-500">
                        {s.city}, {s.stateName}
                      </span>
                      <span className="text-xs text-slate-500 tabular-nums">
                        {formatRequestTimestamp(s.seenAt)}
                      </span>
                    </div>
                    <p className="text-sm text-slate-800 whitespace-pre-wrap">{s.note}</p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      {currentCase ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-purple-900 bg-purple-50 border border-purple-200 rounded px-2 py-0.5">
                          <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>
                            {t('missing.coord.linkedTo', { name: currentCase.name })}
                          </span>
                        </span>
                      ) : (
                        <span className="text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5 font-medium">
                          {t('missing.coord.unlinked')}
                        </span>
                      )}
                    </div>
                  </div>

                  <a
                    href={`tel:${s.phone}`}
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-navy-900 bg-slate-100 hover:bg-slate-200 rounded-lg tabular-nums shrink-0 whitespace-nowrap"
                  >
                    <PhoneCall className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{s.phone}</span>
                  </a>
                </div>

                <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center gap-2">
                  <select
                    value={draftValue}
                    onChange={(e) =>
                      setLinkDraftBySighting((prev) => ({
                        ...prev,
                        [s.id]: e.target.value,
                      }))
                    }
                    className="flex-1 min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                  >
                    <option value="">{t('missing.coord.selectCaseToLink')}</option>
                    {cases.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.age}) — {c.city} [{t(`missing.status.${c.status}`)}]
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleLinkSighting(s)}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-4 py-1.5 text-xs sm:text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-lg whitespace-nowrap shrink-0"
                  >
                    {isBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Link2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>{t('missing.coord.linkButton')}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {photoPreviewUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/75"
          role="dialog"
          aria-modal="true"
          onClick={() => setPhotoPreviewUrl(null)}
        >
          <div className="relative max-w-lg w-full bg-white rounded-2xl p-3 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setPhotoPreviewUrl(null)}
              aria-label={t('nav.close')}
              className="absolute top-3 right-3 w-9 h-9 inline-flex items-center justify-center rounded-full bg-white/90 text-slate-700 hover:bg-white shadow"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
            <img
              src={photoPreviewUrl}
              alt={t('missing.coord.viewPhoto')}
              className="w-full max-h-[75vh] object-contain rounded-xl bg-slate-100"
            />
          </div>
        </div>
      )}
      {verifyModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          onClick={() => setVerifyModal(null)}
        >
          <div
            className="relative w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-navy-900">
                {t('missing.coord.verifyModalTitle')}
              </h3>
              <button
                type="button"
                onClick={() => setVerifyModal(null)}
                aria-label={t('nav.close')}
                className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-sm">
              <p className="font-semibold text-slate-900">
                {verifyModal.record.name} ({t('missing.ageYears', { age: verifyModal.record.age })}) —{' '}
                {verifyModal.record.city}
              </p>

              {verifyModal.record.age < 18 ? (
                <p className="text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">
                  {t('missing.minorNoticeForm')}
                </p>
              ) : (
                <>
                  <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3">
                    {verifyModal.record.photoConsent === true && verifyModal.record.photo
                      ? t('missing.coord.verifyWillPublishPhoto')
                      : t('missing.coord.verifyNoPhotoPlaceholder')}
                  </p>

                  {verifyErrorKey && (
                    <p
                      role="alert"
                      className="text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg p-2.5"
                    >
                      {t(verifyErrorKey)}
                    </p>
                  )}

                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-800">
                      {t('missing.coord.coordPhoneLabel')}
                    </span>
                    <input
                      type="tel"
                      value={coordPhone}
                      onChange={(e) => setCoordPhone(e.target.value)}
                      placeholder={t('requestForm.phonePlaceholder')}
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                    />
                  </label>

                  <label className="flex items-start gap-2.5 p-3 rounded-lg bg-blue-50/60 border border-blue-200 cursor-pointer text-xs text-slate-800">
                    <input
                      type="checkbox"
                      checked={coordPhoneAgreed}
                      onChange={(e) => setCoordPhoneAgreed(e.target.checked)}
                      className="w-4 h-4 mt-0.5 rounded border-slate-300 text-navy-900 focus:ring-navy-800 shrink-0"
                    />
                    <span>{t('missing.coord.coordPhoneConsentLabel')}</span>
                  </label>
                </>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setVerifyModal(null)}
                className="min-h-[38px] px-4 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={busyCaseId === verifyModal.record.id}
                onClick={() => void handleConfirmVerify()}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg"
              >
                {busyCaseId === verifyModal.record.id && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                )}
                <span>{t('missing.coord.confirmVerifyButton')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
