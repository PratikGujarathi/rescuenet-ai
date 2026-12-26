import { useId, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  CheckCircle2,
  LocateFixed,
  Loader2,
  MapPin,
  PhoneCall,
  Siren,
} from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { IndiaLocationSelector } from '../components/location/IndiaLocationSelector';
import { LeafletPinMap } from '../components/map/LeafletPinMap';
import { useAuth } from '../contexts/AuthContext';
import { EMPTY_INDIA_LOCATION, type IndiaLocationValue } from '../lib/indiaLocations';
import { createEmergencyRequest } from '../lib/requestService';
import { FIELD_LIMITS, normalizeIndianMobile } from '../lib/validation';

export function RequestHelpPage() {
  const { t } = useTranslation();
  const { user } = useAuth();

  const descriptionId = useId();
  const peopleId = useId();
  const phoneId = useId();
  const landmarkId = useId();
  const lifeDangerId = useId();
  const medicalId = useId();
  const vulnerableId = useId();

  const submittingRef = useRef(false);

  const [description, setDescription] = useState('');
  const [peopleCount, setPeopleCount] = useState('1');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState<IndiaLocationValue>(EMPTY_INDIA_LOCATION);
  const [landmark, setLandmark] = useState('');
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [lifeInDanger, setLifeInDanger] = useState(false);
  const [medicalNeed, setMedicalNeed] = useState(false);
  const [vulnerableGroup, setVulnerableGroup] = useState(false);

  const [locating, setLocating] = useState(false);
  const [geoMessageKey, setGeoMessageKey] = useState<string | null>(null);
  const [formErrorKey, setFormErrorKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedShortId, setSubmittedShortId] = useState<string | null>(null);

  const handleUseMyLocation = () => {
    setGeoMessageKey(null);
    if (!navigator.geolocation) {
      setGeoMessageKey('requestForm.geoUnsupported');
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setPin({
          lat: Number(position.coords.latitude.toFixed(6)),
          lng: Number(position.coords.longitude.toFixed(6)),
        });
        setLocating(false);
        setGeoMessageKey('requestForm.geoSuccess');
      },
      (error) => {
        setLocating(false);
        if (error.code === error.PERMISSION_DENIED) {
          setGeoMessageKey('requestForm.geoDenied');
        } else {
          setGeoMessageKey('requestForm.geoUnavailable');
        }
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
    );
  };

  const resetForm = () => {
    setDescription('');
    setPeopleCount('1');
    setPhone('');
    setLocation(EMPTY_INDIA_LOCATION);
    setLandmark('');
    setPin(null);
    setLifeInDanger(false);
    setMedicalNeed(false);
    setVulnerableGroup(false);
    setGeoMessageKey(null);
    setFormErrorKey(null);
    setSubmittedShortId(null);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!user || submittingRef.current) {
      return;
    }

    setFormErrorKey(null);

    const trimmedDesc = description.trim();
    const parsedPeople = Number(peopleCount);
    const normalizedPhone = normalizeIndianMobile(phone);
    const resolvedCity = location.isOtherCity ? location.customCity.trim() : location.city.trim();

    if (trimmedDesc.length < FIELD_LIMITS.descriptionMin) {
      setFormErrorKey('requestForm.errors.description');
      return;
    }
    if (
      !Number.isInteger(parsedPeople) ||
      parsedPeople < FIELD_LIMITS.peopleMin ||
      parsedPeople > FIELD_LIMITS.peopleMax
    ) {
      setFormErrorKey('requestForm.errors.peopleCount');
      return;
    }
    if (!normalizedPhone) {
      setFormErrorKey('requestForm.errors.phone');
      return;
    }
    if (!location.stateCode || !location.stateName) {
      setFormErrorKey('requestForm.errors.state');
      return;
    }
    if (!resolvedCity) {
      setFormErrorKey('requestForm.errors.city');
      return;
    }
    if (!pin) {
      setFormErrorKey('requestForm.errors.pinRequired');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);

    try {
      const result = await createEmergencyRequest(user.uid, {
        description: trimmedDesc,
        peopleCount: parsedPeople,
        phone: normalizedPhone,
        stateCode: location.stateCode,
        stateName: location.stateName,
        city: resolvedCity,
        landmark: landmark.trim(),
        lat: pin.lat,
        lng: pin.lng,
        flags: {
          lifeInDanger,
          medicalNeed,
          vulnerableGroup,
        },
      });
      setSubmittedShortId(result.shortId);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      setFormErrorKey('requestForm.errors.submitFailed');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (submittedShortId) {
    return (
      <div className="max-w-xl mx-auto py-6 sm:py-10">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 text-center space-y-5 shadow-sm">
          <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-7 h-7" aria-hidden="true" />
          </div>

          <div className="space-y-2">
            <h1 className="text-2xl font-bold text-slate-900">{t('requestForm.successTitle')}</h1>
            <p className="text-sm text-slate-600 leading-relaxed">{t('requestForm.successBody')}</p>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
            <p className="text-xs font-medium text-slate-500">{t('requestForm.requestIdLabel')}</p>
            <p className="mt-1 text-2xl font-bold tracking-wider text-navy-900 tabular-nums">
              {submittedShortId}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
            <Link
              to="/my-requests"
              className="w-full sm:w-auto inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 rounded-lg transition-colors whitespace-nowrap"
            >
              {t('requestForm.viewMyRequests')}
            </Link>
            <button
              type="button"
              onClick={resetForm}
              className="w-full sm:w-auto inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
            >
              {t('requestForm.submitAnother')}
            </button>
          </div>

          <div className="pt-4 border-t border-slate-100">
            <a
              href="tel:112"
              className="inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-red-700 hover:text-red-800"
            >
              <PhoneCall className="w-4 h-4" aria-hidden="true" />
              <span>{t('banner.emergency')}</span>
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader
        title={t('pages.requestHelp.title')}
        subtitle={t('requestForm.subtitle')}
      />

      <form onSubmit={handleSubmit} className="space-y-6" noValidate>
        {formErrorKey && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
          >
            <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{t(formErrorKey)}</span>
          </div>
        )}

        <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
          <h2 className="text-lg font-semibold text-slate-900">
            {t('requestForm.sectionDetails')}
          </h2>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label htmlFor={descriptionId} className="block text-sm font-medium text-slate-800">
                {t('requestForm.descriptionLabel')}
              </label>
              <span className="text-xs text-slate-500 tabular-nums">
                {description.length}/{FIELD_LIMITS.descriptionMax}
              </span>
            </div>
            <textarea
              id={descriptionId}
              rows={4}
              maxLength={FIELD_LIMITS.descriptionMax}
              required
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t('requestForm.descriptionPlaceholder')}
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 hover:border-slate-400 focus:outline-none focus:border-navy-700 focus:ring-2 focus:ring-blue-100 resize-y"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor={peopleId} className="block text-sm font-medium text-slate-800 mb-1.5">
                {t('requestForm.peopleLabel')}
              </label>
              <input
                id={peopleId}
                type="number"
                inputMode="numeric"
                min={FIELD_LIMITS.peopleMin}
                max={FIELD_LIMITS.peopleMax}
                required
                value={peopleCount}
                onChange={(event) => setPeopleCount(event.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 tabular-nums hover:border-slate-400 focus:outline-none focus:border-navy-700 focus:ring-2 focus:ring-blue-100"
              />
            </div>

            <div>
              <label htmlFor={phoneId} className="block text-sm font-medium text-slate-800 mb-1.5">
                {t('requestForm.phoneLabel')}
              </label>
              <input
                id={phoneId}
                type="tel"
                inputMode="tel"
                required
                maxLength={FIELD_LIMITS.phoneMax}
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                placeholder={t('requestForm.phonePlaceholder')}
                className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 tabular-nums hover:border-slate-400 focus:outline-none focus:border-navy-700 focus:ring-2 focus:ring-blue-100"
              />
              <p className="mt-1 text-xs text-slate-500">{t('requestForm.phoneHint')}</p>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 space-y-2.5">
            <p className="text-sm font-medium text-slate-800">{t('requestForm.flagsTitle')}</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <label
                htmlFor={lifeDangerId}
                className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer text-sm text-slate-800 min-h-[44px]"
              >
                <input
                  id={lifeDangerId}
                  type="checkbox"
                  checked={lifeInDanger}
                  onChange={(event) => setLifeInDanger(event.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-red-600 focus:ring-red-500"
                />
                <span>{t('requestForm.flags.lifeInDanger')}</span>
              </label>

              <label
                htmlFor={medicalId}
                className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer text-sm text-slate-800 min-h-[44px]"
              >
                <input
                  id={medicalId}
                  type="checkbox"
                  checked={medicalNeed}
                  onChange={(event) => setMedicalNeed(event.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-orange-600 focus:ring-orange-500"
                />
                <span>{t('requestForm.flags.medicalNeed')}</span>
              </label>

              <label
                htmlFor={vulnerableId}
                className="flex items-center gap-2.5 p-3 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer text-sm text-slate-800 min-h-[44px]"
              >
                <input
                  id={vulnerableId}
                  type="checkbox"
                  checked={vulnerableGroup}
                  onChange={(event) => setVulnerableGroup(event.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>{t('requestForm.flags.vulnerableGroup')}</span>
              </label>
            </div>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
          <h2 className="text-lg font-semibold text-slate-900">
            {t('requestForm.sectionLocation')}
          </h2>

          <IndiaLocationSelector value={location} onChange={setLocation} />

          <div>
            <label htmlFor={landmarkId} className="block text-sm font-medium text-slate-800 mb-1.5">
              {t('requestForm.landmarkLabel')}
            </label>
            <input
              id={landmarkId}
              type="text"
              maxLength={FIELD_LIMITS.landmarkMax}
              value={landmark}
              onChange={(event) => setLandmark(event.target.value)}
              placeholder={t('requestForm.landmarkPlaceholder')}
              className="w-full min-h-[44px] px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 hover:border-slate-400 focus:outline-none focus:border-navy-700 focus:ring-2 focus:ring-blue-100"
            />
          </div>

          <div className="pt-2 border-t border-slate-100 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-slate-800">{t('requestForm.mapLabel')}</p>
                <p className="text-xs text-slate-500 mt-0.5">{t('requestForm.mapHint')}</p>
              </div>
              <button
                type="button"
                onClick={handleUseMyLocation}
                disabled={locating}
                className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 py-2 text-sm font-medium text-navy-900 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto disabled:opacity-60"
              >
                {locating ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <LocateFixed className="w-4 h-4 shrink-0" aria-hidden="true" />
                )}
                <span>{locating ? t('requestForm.locating') : t('requestForm.useMyLocation')}</span>
              </button>
            </div>

            {geoMessageKey && (
              <p
                className={`text-xs ${
                  geoMessageKey === 'requestForm.geoSuccess'
                    ? 'text-emerald-700'
                    : 'text-amber-800'
                }`}
              >
                {t(geoMessageKey)}
              </p>
            )}

            <LeafletPinMap
              value={pin}
              onChange={setPin}
              interactive
              heightClass="h-72 sm:h-80"
              ariaLabel={t('requestForm.mapLabel')}
              searchCity={location.isOtherCity ? location.customCity.trim() : location.city.trim()}
              searchState={location.stateName.trim()}
              searchStateCode={location.stateCode.trim()}
            />

            <div className="flex items-center gap-2 text-xs text-slate-600 tabular-nums">
              <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              {pin ? (
                <span>
                  {t('requestForm.pinSelected')}: {pin.lat.toFixed(5)}, {pin.lng.toFixed(5)}
                </span>
              ) : (
                <span className="text-amber-800 font-medium">{t('requestForm.pinRequiredHint')}</span>
              )}
            </div>
          </div>
        </section>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
          <p className="text-xs text-slate-500 max-w-md">{t('requestForm.submitDisclaimer')}</p>
          <button
            type="submit"
            disabled={submitting}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[50px] px-7 py-3 text-base font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 disabled:cursor-not-allowed rounded-xl transition-colors shadow-sm whitespace-nowrap shrink-0"
          >
            {submitting ? (
              <Loader2 className="w-5 h-5 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <Siren className="w-5 h-5 shrink-0" aria-hidden="true" />
            )}
            <span>{submitting ? t('requestForm.submitting') : t('requestForm.submitButton')}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
