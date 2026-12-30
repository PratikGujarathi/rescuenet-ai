import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type {
  BlockedRoadPin,
  SimArea,
  SimShelter,
  SimStockDepot,
} from '../../lib/simulator';

interface SimulatorMapProps {
  center: { lat: number; lng: number };
  areas: SimArea[];
  shelters: SimShelter[];
  depots: SimStockDepot[];
  blockedPins: BlockedRoadPin[];
  onAddBlockedPin: (lat: number, lng: number) => void;
  onRemoveBlockedPin: (id: string) => void;
}

export function SimulatorMap({
  center,
  areas,
  shelters,
  depots,
  blockedPins,
  onAddBlockedPin,
  onRemoveBlockedPin,
}: SimulatorMapProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const onAddRef = useRef(onAddBlockedPin);
  const onRemoveRef = useRef(onRemoveBlockedPin);

  onAddRef.current = onAddBlockedPin;
  onRemoveRef.current = onRemoveBlockedPin;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) {
      return;
    }

    const map = L.map(container, {
      center: [center.lat, center.lng],
      zoom: 12,
      scrollWheelZoom: false,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
    }).addTo(map);

    map.on('click', (event: L.LeafletMouseEvent) => {
      onAddRef.current(
        Number(event.latlng.lat.toFixed(5)),
        Number(event.latlng.lng.toFixed(5))
      );
    });

    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) {
      return;
    }
    map.setView([center.lat, center.lng], 12);
  }, [center.lat, center.lng]);

  useEffect(() => {
    const group = layerGroupRef.current;
    if (!group) {
      return;
    }
    group.clearLayers();

    // Affected areas
    for (const area of areas) {
      if (!Number.isFinite(area.lat) || !Number.isFinite(area.lng)) {
        continue;
      }
      const radius = Math.max(450, Math.min(2000, Math.sqrt(Math.max(1, area.people)) * 75));
      const circle = L.circle([area.lat, area.lng], {
        radius,
        color: '#D97706',
        weight: 2,
        fillColor: '#F59E0B',
        fillOpacity: 0.2,
      });

      const popup = document.createElement('div');
      const title = document.createElement('div');
      title.style.fontWeight = '700';
      title.textContent = area.name;
      const body = document.createElement('div');
      body.style.fontSize = '12px';
      body.textContent = t('simulator.map.areaPopup', { people: area.people });
      popup.appendChild(title);
      popup.appendChild(body);
      circle.bindPopup(popup);
      group.addLayer(circle);
    }

    // Shelters
    for (const shelter of shelters) {
      if (!Number.isFinite(shelter.lat) || !Number.isFinite(shelter.lng)) {
        continue;
      }
      const marker = L.circleMarker([shelter.lat, shelter.lng], {
        radius: 7,
        color: '#FFFFFF',
        weight: 2,
        fillColor: '#059669',
        fillOpacity: 0.95,
      });
      const popup = document.createElement('div');
      const title = document.createElement('div');
      title.style.fontWeight = '700';
      title.textContent = shelter.name;
      const body = document.createElement('div');
      body.style.fontSize = '12px';
      body.textContent = t('simulator.map.shelterPopup', {
        occupied: shelter.occupied,
        capacity: shelter.capacity,
      });
      popup.appendChild(title);
      popup.appendChild(body);
      marker.bindPopup(popup);
      group.addLayer(marker);
    }

    // Depots
    for (const depot of depots) {
      if (!Number.isFinite(depot.lat) || !Number.isFinite(depot.lng)) {
        continue;
      }
      const marker = L.circleMarker([depot.lat, depot.lng], {
        radius: 6,
        color: '#FFFFFF',
        weight: 2,
        fillColor: '#1E3A8A',
        fillOpacity: 0.95,
      });
      const popup = document.createElement('div');
      const title = document.createElement('div');
      title.style.fontWeight = '700';
      title.textContent = depot.name;
      const body = document.createElement('div');
      body.style.fontSize = '12px';
      body.textContent = t('simulator.map.depotPopup');
      popup.appendChild(title);
      popup.appendChild(body);
      marker.bindPopup(popup);
      group.addLayer(marker);
    }

    // Blocked road pins
    for (const pin of blockedPins) {
      if (!Number.isFinite(pin.lat) || !Number.isFinite(pin.lng)) {
        continue;
      }
      const marker = L.circleMarker([pin.lat, pin.lng], {
        radius: 9,
        color: '#7F1D1D',
        weight: 2,
        fillColor: '#DC2626',
        fillOpacity: 0.95,
      });

      const popup = document.createElement('div');
      const title = document.createElement('div');
      title.style.fontWeight = '700';
      title.style.color = '#991B1B';
      title.textContent = pin.label;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = t('simulator.map.removePin');
      btn.style.marginTop = '6px';
      btn.style.padding = '3px 8px';
      btn.style.fontSize = '11px';
      btn.style.fontWeight = '600';
      btn.style.borderRadius = '6px';
      btn.style.border = '1px solid #FCA5A5';
      btn.style.backgroundColor = '#FEF2F2';
      btn.style.color = '#991B1B';
      btn.style.cursor = 'pointer';
      btn.addEventListener('click', () => {
        onRemoveRef.current(pin.id);
      });

      popup.appendChild(title);
      popup.appendChild(btn);
      marker.bindPopup(popup);
      group.addLayer(marker);
    }
  }, [areas, shelters, depots, blockedPins, t]);

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            {t('simulator.map.title')}
          </h3>
          <p className="text-xs text-slate-600">{t('simulator.map.hint')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500" aria-hidden="true" />
            <span>{t('simulator.map.legendArea')}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" aria-hidden="true" />
            <span>{t('simulator.map.legendShelter')}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-blue-900" aria-hidden="true" />
            <span>{t('simulator.map.legendDepot')}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-red-600" aria-hidden="true" />
            <span>{t('simulator.map.legendBlocked')}</span>
          </span>
        </div>
      </div>

      <div
        ref={containerRef}
        className="w-full h-[320px] sm:h-[360px] z-0 cursor-crosshair"
        aria-label={t('simulator.map.title')}
      />
    </div>
  );
}
