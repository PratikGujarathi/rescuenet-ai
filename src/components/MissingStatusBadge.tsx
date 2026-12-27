import { useTranslation } from 'react-i18next';
import {
  CheckCircle2,
  Clock,
  Info,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { MissingPersonStatus } from '../lib/missingPersonsService';

interface MissingStatusBadgeProps {
  status: MissingPersonStatus;
}

const STYLES: Record<MissingPersonStatus, string> = {
  reported: 'bg-amber-50 text-amber-800 border-amber-200',
  verified: 'bg-blue-50 text-blue-800 border-blue-200',
  information_received: 'bg-purple-50 text-purple-800 border-purple-200',
  reunited: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  closed: 'bg-slate-100 text-slate-700 border-slate-300',
};

const ICONS: Record<MissingPersonStatus, typeof Clock> = {
  reported: Clock,
  verified: ShieldCheck,
  information_received: Info,
  reunited: CheckCircle2,
  closed: XCircle,
};

export function MissingStatusBadge({ status }: MissingStatusBadgeProps) {
  const { t } = useTranslation();
  const Icon = ICONS[status];
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold border whitespace-nowrap ${STYLES[status]}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{t(`missing.status.${status}`)}</span>
    </span>
  );
}
