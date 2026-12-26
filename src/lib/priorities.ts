import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  type LucideIcon,
} from 'lucide-react';

export type PriorityLevel = 'critical' | 'high' | 'medium' | 'low' | 'resolved';

export interface PriorityMeta {
  level: PriorityLevel;
  labelKey: string;
  descKey: string;
  icon: LucideIcon;
  badgeClass: string;
  surfaceClass: string;
  iconClass: string;
  swatchClass: string;
}

export const PRIORITY_LEVELS: readonly PriorityMeta[] = [
  {
    level: 'critical',
    labelKey: 'priority.critical',
    descKey: 'priority.criticalDesc',
    icon: AlertOctagon,
    badgeClass: 'bg-red-50 text-red-700 border border-red-200',
    surfaceClass: 'bg-red-50/70 border border-red-200/80',
    iconClass: 'text-red-600',
    swatchClass: 'bg-red-600',
  },
  {
    level: 'high',
    labelKey: 'priority.high',
    descKey: 'priority.highDesc',
    icon: AlertTriangle,
    badgeClass: 'bg-orange-50 text-orange-800 border border-orange-200',
    surfaceClass: 'bg-orange-50/70 border border-orange-200/80',
    iconClass: 'text-orange-600',
    swatchClass: 'bg-orange-600',
  },
  {
    level: 'medium',
    labelKey: 'priority.medium',
    descKey: 'priority.mediumDesc',
    icon: Clock,
    badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200',
    surfaceClass: 'bg-amber-50/70 border border-amber-200/80',
    iconClass: 'text-amber-600',
    swatchClass: 'bg-amber-500',
  },
  {
    level: 'low',
    labelKey: 'priority.low',
    descKey: 'priority.lowDesc',
    icon: Info,
    badgeClass: 'bg-blue-50 text-blue-700 border border-blue-200',
    surfaceClass: 'bg-blue-50/70 border border-blue-200/80',
    iconClass: 'text-blue-600',
    swatchClass: 'bg-blue-600',
  },
  {
    level: 'resolved',
    labelKey: 'priority.resolved',
    descKey: 'priority.resolvedDesc',
    icon: CheckCircle2,
    badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
    surfaceClass: 'bg-emerald-50/70 border border-emerald-200/80',
    iconClass: 'text-emerald-600',
    swatchClass: 'bg-emerald-600',
  },
];
