import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  BarChart3,
  Building2,
  Database,
  FlaskConical,
  Loader2,
  MapPin,
  Plus,
  Printer,
  RotateCcw,
  Sparkles,
  Trash2,
  Truck,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PageHeader } from '../components/PageHeader';
import { SimulatorMap } from '../components/simulator/SimulatorMap';
import { useAuth } from '../contexts/AuthContext';
import {
  getCitiesByIndianState,
  getIndianCityCoords,
  getIndianStates,
  type LocationOption,
} from '../lib/indiaLocations';
import {
  subscribeScopedRequests,
  type EmergencyRequest,
} from '../lib/requestService';
import {
  subscribeScopedResources,
  type ReliefResource,
} from '../lib/resourceService';
import {
  subscribeScopedShelters,
  type ReliefShelter,
} from '../lib/shelterService';
import {
  subscribeScopedRoadReports,
  type RoadReport,
} from '../lib/roadReportService';
import {
  buildBaselineFromLiveData,
  buildTemplateSimulationAnalysis,
  createDefaultSheltersForCity,
  createScenarioPresetAreas,
  emptyStockRecord,
  requestSimulationAnalysis,
  runDisasterSimulation,
  SIM_RESOURCE_TYPES,
  SIM_SCENARIO_TYPES,
  SIM_SEVERITIES,
  type BlockedRoadPin,
  type ScenarioSeverity,
  type ScenarioType,
  type SimAnalysisResult,
  type SimArea,
  type SimResourceType,
  type SimShelter,
  type SimStockDepot,
  type SimulationInput,
} from '../lib/simulator';

const DEFAULT_CENTER = { lat: 21.1702, lng: 72.8311 }; // Surat fallback center

function readOnce<T>(
  subscribe: (onData: (items: T[]) => void, onError: () => void) => (() => void) | null
): Promise<T[]> {
  return new Promise((resolve) => {
    let settled = false;
    let unsub: (() => void) | null = null;
    const finish = (items: T[]) => {
      if (settled) {
        return;
      }
      settled = true;
      if (unsub) {
        unsub();
      }
      resolve(items);
    };
    const timer = window.setTimeout(() => finish([]), 6000);
    unsub = subscribe(
      (items) => {
        window.clearTimeout(timer);
        finish(items);
      },
      () => {
        window.clearTimeout(timer);
        finish([]);
      }
    );
  });
}

export function SimulatorPage() {
  const { t, i18n } = useTranslation();
  const { user, profile } = useAuth();

  const [states, setStates] = useState<LocationOption[]>([]);
  const [cities, setCities] = useState<LocationOption[]>([]);
  const [stateCode, setStateCode] = useState('GJ');
  const [stateName, setStateName] = useState('Gujarat');
  const [city, setCity] = useState('Surat');
  const [center, setCenter] = useState<{ lat: number; lng: number }>(DEFAULT_CENTER);

  const [scenario, setScenario] = useState<ScenarioType>('flood');
  const [severity, setSeverity] = useState<ScenarioSeverity>('moderate');

  const [areas, setAreas] = useState<SimArea[]>([]);
  const [shelters, setShelters] = useState<SimShelter[]>([]);
  const [depots, setDepots] = useState<SimStockDepot[]>([]);
  const [blockedPins, setBlockedPins] = useState<BlockedRoadPin[]>([]);
  const [isSampleData, setIsSampleData] = useState(false);

  const [loadingBaseline, setLoadingBaseline] = useState(false);
  const [baselineMessage, setBaselineMessage] = useState<string | null>(null);

  const [aiLoading, setAiLoading] = useState(false);
  const [aiResult, setAiResult] = useState<SimAnalysisResult | null>(null);

  // Load Indian states
  useEffect(() => {
    void getIndianStates().then((opts) => {
      setStates(opts);
      const gj = opts.find((o) => o.value === 'GJ');
      if (gj) {
        setStateCode(gj.value);
        setStateName(gj.label);
      }
    });
  }, []);

  // Load cities for selected state
  useEffect(() => {
    if (!stateCode) {
      setCities([]);
      return;
    }
    void getCitiesByIndianState(stateCode).then((opts) => {
      setCities(opts);
    });
  }, [stateCode]);

  // Clear AI analysis when scenario inputs change
  useEffect(() => {
    setAiResult(null);
  }, [scenario, severity, city, stateName, areas, shelters, depots, blockedPins, i18n.language]);

  const handleStateChange = (newCode: string) => {
    setStateCode(newCode);
    const match = states.find((s) => s.value === newCode);
    setStateName(match?.label ?? '');
    setCity('');
  };

  const handleCityChange = async (newCity: string) => {
    setCity(newCity);
    if (!newCity) {
      return;
    }
    const coords = await getIndianCityCoords(stateCode, stateName, newCity);
    if (coords) {
      setCenter(coords);
    }
  };

  const handleApplyPreset = (preset: ScenarioSeverity) => {
    setSeverity(preset);
    if (isSampleData) {
      setAreas(createScenarioPresetAreas(city || 'City', center, preset));
    }
    setBaselineMessage(null);
  };

  const handleUseSampleScenario = () => {
    const label = city.trim() || 'City';
    setAreas(createScenarioPresetAreas(label, center, severity));
    setShelters(createDefaultSheltersForCity(label, center));
    setDepots([
      {
        id: 'sample-depot-1',
        name: `${label} Sample Depot`,
        lat: center.lat,
        lng: center.lng,
        stock: {
          food_packets: 450,
          drinking_water: 450,
          medicine_kit: 90,
          volunteer_team: 14,
          rescue_boat: 8,
          ambulance: 10,
          search_rescue_team: 8,
          generator: 6,
        },
      },
    ]);
    setBlockedPins([]);
    setIsSampleData(true);
    setBaselineMessage(null);
  };

  const handleReset = () => {
    setScenario('flood');
    setSeverity('moderate');
    setAreas([]);
    setShelters([]);
    setDepots([]);
    setBlockedPins([]);
    setIsSampleData(false);
    setBaselineMessage(null);
    setAiResult(null);
  };

  // STRICTLY READ-ONLY baseline snapshot from Firestore into plain in-memory state
  const handleLoadCurrentData = async () => {
    if (!profile || !city.trim() || loadingBaseline) {
      return;
    }
    setLoadingBaseline(true);
    setBaselineMessage(null);
    try {
      const resolvedCoords =
        (await getIndianCityCoords(stateCode, stateName, city)) ?? center;
      setCenter(resolvedCoords);

      const [reqs, resList, shelterList, roadList] = await Promise.all([
        readOnce<EmergencyRequest>((onData, onErr) =>
          subscribeScopedRequests(profile, onData, onErr)
        ),
        readOnce<ReliefResource>((onData, onErr) =>
          subscribeScopedResources(profile, onData, onErr)
        ),
        readOnce<ReliefShelter>((onData, onErr) =>
          subscribeScopedShelters(profile, onData, onErr)
        ),
        readOnce<RoadReport>((onData, onErr) =>
          subscribeScopedRoadReports(profile, onData, onErr)
        ),
      ]);

      const baseline = buildBaselineFromLiveData({
        city,
        cityCenter: resolvedCoords,
        requests: reqs,
        resources: resList,
        shelters: shelterList,
        roadReports: roadList,
      });

      setAreas(baseline.areas);
      setShelters(baseline.shelters);
      setDepots(baseline.depots);
      setBlockedPins(baseline.blockedPins);
      setIsSampleData(false);
      setBaselineMessage(
        t('simulator.baselineLoaded', {
          city,
          requests: baseline.loadedCounts.requests,
          resources: baseline.loadedCounts.resources,
          shelters: baseline.loadedCounts.shelters,
          roads: baseline.loadedCounts.roads,
        })
      );
    } finally {
      setLoadingBaseline(false);
    }
  };

  const totalAffectedInput = useMemo(
    () => areas.reduce((sum, a) => sum + Math.max(0, Math.round(a.people || 0)), 0),
    [areas]
  );

  // Editing total population scales all areas proportionally (or assigns to first area)
  const handleTotalPeopleChange = (nextTotalRaw: number) => {
    const nextTotal = Math.max(0, Math.round(Number.isFinite(nextTotalRaw) ? nextTotalRaw : 0));
    setAreas((prev) => {
      if (prev.length === 0) {
        return [
          {
            id: `area-${Date.now()}`,
            name: `${city || 'City'} Central`,
            lat: center.lat,
            lng: center.lng,
            people: nextTotal,
          },
        ];
      }
      const currentSum = prev.reduce((s, a) => s + Math.max(0, a.people || 0), 0);
      if (currentSum <= 0) {
        const each = Math.floor(nextTotal / prev.length);
        const rem = nextTotal - each * prev.length;
        return prev.map((a, idx) => ({ ...a, people: each + (idx === 0 ? rem : 0) }));
      }
      let assigned = 0;
      return prev.map((a, idx) => {
        if (idx === prev.length - 1) {
          return { ...a, people: Math.max(0, nextTotal - assigned) };
        }
        const scaled = Math.round((Math.max(0, a.people) / currentSum) * nextTotal);
        assigned += scaled;
        return { ...a, people: scaled };
      });
    });
  };

  const handleAddArea = () => {
    const idx = areas.length + 1;
    setAreas((prev) => [
      ...prev,
      {
        id: `area-${Date.now()}-${idx}`,
        name: `${city || 'City'} Area ${idx}`,
        lat: Number((center.lat + (idx % 2 === 0 ? 0.015 : -0.015)).toFixed(5)),
        lng: Number((center.lng + (idx % 3 === 0 ? 0.018 : -0.012)).toFixed(5)),
        people: 50,
      },
    ]);
  };

  const handleAddShelter = () => {
    const idx = shelters.length + 1;
    setShelters((prev) => [
      ...prev,
      {
        id: `shelter-${Date.now()}-${idx}`,
        name: `${city || 'City'} Shelter ${idx}`,
        lat: Number((center.lat + (idx % 2 === 0 ? -0.01 : 0.012)).toFixed(5)),
        lng: Number((center.lng + (idx % 2 === 0 ? 0.012 : -0.01)).toFixed(5)),
        capacity: 150,
        occupied: 0,
      },
    ]);
  };

  const handleAddDepot = () => {
    const idx = depots.length + 1;
    setDepots((prev) => [
      ...prev,
      {
        id: `depot-${Date.now()}-${idx}`,
        name: `${city || 'City'} Depot ${idx}`,
        lat: Number((center.lat + (idx % 2 === 0 ? 0.018 : -0.018)).toFixed(5)),
        lng: Number((center.lng + (idx % 2 === 0 ? -0.015 : 0.015)).toFixed(5)),
        stock: emptyStockRecord(),
      },
    ]);
  };

  const handleAddBlockedPin = (lat: number, lng: number) => {
    setBlockedPins((prev) => [
      ...prev,
      {
        id: `pin-${Date.now()}-${prev.length + 1}`,
        lat,
        lng,
        label: t('simulator.map.pinLabel', { num: prev.length + 1 }),
      },
    ]);
  };

  const handleRemoveBlockedPin = (id: string) => {
    setBlockedPins((prev) => prev.filter((p) => p.id !== id));
  };

  const simInput: SimulationInput = useMemo(
    () => ({
      stateCode,
      stateName,
      city,
      scenario,
      severity,
      areas,
      shelters,
      depots,
      blockedPins,
    }),
    [stateCode, stateName, city, scenario, severity, areas, shelters, depots, blockedPins]
  );

  const result = useMemo(() => runDisasterSimulation(simInput), [simInput]);

  const chartData = useMemo(
    () =>
      result.resources.map((r) => ({
        name: t(`resources.types.${r.resourceType}`),
        available: r.available,
        need: r.need,
      })),
    [result.resources, t]
  );

  const handleAnalyzeWithAi = useCallback(async () => {
    if (aiLoading) {
      return;
    }
    setAiLoading(true);
    try {
      if (!user) {
        setAiResult({
          analysis: buildTemplateSimulationAnalysis(result, simInput, t),
          source: 'template',
          errorCode: 'NO_AUTH',
        });
        return;
      }
      const idToken = await user.getIdToken();
      const resp = await requestSimulationAnalysis(idToken, i18n.language, simInput, result);
      if (resp.ok) {
        setAiResult({ analysis: resp.analysis, source: 'gemini' });
      } else {
        setAiResult({
          analysis: buildTemplateSimulationAnalysis(result, simInput, t),
          source: 'template',
          errorCode: resp.errorCode,
        });
      }
    } catch {
      setAiResult({
        analysis: buildTemplateSimulationAnalysis(result, simInput, t),
        source: 'template',
        errorCode: 'CLIENT_ERROR',
      });
    } finally {
      setAiLoading(false);
    }
  }, [aiLoading, user, i18n.language, result, simInput, t]);

  const generatedAtLabel = useMemo(
    () => new Date().toLocaleString(i18n.language),
    [i18n.language]
  );

  return (
    <div className="space-y-6">
      {/* Unmistakable SIMULATION Banner on EVERY screen & print */}
      <div
        role="alert"
        className="rounded-xl bg-purple-900 text-white px-5 py-4 border-2 border-purple-700 flex flex-wrap items-center justify-between gap-3 shadow-sm"
      >
        <div className="flex items-center gap-3">
          <FlaskConical className="w-7 h-7 shrink-0 text-purple-200" aria-hidden="true" />
          <div>
            <p className="text-lg sm:text-xl font-extrabold tracking-wide uppercase">
              {t('simulator.simulationBannerTitle')}
            </p>
            <p className="text-xs sm:text-sm text-purple-100">
              {t('simulator.simulationBannerSubtitle')}
            </p>
          </div>
        </div>
        <div className="text-xs text-purple-100 print:block hidden">
          {t('simulator.printMeta', {
            time: generatedAtLabel,
            scenario: t(`simulator.scenarios.${scenario}`),
            severity: t(`simulator.severities.${severity}`),
            location: [city, stateName].filter(Boolean).join(', ') || '—',
          })}
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden">
        <PageHeader title={t('simulator.title')} subtitle={t('simulator.subtitle')} />
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-sm font-semibold transition-colors whitespace-nowrap self-start sm:self-center"
        >
          <Printer className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{t('simulator.printReport')}</span>
        </button>
      </div>

      {/* SCENARIO SETUP */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900">{t('simulator.setupTitle')}</h2>
          <div className="flex flex-wrap items-center gap-2">
            {SIM_SEVERITIES.map((sev) => (
              <button
                key={sev}
                type="button"
                onClick={() => handleApplyPreset(sev)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  severity === sev
                    ? 'bg-purple-900 text-white border-purple-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                {t(`simulator.severities.${sev}`)}
              </button>
            ))}
            <button
              type="button"
              onClick={handleUseSampleScenario}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300"
            >
              <FlaskConical className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('simulator.useSampleScenario')}</span>
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('simulator.reset')}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <label className="space-y-1 text-xs font-medium text-slate-700">
            <span>{t('simulator.stateLabel')}</span>
            <select
              value={stateCode}
              onChange={(e) => handleStateChange(e.target.value)}
              className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900"
            >
              <option value="">{t('simulator.selectState')}</option>
              {states.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-xs font-medium text-slate-700">
            <span>{t('simulator.cityLabel')}</span>
            <select
              value={city}
              onChange={(e) => void handleCityChange(e.target.value)}
              className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900"
            >
              <option value="">{t('simulator.selectCity')}</option>
              {cities.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-xs font-medium text-slate-700">
            <span>{t('simulator.scenarioLabel')}</span>
            <select
              value={scenario}
              onChange={(e) => setScenario(e.target.value as ScenarioType)}
              className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900"
            >
              {SIM_SCENARIO_TYPES.map((type) => (
                <option key={type} value={type}>
                  {t(`simulator.scenarios.${type}`)}
                </option>
              ))}
            </select>
          </label>

          <div className="flex items-end">
            <button
              type="button"
              onClick={() => void handleLoadCurrentData()}
              disabled={!city || loadingBaseline}
              className="w-full inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 rounded-lg bg-navy-900 hover:bg-navy-800 disabled:opacity-60 text-white text-sm font-semibold transition-colors"
            >
              {loadingBaseline ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <Database className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>{t('simulator.loadCurrentData')}</span>
            </button>
          </div>
        </div>

        {baselineMessage && (
          <p className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2">
            {baselineMessage}
          </p>
        )}

        {isSampleData && (
          <p className="text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded-lg px-3.5 py-2">
            {t('simulator.sampleDataBadge')}
          </p>
        )}

        {areas.length === 0 && shelters.length === 0 && depots.length === 0 && (
          <div className="rounded-lg bg-slate-50 border border-dashed border-slate-300 px-4 py-5 text-center space-y-2">
            <p className="text-sm font-semibold text-slate-800">
              {t('simulator.emptyPrompt')}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => void handleLoadCurrentData()}
                disabled={!city || loadingBaseline}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-navy-900 hover:bg-navy-800 disabled:opacity-60 text-white text-xs font-semibold"
              >
                <Database className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('simulator.loadCurrentData')}</span>
              </button>
              <button
                type="button"
                onClick={handleUseSampleScenario}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-semibold"
              >
                <FlaskConical className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{t('simulator.useSampleScenario')}</span>
              </button>
            </div>
          </div>
        )}

        {/* Affected population total & per area */}
        <div className="border-t border-slate-200 pt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-sm font-semibold text-slate-900 inline-flex items-center gap-2">
                <span>{t('simulator.totalAffectedPeople')}:</span>
                <input
                  type="number"
                  min={0}
                  max={500000}
                  value={totalAffectedInput}
                  onChange={(e) => handleTotalPeopleChange(Number(e.target.value))}
                  className="w-28 min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 text-sm font-bold text-slate-900 tabular-nums"
                />
              </label>
            </div>
            <button
              type="button"
              onClick={handleAddArea}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('simulator.addArea')}</span>
            </button>
          </div>

          {areas.length === 0 ? (
            <p className="text-xs text-slate-500">{t('simulator.noAreasInput')}</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {areas.map((area) => (
                <div
                  key={area.id}
                  className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50/70"
                >
                  <input
                    type="text"
                    value={area.name}
                    onChange={(e) =>
                      setAreas((prev) =>
                        prev.map((a) => (a.id === area.id ? { ...a, name: e.target.value } : a))
                      )
                    }
                    aria-label={t('simulator.areaName')}
                    className="flex-1 min-w-0 min-h-[34px] px-2 py-1 rounded border border-slate-300 bg-white text-xs font-medium text-slate-900"
                  />
                  <input
                    type="number"
                    min={0}
                    max={200000}
                    value={area.people}
                    onChange={(e) =>
                      setAreas((prev) =>
                        prev.map((a) =>
                          a.id === area.id
                            ? { ...a, people: Math.max(0, Math.round(Number(e.target.value) || 0)) }
                            : a
                        )
                      )
                    }
                    aria-label={t('simulator.areaPeople')}
                    className="w-20 min-h-[34px] px-2 py-1 rounded border border-slate-300 bg-white text-xs font-bold text-slate-900 tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => setAreas((prev) => prev.filter((a) => a.id !== area.id))}
                    aria-label={t('simulator.remove')}
                    className="p-1.5 rounded text-slate-500 hover:text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Shelters */}
        <div className="border-t border-slate-200 pt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 inline-flex items-center gap-2">
              <Building2 className="w-4 h-4 text-emerald-700" aria-hidden="true" />
              <span>{t('simulator.sheltersInputTitle')}</span>
            </h3>
            <button
              type="button"
              onClick={handleAddShelter}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('simulator.addShelter')}</span>
            </button>
          </div>
          {shelters.length === 0 ? (
            <p className="text-xs text-slate-500">{t('simulator.noSheltersInput')}</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {shelters.map((s) => (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50/70"
                >
                  <input
                    type="text"
                    value={s.name}
                    onChange={(e) =>
                      setShelters((prev) =>
                        prev.map((x) => (x.id === s.id ? { ...x, name: e.target.value } : x))
                      )
                    }
                    className="flex-1 min-w-[120px] min-h-[34px] px-2 py-1 rounded border border-slate-300 bg-white text-xs font-medium text-slate-900"
                  />
                  <label className="text-[11px] text-slate-600 inline-flex items-center gap-1">
                    <span>{t('simulator.capShort')}</span>
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      value={s.capacity}
                      onChange={(e) =>
                        setShelters((prev) =>
                          prev.map((x) =>
                            x.id === s.id
                              ? { ...x, capacity: Math.max(0, Math.round(Number(e.target.value) || 0)) }
                              : x
                          )
                        )
                      }
                      className="w-16 min-h-[32px] px-1.5 py-0.5 rounded border border-slate-300 bg-white text-xs font-bold tabular-nums"
                    />
                  </label>
                  <label className="text-[11px] text-slate-600 inline-flex items-center gap-1">
                    <span>{t('simulator.occShort')}</span>
                    <input
                      type="number"
                      min={0}
                      max={s.capacity}
                      value={s.occupied}
                      onChange={(e) =>
                        setShelters((prev) =>
                          prev.map((x) =>
                            x.id === s.id
                              ? { ...x, occupied: Math.max(0, Math.round(Number(e.target.value) || 0)) }
                              : x
                          )
                        )
                      }
                      className="w-16 min-h-[32px] px-1.5 py-0.5 rounded border border-slate-300 bg-white text-xs font-bold tabular-nums"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setShelters((prev) => prev.filter((x) => x.id !== s.id))}
                    aria-label={t('simulator.remove')}
                    className="p-1.5 rounded text-slate-500 hover:text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Supplies / Depots stock */}
        <div className="border-t border-slate-200 pt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 inline-flex items-center gap-2">
              <Truck className="w-4 h-4 text-navy-800" aria-hidden="true" />
              <span>{t('simulator.depotsInputTitle')}</span>
            </h3>
            <button
              type="button"
              onClick={handleAddDepot}
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t('simulator.addDepot')}</span>
            </button>
          </div>

          {depots.length === 0 ? (
            <p className="text-xs text-slate-500">{t('simulator.noDepotsInput')}</p>
          ) : (
            <div className="space-y-3">
              {depots.map((depot) => (
                <div
                  key={depot.id}
                  className="p-3 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2.5"
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={depot.name}
                      onChange={(e) =>
                        setDepots((prev) =>
                          prev.map((d) => (d.id === depot.id ? { ...d, name: e.target.value } : d))
                        )
                      }
                      className="flex-1 min-w-0 min-h-[34px] px-2.5 py-1 rounded border border-slate-300 bg-white text-xs font-semibold text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => setDepots((prev) => prev.filter((d) => d.id !== depot.id))}
                      aria-label={t('simulator.remove')}
                      className="p-1.5 rounded text-slate-500 hover:text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {SIM_RESOURCE_TYPES.map((rt: SimResourceType) => (
                    <label key={rt} className="space-y-0.5 text-[11px] text-slate-700">
                      <span className="block truncate">{t(`resources.types.${rt}`)}</span>
                      <input
                        type="number"
                        min={0}
                        max={500000}
                        value={depot.stock[rt]}
                        onChange={(e) =>
                          setDepots((prev) =>
                            prev.map((d) =>
                              d.id === depot.id
                                ? {
                                    ...d,
                                    stock: {
                                      ...d.stock,
                                      [rt]: Math.max(0, Math.round(Number(e.target.value) || 0)),
                                    },
                                  }
                                : d
                            )
                          )
                        }
                        className="w-full min-h-[32px] px-2 py-1 rounded border border-slate-300 bg-white text-xs font-bold text-slate-900 tabular-nums"
                      />
                    </label>
                  ))}
                </div>
              </div>
            ))}
            </div>
          )}
        </div>
      </section>

      {/* Interactive Blocked Roads Map */}
      <div className="space-y-2">
        <SimulatorMap
          center={center}
          areas={areas}
          shelters={shelters}
          depots={depots}
          blockedPins={blockedPins}
          onAddBlockedPin={handleAddBlockedPin}
          onRemoveBlockedPin={handleRemoveBlockedPin}
        />
        {blockedPins.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-red-800">
              {t('simulator.map.pinsCount', { count: blockedPins.length })}:
            </span>
            {blockedPins.map((pin) => (
              <span
                key={pin.id}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-red-50 border border-red-200 text-red-900 font-medium"
              >
                <span>{pin.label}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveBlockedPin(pin.id)}
                  className="text-red-700 hover:text-red-950 font-bold print:hidden"
                  aria-label={t('simulator.map.removePin')}
                >
                  ×
                </button>
              </span>
            ))}
            <button
              type="button"
              onClick={() => setBlockedPins([])}
              className="text-red-700 hover:underline font-semibold print:hidden"
            >
              {t('simulator.map.clearPins')}
            </button>
          </div>
        )}
      </div>

      {/* RESULTS SUMMARY CARDS */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-600">{t('simulator.metrics.affected')}</p>
          <p className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
            {result.totalAffectedPeople}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-600">{t('simulator.metrics.shortages')}</p>
          <p
            className={`mt-1.5 text-2xl font-bold tabular-nums ${
              result.shortageCount > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {result.shortageCount}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-600">
            {t('simulator.metrics.withoutShelter')}
          </p>
          <p
            className={`mt-1.5 text-2xl font-bold tabular-nums ${
              result.peopleWithoutPlace > 0 ? 'text-red-700' : 'text-emerald-700'
            }`}
          >
            {result.peopleWithoutPlace}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-600">
            {t('simulator.metrics.blockedRoutes')}
          </p>
          <p
            className={`mt-1.5 text-2xl font-bold tabular-nums ${
              result.blockedTransfersCount > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {result.blockedTransfersCount}
          </p>
        </div>
      </section>

      {/* AI Analysis Panel */}
      <section className="bg-white border border-purple-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 inline-flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-purple-800" aria-hidden="true" />
              <span>{t('simulator.aiTitle')}</span>
            </h2>
            <p className="text-xs text-slate-600">{t('simulator.aiSubtitle')}</p>
          </div>

          <button
            type="button"
            onClick={() => void handleAnalyzeWithAi()}
            disabled={aiLoading}
            className="inline-flex items-center gap-2 min-h-[38px] px-4 py-2 rounded-lg bg-purple-900 hover:bg-purple-800 disabled:opacity-60 text-white text-sm font-semibold transition-colors print:hidden"
          >
            {aiLoading ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            <span>
              {aiLoading ? t('simulator.aiLoading') : t('simulator.analyzeWithAi')}
            </span>
          </button>
        </div>

        {aiResult && (
          <div className="p-4 rounded-lg bg-purple-50/70 border border-purple-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wide text-purple-900">
                {t('simulator.simulationBannerTitle')}
              </span>
              <span className="text-xs font-medium px-2 py-0.5 rounded bg-white border border-purple-200 text-purple-900">
                {aiResult.source === 'gemini'
                  ? t('simulator.sourceGemini')
                  : t('simulator.sourceTemplate')}
              </span>
            </div>
            <p className="text-sm text-slate-900 leading-relaxed">
              {aiResult.analysis.explanation}
            </p>
            <ul className="list-disc pl-5 space-y-1 text-sm text-slate-800">
              {aiResult.analysis.actions.map((action, idx) => (
                <li key={idx}>{action}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* BEFORE / AFTER COMPARISON CHART */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900 inline-flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-navy-800" aria-hidden="true" />
            <span>{t('simulator.chartTitle')}</span>
          </h2>
          <span className="text-xs font-semibold text-purple-800">
            {t('simulator.simulationBannerTitle')}
          </span>
        </div>

        <div className="w-full h-[290px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 8, right: 16, left: 0, bottom: 28 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis
                dataKey="name"
                tick={{ fontSize: 11, fill: '#334155' }}
                angle={-18}
                textAnchor="end"
                interval={0}
              />
              <YAxis tick={{ fontSize: 11, fill: '#334155' }} />
              <Tooltip />
              <Legend verticalAlign="top" height={28} />
              <Bar
                dataKey="available"
                name={t('simulator.chartAvailable')}
                fill="#0F766E"
                radius={[4, 4, 0, 0]}
              />
              <Bar
                dataKey="need"
                name={t('simulator.chartNeed')}
                fill="#B91C1C"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* 1. Insufficient Resources */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900">
            {t('simulator.resourcesTitle')}
          </h2>
          <span className="text-xs text-slate-500">{t('simulator.formulaNote')}</span>
        </div>
        <div className="md:hidden divide-y divide-slate-200">
          {result.resources.map((row) => (
            <div key={row.resourceType} className="p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900">
                  {t(`resources.types.${row.resourceType}`)}
                </span>
                <span
                  className={`inline-block px-2 py-0.5 rounded text-xs font-bold border ${
                    row.level === 'shortage'
                      ? 'bg-red-50 text-red-800 border-red-200'
                      : row.level === 'low'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  }`}
                >
                  {t(`shortage.levels.${row.level}`)}
                </span>
              </div>
              <dl className="grid grid-cols-3 gap-2 text-xs">
                <div>
                  <dt className="text-slate-500">{t('simulator.colNeed')}</dt>
                  <dd className="font-semibold tabular-nums text-slate-900">{row.need}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t('simulator.colAvailable')}</dt>
                  <dd className="font-semibold tabular-nums text-slate-900">{row.available}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t('simulator.colGap')}</dt>
                  <dd className="font-bold tabular-nums text-red-700">
                    {row.gap > 0 ? row.gap : '—'}
                  </dd>
                </div>
              </dl>
            </div>
          ))}
        </div>
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-4 font-semibold">{t('simulator.colResource')}</th>
                <th className="py-2.5 px-4 font-semibold text-right">{t('simulator.colNeed')}</th>
                <th className="py-2.5 px-4 font-semibold text-right">
                  {t('simulator.colAvailable')}
                </th>
                <th className="py-2.5 px-4 font-semibold text-right">{t('simulator.colGap')}</th>
                <th className="py-2.5 px-4 font-semibold">{t('simulator.colStatus')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {result.resources.map((row) => (
                <tr key={row.resourceType}>
                  <td className="py-2.5 px-4 font-medium text-slate-900">
                    {t(`resources.types.${row.resourceType}`)}
                  </td>
                  <td className="py-2.5 px-4 text-right tabular-nums">{row.need}</td>
                  <td className="py-2.5 px-4 text-right tabular-nums">{row.available}</td>
                  <td className="py-2.5 px-4 text-right font-bold tabular-nums text-red-700">
                    {row.gap > 0 ? row.gap : '—'}
                  </td>
                  <td className="py-2.5 px-4">
                    <span
                      className={`inline-block px-2 py-0.5 rounded text-xs font-bold border ${
                        row.level === 'shortage'
                          ? 'bg-red-50 text-red-800 border-red-200'
                          : row.level === 'low'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      }`}
                    >
                      {t(`shortage.levels.${row.level}`)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 2. Shelters likely to overcrowd */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900">
            {t('simulator.sheltersResultTitle')}
          </h2>
          <span className="text-xs text-slate-600">
            {t('simulator.evacAssumption', {
              pct: Math.round(result.evacRatio * 100),
              displaced: result.totalDisplacedPeople,
            })}
          </span>
        </div>

        {result.peopleWithoutPlace > 0 && (
          <div className="mx-5 mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs sm:text-sm font-semibold text-red-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              {t('simulator.unplacedBanner', { count: result.peopleWithoutPlace })}
            </span>
          </div>
        )}

        <div className="md:hidden divide-y divide-slate-200 mt-2">
          {result.shelters.map((s) => (
            <div key={s.id} className="p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900">{s.name}</span>
                <span
                  className={`inline-block px-2 py-0.5 rounded text-xs font-bold border shrink-0 ${
                    s.overcrowded
                      ? 'bg-red-50 text-red-800 border-red-200'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  }`}
                >
                  {s.overcrowded ? t('simulator.shelterOvercrowded') : t('simulator.shelterOk')}
                </span>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                <div>
                  <dt className="text-slate-500">{t('simulator.colBefore')}</dt>
                  <dd className="font-semibold tabular-nums">{s.beforeOccupancyPct}%</dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t('simulator.colAdded')}</dt>
                  <dd className="font-semibold tabular-nums">+{s.addedPeople}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t('simulator.colAfter')}</dt>
                  <dd className="font-bold tabular-nums">
                    {s.afterOccupancyPct}% ({s.afterOccupied}/{s.capacity})
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t('simulator.colFreeLeft')}</dt>
                  <dd className="font-semibold tabular-nums">{s.freeRemaining}</dd>
                </div>
              </dl>
            </div>
          ))}
          {result.shelters.length === 0 && (
            <p className="py-6 px-4 text-center text-sm text-slate-500">
              {t('simulator.noSheltersInput')}
            </p>
          )}
        </div>
        <div className="hidden md:block overflow-x-auto mt-2">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-4 font-semibold">{t('simulator.colShelter')}</th>
                <th className="py-2.5 px-4 font-semibold text-right">{t('simulator.colBefore')}</th>
                <th className="py-2.5 px-4 font-semibold text-right">{t('simulator.colAdded')}</th>
                <th className="py-2.5 px-4 font-semibold text-right">{t('simulator.colAfter')}</th>
                <th className="py-2.5 px-4 font-semibold text-right">{t('simulator.colFreeLeft')}</th>
                <th className="py-2.5 px-4 font-semibold">{t('simulator.colStatus')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {result.shelters.map((s) => (
                <tr key={s.id}>
                  <td className="py-2.5 px-4 font-medium text-slate-900">{s.name}</td>
                  <td className="py-2.5 px-4 text-right tabular-nums">
                    {s.beforeOccupancyPct}%
                  </td>
                  <td className="py-2.5 px-4 text-right tabular-nums">+{s.addedPeople}</td>
                  <td className="py-2.5 px-4 text-right font-bold tabular-nums">
                    {s.afterOccupancyPct}% ({s.afterOccupied}/{s.capacity})
                  </td>
                  <td className="py-2.5 px-4 text-right tabular-nums">{s.freeRemaining}</td>
                  <td className="py-2.5 px-4">
                    <span
                      className={`inline-block px-2 py-0.5 rounded text-xs font-bold border ${
                        s.overcrowded
                          ? 'bg-red-50 text-red-800 border-red-200'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      }`}
                    >
                      {s.overcrowded
                        ? t('simulator.shelterOvercrowded')
                        : t('simulator.shelterOk')}
                    </span>
                  </td>
                </tr>
              ))}
              {result.shelters.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 px-4 text-center text-slate-500">
                    {t('simulator.noSheltersInput')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. Priority areas ranked with reasons */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900 inline-flex items-center gap-2">
            <MapPin className="w-4 h-4 text-navy-800" aria-hidden="true" />
            <span>{t('simulator.priorityAreasTitle')}</span>
          </h2>
        </div>
        <div className="divide-y divide-slate-200">
          {result.priorityAreas.map((area, idx) => (
            <div
              key={area.id}
              className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-900">
                  #{idx + 1} {area.name}{' '}
                  <span className="font-normal text-slate-500 tabular-nums">
                    ({t('simulator.peopleCount', { count: area.people })})
                  </span>
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {area.reasons.map((reason) => (
                    <span
                      key={reason}
                      className="text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200"
                    >
                      {t(`simulator.reasons.${reason}`)}
                    </span>
                  ))}
                </div>
              </div>
              <span className="text-sm font-bold text-navy-900 tabular-nums shrink-0">
                {area.score}/100
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* 4. Redistribution plan */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">
            {t('simulator.redistributionTitle')}
          </h2>
        </div>
        <div className="md:hidden divide-y divide-slate-200">
          {result.transfers.map((tx) => (
            <div key={tx.id} className="p-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    {t(`resources.types.${tx.resourceType}`)} ×{' '}
                    <span className="tabular-nums">{tx.quantity}</span>
                  </p>
                  <p className="text-xs text-slate-600">
                    {tx.fromName} → {tx.toAreaName} ({tx.distanceKm} km)
                  </p>
                </div>
                {tx.routeMayBeBlocked ? (
                  <span className="inline-block px-2 py-0.5 rounded bg-red-50 text-red-800 border border-red-200 text-xs font-bold shrink-0">
                    {t('simulator.routeMayBeBlocked')}
                  </span>
                ) : (
                  <span className="inline-block px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-semibold shrink-0">
                    {t('simulator.routeClear')}
                  </span>
                )}
              </div>
            </div>
          ))}
          {result.transfers.length === 0 && (
            <p className="py-6 px-4 text-center text-sm text-slate-500">
              {t('simulator.noTransfers')}
            </p>
          )}
        </div>
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-slate-50 text-slate-700 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-4 font-semibold">{t('simulator.colResource')}</th>
                <th className="py-2.5 px-4 font-semibold text-right">{t('simulator.colQty')}</th>
                <th className="py-2.5 px-4 font-semibold">{t('simulator.colFrom')}</th>
                <th className="py-2.5 px-4 font-semibold">{t('simulator.colTo')}</th>
                <th className="py-2.5 px-4 font-semibold text-right">
                  {t('simulator.colDistance')}
                </th>
                <th className="py-2.5 px-4 font-semibold">{t('simulator.colRoute')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {result.transfers.map((tx) => (
                <tr key={tx.id}>
                  <td className="py-2.5 px-4 font-medium text-slate-900">
                    {t(`resources.types.${tx.resourceType}`)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-bold tabular-nums">{tx.quantity}</td>
                  <td className="py-2.5 px-4 text-slate-700">{tx.fromName}</td>
                  <td className="py-2.5 px-4 text-slate-700">{tx.toAreaName}</td>
                  <td className="py-2.5 px-4 text-right tabular-nums">{tx.distanceKm} km</td>
                  <td className="py-2.5 px-4">
                    {tx.routeMayBeBlocked ? (
                      <span className="inline-block px-2 py-0.5 rounded bg-red-50 text-red-800 border border-red-200 text-xs font-bold">
                        {t('simulator.routeMayBeBlocked')}
                      </span>
                    ) : (
                      <span className="inline-block px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-semibold">
                        {t('simulator.routeClear')}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {result.transfers.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 px-4 text-center text-slate-500">
                    {t('simulator.noTransfers')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <p className="text-center text-xs font-bold text-purple-900 pb-4 uppercase tracking-wide">
        {t('simulator.simulationBannerTitle')} — {t('simulator.simulationBannerSubtitle')}
      </p>
    </div>
  );
}
