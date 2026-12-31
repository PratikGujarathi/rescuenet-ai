import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { RequestCategory, TriagePriority } from '../../lib/scoring';
import type { PublicPinStatus } from '../../lib/publicPinService';
import { formatResourceLocation, type ReliefResource } from '../../lib/resourceService';
import { getResourceTypeHex } from '../../lib/domainIcons';

export interface LiveMapPin {
  id: string;
  lat: number;
  lng: number;
  category: RequestCategory | null;
  priority: TriagePriority | null;
  status: PublicPinStatus;
  stateName: string;
  city: string;
  isExact: boolean;
  shortId?: string;
  peopleCount?: number;
}

export interface MapFocusTarget {
  lat: number;
  lng: number;
  zoom: number;
  token: number;
}

interface LiveSituationalMapProps {
  pins: LiveMapPin[];
  resources?: ReliefResource[];
  showResources?: boolean;
  focusTarget?: MapFocusTarget | null;
  onOpenRequestDetails?: (requestId: string) => void;
  heightClass?: string;
  ariaLabel?: string;
}

const INDIA_CENTER: [number, number] = [22.5937, 78.9629];
const INDIA_DEFAULT_ZOOM = 5;
const CLUSTER_PIXEL_RADIUS = 44;

const PRIORITY_HEX: Record<TriagePriority, string> = {
  critical: '#DC2626',
  high: '#EA580C',
  medium: '#D97706',
  low: '#2563EB',
};

const RESOLVED_HEX = '#16A34A';
const UNANALYSED_HEX = '#475569';

const PRIORITY_RANK: Record<string, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  unanalysed: 1,
  resolved: 0,
};

function getPinColor(pin: LiveMapPin): string {
  if (pin.status === 'resolved') {
    return RESOLVED_HEX;
  }
  if (pin.priority) {
    return PRIORITY_HEX[pin.priority];
  }
  return UNANALYSED_HEX;
}

function getPinSeverityRank(pin: LiveMapPin): number {
  if (pin.status === 'resolved') {
    return PRIORITY_RANK.resolved;
  }
  return PRIORITY_RANK[pin.priority ?? 'unanalysed'] ?? 1;
}

function createSinglePinIcon(color: string, isExact: boolean): L.DivIcon {
  const ring = isExact ? '#FFFFFF' : 'rgba(255,255,255,0.92)';
  const size = isExact ? 22 : 20;
  const dash = isExact ? '' : 'border-style:dashed;';
  return L.divIcon({
    className: '',
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${color};border:2.5px solid ${ring};${dash}box-shadow:0 2px 6px rgba(15,23,42,0.35);transform:translate(-50%,-50%);"></div>`,
    iconSize: [size, size],
    iconAnchor: [0, 0],
    popupAnchor: [0, -10],
  });
}

function createClusterIcon(count: number, color: string): L.DivIcon {
  const size = count >= 20 ? 44 : count >= 10 ? 38 : 34;
  return L.divIcon({
    className: '',
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${color};color:#FFFFFF;border:3px solid #FFFFFF;box-shadow:0 3px 10px rgba(15,23,42,0.35);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:12px;font-variant-numeric:tabular-nums;transform:translate(-50%,-50%);">${count}</div>`,
    iconSize: [size, size],
    iconAnchor: [0, 0],
    popupAnchor: [0, -Math.round(size / 2)],
  });
}

function createResourceIcon(resourceType: string, isLowStock: boolean): L.DivIcon {
  const bg = getResourceTypeHex(resourceType);
  const border = isLowStock ? '2.5px solid #DC2626' : '2px solid #FFFFFF';
  return L.divIcon({
    className: '',
    html: `<div style="width:24px;height:24px;border-radius:6px;background:${bg};border:${border};box-shadow:0 2px 6px rgba(15,23,42,0.35);display:flex;align-items:center;justify-content:center;transform:translate(-50%,-50%);">
      <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <path d="m7.5 4.27 9 5.15"/>
        <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/>
        <path d="m3.3 7 8.7 5 8.7-5"/>
        <path d="M12 22V12"/>
      </svg>
    </div>`,
    iconSize: [24, 24],
    iconAnchor: [0, 0],
    popupAnchor: [0, -12],
  });
}

interface PinCluster {
  lat: number;
  lng: number;
  items: LiveMapPin[];
  color: string;
}

function clusterPinsByPixelDistance(map: L.Map, pins: LiveMapPin[]): PinCluster[] {
  const clusters: Array<{
    sumLat: number;
    sumLng: number;
    anchorPoint: L.Point;
    items: LiveMapPin[];
    topPin: LiveMapPin;
    topRank: number;
  }> = [];

  for (const pin of pins) {
    if (!Number.isFinite(pin.lat) || !Number.isFinite(pin.lng)) {
      continue;
    }
    const point = map.latLngToContainerPoint([pin.lat, pin.lng]);
    let matched: (typeof clusters)[number] | null = null;
    for (const c of clusters) {
      if (point.distanceTo(c.anchorPoint) <= CLUSTER_PIXEL_RADIUS) {
        matched = c;
        break;
      }
    }

    const rank = getPinSeverityRank(pin);
    if (matched) {
      matched.items.push(pin);
      matched.sumLat += pin.lat;
      matched.sumLng += pin.lng;
      if (rank > matched.topRank) {
        matched.topRank = rank;
        matched.topPin = pin;
      }
    } else {
      clusters.push({
        sumLat: pin.lat,
        sumLng: pin.lng,
        anchorPoint: point,
        items: [pin],
        topPin: pin,
        topRank: rank,
      });
    }
  }

  return clusters.map((c) => ({
    lat: c.sumLat / c.items.length,
    lng: c.sumLng / c.items.length,
    items: c.items,
    color: getPinColor(c.topPin),
  }));
}

export function LiveSituationalMap({
  pins,
  resources = [],
  showResources = false,
  focusTarget = null,
  onOpenRequestDetails,
  heightClass = 'h-[440px] sm:h-[520px]',
  ariaLabel = 'Live emergency map',
}: LiveSituationalMapProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const pinsLayerRef = useRef<L.LayerGroup | null>(null);
  const resourcesLayerRef = useRef<L.LayerGroup | null>(null);
  const hasAutoFittedRef = useRef(false);
  const onOpenRef = useRef(onOpenRequestDetails);
  const [zoomVersion, setZoomVersion] = useState(0);

  useEffect(() => {
    onOpenRef.current = onOpenRequestDetails;
  }, [onOpenRequestDetails]);

  // Initialize Leaflet map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) {
      return;
    }

    const map = L.map(el, {
      center: INDIA_CENTER,
      zoom: INDIA_DEFAULT_ZOOM,
      scrollWheelZoom: false,
      maxZoom: 18,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    pinsLayerRef.current = L.layerGroup().addTo(map);
    resourcesLayerRef.current = L.layerGroup().addTo(map);

    const handleViewChange = () => {
      setZoomVersion((v) => v + 1);
    };
    map.on('zoomend', handleViewChange);

    mapRef.current = map;
    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 150);

    return () => {
      window.clearTimeout(resizeTimer);
      map.off('zoomend', handleViewChange);
      map.remove();
      mapRef.current = null;
      pinsLayerRef.current = null;
      resourcesLayerRef.current = null;
    };
  }, []);

  // Auto-fit once when first pins load (unless user already jumped via search/city)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || hasAutoFittedRef.current || pins.length === 0) {
      return;
    }
    hasAutoFittedRef.current = true;
    const bounds = L.latLngBounds(pins.map((p) => [p.lat, p.lng] as [number, number]));
    if (bounds.isValid()) {
      map.fitBounds(bounds.pad(0.25), { maxZoom: 12 });
    }
  }, [pins]);

  // Handle explicit city selection or Nominatim search focus
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusTarget) {
      return;
    }
    hasAutoFittedRef.current = true;
    map.setView([focusTarget.lat, focusTarget.lng], focusTarget.zoom, { animate: true });
  }, [focusTarget]);

  // Build safe DOM popup for a single request/public pin
  const buildSinglePinPopup = (pin: LiveMapPin): HTMLElement => {
    const root = document.createElement('div');
    root.style.minWidth = '180px';
    root.style.fontFamily = 'inherit';
    root.style.fontSize = '12px';
    root.style.lineHeight = '1.45';
    root.style.color = '#0F172A';

    const title = document.createElement('div');
    title.style.fontWeight = '700';
    title.style.fontSize = '13px';
    title.style.marginBottom = '4px';
    title.textContent = pin.isExact && pin.shortId
      ? pin.shortId
      : pin.category
        ? t(`categories.${pin.category}`)
        : t('analysis.unanalysed');
    root.appendChild(title);

    const rows: Array<[string, string]> = [];
    if (pin.isExact && pin.shortId) {
      rows.push([
        t('liveMap.popupCategory'),
        pin.category ? t(`categories.${pin.category}`) : t('analysis.unanalysed'),
      ]);
    }
    rows.push([
      t('liveMap.popupPriority'),
      pin.priority ? t(`priority.${pin.priority}`) : t('analysis.unanalysed'),
    ]);
    rows.push([
      t('liveMap.popupStatus'),
      t(`requests.status.${pin.status}`),
    ]);
    if (pin.isExact && typeof pin.peopleCount === 'number') {
      rows.push([t('requestForm.peopleLabel'), String(pin.peopleCount)]);
    }
    if (pin.city || pin.stateName) {
      rows.push([t('liveMap.popupArea'), [pin.city, pin.stateName].filter(Boolean).join(', ')]);
    }

    for (const [label, value] of rows) {
      const row = document.createElement('div');
      row.style.marginTop = '2px';
      const strong = document.createElement('span');
      strong.style.color = '#475569';
      strong.textContent = `${label}: `;
      const val = document.createElement('span');
      val.style.fontWeight = '600';
      val.textContent = value;
      row.appendChild(strong);
      row.appendChild(val);
      root.appendChild(row);
    }

    if (!pin.isExact) {
      const note = document.createElement('div');
      note.style.marginTop = '6px';
      note.style.fontSize = '11px';
      note.style.color = '#64748B';
      note.textContent = t('liveMap.approximateNote');
      root.appendChild(note);
    } else if (onOpenRef.current) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = t('liveMap.viewDetails');
      btn.style.marginTop = '8px';
      btn.style.display = 'inline-flex';
      btn.style.alignItems = 'center';
      btn.style.justifyContent = 'center';
      btn.style.width = '100%';
      btn.style.padding = '6px 10px';
      btn.style.borderRadius = '6px';
      btn.style.border = 'none';
      btn.style.background = '#0F2540';
      btn.style.color = '#FFFFFF';
      btn.style.fontWeight = '600';
      btn.style.fontSize = '12px';
      btn.style.cursor = 'pointer';
      btn.addEventListener('click', () => {
        onOpenRef.current?.(pin.id);
      });
      root.appendChild(btn);
    }

    return root;
  };

  // Build safe DOM popup for a cluster that cannot zoom apart further (e.g., identical rounded coordinates)
  const buildClusterPopup = (cluster: PinCluster): HTMLElement => {
    const root = document.createElement('div');
    root.style.minWidth = '200px';
    root.style.maxHeight = '220px';
    root.style.overflowY = 'auto';
    root.style.fontFamily = 'inherit';
    root.style.fontSize = '12px';
    root.style.color = '#0F172A';

    const header = document.createElement('div');
    header.style.fontWeight = '700';
    header.style.marginBottom = '6px';
    header.textContent = t('liveMap.clusterCount', { count: cluster.items.length });
    root.appendChild(header);

    for (const item of cluster.items.slice(0, 12)) {
      const row = document.createElement('div');
      row.style.padding = '5px 0';
      row.style.borderTop = '1px solid #E2E8F0';
      row.style.display = 'flex';
      row.style.alignItems = 'center';
      row.style.justifyContent = 'space-between';
      row.style.gap = '8px';

      const info = document.createElement('div');
      const top = document.createElement('div');
      top.style.fontWeight = '600';
      top.textContent = item.isExact && item.shortId
        ? item.shortId
        : item.category
          ? t(`categories.${item.category}`)
          : t('analysis.unanalysed');
      const sub = document.createElement('div');
      sub.style.fontSize = '11px';
      sub.style.color = '#475569';
      sub.textContent = [
        item.priority ? t(`priority.${item.priority}`) : t('analysis.unanalysed'),
        t(`requests.status.${item.status}`),
      ].join(' · ');
      info.appendChild(top);
      info.appendChild(sub);
      row.appendChild(info);

      if (item.isExact && onOpenRef.current) {
        const link = document.createElement('button');
        link.type = 'button';
        link.textContent = t('liveMap.openShort');
        link.style.padding = '3px 8px';
        link.style.borderRadius = '5px';
        link.style.border = '1px solid #CBD5E1';
        link.style.background = '#FFFFFF';
        link.style.color = '#0F2540';
        link.style.fontWeight = '600';
        link.style.fontSize = '11px';
        link.style.cursor = 'pointer';
        link.addEventListener('click', () => {
          onOpenRef.current?.(item.id);
        });
        row.appendChild(link);
      }

      root.appendChild(row);
    }

    if (cluster.items.length > 12) {
      const more = document.createElement('div');
      more.style.fontSize = '11px';
      more.style.color = '#64748B';
      more.style.marginTop = '4px';
      more.textContent = t('liveMap.moreInCluster', { count: cluster.items.length - 12 });
      root.appendChild(more);
    }

    return root;
  };

  // Render clustered request/public pins
  useEffect(() => {
    const map = mapRef.current;
    const layer = pinsLayerRef.current;
    if (!map || !layer) {
      return;
    }
    layer.clearLayers();

    if (pins.length === 0) {
      return;
    }

    const clusters = clusterPinsByPixelDistance(map, pins);

    for (const cluster of clusters) {
      if (cluster.items.length === 1) {
        const pin = cluster.items[0];
        const marker = L.marker([pin.lat, pin.lng], {
          icon: createSinglePinIcon(getPinColor(pin), pin.isExact),
        });
        marker.bindPopup(buildSinglePinPopup(pin));
        marker.addTo(layer);
      } else {
        const marker = L.marker([cluster.lat, cluster.lng], {
          icon: createClusterIcon(cluster.items.length, cluster.color),
        });

        const bounds = L.latLngBounds(
          cluster.items.map((item) => [item.lat, item.lng] as [number, number])
        );
        const canZoomApart =
          map.getZoom() < 16 &&
          (Math.abs(bounds.getNorth() - bounds.getSouth()) > 0.0005 ||
            Math.abs(bounds.getEast() - bounds.getWest()) > 0.0005);

        if (canZoomApart) {
          marker.on('click', () => {
            const nextZoom = Math.min(16, map.getZoom() + 2);
            map.setView([cluster.lat, cluster.lng], nextZoom, { animate: true });
          });
          marker.bindTooltip(t('liveMap.clusterCount', { count: cluster.items.length }), {
            direction: 'top',
            offset: [0, -18],
          });
        } else {
          marker.bindPopup(buildClusterPopup(cluster));
        }

        marker.addTo(layer);
      }
    }
  }, [pins, zoomVersion, t]); // eslint-disable-line react-hooks/exhaustive-deps

  // Render optional coordinator/admin resource layer
  useEffect(() => {
    const layer = resourcesLayerRef.current;
    if (!layer) {
      return;
    }
    layer.clearLayers();

    if (!showResources || resources.length === 0) {
      return;
    }

    for (const res of resources) {
      if (!res.active || !Number.isFinite(res.lat) || !Number.isFinite(res.lng)) {
        continue;
      }
      const isLowStock = res.total > 0 && res.available / res.total < 0.2;
      const marker = L.marker([res.lat, res.lng], {
        icon: createResourceIcon(res.type, isLowStock),
      });

      const root = document.createElement('div');
      root.style.minWidth = '190px';
      root.style.fontFamily = 'inherit';
      root.style.fontSize = '12px';
      root.style.lineHeight = '1.45';
      root.style.color = '#0F172A';

      const name = document.createElement('div');
      name.style.fontWeight = '700';
      name.style.fontSize = '13px';
      name.style.marginBottom = '3px';
      name.textContent = res.name;
      root.appendChild(name);

      const typeRow = document.createElement('div');
      typeRow.style.color = '#334155';
      typeRow.textContent = t(`resources.types.${res.type}`);
      root.appendChild(typeRow);

      const locRow = document.createElement('div');
      locRow.style.color = '#475569';
      locRow.style.marginTop = '2px';
      locRow.textContent = formatResourceLocation(res);
      root.appendChild(locRow);

      const stockRow = document.createElement('div');
      stockRow.style.marginTop = '5px';
      stockRow.style.fontWeight = '700';
      stockRow.style.color = isLowStock ? '#B91C1C' : '#0F2540';
      stockRow.textContent = t('matching.stockLabel', {
        available: res.available,
        total: res.total,
      });
      root.appendChild(stockRow);

      marker.bindPopup(root);
      marker.addTo(layer);
    }
  }, [resources, showResources, t]);

  return (
    <div
      ref={containerRef}
      aria-label={ariaLabel}
      className={`w-full ${heightClass} bg-slate-100 z-0`}
    />
  );
}
