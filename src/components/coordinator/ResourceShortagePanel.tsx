import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  PackageCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { getResourceTypeIcon } from '../../lib/domainIcons';
import type { ReliefResource } from '../../lib/resourceService';
import {
  buildTemplateShortageAdvice,
  calculateResourceShortages,
  requestShortageAdvice,
  type ShortageAdviceResult,
  type ShortageLevel,
} from '../../lib/shortage';
import type { EnrichedRequestEntry } from './OverviewTab';

interface ResourceShortagePanelProps {
  entries: EnrichedRequestEntry[];
  resources: ReliefResource[];
  resourcesLoading: boolean;
}

function LevelIndicator({ level, label }: { level: ShortageLevel; label: string }) {
  if (level === 'shortage') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded px-2 py-0.5 whitespace-nowrap">
        <AlertOctagon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  if (level === 'low') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2 py-0.5 whitespace-nowrap">
      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function ResourceShortagePanel({
  entries,
  resources,
  resourcesLoading,
}: ResourceShortagePanelProps) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();

  const [selectedCity, setSelectedCity] = useState<string>('all');
  const [adviceLoading, setAdviceLoading] = useState(false);
  const [advice, setAdvice] = useState<ShortageAdviceResult | null>(null);

  const summary = useMemo(
    () => calculateResourceShortages(entries, resources),
    [entries, resources]
  );

  // Reset city filter if the selected city is no longer in the computed list
  useEffect(() => {
    if (selectedCity !== 'all' && !summary.cities.includes(selectedCity)) {
      setSelectedCity('all');
    }
  }, [selectedCity, summary.cities]);

  // Clear stale advice when filter or language changes
  useEffect(() => {
    setAdvice(null);
  }, [selectedCity, i18n.language]);

  const filteredView = useMemo(() => {
    const rows =
      selectedCity === 'all'
        ? summary.rows
        : summary.rows.filter((r) => r.city === selectedCity);
    let shortageCount = 0;
    let lowCount = 0;
    let okCount = 0;
    for (const row of rows) {
      if (row.level === 'shortage') {
        shortageCount += 1;
      } else if (row.level === 'low') {
        lowCount += 1;
      } else {
        okCount += 1;
      }
    }
    return { rows, shortageCount, lowCount, okCount };
  }, [summary.rows, selectedCity]);

  const handleRequestAdvice = async () => {
    if (adviceLoading || filteredView.rows.length === 0) {
      return;
    }

    setAdviceLoading(true);
    try {
      if (!user) {
        setAdvice({
          tips: buildTemplateShortageAdvice(filteredView.rows, t),
          source: 'template',
          errorCode: 'AUTH_MISSING',
        });
        return;
      }

      const idToken = await user.getIdToken();
      const result = await requestShortageAdvice(idToken, i18n.language, filteredView.rows);
      if (result.ok) {
        setAdvice({
          tips: result.tips,
          source: 'gemini',
        });
      } else {
        setAdvice({
          tips: buildTemplateShortageAdvice(filteredView.rows, t),
          source: 'template',
          errorCode: result.errorCode,
        });
      }
    } catch {
      setAdvice({
        tips: buildTemplateShortageAdvice(filteredView.rows, t),
        source: 'template',
        errorCode: 'CLIENT_ERROR',
      });
    } finally {
      setAdviceLoading(false);
    }
  };

  return (
    <section
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      aria-labelledby="resource-shortage-heading"
    >
      {/* Header */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3
              id="resource-shortage-heading"
              className="text-sm font-semibold text-slate-900"
            >
              {t('shortage.title')}
            </h3>
            <span className="text-[11px] font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5">
              {t('shortage.estimateBadge')}
            </span>
          </div>
          <p className="text-xs text-slate-500">{t('shortage.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {summary.cities.length > 1 && (
            <label className="sr-only" htmlFor="shortage-city-filter">
              {t('shortage.cityFilterLabel')}
            </label>
          )}
          {summary.cities.length > 1 && (
            <select
              id="shortage-city-filter"
              value={selectedCity}
              onChange={(e) => setSelectedCity(e.target.value)}
              className="text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg px-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-navy-800/30 focus:border-navy-800"
            >
              <option value="all">{t('shortage.allCities')}</option>
              {summary.cities.map((city) => (
                <option key={city} value={city}>
                  {city}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => void handleRequestAdvice()}
            disabled={adviceLoading || resourcesLoading || filteredView.rows.length === 0}
            className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-lg bg-navy-800 text-white hover:bg-navy-900 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
          >
            {adviceLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{adviceLoading ? t('shortage.aiLoading') : t('shortage.aiButton')}</span>
          </button>
        </div>
      </div>

      {/* Summary counts */}
      <div className="grid grid-cols-3 divide-x divide-slate-200 border-b border-slate-200 bg-slate-50/70">
        <div className="px-3 sm:px-5 py-2.5 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 min-w-0">
            <AlertOctagon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{t('shortage.levels.shortage')}</span>
          </span>
          <span className="text-sm font-bold text-red-700 tabular-nums">
            {filteredView.shortageCount}
          </span>
        </div>

        <div className="px-3 sm:px-5 py-2.5 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{t('shortage.levels.low')}</span>
          </span>
          <span className="text-sm font-bold text-amber-800 tabular-nums">
            {filteredView.lowCount}
          </span>
        </div>

        <div className="px-3 sm:px-5 py-2.5 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 min-w-0">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{t('shortage.levels.ok')}</span>
          </span>
          <span className="text-sm font-bold text-emerald-800 tabular-nums">
            {filteredView.okCount}
          </span>
        </div>
      </div>

      {/* AI advice or template fallback box */}
      {advice && (
        <div
          className={`px-4 sm:px-5 py-3.5 border-b border-slate-200 ${
            advice.source === 'gemini' ? 'bg-blue-50/70' : 'bg-amber-50/70'
          }`}
          role="region"
          aria-label={t('shortage.aiTitle')}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Sparkles
                  className={`w-3.5 h-3.5 shrink-0 ${
                    advice.source === 'gemini' ? 'text-navy-800' : 'text-amber-800'
                  }`}
                  aria-hidden="true"
                />
                <span className="text-xs font-semibold text-slate-900">
                  {advice.source === 'gemini'
                    ? t('shortage.aiSourceGemini')
                    : t('shortage.aiSourceTemplate')}
                </span>
                {advice.source === 'template' && (
                  <span className="text-[11px] text-amber-800">
                    {t('shortage.aiFallbackNote')}
                  </span>
                )}
              </div>
              <ul className="space-y-1 list-disc pl-4 text-xs text-slate-800 leading-relaxed">
                {advice.tips.map((tip, idx) => (
                  <li key={`${idx}-${tip.slice(0, 16)}`}>{tip}</li>
                ))}
              </ul>
            </div>

            <button
              type="button"
              onClick={() => setAdvice(null)}
              className="p-1 text-slate-500 hover:text-slate-800 rounded"
              aria-label={t('shortage.dismissAdvice')}
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Content */}
      {resourcesLoading ? (
        <div className="p-8 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          <span>{t('requests.loading')}</span>
        </div>
      ) : filteredView.rows.length === 0 ? (
        <div className="p-8 text-center space-y-2">
          <PackageCheck className="w-6 h-6 text-emerald-600 mx-auto" aria-hidden="true" />
          <p className="text-sm font-medium text-slate-800">{t('shortage.emptyTitle')}</p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">{t('shortage.emptyBody')}</p>
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/40 text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
                  <th className="py-2.5 px-5">{t('shortage.colResource')}</th>
                  <th className="py-2.5 px-3">{t('shortage.colCity')}</th>
                  <th className="py-2.5 px-3 text-right">{t('shortage.colNeed')}</th>
                  <th className="py-2.5 px-3 text-right">{t('shortage.colAvailable')}</th>
                  <th className="py-2.5 px-3 text-right">{t('shortage.colGap')}</th>
                  <th className="py-2.5 px-5 text-right">{t('shortage.colLevel')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredView.rows.map((row) => {
                  const TypeIcon = getResourceTypeIcon(row.resourceType);
                  return (
                    <tr
                      key={row.key}
                      className={row.level === 'shortage' ? 'bg-red-50/30' : 'hover:bg-slate-50/60'}
                    >
                      <td className="py-3 px-5">
                        <div className="flex items-center gap-2">
                          <TypeIcon className="w-4 h-4 text-navy-800 shrink-0" aria-hidden="true" />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900">
                              {t(`resources.types.${row.resourceType}`)}
                            </p>
                            {row.openRequests > 0 && (
                              <p className="text-[11px] text-slate-500 tabular-nums">
                                {t('shortage.demandMeta', {
                                  requests: row.openRequests,
                                  people: row.peopleCount,
                                })}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-700">
                        {row.city}
                      </td>
                      <td className="py-3 px-3 text-right text-sm font-semibold text-slate-900 tabular-nums">
                        {row.need}
                      </td>
                      <td className="py-3 px-3 text-right text-sm font-semibold text-slate-800 tabular-nums">
                        {row.available}
                        {row.total > 0 && (
                          <span className="text-xs font-normal text-slate-500">
                            {' '}
                            / {row.total}
                          </span>
                        )}
                      </td>
                      <td
                        className={`py-3 px-3 text-right text-sm font-bold tabular-nums ${
                          row.gap > 0 ? 'text-red-700' : 'text-slate-400'
                        }`}
                      >
                        {row.gap > 0 ? `-${row.gap}` : '0'}
                      </td>
                      <td className="py-3 px-5 text-right">
                        <LevelIndicator
                          level={row.level}
                          label={t(`shortage.levels.${row.level}`)}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <ul className="md:hidden divide-y divide-slate-100">
            {filteredView.rows.map((row) => {
              const TypeIcon = getResourceTypeIcon(row.resourceType);
              return (
                <li
                  key={row.key}
                  className={`px-4 py-3.5 space-y-2.5 ${
                    row.level === 'shortage' ? 'bg-red-50/30' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <TypeIcon
                        className="w-4 h-4 text-navy-800 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900">
                          {t(`resources.types.${row.resourceType}`)}
                        </p>
                        <p className="text-xs text-slate-500">
                          {row.city}
                          {row.openRequests > 0
                            ? ` · ${t('shortage.demandMeta', {
                                requests: row.openRequests,
                                people: row.peopleCount,
                              })}`
                            : ''}
                        </p>
                      </div>
                    </div>

                    <LevelIndicator
                      level={row.level}
                      label={t(`shortage.levels.${row.level}`)}
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                    <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-2 py-1.5">
                      <p className="text-[11px] text-slate-500">{t('shortage.needShort')}</p>
                      <p className="text-sm font-bold text-slate-900 tabular-nums">{row.need}</p>
                    </div>
                    <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-2 py-1.5">
                      <p className="text-[11px] text-slate-500">{t('shortage.colAvailable')}</p>
                      <p className="text-sm font-bold text-slate-800 tabular-nums">
                        {row.available}
                        {row.total > 0 ? (
                          <span className="text-[11px] font-normal text-slate-500">
                            /{row.total}
                          </span>
                        ) : null}
                      </p>
                    </div>
                    <div
                      className={`border rounded-lg px-2 py-1.5 ${
                        row.gap > 0
                          ? 'bg-red-50 border-red-200/80'
                          : 'bg-slate-50 border-slate-200/80'
                      }`}
                    >
                      <p className="text-[11px] text-slate-500">{t('shortage.colGap')}</p>
                      <p
                        className={`text-sm font-bold tabular-nums ${
                          row.gap > 0 ? 'text-red-700' : 'text-slate-400'
                        }`}
                      >
                        {row.gap > 0 ? `-${row.gap}` : '0'}
                      </p>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {/* Footer note */}
      <div className="px-4 sm:px-5 py-2.5 border-t border-slate-200 bg-slate-50/60 flex items-start gap-2 text-[11px] text-slate-500">
        <Info className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
        <p>{t('shortage.formulaNote')}</p>
      </div>
    </section>
  );
}
