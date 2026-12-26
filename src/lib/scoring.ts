export type RequestCategory =
  | 'rescue'
  | 'building_collapse'
  | 'fire'
  | 'medical'
  | 'food'
  | 'water'
  | 'shelter'
  | 'blocked_road'
  | 'security'
  | 'other';

export type TriagePriority = 'critical' | 'high' | 'medium' | 'low';

export const REQUEST_CATEGORIES: readonly RequestCategory[] = [
  'rescue',
  'building_collapse',
  'fire',
  'medical',
  'food',
  'water',
  'shelter',
  'blocked_road',
  'security',
  'other',
] as const;

export const TRIAGE_PRIORITIES: readonly TriagePriority[] = [
  'critical',
  'high',
  'medium',
  'low',
] as const;

export interface ScoreInput {
  geminiDangerToLife: boolean;
  geminiMedicalNeed: boolean;
  geminiVulnerablePeople: boolean;
  flagLifeInDanger: boolean;
  flagMedicalNeed: boolean;
  flagVulnerableGroup: boolean;
  peopleCount: number;
  createdAtMs: number;
  nowMs?: number;
}

export interface ScoreBreakdown {
  dangerToLife: boolean;
  medicalNeed: boolean;
  vulnerablePeople: boolean;
  dangerPoints: number;
  medicalPoints: number;
  vulnerablePoints: number;
  peoplePoints: number;
  waitingMinutes: number;
  waitingPoints: number;
  baseScore: number;
  totalScore: number;
  priority: TriagePriority;
}

export function getPeoplePoints(peopleCount: number): number {
  const count = Math.max(1, Math.floor(peopleCount));
  if (count <= 1) {
    return 2;
  }
  if (count <= 5) {
    return 5;
  }
  if (count <= 20) {
    return 8;
  }
  return 10;
}

export function getWaitingPoints(createdAtMs: number, nowMs: number = Date.now()): {
  waitingMinutes: number;
  waitingPoints: number;
} {
  if (!Number.isFinite(createdAtMs) || createdAtMs <= 0) {
    return { waitingMinutes: 0, waitingPoints: 0 };
  }
  const waitingMinutes = Math.max(0, Math.floor((nowMs - createdAtMs) / 60000));
  const waitingPoints = Math.min(10, Math.floor(waitingMinutes / 30));
  return { waitingMinutes, waitingPoints };
}

export function priorityFromScore(score: number): TriagePriority {
  if (score >= 75) {
    return 'critical';
  }
  if (score >= 50) {
    return 'high';
  }
  if (score >= 25) {
    return 'medium';
  }
  return 'low';
}

export function calculatePriorityScore(input: ScoreInput): ScoreBreakdown {
  // Checked citizen boxes always count as true even if AI returns false
  const dangerToLife = Boolean(input.flagLifeInDanger || input.geminiDangerToLife);
  const medicalNeed = Boolean(input.flagMedicalNeed || input.geminiMedicalNeed);
  const vulnerablePeople = Boolean(input.flagVulnerableGroup || input.geminiVulnerablePeople);

  const dangerPoints = dangerToLife ? 40 : 0;
  const medicalPoints = medicalNeed ? 25 : 0;
  const vulnerablePoints = vulnerablePeople ? 15 : 0;
  const peoplePoints = getPeoplePoints(input.peopleCount);
  const { waitingMinutes, waitingPoints } = getWaitingPoints(
    input.createdAtMs,
    input.nowMs ?? Date.now()
  );

  const baseScore = dangerPoints + medicalPoints + vulnerablePoints + peoplePoints;
  const totalScore = Math.min(100, baseScore + waitingPoints);

  return {
    dangerToLife,
    medicalNeed,
    vulnerablePeople,
    dangerPoints,
    medicalPoints,
    vulnerablePoints,
    peoplePoints,
    waitingMinutes,
    waitingPoints,
    baseScore,
    totalScore,
    priority: priorityFromScore(totalScore),
  };
}
