import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Accessibility,
  AlertCircle,
  Building2,
  Droplets,
  Loader2,
  MapPin,
  Pencil,
  PhoneCall,
  Plus,
  Power,
  Stethoscope,
  X,
} from 'lucide-react';
import { EmptyState } from '../EmptyState';
import { LeafletPinMap } from '../map/LeafletPinMap';
import { IndiaLocationSelector } from '../location/IndiaLocationSelector';
import { SearchableSelect } from '../location/SearchableSelect';
import {
  EMPTY_INDIA_LOCATION,
  getCitiesByIndianState,
  getIndianStates,
  OTHER_CITY_VALUE,
  type IndiaLocationValue,
  type LocationOption,
} from '../../lib/indiaLocations';
import { extractFirestoreErrorCode } from '../../lib/firebase';
import type { UserProfile } from '../../lib/userService';
import {
  createShelter,
  formatShelterLocation,
  getAvailablePlaces,
  getShelterWaterStatus,
  isShelterFull,
  MAX_SHELTER_WATER_LITRES,
  setShelterActive,
  SHELTER_TYPES,
  updateShelter,
  validateShelterInput,
  type ReliefShelter,
  type ShelterAccessibility,
  type ShelterFormInput,
  type ShelterType,
} from '../../lib/shelterService';

interface SheltersTabProps {
  profile: UserProfile;
  userId: string;
  shelters: ReliefShelter[];
  loading: boolean;
}

const DEFAULT_ACCESSIBILITY: ShelterAccessibility = {
  wheelchair: false,
  medicalSupport: false,
  toilets: false,
  drinkingWater: false,
};

export function SheltersTab({ profile, userId, shelters, loading }: SheltersTabProps) {
  const { t } = useTranslation();

  const [typeFilter, setTypeFilter] = useState<'all' | ShelterType>('all');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ReliefShelter | null>(null);
  const [busyToggleId, setBusyToggleId] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<{ key: string; code?: string } | null>(null);

  // Form state
  const [name, setName] = useState('');
  const [type, setType] = useState<ShelterType>('relief_camp');
  const [capacityStr, setCapacityStr] = useState('50');
  const [occupiedStr, setOccupiedStr] = useState('0');
  const [waterAvailableStr, setWaterAvailableStr] = useState('');
  const [waterNeededStr, setWaterNeededStr] = useState('');
  const [phone, setPhone] = useState('');
  const [accessibility, setAccessibility] = useState<ShelterAccessibility>(DEFAULT_ACCESSIBILITY);
  const [location, setLocation] = useState<IndiaLocationValue>(EMPTY_INDIA_LOCATION);
  const [area, setArea] = useState('');
  const [areaLookingUp, setAreaLookingUp] = useState(false);
  const areaEditedManuallyRef = useRef(false);
  const [wholeStateCities, setWholeStateCities] = useState<LocationOption[]>([]);
  const [loadingCities, setLoadingCities] = useState(false);
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<{ key: string; code?: string } | null>(null);

  const isAdmin = profile.role === 'admin';
  const isWholeStateCoordinator =
    profile.role === 'coordinator' && Boolean(profile.scopeState) && !profile.scopeCity;
  const isCityCoordinator =
    profile.role === 'coordinator' && Boolean(profile.scopeState) && Boolean(profile.scopeCity);

  useEffect(() => {
    if (!formOpen || !isWholeStateCoordinator || !profile.scopeState) {
      return;
    }
    let cancelled = false;
    setLoadingCities(true);
    void getIndianStates()
      .then(async (states) => {
        const match = states.find((s) => s.label === profile.scopeState);
        if (!match || cancelled) {
          return;
        }
        setLocation((prev) => ({
          ...prev,
          stateCode: match.value,
          stateName: match.label,
        }));
        const cities = await getCitiesByIndianState(match.value);
        if (!cancelled) {
          setWholeStateCities(cities);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingCities(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [formOpen, isWholeStateCoordinator, profile.scopeState]);

  const openAddForm = () => {
    setEditing(null);
    setName('');
    setType('relief_camp');
    setCapacityStr('50');
    setOccupiedStr('0');
    setWaterAvailableStr('');
    setWaterNeededStr('');
    setPhone('');
    setAccessibility(DEFAULT_ACCESSIBILITY);
    setArea('');
    setAreaLookingUp(false);
    areaEditedManuallyRef.current = false;
    setPin(null);
    setFormError(null);
    if (isCityCoordinator && profile.scopeState && profile.scopeCity) {
      setLocation({
        stateCode: '',
        stateName: profile.scopeState,
        city: profile.scopeCity,
        isOtherCity: false,
        customCity: '',
      });
    } else if (isWholeStateCoordinator && profile.scopeState) {
      setLocation({
        stateCode: '',
        stateName: profile.scopeState,
        city: '',
        isOtherCity: false,
        customCity: '',
      });
    } else {
      setLocation(EMPTY_INDIA_LOCATION);
    }
    setFormOpen(true);
  };

  const openEditForm = (shelter: ReliefShelter) => {
    setEditing(shelter);
    setName(shelter.name);
    setType(shelter.type);
    setCapacityStr(String(shelter.capacity));
    setOccupiedStr(String(shelter.occupied));
    setWaterAvailableStr(
      typeof shelter.waterAvailable === 'number' && Number.isFinite(shelter.waterAvailable)
        ? String(shelter.waterAvailable)
        : ''
    );
    setWaterNeededStr(
      typeof shelter.waterNeededPerDay === 'number' && Number.isFinite(shelter.waterNeededPerDay)
        ? String(shelter.waterNeededPerDay)
        : ''
    );
    setPhone(shelter.phone);
    setAccessibility({
      wheelchair: Boolean(shelter.accessibility?.wheelchair),
      medicalSupport: Boolean(shelter.accessibility?.medicalSupport),
      toilets: Boolean(shelter.accessibility?.toilets),
      drinkingWater: Boolean(shelter.accessibility?.drinkingWater),
    });
    setArea(shelter.area ?? '');
    setAreaLookingUp(false);
    areaEditedManuallyRef.current = Boolean(shelter.area);
    setPin({ lat: shelter.lat, lng: shelter.lng });
    setFormError(null);
    setLocation({
      stateCode: shelter.stateCode ?? '',
      stateName: shelter.stateName,
      city: shelter.city,
      isOtherCity: false,
      customCity: '',
    });
    setFormOpen(true);
  };

  useEffect(() => {
    if (!formOpen) {
      return;
    }
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setFormOpen(false);
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [formOpen]);

  const handleCapacityChange = (val: string) => {
    setCapacityStr(val);
    const parsedCap = Number(val);
    const parsedOcc = Number(occupiedStr);
    if (Number.isInteger(parsedCap) && parsedCap >= 1 && Number.isFinite(parsedOcc) && parsedOcc > parsedCap) {
      setOccupiedStr(String(parsedCap));
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const resolvedStateName = isAdmin
      ? location.stateName.trim()
      : (profile.scopeState ?? '').trim();
    const resolvedCity = isCityCoordinator
      ? (profile.scopeCity ?? '').trim()
      : location.isOtherCity
        ? location.customCity.trim()
        : location.city.trim();

    const capacityNum = Number(capacityStr);
    const occupiedNum = Number(occupiedStr);
    const trimmedWaterAvail = waterAvailableStr.trim();
    const trimmedWaterNeed = waterNeededStr.trim();
    const waterAvailableNum = trimmedWaterAvail === '' ? null : Number(trimmedWaterAvail);
    const waterNeededNum = trimmedWaterNeed === '' ? null : Number(trimmedWaterNeed);

    const input: ShelterFormInput = {
      name,
      type,
      area,
      stateCode: location.stateCode || editing?.stateCode || '',
      stateName: resolvedStateName,
      city: resolvedCity,
      lat: pin?.lat ?? null,
      lng: pin?.lng ?? null,
      capacity: capacityNum,
      occupied: occupiedNum,
      waterAvailable: waterAvailableNum,
      waterNeededPerDay: waterNeededNum,
      accessibility,
      phone,
    };

    const validationError = validateShelterInput(input);
    if (validationError) {
      setFormError({ key: validationError });
      return;
    }

    setSaving(true);
    try {
      if (editing) {
        await updateShelter(editing, input);
      } else {
        await createShelter(userId, input);
      }
      setFormOpen(false);
    } catch (error) {
      setFormError({
        key: 'shelters.errors.saveFailed',
        code: extractFirestoreErrorCode(error),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (shelter: ReliefShelter) => {
    setBusyToggleId(shelter.id);
    setBannerError(null);
    try {
      await setShelterActive(shelter, !shelter.active);
    } catch (error) {
      setBannerError({
        key: 'shelters.errors.toggleFailed',
        code: extractFirestoreErrorCode(error),
      });
    } finally {
      setBusyToggleId(null);
    }
  };

  const filteredShelters = shelters.filter(
    (s) => typeFilter === 'all' || s.type === typeFilter
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <label className="inline-flex items-center gap-2 text-xs sm:text-sm text-slate-600">
          <span className="font-medium">{t('shelters.filterType')}</span>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | ShelterType)}
            className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-navy-800/30"
          >
            <option value="all">{t('shelters.allTypes')}</option>
            {SHELTER_TYPES.map((st) => (
              <option key={st} value={st}>
                {t(`shelters.types.${st}`)}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          onClick={openAddForm}
          className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 rounded-lg transition-colors self-start sm:self-auto whitespace-nowrap"
        >
          <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('shelters.addButton')}</span>
        </button>
      </div>

      {bannerError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
        >
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <p>{t(bannerError.key)}</p>
            {bannerError.code && (
              <p className="text-xs font-mono text-red-700/90 tabular-nums">
                {t('analysis.errorCodeLabel', { code: bannerError.code })}
              </p>
            )}
          </div>
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 flex flex-col items-center justify-center gap-3 text-slate-600">
          <Loader2 className="w-6 h-6 animate-spin text-navy-800" aria-hidden="true" />
          <p className="text-sm">{t('shelters.loading')}</p>
        </div>
      ) : filteredShelters.length === 0 ? (
        <EmptyState
          icon={Building2}
          title={t('shelters.coordEmptyTitle')}
          body={t('shelters.coordEmptyBody')}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredShelters.map((shelter) => {
            const available = getAvailablePlaces(shelter);
            const full = isShelterFull(shelter);
            const waterStatus = getShelterWaterStatus(shelter);
            const isToggling = busyToggleId === shelter.id;
            const pct = shelter.capacity > 0 ? Math.min(100, Math.round((shelter.occupied / shelter.capacity) * 100)) : 0;

            return (
              <article
                key={shelter.id}
                className={`bg-white border rounded-xl p-5 space-y-3 transition-colors ${
                  shelter.active ? 'border-slate-200' : 'border-slate-200 opacity-75 bg-slate-50/70'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <h3 className="text-base font-semibold text-slate-900 truncate">
                      {shelter.name}
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <span
                        className={`inline-flex items-center gap-1 font-medium rounded px-2 py-0.5 border whitespace-nowrap ${
                          shelter.type === 'medical_post'
                            ? 'bg-blue-50 text-blue-800 border-blue-200'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        }`}
                      >
                        {shelter.type === 'medical_post' ? (
                          <Stethoscope className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        ) : (
                          <Building2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        )}
                        <span>{t(`shelters.types.${shelter.type}`)}</span>
                      </span>
                      {full && (
                        <span className="px-2 py-0.5 rounded text-xs font-bold bg-red-50 text-red-700 border border-red-200">
                          {t('shelters.fullBadge')}
                        </span>
                      )}
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-md text-xs font-semibold border whitespace-nowrap ${
                      shelter.active
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-slate-100 text-slate-600 border-slate-300'
                    }`}
                  >
                    {shelter.active ? t('resources.active') : t('resources.inactive')}
                  </span>
                </div>

                <div className="bg-slate-50 border border-slate-100 rounded-lg p-3 space-y-2">
                  <div className="grid grid-cols-3 gap-2 text-sm">
                    <div>
                      <p className="text-xs text-slate-500">{t('shelters.availableLabel')}</p>
                      <p className={`text-lg font-bold tabular-nums ${full ? 'text-red-700' : 'text-emerald-700'}`}>
                        {available}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">{t('shelters.occupiedLabel')}</p>
                      <p className="text-lg font-bold text-slate-900 tabular-nums">{shelter.occupied}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-500">{t('shelters.capacityLabel')}</p>
                      <p className="text-lg font-bold text-slate-700 tabular-nums">{shelter.capacity}</p>
                    </div>
                  </div>
                  <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${full ? 'bg-red-600' : pct > 80 ? 'bg-amber-500' : 'bg-emerald-600'}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50/80 border border-slate-200/80 rounded-lg px-3 py-2">
                  <span className="inline-flex items-center gap-1.5 text-slate-700 font-medium">
                    <Droplets className="w-3.5 h-3.5 text-sky-600 shrink-0" aria-hidden="true" />
                    <span>{t('shelters.waterSupplyLabel')}</span>
                  </span>
                  <div className="flex flex-wrap items-center gap-2 tabular-nums">
                    {waterStatus === 'no_data' ? (
                      <span className="px-2 py-0.5 rounded text-xs font-medium bg-slate-100 text-slate-600 border border-slate-200">
                        {t('shelters.waterNoData')}
                      </span>
                    ) : (
                      <>
                        <span className="text-slate-700 font-medium">
                          {t('shelters.waterSummary', {
                            available: shelter.waterAvailable!.toLocaleString(),
                            needed: shelter.waterNeededPerDay!.toLocaleString(),
                          })}
                        </span>
                        {waterStatus === 'low' && (
                          <span className="px-2 py-0.5 rounded text-xs font-bold bg-amber-50 text-amber-800 border border-amber-300">
                            {t('shelters.lowWaterBadge')}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  {shelter.accessibility?.wheelchair && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 border border-slate-200">
                      <Accessibility className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>{t('shelters.accessibility.wheelchair')}</span>
                    </span>
                  )}
                  {shelter.accessibility?.medicalSupport && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 border border-slate-200">
                      <Stethoscope className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>{t('shelters.accessibility.medicalSupport')}</span>
                    </span>
                  )}
                  {shelter.accessibility?.toilets && (
                    <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200">
                      {t('shelters.accessibility.toilets')}
                    </span>
                  )}
                  {shelter.accessibility?.drinkingWater && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 border border-slate-200">
                      <Droplets className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>{t('shelters.accessibility.drinkingWater')}</span>
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                    <span>{formatShelterLocation(shelter)}</span>
                  </span>
                  <a
                    href={`tel:${shelter.phone}`}
                    className="inline-flex items-center gap-1 text-navy-800 hover:underline tabular-nums"
                  >
                    <PhoneCall className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{shelter.phone}</span>
                  </a>
                </div>

                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => openEditForm(shelter)}
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-navy-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{t('resources.edit')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isToggling}
                    onClick={() => void handleToggleActive(shelter)}
                    className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors disabled:opacity-60 whitespace-nowrap ${
                      shelter.active
                        ? 'text-amber-800 bg-amber-50 border-amber-200 hover:bg-amber-100'
                        : 'text-emerald-800 bg-emerald-50 border-emerald-200 hover:bg-emerald-100'
                    }`}
                  >
                    {isToggling ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                    ) : (
                      <Power className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>
                      {shelter.active ? t('resources.deactivate') : t('resources.reactivate')}
                    </span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {formOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={editing ? t('shelters.editTitle') : t('shelters.addTitle')}
        >
          <div
            className="absolute inset-0 bg-slate-900/50 backdrop-blur-[2px]"
            onClick={() => setFormOpen(false)}
          />
          <form
            onSubmit={handleSubmit}
            className="relative bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto"
          >
            <div className="sticky top-0 bg-white border-b border-slate-200 px-5 py-4 flex items-center justify-between gap-3 z-10">
              <h2 className="text-lg font-bold text-navy-900">
                {editing ? t('shelters.editTitle') : t('shelters.addTitle')}
              </h2>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                aria-label={t('nav.close')}
                className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {formError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-xs sm:text-sm text-red-800"
                >
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-0.5">
                    <p>{t(formError.key)}</p>
                    {formError.code && (
                      <p className="font-mono text-xs text-red-700">
                        {t('analysis.errorCodeLabel', { code: formError.code })}
                      </p>
                    )}
                  </div>
                </div>
              )}

              <label className="block space-y-1.5 text-sm">
                <span className="font-medium text-slate-800">{t('shelters.nameLabel')}</span>
                <input
                  type="text"
                  maxLength={120}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('shelters.namePlaceholder')}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="block space-y-1.5 text-sm">
                  <span className="font-medium text-slate-800">{t('shelters.typeLabel')}</span>
                  <select
                    value={type}
                    onChange={(e) => setType(e.target.value as ShelterType)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                  >
                    {SHELTER_TYPES.map((st) => (
                      <option key={st} value={st}>
                        {t(`shelters.types.${st}`)}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1.5 text-sm">
                  <span className="font-medium text-slate-800">{t('shelters.capacityLabel')}</span>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    step={1}
                    value={capacityStr}
                    onChange={(e) => handleCapacityChange(e.target.value)}
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                  />
                </label>

                <label className="block space-y-1.5 text-sm">
                  <span className="font-medium text-slate-800">{t('shelters.occupiedLabel')}</span>
                  <input
                    type="number"
                    min={0}
                    max={Math.max(0, Number(capacityStr) || 0)}
                    step={1}
                    value={occupiedStr}
                    onChange={(e) => setOccupiedStr(e.target.value)}
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5 text-sm">
                  <span className="font-medium text-slate-800">
                    {t('shelters.waterAvailableLabel')}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={MAX_SHELTER_WATER_LITRES}
                    step={1}
                    value={waterAvailableStr}
                    onChange={(e) => setWaterAvailableStr(e.target.value)}
                    placeholder={t('shelters.waterOptionalPlaceholder')}
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                  />
                </label>

                <label className="block space-y-1.5 text-sm">
                  <span className="font-medium text-slate-800">
                    {t('shelters.waterNeededPerDayLabel')}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={MAX_SHELTER_WATER_LITRES}
                    step={1}
                    value={waterNeededStr}
                    onChange={(e) => setWaterNeededStr(e.target.value)}
                    placeholder={t('shelters.waterOptionalPlaceholder')}
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                  />
                </label>
              </div>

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

              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-slate-800">
                  {t('shelters.accessibilityTitle')}
                </legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm text-slate-700">
                  {(
                    [
                      'wheelchair',
                      'medicalSupport',
                      'toilets',
                      'drinkingWater',
                    ] as Array<keyof ShelterAccessibility>
                  ).map((key) => (
                    <label
                      key={key}
                      className="inline-flex items-center gap-2.5 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50/70 cursor-pointer hover:bg-slate-100/70"
                    >
                      <input
                        type="checkbox"
                        checked={accessibility[key]}
                        onChange={(e) =>
                          setAccessibility((prev) => ({
                            ...prev,
                            [key]: e.target.checked,
                          }))
                        }
                        className="w-4 h-4 rounded border-slate-300 text-navy-900 focus:ring-navy-800"
                      />
                      <span>{t(`shelters.accessibility.${key}`)}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              {isAdmin ? (
                <IndiaLocationSelector value={location} onChange={setLocation} />
              ) : isWholeStateCoordinator ? (
                <div className="space-y-3">
                  <div className="text-sm bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 text-slate-700">
                    <span className="font-medium text-slate-900">{t('location.stateLabel')}:</span>{' '}
                    {profile.scopeState}
                  </div>
                  <SearchableSelect
                    label={t('location.cityLabel')}
                    placeholder={t('location.cityPlaceholder')}
                    searchPlaceholder={t('location.citySearchPlaceholder')}
                    noResultsText={t('location.noResults')}
                    clearAriaLabel={t('location.clear')}
                    options={wholeStateCities}
                    value={location.isOtherCity ? OTHER_CITY_VALUE : location.city}
                    onChange={(cityVal) => {
                      if (cityVal === OTHER_CITY_VALUE) {
                        setLocation((prev) => ({
                          ...prev,
                          city: OTHER_CITY_VALUE,
                          isOtherCity: true,
                        }));
                      } else {
                        setLocation((prev) => ({
                          ...prev,
                          city: cityVal,
                          isOtherCity: false,
                          customCity: '',
                        }));
                      }
                    }}
                    loading={loadingCities}
                    loadingText={t('location.loadingCities')}
                    pinnedLastOption={{
                      value: OTHER_CITY_VALUE,
                      label: t('location.otherOption'),
                    }}
                  />
                  {location.isOtherCity && (
                    <input
                      type="text"
                      value={location.customCity}
                      onChange={(e) =>
                        setLocation((prev) => ({ ...prev, customCity: e.target.value }))
                      }
                      placeholder={t('location.otherCityPlaceholder')}
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900"
                    />
                  )}
                </div>
              ) : (
                <div className="text-sm bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 text-slate-700">
                  <span className="font-medium text-slate-900">
                    {t('coordinatorApp.assignedScope')}:
                  </span>{' '}
                  {profile.scopeCity}, {profile.scopeState}
                </div>
              )}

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
                    areaEditedManuallyRef.current = true;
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
                <p className="text-sm font-medium text-slate-800">{t('shelters.mapPinLabel')}</p>
                <p className="text-xs text-slate-500">{t('shelters.mapPinHint')}</p>
                <LeafletPinMap
                  value={pin}
                  onChange={(coords) => {
                    areaEditedManuallyRef.current = false;
                    setPin(coords);
                  }}
                  onPlaceNameResolved={(resolvedArea, source) => {
                    if (source === 'search') {
                      areaEditedManuallyRef.current = false;
                      setArea(resolvedArea.slice(0, 150));
                    } else if (!areaEditedManuallyRef.current) {
                      setArea(resolvedArea.slice(0, 150));
                    }
                  }}
                  onReverseLookupStateChange={setAreaLookingUp}
                  interactive
                  heightClass="h-56"
                  ariaLabel={t('shelters.mapPinLabel')}
                  searchCity={
                    isCityCoordinator
                      ? (profile.scopeCity ?? '').trim()
                      : location.isOtherCity
                        ? location.customCity.trim()
                        : location.city.trim()
                  }
                  searchState={
                    isAdmin ? location.stateName.trim() : (profile.scopeState ?? '').trim()
                  }
                  searchStateCode={location.stateCode || editing?.stateCode || ''}
                />
                {pin && (
                  <p className="text-xs text-slate-500 tabular-nums">
                    {pin.lat.toFixed(5)}, {pin.lng.toFixed(5)}
                  </p>
                )}
              </div>
            </div>

            <div className="sticky bottom-0 bg-slate-50 border-t border-slate-200 px-5 py-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="min-h-[40px] px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-5 py-2 text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-lg"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                <span>{saving ? t('analysis.overrideSaving') : t('shelters.saveButton')}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
