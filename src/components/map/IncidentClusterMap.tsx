import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { EmergencyRequest } from '../../lib/requestService';
import type { TriagePriority } from '../../lib/scoring';
import { CLUSTER_RADIUS_METERS } from '../../lib/clustering';

interface IncidentClusterMapProps {
  anchor: EmergencyRequest;
  requests: EmergencyRequest[];
  priorities: Map<string, TriagePriority | null>;
  heightClass?: string;
  ariaLabel?: string;
  onSelectRequest?: (req: EmergencyRequest) => void;
}

const PRIORITY_COLORS: Record<TriagePriority | 'none', string> = {
  critical: '#DC2626',
  high: '#EA580C',
  medium: '#D97706',
  low: '#2563EB',
  none: '#475569',
};

function createRequestMarkerIcon(priority: TriagePriority | null): L.DivIcon {
  const color = PRIORITY_COLORS[priority ?? 'none'];
  return L.divIcon({
    className: '',
    html: `<div style="width:24px;height:24px;display:flex;align-items:center;justify-content:center;transform:translate(-50%,-88%);">
      <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="${color}" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="filter:drop-shadow(0 2px 3px rgba(15,23,42,0.35));">
        <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/>
        <circle cx="12" cy="10" r="3" fill="#FFFFFF" stroke="none"/>
      </svg>
    </div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

export function IncidentClusterMap({
  anchor,
  requests,
  priorities,
  heightClass = 'h-60',
  ariaLabel = 'Incident cluster map',
  onSelectRequest,
}: IncidentClusterMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const onSelectRef = useRef(onSelectRequest);

  onSelectRef.current = onSelectRequest;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) {
      return;
    }

    const map = L.map(el, {
      center: [anchor.lat, anchor.lng],
      zoom: 15,
      scrollWheelZoom: false,
      dragging: true,
      zoomControl: true,
      attributionControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 120);

    return () => {
      window.clearTimeout(timer);
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerGroupRef.current;
    if (!map || !layer) {
      return;
    }

    layer.clearLayers();

    // 500 m radius ring centered on the anchor request
    L.circle([anchor.lat, anchor.lng], {
      radius: CLUSTER_RADIUS_METERS,
      color: '#1E3A5F',
      weight: 1.5,
      dashArray: '4 4',
      fillColor: '#1E3A5F',
      fillOpacity: 0.08,
    }).addTo(layer);

    const bounds = L.latLngBounds([[anchor.lat, anchor.lng]]);

    for (const req of requests) {
      const priority = priorities.get(req.id) ?? null;
      const marker = L.marker([req.lat, req.lng], {
        icon: createRequestMarkerIcon(priority),
      });
      marker.bindTooltip(req.shortId, { direction: 'top', offset: [0, -18] });
      marker.on('click', () => {
        onSelectRef.current?.(req);
      });
      marker.addTo(layer);
      bounds.extend([req.lat, req.lng]);
    }

    if (requests.length > 1) {
      map.fitBounds(bounds.pad(0.25), { maxZoom: 16 });
    } else {
      map.setView([anchor.lat, anchor.lng], 15);
    }
  }, [anchor, requests, priorities]);

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={ariaLabel}
      className={`w-full ${heightClass} rounded-xl border border-slate-200 overflow-hidden bg-slate-100 z-0`}
    />
  );
}
