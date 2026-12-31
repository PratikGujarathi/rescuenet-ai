import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowUpRight,
  HeartHandshake,
  Loader2,
  MessageCircle,
  PhoneCall,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { subscribeMyRequests, type EmergencyRequest } from '../../lib/requestService';
import { subscribeAllShelters, type ReliefShelter } from '../../lib/shelterService';
import {
  fetchEarlyWarningAlerts,
  filterAndSortActiveAlerts,
  loadLastAlertLocation,
  resolveSelectedCity,
  type OfficialAlertItem,
} from '../../lib/alertsService';
import {
  buildAnonymizedChatContext,
  CHAT_MAX_MESSAGE_LEN,
  detectLocalEmergency,
  detectLocalSelfHarm,
  sendCitizenChatMessage,
  type ChatActionButton,
  type ChatMessage,
  type ChatRisk,
} from '../../lib/citizenAssistant';
import {
  detectEmergencyLanguage,
  detectEmergencyType,
  getFixedEmergencyText,
  REQUEST_HELP_LABELS,
} from '../../lib/emergencySafetyTexts';

const QUICK_TOPIC_KEYS = [
  'requestHelp',
  'myStatus',
  'shelters',
  'alerts',
  'floodSafety',
  'roadReport',
] as const;

export function CitizenChatWidget() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user, profile } = useAuth();

  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [aiOffline, setAiOffline] = useState(false);

  const [myRequests, setMyRequests] = useState<EmergencyRequest[]>([]);
  const [shelters, setShelters] = useState<ReliefShelter[]>([]);
  const [alerts, setAlerts] = useState<OfficialAlertItem[]>([]);
  const [savedCity, setSavedCity] = useState<string | undefined>(undefined);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const isCitizen = Boolean(user && profile?.role === 'citizen');

  // Clear in-memory chat history when user logs out (never persist chats)
  useEffect(() => {
    if (!isCitizen) {
      setOpen(false);
      setMessages([]);
      setMyRequests([]);
      setShelters([]);
      setAlerts([]);
    }
  }, [isCitizen]);

  // Load user's own requests, active shelters, and active alerts strictly when opened
  useEffect(() => {
    if (!open || !isCitizen || !user) {
      return;
    }

    const unsubReqs = subscribeMyRequests(user.uid, setMyRequests, () => setMyRequests([]));
    const unsubShelters = subscribeAllShelters(setShelters, () => setShelters([]));

    const lastLoc = loadLastAlertLocation();
    let cancelled = false;
    if (lastLoc?.stateName) {
      const resolvedCity = resolveSelectedCity(lastLoc);
      setSavedCity(resolvedCity || undefined);
      void user
        .getIdToken()
        .then((token) =>
          fetchEarlyWarningAlerts(token, {
            state: lastLoc.stateName,
            city: resolvedCity || undefined,
          })
        )
        .then((res) => {
          if (!cancelled && res.official.status === 'ok') {
            setAlerts(filterAndSortActiveAlerts(res.official.alerts));
          }
        })
        .catch(() => {
          // Alerts are optional context; never invent alerts
        });
    } else {
      setSavedCity(undefined);
    }

    return () => {
      cancelled = true;
      unsubReqs();
      unsubShelters();
    };
  }, [open, isCitizen, user]);

  useEffect(() => {
    if (open) {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
      setTimeout(() => inputRef.current?.focus(), 80);
    }
  }, [open, messages.length, sending]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const contextPayload = useMemo(
    () => buildAnonymizedChatContext(savedCity, myRequests, alerts, shelters),
    [savedCity, myRequests, alerts, shelters]
  );

  const openRoute = useCallback(
    (to: string) => {
      setOpen(false);
      navigate(to);
    },
    [navigate]
  );

  const buildFallbackReply = useCallback(
    (risk: ChatRisk): { text: string; actions: ChatActionButton[] } => {
      if (risk === 'self_harm') {
        return {
          text: t('assistant.fallback.selfHarm'),
          actions: [{ label: t('nav.requestHelp'), to: '/request-help' }],
        };
      }
      if (risk === 'emergency') {
        return {
          text: t('assistant.fallback.emergency'),
          actions: [
            { label: t('nav.requestHelp'), to: '/request-help' },
            { label: t('nav.sheltersShort'), to: '/shelters' },
          ],
        };
      }
      return {
        text: t('assistant.fallback.general'),
        actions: [
          { label: t('nav.requestHelp'), to: '/request-help' },
          { label: t('nav.myRequests'), to: '/my-requests' },
          { label: t('nav.sheltersShort'), to: '/shelters' },
        ],
      };
    },
    [t]
  );

  const sendMessage = useCallback(
    async (rawText: string) => {
      const trimmed = rawText.trim().slice(0, CHAT_MAX_MESSAGE_LEN);
      if (!trimmed || sending || !user) {
        return;
      }

      const localRisk: ChatRisk = detectLocalSelfHarm(trimmed)
        ? 'self_harm'
        : detectLocalEmergency(trimmed)
          ? 'emergency'
          : 'none';
      const localLang = detectEmergencyLanguage(trimmed);
      const localType = detectEmergencyType(trimmed);
      const localFixedText =
        localRisk === 'emergency' ? getFixedEmergencyText(localType, localLang) : undefined;

      const userMsg: ChatMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: trimmed,
      };
      const priorHistory = messages;
      setMessages((prev) => [...prev, userMsg]);
      setInput('');
      setSending(true);
      setAiOffline(false);

      try {
        const idToken = await user.getIdToken();
        const res = await sendCitizenChatMessage(idToken, trimmed, priorHistory, contextPayload);

        if (res.ok) {
          const finalRisk: ChatRisk =
            localRisk === 'self_harm'
              ? 'self_harm'
              : localRisk === 'emergency' && res.risk === 'none'
                ? 'emergency'
                : res.risk;

          const resolvedFixed =
            finalRisk === 'emergency'
              ? res.fixedSafetyText || localFixedText || getFixedEmergencyText(localType, localLang)
              : undefined;

          setMessages((prev) => [
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: 'assistant',
              text: resolvedFixed ?? res.reply,
              fixedSafetyText: resolvedFixed,
              followUp: finalRisk === 'emergency' ? res.followUp : undefined,
              risk: finalRisk,
              actions:
                finalRisk === 'emergency'
                  ? [{ label: REQUEST_HELP_LABELS[localLang], to: '/request-help' }]
                  : res.actions,
            },
          ]);
        } else {
          setAiOffline(true);
          const effectiveRisk = res.risk !== 'none' ? res.risk : localRisk;
          if (effectiveRisk === 'emergency') {
            const fixedText = localFixedText || getFixedEmergencyText(localType, localLang);
            setMessages((prev) => [
              ...prev,
              {
                id: `a-${Date.now()}`,
                role: 'assistant',
                text: fixedText,
                fixedSafetyText: fixedText,
                risk: 'emergency',
                actions: [{ label: REQUEST_HELP_LABELS[localLang], to: '/request-help' }],
                isFallback: true,
              },
            ]);
          } else {
            const fb = buildFallbackReply(effectiveRisk);
            setMessages((prev) => [
              ...prev,
              {
                id: `a-${Date.now()}`,
                role: 'assistant',
                text: fb.text,
                risk: effectiveRisk,
                actions: fb.actions,
                isFallback: true,
              },
            ]);
          }
        }
      } catch {
        setAiOffline(true);
        if (localRisk === 'emergency') {
          const fixedText = localFixedText || getFixedEmergencyText(localType, localLang);
          setMessages((prev) => [
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: 'assistant',
              text: fixedText,
              fixedSafetyText: fixedText,
              risk: 'emergency',
              actions: [{ label: REQUEST_HELP_LABELS[localLang], to: '/request-help' }],
              isFallback: true,
            },
          ]);
        } else {
          const fb = buildFallbackReply(localRisk);
          setMessages((prev) => [
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: 'assistant',
              text: fb.text,
              risk: localRisk,
              actions: fb.actions,
              isFallback: true,
            },
          ]);
        }
      } finally {
        setSending(false);
      }
    },
    [buildFallbackReply, contextPayload, messages, sending, user]
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(input);
  };

  if (!isCitizen) {
    return null;
  }

  return (
    <>
      {/* Floating round button — clears mobile bottom nav (h-16) */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={t('assistant.openButton')}
          className="fixed bottom-20 right-4 lg:bottom-6 lg:right-6 z-40 w-14 h-14 rounded-full bg-navy-900 text-white shadow-lg border border-white/15 hover:bg-navy-800 active:scale-95 transition-all inline-flex items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy-900 print:hidden"
        >
          <MessageCircle className="w-6 h-6" aria-hidden="true" />
        </button>
      )}

      {/* Chat panel: full screen on mobile, compact floating card on desktop */}
      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('assistant.title')}
          className="fixed inset-0 sm:inset-auto sm:bottom-6 sm:right-6 z-50 flex flex-col bg-white sm:w-[390px] sm:h-[580px] sm:max-h-[82vh] sm:rounded-2xl sm:shadow-2xl sm:border sm:border-slate-200 overflow-hidden print:hidden"
        >
          {/* Header */}
          <header className="flex items-center justify-between gap-3 bg-navy-900 text-white px-4 py-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-full bg-white/10 inline-flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5 text-emerald-300" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display font-bold text-sm leading-tight truncate">
                  {t('assistant.title')}
                </h2>
                <p className="text-[11px] text-slate-300 truncate">{t('assistant.subtitle')}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={t('assistant.closeButton')}
              className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-slate-200 hover:bg-white/10 hover:text-white shrink-0"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </header>

          {/* Messages */}
          <div
            ref={scrollRef}
            className="flex-1 overflow-y-auto px-4 py-3 space-y-3 bg-slate-50/70"
          >
            {/* Welcome & quick topic chips */}
            {messages.length === 0 && (
              <div className="space-y-3">
                <div className="rounded-xl bg-white border border-slate-200 p-3.5 text-sm text-slate-800 space-y-1.5 shadow-sm">
                  <p className="font-semibold text-navy-900">{t('assistant.welcomeTitle')}</p>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {t('assistant.welcomeBody')}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    {t('assistant.quickTopicsTitle')}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_TOPIC_KEYS.map((key) => {
                      const promptText = t(`assistant.quickTopics.${key}`);
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => void sendMessage(promptText)}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-navy-700 hover:text-navy-900 transition-colors text-left"
                        >
                          {promptText}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'} gap-1.5`}
              >
                {/* Fixed emergency safety text FIRST, then Call 112 / Call 108 / Request Help buttons, then optional single short AI line */}
                {msg.role === 'assistant' && msg.risk === 'emergency' && (
                  <div className="w-full space-y-2">
                    <div className="w-full rounded-xl border-2 border-red-300 bg-red-50 p-3.5 space-y-3 text-sm text-red-950 shadow-sm">
                      <div className="font-bold flex items-center gap-1.5 text-red-800 text-xs uppercase tracking-wide">
                        <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                        {t('assistant.safety.call112Now')}
                      </div>
                      <div className="whitespace-pre-line leading-relaxed font-medium text-[13px] text-slate-900">
                        {msg.fixedSafetyText || msg.text}
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <a
                          href="tel:112"
                          className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-700"
                        >
                          <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
                          {t('assistant.safety.call112')}
                        </a>
                        <a
                          href="tel:108"
                          className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-red-300 px-3 py-1.5 text-xs font-bold text-red-800 hover:bg-red-100"
                        >
                          <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
                          {t('assistant.safety.call108')}
                        </a>
                        <button
                          type="button"
                          onClick={() => openRoute('/request-help')}
                          className="inline-flex items-center gap-1 rounded-lg bg-navy-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-navy-800"
                        >
                          {t('nav.requestHelp')}
                          <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    {msg.followUp && (
                      <div className="max-w-[92%] rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs text-slate-700 leading-relaxed shadow-sm">
                        {msg.followUp}
                      </div>
                    )}
                  </div>
                )}

                {/* Supportive banner for self-harm */}
                {msg.role === 'assistant' && msg.risk === 'self_harm' && (
                  <div className="w-full rounded-xl border-2 border-blue-200 bg-blue-50 p-3 space-y-2 text-xs text-blue-950">
                    <div className="font-bold flex items-center gap-1.5 text-blue-900">
                      <HeartHandshake className="w-4 h-4 shrink-0" aria-hidden="true" />
                      {t('assistant.safety.supportTitle')}
                    </div>
                    <p className="text-blue-900">{t('assistant.safety.reachSomeone')}</p>
                    <div className="flex flex-wrap gap-2">
                      <a
                        href="tel:14416"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-800"
                      >
                        <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
                        {t('assistant.safety.teleManas')}
                      </a>
                      <a
                        href="tel:112"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-blue-300 px-3 py-1.5 text-xs font-bold text-blue-900 hover:bg-blue-100"
                      >
                        <PhoneCall className="w-3.5 h-3.5" aria-hidden="true" />
                        {t('assistant.safety.call112')}
                      </a>
                    </div>
                  </div>
                )}

                {/* Standard message bubble (skip for emergency since fixed safety text is rendered above) */}
                {!(msg.role === 'assistant' && msg.risk === 'emergency') && (
                  <div
                    className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-line leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-navy-900 text-white rounded-br-sm'
                        : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm shadow-sm'
                    }`}
                  >
                    {msg.text}
                  </div>
                )}

                {msg.role === 'assistant' &&
                  msg.risk !== 'emergency' &&
                  msg.actions &&
                  msg.actions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 max-w-[92%]">
                      {msg.actions.map((act) => (
                        <button
                          key={`${msg.id}-${act.to}`}
                          type="button"
                          onClick={() => openRoute(act.to)}
                          className="inline-flex items-center gap-1 rounded-lg border border-navy-700/20 bg-navy-900/5 px-2.5 py-1 text-xs font-semibold text-navy-900 hover:bg-navy-900 hover:text-white transition-colors"
                        >
                          {act.label}
                          <ArrowUpRight className="w-3 h-3 shrink-0" aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  )}
              </div>
            ))}

            {sending && (
              <div className="flex items-center gap-2 text-xs text-slate-500 pl-1">
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>{t('assistant.thinking')}</span>
              </div>
            )}

            {/* Quick answers + emergency numbers if AI is unavailable */}
            {aiOffline && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2 text-xs text-amber-950">
                <div className="font-semibold">{t('assistant.offlineBanner')}</div>
                <div className="flex flex-wrap gap-1.5">
                  <a
                    href="tel:112"
                    className="inline-flex items-center gap-1 rounded bg-red-600 px-2.5 py-1 font-bold text-white"
                  >
                    112
                  </a>
                  <a
                    href="tel:108"
                    className="inline-flex items-center gap-1 rounded bg-white border border-amber-300 px-2.5 py-1 font-semibold text-amber-900"
                  >
                    108
                  </a>
                  <a
                    href="tel:14416"
                    className="inline-flex items-center gap-1 rounded bg-white border border-amber-300 px-2.5 py-1 font-semibold text-amber-900"
                  >
                    Tele-MANAS 14416
                  </a>
                </div>
              </div>
            )}
          </div>

          {/* Input */}
          <footer className="border-t border-slate-200 bg-white px-3 py-2.5 pb-safe shrink-0 space-y-1.5">
            <form onSubmit={handleSubmit} className="flex items-center gap-2">
              <label htmlFor="citizen-chat-input" className="sr-only">
                {t('assistant.inputPlaceholder')}
              </label>
              <input
                ref={inputRef}
                id="citizen-chat-input"
                type="text"
                value={input}
                maxLength={CHAT_MAX_MESSAGE_LEN}
                onChange={(e) => setInput(e.target.value)}
                placeholder={t('assistant.inputPlaceholder')}
                disabled={sending}
                className="flex-1 min-w-0 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus:border-navy-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-navy-700/20"
              />
              <button
                type="submit"
                disabled={sending || !input.trim()}
                aria-label={t('assistant.sendButton')}
                className="w-10 h-10 rounded-xl bg-navy-900 text-white hover:bg-navy-800 disabled:opacity-50 inline-flex items-center justify-center shrink-0 transition-colors"
              >
                <Send className="w-4 h-4" aria-hidden="true" />
              </button>
            </form>
            <p className="text-[10px] text-slate-500 text-center leading-tight">
              {t('assistant.privacyFooter')}
            </p>
          </footer>
        </div>
      )}
    </>
  );
}
