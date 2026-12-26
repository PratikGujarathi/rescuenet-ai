import { useTranslation } from 'react-i18next';
import { Compass } from 'lucide-react';
import { EmptyState } from '../components/EmptyState';

export function NotFoundPage() {
  const { t } = useTranslation();

  return (
    <div className="max-w-xl mx-auto py-8">
      <EmptyState
        icon={Compass}
        title={t('common.notFoundTitle')}
        body={t('common.notFoundBody')}
        actionLabel={t('common.backHome')}
        actionTo="/"
      />
    </div>
  );
}
