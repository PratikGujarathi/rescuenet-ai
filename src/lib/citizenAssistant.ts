import type { EmergencyRequest } from './requestService';
import { getAvailablePlaces, getShelterWaterStatus, type ReliefShelter } from './shelterService';
import type { OfficialAlertItem } from './alertsService';
import { isEmergencyMessage } from './emergencySafetyTexts';

export type ChatRisk = 'none' | 'emergency' | 'self_harm' | 'off_topic';

export type ChatActionRoute =
  | '/request-help'
  | '/my-requests'
  | '/shelters'
  | '/alerts'
  | '/live-map'
  | '/missing-persons';

export interface ChatActionButton {
  label: string;
  to: ChatActionRoute;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  fixedSafetyText?: string;
  followUp?: string;
  risk?: ChatRisk;
  actions?: ChatActionButton[];
  isFallback?: boolean;
}

export interface ChatContextPayload {
  city?: string;
  myRequests: Array<{
    shortId: string;
    category: string;
    status: string;
    priority: string;
    city: string;
  }>;
  activeAlerts: Array<{
    title: string;
    severity: string;
    area: string;
  }>;
  nearbyShelters: Array<{
    name: string;
    city: string;
    area: string;
    freePlaces: number;
    capacity: number;
    waterStatus: string;
  }>;
}

export const CHAT_MAX_MESSAGE_LEN = 500;
export const CHAT_MAX_HISTORY = 6;
const CHAT_TIMEOUT_MS = 28000;

export function detectLocalSelfHarm(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    /\b(suicide|kill myself|end my life|want to die|wanna die|hurt myself|self[- ]?harm|no reason to live|marna chahta|marna chahti|khud ko maar|khudkushi|aatmhatya|aapghat|marvu che|mari javu|jindagi khatam|zindagi khatam)\b/.test(
      lower
    ) ||
    /(आत्महत्या|खुद को मार|मरना चाहता|मरना चाहती|जान देना|जीना नहीं|આત્મહત્યા|મરવું છે|મરી જવું|જાતે નુકસાન|જીવવું નથી)/.test(
      text
    )
  );
}

export function detectLocalEmergency(text: string): boolean {
  return isEmergencyMessage(text);
}

export function buildAnonymizedChatContext(
  city: string | undefined,
  myRequests: EmergencyRequest[],
  alerts: OfficialAlertItem[],
  shelters: ReliefShelter[]
): ChatContextPayload {
  const cleanCity = city?.trim() || myRequests[0]?.city?.trim() || undefined;
  const cityLower = cleanCity?.toLowerCase() ?? '';

  const activeShelters = shelters.filter((s) => s.active);
  const prioritizedShelters = cityLower
    ? [
        ...activeShelters.filter((s) => s.city.trim().toLowerCase() === cityLower),
        ...activeShelters.filter((s) => s.city.trim().toLowerCase() !== cityLower),
      ]
    : activeShelters;

  return {
    city: cleanCity,
    // Strictly NO name, phone, description, or exact coordinates
    myRequests: myRequests.slice(0, 8).map((r) => ({
      shortId: (r.shortId || `RN-${r.id.slice(0, 6)}`).toUpperCase(),
      category: r.category ?? 'unclassified',
      status: r.status,
      priority: r.priority ?? 'pending',
      city: r.city,
    })),
    activeAlerts: alerts.slice(0, 6).map((a) => ({
      title: a.title,
      severity: a.severity ?? 'advisory',
      area: a.area ?? '',
    })),
    nearbyShelters: prioritizedShelters.slice(0, 6).map((s) => ({
      name: s.name,
      city: s.city,
      area: s.area ?? '',
      freePlaces: getAvailablePlaces(s),
      capacity: s.capacity,
      waterStatus: getShelterWaterStatus(s),
    })),
  };
}

export async function sendCitizenChatMessage(
  idToken: string,
  message: string,
  history: ChatMessage[],
  context: ChatContextPayload
): Promise<
  | {
      ok: true;
      reply: string;
      fixedSafetyText?: string;
      followUp?: string;
      risk: ChatRisk;
      actions: ChatActionButton[];
    }
  | { ok: false; errorCode: string; risk: ChatRisk }
> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);

  const trimmedHistory = history
    .slice(-CHAT_MAX_HISTORY)
    .map((m) => ({
      role: m.role,
      text: m.text.slice(0, 400),
    }));

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        message: message.trim().slice(0, CHAT_MAX_MESSAGE_LEN),
        history: trimmedHistory,
        context,
      }),
      signal: controller.signal,
    });

    const data = (await res.json().catch(() => null)) as {
      reply?: unknown;
      fixedSafetyText?: unknown;
      followUp?: unknown;
      risk?: unknown;
      actions?: unknown;
      code?: unknown;
    } | null;

    const riskRaw = typeof data?.risk === 'string' ? data.risk : 'none';
    const risk: ChatRisk =
      riskRaw === 'emergency' || riskRaw === 'self_harm' || riskRaw === 'off_topic'
        ? riskRaw
        : 'none';

    if (!res.ok) {
      const code = typeof data?.code === 'string' && data.code ? data.code : `HTTP_${res.status}`;
      return { ok: false, errorCode: code, risk };
    }

    const fixedSafetyText =
      typeof data?.fixedSafetyText === 'string' && data.fixedSafetyText.trim()
        ? data.fixedSafetyText.trim()
        : undefined;
    const followUp =
      typeof data?.followUp === 'string' && data.followUp.trim()
        ? data.followUp.trim()
        : undefined;
    const reply = typeof data?.reply === 'string' ? data.reply.trim() : fixedSafetyText ?? '';
    if (!reply) {
      return { ok: false, errorCode: 'EMPTY_REPLY', risk };
    }

    const actions: ChatActionButton[] = Array.isArray(data?.actions)
      ? data.actions
          .filter(
            (a): a is ChatActionButton =>
              Boolean(
                a &&
                  typeof a === 'object' &&
                  typeof (a as ChatActionButton).label === 'string' &&
                  typeof (a as ChatActionButton).to === 'string'
              )
          )
          .slice(0, 3)
      : [];

    return { ok: true, reply, fixedSafetyText, followUp, risk, actions };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      errorCode: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
      risk: detectLocalSelfHarm(message)
        ? 'self_harm'
        : detectLocalEmergency(message)
          ? 'emergency'
          : 'none',
    };
  } finally {
    clearTimeout(timer);
  }
}
