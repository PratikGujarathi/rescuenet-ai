import { useTranslation } from 'react-i18next';
import { Users } from 'lucide-react';
import { PageHeader } from '../components/PageHeader';
import { EmptyState } from '../components/EmptyState';

export function MissingPersonsPage() {
  const { t } = useTranslation();

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('pages.missingPersons.title')}
        subtitle={t('pages.missingPersons.subtitle')}
      />
      <EmptyState
        icon={Users}
        title={t('pages.missingPersons.emptyTitle')}
        body={t('pages.missingPersons.emptyBody')}
        actionLabel={t('pages.missingPersons.emptyAction')}
        actionTo="/"
      />
    </div>
  );
}
