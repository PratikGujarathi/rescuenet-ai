import type { EmergencyRequest } from './requestService';
import { getEffectivePriority } from './requestService';
import { haversineMeters } from './resourceService';
import type { RequestCategory, TriagePriority } from './scoring';

export const CLUSTER_RADIUS_METERS = 500;
export const CLUSTER_WINDOW_MS = 6 * 60 * 60 * 1000; // 6 hours

const PRIORITY_RANK: Record<TriagePriority, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

export interface IncidentCluster {
  id: string;
  anchor: EmergencyRequest;
  requests: EmergencyRequest[];
  totalRequests: number;
  totalPeople: number;
  categoryCounts: Partial<Record<RequestCategory | 'unclassified', number>>;
  highestPriority: TriagePriority | null;
  duplicateCount: number;
}

function getRequestTimeMs(req: EmergencyRequest): number {
  return req.createdAt?.toMillis() ?? req.updatedAt?.toMillis() ?? 0;
}

/**
 * Finds IDs of active (pending or assigned) requests that appear to be duplicates:
 * same userId OR same phone, same non-null category, within 500 m and 6 hours.
 * Never deletes or hides requests.
 */
export function detectPossibleDuplicates(requests: EmergencyRequest[]): Set<string> {
  const active = requests.filter(
    (r) => (r.status === 'pending' || r.status === 'assigned') && r.category !== null
  );
  const duplicates = new Set<string>();

  for (let i = 0; i < active.length; i += 1) {
    const a = active[i];
    const aTime = getRequestTimeMs(a);
    for (let j = i + 1; j < active.length; j += 1) {
      const b = active[j];
      if (a.category !== b.category) {
        continue;
      }
      const sameOwnerOrPhone = a.userId === b.userId || a.phone === b.phone;
      if (!sameOwnerOrPhone) {
        continue;
      }
      const bTime = getRequestTimeMs(b);
      if (Math.abs(bTime - aTime) > CLUSTER_WINDOW_MS) {
        continue;
      }
      const distance = haversineMeters(a.lat, a.lng, b.lat, b.lng);
      if (distance <= CLUSTER_RADIUS_METERS) {
        duplicates.add(a.id);
        duplicates.add(b.id);
      }
    }
  }

  return duplicates;
}

/**
 * Groups pending and assigned requests within 500 m and 6 hours of the
 * first (oldest) request in each group. Pure in-code computation — no collection needed.
 */
export function clusterActiveRequests(
  requests: EmergencyRequest[],
  nowMs: number,
  duplicateIds: Set<string>
): IncidentCluster[] {
  const activeSorted = requests
    .filter((r) => r.status === 'pending' || r.status === 'assigned')
    .sort((a, b) => getRequestTimeMs(a) - getRequestTimeMs(b));

  const clusters: IncidentCluster[] = [];

  for (const req of activeSorted) {
    const reqTime = getRequestTimeMs(req);
    let matchedCluster: IncidentCluster | null = null;

    for (const cluster of clusters) {
      const anchorTime = getRequestTimeMs(cluster.anchor);
      if (Math.abs(reqTime - anchorTime) > CLUSTER_WINDOW_MS) {
        continue;
      }
      const distance = haversineMeters(
        cluster.anchor.lat,
        cluster.anchor.lng,
        req.lat,
        req.lng
      );
      if (distance <= CLUSTER_RADIUS_METERS) {
        matchedCluster = cluster;
        break;
      }
    }

    const effectivePriority = getEffectivePriority(req, nowMs);
    const catKey: RequestCategory | 'unclassified' = req.category ?? 'unclassified';

    if (matchedCluster) {
      matchedCluster.requests.push(req);
      matchedCluster.totalRequests += 1;
      matchedCluster.totalPeople += req.peopleCount;
      matchedCluster.categoryCounts[catKey] = (matchedCluster.categoryCounts[catKey] ?? 0) + 1;
      if (
        effectivePriority &&
        (!matchedCluster.highestPriority ||
          PRIORITY_RANK[effectivePriority] > PRIORITY_RANK[matchedCluster.highestPriority])
      ) {
        matchedCluster.highestPriority = effectivePriority;
      }
      if (duplicateIds.has(req.id)) {
        matchedCluster.duplicateCount += 1;
      }
    } else {
      clusters.push({
        id: req.id,
        anchor: req,
        requests: [req],
        totalRequests: 1,
        totalPeople: req.peopleCount,
        categoryCounts: { [catKey]: 1 },
        highestPriority: effectivePriority,
        duplicateCount: duplicateIds.has(req.id) ? 1 : 0,
      });
    }
  }

  return clusters.sort((a, b) => {
    const rankA = a.highestPriority ? PRIORITY_RANK[a.highestPriority] : 0;
    const rankB = b.highestPriority ? PRIORITY_RANK[b.highestPriority] : 0;
    if (rankB !== rankA) {
      return rankB - rankA;
    }
    if (b.totalRequests !== a.totalRequests) {
      return b.totalRequests - a.totalRequests;
    }
    return b.totalPeople - a.totalPeople;
  });
}
