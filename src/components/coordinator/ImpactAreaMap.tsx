import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  IMPACT_AREA_RADIUS_METERS,
  IMPACT_LEVEL_HEX,
  type ImpactAreaSummary,
  type ImpactLevel,
} from '../../lib/impact';

interface ImpactAreaMapProps {
  areas: ImpactAreaSummary[];
}

const INDIA_CENTER: L.LatLngExpression = [22.5937, 78.9629];
const INDIA_ZOOM = 5;

const LEGEND_ITEMS: Array<{ level: ImpactLevel; range: string }> = [
  { level: 'severe', range: '75–100' },
  { level: 'high', range: '50–74' },
  { level: 'moderate', range: '25–49' },
  { level: 'low', range: '0–24' },
];

function buildPopupRow(label: string, value: string, colorClass: string): HTMLDivElement {
  const row = document.createElement('div');
  row.style.display = 'flex';
  row.style.justifyContent = 'space-between';
  row.style.gap = '12px';
  row.style.fontSize = '12px';
  row.style.lineHeight = '1.4';

  const lbl = document.createElement('span');
  lbl.textContent = label;
  lbl.style.color = '#475569';

  const val = document.createElement('span');
  val.textContent = value;
  val.style.fontWeight = '600';
  val.style.color = colorClass;

  row.appendChild(lbl);
  row.appendChild(val);
  return row;
}

export function ImpactAreaMap({ areas }: ImpactAreaMapProps) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || mapRef.current) {
      return;
    }

    const map = L.map(container, {
      center: INDIA_CENTER,
      zoom: INDIA_ZOOM,
      scrollWheelZoom: false,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
    }).addTo(map);

    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) {
      return;
    }

    group.clearLayers();

    const validAreas = areas.filter(
      (a) => Number.isFinite(a.lat) && Number.isFinite(a.lng)
    );

    if (validAreas.length === 0) {
      map.setView(INDIA_CENTER, INDIA_ZOOM);
      return;
    }

    const bounds = L.latLngBounds([]);

    for (const area of validAreas) {
      const color = IMPACT_LEVEL_HEX[area.level];
      const latLng: L.LatLngExpression = [area.lat, area.lng];
      bounds.extend(latLng);

      const zoneCircle = L.circle(latLng, {
        radius: IMPACT_AREA_RADIUS_METERS,
        color,
        weight: 2,
        opacity: 0.85,
        fillColor: color,
        fillOpacity: 0.2,
      });

      const marker = L.circleMarker(latLng, {
        radius: 7,
        color: '#FFFFFF',
        weight: 2,
        fillColor: color,
        fillOpacity: 0.95,
      });

      const popup = document.createElement('div');
      popup.style.minWidth = '210px';
      popup.style.fontFamily = 'inherit';

      const heading = document.createElement('div');
      heading.style.fontWeight = '700';
      heading.style.fontSize = '13px';
      heading.style.color = '#0F172A';
      heading.textContent = `${area.areaName} — ${area.city}`;
      popup.appendChild(heading);

      const badge = document.createElement('div');
      badge.style.display = 'inline-block';
      badge.style.marginTop = '4px';
      badge.style.marginBottom = '8px';
      badge.style.padding = '2px 7px';
      badge.style.borderRadius = '6px';
      badge.style.fontSize = '11px';
      badge.style.fontWeight = '700';
      badge.style.color = '#FFFFFF';
      badge.style.backgroundColor = color;
      badge.textContent = `${t(`impact.levels.${area.level}`)} · ${area.score}/100`;
      popup.appendChild(badge);

      const verifiedBox = document.createElement('div');
      verifiedBox.style.borderTop = '1px solid #E2E8F0';
      verifiedBox.style.paddingTop = '6px';
      verifiedBox.style.marginTop = '4px';
      const vTitle = document.createElement('div');
      vTitle.style.fontSize = '10px';
      vTitle.style.fontWeight = '700';
      vTitle.style.textTransform = 'uppercase';
      vTitle.style.color = '#047857';
      vTitle.textContent = t('impact.sections.verified');
      verifiedBox.appendChild(vTitle);
      verifiedBox.appendChild(
        buildPopupRow(
          t('impact.area.verifiedRoads'),
          String(area.verifiedBlockedRoads),
          '#065F46'
        )
      );
      verifiedBox.appendChild(
        buildPopupRow(
          t('impact.area.resolved'),
          String(area.verifiedResolvedRequests),
          '#065F46'
        )
      );
      popup.appendChild(verifiedBox);

      const reportedBox = document.createElement('div');
      reportedBox.style.borderTop = '1px solid #E2E8F0';
      reportedBox.style.paddingTop = '6px';
      reportedBox.style.marginTop = '6px';
      const rTitle = document.createElement('div');
      rTitle.style.fontSize = '10px';
      rTitle.style.fontWeight = '700';
      rTitle.style.textTransform = 'uppercase';
      rTitle.style.color = '#B45309';
      rTitle.textContent = t('impact.sections.reported');
      reportedBox.appendChild(rTitle);
      reportedBox.appendChild(
        buildPopupRow(
          t('impact.area.reportedPeople'),
          String(area.reportedPeopleOpen),
          '#92400E'
        )
      );
      reportedBox.appendChild(
        buildPopupRow(
          t('impact.area.unverifiedRoads'),
          String(area.unverifiedRoadReports),
          '#92400E'
        )
      );
      popup.appendChild(reportedBox);

      const estBox = document.createElement('div');
      estBox.style.borderTop = '1px solid #E2E8F0';
      estBox.style.paddingTop = '6px';
      estBox.style.marginTop = '6px';
      const eTitle = document.createElement('div');
      eTitle.style.fontSize = '10px';
      eTitle.style.fontWeight = '700';
      eTitle.style.textTransform = 'uppercase';
      eTitle.style.color = '#4338CA';
      eTitle.textContent = t('impact.sections.estimated');
      estBox.appendChild(eTitle);
      estBox.appendChild(
        buildPopupRow(
          t('impact.area.households'),
          String(area.estimatedHouseholds),
          '#3730A3'
        )
      );
      popup.appendChild(estBox);

      zoneCircle.bindPopup(popup);
      marker.bindPopup(popup);

      group.addLayer(zoneCircle);
      group.addLayer(marker);
    }

    if (validAreas.length === 1) {
      map.setView([validAreas[0].lat, validAreas[0].lng], 12);
    } else {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 13 });
    }
  }, [areas, t]);

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-slate-900">{t('impact.mapTitle')}</h3>
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
          {LEGEND_ITEMS.map(({ level, range }) => (
            <span key={level} className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span
                className="w-3 h-3 rounded-full shrink-0 border border-white shadow-sm"
                style={{ backgroundColor: IMPACT_LEVEL_HEX[level] }}
                aria-hidden="true"
              />
              <span className="font-medium">{t(`impact.levels.${level}`)}</span>
              <span className="text-slate-500 tabular-nums">({range})</span>
            </span>
          ))}
        </div>
      </div>

      <div
        ref={containerRef}
        className="w-full h-[320px] sm:h-[380px] z-0"
        aria-label={t('impact.mapTitle')}
      />
    </div>
  );
}
