import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Building2 } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';
import { IndiaLocationSelector } from '../components/location/IndiaLocationSelector';
import { EMPTY_INDIA_LOCATION, type IndiaLocationValue } from '../lib/indiaLocations';

export function SheltersPage() {
  const { t } = useTranslation();
  const [location, setLocation] = useState<IndiaLocationValue>(EMPTY_INDIA_LOCATION);

  return (
    <div className="space-y-6">
      <PageHeader title={t('pages.shelters.title')} subtitle={t('pages.shelters.subtitle')} />

      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">{t('pages.shelters.filterTitle')}</h2>
        <IndiaLocationSelector value={location} onChange={setLocation} />
      </section>

      <EmptyState
        icon={Building2}
        title={t('pages.shelters.emptyTitle')}
        body={t('pages.shelters.emptyBody')}
        actionLabel={t('pages.shelters.emptyAction')}
        actionTo="/request-help"
      />
    </div>
  );
}
