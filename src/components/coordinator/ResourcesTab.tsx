import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  AlertTriangle,
  Loader2,
  MapPin,
  Package,
  Pencil,
  PhoneCall,
  Plus,
  Power,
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
import { normalizeIndianMobile } from '../../lib/validation';
import { extractFirestoreErrorCode } from '../../lib/firebase';
import { getResourceTypeIcon } from '../../lib/domainIcons';
import type { UserProfile } from '../../lib/userService';
import {
  createResource,
  formatResourceLocation,
  isReturnableResourceType,
  RESOURCE_TYPES,
  setResourceActive,
  updateResource,
  type ReliefResource,
  type ResourceType,
} from '../../lib/resourceService';

interface ResourcesTabProps {
  profile: UserProfile;
  userId: string;
  resources: ReliefResource[];
  loading: boolean;
}

export function ResourcesTab({ profile, userId, resources, loading }: ResourcesTabProps) {
  const { t } = useTranslation();

  const [typeFilter, setTypeFilter] = useState<'all' | ResourceType>('all');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ReliefResource | null>(null);
  const [busyToggleId, setBusyToggleId] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<{ key: string; code?: string } | null>(null);

  // Form state
  const [name, setName] = useState('');
  const [type, setType] = useState<ResourceType | ''>('');
  const [totalStr, setTotalStr] = useState('1');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState<IndiaLocationValue>(EMPTY_INDIA_LOCATION);
  const [area, setArea] = useState('');
  const [areaLookingUp, setAreaLookingUp] = useState(false);
  const areaEditedManuallyRef = useRef(false);
  const [wholeStateCities, setWholeStateCities] = useState<LocationOption[]>([]);
  const [loadingCities, setLoadingCities] = useState(false);
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<{ key: string; code?: string; minTotal?: number } | null>(null);

  const isAdmin = profile.role === 'admin';
  const isWholeStateCoordinator = profile.role === 'coordinator' && Boolean(profile.scopeState) && !profile.scopeCity;
  const isCityCoordinator = profile.role === 'coordinator' && Boolean(profile.scopeState) && Boolean(profile.scopeCity);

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
    setType('');
    setTotalStr('1');
    setPhone('');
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

  const openEditForm = (res: ReliefResource) => {
    setEditing(res);
    setName(res.name);
    setType(res.type);
    setTotalStr(String(res.total));
    setPhone(res.phone);
    setArea(res.area ?? '');
    setAreaLookingUp(false);
    areaEditedManuallyRef.current = Boolean(res.area);
    setPin({ lat: res.lat, lng: res.lng });
    setFormError(null);
    setLocation({
      stateCode: res.stateCode ?? '',
      stateName: res.stateName,
      city: res.city,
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

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const cleanName = name.trim();
    if (cleanName.length < 2 || cleanName.length > 120) {
      setFormError({ key: 'resources.errors.name' });
      return;
    }

    if (!type) {
      setFormError({ key: 'resources.errors.typeRequired' });
      return;
    }

    const totalNum = Number(totalStr);
    if (!Number.isInteger(totalNum) || totalNum < 0 || totalNum > 1000000) {
      setFormError({ key: 'resources.errors.total' });
      return;
    }

    if (editing) {
      const usedOrAssigned = Math.max(0, editing.total - editing.available);
      if (totalNum < usedOrAssigned) {
        setFormError({
          key: isReturnableResourceType(editing.type)
            ? 'resources.errors.totalBelowAssigned'
            : 'resources.errors.totalBelowUsed',
          minTotal: usedOrAssigned,
        });
        return;
      }
    }

    const normalizedPhone = normalizeIndianMobile(phone);
    if (!normalizedPhone) {
      setFormError({ key: 'resources.errors.phone' });
      return;
    }

    const resolvedStateName = isAdmin
      ? location.stateName.trim()
      : (profile.scopeState ?? '').trim();
    const resolvedCity = isCityCoordinator
      ? (profile.scopeCity ?? '').trim()
      : location.isOtherCity
        ? location.customCity.trim()
        : location.city.trim();

    if (!resolvedStateName) {
      setFormError({ key: 'resources.errors.state' });
      return;
    }
    if (!resolvedCity) {
      setFormError({ key: 'resources.errors.city' });
      return;
    }
    if (!pin) {
      setFormError({ key: 'resources.errors.pinRequired' });
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: cleanName,
        type,
        total: totalNum,
        stateCode: location.stateCode || editing?.stateCode || undefined,
        stateName: resolvedStateName,
        city: resolvedCity,
        area: area.trim().slice(0, 150),
        lat: pin.lat,
        lng: pin.lng,
        phone: normalizedPhone,
        active: editing ? editing.active : true,
      };
      if (editing) {
        await updateResource(editing.id, payload);
      } else {
        await createResource(userId, payload);
      }
      setFormOpen(false);
    } catch (error) {
      if (error instanceof Error && error.message === 'TOTAL_BELOW_ASSIGNED') {
        const usedOrAssigned = editing ? Math.max(0, editing.total - editing.available) : 0;
        const isConsumableEdit = editing ? !isReturnableResourceType(editing.type) : false;
        setFormError({
          key: isConsumableEdit
            ? 'resources.errors.totalBelowUsed'
            : 'resources.errors.totalBelowAssigned',
          minTotal: usedOrAssigned,
        });
      } else {
        setFormError({
          key: 'resources.errors.saveFailed',
          code: extractFirestoreErrorCode(error),
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (res: ReliefResource) => {
    setBusyToggleId(res.id);
    setBannerError(null);
    try {
      await setResourceActive(res.id, !res.active);
    } catch (error) {
      setBannerError({
        key: 'resources.errors.toggleFailed',
        code: extractFirestoreErrorCode(error),
      });
    } finally {
      setBusyToggleId(null);
    }
  };

  const resolvedStateForCheck = isAdmin
    ? location.stateName.trim()
    : (profile.scopeState ?? '').trim();
  const resolvedCityForCheck = isCityCoordinator
    ? (profile.scopeCity ?? '').trim()
    : location.isOtherCity
      ? location.customCity.trim()
      : location.city.trim();

  const duplicateResourceInCity = useMemo(() => {
    const normalizedName = name.trim().toLowerCase();
    const normalizedCity = resolvedCityForCheck.toLowerCase();
    const normalizedState = resolvedStateForCheck.toLowerCase();
    if (!formOpen || normalizedName.length < 2 || !normalizedCity) {
      return null;
    }
    return (
      resources.find(
        (r) =>
          (!editing || r.id !== editing.id) &&
          r.name.trim().toLowerCase() === normalizedName &&
          r.city.trim().toLowerCase() === normalizedCity &&
          (!normalizedState || r.stateName.trim().toLowerCase() === normalizedState)
      ) ?? null
    );
  }, [formOpen, name, resolvedCityForCheck, resolvedStateForCheck, resources, editing]);

  const filteredResources = resources.filter(
    (res) => typeFilter === 'all' || res.type === typeFilter
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <label className="inline-flex items-center gap-2 text-xs sm:text-sm text-slate-600">
          <span className="font-medium">{t('resources.filterType')}</span>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | ResourceType)}
            className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-navy-800/30"
          >
            <option value="all">{t('resources.allTypes')}</option>
            {RESOURCE_TYPES.map((rt) => (
              <option key={rt} value={rt}>
                {t(`resources.types.${rt}`)}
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
          <span>{t('resources.addButton')}</span>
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
          <p className="text-sm">{t('resources.loading')}</p>
        </div>
      ) : filteredResources.length === 0 ? (
        <EmptyState
          icon={Package}
          title={t('resources.emptyTitle')}
          body={t('resources.emptyBody')}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredResources.map((res) => {
            const returnable = isReturnableResourceType(res.type);
            const isToggling = busyToggleId === res.id;
            const TypeIcon = getResourceTypeIcon(res.type);
            return (
              <article
                key={res.id}
                className={`bg-white border rounded-xl p-5 space-y-3 transition-colors ${
                  res.active ? 'border-slate-200' : 'border-slate-200 opacity-75 bg-slate-50/70'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <h3 className="text-base font-semibold text-slate-900 truncate">{res.name}</h3>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1.5 font-medium text-navy-900 bg-slate-100 border border-slate-200 rounded px-2 py-0.5 whitespace-nowrap">
                        <TypeIcon className="w-3.5 h-3.5 text-navy-800 shrink-0" aria-hidden="true" />
                        <span>{t(`resources.types.${res.type}`)}</span>
                      </span>
                      <span className="text-slate-500">
                        {returnable ? t('resources.returnable') : t('resources.consumable')}
                      </span>
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-md text-xs font-semibold border whitespace-nowrap ${
                      res.active
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-slate-100 text-slate-600 border-slate-300'
                    }`}
                  >
                    {res.active ? t('resources.active') : t('resources.inactive')}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 bg-slate-50 border border-slate-100 rounded-lg p-3 text-sm">
                  <div>
                    <p className="text-xs text-slate-500">{t('resources.availableLabel')}</p>
                    <p className="text-lg font-bold text-slate-900 tabular-nums">{res.available}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">{t('resources.totalLabel')}</p>
                    <p className="text-lg font-bold text-slate-700 tabular-nums">{res.total}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                    <span>{formatResourceLocation(res)}</span>
                  </span>
                  <a
                    href={`tel:${res.phone}`}
                    className="inline-flex items-center gap-1 text-navy-800 hover:underline tabular-nums"
                  >
                    <PhoneCall className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{res.phone}</span>
                  </a>
                </div>

                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => openEditForm(res)}
                    className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-navy-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{t('resources.edit')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isToggling}
                    onClick={() => void handleToggleActive(res)}
                    className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors disabled:opacity-60 whitespace-nowrap ${
                      res.active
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
                      {res.active ? t('resources.deactivate') : t('resources.reactivate')}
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
          aria-label={editing ? t('resources.editTitle') : t('resources.addTitle')}
        >
          <div
            className="absolute inset-0 bg-slate-900/50 backdrop-blur-[2px]"
            onClick={() => setFormOpen(false)}
          />
          <form
            noValidate
            onSubmit={handleSubmit}
            className="relative bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto"
          >
            <div className="sticky top-0 bg-white border-b border-slate-200 px-5 py-4 flex items-center justify-between gap-3 z-10">
              <h2 className="text-lg font-bold text-navy-900">
                {editing ? t('resources.editTitle') : t('resources.addTitle')}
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
                    <p>
                      {t(formError.key, {
                        min: formError.minTotal ?? 0,
                      })}
                    </p>
                    {formError.code && (
                      <p className="font-mono text-xs text-red-700">
                        {t('analysis.errorCodeLabel', { code: formError.code })}
                      </p>
                    )}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block space-y-1.5 text-sm">
                  <span className="font-medium text-slate-800">{t('resources.nameLabel')}</span>
                  <input
                    type="text"
                    maxLength={120}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={t('resources.namePlaceholder')}
                    className={`w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border text-slate-900 focus:outline-none focus:ring-2 ${
                      duplicateResourceInCity
                        ? 'border-amber-400 focus:ring-amber-500/30'
                        : 'border-slate-300 focus:ring-navy-800/30'
                    }`}
                  />
                </label>
                {duplicateResourceInCity && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900"
                  >
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
                    <p>
                      {t('resources.duplicateNameWarning', {
                        name: duplicateResourceInCity.name,
                        city: duplicateResourceInCity.city,
                      })}
                    </p>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1.5 text-sm">
                  <span className="font-medium text-slate-800">
                    {t('resources.typeLabel')}
                    <span className="text-red-600 ml-0.5" aria-hidden="true">*</span>
                  </span>
                  <select
                    required
                    value={type}
                    onChange={(e) => setType(e.target.value as ResourceType | '')}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                  >
                    <option value="" disabled>
                      {t('resources.typePlaceholder')}
                    </option>
                    {RESOURCE_TYPES.map((rt) => (
                      <option key={rt} value={rt}>
                        {t(`resources.types.${rt}`)}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1.5 text-sm">
                  <span className="font-medium text-slate-800">{t('resources.totalLabel')}</span>
                  <input
                    type="number"
                    min={editing ? Math.max(0, editing.total - editing.available) : 0}
                    max={1000000}
                    step={1}
                    value={totalStr}
                    onChange={(e) => setTotalStr(e.target.value)}
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                  />
                  {editing && (
                    <span className="block text-xs text-slate-500 tabular-nums">
                      {t(
                        isReturnableResourceType(editing.type)
                          ? 'resources.inUseHint'
                          : 'resources.alreadyUsedHint',
                        {
                          count: Math.max(0, editing.total - editing.available),
                        }
                      )}
                    </span>
                  )}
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
                  <span className="font-medium text-slate-900">{t('coordinatorApp.assignedScope')}:</span>{' '}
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
                <p className="text-sm font-medium text-slate-800">{t('resources.mapPinLabel')}</p>
                <p className="text-xs text-slate-500">{t('resources.mapPinHint')}</p>
                <LeafletPinMap
                  value={pin}
                  onChange={(coords) => {
                    // Moving the pin allows reverse geocoding to refresh the area label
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
                  ariaLabel={t('resources.mapPinLabel')}
                  searchCity={
                    isCityCoordinator
                      ? (profile.scopeCity ?? '').trim()
                      : location.isOtherCity
                        ? location.customCity.trim()
                        : location.city.trim()
                  }
                  searchState={isAdmin ? location.stateName.trim() : (profile.scopeState ?? '').trim()}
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
                <span>{saving ? t('analysis.overrideSaving') : t('resources.saveButton')}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
