import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Loader2, MapPin, Search, X } from 'lucide-react';
import { getIndianCityCoords } from '../../lib/indiaLocations';
import {
  reverseGeocodeArea,
  searchIndiaLocation,
  type NominatimSearchResult,
} from '../../lib/nominatim';

interface Coordinates {
  lat: number;
  lng: number;
}

interface LeafletPinMapProps {
  value: Coordinates | null;
  onChange?: (coords: Coordinates) => void;
  interactive?: boolean;
  heightClass?: string;
  ariaLabel?: string;
  searchCity?: string;
  searchState?: string;
  searchStateCode?: string;
  enableSearch?: boolean;
  onPlaceNameResolved?: (areaName: string, source: 'search' | 'reverse') => void;
  onReverseLookupStateChange?: (loading: boolean) => void;
}

const INDIA_CENTER: [number, number] = [22.5937, 78.9629];
const INDIA_DEFAULT_ZOOM = 5;
const CITY_ZOOM = 12;
const PIN_ZOOM = 15;
const SEARCH_SELECT_ZOOM = 16;
const REVERSE_DEBOUNCE_MS = 450;

function createPinIcon(): L.DivIcon {
  return L.divIcon({
    className: '',
    html: `<div style="width:28px;height:28px;display:flex;align-items:center;justify-content:center;transform:translate(-50%,-92%);">
      <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="#DC2626" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="filter:drop-shadow(0 2px 4px rgba(15,23,42,0.35));">
        <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/>
        <circle cx="12" cy="10" r="3" fill="#FFFFFF" stroke="none"/>
      </svg>
    </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

export function LeafletPinMap({
  value,
  onChange,
  interactive = true,
  heightClass = 'h-72 sm:h-80',
  ariaLabel = 'Map',
  searchCity = '',
  searchState = '',
  searchStateCode = '',
  enableSearch,
  onPlaceNameResolved,
  onReverseLookupStateChange,
}: LeafletPinMapProps) {
  const { t, i18n } = useTranslation();
  const searchInputId = useId();
  const showSearch = enableSearch ?? interactive;

  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const onChangeRef = useRef(onChange);
  const onPlaceResolvedRef = useRef(onPlaceNameResolved);
  const onReverseStateRef = useRef(onReverseLookupStateChange);
  const langRef = useRef(i18n.language);
  const hasInitializedCityRef = useRef(false);
  const lastCityKeyRef = useRef('');
  const searchAbortRef = useRef<AbortController | null>(null);
  const reverseAbortRef = useRef<AbortController | null>(null);
  const reverseTimerRef = useRef<number | null>(null);

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<NominatimSearchResult[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchMessageKey, setSearchMessageKey] = useState<string | null>(null);

  onChangeRef.current = onChange;
  onPlaceResolvedRef.current = onPlaceNameResolved;
  onReverseStateRef.current = onReverseLookupStateChange;
  langRef.current = i18n.language;

  const cancelPendingReverse = () => {
    if (reverseTimerRef.current !== null) {
      window.clearTimeout(reverseTimerRef.current);
      reverseTimerRef.current = null;
    }
    reverseAbortRef.current?.abort();
    reverseAbortRef.current = null;
    onReverseStateRef.current?.(false);
  };

  const scheduleReverseGeocode = (coords: Coordinates) => {
    if (!onPlaceResolvedRef.current) {
      return;
    }
    cancelPendingReverse();
    onReverseStateRef.current?.(true);

    reverseTimerRef.current = window.setTimeout(() => {
      reverseTimerRef.current = null;
      const controller = new AbortController();
      reverseAbortRef.current = controller;

      void reverseGeocodeArea({
        lat: coords.lat,
        lng: coords.lng,
        language: langRef.current,
        signal: controller.signal,
      })
        .then((areaName) => {
          if (controller.signal.aborted) {
            return;
          }
          if (areaName) {
            onPlaceResolvedRef.current?.(areaName, 'reverse');
          }
        })
        .catch(() => {
          // Non-blocking: user can still type the area manually
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            onReverseStateRef.current?.(false);
          }
        });
    }, REVERSE_DEBOUNCE_MS);
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) {
      return;
    }

    const initialCenter: [number, number] = value ? [value.lat, value.lng] : INDIA_CENTER;
    const initialZoom = value ? PIN_ZOOM : INDIA_DEFAULT_ZOOM;

    const map = L.map(el, {
      center: initialCenter,
      zoom: initialZoom,
      scrollWheelZoom: interactive,
      dragging: true,
      zoomControl: true,
      attributionControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    if (interactive) {
      map.on('click', (event: L.LeafletMouseEvent) => {
        const coords = {
          lat: Number(event.latlng.lat.toFixed(6)),
          lng: Number(event.latlng.lng.toFixed(6)),
        };
        onChangeRef.current?.(coords);
        scheduleReverseGeocode(coords);
      });
    }

    mapRef.current = map;

    // Ensure tiles render accurately inside animated/flex containers
    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 120);

    return () => {
      window.clearTimeout(resizeTimer);
      searchAbortRef.current?.abort();
      cancelPendingReverse();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, [interactive]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }

    if (!value) {
      if (markerRef.current) {
        markerRef.current.remove();
        markerRef.current = null;
      }
      return;
    }

    const latLng: [number, number] = [value.lat, value.lng];

    if (!markerRef.current) {
      const marker = L.marker(latLng, {
        draggable: interactive,
        icon: createPinIcon(),
      }).addTo(map);

      if (interactive) {
        marker.on('dragend', () => {
          const pos = marker.getLatLng();
          const coords = {
            lat: Number(pos.lat.toFixed(6)),
            lng: Number(pos.lng.toFixed(6)),
          };
          onChangeRef.current?.(coords);
          scheduleReverseGeocode(coords);
        });
      }

      markerRef.current = marker;
      map.setView(latLng, Math.max(map.getZoom(), PIN_ZOOM), { animate: true });
    } else {
      const prev = markerRef.current.getLatLng();
      markerRef.current.setLatLng(latLng);
      const movedFar =
        Math.abs(prev.lat - value.lat) > 0.005 || Math.abs(prev.lng - value.lng) > 0.005;
      if (!interactive || movedFar) {
        map.setView(latLng, Math.max(map.getZoom(), PIN_ZOOM), { animate: true });
      }
    }
  }, [value, interactive]); // eslint-disable-line react-hooks/exhaustive-deps

  // Centre the map on the selected city (without overriding an existing pin on first mount)
  useEffect(() => {
    if (!interactive) {
      return;
    }
    const cleanCity = searchCity.trim();
    const cleanState = searchState.trim();
    const cityKey = `${searchStateCode.trim().toUpperCase()}|${cleanState.toLowerCase()}|${cleanCity.toLowerCase()}`;

    if (!cleanCity) {
      lastCityKeyRef.current = '';
      hasInitializedCityRef.current = true;
      return;
    }

    if (cityKey === lastCityKeyRef.current) {
      return;
    }

    const isFirstRun = !hasInitializedCityRef.current;
    hasInitializedCityRef.current = true;
    lastCityKeyRef.current = cityKey;

    if (isFirstRun && value) {
      return;
    }

    let cancelled = false;
    void getIndianCityCoords(searchStateCode, cleanState, cleanCity).then((coords) => {
      if (cancelled || !coords || !mapRef.current) {
        return;
      }
      mapRef.current.setView([coords.lat, coords.lng], CITY_ZOOM, { animate: true });
    });

    return () => {
      cancelled = true;
    };
  }, [interactive, searchCity, searchState, searchStateCode]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSearch = async () => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setHasSearched(false);
      setSearchMessageKey('mapSearch.emptyQuery');
      return;
    }

    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;

    setSearching(true);
    setSearchMessageKey(null);
    setHasSearched(false);

    try {
      const items = await searchIndiaLocation({
        query: trimmed,
        city: searchCity,
        state: searchState,
        language: i18n.language,
        signal: controller.signal,
      });
      if (controller.signal.aborted) {
        return;
      }
      setResults(items);
      setHasSearched(true);
      if (items.length === 0) {
        setSearchMessageKey('mapSearch.noResults');
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      setResults([]);
      setHasSearched(true);
      setSearchMessageKey('mapSearch.error');
    } finally {
      if (!controller.signal.aborted) {
        setSearching(false);
      }
    }
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      void handleSearch();
    }
  };

  const handleSelectResult = (item: NominatimSearchResult) => {
    cancelPendingReverse();
    const coords: Coordinates = { lat: item.lat, lng: item.lng };
    onChangeRef.current?.(coords);
    if (item.areaName) {
      onPlaceResolvedRef.current?.(item.areaName, 'search');
    }
    if (mapRef.current) {
      mapRef.current.setView([item.lat, item.lng], SEARCH_SELECT_ZOOM, { animate: true });
    }
    setResults([]);
    setHasSearched(false);
    setSearchMessageKey('mapSearch.movedToPin');
  };

  const handleClearSearch = () => {
    searchAbortRef.current?.abort();
    setQuery('');
    setResults([]);
    setHasSearched(false);
    setSearchMessageKey(null);
    setSearching(false);
  };

  return (
    <div className="space-y-2.5">
      {showSearch && (
        <div className="space-y-2">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1 min-w-0">
              <label htmlFor={searchInputId} className="sr-only">
                {t('mapSearch.label')}
              </label>
              <Search
                className="w-4 h-4 text-slate-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                id={searchInputId}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder={t('mapSearch.placeholder')}
                autoComplete="off"
                className="w-full min-h-[42px] pl-9 pr-9 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 hover:border-slate-400 focus:outline-none focus:border-navy-700 focus:ring-2 focus:ring-blue-100"
              />
              {query && (
                <button
                  type="button"
                  onClick={handleClearSearch}
                  aria-label={t('mapSearch.clear')}
                  className="w-7 h-7 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 absolute right-2 top-1/2 -translate-y-1/2"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              )}
            </div>
            <button
              type="button"
              disabled={searching}
              onClick={() => void handleSearch()}
              className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 py-2 text-sm font-semibold text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {searching ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <Search className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>{searching ? t('mapSearch.searching') : t('mapSearch.button')}</span>
            </button>
          </div>

          {results.length > 0 && (
            <ul
              aria-label={t('mapSearch.resultsLabel')}
              className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 shadow-sm overflow-hidden"
            >
              {results.map((item) => (
                <li key={item.placeId}>
                  <button
                    type="button"
                    onClick={() => handleSelectResult(item)}
                    className="w-full text-left px-3.5 py-2.5 hover:bg-slate-50 transition-colors flex items-start gap-2.5"
                  >
                    <MapPin
                      className="w-4 h-4 text-red-600 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-slate-900">
                        {item.shortName}
                      </span>
                      <span className="block text-xs text-slate-500 line-clamp-2">
                        {item.displayName}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {searchMessageKey && (
            <p
              className={`text-xs ${
                searchMessageKey === 'mapSearch.movedToPin'
                  ? 'text-emerald-700'
                  : 'text-amber-800'
              }`}
            >
              {t(searchMessageKey)}
            </p>
          )}

          {(hasSearched || results.length > 0) && (
            <p className="text-[11px] text-slate-500">{t('mapSearch.attribution')}</p>
          )}
        </div>
      )}

      <div
        ref={containerRef}
        role="region"
        aria-label={ariaLabel}
        className={`w-full ${heightClass} rounded-xl border border-slate-200 overflow-hidden bg-slate-100 z-0`}
      />
    </div>
  );
}
