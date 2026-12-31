import {
  Ambulance,
  Anchor,
  Building2,
  Construction,
  Cross,
  Droplets,
  Flame,
  HeartPulse,
  HelpCircle,
  Home,
  LifeBuoy,
  Package,
  Shield,
  ShieldAlert,
  Shirt,
  Stethoscope,
  Truck,
  Users,
  Utensils,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { RequestCategory } from './scoring';
import type { ResourceType } from './resourceService';

export const CATEGORY_ICONS: Record<RequestCategory, LucideIcon> = {
  rescue: LifeBuoy,
  building_collapse: Building2,
  fire: Flame,
  medical: HeartPulse,
  food: Utensils,
  water: Droplets,
  shelter: Home,
  blocked_road: Construction,
  security: ShieldAlert,
  other: HelpCircle,
};

export const RESOURCE_TYPE_ICONS: Record<ResourceType, LucideIcon> = {
  rescue_boat: Anchor,
  search_rescue_team: LifeBuoy,
  ambulance: Ambulance,
  fire_brigade: Flame,
  medical_team: Stethoscope,
  heavy_machinery: Truck,
  volunteer_team: Users,
  police: Shield,
  generator: Zap,
  food_packets: Utensils,
  drinking_water: Droplets,
  shelter_kit: Home,
  medicine_kit: Cross,
  blankets_clothes: Shirt,
};

export const RESOURCE_TYPE_HEX: Record<ResourceType, string> = {
  rescue_boat: '#0369A1',
  search_rescue_team: '#0F2540',
  ambulance: '#DC2626',
  fire_brigade: '#C2410C',
  medical_team: '#B91C1C',
  heavy_machinery: '#B45309',
  volunteer_team: '#1D4ED8',
  police: '#1E3A8A',
  generator: '#CA8A04',
  food_packets: '#15803D',
  drinking_water: '#0284C7',
  shelter_kit: '#4338CA',
  medicine_kit: '#BE123C',
  blankets_clothes: '#6D28D9',
};

export function getCategoryIcon(category: RequestCategory | null | undefined): LucideIcon {
  if (!category) {
    return HelpCircle;
  }
  return CATEGORY_ICONS[category] ?? HelpCircle;
}

export function getResourceTypeIcon(type: ResourceType | string | null | undefined): LucideIcon {
  if (!type) {
    return Package;
  }
  return (RESOURCE_TYPE_ICONS as Record<string, LucideIcon>)[type] ?? Package;
}

export function getResourceTypeHex(type: ResourceType | string | null | undefined): string {
  if (!type) {
    return '#0F2540';
  }
  return (RESOURCE_TYPE_HEX as Record<string, string>)[type] ?? '#0F2540';
}
