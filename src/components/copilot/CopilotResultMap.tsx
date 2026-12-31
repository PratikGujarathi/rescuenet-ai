import { useEffect, useRef } from 'react';
import L from 'leaflet';
import type { CopilotMapMarker } from '../../lib/copilot';

interface CopilotResultMapProps {
  markers: CopilotMapMarker[];
  emptyLabel: string;
}

const MARKER_COLORS: Record<CopilotMapMarker['kind'], string> = {
  request: '#DC2626',
  resource: '#059669',
  shelter: '#2563EB',
  road: '#D97706',
};

const PRIORITY_COLORS: Record<string, string> = {
  critical: '#DC2626',
  high: '#EA580C',
  medium: '#D97706',
  low: '#2563EB',
};

export function CopilotResultMap({ markers, emptyLabel }: CopilotResultMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) {
      return;
    }
    const map = L.map(containerRef.current, {
      center: [21.1702, 72.8311],
      zoom: 12,
      zoomControl: true,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    const layer = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerRef.current = layer;

    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) {
      return;
    }
    layer.clearLayers();

    if (markers.length === 0) {
      return;
    }

    const bounds: L.LatLngExpression[] = [];
    for (const marker of markers) {
      if (!Number.isFinite(marker.lat) || !Number.isFinite(marker.lng)) {
        continue;
      }
      const color =
        marker.kind === 'request' && marker.priority
          ? PRIORITY_COLORS[marker.priority] ?? MARKER_COLORS.request
          : MARKER_COLORS[marker.kind];

      const circle = L.circleMarker([marker.lat, marker.lng], {
        radius: 8,
        fillColor: color,
        color: '#FFFFFF',
        weight: 2,
        opacity: 1,
        fillOpacity: 0.9,
      });

      const popupEl = document.createElement('div');
      popupEl.className = 'text-xs leading-snug space-y-1 min-w-[160px]';
      const titleEl = document.createElement('div');
      titleEl.className = 'font-semibold text-slate-900';
      titleEl.textContent = marker.title;
      const subEl = document.createElement('div');
      subEl.className = 'text-slate-600';
      subEl.textContent = marker.subtitle;
      const linkEl = document.createElement('a');
      linkEl.href = marker.linkTo;
      linkEl.className = 'inline-block font-medium text-blue-700 underline';
      linkEl.textContent = 'Open record';
      popupEl.append(titleEl, subEl, linkEl);

      circle.bindPopup(popupEl);
      circle.addTo(layer);
      bounds.push([marker.lat, marker.lng]);
    }

    if (bounds.length === 1) {
      map.setView(bounds[0], 14);
    } else if (bounds.length > 1) {
      map.fitBounds(L.latLngBounds(bounds), { padding: [32, 32], maxZoom: 15 });
    }
  }, [markers]);

  if (markers.length === 0) {
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-600">
        {emptyLabel}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="h-[380px] w-full rounded-lg border border-slate-200 overflow-hidden z-0"
    />
  );
}
