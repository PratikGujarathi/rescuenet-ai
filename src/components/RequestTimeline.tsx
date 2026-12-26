import { useTranslation } from 'react-i18next';
import { CheckCircle2, Clock, Truck, XCircle } from 'lucide-react';
import {
  formatRequestTimestamp,
  type RequestHistoryEntry,
} from '../lib/requestService';

const ENTRY_ICON_MAP = {
  pending: { icon: Clock, color: 'text-amber-600 bg-amber-50 border-amber-200' },
  assigned: { icon: Truck, color: 'text-blue-600 bg-blue-50 border-blue-200' },
  resolved: { icon: CheckCircle2, color: 'text-emerald-600 bg-emerald-50 border-emerald-200' },
  cancelled: { icon: XCircle, color: 'text-slate-600 bg-slate-100 border-slate-300' },
} as const;

interface RequestTimelineProps {
  history: RequestHistoryEntry[];
}

export function RequestTimeline({ history }: RequestTimelineProps) {
  const { t } = useTranslation();

  if (!history || history.length === 0) {
    return null;
  }

  return (
    <ol className="space-y-3" aria-label={t('requests.timelineTitle')}>
      {history.map((entry, index) => {
        const cfg = ENTRY_ICON_MAP[entry.status];
        const Icon = cfg.icon;
        const isLast = index === history.length - 1;
        return (
          <li key={`${entry.status}-${index}`} className="relative flex items-start gap-3">
            {!isLast && (
              <span
                aria-hidden="true"
                className="absolute left-[13px] top-7 bottom-[-12px] w-px bg-slate-200"
              />
            )}
            <span
              className={`w-7 h-7 rounded-full border flex items-center justify-center shrink-0 z-10 ${cfg.color}`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0 pt-0.5">
              <p className="text-sm font-medium text-slate-900">
                {t(`requests.status.${entry.status}`)}
              </p>
              <p className="text-xs text-slate-500 tabular-nums">
                {formatRequestTimestamp(entry.at)}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
