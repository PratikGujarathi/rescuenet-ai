import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  formatShelterLocation,
  getAvailablePlaces,
  getShelterWaterStatus,
  isShelterFull,
  type ReliefShelter,
} from '../../lib/shelterService';
import type { RoadReport } from '../../lib/roadReportService';
import type { RouteCoord } from '../../lib/routeService';

interface SheltersRouteMapProps {
  shelters: ReliefShelter[];
  roadReports: RoadReport[];
  origin: RouteCoord | null;
  selectedShelterId: string | null;
  routeCoords: Array<[number, number]> | null; // GeoJSON [lng, lat][]
  pickOriginMode?: boolean;
  onOriginChange?: (coords: RouteCoord) => void;
  onSelectShelter?: (shelter: ReliefShelter) => void;
  heightClass?: string;
  ariaLabel?: string;
}

const INDIA_CENTER: [number, number] = [22.5937, 78.9629];
const INDIA_DEFAULT_ZOOM = 5;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createShelterIcon(shelter: ReliefShelter, isSelected: boolean): L.DivIcon {
  const full = isShelterFull(shelter);
  const bg = full ? '#64748B' : shelter.type === 'medical_post' ? '#2563EB' : '#059669';
  const size = isSelected ? 34 : 28;
  const ring = isSelected ? '0 0 0 4px rgba(15,23,42,0.28), 0 3px 8px rgba(15,23,42,0.35)' : '0 2px 5px rgba(15,23,42,0.3)';
  const glyph =
    shelter.type === 'medical_post'
      ? `<path d="M12 6v12M6 12h12" stroke="#FFFFFF" stroke-width="2.6" stroke-linecap="round"/>`
      : `<path d="M3 12l9-7 9 7v8a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" fill="none" stroke="#FFFFFF" stroke-width="2.1" stroke-linejoin="round"/>`;

  return L.divIcon({
    className: '',
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${bg};border:2.5px solid #FFFFFF;display:flex;align-items:center;justify-content:center;box-shadow:${ring};transform:translate(-50%,-50%);cursor:pointer;">
      <svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(size * 0.56)}" height="${Math.round(size * 0.56)}" viewBox="0 0 24 24">${glyph}</svg>
    </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function createRoadReportIcon(report: RoadReport): L.DivIcon {
  const isVerified = report.status === 'verified';
  const bg = isVerified ? '#DC2626' : '#D97706';
  const borderStyle = isVerified ? '2px solid #FFFFFF' : '2px dashed #FFFFFF';
  return L.divIcon({
    className: '',
    html: `<div style="width:26px;height:26px;border-radius:6px;background:${bg};border:${borderStyle};display:flex;align-items:center;justify-content:center;box-shadow:0 2px 5px rgba(15,23,42,0.3);transform:translate(-50%,-50%);">
      <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 9v4M12 17h.01"/>
        <path d="m10.29 3.86-8.6 14.9A1 1 0 0 0 2.55 20h18.9a1 1 0 0 0 .86-1.24l-8.6-14.9a1 1 0 0 0-1.42 0Z"/>
      </svg>
    </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function createOriginIcon(): L.DivIcon {
  return L.divIcon({
    className: '',
    html: `<div style="width:22px;height:22px;border-radius:9999px;background:#0F172A;border:3px solid #FFFFFF;box-shadow:0 0 0 3px rgba(14,165,233,0.45), 0 2px 6px rgba(15,23,42,0.4);transform:translate(-50%,-50%);"></div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

export function SheltersRouteMap({
  shelters,
  roadReports,
  origin,
  selectedShelterId,
  routeCoords,
  pickOriginMode = false,
  onOriginChange,
  onSelectShelter,
  heightClass = 'h-[440px] sm:h-[520px]',
  ariaLabel = 'Shelters and safe routes map',
}: SheltersRouteMapProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const sheltersLayerRef = useRef<L.LayerGroup | null>(null);
  const roadsLayerRef = useRef<L.LayerGroup | null>(null);
  const originLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const pickModeRef = useRef(pickOriginMode);
  const onOriginChangeRef = useRef(onOriginChange);
  const onSelectShelterRef = useRef(onSelectShelter);
  const lastFitKeyRef = useRef('');

  pickModeRef.current = pickOriginMode;
  onOriginChangeRef.current = onOriginChange;
  onSelectShelterRef.current = onSelectShelter;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) {
      return;
    }

    const map = L.map(el, {
      center: INDIA_CENTER,
      zoom: INDIA_DEFAULT_ZOOM,
      scrollWheelZoom: false,
      dragging: true,
      zoomControl: true,
      attributionControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    routeLayerRef.current = L.layerGroup().addTo(map);
    roadsLayerRef.current = L.layerGroup().addTo(map);
    sheltersLayerRef.current = L.layerGroup().addTo(map);
    originLayerRef.current = L.layerGroup().addTo(map);

    map.on('click', (event: L.LeafletMouseEvent) => {
      if (pickModeRef.current && onOriginChangeRef.current) {
        onOriginChangeRef.current({
          lat: Number(event.latlng.lat.toFixed(6)),
          lng: Number(event.latlng.lng.toFixed(6)),
        });
      }
    });

    mapRef.current = map;

    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 120);

    return () => {
      window.clearTimeout(timer);
      map.remove();
      mapRef.current = null;
      sheltersLayerRef.current = null;
      roadsLayerRef.current = null;
      originLayerRef.current = null;
      routeLayerRef.current = null;
    };
  }, []);

  // Update cursor cue when picking origin on map
  useEffect(() => {
    const el = containerRef.current;
    if (!el) {
      return;
    }
    el.style.cursor = pickOriginMode ? 'crosshair' : '';
  }, [pickOriginMode]);

  // Render shelters
  useEffect(() => {
    const layer = sheltersLayerRef.current;
    if (!layer) {
      return;
    }
    layer.clearLayers();

    for (const shelter of shelters) {
      const isSelected = shelter.id === selectedShelterId;
      const available = getAvailablePlaces(shelter);
      const full = isShelterFull(shelter);
      const waterStatus = getShelterWaterStatus(shelter);
      const waterLineColor =
        waterStatus === 'low' ? '#B45309' : waterStatus === 'ok' ? '#0369A1' : '#64748B';
      const waterLineText =
        waterStatus === 'no_data'
          ? `${t('shelters.waterLabelShort')}: ${t('shelters.waterNoData')}`
          : waterStatus === 'low'
            ? `${t('shelters.lowWaterBadge')} (${t('shelters.waterSummary', {
                available: shelter.waterAvailable!.toLocaleString(),
                needed: shelter.waterNeededPerDay!.toLocaleString(),
              })})`
            : `${t('shelters.waterLabelShort')}: ${t('shelters.waterSummary', {
                available: shelter.waterAvailable!.toLocaleString(),
                needed: shelter.waterNeededPerDay!.toLocaleString(),
              })}`;
      const marker = L.marker([shelter.lat, shelter.lng], {
        icon: createShelterIcon(shelter, isSelected),
        zIndexOffset: isSelected ? 300 : 100,
      });

      const popupHtml = `
        <div style="min-width:190px;font-family:inherit;line-height:1.4;">
          <div style="font-weight:700;color:#0F172A;font-size:13px;">${escapeHtml(shelter.name)}</div>
          <div style="font-size:11px;color:#475569;margin-top:2px;">
            ${escapeHtml(t(`shelters.types.${shelter.type}`))} · ${escapeHtml(formatShelterLocation(shelter))}
          </div>
          <div style="font-size:12px;margin-top:6px;font-weight:600;color:${full ? '#B91C1C' : '#047857'};">
            ${
              full
                ? escapeHtml(t('shelters.fullBadge'))
                : escapeHtml(t('shelters.availableCount', { available, capacity: shelter.capacity }))
            }
          </div>
          <div style="font-size:11px;margin-top:3px;font-weight:${waterStatus === 'low' ? '700' : '500'};color:${waterLineColor};">
            ${escapeHtml(waterLineText)}
          </div>
          <button
            type="button"
            data-shelter-id="${escapeHtml(shelter.id)}"
            style="margin-top:8px;width:100%;padding:6px 10px;border-radius:6px;border:0;background:#0F172A;color:#FFFFFF;font-size:12px;font-weight:600;cursor:pointer;"
          >
            ${escapeHtml(t('route.getSafeRoute'))}
          </button>
        </div>
      `;

      marker.bindPopup(popupHtml);
      marker.on('popupopen', (e) => {
        const popupEl = e.popup.getElement();
        const btn = popupEl?.querySelector<HTMLButtonElement>(`button[data-shelter-id="${CSS.escape(shelter.id)}"]`);
        if (btn) {
          btn.onclick = () => {
            onSelectShelterRef.current?.(shelter);
            marker.closePopup();
          };
        }
      });

      marker.addTo(layer);
    }
  }, [shelters, selectedShelterId, t]);

  // Render active blocked road reports (reported = Unverified, verified = Verified)
  useEffect(() => {
    const layer = roadsLayerRef.current;
    if (!layer) {
      return;
    }
    layer.clearLayers();

    for (const report of roadReports) {
      if (report.status === 'cleared') {
        continue;
      }
      const isVerified = report.status === 'verified';
      const statusLabel = isVerified
        ? t('roadReports.status.verified')
        : t('roadReports.status.reported');
      const badgeColor = isVerified ? '#B91C1C' : '#B45309';
      const badgeBg = isVerified ? '#FEF2F2' : '#FFFBEB';

      const marker = L.marker([report.lat, report.lng], {
        icon: createRoadReportIcon(report),
        zIndexOffset: isVerified ? 220 : 180,
      });

      const loc = report.area ? `${report.area}, ${report.city}` : `${report.city}, ${report.stateName}`;
      marker.bindPopup(`
        <div style="min-width:180px;font-family:inherit;line-height:1.4;">
          <div style="display:inline-block;padding:2px 6px;border-radius:4px;font-size:11px;font-weight:700;color:${badgeColor};background:${badgeBg};border:1px solid ${badgeColor}33;">
            ${escapeHtml(statusLabel)}
          </div>
          <div style="font-size:12px;color:#0F172A;margin-top:5px;">${escapeHtml(report.description)}</div>
          <div style="font-size:11px;color:#64748B;margin-top:3px;">${escapeHtml(loc)}</div>
        </div>
      `);
      marker.addTo(layer);
    }
  }, [roadReports, t]);

  // Render origin marker
  useEffect(() => {
    const layer = originLayerRef.current;
    if (!layer) {
      return;
    }
    layer.clearLayers();

    if (!origin) {
      return;
    }

    const marker = L.marker([origin.lat, origin.lng], {
      icon: createOriginIcon(),
      draggable: Boolean(onOriginChange),
      zIndexOffset: 400,
    });
    marker.bindTooltip(t('route.originLabel'), { direction: 'top', offset: [0, -14] });
    if (onOriginChange) {
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        onOriginChangeRef.current?.({
          lat: Number(pos.lat.toFixed(6)),
          lng: Number(pos.lng.toFixed(6)),
        });
      });
    }
    marker.addTo(layer);
  }, [origin, onOriginChange, t]);

  // Render route polyline (swap ORS GeoJSON [lng, lat] -> Leaflet [lat, lng])
  useEffect(() => {
    const layer = routeLayerRef.current;
    const map = mapRef.current;
    if (!layer || !map) {
      return;
    }
    layer.clearLayers();

    if (!routeCoords || routeCoords.length < 2) {
      return;
    }

    const latLngs: [number, number][] = routeCoords.map(([lng, lat]) => [lat, lng]);
    const casing = L.polyline(latLngs, {
      color: '#0F172A',
      weight: 7,
      opacity: 0.35,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(layer);
    L.polyline(latLngs, {
      color: '#0284C7',
      weight: 4.5,
      opacity: 0.95,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(layer);

    const bounds = casing.getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [44, 44], maxZoom: 16 });
    }
  }, [routeCoords]);

  // Auto-fit bounds when shelters/origin set changes (avoid jumping during route display)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || (routeCoords && routeCoords.length >= 2)) {
      return;
    }
    const pts: [number, number][] = [];
    for (const s of shelters) {
      pts.push([s.lat, s.lng]);
    }
    if (origin) {
      pts.push([origin.lat, origin.lng]);
    }
    const key = `${shelters.map((s) => s.id).join(',')}|${origin ? `${origin.lat.toFixed(3)},${origin.lng.toFixed(3)}` : ''}`;
    if (pts.length === 0 || key === lastFitKeyRef.current) {
      return;
    }
    lastFitKeyRef.current = key;
    if (pts.length === 1) {
      map.setView(pts[0], 13, { animate: true });
    } else {
      const bounds = L.latLngBounds(pts);
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14 });
      }
    }
  }, [shelters, origin, routeCoords]);

  return (
    <div className="space-y-2.5">
      <div
        ref={containerRef}
        role="region"
        aria-label={ariaLabel}
        className={`w-full ${heightClass} rounded-xl border border-slate-200 overflow-hidden bg-slate-100 z-0`}
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600 px-1">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-full bg-emerald-600 border border-white shadow-sm shrink-0" />
          <span>{t('shelters.types.relief_camp')}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-full bg-blue-600 border border-white shadow-sm shrink-0" />
          <span>{t('shelters.types.medical_post')}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-full bg-slate-500 border border-white shadow-sm shrink-0" />
          <span>{t('shelters.fullBadge')}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-sm bg-red-600 shrink-0" />
          <span>{t('roadReports.legendVerified')}</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-sm bg-amber-600 border border-dashed border-white shrink-0" />
          <span>{t('roadReports.legendUnverified')}</span>
        </span>
        {origin && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-full bg-slate-900 border-2 border-sky-400 shrink-0" />
            <span>{t('route.originLabel')}</span>
          </span>
        )}
      </div>
    </div>
  );
}
