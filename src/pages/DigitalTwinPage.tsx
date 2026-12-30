import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  BookmarkPlus,
  Columns2,
  FlaskConical,
  Info,
  Layers,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import {
  DigitalTwinMap,
  type TwinClickMode,
} from '../components/twin/DigitalTwinMap';
import { useAuth } from '../contexts/AuthContext';
import {
  getCitiesByIndianState,
  getIndianCityCoords,
  getIndianStates,
  type LocationOption,
} from '../lib/indiaLocations';
import {
  subscribeScopedShelters,
  type ReliefShelter,
} from '../lib/shelterService';
import {
  subscribeScopedRequests,
  type EmergencyRequest,
} from '../lib/requestService';
import {
  subscribeScopedRoadReports,
  type RoadReport,
} from '../lib/roadReportService';
import {
  buildTemplateTwinAnalysis,
  DEFAULT_TWIN_LAYERS,
  evaluateTwinDependencies,
  fetchTwinMapData,
  loadSavedTwinScenarios,
  requestTwinAiAnalysis,
  saveTwinScenarios,
  TWIN_CLOSED_ACCESS_METERS,
  TWIN_MAX_MAP_RADIUS,
  TWIN_POWER_LOSS_METERS,
  TWIN_WATER_LOSS_METERS,
  type SavedTwinScenario,
  type TwinAiResult,
  type TwinCoord,
  type TwinHazard,
  type TwinHazardType,
  type TwinLayerVisibility,
  type TwinMapData,
  type TwinSeverity,
} from '../lib/digitalTwin';

const DEFAULT_COORDS: TwinCoord = { lat: 21.1702, lng: 72.8311 };

const LAYER_KEYS: Array<keyof TwinLayerVisibility> = [
  'buildings',
  'roads',
  'bridges',
  'hospitals',
  'clinics',
  'schools',
  'police',
  'fireStations',
  'substations',
  'waterWorks',
  'appShelters',
  'appRequests',
  'appBlockedRoads',
];

export function DigitalTwinPage() {
  const { t, i18n } = useTranslation();
  const { user, profile } = useAuth();

  const isAdmin = profile?.role === 'admin';
  const lockedCity = !isAdmin ? (profile?.scopeCity ?? '').trim() : '';
  const lockedState = !isAdmin ? (profile?.scopeState ?? '').trim() : '';

  const [states, setStates] = useState<LocationOption[]>([]);
  const [cities, setCities] = useState<LocationOption[]>([]);
  const [stateCode, setStateCode] = useState('GJ');
  const [stateName, setStateName] = useState(lockedState || 'Gujarat');
  const [city, setCity] = useState(lockedCity || 'Surat');
  const [center, setCenter] = useState<TwinCoord>(DEFAULT_COORDS);

  const [selectedArea, setSelectedArea] = useState<TwinCoord>(DEFAULT_COORDS);
  const [areaRadiusMeters, setAreaRadiusMeters] = useState(900);
  const [clickMode, setClickMode] = useState<TwinClickMode>('pick_area');

  const [mapData, setMapData] = useState<TwinMapData | null>(null);
  const [mapLoading, setMapLoading] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [layers, setLayers] = useState<TwinLayerVisibility>(DEFAULT_TWIN_LAYERS);

  const [hazardType, setHazardType] = useState<TwinHazardType>('flood');
  const [severity, setSeverity] = useState<TwinSeverity>('moderate');
  const [hazardRadiusMeters, setHazardRadiusMeters] = useState(450);
  const [hazard, setHazard] = useState<TwinHazard | null>(null);
  const [closedLineIds, setClosedLineIds] = useState<Set<string>>(() => new Set());

  // Read-only live app layers
  const [appShelters, setAppShelters] = useState<ReliefShelter[]>([]);
  const [appRequests, setAppRequests] = useState<EmergencyRequest[]>([]);
  const [appBlockedRoads, setAppBlockedRoads] = useState<RoadReport[]>([]);

  // Saved-in-browser scenarios for side-by-side comparison (localStorage only)
  const [savedScenarios, setSavedScenarios] = useState<SavedTwinScenario[]>(() =>
    loadSavedTwinScenarios()
  );
  const [scenarioName, setScenarioName] = useState('');
  const [compareAId, setCompareAId] = useState<string>('');
  const [compareBId, setCompareBId] = useState<string>('');

  const [aiLoading, setAiLoading] = useState(false);
  const [aiResult, setAiResult] = useState<TwinAiResult | null>(null);

  // Subscribe read-only to app data scoped to the user's role
  useEffect(() => {
    if (!profile) {
      return;
    }
    const unsubShelters = subscribeScopedShelters(profile, setAppShelters, () => {});
    const unsubRequests = subscribeScopedRequests(profile, setAppRequests, () => {});
    const unsubRoads = subscribeScopedRoadReports(profile, setAppBlockedRoads, () => {});
    return () => {
      unsubShelters?.();
      unsubRequests?.();
      unsubRoads?.();
    };
  }, [profile]);

  // Load states list for admin (or state lookup for coordinator)
  useEffect(() => {
    void getIndianStates().then((opts) => {
      setStates(opts);
      const targetName = lockedState || 'Gujarat';
      const match = opts.find((o) => o.label.toLowerCase() === targetName.toLowerCase());
      if (match) {
        setStateCode(match.value);
        setStateName(match.label);
      }
    });
  }, [lockedState]);

  useEffect(() => {
    if (!stateCode) {
      setCities([]);
      return;
    }
    void getCitiesByIndianState(stateCode).then((opts) => {
      setCities(opts);
    });
  }, [stateCode]);

  // Center map on selected city
  useEffect(() => {
    if (!city) {
      return;
    }
    let cancelled = false;
    void getIndianCityCoords(stateCode, stateName, city).then((coords) => {
      if (!cancelled && coords) {
        setCenter(coords);
        setSelectedArea(coords);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [stateCode, stateName, city]);

  // Clear AI result when inputs change
  useEffect(() => {
    setAiResult(null);
  }, [hazard, closedLineIds, mapData, i18n.language]);

  const filteredShelters = useMemo(
    () => appShelters.filter((s) => s.city.trim().toLowerCase() === city.trim().toLowerCase()),
    [appShelters, city]
  );
  const filteredRequests = useMemo(
    () => appRequests.filter((r) => r.city.trim().toLowerCase() === city.trim().toLowerCase()),
    [appRequests, city]
  );
  const filteredBlockedRoads = useMemo(
    () => appBlockedRoads.filter((r) => r.city.trim().toLowerCase() === city.trim().toLowerCase()),
    [appBlockedRoads, city]
  );

  const analysis = useMemo(
    () =>
      evaluateTwinDependencies({
        mapData,
        appShelters: filteredShelters,
        appRequests: filteredRequests,
        appBlockedRoads: filteredBlockedRoads,
        hazard,
        closedLineIds,
      }),
    [mapData, filteredShelters, filteredRequests, filteredBlockedRoads, hazard, closedLineIds]
  );

  const handleLoadOsmData = useCallback(async () => {
    if (!user || mapLoading) {
      return;
    }
    setMapLoading(true);
    setMapError(null);
    try {
      const idToken = await user.getIdToken();
      const resp = await fetchTwinMapData(
        idToken,
        selectedArea.lat,
        selectedArea.lng,
        Math.min(TWIN_MAX_MAP_RADIUS, areaRadiusMeters)
      );
      if (resp.ok) {
        setMapData(resp.data);
        setClosedLineIds(new Set());
      } else {
        if (resp.code === 'RATE_LIMITED') {
          setMapError(t('twin.errors.rateLimited'));
        } else if (resp.code === 'OVERPASS_TIMEOUT') {
          setMapError(t('twin.errors.timeout'));
        } else {
          setMapError(resp.message || t('twin.errors.generic'));
        }
      }
    } catch {
      setMapError(t('twin.errors.generic'));
    } finally {
      setMapLoading(false);
    }
  }, [user, mapLoading, selectedArea, areaRadiusMeters, t]);

  const handleMapClick = (lat: number, lng: number) => {
    if (clickMode === 'pick_area') {
      setSelectedArea({ lat, lng });
    } else if (clickMode === 'place_hazard') {
      setHazard({
        type: hazardType,
        severity,
        lat,
        lng,
        radiusMeters: hazardRadiusMeters,
      });
    }
  };

  // Keep placed hazard synced when user adjusts type / severity / radius controls
  useEffect(() => {
    setHazard((prev) =>
      prev
        ? { ...prev, type: hazardType, severity, radiusMeters: hazardRadiusMeters }
        : prev
    );
  }, [hazardType, severity, hazardRadiusMeters]);

  const handleToggleClosedLine = (lineId: string) => {
    setClosedLineIds((prev) => {
      const next = new Set(prev);
      if (next.has(lineId)) {
        next.delete(lineId);
      } else {
        next.add(lineId);
      }
      return next;
    });
  };

  const handleSaveScenario = () => {
    if (!hazard) {
      return;
    }
    const label =
      scenarioName.trim() ||
      `${t(`simulator.scenarios.${hazard.type}`)} ${t(`simulator.severities.${hazard.severity}`)} (${savedScenarios.length + 1})`;
    const item: SavedTwinScenario = {
      id: `sc-${Date.now()}`,
      name: label.slice(0, 60),
      city,
      savedAt: new Date().toISOString(),
      hazard,
      closedLineIds: Array.from(closedLineIds),
      summary: {
        hospitalsAtRisk: analysis.hospitalsAtRisk,
        sheltersAtRisk: analysis.sheltersAtRisk,
        facilitiesAccessReduced: analysis.facilitiesAccessReduced,
        substationsAtRisk: analysis.substationsAtRisk,
        facilitiesPowerRisk: analysis.facilitiesPowerRisk,
        waterWorksAtRisk: analysis.waterWorksAtRisk,
        facilitiesWaterRisk: analysis.facilitiesWaterRisk,
        closedRoadsOrBridgesCount: analysis.closedRoadsOrBridgesCount,
        nearestWorkingHospital: analysis.nearestWorkingHospital
          ? `${analysis.nearestWorkingHospital.name} (${analysis.nearestWorkingHospital.distanceKm} km)`
          : null,
        nearestWorkingShelter: analysis.nearestWorkingShelter
          ? `${analysis.nearestWorkingShelter.name} (${analysis.nearestWorkingShelter.distanceKm} km)`
          : null,
      },
    };
    const next = [item, ...savedScenarios].slice(0, 6);
    setSavedScenarios(next);
    saveTwinScenarios(next);
    setScenarioName('');
    if (!compareAId) {
      setCompareAId(item.id);
    } else if (!compareBId) {
      setCompareBId(item.id);
    }
  };

  const handleDeleteScenario = (id: string) => {
    const next = savedScenarios.filter((s) => s.id !== id);
    setSavedScenarios(next);
    saveTwinScenarios(next);
    if (compareAId === id) setCompareAId('');
    if (compareBId === id) setCompareBId('');
  };

  const compareA = savedScenarios.find((s) => s.id === compareAId) ?? null;
  const compareB = savedScenarios.find((s) => s.id === compareBId) ?? null;

  const handleAnalyzeWithAi = useCallback(async () => {
    if (aiLoading) {
      return;
    }
    setAiLoading(true);
    try {
      if (!user) {
        const fb = buildTemplateTwinAnalysis(analysis, hazard, city, t);
        setAiResult({ ...fb, source: 'template' });
        return;
      }
      const idToken = await user.getIdToken();
      const resp = await requestTwinAiAnalysis(idToken, i18n.language, city, hazard, analysis);
      if (resp.ok) {
        setAiResult({ explanation: resp.explanation, actions: resp.actions, source: 'gemini' });
      } else {
        const fb = buildTemplateTwinAnalysis(analysis, hazard, city, t);
        setAiResult({ ...fb, source: 'template' });
      }
    } catch {
      const fb = buildTemplateTwinAnalysis(analysis, hazard, city, t);
      setAiResult({ ...fb, source: 'template' });
    } finally {
      setAiLoading(false);
    }
  }, [aiLoading, user, i18n.language, city, hazard, analysis, t]);

  const closedLineLabels = useMemo(() => {
    if (!mapData) return [];
    const all = [...mapData.layers.roads, ...mapData.layers.bridges];
    return all.filter((l) => closedLineIds.has(l.id));
  }, [mapData, closedLineIds]);

  return (
    <div className="space-y-6">
      {/* Mandatory disclaimer banner */}
      <div
        role="alert"
        className="rounded-xl bg-slate-900 text-white px-5 py-3.5 border border-slate-700 flex items-center gap-3"
      >
        <FlaskConical className="w-6 h-6 shrink-0 text-amber-300" aria-hidden="true" />
        <p className="text-sm sm:text-base font-bold tracking-wide">
          {t('twin.simulationBanner')}
        </p>
      </div>

      <PageHeader title={t('twin.title')} subtitle={t('twin.subtitle')} />

      {/* City & Overpass fetch controls */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {isAdmin && (
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>{t('twin.stateLabel')}</span>
              <select
                value={stateCode}
                onChange={(e) => {
                  const code = e.target.value;
                  setStateCode(code);
                  const found = states.find((s) => s.value === code);
                  setStateName(found?.label ?? '');
                  setCity('');
                }}
                className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900"
              >
                {states.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="space-y-1 text-xs font-medium text-slate-700">
            <span>{t('twin.cityLabel')}</span>
            {lockedCity ? (
              <input
                type="text"
                value={lockedCity}
                readOnly
                className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-slate-100 border border-slate-300 text-sm text-slate-700"
              />
            ) : (
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900"
              >
                <option value="">{t('twin.selectCity')}</option>
                {cities.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            )}
          </label>

          <label className="space-y-1 text-xs font-medium text-slate-700">
            <span>
              {t('twin.mapRadiusLabel', { km: (areaRadiusMeters / 1000).toFixed(1) })}
            </span>
            <input
              type="range"
              min={300}
              max={TWIN_MAX_MAP_RADIUS}
              step={100}
              value={areaRadiusMeters}
              onChange={(e) => setAreaRadiusMeters(Number(e.target.value))}
              className="w-full mt-2 accent-navy-900"
            />
          </label>

          <div className="flex items-end">
            <button
              type="button"
              onClick={() => void handleLoadOsmData()}
              disabled={mapLoading || !city}
              className="w-full inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 disabled:opacity-60 text-white text-sm font-semibold transition-colors"
            >
              {mapLoading ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>{t('twin.loadOsmButton')}</span>
            </button>
          </div>
        </div>

        {mapError && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs sm:text-sm text-red-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{mapError}</span>
          </div>
        )}

        {mapData?.truncated && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            {t('twin.truncatedNote')}
          </p>
        )}

        {/* Click Mode + Hazard Controls */}
        <div className="border-t border-slate-200 pt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg border border-slate-200">
            {(['pick_area', 'place_hazard', 'close_road'] as TwinClickMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setClickMode(mode)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  clickMode === mode
                    ? 'bg-white text-navy-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t(`twin.modes.${mode}`)}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <select
              value={hazardType}
              onChange={(e) => setHazardType(e.target.value as TwinHazardType)}
              aria-label={t('twin.hazardType')}
              className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 font-medium"
            >
              <option value="flood">{t('simulator.scenarios.flood')}</option>
              <option value="fire">{t('simulator.scenarios.fire')}</option>
              <option value="building_collapse">{t('simulator.scenarios.building_collapse')}</option>
            </select>

            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value as TwinSeverity)}
              aria-label={t('twin.severity')}
              className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 font-medium"
            >
              <option value="mild">{t('simulator.severities.mild')}</option>
              <option value="moderate">{t('simulator.severities.moderate')}</option>
              <option value="severe">{t('simulator.severities.severe')}</option>
            </select>

            <label className="inline-flex items-center gap-1.5 text-slate-700 font-medium">
              <span>{t('twin.hazardRadius', { m: hazardRadiusMeters })}</span>
              <input
                type="range"
                min={100}
                max={1200}
                step={50}
                value={hazardRadiusMeters}
                onChange={(e) => setHazardRadiusMeters(Number(e.target.value))}
                className="w-24 accent-red-700"
              />
            </label>

            {hazard && (
              <button
                type="button"
                onClick={() => setHazard(null)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold"
              >
                {t('twin.clearHazard')}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Interactive Digital Twin Map */}
      <DigitalTwinMap
        center={center}
        selectedArea={selectedArea}
        areaRadiusMeters={areaRadiusMeters}
        clickMode={clickMode}
        mapData={mapData}
        layers={layers}
        hazard={hazard}
        closedLineIds={closedLineIds}
        analysis={analysis}
        appShelters={filteredShelters}
        appRequests={filteredRequests}
        appBlockedRoads={filteredBlockedRoads}
        onMapClick={handleMapClick}
        onToggleClosedLine={handleToggleClosedLine}
      />

      {/* Layer toggles */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 inline-flex items-center gap-2">
          <Layers className="w-4 h-4 text-navy-800" aria-hidden="true" />
          <span>{t('twin.layersTitle')}</span>
        </h2>
        <div className="flex flex-wrap gap-2">
          {LAYER_KEYS.map((key) => (
            <label
              key={key}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer select-none ${
                layers[key]
                  ? 'bg-navy-50 border-navy-200 text-navy-900'
                  : 'bg-white border-slate-200 text-slate-500'
              }`}
            >
              <input
                type="checkbox"
                checked={layers[key]}
                onChange={() =>
                  setLayers((prev) => ({ ...prev, [key]: !prev[key] }))
                }
                className="accent-navy-900"
              />
              <span>{t(`twin.layers.${key}`)}</span>
            </label>
          ))}
        </div>

        {closedLineLabels.length > 0 && (
          <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-red-800">
              {t('twin.closedLinesLabel', { count: closedLineLabels.length })}:
            </span>
            {closedLineLabels.map((line) => (
              <span
                key={line.id}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-red-50 border border-red-200 text-red-900 font-medium"
              >
                <span>{line.name}</span>
                <button
                  type="button"
                  onClick={() => handleToggleClosedLine(line.id)}
                  className="font-bold hover:text-red-950"
                >
                  ×
                </button>
              </span>
            ))}
            <button
              type="button"
              onClick={() => setClosedLineIds(new Set())}
              className="text-red-700 font-semibold hover:underline"
            >
              {t('twin.clearClosed')}
            </button>
          </div>
        )}
      </section>

      {/* Dependency Analysis Summary + Open Rules */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900 inline-flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-red-700" aria-hidden="true" />
              <span>{t('twin.dependencyTitle')}</span>
            </h2>
            <button
              type="button"
              onClick={() => void handleAnalyzeWithAi()}
              disabled={aiLoading}
              className="inline-flex items-center gap-2 min-h-[36px] px-3.5 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold"
            >
              {aiLoading ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>{aiLoading ? t('twin.aiLoading') : t('twin.analyzeButton')}</span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-red-50/70 border border-red-200">
              <p className="text-red-800 font-medium">{t('twin.metrics.hospitalsAtRisk')}</p>
              <p className="mt-1 text-2xl font-bold text-red-900 tabular-nums">
                {analysis.hospitalsAtRisk}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-red-50/70 border border-red-200">
              <p className="text-red-800 font-medium">{t('twin.metrics.sheltersAtRisk')}</p>
              <p className="mt-1 text-2xl font-bold text-red-900 tabular-nums">
                {analysis.sheltersAtRisk}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-amber-50/70 border border-amber-200">
              <p className="text-amber-800 font-medium">{t('twin.metrics.accessReduced')}</p>
              <p className="mt-1 text-2xl font-bold text-amber-900 tabular-nums">
                {analysis.facilitiesAccessReduced}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-indigo-50/70 border border-indigo-200">
              <p className="text-indigo-800 font-medium">{t('twin.metrics.powerWaterRisk')}</p>
              <p className="mt-1 text-2xl font-bold text-indigo-900 tabular-nums">
                {analysis.facilitiesPowerRisk} / {analysis.facilitiesWaterRisk}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-200 flex items-start gap-2">
              <MapPin className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-semibold text-emerald-900">
                  {t('twin.nearestHospital')}
                </p>
                <p className="text-emerald-950">
                  {analysis.nearestWorkingHospital
                    ? `${analysis.nearestWorkingHospital.name} (${analysis.nearestWorkingHospital.distanceKm} km)`
                    : t('twin.noneLoaded')}
                </p>
              </div>
            </div>
            <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-200 flex items-start gap-2">
              <MapPin className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-semibold text-emerald-900">
                  {t('twin.nearestShelter')}
                </p>
                <p className="text-emerald-950">
                  {analysis.nearestWorkingShelter
                    ? `${analysis.nearestWorkingShelter.name} (${analysis.nearestWorkingShelter.distanceKm} km)`
                    : t('twin.noneLoaded')}
                </p>
              </div>
            </div>
          </div>

          {aiResult && (
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-slate-900">{t('twin.aiTitle')}</span>
                <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 font-medium">
                  {aiResult.source === 'gemini'
                    ? t('twin.sourceGemini')
                    : t('twin.sourceTemplate')}
                </span>
              </div>
              <p className="text-sm text-slate-800 leading-relaxed">{aiResult.explanation}</p>
              <ul className="list-disc pl-5 space-y-1 text-sm text-slate-700">
                {aiResult.actions.map((act, idx) => (
                  <li key={idx}>{act}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Open Dependency Rules */}
        <aside className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs text-slate-700">
          <h3 className="text-sm font-bold text-slate-900 inline-flex items-center gap-2">
            <Info className="w-4 h-4 text-navy-800" aria-hidden="true" />
            <span>{t('twin.rulesTitle')}</span>
          </h3>
          <ul className="space-y-2 list-disc pl-4 leading-relaxed">
            <li>{t('twin.rules.hazardRule')}</li>
            <li>{t('twin.rules.accessRule', { m: TWIN_CLOSED_ACCESS_METERS })}</li>
            <li>{t('twin.rules.powerRule', { m: TWIN_POWER_LOSS_METERS })}</li>
            <li>{t('twin.rules.waterRule', { m: TWIN_WATER_LOSS_METERS })}</li>
            <li>{t('twin.rules.nearestRule')}</li>
          </ul>
        </aside>
      </section>

      {/* Save & Side-by-Side Scenario Comparison (localStorage only) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900 inline-flex items-center gap-2">
            <Columns2 className="w-4 h-4 text-navy-800" aria-hidden="true" />
            <span>{t('twin.compareTitle')}</span>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={scenarioName}
              onChange={(e) => setScenarioName(e.target.value)}
              placeholder={t('twin.scenarioNamePlaceholder')}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-300 text-xs sm:text-sm"
            />
            <button
              type="button"
              onClick={handleSaveScenario}
              disabled={!hazard}
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold"
            >
              <BookmarkPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t('twin.saveScenario')}</span>
            </button>
          </div>
        </div>

        {savedScenarios.length === 0 ? (
          <p className="text-xs text-slate-500">{t('twin.noSavedScenarios')}</p>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2 text-xs">
              {savedScenarios.map((sc) => (
                <span
                  key={sc.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-800 font-medium"
                >
                  <span>{sc.name}</span>
                  <button
                    type="button"
                    onClick={() => handleDeleteScenario(sc.id)}
                    aria-label={t('twin.deleteScenario')}
                    className="text-slate-500 hover:text-red-700"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[{ label: 'A', val: compareAId, set: setCompareAId, item: compareA }, { label: 'B', val: compareBId, set: setCompareBId, item: compareB }].map(
                ({ label, val, set, item }) => (
                  <div
                    key={label}
                    className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3"
                  >
                    <select
                      value={val}
                      onChange={(e) => set(e.target.value)}
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-900"
                    >
                      <option value="">{t('twin.selectScenarioSlot', { slot: label })}</option>
                      {savedScenarios.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.city})
                        </option>
                      ))}
                    </select>

                    {item && (
                      <dl className="grid grid-cols-2 gap-y-2 gap-x-3 text-xs">
                        <dt className="text-slate-600">{t('twin.hazardType')}</dt>
                        <dd className="font-semibold text-slate-900 text-right">
                          {t(`simulator.scenarios.${item.hazard.type}`)} ({t(`simulator.severities.${item.hazard.severity}`)})
                        </dd>
                        <dt className="text-slate-600">{t('twin.metrics.hospitalsAtRisk')}</dt>
                        <dd className="font-bold text-red-800 text-right tabular-nums">
                          {item.summary.hospitalsAtRisk}
                        </dd>
                        <dt className="text-slate-600">{t('twin.metrics.sheltersAtRisk')}</dt>
                        <dd className="font-bold text-red-800 text-right tabular-nums">
                          {item.summary.sheltersAtRisk}
                        </dd>
                        <dt className="text-slate-600">{t('twin.metrics.accessReduced')}</dt>
                        <dd className="font-bold text-amber-800 text-right tabular-nums">
                          {item.summary.facilitiesAccessReduced}
                        </dd>
                        <dt className="text-slate-600">{t('twin.metrics.powerWaterRisk')}</dt>
                        <dd className="font-bold text-indigo-800 text-right tabular-nums">
                          {item.summary.facilitiesPowerRisk} / {item.summary.facilitiesWaterRisk}
                        </dd>
                        <dt className="text-slate-600">{t('twin.nearestHospital')}</dt>
                        <dd className="font-medium text-emerald-800 text-right truncate">
                          {item.summary.nearestWorkingHospital ?? '—'}
                        </dd>
                        <dt className="text-slate-600">{t('twin.nearestShelter')}</dt>
                        <dd className="font-medium text-emerald-800 text-right truncate">
                          {item.summary.nearestWorkingShelter ?? '—'}
                        </dd>
                      </dl>
                    )}
                  </div>
                )
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
