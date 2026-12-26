import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { PriorityBadge } from '../components/PriorityBadge';
import { PRIORITY_LEVELS } from '../lib/priorities';

export function AlertsPage() {
  const { t } = useTranslation();

  return (
    <div className="space-y-6">
      <PageHeader title={t('pages.alerts.title')} subtitle={t('pages.alerts.subtitle')} />

      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-wrap items-center gap-2.5">
        <span className="text-sm font-medium text-slate-700 mr-1">{t('priority.heading')}:</span>
        {PRIORITY_LEVELS.map((item) => (
          <PriorityBadge key={item.level} level={item.level} />
        ))}
      </div>

      <EmptyState
        icon={AlertTriangle}
        title={t('pages.alerts.emptyTitle')}
        body={t('pages.alerts.emptyBody')}
        actionLabel={t('pages.alerts.emptyAction')}
        actionTo="/"
      />
    </div>
  );
}
