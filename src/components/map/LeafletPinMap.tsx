import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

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
}

const INDIA_CENTER: [number, number] = [22.5937, 78.9629];
const INDIA_DEFAULT_ZOOM = 5;
const PIN_ZOOM = 15;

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
}: LeafletPinMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const onChangeRef = useRef(onChange);

  onChangeRef.current = onChange;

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
        onChangeRef.current?.({
          lat: Number(event.latlng.lat.toFixed(6)),
          lng: Number(event.latlng.lng.toFixed(6)),
        });
      });
    }

    mapRef.current = map;

    // Ensure tiles render accurately inside animated/flex containers
    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 120);

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, [interactive]);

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
          onChangeRef.current?.({
            lat: Number(pos.lat.toFixed(6)),
            lng: Number(pos.lng.toFixed(6)),
          });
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
  }, [value, interactive]);

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={ariaLabel}
      className={`w-full ${heightClass} rounded-xl border border-slate-200 overflow-hidden bg-slate-100 z-0`}
    />
  );
}
