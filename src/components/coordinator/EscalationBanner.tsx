import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Siren, Volume2, VolumeX } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  getEffectivePriority,
  subscribeScopedRequests,
  type EmergencyRequest,
} from '../../lib/requestService';
import {
  ESCALATION_REPEAT_INTERVAL_MS,
  getRequestEscalationState,
  playEscalationAlertSound,
  readEscalationMuted,
  stopEscalationAlertSound,
  unlockEscalationAudio,
  writeEscalationMuted,
} from '../../lib/escalation';

export function EscalationBanner() {
  const { t } = useTranslation();
  const { profile, isCoordinator, isAdmin } = useAuth();

  const canSee = Boolean(profile && (isCoordinator || isAdmin));
  const [requests, setRequests] = useState<EmergencyRequest[]>([]);
  const [requestsLoaded, setRequestsLoaded] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [muted, setMuted] = useState(() => readEscalationMuted());
  const [audioBlocked, setAudioBlocked] = useState(false);

  const prevEscalatedIdsRef = useRef<Set<string>>(new Set());
  const initializedEscalatedRef = useRef(false);
  const intervalRef = useRef<number | null>(null);
  const inFlightRef = useRef(false);
  const canSeeRef = useRef(canSee);
  const mutedRef = useRef(muted);

  canSeeRef.current = canSee;
  mutedRef.current = muted;

  const clearSoundTimer = useCallback(() => {
    if (intervalRef.current !== null) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  // Subscribe to scoped requests (admin gets all regions; coordinator gets own scope)
  // Stop sound and reset state immediately on logout or role change
  useEffect(() => {
    if (!canSee || !profile) {
      clearSoundTimer();
      stopEscalationAlertSound();
      setRequests([]);
      setRequestsLoaded(false);
      setAudioBlocked(false);
      prevEscalatedIdsRef.current = new Set();
      initializedEscalatedRef.current = false;
      return;
    }

    const unsub = subscribeScopedRequests(
      profile,
      (items) => {
        setRequests(items);
        setRequestsLoaded(true);
      },
      () => {
        // Non-blocking in global banner
      }
    );

    return () => {
      unsub?.();
      clearSoundTimer();
      stopEscalationAlertSound();
    };
  }, [canSee, profile, clearSoundTimer]);

  const hasCriticalPending = useMemo(() => {
    return requests.some((req) => {
      if (req.status !== 'pending') {
        return false;
      }
      return getEffectivePriority(req, nowMs) === 'critical';
    });
  }, [requests, nowMs]);

  // Tick every second when Critical pending requests exist, else every 30s
  useEffect(() => {
    if (!canSee) {
      return;
    }
    const intervalMs = hasCriticalPending ? 1000 : 30000;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [canSee, hasCriticalPending]);

  const escalatedIds = useMemo(() => {
    if (!canSee) {
      return [] as string[];
    }
    const ids: string[] = [];
    for (const req of requests) {
      const effectivePriority = getEffectivePriority(req, nowMs);
      const state = getRequestEscalationState(req, effectivePriority, nowMs);
      if (state?.isEscalated) {
        ids.push(req.id);
      }
    }
    return ids;
  }, [canSee, requests, nowMs]);

  const hasEscalated = escalatedIds.length > 0;
  const hasEscalatedRef = useRef(hasEscalated);
  hasEscalatedRef.current = hasEscalated;

  // Keep Mute until Unmute is pressed, BUT turn sound back on if a new request escalates
  useEffect(() => {
    if (!canSee || !requestsLoaded) {
      return;
    }

    const currentSet = new Set(escalatedIds);
    if (!initializedEscalatedRef.current) {
      prevEscalatedIdsRef.current = currentSet;
      initializedEscalatedRef.current = true;
      return;
    }

    let hasNewlyEscalated = false;
    for (const id of escalatedIds) {
      if (!prevEscalatedIdsRef.current.has(id)) {
        hasNewlyEscalated = true;
        break;
      }
    }
    prevEscalatedIdsRef.current = currentSet;

    if (hasNewlyEscalated && mutedRef.current) {
      mutedRef.current = false;
      setMuted(false);
      writeEscalationMuted(false);
    }
  }, [canSee, requestsLoaded, escalatedIds]);

  const triggerSingleCycle = useCallback(async () => {
    if (!canSeeRef.current || mutedRef.current || inFlightRef.current) {
      return;
    }
    inFlightRef.current = true;
    try {
      const result = await playEscalationAlertSound();
      if (!canSeeRef.current || mutedRef.current) {
        stopEscalationAlertSound();
        return;
      }
      if (result === 'blocked') {
        setAudioBlocked(true);
      } else {
        setAudioBlocked(false);
      }
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  // Single 5-second repeating timer while at least one request is escalated and unmuted.
  // Depends on boolean `hasEscalated` so multiple escalated requests share one cycle with no overlap.
  useEffect(() => {
    clearSoundTimer();
    if (!canSee || muted || !hasEscalated) {
      stopEscalationAlertSound();
      if (!canSee || !hasEscalated) {
        setAudioBlocked(false);
      }
      return;
    }

    void triggerSingleCycle();
    intervalRef.current = window.setInterval(() => {
      void triggerSingleCycle();
    }, ESCALATION_REPEAT_INTERVAL_MS);

    return () => {
      clearSoundTimer();
      stopEscalationAlertSound();
    };
  }, [canSee, muted, hasEscalated, clearSoundTimer, triggerSingleCycle]);

  const handleEnableSound = useCallback(async () => {
    const unlocked = await unlockEscalationAudio();
    if (unlocked) {
      setAudioBlocked(false);
      if (mutedRef.current) {
        mutedRef.current = false;
        setMuted(false);
        writeEscalationMuted(false);
      }
      clearSoundTimer();
      await triggerSingleCycle();
      if (canSeeRef.current && !mutedRef.current && hasEscalatedRef.current) {
        intervalRef.current = window.setInterval(() => {
          void triggerSingleCycle();
        }, ESCALATION_REPEAT_INTERVAL_MS);
      }
    }
  }, [clearSoundTimer, triggerSingleCycle]);

  // Also unblock audio on first user gesture anywhere if browser blocked autoplay
  useEffect(() => {
    if (!canSee || muted || !hasEscalated || !audioBlocked) {
      return;
    }
    const handleGesture = () => {
      void handleEnableSound();
    };
    window.addEventListener('pointerdown', handleGesture, { once: true });
    window.addEventListener('keydown', handleGesture, { once: true });
    return () => {
      window.removeEventListener('pointerdown', handleGesture);
      window.removeEventListener('keydown', handleGesture);
    };
  }, [canSee, muted, hasEscalated, audioBlocked, handleEnableSound]);

  const handleToggleMute = () => {
    setMuted((prev) => {
      const next = !prev;
      mutedRef.current = next;
      writeEscalationMuted(next);
      if (next) {
        clearSoundTimer();
        stopEscalationAlertSound();
      } else {
        // Attempt to unlock audio immediately inside the user click gesture
        void unlockEscalationAudio().then((ok) => {
          if (ok) {
            setAudioBlocked(false);
          }
        });
      }
      return next;
    });
  };

  if (!canSee || !hasEscalated) {
    return null;
  }

  return (
    <div
      role="alert"
      className="bg-red-700 text-white border-b border-red-800"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
          <Siren className="w-4 h-4 shrink-0" aria-hidden="true" />
          <p className="text-xs sm:text-sm font-semibold leading-snug">
            {t('escalation.bannerText', { count: escalatedIds.length })}
            {isAdmin && (
              <span className="font-normal text-red-100 ml-1.5">
                ({t('coordinatorApp.allRegions')})
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!muted && audioBlocked && (
            <button
              type="button"
              onClick={() => void handleEnableSound()}
              className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 text-xs font-semibold text-amber-950 bg-amber-300 hover:bg-amber-200 rounded-lg transition-colors whitespace-nowrap"
            >
              <Volume2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{t('escalation.enableSound')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleToggleMute}
            aria-pressed={muted}
            className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 text-xs font-semibold text-white bg-red-800/80 hover:bg-red-900 border border-white/25 rounded-lg transition-colors whitespace-nowrap"
          >
            {muted ? (
              <VolumeX className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <Volume2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{muted ? t('escalation.unmute') : t('escalation.mute')}</span>
          </button>

          <Link
            to="/coordinator?tab=requests&escalated=1"
            className="inline-flex items-center gap-1 min-h-[34px] px-3 py-1 text-xs font-semibold text-red-800 bg-white hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap"
          >
            <span>{t('escalation.viewList')}</span>
            <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </div>
  );
}
