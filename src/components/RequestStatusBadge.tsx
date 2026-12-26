import { useTranslation } from 'react-i18next';
import { CheckCircle2, Clock, Truck, XCircle } from 'lucide-react';
import type { RequestStatus } from '../lib/requestService';

interface RequestStatusBadgeProps {
  status: RequestStatus;
}

const STATUS_STYLE_MAP = {
  pending: {
    icon: Clock,
    className: 'bg-amber-50 text-amber-800 border border-amber-200',
    labelKey: 'requests.status.pending',
  },
  assigned: {
    icon: Truck,
    className: 'bg-blue-50 text-blue-700 border border-blue-200',
    labelKey: 'requests.status.assigned',
  },
  resolved: {
    icon: CheckCircle2,
    className: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
    labelKey: 'requests.status.resolved',
  },
  cancelled: {
    icon: XCircle,
    className: 'bg-slate-100 text-slate-700 border border-slate-300',
    labelKey: 'requests.status.cancelled',
  },
} as const;

export function RequestStatusBadge({ status }: RequestStatusBadgeProps) {
  const { t } = useTranslation();
  const cfg = STATUS_STYLE_MAP[status];
  const Icon = cfg.icon;

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap ${cfg.className}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{t(cfg.labelKey)}</span>
    </span>
  );
}
