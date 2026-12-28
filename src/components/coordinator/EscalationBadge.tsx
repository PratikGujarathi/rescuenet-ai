import { useTranslation } from 'react-i18next';
import { Clock, Siren } from 'lucide-react';
import {
  formatEscalationCountdown,
  formatEscalationWait,
  type EscalationState,
} from '../../lib/escalation';

interface EscalationBadgeProps {
  state: EscalationState;
  compact?: boolean;
}

export function EscalationBadge({ state, compact = false }: EscalationBadgeProps) {
  const { t } = useTranslation();

  if (state.isEscalated) {
    const waited = formatEscalationWait(state.elapsedMs, t);
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-md font-semibold text-white bg-red-600 border border-red-700 whitespace-nowrap tabular-nums ${
          compact ? 'px-1.5 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
        }`}
      >
        <Siren className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} shrink-0`} aria-hidden="true" />
        <span>
          {t('escalation.badgeLabel')} · {waited}
        </span>
      </span>
    );
  }

  const countdown = formatEscalationCountdown(state.remainingMs);
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md font-semibold text-red-800 bg-red-50 border border-red-200 whitespace-nowrap tabular-nums ${
        compact ? 'px-1.5 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
      }`}
    >
      <Clock className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} shrink-0`} aria-hidden="true" />
      <span>{t('escalation.countdown', { time: countdown })}</span>
    </span>
  );
}
