import { useTranslation } from 'react-i18next';
import { Map } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { PRIORITY_LEVELS } from '../lib/priorities';

export function LiveMapPage() {
  const { t } = useTranslation();

  return (
    <div className="space-y-6">
      <PageHeader title={t('pages.liveMap.title')} subtitle={t('pages.liveMap.subtitle')} />

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div
          className="relative min-h-[340px] sm:min-h-[420px] flex flex-col items-center justify-center p-8 text-center bg-slate-50"
          style={{
            backgroundImage:
              'linear-gradient(to right, rgba(148,163,184,0.16) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.16) 1px, transparent 1px)',
            backgroundSize: '32px 32px',
          }}
        >
          <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 max-w-md shadow-sm">
            <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center mx-auto mb-4">
              <Map className="w-6 h-6" aria-hidden="true" />
            </div>
            <h2 className="text-lg font-semibold text-slate-900 mb-2">
              {t('pages.liveMap.emptyTitle')}
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              {t('pages.liveMap.emptyBody')}
            </p>
          </div>
        </div>

        <div className="px-5 py-4 bg-white border-t border-slate-200 flex flex-wrap items-center gap-x-5 gap-y-2">
          <span className="text-xs font-semibold text-slate-700">
            {t('pages.liveMap.legendTitle')}:
          </span>
          {PRIORITY_LEVELS.map((item) => {
            const Icon = item.icon;
            return (
              <span
                key={item.level}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700"
              >
                <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${item.swatchClass}`} aria-hidden="true" />
                <Icon className={`w-3.5 h-3.5 shrink-0 ${item.iconClass}`} aria-hidden="true" />
                <span>{t(item.labelKey)}</span>
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}
