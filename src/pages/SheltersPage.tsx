import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Accessibility,
  AlertCircle,
  AlertTriangle,
  Building2,
  Car,
  Crosshair,
  Droplets,
  ExternalLink,
  Footprints,
  List,
  Loader2,
  Map as MapIcon,
  MapPin,
  Navigation,
  PhoneCall,
  Plus,
  RefreshCw,
  ShieldCheck,
  Stethoscope,
  X,
} from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { IndiaLocationSelector } from '../components/location/IndiaLocationSelector';
import { LeafletPinMap } from '../components/map/LeafletPinMap';
import { SheltersRouteMap } from '../components/map/SheltersRouteMap';
import { useAuth } from '../contexts/AuthContext';
import { extractFirestoreErrorCode } from '../lib/firebase';
import { EMPTY_INDIA_LOCATION, type IndiaLocationValue } from '../lib/indiaLocations';
import {
  formatShelterLocation,
  getAvailablePlaces,
  getShelterWaterStatus,
  isShelterFull,
  SHELTER_TYPES,
  subscribeAllShelters,
  type ReliefShelter,
  type ShelterType,
} from '../lib/shelterService';
import {
  createRoadReport,
  subscribeAllRoadReports,
  validateRoadReportInput,
  type RoadReport,
} from '../lib/roadReportService';
import {
  buildGoogleMapsDirectionsUrl,
  fetchSafeRoute,
  formatRouteDistance,
  formatRouteDuration,
  haversineDistanceKm,
  type RouteCoord,
  type RouteProfile,
  type SafeRouteResponse,
} from '../lib/routeService';

type ViewMode = 'list' | 'map';

export function SheltersPage() {
  const { t } = useTranslation();
  const { user } = useAuth();

  const [location, setLocation] = useState<IndiaLocationValue>(EMPTY_INDIA_LOCATION);
  const [typeFilter, setTypeFilter] = useState<'all' | ShelterType>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('list');

  const [shelters, setShelters] = useState<ReliefShelter[]>([]);
  const [sheltersLoading, setSheltersLoading] = useState(true);
  const [sheltersError, setSheltersError] = useState(false);

  const [roadReports, setRoadReports] = useState<RoadReport[]>([]);

  // Origin & route state
  const [origin, setOrigin] = useState<RouteCoord | null>(null);
  const [showOriginPicker, setShowOriginPicker] = useState(false);
  const [locating, setLocating] = useState(false);
  const [geoMessageKey, setGeoMessageKey] = useState<string | null>(null);

  const [selectedShelterId, setSelectedShelterId] = useState<string | null>(null);
  const [routeProfile, setRouteProfile] = useState<RouteProfile>('driving-car');
  const [routeResult, setRouteResult] = useState<SafeRouteResponse | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeErrorCode, setRouteErrorCode] = useState<string | null>(null);
  const [routeTick, setRouteTick] = useState(0);
  const routeAbortRef = useRef<AbortController | null>(null);

  // Report blocked road modal state
  const [reportOpen, setReportOpen] = useState(false);
  const [reportLocation, setReportLocation] = useState<IndiaLocationValue>(EMPTY_INDIA_LOCATION);
  const [reportArea, setReportArea] = useState('');
  const [reportAreaLoading, setReportAreaLoading] = useState(false);
  const reportAreaManualRef = useRef(false);
  const [reportPin, setReportPin] = useState<RouteCoord | null>(null);
  const [reportDesc, setReportDesc] = useState('');
  const [reportSaving, setReportSaving] = useState(false);
  const [reportError, setReportError] = useState<{ key: string; code?: string } | null>(null);
  const [reportSuccess, setReportSuccess] = useState(false);

  useEffect(() => {
    setSheltersLoading(true);
    setSheltersError(false);

    const unsubShelters = subscribeAllShelters(
      (items) => {
        setShelters(items.filter((s) => s.active));
        setSheltersLoading(false);
      },
      () => {
        setSheltersError(true);
        setSheltersLoading(false);
      }
    );

    const unsubRoads = subscribeAllRoadReports(
      (items) => {
        setRoadReports(items.filter((r) => r.status !== 'cleared'));
      },
      () => {
        // Non-blocking: shelter list remains usable
      }
    );

    return () => {
      unsubShelters();
      unsubRoads();
    };
  }, []);

  const selectedCity = location.isOtherCity ? location.customCity.trim() : location.city.trim();

  const filteredShelters = useMemo(() => {
    const base = shelters.filter((s) => {
      if (typeFilter !== 'all' && s.type !== typeFilter) {
        return false;
      }
      if (location.stateName && s.stateName.toLowerCase() !== location.stateName.toLowerCase()) {
        return false;
      }
      if (selectedCity && s.city.toLowerCase() !== selectedCity.toLowerCase()) {
        return false;
      }
      return true;
    });

    if (!origin) {
      return base.map((shelter) => ({ shelter, distanceKm: null as number | null }));
    }

    return base
      .map((shelter) => ({
        shelter,
        distanceKm: haversineDistanceKm(origin, { lat: shelter.lat, lng: shelter.lng }),
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm);
  }, [shelters, typeFilter, location.stateName, selectedCity, origin]);

  const filteredRoadReports = useMemo(() => {
    return roadReports.filter((r) => {
      if (location.stateName && r.stateName.toLowerCase() !== location.stateName.toLowerCase()) {
        return false;
      }
      if (selectedCity && r.city.toLowerCase() !== selectedCity.toLowerCase()) {
        return false;
      }
      return true;
    });
  }, [roadReports, location.stateName, selectedCity]);

  const verifiedBlockedCoords = useMemo<RouteCoord[]>(
    () =>
      roadReports
        .filter((r) => r.status === 'verified')
        .map((r) => ({ lat: r.lat, lng: r.lng })),
    [roadReports]
  );

  const selectedShelter = useMemo(
    () => shelters.find((s) => s.id === selectedShelterId) ?? null,
    [shelters, selectedShelterId]
  );

  // Calculate safe route when origin, selected shelter, profile, or manual refresh changes
  useEffect(() => {
    routeAbortRef.current?.abort();

    if (!selectedShelter || !origin || !user) {
      setRouteResult(null);
      setRouteErrorCode(null);
      setRouteLoading(false);
      return;
    }

    const straightKm = haversineDistanceKm(origin, {
      lat: selectedShelter.lat,
      lng: selectedShelter.lng,
    });
    if (straightKm > 150) {
      setRouteResult(null);
      setRouteErrorCode('ROUTE_TOO_LONG');
      setRouteLoading(false);
      return;
    }

    const controller = new AbortController();
    routeAbortRef.current = controller;
    setRouteLoading(true);
    setRouteErrorCode(null);

    void (async () => {
      try {
        const idToken = await user.getIdToken();
        if (controller.signal.aborted) {
          return;
        }
        const data = await fetchSafeRoute(
          idToken,
          {
            profile: routeProfile,
            origin,
            destination: { lat: selectedShelter.lat, lng: selectedShelter.lng },
            blockedRoads: verifiedBlockedCoords,
          },
          controller.signal
        );
        if (!controller.signal.aborted) {
          setRouteResult(data);
        }
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }
        setRouteResult(null);
        setRouteErrorCode(error instanceof Error ? error.message : 'ROUTE_FAILED');
      } finally {
        if (!controller.signal.aborted) {
          setRouteLoading(false);
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [selectedShelter, origin, routeProfile, user, verifiedBlockedCoords, routeTick]);

  useEffect(() => {
    if (!reportOpen) {
      return;
    }
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setReportOpen(false);
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [reportOpen]);

  const handleUseMyLocation = () => {
    setGeoMessageKey(null);
    if (!('geolocation' in navigator)) {
      setGeoMessageKey('requestForm.geoUnsupported');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        setOrigin({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
        setShowOriginPicker(false);
        setGeoMessageKey('route.originUsingCurrent');
      },
      (err) => {
        setLocating(false);
        if (err.code === err.PERMISSION_DENIED) {
          setGeoMessageKey('requestForm.geoDenied');
        } else {
          setGeoMessageKey('requestForm.geoUnavailable');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  };

  const handleSelectShelterForRoute = (shelter: ReliefShelter) => {
    setSelectedShelterId(shelter.id);
    setViewMode('map');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openReportModal = () => {
    setReportLocation(location);
    setReportArea('');
    setReportAreaLoading(false);
    reportAreaManualRef.current = false;
    setReportPin(origin);
    setReportDesc('');
    setReportError(null);
    setReportSuccess(false);
    setReportOpen(true);
  };

  const handleSubmitRoadReport = async (event: FormEvent) => {
    event.preventDefault();
    if (!user) {
      return;
    }
    setReportError(null);
    setReportSuccess(false);

    const resolvedCity = reportLocation.isOtherCity
      ? reportLocation.customCity.trim()
      : reportLocation.city.trim();

    const input = {
      lat: reportPin?.lat ?? null,
      lng: reportPin?.lng ?? null,
      description: reportDesc,
      stateName: reportLocation.stateName.trim(),
      city: resolvedCity,
      area: reportArea,
    };

    const validationError = validateRoadReportInput(input);
    if (validationError) {
      setReportError({ key: validationError });
      return;
    }

    setReportSaving(true);
    try {
      await createRoadReport(user.uid, input);
      setReportSuccess(true);
      setReportOpen(false);
    } catch (error) {
      setReportError({
        key: 'roadReports.errors.submitFailed',
        code: extractFirestoreErrorCode(error),
      });
    } finally {
      setReportSaving(false);
    }
  };

  const clearRoute = () => {
    routeAbortRef.current?.abort();
    setSelectedShelterId(null);
    setRouteResult(null);
    setRouteErrorCode(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <PageHeader title={t('pages.shelters.title')} subtitle={t('pages.shelters.subtitle')} />
        <button
          type="button"
          onClick={openReportModal}
          className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 py-2 text-sm font-semibold text-amber-950 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-xl transition-colors whitespace-nowrap shrink-0 self-start"
        >
          <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('roadReports.reportButton')}</span>
        </button>
      </div>

      {reportSuccess && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900"
        >
          <p>{t('roadReports.submitSuccess')}</p>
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

      {/* Safe route panel (when a shelter is chosen) */}
      {selectedShelter && (
        <section className="bg-white border-2 border-navy-800/20 rounded-xl p-5 space-y-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Navigation className="w-4 h-4 text-sky-700 shrink-0" aria-hidden="true" />
                <h2 className="text-base font-bold text-slate-900">
                  {t('route.panelTitle', { name: selectedShelter.name })}
                </h2>
                {isShelterFull(selectedShelter) && (
                  <span className="px-2 py-0.5 rounded text-xs font-bold bg-red-50 text-red-700 border border-red-200">
                    {t('shelters.fullBadge')}
                  </span>
                )}
                {getShelterWaterStatus(selectedShelter) === 'low' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-bold bg-amber-50 text-amber-800 border border-amber-300">
                    <Droplets className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>{t('shelters.lowWaterBadge')}</span>
                  </span>
                )}
              </div>
              <p className="text-xs sm:text-sm text-slate-600">
                {t(`shelters.types.${selectedShelter.type}`)} · {formatShelterLocation(selectedShelter)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <a
                href={`tel:${selectedShelter.phone}`}
                className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-navy-900 bg-slate-100 hover:bg-slate-200 rounded-lg tabular-nums"
              >
                <PhoneCall className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{t('shelters.callButton')}</span>
              </a>
              <button
                type="button"
                onClick={clearRoute}
                aria-label={t('nav.close')}
                className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setRouteProfile('driving-car')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors ${
                  routeProfile === 'driving-car'
                    ? 'bg-white text-navy-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Car className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{t('route.driving')}</span>
              </button>
              <button
                type="button"
                onClick={() => setRouteProfile('foot-walking')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors ${
                  routeProfile === 'foot-walking'
                    ? 'bg-white text-navy-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Footprints className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{t('route.walking')}</span>
              </button>
            </div>

            {origin && (
              <button
                type="button"
                disabled={routeLoading}
                onClick={() => setRouteTick((n) => n + 1)}
                className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold text-navy-900 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-lg"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 shrink-0 ${routeLoading ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{t('route.refreshRoute')}</span>
              </button>
            )}
          </div>

          {!origin ? (
            <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5">
              {t('route.pickOriginPrompt')}
            </p>
          ) : routeLoading ? (
            <div className="flex items-center gap-2 text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-3">
              <Loader2 className="w-4 h-4 animate-spin text-navy-800 shrink-0" aria-hidden="true" />
              <span>{t('route.calculating')}</span>
            </div>
          ) : routeResult ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-sky-50 border border-sky-200 rounded-lg p-3.5 text-sm">
              <div>
                <p className="text-xs text-sky-800">{t('route.distanceLabel')}</p>
                <p className="text-lg font-bold text-slate-900 tabular-nums">
                  {formatRouteDistance(routeResult.distanceMeters)}
                </p>
              </div>
              <div>
                <p className="text-xs text-sky-800">{t('route.durationLabel')}</p>
                <p className="text-lg font-bold text-slate-900 tabular-nums">
                  {formatRouteDuration(routeResult.durationSeconds)}
                </p>
              </div>
              <div>
                <p className="text-xs text-sky-800">{t('route.avoidedLabel')}</p>
                <p className="text-lg font-bold text-slate-900 tabular-nums">
                  {t('route.avoidedCount', { count: routeResult.avoidedCount })}
                </p>
              </div>
            </div>
          ) : routeErrorCode ? (
            <div
              role="alert"
              className="bg-red-50 border border-red-200 rounded-lg p-4 space-y-2.5 text-sm text-red-900"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-0.5">
                  <p className="font-semibold">{t('route.errorTitle')}</p>
                  <p className="text-xs font-mono text-red-800 tabular-nums">
                    {t('analysis.errorCodeLabel', { code: routeErrorCode })}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <a
                  href={buildGoogleMapsDirectionsUrl(
                    origin,
                    { lat: selectedShelter.lat, lng: selectedShelter.lng },
                    routeProfile
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 text-xs sm:text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 rounded-lg"
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('route.openGoogleMaps')}</span>
                </a>
                <p className="text-xs text-red-800">{t('route.googleMapsWarning')}</p>
              </div>
            </div>
          ) : null}

          <p className="flex items-start gap-2 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{t('route.safetyDisclaimer')}</span>
          </p>
        </section>
      )}

      {/* Filters & origin bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900">
            {t('pages.shelters.filterTitle')}
          </h2>

          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors ${
                viewMode === 'list'
                  ? 'bg-white text-navy-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <List className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('shelters.listView')}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('map')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-md transition-colors ${
                viewMode === 'map'
                  ? 'bg-white text-navy-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MapIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('shelters.mapView')}</span>
            </button>
          </div>
        </div>

        <IndiaLocationSelector value={location} onChange={setLocation} />

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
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
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={locating}
              onClick={handleUseMyLocation}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs sm:text-sm font-semibold text-navy-900 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 rounded-lg"
            >
              {locating ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <Crosshair className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>{locating ? t('requestForm.locating') : t('requestForm.useMyLocation')}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowOriginPicker((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs sm:text-sm font-semibold rounded-lg border transition-colors ${
                showOriginPicker
                  ? 'bg-navy-900 text-white border-navy-900'
                  : 'bg-white text-navy-900 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('route.chooseOriginPin')}</span>
            </button>
          </div>
        </div>

        {geoMessageKey && (
          <p className="text-xs text-slate-600">{t(geoMessageKey)}</p>
        )}

        {origin && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            <span className="tabular-nums">
              <strong className="text-slate-800">{t('route.originLabel')}:</strong>{' '}
              {origin.lat.toFixed(5)}, {origin.lng.toFixed(5)} ({t('shelters.sortedNearest')})
            </span>
            <button
              type="button"
              onClick={() => {
                setOrigin(null);
                setGeoMessageKey(null);
              }}
              className="font-semibold text-navy-800 hover:underline"
            >
              {t('location.clear')}
            </button>
          </div>
        )}

        {showOriginPicker && (
          <div className="pt-2 space-y-2 border-t border-slate-100">
            <p className="text-xs text-slate-600">{t('route.chooseOriginHint')}</p>
            <LeafletPinMap
              value={origin}
              onChange={(coords) => {
                setOrigin(coords);
                setGeoMessageKey(null);
              }}
              interactive
              heightClass="h-60"
              ariaLabel={t('route.chooseOriginPin')}
              searchCity={selectedCity}
              searchState={location.stateName}
              searchStateCode={location.stateCode}
            />
          </div>
        )}
      </section>

      {sheltersError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
        >
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
          <p>{t('shelters.loadError')}</p>
        </div>
      )}

      {/* Map view */}
      {(viewMode === 'map' || Boolean(selectedShelter)) && (
        <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
          <SheltersRouteMap
            shelters={filteredShelters.map((x) => x.shelter)}
            roadReports={filteredRoadReports}
            origin={origin}
            selectedShelterId={selectedShelterId}
            routeCoords={routeResult?.coordinates ?? null}
            pickOriginMode={showOriginPicker}
            onOriginChange={(coords) => {
              setOrigin(coords);
              setGeoMessageKey(null);
            }}
            onSelectShelter={handleSelectShelterForRoute}
            ariaLabel={t('pages.shelters.title')}
          />
          {!selectedShelter && (
            <p className="text-xs text-slate-500">{t('route.safetyDisclaimer')}</p>
          )}
        </section>
      )}

      {/* Shelters list */}
      {sheltersLoading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 flex flex-col items-center justify-center gap-3 text-slate-600">
          <Loader2 className="w-6 h-6 animate-spin text-navy-800" aria-hidden="true" />
          <p className="text-sm">{t('shelters.loading')}</p>
        </div>
      ) : filteredShelters.length === 0 ? (
        <EmptyState
          icon={Building2}
          title={t('shelters.emptyFilteredTitle')}
          body={t('shelters.emptyFilteredBody')}
        />
      ) : (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              {t('shelters.resultsCount', { count: filteredShelters.length })}
            </h2>
            {origin && (
              <span className="text-xs text-slate-500">{t('shelters.sortedNearest')}</span>
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredShelters.map(({ shelter, distanceKm }) => {
              const available = getAvailablePlaces(shelter);
              const full = isShelterFull(shelter);
              const isSelected = shelter.id === selectedShelterId;

              return (
                <article
                  key={shelter.id}
                  className={`bg-white border rounded-xl p-5 space-y-3 transition-colors ${
                    isSelected ? 'border-navy-800 ring-2 ring-navy-800/15' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <h3 className="text-base font-semibold text-slate-900">{shelter.name}</h3>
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
                        {distanceKm !== null && (
                          <span className="font-semibold text-navy-900 tabular-nums">
                            {formatRouteDistance(distanceKm * 1000)}
                          </span>
                        )}
                      </div>
                    </div>

                    {full ? (
                      <span className="px-2.5 py-1 rounded-md text-xs font-bold bg-red-50 text-red-700 border border-red-200 whitespace-nowrap shrink-0">
                        {t('shelters.fullBadge')}
                      </span>
                    ) : (
                      <span className="px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 tabular-nums whitespace-nowrap shrink-0">
                        {t('shelters.availableCount', { available, capacity: shelter.capacity })}
                      </span>
                    )}
                  </div>

                  <p className="flex items-center gap-1.5 text-xs sm:text-sm text-slate-600">
                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                    <span>{formatShelterLocation(shelter)}</span>
                  </p>

                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-700">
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
                    {(() => {
                      const waterStatus = getShelterWaterStatus(shelter);
                      if (waterStatus === 'low') {
                        return (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-bold bg-amber-50 text-amber-800 border border-amber-300">
                            <Droplets className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>{t('shelters.lowWaterBadge')}</span>
                          </span>
                        );
                      }
                      if (waterStatus === 'no_data') {
                        return (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-50 text-slate-500 border border-slate-200">
                            <Droplets className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>{t('shelters.waterLabelShort')}: {t('shelters.waterNoData')}</span>
                          </span>
                        );
                      }
                      return (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 tabular-nums">
                          <Droplets className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>
                            {t('shelters.waterSummary', {
                              available: shelter.waterAvailable!.toLocaleString(),
                              needed: shelter.waterNeededPerDay!.toLocaleString(),
                            })}
                          </span>
                        </span>
                      );
                    })()}
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                    <a
                      href={`tel:${shelter.phone}`}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs sm:text-sm font-medium text-navy-900 bg-slate-100 hover:bg-slate-200 rounded-lg tabular-nums whitespace-nowrap"
                    >
                      <PhoneCall className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{t('shelters.callButton')}</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => handleSelectShelterForRoute(shelter)}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 text-xs sm:text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Navigation className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{t('route.getSafeRoute')}</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Active blocked road reports in current filter */}
      {filteredRoadReports.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              {t('roadReports.activeListTitle')}
            </h2>
            <span className="text-xs text-slate-500">{t('roadReports.unverifiedNote')}</span>
          </div>
          <ul className="divide-y divide-slate-100">
            {filteredRoadReports.map((report) => (
              <li key={report.id} className="py-3 flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {report.status === 'verified' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-red-50 text-red-800 border border-red-200">
                        <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{t('roadReports.status.verified')}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-300 border-dashed">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{t('roadReports.status.reported')}</span>
                      </span>
                    )}
                    <span className="text-xs text-slate-500">
                      {report.area ? `${report.area}, ${report.city}` : `${report.city}, ${report.stateName}`}
                    </span>
                  </div>
                  <p className="text-sm text-slate-800">{report.description}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Report blocked road modal */}
      {reportOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t('roadReports.modalTitle')}
        >
          <div
            className="absolute inset-0 bg-slate-900/50 backdrop-blur-[2px]"
            onClick={() => setReportOpen(false)}
          />
          <form
            onSubmit={handleSubmitRoadReport}
            className="relative bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto"
          >
            <div className="sticky top-0 bg-white border-b border-slate-200 px-5 py-4 flex items-center justify-between gap-3 z-10">
              <h2 className="text-lg font-bold text-navy-900">{t('roadReports.modalTitle')}</h2>
              <button
                type="button"
                onClick={() => setReportOpen(false)}
                aria-label={t('nav.close')}
                className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                {t('roadReports.privacyNote')}
              </p>

              {reportError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-xs sm:text-sm text-red-800"
                >
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-0.5">
                    <p>{t(reportError.key)}</p>
                    {reportError.code && (
                      <p className="font-mono text-xs text-red-700">
                        {t('analysis.errorCodeLabel', { code: reportError.code })}
                      </p>
                    )}
                  </div>
                </div>
              )}

              <IndiaLocationSelector value={reportLocation} onChange={setReportLocation} />

              <label className="block space-y-1.5 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800">{t('resources.areaLabel')}</span>
                  <span className="text-xs text-slate-500 tabular-nums">{reportArea.length}/150</span>
                </div>
                <input
                  type="text"
                  maxLength={150}
                  value={reportArea}
                  onChange={(e) => {
                    reportAreaManualRef.current = true;
                    setReportArea(e.target.value);
                  }}
                  placeholder={t('resources.areaPlaceholder')}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                />
                <span className="block text-xs text-slate-500">
                  {reportAreaLoading ? t('resources.areaLookingUp') : t('resources.areaHint')}
                </span>
              </label>

              <div className="space-y-1.5">
                <p className="text-sm font-medium text-slate-800">{t('roadReports.mapPinLabel')}</p>
                <LeafletPinMap
                  value={reportPin}
                  onChange={(coords) => {
                    reportAreaManualRef.current = false;
                    setReportPin(coords);
                  }}
                  onPlaceNameResolved={(resolvedArea, source) => {
                    if (source === 'search') {
                      reportAreaManualRef.current = false;
                      setReportArea(resolvedArea.slice(0, 150));
                    } else if (!reportAreaManualRef.current) {
                      setReportArea(resolvedArea.slice(0, 150));
                    }
                  }}
                  onReverseLookupStateChange={setReportAreaLoading}
                  interactive
                  heightClass="h-56"
                  ariaLabel={t('roadReports.mapPinLabel')}
                  searchCity={
                    reportLocation.isOtherCity
                      ? reportLocation.customCity.trim()
                      : reportLocation.city.trim()
                  }
                  searchState={reportLocation.stateName}
                  searchStateCode={reportLocation.stateCode}
                />
              </div>

              <label className="block space-y-1.5 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800">
                    {t('roadReports.descriptionLabel')}
                  </span>
                  <span className="text-xs text-slate-500 tabular-nums">{reportDesc.length}/240</span>
                </div>
                <textarea
                  rows={3}
                  maxLength={240}
                  value={reportDesc}
                  onChange={(e) => setReportDesc(e.target.value)}
                  placeholder={t('roadReports.descriptionPlaceholder')}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                />
              </label>
            </div>

            <div className="sticky bottom-0 bg-slate-50 border-t border-slate-200 px-5 py-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportOpen(false)}
                className="min-h-[40px] px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={reportSaving}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-5 py-2 text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-lg"
              >
                {reportSaving && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                <span>
                  {reportSaving ? t('requestForm.submitting') : t('roadReports.submitButton')}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
