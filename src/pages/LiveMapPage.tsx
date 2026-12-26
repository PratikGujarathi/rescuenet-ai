import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle,
  Loader2,
  MapPin,
  Package,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import {
  LiveSituationalMap,
  type LiveMapPin,
  type MapFocusTarget,
} from '../components/map/LiveSituationalMap';
import { useAuth } from '../contexts/AuthContext';
import { PRIORITY_LEVELS } from '../lib/priorities';
import {
  REQUEST_CATEGORIES,
  TRIAGE_PRIORITIES,
  type RequestCategory,
  type TriagePriority,
} from '../lib/scoring';
import {
  isEligibleForPublicPin,
  subscribePublicPins,
  type PublicPin,
  type PublicPinStatus,
} from '../lib/publicPinService';
import {
  getEffectivePriority,
  subscribeScopedRequests,
  type EmergencyRequest,
} from '../lib/requestService';
import {
  subscribeScopedResources,
  type ReliefResource,
} from '../lib/resourceService';
import {
  getCitiesByIndianState,
  getIndianCityCoords,
  getIndianStates,
  type LocationOption,
} from '../lib/indiaLocations';
import { searchIndiaLocation, type NominatimSearchResult } from '../lib/nominatim';

type CategoryFilter = 'all' | RequestCategory;
type PriorityFilter = 'all' | TriagePriority;
type StatusFilter = 'all' | PublicPinStatus;

export function LiveMapPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { profile } = useAuth();

  const isPrivileged = profile?.role === 'coordinator' || profile?.role === 'admin';

  const [publicPins, setPublicPins] = useState<PublicPin[]>([]);
  const [scopedRequests, setScopedRequests] = useState<EmergencyRequest[]>([]);
  const [resources, setResources] = useState<ReliefResource[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [showResources, setShowResources] = useState(false);

  // Filters
  const [states, setStates] = useState<LocationOption[]>([]);
  const [cities, setCities] = useState<LocationOption[]>([]);
  const [stateFilter, setStateFilter] = useState('');
  const [cityFilter, setCityFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  // Location search (manual submit only — no autocomplete)
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<NominatimSearchResult[]>([]);
  const [searchFeedbackKey, setSearchFeedbackKey] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<MapFocusTarget | null>(null);
  const focusTokenRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);

  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    let active = true;
    void getIndianStates()
      .then((list) => {
        if (active) {
          setStates(list);
        }
      })
      .catch(() => {
        // Non-blocking: filter still shows options present in loaded pins
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!stateFilter) {
      setCities([]);
      return;
    }
    const matchedState = states.find((s) => s.label === stateFilter);
    if (!matchedState) {
      setCities([]);
      return;
    }
    let active = true;
    void getCitiesByIndianState(matchedState.value)
      .then((list) => {
        if (active) {
          setCities(list);
        }
      })
      .catch(() => {
        if (active) {
          setCities([]);
        }
      });
    return () => {
      active = false;
    };
  }, [stateFilter, states]);

  // Role-based real-time data subscriptions
  useEffect(() => {
    if (!profile) {
      return;
    }
    setLoading(true);
    setErrorKey(null);

    if (isPrivileged) {
      const unsubReq = subscribeScopedRequests(
        profile,
        (items) => {
          setScopedRequests(items);
          setLoading(false);
        },
        () => {
          setErrorKey('liveMap.loadError');
          setLoading(false);
        }
      );
      const unsubRes = subscribeScopedResources(
        profile,
        (items) => {
          setResources(items);
        },
        () => {
          // Non-blocking for map
        }
      );
      if (!unsubReq) {
        setScopedRequests([]);
        setLoading(false);
      }
      return () => {
        unsubReq?.();
        unsubRes?.();
      };
    }

    // Citizens ONLY subscribe to privacy-safe publicPins (never requests or resources)
    const unsubPins = subscribePublicPins(
      (items) => {
        setPublicPins(items);
        setLoading(false);
      },
      () => {
        setErrorKey('liveMap.loadError');
        setLoading(false);
      }
    );
    return () => {
      unsubPins();
    };
  }, [profile, isPrivileged]);

  // Center map when a city filter is selected
  useEffect(() => {
    if (!stateFilter || !cityFilter) {
      return;
    }
    const matchedState = states.find((s) => s.label === stateFilter);
    let active = true;
    void getIndianCityCoords(matchedState?.value ?? '', stateFilter, cityFilter).then((coords) => {
      if (!active || !coords) {
        return;
      }
      focusTokenRef.current += 1;
      setFocusTarget({
        lat: coords.lat,
        lng: coords.lng,
        zoom: 12,
        token: focusTokenRef.current,
      });
    });
    return () => {
      active = false;
    };
  }, [stateFilter, cityFilter, states]);

  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
    };
  }, []);

  const allPins = useMemo<LiveMapPin[]>(() => {
    if (isPrivileged) {
      return scopedRequests
        .filter((req) => isEligibleForPublicPin(req.status, req.updatedAt, nowMs))
        .map((req) => ({
          id: req.id,
          lat: req.lat,
          lng: req.lng,
          category: req.category,
          priority: getEffectivePriority(req, nowMs),
          status: req.status as PublicPinStatus,
          stateName: req.stateName,
          city: req.city,
          isExact: true,
          shortId: req.shortId,
          peopleCount: req.peopleCount,
        }));
    }

    return publicPins
      .filter((pin) => isEligibleForPublicPin(pin.status, pin.updatedAt, nowMs))
      .map((pin) => ({
        id: pin.id,
        lat: pin.lat,
        lng: pin.lng,
        category: pin.category,
        priority: pin.priority,
        status: pin.status,
        stateName: pin.stateName,
        city: pin.city,
        isExact: false,
      }));
  }, [isPrivileged, scopedRequests, publicPins, nowMs]);

  const filteredPins = useMemo(() => {
    return allPins.filter((pin) => {
      if (stateFilter && pin.stateName !== stateFilter) {
        return false;
      }
      if (cityFilter && pin.city !== cityFilter) {
        return false;
      }
      if (categoryFilter !== 'all' && pin.category !== categoryFilter) {
        return false;
      }
      if (priorityFilter !== 'all' && pin.priority !== priorityFilter) {
        return false;
      }
      if (statusFilter !== 'all' && pin.status !== statusFilter) {
        return false;
      }
      return true;
    });
  }, [allPins, stateFilter, cityFilter, categoryFilter, priorityFilter, statusFilter]);

  const filteredResources = useMemo(() => {
    if (!isPrivileged || !showResources) {
      return [];
    }
    return resources.filter((res) => {
      if (!res.active) {
        return false;
      }
      if (stateFilter && res.stateName !== stateFilter) {
        return false;
      }
      if (cityFilter && res.city !== cityFilter) {
        return false;
      }
      return true;
    });
  }, [isPrivileged, showResources, resources, stateFilter, cityFilter]);

  const cityOptions = useMemo(() => {
    const names = new Set<string>(cities.map((c) => c.label));
    for (const pin of allPins) {
      if (!stateFilter || pin.stateName === stateFilter) {
        if (pin.city) {
          names.add(pin.city);
        }
      }
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'en'));
  }, [cities, allPins, stateFilter]);

  const handleSearch = async () => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      setSearchFeedbackKey('mapSearch.emptyQuery');
      return;
    }

    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;

    setSearching(true);
    setSearchFeedbackKey(null);
    try {
      const results = await searchIndiaLocation({
        query: trimmed,
        city: cityFilter || undefined,
        state: stateFilter || undefined,
        language: i18n.language,
        signal: controller.signal,
      });
      setSearchResults(results);
      if (results.length === 0) {
        setSearchFeedbackKey('mapSearch.noResults');
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      setSearchResults([]);
      setSearchFeedbackKey('mapSearch.error');
    } finally {
      setSearching(false);
    }
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      void handleSearch();
    }
  };

  const handleSelectSearchResult = (item: NominatimSearchResult) => {
    focusTokenRef.current += 1;
    setFocusTarget({
      lat: item.lat,
      lng: item.lng,
      zoom: 14,
      token: focusTokenRef.current,
    });
    setSearchResults([]);
    setSearchFeedbackKey(null);
  };

  const handleClearFilters = () => {
    setStateFilter('');
    setCityFilter('');
    setCategoryFilter('all');
    setPriorityFilter('all');
    setStatusFilter('all');
  };

  const hasActiveFilters =
    Boolean(stateFilter) ||
    Boolean(cityFilter) ||
    categoryFilter !== 'all' ||
    priorityFilter !== 'all' ||
    statusFilter !== 'all';

  return (
    <div className="space-y-5">
      <PageHeader title={t('pages.liveMap.title')} subtitle={t('pages.liveMap.subtitle')} />

      {/* Role clarity strip */}
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm text-slate-700">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <MapPin className="w-4 h-4 text-navy-800 shrink-0" aria-hidden="true" />
          <span>
            {isPrivileged
              ? t('liveMap.exactModeNotice')
              : t('liveMap.publicModeNotice')}
          </span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span className="font-semibold text-slate-900 tabular-nums">
            {t('liveMap.pinCount', { count: filteredPins.length })}
          </span>
        </div>

        {isPrivileged && (
          <label className="inline-flex items-center gap-2 cursor-pointer select-none font-medium text-slate-800">
            <input
              type="checkbox"
              checked={showResources}
              onChange={(e) => setShowResources(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-navy-900 focus:ring-navy-800/30"
            />
            <Package className="w-4 h-4 text-navy-800 shrink-0" aria-hidden="true" />
            <span>{t('liveMap.showResourcesToggle')}</span>
          </label>
        )}
      </div>

      {/* Filters + Nominatim location search */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-5 space-y-1">
            <label htmlFor="live-map-search" className="block text-xs font-medium text-slate-700">
              {t('mapSearch.label')}
            </label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <input
                  id="live-map-search"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder={t('mapSearch.placeholder')}
                  className="w-full min-h-[40px] pl-3 pr-8 py-2 rounded-lg bg-white border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label={t('mapSearch.clear')}
                    onClick={() => {
                      setSearchQuery('');
                      setSearchResults([]);
                      setSearchFeedbackKey(null);
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                )}
              </div>
              <button
                type="button"
                disabled={searching}
                onClick={() => void handleSearch()}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs sm:text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {searching ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
                )}
                <span>{searching ? t('mapSearch.searching') : t('mapSearch.button')}</span>
              </button>
            </div>
            <p className="text-[11px] text-slate-500">{t('mapSearch.attribution')}</p>
          </div>

          <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5">
            <label className="block space-y-1 text-xs font-medium text-slate-700">
              <span>{t('location.stateLabel')}</span>
              <select
                value={stateFilter}
                onChange={(e) => {
                  setStateFilter(e.target.value);
                  setCityFilter('');
                }}
                className="w-full min-h-[40px] px-2 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
              >
                <option value="">{t('liveMap.allStates')}</option>
                {states.map((s) => (
                  <option key={s.value} value={s.label}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs font-medium text-slate-700">
              <span>{t('location.cityLabel')}</span>
              <select
                value={cityFilter}
                onChange={(e) => setCityFilter(e.target.value)}
                disabled={cityOptions.length === 0}
                className="w-full min-h-[40px] px-2 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 disabled:bg-slate-50 disabled:text-slate-400 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
              >
                <option value="">{t('liveMap.allCities')}</option>
                {cityOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs font-medium text-slate-700">
              <span>{t('coordinatorTriage.categoryFilter')}</span>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as CategoryFilter)}
                className="w-full min-h-[40px] px-2 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
              >
                <option value="all">{t('coordinatorTriage.allCategories')}</option>
                {REQUEST_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {t(`categories.${cat}`)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs font-medium text-slate-700">
              <span>{t('coordinatorTriage.priorityFilter')}</span>
              <select
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value as PriorityFilter)}
                className="w-full min-h-[40px] px-2 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
              >
                <option value="all">{t('coordinatorTriage.allPriorities')}</option>
                {TRIAGE_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {t(`priority.${p}`)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs font-medium text-slate-700">
              <span>{t('liveMap.statusFilter')}</span>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                className="w-full min-h-[40px] px-2 py-1.5 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-navy-800/30"
              >
                <option value="all">{t('admin.filterAll')}</option>
                <option value="pending">{t('requests.status.pending')}</option>
                <option value="assigned">{t('requests.status.assigned')}</option>
                <option value="resolved">{t('requests.status.resolved')}</option>
              </select>
            </label>
          </div>
        </div>

        {searchFeedbackKey && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            {t(searchFeedbackKey)}
          </p>
        )}

        {searchResults.length > 0 && (
          <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 bg-slate-50/70">
            <p className="px-3 py-1.5 text-[11px] font-semibold text-slate-500">
              {t('mapSearch.resultsLabel')}
            </p>
            {searchResults.map((item) => (
              <button
                key={item.placeId}
                type="button"
                onClick={() => handleSelectSearchResult(item)}
                className="w-full text-left px-3 py-2 hover:bg-white transition-colors text-xs text-slate-800 flex items-start gap-2"
              >
                <MapPin className="w-3.5 h-3.5 text-navy-800 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{item.displayName}</span>
              </button>
            ))}
          </div>
        )}

        {hasActiveFilters && (
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={handleClearFilters}
              className="inline-flex items-center gap-1 text-xs font-medium text-navy-800 hover:underline"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t('liveMap.clearFilters')}</span>
            </button>
          </div>
        )}
      </div>

      {errorKey && (
        <div
          role="alert"
          className="flex items-center gap-2.5 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800"
        >
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" aria-hidden="true" />
          <span>{t(errorKey)}</span>
        </div>
      )}

      {/* Map card */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="relative">
          <LiveSituationalMap
            pins={filteredPins}
            resources={filteredResources}
            showResources={isPrivileged && showResources}
            focusTarget={focusTarget}
            onOpenRequestDetails={
              isPrivileged
                ? (requestId) => navigate(`/coordinator?request=${encodeURIComponent(requestId)}`)
                : undefined
            }
            ariaLabel={t('pages.liveMap.title')}
          />

          {loading && (
            <div className="absolute inset-0 bg-white/75 backdrop-blur-[1px] flex flex-col items-center justify-center gap-2 z-[400]">
              <Loader2 className="w-6 h-6 animate-spin text-navy-800" aria-hidden="true" />
              <p className="text-sm text-slate-700">{t('requests.loading')}</p>
            </div>
          )}

          {!loading && filteredPins.length === 0 && !errorKey && (
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 bg-white/95 border border-slate-200 rounded-xl shadow-md px-4 py-2.5 text-center z-[400] max-w-sm">
              <p className="text-xs font-semibold text-slate-900">
                {t('pages.liveMap.emptyTitle')}
              </p>
              <p className="text-[11px] text-slate-600 mt-0.5">
                {hasActiveFilters ? t('liveMap.emptyFiltered') : t('liveMap.emptyBody')}
              </p>
            </div>
          )}
        </div>

        {/* Legend with text labels */}
        <div className="px-5 py-4 bg-white border-t border-slate-200 flex flex-wrap items-center gap-x-5 gap-y-2">
          <span className="text-xs font-semibold text-slate-700">
            {t('pages.liveMap.legendTitle')}:
          </span>
          {PRIORITY_LEVELS.map((item) => {
            const Icon = item.icon;
            return (
              <span
                key={item.level}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700"
              >
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${item.swatchClass}`}
                  aria-hidden="true"
                />
                <Icon className={`w-3.5 h-3.5 shrink-0 ${item.iconClass}`} aria-hidden="true" />
                <span>{t(item.labelKey)}</span>
              </span>
            );
          })}
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
            <span className="w-2.5 h-2.5 rounded-full shrink-0 bg-slate-600" aria-hidden="true" />
            <span>{t('analysis.unanalysed')}</span>
          </span>
          {isPrivileged && showResources && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <span className="w-3 h-3 rounded-sm shrink-0 bg-navy-900 inline-flex items-center justify-center">
                <Package className="w-2 h-2 text-white" aria-hidden="true" />
              </span>
              <span>{t('liveMap.resourceLegend')}</span>
            </span>
          )}
          <span className="text-[11px] text-slate-500 ml-auto">
            {t('liveMap.resolved24hNote')}
          </span>
        </div>
      </div>
    </div>
  );
}
