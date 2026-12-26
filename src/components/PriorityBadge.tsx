import { useTranslation } from 'react-i18next';
import { PRIORITY_LEVELS, type PriorityLevel } from '../lib/priorities';

interface PriorityBadgeProps {
  level: PriorityLevel;
}

export function PriorityBadge({ level }: PriorityBadgeProps) {
  const { t } = useTranslation();
  const meta = PRIORITY_LEVELS.find((item) => item.level === level) ?? PRIORITY_LEVELS[3];
  const Icon = meta.icon;

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap ${meta.badgeClass}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{t(meta.labelKey)}</span>
    </span>
  );
}
