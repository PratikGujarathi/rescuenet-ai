import { PhoneCall } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export function EmergencyBanner() {
  const { t } = useTranslation();

  return (
    <div
      role="note"
      className="bg-red-700 text-white border-b border-red-800/80"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs sm:text-sm">
        <p className="font-medium leading-snug">{t('banner.emergency')}</p>
        <a
          href="tel:112"
          className="inline-flex items-center gap-1.5 font-semibold underline underline-offset-2 hover:text-red-100 whitespace-nowrap shrink-0"
        >
          <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{t('banner.callAction')}</span>
        </a>
      </div>
    </div>
  );
}
