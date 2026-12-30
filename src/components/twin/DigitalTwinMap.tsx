import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  ASSET_STATUS_HEX,
  type AssetStatus,
  type TwinAnalysisSummary,
  type TwinCoord,
  type TwinHazard,
  type TwinLayerVisibility,
  type TwinMapData,
} from '../../lib/digitalTwin';
import type { ReliefShelter } from '../../lib/shelterService';
import type { EmergencyRequest } from '../../lib/requestService';
import type { RoadReport } from '../../lib/roadReportService';

export type TwinClickMode = 'pick_area' | 'place_hazard' | 'close_road';

interface DigitalTwinMapProps {
  center: TwinCoord;
  selectedArea: TwinCoord | null;
  areaRadiusMeters: number;
  clickMode: TwinClickMode;
  mapData: TwinMapData | null;
  layers: TwinLayerVisibility;
  hazard: TwinHazard | null;
  closedLineIds: Set<string>;
  analysis: TwinAnalysisSummary;
  appShelters: ReliefShelter[];
  appRequests: EmergencyRequest[];
  appBlockedRoads: RoadReport[];
  onMapClick: (lat: number, lng: number) => void;
  onToggleClosedLine: (lineId: string) => void;
}

const HAZARD_COLORS: Record<TwinHazard['type'], string> = {
  flood: '#1D4ED8',
  fire: '#DC2626',
  building_collapse: '#7C2D12',
};

export function DigitalTwinMap({
  center,
  selectedArea,
  areaRadiusMeters,
  clickMode,
  mapData,
  layers,
  hazard,
  closedLineIds,
  analysis,
  appShelters,
  appRequests,
  appBlockedRoads,
  onMapClick,
  onToggleClosedLine,
}: DigitalTwinMapProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const groupRef = useRef<L.LayerGroup | null>(null);
  const clickHandlerRef = useRef(onMapClick);
  const toggleLineRef = useRef(onToggleClosedLine);
  const modeRef = useRef(clickMode);

  clickHandlerRef.current = onMapClick;
  toggleLineRef.current = onToggleClosedLine;
  modeRef.current = clickMode;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) {
      return;
    }

    const map = L.map(el, {
      center: [center.lat, center.lng],
      zoom: 14,
      scrollWheelZoom: false,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors | Overpass API',
      maxZoom: 19,
    }).addTo(map);

    map.on('click', (event: L.LeafletMouseEvent) => {
      if (modeRef.current === 'pick_area' || modeRef.current === 'place_hazard') {
        clickHandlerRef.current(
          Number(event.latlng.lat.toFixed(5)),
          Number(event.latlng.lng.toFixed(5))
        );
      }
    });

    groupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      groupRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (map) {
      map.setView([center.lat, center.lng], Math.max(13, map.getZoom()));
    }
  }, [center.lat, center.lng]);

  useEffect(() => {
    const group = groupRef.current;
    if (!group) {
      return;
    }
    group.clearLayers();

    // Selected OSM fetch area outline
    if (selectedArea) {
      L.circle([selectedArea.lat, selectedArea.lng], {
        radius: areaRadiusMeters,
        color: '#334155',
        weight: 1.5,
        dashArray: '6 4',
        fillColor: '#94A3B8',
        fillOpacity: 0.06,
        interactive: false,
      }).addTo(group);
    }

    // Hazard circle
    if (hazard) {
      const hc = HAZARD_COLORS[hazard.type];
      L.circle([hazard.lat, hazard.lng], {
        radius: hazard.radiusMeters,
        color: hc,
        weight: 2.5,
        fillColor: hc,
        fillOpacity: 0.24,
        interactive: false,
      }).addTo(group);
    }

    const bindSafePopup = (
      layer: L.Layer,
      titleText: string,
      lines: string[],
      toggleLineId?: string,
      isClosed?: boolean
    ) => {
      const popup = document.createElement('div');
      popup.style.fontFamily = 'inherit';
      popup.style.minWidth = '180px';

      const heading = document.createElement('div');
      heading.style.fontWeight = '700';
      heading.style.fontSize = '13px';
      heading.style.color = '#0F172A';
      heading.textContent = titleText;
      popup.appendChild(heading);

      for (const line of lines) {
        const p = document.createElement('div');
        p.style.fontSize = '12px';
        p.style.color = '#334155';
        p.style.marginTop = '2px';
        p.textContent = line;
        popup.appendChild(p);
      }

      if (toggleLineId) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = isClosed ? t('twin.map.reopenLine') : t('twin.map.closeLine');
        btn.style.marginTop = '8px';
        btn.style.padding = '4px 10px';
        btn.style.fontSize = '11px';
        btn.style.fontWeight = '700';
        btn.style.borderRadius = '6px';
        btn.style.border = isClosed ? '1px solid #059669' : '1px solid #DC2626';
        btn.style.backgroundColor = isClosed ? '#ECFDF5' : '#FEF2F2';
        btn.style.color = isClosed ? '#065F46' : '#991B1B';
        btn.style.cursor = 'pointer';
        btn.addEventListener('click', () => {
          toggleLineRef.current(toggleLineId);
        });
        popup.appendChild(btn);
      }

      layer.bindPopup(popup);
    };

    const getStatus = (id: string): AssetStatus => analysis.statusById[id] ?? 'operating';

    if (mapData) {
      // Buildings
      if (layers.buildings) {
        for (const b of mapData.layers.buildings) {
          if (b.coords.length >= 3) {
            L.polygon(
              b.coords.map((c) => [c.lat, c.lng] as L.LatLngTuple),
              {
                color: '#64748B',
                weight: 1,
                fillColor: '#CBD5E1',
                fillOpacity: 0.45,
                interactive: false,
              }
            ).addTo(group);
          }
        }
      }

      // Major roads
      if (layers.roads) {
        for (const r of mapData.layers.roads) {
          const isClosed = closedLineIds.has(r.id);
          const poly = L.polyline(
            r.coords.map((c) => [c.lat, c.lng] as L.LatLngTuple),
            {
              color: isClosed ? '#DC2626' : '#475569',
              weight: isClosed ? 5 : 3,
              dashArray: isClosed ? '8 6' : undefined,
              opacity: isClosed ? 0.95 : 0.75,
            }
          );
          bindSafePopup(
            poly,
            r.name,
            [isClosed ? t('twin.status.closed') : t('twin.layers.roads')],
            r.id,
            isClosed
          );
          poly.addTo(group);
        }
      }

      // Bridges
      if (layers.bridges) {
        for (const br of mapData.layers.bridges) {
          const isClosed = closedLineIds.has(br.id);
          const poly = L.polyline(
            br.coords.map((c) => [c.lat, c.lng] as L.LatLngTuple),
            {
              color: isClosed ? '#DC2626' : '#0284C7',
              weight: isClosed ? 6 : 5,
              dashArray: isClosed ? '6 5' : undefined,
              opacity: 0.95,
            }
          );
          bindSafePopup(
            poly,
            br.name,
            [isClosed ? t('twin.status.closed') : t('twin.layers.bridges')],
            br.id,
            isClosed
          );
          poly.addTo(group);
        }
      }

      const drawPointLayer = (
        items: Array<{ id: string; name: string; lat: number; lng: number }>,
        kindLabelKey: string,
        radius: number
      ) => {
        for (const item of items) {
          const st = getStatus(item.id);
          const color = ASSET_STATUS_HEX[st];
          const marker = L.circleMarker([item.lat, item.lng], {
            radius,
            color: '#FFFFFF',
            weight: 2,
            fillColor: color,
            fillOpacity: 0.95,
          });
          bindSafePopup(marker, item.name, [
            t(kindLabelKey),
            `${t('twin.statusLabel')}: ${t(`twin.status.${st}`)}`,
          ]);
          marker.addTo(group);
        }
      };

      if (layers.hospitals) drawPointLayer(mapData.layers.hospitals, 'twin.layers.hospitals', 8);
      if (layers.clinics) drawPointLayer(mapData.layers.clinics, 'twin.layers.clinics', 6);
      if (layers.schools) drawPointLayer(mapData.layers.schools, 'twin.layers.schools', 6);
      if (layers.police) drawPointLayer(mapData.layers.police, 'twin.layers.police', 7);
      if (layers.fireStations) drawPointLayer(mapData.layers.fireStations, 'twin.layers.fireStations', 7);
      if (layers.substations) drawPointLayer(mapData.layers.substations, 'twin.layers.substations', 7);
      if (layers.waterWorks) drawPointLayer(mapData.layers.waterWorks, 'twin.layers.waterWorks', 7);
    }

    // App shelters
    if (layers.appShelters) {
      for (const s of appShelters) {
        if (!s.active || !Number.isFinite(s.lat) || !Number.isFinite(s.lng)) continue;
        const st = getStatus(`shelter-${s.id}`);
        const marker = L.circleMarker([s.lat, s.lng], {
          radius: 8,
          color: '#0F172A',
          weight: 2,
          fillColor: ASSET_STATUS_HEX[st],
          fillOpacity: 0.95,
        });
        bindSafePopup(marker, s.name, [
          t('twin.layers.appShelters'),
          `${t('twin.statusLabel')}: ${t(`twin.status.${st}`)}`,
          `${s.occupied}/${s.capacity}`,
        ]);
        marker.addTo(group);
      }
    }

    // App open requests
    if (layers.appRequests) {
      for (const req of appRequests) {
        if (
          req.status === 'resolved' ||
          req.status === 'cancelled' ||
          !Number.isFinite(req.lat) ||
          !Number.isFinite(req.lng)
        ) {
          continue;
        }
        const marker = L.circleMarker([req.lat, req.lng], {
          radius: 5,
          color: '#FFFFFF',
          weight: 1.5,
          fillColor: '#7C3AED',
          fillOpacity: 0.9,
        });
        bindSafePopup(marker, req.landmark || t('twin.layers.appRequests'), [
          t('twin.layers.appRequests'),
          `${req.peopleCount} people`,
        ]);
        marker.addTo(group);
      }
    }

    // App blocked roads
    if (layers.appBlockedRoads) {
      for (const road of appBlockedRoads) {
        if (road.status === 'cleared' || !Number.isFinite(road.lat) || !Number.isFinite(road.lng)) {
          continue;
        }
        const marker = L.circleMarker([road.lat, road.lng], {
          radius: 6,
          color: '#7F1D1D',
          weight: 2,
          fillColor: '#EF4444',
          fillOpacity: 0.95,
        });
        bindSafePopup(marker, road.area || t('twin.layers.appBlockedRoads'), [
          t('twin.layers.appBlockedRoads'),
        ]);
        marker.addTo(group);
      }
    }
  }, [
    selectedArea,
    areaRadiusMeters,
    mapData,
    layers,
    hazard,
    closedLineIds,
    analysis,
    appShelters,
    appRequests,
    appBlockedRoads,
    t,
  ]);

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-slate-900">
          {t(`twin.clickModes.${clickMode}`)}
        </span>
        <div className="flex flex-wrap items-center gap-3 text-slate-700">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" aria-hidden="true" />
            <span>{t('twin.status.operating')}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-600" aria-hidden="true" />
            <span>{t('twin.status.access_reduced')}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-red-600" aria-hidden="true" />
            <span>{t('twin.status.at_risk')}</span>
          </span>
        </div>
      </div>

      <div
        ref={containerRef}
        className={`w-full h-[380px] sm:h-[460px] z-0 ${
          clickMode === 'close_road' ? 'cursor-pointer' : 'cursor-crosshair'
        }`}
        aria-label={t('twin.title')}
      />

      <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2">
        <span>© OpenStreetMap contributors · Overpass API</span>
        {mapData?.cached && (
          <span className="font-medium text-emerald-700">{t('twin.cachedBadge')}</span>
        )}
      </div>
    </div>
  );
}
