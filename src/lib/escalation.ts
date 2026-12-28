import type { TFunction } from 'i18next';
import type { EmergencyRequest } from './requestService';
import type { TriagePriority } from './scoring';

export const ESCALATION_THRESHOLD_MINUTES = 15;
export const ESCALATION_THRESHOLD_MS = ESCALATION_THRESHOLD_MINUTES * 60 * 1000;

const MUTE_STORAGE_KEY = 'rescuenet:escalationMuted';
const PLAYED_STORAGE_KEY = 'rescuenet:escalationPlayedIds';

export interface EscalationState {
  isEscalated: boolean;
  elapsedMs: number;
  remainingMs: number;
  elapsedMinutes: number;
}

/**
 * Returns escalation countdown/state strictly for Critical requests that are still pending
 * (no resource assigned, not resolved, not cancelled). Returns null otherwise.
 */
export function getRequestEscalationState(
  req: EmergencyRequest,
  effectivePriority: TriagePriority | null,
  nowMs: number
): EscalationState | null {
  if (req.status !== 'pending' || effectivePriority !== 'critical') {
    return null;
  }
  const createdMs = req.createdAt?.toMillis();
  if (!createdMs || !Number.isFinite(createdMs)) {
    return null;
  }

  const elapsedMs = Math.max(0, nowMs - createdMs);
  const remainingMs = Math.max(0, ESCALATION_THRESHOLD_MS - elapsedMs);
  const isEscalated = elapsedMs >= ESCALATION_THRESHOLD_MS;

  return {
    isEscalated,
    elapsedMs,
    remainingMs,
    elapsedMinutes: Math.floor(elapsedMs / 60000),
  };
}

export function formatEscalationCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function formatEscalationWait(elapsedMs: number, t: TFunction): string {
  const totalMinutes = Math.max(1, Math.floor(elapsedMs / 60000));
  if (totalMinutes < 60) {
    return t('escalation.waitedMin', { min: totalMinutes });
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (minutes === 0) {
    return t('escalation.waitedHours', { hours });
  }
  return t('escalation.waitedHourMin', { hours, min: minutes });
}

export function readEscalationMuted(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeEscalationMuted(muted: boolean): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    if (muted) {
      window.localStorage.setItem(MUTE_STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(MUTE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors (private mode / quota)
  }
}

const memoryPlayedIds = new Set<string>();

export function hasEscalationSoundPlayed(requestId: string): boolean {
  if (memoryPlayedIds.has(requestId)) {
    return true;
  }
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    const raw = window.sessionStorage.getItem(PLAYED_STORAGE_KEY);
    if (!raw) {
      return false;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === 'string') {
          memoryPlayedIds.add(item);
        }
      }
    }
    return memoryPlayedIds.has(requestId);
  } catch {
    return false;
  }
}

export function markEscalationSoundPlayed(requestId: string): void {
  memoryPlayedIds.add(requestId);
  if (typeof window === 'undefined') {
    return;
  }
  try {
    const list = Array.from(memoryPlayedIds).slice(-200);
    window.sessionStorage.setItem(PLAYED_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage errors
  }
}

export const ESCALATION_REPEAT_INTERVAL_MS = 5000;

let sharedAudioCtx: AudioContext | null = null;
const activeNodes = new Set<{ osc: OscillatorNode; gain: GainNode }>();

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    return null;
  }
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    try {
      sharedAudioCtx = new AudioCtx();
    } catch {
      return null;
    }
  }
  return sharedAudioCtx;
}

/**
 * Immediately stops and disconnects any currently playing escalation alert beeps.
 */
export function stopEscalationAlertSound(): void {
  for (const entry of activeNodes) {
    try {
      entry.osc.onended = null;
      entry.osc.stop();
    } catch {
      // Node may already have stopped
    }
    try {
      entry.osc.disconnect();
      entry.gain.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }
  activeNodes.clear();
}

/**
 * Must be called from a user gesture when the browser blocks autoplay audio.
 * Returns true if the AudioContext is now running.
 */
export async function unlockEscalationAudio(): Promise<boolean> {
  const ctx = getAudioContext();
  if (!ctx) {
    return false;
  }
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

export type EscalationSoundResult = 'played' | 'blocked' | 'unsupported';

/**
 * Plays three short, clearly audible rising beeps via Web Audio API.
 * Stops any prior in-flight beeps first so sounds never overlap.
 */
export async function playEscalationAlertSound(): Promise<EscalationSoundResult> {
  const ctx = getAudioContext();
  if (!ctx) {
    return 'unsupported';
  }
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => undefined);
    }
    if (ctx.state !== 'running') {
      return 'blocked';
    }

    stopEscalationAlertSound();

    const now = ctx.currentTime;
    const beeps = [
      { freq: 660, start: 0, duration: 0.14, peak: 0.24 },
      { freq: 880, start: 0.18, duration: 0.14, peak: 0.28 },
      { freq: 1175, start: 0.36, duration: 0.2, peak: 0.32 },
    ];

    for (const beep of beeps) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(beep.freq, now + beep.start);

      gain.gain.setValueAtTime(0.0001, now + beep.start);
      gain.gain.linearRampToValueAtTime(beep.peak, now + beep.start + 0.012);
      gain.gain.setValueAtTime(beep.peak, now + beep.start + beep.duration - 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + beep.start + beep.duration);

      osc.connect(gain);
      gain.connect(ctx.destination);

      const handle = { osc, gain };
      activeNodes.add(handle);
      osc.onended = () => {
        activeNodes.delete(handle);
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      };

      osc.start(now + beep.start);
      osc.stop(now + beep.start + beep.duration + 0.02);
    }

    return 'played';
  } catch {
    return 'blocked';
  }
}
