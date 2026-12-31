import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Send,
  Bot,
  Trash2,
  Film,
  Tv,
  Sparkles,
  ShieldAlert,
  FileVideo,
  Subtitles,
  Play,
  Pause,
  Volume2,
  VolumeX,
  SkipBack,
  SkipForward,
  X,
  Minimize2,
  Maximize2,
  RotateCcw,
  Radio,
  ExternalLink,
  CheckCircle2,
  Loader2,
  AlertCircle,
  Terminal,
  MessageSquare,
  PanelRightClose,
  PanelRightOpen,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  ConsoleLogEntry,
  WorkerEnvVar,
  WorkerRequestData,
  WorkerResponseData,
} from '../types/worker';
import {
  executeWorkerSandbox,
  getSimulatedTelegramOutbox,
  clearSimulatedTelegramOutbox,
  subscribeSimulatedTelegramOutbox,
  SimulatedTelegramBotMessage,
  SimulatedKVNamespace,
} from '../utils/workerSandbox';
import {
  parseTelegramMessage,
  telegramMessageToPlainText,
  TelegramAstNode,
} from '../utils/telegramMarkdownV2';
import { RequestWorkbench } from './RequestWorkbench';
import { ResponseInspector } from './ResponseInspector';

interface TelegramBotSimulatorProps {
  workerCode: string;
  envVars: WorkerEnvVar[];
  kvNamespace: SimulatedKVNamespace;
  kvTick: number;
  requestData: WorkerRequestData;
  onChangeRequestData: (data: WorkerRequestData) => void;
  response: WorkerResponseData | null;
  onUpdateResponse: (res: WorkerResponseData, logs: ConsoleLogEntry[]) => void;
  logs: ConsoleLogEntry[];
  onClearLogs: () => void;
  onDispatchWorkerStream: (payload: Record<string, unknown>) => Promise<any>;
  onDispatchWorkerImportBatch: (payload: Record<string, unknown>) => Promise<any>;
  onOpenMiniAppTab: () => void;
}

interface UserChatMessage {
  id: string;
  text: string;
  timestamp: string;
}

type StreamPipelineStage =
  | 'idle'
  | 'bot_sending'
  | 'preparing_player'
  | 'playing'
  | 'playing_muted'
  | 'fallback_playing'
  | 'paused'
  | 'blocked'
  | 'ready_manual';

const AUTOPLAY_STORAGE_KEY = 'tp_bot_sim_autoplay_v1';
const SIMULATED_STREAM_DEFAULT_DURATION_SEC = 180;
const FRESH_MEDIA_AUTOPLAY_WINDOW_MS = 30_000;
const PLAYER_PREPARE_HANDOFF_MS = 320;

// Persists across tab switches so older chat history is never replayed unexpectedly
let lastAutoPlayedGlobalMsgId = 0;

function isLikelyMediaDeliveryButton(btn: { text: string; callback_data?: string }): boolean {
  const combined = `${btn.text || ''} ${btn.callback_data || ''}`.toLowerCase();
  return /(▶|abspielen|stream|watch|play|deliver|send_vid|send_ep|copy|chunk|film senden|folge senden|jetzt schauen|starten|dl_|vid_|ep_)/.test(
    combined
  );
}

function getPipelinePresentation(
  stage: StreamPipelineStage,
  opts: { autoTriggered: boolean; method?: string; customHint?: string }
): {
  headline: string;
  subline: string;
  step1: 'pending' | 'active' | 'done';
  step2: 'pending' | 'active' | 'done';
  step3: 'pending' | 'active' | 'done' | 'warn';
  tone: 'sky' | 'emerald' | 'amber' | 'slate';
} {
  const methodTag = opts.method ? ` (${opts.method})` : '';
  switch (stage) {
    case 'bot_sending':
      return {
        headline: 'Bot sendet Medium…',
        subline: opts.customHint
          ? `Anfrage „${opts.customHint.slice(0, 42)}“ läuft über Telegram Bot API`
          : 'Warte auf Zustellung über Telegram Bot API…',
        step1: 'active',
        step2: 'pending',
        step3: 'pending',
        tone: 'sky',
      };
    case 'preparing_player':
      return {
        headline: 'Bereite Media3 ExoPlayer vor…',
        subline: `Bot-Medium empfangen${methodTag} · Initialisiere Stream-Decoder`,
        step1: 'done',
        step2: 'active',
        step3: 'pending',
        tone: 'sky',
      };
    case 'playing':
      return {
        headline: 'Wiedergabe gestartet',
        subline: `${opts.autoTriggered ? 'Auto-Play aktiv' : 'Direktstart'}${methodTag} · Stream läuft`,
        step1: 'done',
        step2: 'done',
        step3: 'done',
        tone: 'emerald',
      };
    case 'playing_muted':
      return {
        headline: 'Wiedergabe gestartet (stumm)',
        subline: `Browser-Autoplay-Schutz aktiv${methodTag} · Ton per Klick aktivierbar`,
        step1: 'done',
        step2: 'done',
        step3: 'warn',
        tone: 'amber',
      };
    case 'fallback_playing':
      return {
        headline: 'Wiedergabe gestartet (Stream-Fallback)',
        subline: `TelePort-Stream-Fallback übernommen${methodTag} · Stream läuft`,
        step1: 'done',
        step2: 'done',
        step3: 'done',
        tone: 'emerald',
      };
    case 'paused':
      return {
        headline: 'Wiedergabe pausiert',
        subline: `Player bereit${methodTag} · Klicke auf „Abspielen“ zum Fortsetzen`,
        step1: 'done',
        step2: 'done',
        step3: 'warn',
        tone: 'slate',
      };
    case 'blocked':
      return {
        headline: 'Autoplay blockiert – Klick zum Starten',
        subline: 'Browser erfordert direkte Benutzerinteraktion für diesen Stream',
        step1: 'done',
        step2: 'done',
        step3: 'warn',
        tone: 'amber',
      };
    case 'ready_manual':
      return {
        headline: 'Bot-Medium empfangen · Auto-Play aus',
        subline: `Bereit zur Wiedergabe${methodTag} · manueller Start erforderlich`,
        step1: 'done',
        step2: 'pending',
        step3: 'pending',
        tone: 'amber',
      };
    default:
      return {
        headline: '',
        subline: '',
        step1: 'pending',
        step2: 'pending',
        step3: 'pending',
        tone: 'slate',
      };
  }
}

function isSafeExternalUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  return /^(https?:\/\/|tg:\/\/)/i.test(rawUrl.trim());
}

function isPlayableBotMedia(msg: SimulatedTelegramBotMessage): boolean {
  if (!msg) return false;
  if (
    msg.mediaKind === 'video' ||
    msg.mediaKind === 'document_video' ||
    msg.mediaKind === 'animation' ||
    msg.mediaKind === 'audio'
  ) {
    return true;
  }
  if (
    msg.method === 'sendVideo' ||
    msg.method === 'copyMessage' ||
    msg.method === 'copyMessages' ||
    msg.method === 'sendAnimation' ||
    msg.method === 'sendAudio'
  ) {
    return true;
  }
  if (msg.method === 'sendDocument' && msg.videoFileId) {
    const combined = `${msg.videoFileId} ${msg.text || ''} ${msg.fileName || ''}`.toLowerCase();
    return !/\.(srt|vtt|ass|ssa|sub)(\b|$)|untertitel|subtitle|sub_/.test(combined);
  }
  return false;
}

function getDirectPlayableUrl(msg: SimulatedTelegramBotMessage | null): string | null {
  if (!msg) return null;
  const candidate = (msg.mediaUrl || msg.videoFileId || '').trim();
  if (!candidate) return null;
  if (/^(blob:|data:(video|audio)\/)/i.test(candidate)) return candidate;
  if (/^https?:\/\/.+/i.test(candidate)) {
    const hasMediaExt = /\.(mp4|webm|m4v|mov|m3u8|ogg|mp3|wav)(\?.*)?$/i.test(candidate);
    if (
      hasMediaExt ||
      msg.mediaKind === 'video' ||
      msg.mediaKind === 'audio' ||
      msg.mediaKind === 'animation'
    ) {
      return candidate;
    }
  }
  return null;
}

function extractMediaTitle(msg: SimulatedTelegramBotMessage): string {
  const plainFull = telegramMessageToPlainText(msg.text || '', msg.parseMode);
  const firstLine = plainFull
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (firstLine) return firstLine.slice(0, 72);
  if (msg.fileName) return msg.fileName;
  const collapsed = plainFull.replace(/\s+/g, ' ').trim();
  if (collapsed) return collapsed.slice(0, 72);
  return msg.method === 'sendAudio' ? 'Telegram Audio-Stream' : 'Telegram Video-Stream';
}

function formatPlaybackTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const TelegramSpoilerInline: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [revealed, setRevealed] = useState(false);
  return (
    <button
      type="button"
      onClick={() => setRevealed((prev) => !prev)}
      title={revealed ? 'Spoiler wieder verbergen' : 'Klicken zum Aufdecken (Telegram Spoiler)'}
      className={`inline align-baseline px-1 py-0.25 rounded transition-all cursor-pointer text-left ${
        revealed
          ? 'bg-sky-500/15 text-slate-100'
          : 'bg-slate-600/80 text-transparent select-none blur-[3px] hover:bg-slate-500/80'
      }`}
    >
      {children}
    </button>
  );
};

const TelegramBlockquoteBlock: React.FC<{
  expandable: boolean;
  children: React.ReactNode;
}> = ({ expandable, children }) => {
  const [expanded, setExpanded] = useState(!expandable);
  return (
    <blockquote className="relative my-1.5 border-l-[3px] border-sky-400/75 bg-sky-500/[0.08] rounded-r-md pl-2.5 pr-2 py-1.5 text-slate-200/95">
      <div className={!expanded ? 'line-clamp-2 overflow-hidden' : ''}>{children}</div>
      {expandable && (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="mt-1 inline-flex items-center gap-0.5 text-[10.5px] font-semibold text-sky-400 hover:text-sky-300 cursor-pointer"
        >
          {expanded ? (
            <>
              <ChevronUp className="w-3 h-3" />
              <span>Einklappen</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3 h-3" />
              <span>Mehr anzeigen</span>
            </>
          )}
        </button>
      )}
    </blockquote>
  );
};

function renderTelegramAstNodes(nodes: TelegramAstNode[], keyPrefix: string): React.ReactNode {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}_${idx}`;
    switch (node.type) {
      case 'text':
        return <React.Fragment key={key}>{node.value}</React.Fragment>;
      case 'break':
        return <br key={key} />;
      case 'bold':
        return (
          <strong key={key} className="font-semibold text-white">
            {renderTelegramAstNodes(node.children, key)}
          </strong>
        );
      case 'italic':
        return (
          <em key={key} className="italic text-slate-200">
            {renderTelegramAstNodes(node.children, key)}
          </em>
        );
      case 'underline':
        return (
          <u key={key} className="underline decoration-slate-300/80 underline-offset-2">
            {renderTelegramAstNodes(node.children, key)}
          </u>
        );
      case 'strike':
        return (
          <s key={key} className="line-through opacity-75">
            {renderTelegramAstNodes(node.children, key)}
          </s>
        );
      case 'spoiler':
        return (
          <TelegramSpoilerInline key={key}>
            {renderTelegramAstNodes(node.children, key)}
          </TelegramSpoilerInline>
        );
      case 'code':
        return (
          <code
            key={key}
            className="px-1.5 py-0.5 rounded bg-[#0c141d]/90 border border-slate-700/60 font-mono text-[11.5px] text-sky-200"
          >
            {node.value}
          </code>
        );
      case 'pre':
        return (
          <div
            key={key}
            className="my-1.5 rounded-lg bg-[#0b121b] border border-slate-700/60 overflow-hidden"
          >
            {node.language && (
              <div className="px-2.5 py-0.5 bg-slate-800/70 border-b border-slate-700/50 text-[10px] font-mono uppercase tracking-wider text-sky-300">
                {node.language}
              </div>
            )}
            <pre className="p-2.5 font-mono text-[11.5px] leading-relaxed text-slate-200 overflow-x-auto">
              <code>{node.value}</code>
            </pre>
          </div>
        );
      case 'link':
        return (
          <a
            key={key}
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sky-400 underline decoration-sky-400/50 underline-offset-2 hover:text-sky-300"
          >
            {renderTelegramAstNodes(node.children, key)}
          </a>
        );
      case 'custom_emoji':
        return (
          <span key={key} title={`Telegram Custom Emoji #${node.emojiId}`}>
            {node.fallback}
          </span>
        );
      case 'blockquote':
        return (
          <TelegramBlockquoteBlock key={key} expandable={node.expandable}>
            {renderTelegramAstNodes(node.children, key)}
          </TelegramBlockquoteBlock>
        );
      default:
        return null;
    }
  });
}

const TelegramFormattedMessage: React.FC<{
  text: string;
  parseMode?: string;
}> = React.memo(({ text, parseMode }) => {
  const parsed = useMemo(() => parseTelegramMessage(text, parseMode), [text, parseMode]);
  return <>{renderTelegramAstNodes(parsed.nodes, 'tg')}</>;
});

const MDV2_DEMO_SAMPLE = [
  '🍿 *TelePort MarkdownV2 Vorschau*',
  'Unterstützt _Kursiv_, __Unterstrichen__, ~Durchgestrichen~ und ||Spoiler\\-Text zum Aufdecken||\\.',
  '',
  '🎬 *Beispiel:* [The Dark Knight \\(2008\\)](https://www.themoviedb.org/movie/155)',
  '📌 Befehl: `/stream m_155` · Qualität: `1080p HDR`',
  '',
  '**>Aufklappbares Telegram\\-Zitat \\(Expandable Blockquote\\)',
  '>Zeile 2: Alle 18 reservierten Zeichen \\(\\_ \\* \\[ \\] \\( \\) \\~ \\` \\> \\# \\+ \\- \\= \\| \\{ \\} \\. \\!\\) werden exakt nach Bot\\-API\\-Spec gerendert\\.',
  '>Zeile 3: Ideal zum Prüfen von Karten, Episodenlisten und Admin\\-Meldungen\\.||',
  '',
  '```json',
  '{ "parse_mode": "MarkdownV2", "status": "ok" }',
  '```',
].join('\n');

export const TelegramBotSimulator: React.FC<TelegramBotSimulatorProps> = ({
  workerCode,
  envVars,
  kvNamespace,
  kvTick,
  requestData,
  onChangeRequestData,
  response,
  onUpdateResponse,
  logs,
  onClearLogs,
  onDispatchWorkerStream,
  onDispatchWorkerImportBatch,
  onOpenMiniAppTab,
}) => {
  const [botMessages, setBotMessages] = useState<SimulatedTelegramBotMessage[]>(() =>
    getSimulatedTelegramOutbox()
  );
  const [userMessages, setUserMessages] = useState<UserChatMessage[]>([]);
  const [inputText, setInputText] = useState<string>('');
  const [isSending, setIsSending] = useState<boolean>(false);
  const [compactPane, setCompactPane] = useState<'chat' | 'inspector'>('chat');
  const [showDesktopInspector, setShowDesktopInspector] = useState<boolean>(true);
  const [localPreviewMessages, setLocalPreviewMessages] = useState<SimulatedTelegramBotMessage[]>([]);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const allBotMessages = useMemo(
    () => [...botMessages, ...localPreviewMessages].sort((a, b) => a.id - b.id),
    [botMessages, localPreviewMessages]
  );

  const handleInsertMarkdownV2Demo = useCallback(() => {
    const now = Date.now();
    setLocalPreviewMessages((prev) => [
      ...prev.slice(-4),
      {
        id: now,
        chatId: '100998877',
        method: 'sendMessage',
        text: MDV2_DEMO_SAMPLE,
        parseMode: 'MarkdownV2',
        timestamp: new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        createdAtMs: now,
      },
    ]);
  }, []);

  // Automatic In-UI Bot Media Player State
  const [autoPlayEnabled, setAutoPlayEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(AUTOPLAY_STORAGE_KEY);
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [activeMedia, setActiveMedia] = useState<SimulatedTelegramBotMessage | null>(null);
  const [isPlayerMinimized, setIsPlayerMinimized] = useState<boolean>(false);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [autoplayMutedFallback, setAutoplayMutedFallback] = useState<boolean>(false);
  const [needsUserGesture, setNeedsUserGesture] = useState<boolean>(false);
  const [urlFallbackActive, setUrlFallbackActive] = useState<boolean>(false);
  const [lastTriggerWasAuto, setLastTriggerWasAuto] = useState<boolean>(false);
  const [simCurrentTime, setSimCurrentTime] = useState<number>(0);
  const [simDuration, setSimDuration] = useState<number>(SIMULATED_STREAM_DEFAULT_DURATION_SEC);
  const [pipelineStage, setPipelineStage] = useState<StreamPipelineStage>('idle');
  const [pipelineHint, setPipelineHint] = useState<string>('');
  const [pendingManualMedia, setPendingManualMedia] = useState<SimulatedTelegramBotMessage | null>(
    null
  );

  const mediaElRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const pendingAutoStartRef = useRef<boolean>(false);
  const pendingUserGestureRef = useRef<boolean>(false);
  const appliedStartTimestampMsgIdRef = useRef<number | null>(null);
  const initializedMountRef = useRef<boolean>(false);
  const prepareTimerRef = useRef<number | null>(null);

  const clearPrepareTimer = useCallback(() => {
    if (prepareTimerRef.current !== null) {
      window.clearTimeout(prepareTimerRef.current);
      prepareTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearPrepareTimer();
    };
  }, [clearPrepareTimer]);

  const playableBotMessages = useMemo(
    () => botMessages.filter((m) => isPlayableBotMedia(m)),
    [botMessages]
  );

  const activeMediaIndex = useMemo(() => {
    if (!activeMedia) return -1;
    return playableBotMessages.findIndex((m) => m.id === activeMedia.id);
  }, [activeMedia, playableBotMessages]);

  const directMediaUrl = useMemo(() => getDirectPlayableUrl(activeMedia), [activeMedia]);
  const useHtml5MediaEngine = Boolean(directMediaUrl && !urlFallbackActive);

  useEffect(() => {
    try {
      localStorage.setItem(AUTOPLAY_STORAGE_KEY, autoPlayEnabled ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [autoPlayEnabled]);

  const attemptHtml5Play = useCallback(
    async (el: HTMLVideoElement | HTMLAudioElement | null, fromUserGesture: boolean) => {
      if (!el) return;
      try {
        if (fromUserGesture) {
          el.muted = false;
          setIsMuted(false);
          setAutoplayMutedFallback(false);
        }
        await el.play();
        pendingAutoStartRef.current = false;
        setNeedsUserGesture(false);
        setIsPlaying(true);
        setPipelineStage(el.muted && !fromUserGesture ? 'playing_muted' : 'playing');
      } catch (err: any) {
        const errName = String(err?.name || '');
        if (errName === 'AbortError') return;
        // Browser blocked unmuted autoplay -> immediately retry muted for reliable auto-start
        try {
          el.muted = true;
          setIsMuted(true);
          setAutoplayMutedFallback(true);
          await el.play();
          pendingAutoStartRef.current = false;
          setNeedsUserGesture(false);
          setIsPlaying(true);
          setPipelineStage('playing_muted');
        } catch {
          pendingAutoStartRef.current = false;
          setNeedsUserGesture(true);
          setIsPlaying(false);
          setPipelineStage('blocked');
        }
      }
    },
    []
  );

  const startMediaPlayback = useCallback(
    (
      msg: SimulatedTelegramBotMessage,
      opts?: { autoTriggered?: boolean; fromUserGesture?: boolean }
    ) => {
      const autoTriggered = Boolean(opts?.autoTriggered);
      const fromUserGesture = Boolean(opts?.fromUserGesture);
      const initialStart = Math.max(0, Number(msg.startTimestamp || 0));
      const hasDirectUrl = Boolean(getDirectPlayableUrl(msg));

      clearPrepareTimer();
      lastAutoPlayedGlobalMsgId = Math.max(lastAutoPlayedGlobalMsgId, msg.id);
      appliedStartTimestampMsgIdRef.current = null;
      setPendingManualMedia(null);
      setActiveMedia(msg);
      setIsPlayerMinimized(false);
      setUrlFallbackActive(false);
      setNeedsUserGesture(false);
      setAutoplayMutedFallback(false);
      setLastTriggerWasAuto(autoTriggered);
      setSimCurrentTime(initialStart);
      setSimDuration(Math.max(SIMULATED_STREAM_DEFAULT_DURATION_SEC, initialStart + 120));
      setPipelineHint(extractMediaTitle(msg));
      setPipelineStage('preparing_player');

      if (hasDirectUrl) {
        pendingAutoStartRef.current = true;
        pendingUserGestureRef.current = fromUserGesture;
        setIsPlaying(false);
        if (fromUserGesture) {
          setIsMuted(false);
        }
      } else {
        pendingAutoStartRef.current = false;
        pendingUserGestureRef.current = false;
        setIsPlaying(false);
        prepareTimerRef.current = window.setTimeout(() => {
          prepareTimerRef.current = null;
          setIsPlaying(true);
          setPipelineStage('playing');
        }, PLAYER_PREPARE_HANDOFF_MS);
      }
    },
    [clearPrepareTimer]
  );

  const stopAndClosePlayer = useCallback(() => {
    clearPrepareTimer();
    const el = mediaElRef.current;
    if (el) {
      try {
        el.pause();
      } catch {
        // ignore
      }
    }
    pendingAutoStartRef.current = false;
    setActiveMedia(null);
    setPendingManualMedia(null);
    setIsPlaying(false);
    setNeedsUserGesture(false);
    setAutoplayMutedFallback(false);
    setUrlFallbackActive(false);
    setPipelineStage('idle');
    setPipelineHint('');
  }, [clearPrepareTimer]);

  useEffect(() => {
    const unsub = subscribeSimulatedTelegramOutbox((msgs) => {
      setBotMessages([...msgs]);
    });
    return unsub;
  }, []);

  // Live-sync active media metadata if edited in-place (e.g., editMessageMedia adding TMDB cover)
  useEffect(() => {
    if (!activeMedia) return;
    const latest = botMessages.find((m) => m.id === activeMedia.id);
    if (!latest) return;
    if (
      latest.text !== activeMedia.text ||
      latest.coverUrl !== activeMedia.coverUrl ||
      latest.photoUrl !== activeMedia.photoUrl ||
      latest.videoFileId !== activeMedia.videoFileId ||
      latest.mediaUrl !== activeMedia.mediaUrl
    ) {
      setActiveMedia(latest);
    }
  }, [botMessages, activeMedia]);

  // Reliable auto-play trigger for newly received bot media messages
  useEffect(() => {
    if (playableBotMessages.length === 0) {
      initializedMountRef.current = true;
      return;
    }

    const unseenPlayable = playableBotMessages.filter((m) => m.id > lastAutoPlayedGlobalMsgId);

    if (!initializedMountRef.current) {
      initializedMountRef.current = true;
      if (unseenPlayable.length > 0) {
        const now = Date.now();
        const freshUnseen = unseenPlayable.filter(
          (m) => typeof m.createdAtMs === 'number' && now - m.createdAtMs <= FRESH_MEDIA_AUTOPLAY_WINDOW_MS
        );
        const maxId = unseenPlayable[unseenPlayable.length - 1].id;
        if (autoPlayEnabled && freshUnseen.length > 0) {
          // Start the first item of a newly delivered burst (e.g. Chunk 0 / Episode 1)
          startMediaPlayback(freshUnseen[0], { autoTriggered: true });
          lastAutoPlayedGlobalMsgId = maxId;
        } else {
          // Do not unexpectedly blast stale historical messages on cold mount
          lastAutoPlayedGlobalMsgId = maxId;
        }
      }
      return;
    }

    if (unseenPlayable.length > 0) {
      const maxId = unseenPlayable[unseenPlayable.length - 1].id;
      if (autoPlayEnabled) {
        // Play the first item in a newly arrived burst so multi-chunk / batch deliveries start from #1
        startMediaPlayback(unseenPlayable[0], { autoTriggered: true });
      } else {
        setPendingManualMedia(unseenPlayable[0]);
        setPipelineHint(extractMediaTitle(unseenPlayable[0]));
        setPipelineStage('ready_manual');
      }
      lastAutoPlayedGlobalMsgId = maxId;
    }
  }, [playableBotMessages, autoPlayEnabled, startMediaPlayback]);

  // Trigger HTML5 <video>/<audio> play reliably when activeMedia / engine changes
  useEffect(() => {
    if (!activeMedia || !useHtml5MediaEngine) return;
    const el = mediaElRef.current;
    if (!el) return;
    if (pendingAutoStartRef.current) {
      void attemptHtml5Play(el, pendingUserGestureRef.current);
    }
  }, [activeMedia?.id, directMediaUrl, useHtml5MediaEngine, attemptHtml5Play]);

  // Smooth playback clock for simulated Telegram file_id / copyMessage streams + auto-advance
  useEffect(() => {
    if (!activeMedia || useHtml5MediaEngine || !isPlaying) return;
    const timer = window.setInterval(() => {
      setSimCurrentTime((prev) => {
        const next = prev + 0.25;
        if (next >= simDuration) {
          return simDuration;
        }
        return next;
      });
    }, 250);
    return () => window.clearInterval(timer);
  }, [activeMedia, useHtml5MediaEngine, isPlaying, simDuration]);

  // Auto-advance to next bot media message when simulated stream reaches end
  useEffect(() => {
    if (!activeMedia || useHtml5MediaEngine || !isPlaying) return;
    if (simCurrentTime < simDuration) return;
    if (autoPlayEnabled && activeMediaIndex >= 0 && activeMediaIndex + 1 < playableBotMessages.length) {
      startMediaPlayback(playableBotMessages[activeMediaIndex + 1], { autoTriggered: true });
    } else {
      setIsPlaying(false);
      setPipelineStage('paused');
    }
  }, [
    simCurrentTime,
    simDuration,
    activeMedia,
    useHtml5MediaEngine,
    isPlaying,
    autoPlayEnabled,
    activeMediaIndex,
    playableBotMessages,
    startMediaPlayback,
  ]);

  const handleTogglePlayPause = useCallback(() => {
    if (!activeMedia) return;
    clearPrepareTimer();
    if (useHtml5MediaEngine) {
      const el = mediaElRef.current;
      if (!el) return;
      if (el.paused) {
        void attemptHtml5Play(el, true);
      } else {
        el.pause();
        setIsPlaying(false);
        setPipelineStage('paused');
      }
      return;
    }
    setIsPlaying((prev) => {
      const next = !prev;
      if (next && simCurrentTime >= simDuration) {
        setSimCurrentTime(Math.max(0, Number(activeMedia.startTimestamp || 0)));
      }
      setPipelineStage(next ? (urlFallbackActive ? 'fallback_playing' : 'playing') : 'paused');
      return next;
    });
  }, [
    activeMedia,
    clearPrepareTimer,
    useHtml5MediaEngine,
    attemptHtml5Play,
    simCurrentTime,
    simDuration,
    urlFallbackActive,
  ]);

  const handleToggleMute = useCallback(() => {
    if (useHtml5MediaEngine && mediaElRef.current) {
      const nextMuted = !mediaElRef.current.muted;
      mediaElRef.current.muted = nextMuted;
      setIsMuted(nextMuted);
      if (!nextMuted) {
        setAutoplayMutedFallback(false);
        if (isPlaying) setPipelineStage('playing');
      }
      return;
    }
    setIsMuted((prev) => !prev);
    setAutoplayMutedFallback(false);
  }, [useHtml5MediaEngine, isPlaying]);

  const handleSeekRelative = useCallback(
    (deltaSec: number) => {
      if (useHtml5MediaEngine && mediaElRef.current) {
        const el = mediaElRef.current;
        const maxDur = Number.isFinite(el.duration) ? el.duration : el.currentTime + Math.max(0, deltaSec);
        el.currentTime = Math.max(0, Math.min(maxDur, el.currentTime + deltaSec));
        return;
      }
      setSimCurrentTime((prev) => Math.max(0, Math.min(simDuration, prev + deltaSec)));
    },
    [useHtml5MediaEngine, simDuration]
  );

  const handleStepQueue = useCallback(
    (offset: -1 | 1) => {
      if (activeMediaIndex < 0) return;
      const target = playableBotMessages[activeMediaIndex + offset];
      if (target) {
        startMediaPlayback(target, { fromUserGesture: true });
      }
    },
    [activeMediaIndex, playableBotMessages, startMediaPlayback]
  );

  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [botMessages, userMessages, localPreviewMessages]);

  const buildEnvMap = useCallback(() => {
    const map: Record<string, string> = {
      ADMIN_IDS: '100998877',
      TELEGRAM_ADMIN_IDS: '100998877',
    };
    for (const v of envVars) {
      if (v.key && v.value) map[v.key] = v.value;
    }
    return map;
  }, [envVars]);

  const sendWebhookUpdate = useCallback(
    async (updatePayload: Record<string, any>, labelForUser?: string) => {
      if (!workerCode || workerCode.trim().length < 50) return;
      setIsSending(true);
      if (labelForUser) {
        setUserMessages((prev) => [
          ...prev.slice(-20),
          {
            id: `u_${Date.now()}`,
            text: labelForUser,
            timestamp: new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            }),
          },
        ]);
      }

      try {
        const webhookReq: WorkerRequestData = {
          ...requestData,
          method: 'POST',
          url: '/',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(updatePayload),
        };
        const res = await executeWorkerSandbox(
          workerCode,
          webhookReq,
          buildEnvMap(),
          kvNamespace
        );
        onUpdateResponse(res.response, res.logs);
      } finally {
        setIsSending(false);
      }
    },
    [workerCode, requestData, buildEnvMap, kvNamespace, onUpdateResponse]
  );

  // Automatically trigger /start on first open if outbox is empty
  useEffect(() => {
    if (getSimulatedTelegramOutbox().length === 0 && workerCode.length > 200) {
      sendWebhookUpdate(
        {
          update_id: Date.now(),
          message: {
            message_id: 1,
            from: { id: 100998877, is_bot: false, first_name: 'Admin', username: 'teleport_admin' },
            chat: { id: 100998877, type: 'private', first_name: 'Admin' },
            date: Math.floor(Date.now() / 1000),
            text: '/start',
          },
        },
        '/start'
      );
    }
  }, []);

  const handleSendText = (customText?: string) => {
    const txt = (customText ?? inputText).trim();
    if (!txt) return;
    if (!customText) setInputText('');

    sendWebhookUpdate(
      {
        update_id: Date.now(),
        message: {
          message_id: Math.floor(Math.random() * 90000) + 100,
          from: { id: 100998877, is_bot: false, first_name: 'Admin', username: 'teleport_admin' },
          chat: { id: 100998877, type: 'private', first_name: 'Admin' },
          date: Math.floor(Date.now() / 1000),
          text: txt,
        },
      },
      txt
    );
  };

  const handleSimulateVideoUpload = (filename: string, duration = 2700) => {
    sendWebhookUpdate(
      {
        update_id: Date.now(),
        message: {
          message_id: Math.floor(Math.random() * 90000) + 500,
          from: { id: 100998877, is_bot: false, first_name: 'Admin', username: 'teleport_admin' },
          chat: { id: 100998877, type: 'private', first_name: 'Admin' },
          date: Math.floor(Date.now() / 1000),
          caption: filename,
          video: {
            file_id: `BAACAgIAAxkB_${Date.now()}`,
            file_unique_id: `uniq_${Date.now()}`,
            file_name: filename,
            mime_type: 'video/x-matroska',
            duration,
            width: 1920,
            height: 1080,
            file_size: 1845493760,
          },
        },
      },
      `📹 Video-Upload: ${filename}`
    );
  };

  const handleSimulateSubtitleUpload = (filename: string) => {
    sendWebhookUpdate(
      {
        update_id: Date.now(),
        message: {
          message_id: Math.floor(Math.random() * 90000) + 600,
          from: { id: 100998877, is_bot: false, first_name: 'Admin', username: 'teleport_admin' },
          chat: { id: 100998877, type: 'private', first_name: 'Admin' },
          date: Math.floor(Date.now() / 1000),
          caption: filename,
          document: {
            file_id: `BQACAgIAAxkB_sub_${Date.now()}`,
            file_unique_id: `uniq_sub_${Date.now()}`,
            file_name: filename,
            mime_type: 'application/x-subrip',
            file_size: 48200,
          },
        },
      },
      `💬 Untertitel-Upload: ${filename}`
    );
  };

  const handleInlineButtonClick = (
    btn: {
      text: string;
      callback_data?: string;
      url?: string;
      web_app?: { url: string };
    },
    messageId: number
  ) => {
    if (btn.web_app) {
      onOpenMiniAppTab();
      return;
    }
    if (btn.url) {
      return;
    }
    if (btn.callback_data) {
      const expectMedia = isLikelyMediaDeliveryButton(btn);
      const prevMaxPlayableId = getSimulatedTelegramOutbox().reduce(
        (max, m) => (isPlayableBotMedia(m) && m.id > max ? m.id : max),
        0
      );
      if (expectMedia) {
        setPipelineHint(btn.text || btn.callback_data);
        setPipelineStage('bot_sending');
      }
      void sendWebhookUpdate({
        update_id: Date.now(),
        callback_query: {
          id: `cbq_${Date.now()}`,
          from: { id: 100998877, is_bot: false, first_name: 'Admin', username: 'teleport_admin' },
          message: {
            message_id: messageId,
            chat: { id: 100998877, type: 'private', first_name: 'Admin' },
            date: Math.floor(Date.now() / 1000),
          },
          chat_instance: 'sim_chat_inst_1',
          data: btn.callback_data,
        },
      }).finally(() => {
        if (!expectMedia) return;
        const deliveredNewMedia = getSimulatedTelegramOutbox().some(
          (m) => isPlayableBotMedia(m) && m.id > prevMaxPlayableId
        );
        if (!deliveredNewMedia) {
          setPipelineStage((curr) => (curr === 'bot_sending' ? 'idle' : curr));
        }
      });
    }
  };

  const handleExecuteRawWorkbench = async () => {
    setIsSending(true);
    try {
      const res = await executeWorkerSandbox(
        workerCode,
        requestData,
        buildEnvMap(),
        kvNamespace
      );
      onUpdateResponse(res.response, res.logs);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 gap-2 bg-[#090c14]">
      {/* Compact-Viewport Pane Switcher (< 1280px) so Chat ALWAYS gets full vertical space */}
      <div className="flex xl:hidden items-center justify-between gap-2 px-1 shrink-0 relative z-10 bg-[#090c14]">
        <div className="inline-flex items-center p-0.5 rounded-lg bg-[#131924] border border-white/[0.08]">
          <button
            type="button"
            onClick={() => setCompactPane('chat')}
            className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-[11.5px] font-medium transition-colors cursor-pointer ${
              compactPane === 'chat'
                ? 'bg-sky-500/20 text-sky-100 border border-sky-400/40 font-semibold shadow-xs'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Telegram Bot-Chat</span>
            <span className="px-1.5 py-0.25 rounded bg-sky-500/20 text-sky-300 text-[10px] font-mono">
              MDv2
            </span>
          </button>
          <button
            type="button"
            onClick={() => setCompactPane('inspector')}
            className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-[11.5px] font-medium transition-colors cursor-pointer ${
              compactPane === 'inspector'
                ? 'bg-sky-500/20 text-sky-100 border border-sky-400/40 font-semibold shadow-xs'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>Webhook &amp; Edge Inspector</span>
            {response && (
              <span className="px-1.5 py-0.25 rounded bg-emerald-500/15 text-emerald-400 text-[10px] font-mono">
                {response.status}
              </span>
            )}
          </button>
        </div>

        <span className="text-[11px] text-slate-400 hidden sm:inline">
          Vollbild-Vorschau · MarkdownV2 aktiv
        </span>
      </div>

      <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-12 gap-3 overflow-hidden">
        {/* Left: Interactive Telegram Bot Messenger Simulator */}
        <div
          className={`${
            compactPane === 'chat' ? 'flex' : 'hidden xl:flex'
          } ${
            showDesktopInspector ? 'xl:col-span-7' : 'xl:col-span-12'
          } relative isolate h-full min-h-0 flex-col bg-[#0e1621] border border-slate-800/90 rounded-xl overflow-hidden shadow-xl`}
        >
          {/* Telegram Chat Header */}
          <div className="relative z-10 flex items-center justify-between gap-2 px-3.5 py-2 bg-[#17212b] border-b border-slate-800/80 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-red-600 to-amber-500 flex items-center justify-center text-white font-bold text-xs shadow-sm shrink-0">
                <Bot className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-white truncate">
                    TelePort Movie &amp; Series Bot
                  </span>
                  <span className="text-[10px] text-emerald-400 font-medium shrink-0">
                    bot · online
                  </span>
                  <span
                    className="hidden sm:inline-flex items-center px-1.5 py-0.25 rounded bg-sky-500/15 border border-sky-400/30 text-sky-300 text-[9.5px] font-mono shrink-0"
                    title="Rendert Telegram Bot API MarkdownV2, Legacy Markdown und HTML"
                  >
                    MarkdownV2
                  </span>
                </div>
                <p className="text-[10.5px] text-slate-400 truncate">
                  Interaktiver Webhook-Simulator · Buttons, Medien &amp; Formatierung live testen
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => setAutoPlayEnabled((prev) => !prev)}
                className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-medium transition-all duration-300 ease-out cursor-pointer ${
                  autoPlayEnabled
                    ? 'bg-[#13151a] border-emerald-500/45 text-[#6ee7b7] shadow-[0_0_12px_rgba(16,185,129,0.18)] hover:border-emerald-400/70'
                    : 'bg-[#1a1d24] border-white/[0.09] text-[#9ca3af] hover:border-white/20 hover:text-slate-200'
                }`}
                title="Empfangene Bot-Medien automatisch direkt im Player starten"
              >
                <span className="relative flex h-2 w-2 shrink-0 items-center justify-center">
                  {autoPlayEnabled && (
                    <span className="tp-live-dot-ring absolute inset-0 rounded-full bg-emerald-400/70" />
                  )}
                  <span
                    className={`relative h-2 w-2 rounded-full transition-all duration-300 ${
                      autoPlayEnabled
                        ? 'tp-live-dot-breathe bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.85)]'
                        : 'bg-slate-500'
                    }`}
                  />
                </span>
                <Radio className="w-3 h-3 opacity-80 hidden sm:inline" />
                <span>Auto-Play: {autoPlayEnabled ? 'An' : 'Aus'}</span>
              </button>
              <button
                onClick={onOpenMiniAppTab}
                className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold transition-colors cursor-pointer"
              >
                <Play className="w-3 h-3 fill-current" />
                <span className="hidden sm:inline">Mini-App</span>
              </button>
              <button
                onClick={() => setShowDesktopInspector((prev) => !prev)}
                className="hidden xl:flex items-center justify-center p-1.5 rounded-md bg-slate-800/80 hover:bg-slate-700 text-slate-300 transition-colors cursor-pointer"
                title={showDesktopInspector ? 'Inspector ausblenden (Vollbreite)' : 'Webhook-Inspector einblenden'}
                aria-label={showDesktopInspector ? 'Inspector ausblenden' : 'Inspector einblenden'}
              >
                {showDesktopInspector ? (
                  <PanelRightClose className="w-3.5 h-3.5" />
                ) : (
                  <PanelRightOpen className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                onClick={() => {
                  clearSimulatedTelegramOutbox();
                  setUserMessages([]);
                  setLocalPreviewMessages([]);
                  stopAndClosePlayer();
                }}
                className="p-1.5 rounded-md bg-slate-800/80 hover:bg-slate-700 text-slate-300 transition-colors cursor-pointer"
                title="Chat-Verlauf leeren"
                aria-label="Chat-Verlauf leeren"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Quick Command & File Ingest Bar (single compact scrollable row) */}
          <div className="relative z-10 flex items-center gap-1.5 px-3 py-1.5 bg-[#131c26] border-b border-slate-800/70 text-[11px] overflow-x-auto no-scrollbar shrink-0">
            <button
              onClick={() => handleSendText('/start')}
              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 font-mono transition-colors shrink-0 cursor-pointer"
            >
              /start
            </button>
            <button
              onClick={() => handleSendText('film Action')}
              className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors shrink-0 cursor-pointer"
            >
              <Film className="w-3 h-3 text-red-400" />
              <span>film Action</span>
            </button>
            <button
              onClick={() => handleSendText('serie Sci-Fi')}
              className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors shrink-0 cursor-pointer"
            >
              <Tv className="w-3 h-3 text-sky-400" />
              <span>serie Sci-Fi</span>
            </button>
            <button
              onClick={() => handleSendText('/random')}
              className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-amber-300 transition-colors shrink-0 cursor-pointer"
            >
              <Sparkles className="w-3 h-3" />
              <span>/random</span>
            </button>
            <button
              onClick={() => handleSendText('/stats xyz')}
              className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-emerald-300 font-mono transition-colors shrink-0 cursor-pointer"
            >
              <ShieldAlert className="w-3 h-3" />
              <span>/stats xyz</span>
            </button>
            <button
              onClick={() =>
                handleSimulateVideoUpload('Frontier.S01E03.1080p.WEB.H264.mkv', 2820)
              }
              className="flex items-center gap-1 px-2 py-1 rounded bg-indigo-950/80 hover:bg-indigo-900 border border-indigo-700/50 text-indigo-200 transition-colors shrink-0 cursor-pointer"
              title="Simuliert eingehende Serien-Videodatei beim Videobot"
            >
              <FileVideo className="w-3 h-3" />
              <span>+ S01E03.mkv</span>
            </button>
            <button
              onClick={() => handleSimulateSubtitleUpload('Frontier.S01E03.German.srt')}
              className="flex items-center gap-1 px-2 py-1 rounded bg-teal-950/80 hover:bg-teal-900 border border-teal-700/50 text-teal-200 transition-colors shrink-0 cursor-pointer"
              title="Simuliert eingehende .srt Untertitel-Datei zur zuletzt gesendeten Folge"
            >
              <Subtitles className="w-3 h-3" />
              <span>+ .srt</span>
            </button>
            <button
              type="button"
              onClick={handleInsertMarkdownV2Demo}
              className="flex items-center gap-1 px-2 py-1 rounded bg-sky-950/80 hover:bg-sky-900 border border-sky-600/40 text-sky-200 transition-colors shrink-0 cursor-pointer"
              title="Fügt eine Testnachricht mit allen Telegram MarkdownV2-Elementen (Spoiler, Zitat, Codeblock, Escapes) ein"
            >
              <Sparkles className="w-3 h-3 text-sky-300" />
              <span>MDv2 Demo</span>
            </button>
          </div>

        {/* Live Auto-Play Stream Pipeline Status Indicator (TelePort Design) */}
        {pipelineStage !== 'idle' &&
          (() => {
            const info = getPipelinePresentation(pipelineStage, {
              autoTriggered: lastTriggerWasAuto,
              method: activeMedia?.method || pendingManualMedia?.method,
              customHint: pipelineHint,
            });
            const isActiveFlow =
              pipelineStage === 'bot_sending' || pipelineStage === 'preparing_player';
            const isLiveStreaming =
              pipelineStage === 'playing' || pipelineStage === 'fallback_playing';
            const isAttention =
              pipelineStage === 'playing_muted' ||
              pipelineStage === 'blocked' ||
              pipelineStage === 'ready_manual';

            const progressWidthClass =
              pipelineStage === 'bot_sending'
                ? 'w-[28%]'
                : pipelineStage === 'preparing_player'
                  ? 'w-[66%]'
                  : pipelineStage === 'ready_manual'
                    ? 'w-[34%]'
                    : 'w-full';

            const topBarColor = isLiveStreaming
              ? 'bg-gradient-to-r from-[#0ea5e9] via-[#38bdf8] to-[#10b981]'
              : isActiveFlow
                ? 'tp-connector-active'
                : isAttention
                  ? 'bg-gradient-to-r from-amber-500 to-amber-300'
                  : 'bg-slate-500/70';

            const headlineDotColor = isLiveStreaming
              ? 'bg-[#10b981] shadow-[0_0_10px_rgba(16,185,129,0.9)]'
              : isActiveFlow
                ? 'bg-[#38bdf8] shadow-[0_0_10px_rgba(56,189,248,0.9)]'
                : isAttention
                  ? 'bg-amber-400 shadow-[0_0_10px_rgba(245,158,11,0.8)]'
                  : 'bg-slate-400';

            const headlineRingColor = isLiveStreaming
              ? 'bg-[#10b981]/65'
              : isActiveFlow
                ? 'bg-[#38bdf8]/75'
                : isAttention
                  ? 'bg-amber-400/65'
                  : '';

            const connector1State =
              info.step1 === 'done'
                ? info.step2 === 'active'
                  ? 'active'
                  : info.step2 === 'done'
                    ? 'done'
                    : 'idle'
                : info.step1 === 'active'
                  ? 'active'
                  : 'idle';

            const connector2State =
              info.step2 === 'done'
                ? info.step3 === 'done'
                  ? 'done'
                  : info.step3 === 'warn'
                    ? 'warn'
                    : 'active'
                : info.step2 === 'active'
                  ? 'active'
                  : 'idle';

            const renderConnector = (state: 'idle' | 'active' | 'done' | 'warn') => (
              <div className="flex-1 h-[2px] rounded-full bg-white/[0.08] overflow-hidden self-center">
                <div
                  className={`h-full rounded-full transition-all duration-500 ease-out ${
                    state === 'done'
                      ? 'w-full bg-gradient-to-r from-[#10b981] to-[#34d399]'
                      : state === 'active'
                        ? 'w-full tp-connector-active'
                        : state === 'warn'
                          ? 'w-full bg-gradient-to-r from-amber-500/80 to-amber-300/80'
                          : 'w-0 bg-transparent'
                  }`}
                />
              </div>
            );

            const renderStepNode = (
              label: string,
              state: 'pending' | 'active' | 'done' | 'warn',
              pulseWhenDone = false
            ) => {
              const showRipple =
                state === 'active' ||
                (pulseWhenDone && state === 'done' && isLiveStreaming) ||
                (state === 'warn' && isAttention);
              const dotCoreClass =
                state === 'done'
                  ? 'bg-[#10b981] shadow-[0_0_8px_rgba(16,185,129,0.85)]'
                  : state === 'active'
                    ? 'tp-live-dot-breathe bg-[#38bdf8] shadow-[0_0_9px_rgba(56,189,248,0.9)]'
                    : state === 'warn'
                      ? 'bg-amber-400 shadow-[0_0_8px_rgba(245,158,11,0.75)]'
                      : 'bg-[#22262f] border border-white/20';
              const ringClass =
                state === 'active'
                  ? 'bg-[#38bdf8]/75'
                  : state === 'done'
                    ? 'bg-[#10b981]/65'
                    : 'bg-amber-400/65';
              const pillClass =
                state === 'active'
                  ? 'bg-[#1a1d24] border-[#38bdf8]/40 text-[#f3f4f6] shadow-[0_0_0_1px_rgba(56,189,248,0.18)]'
                  : state === 'done'
                    ? 'bg-[#10b981]/[0.10] border-[#10b981]/35 text-[#6ee7b7]'
                    : state === 'warn'
                      ? 'bg-amber-500/[0.10] border-amber-400/35 text-amber-200'
                      : 'bg-[#1a1d24]/50 border-white/[0.06] text-[#9ca3af]';

              return (
                <div
                  className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[10px] font-medium transition-all duration-300 ease-out min-w-0 ${pillClass}`}
                >
                  <span className="relative flex h-2 w-2 shrink-0 items-center justify-center">
                    {showRipple && (
                      <span className={`tp-live-dot-ring absolute inset-0 rounded-full ${ringClass}`} />
                    )}
                    <span
                      className={`relative h-2 w-2 rounded-full transition-all duration-300 ease-out ${dotCoreClass}`}
                    />
                  </span>
                  <span className="truncate">{label}</span>
                  {state === 'done' && (
                    <CheckCircle2 className="w-2.5 h-2.5 shrink-0 text-[#6ee7b7] opacity-90" />
                  )}
                  {state === 'active' && (
                    <Loader2 className="w-2.5 h-2.5 shrink-0 text-[#38bdf8] animate-spin" />
                  )}
                  {state === 'warn' && (
                    <AlertCircle className="w-2.5 h-2.5 shrink-0 text-amber-300" />
                  )}
                </div>
              );
            };

            return (
              <div
                role="status"
                aria-live="polite"
                className="tp-status-panel-enter shrink-0 relative bg-[#13151a]/95 backdrop-blur-md border-b border-white/[0.09] transition-all duration-300 ease-out"
              >
                {/* Animated Top Progress Hairline */}
                <div className="h-[2px] w-full bg-white/[0.05] overflow-hidden">
                  <div
                    className={`h-full transition-all duration-500 ease-out ${progressWidthClass} ${topBarColor}`}
                  />
                </div>

                <div className="px-3 py-2 space-y-2">
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {/* Dual-Layer Pulsing TelePort Live Status Dot */}
                      <span className="relative flex h-2.5 w-2.5 shrink-0 items-center justify-center">
                        {headlineRingColor && (
                          <span
                            className={`tp-live-dot-ring absolute inset-0 rounded-full ${headlineRingColor}`}
                          />
                        )}
                        <span
                          className={`relative h-2.5 w-2.5 rounded-full transition-all duration-300 ease-out ${
                            isActiveFlow || isLiveStreaming ? 'tp-live-dot-breathe' : ''
                          } ${headlineDotColor}`}
                        />
                      </span>

                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-[#f3f4f6] leading-tight truncate transition-colors duration-300">
                          {info.headline}
                        </div>
                        <div className="text-[10px] text-[#9ca3af] truncate transition-colors duration-300">
                          {info.subline}
                        </div>
                      </div>
                    </div>

                    {pipelineStage === 'ready_manual' && pendingManualMedia && (
                      <button
                        onClick={() =>
                          startMediaPlayback(pendingManualMedia, { fromUserGesture: true })
                        }
                        className="shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0ea5e9] hover:bg-[#38bdf8] text-[#0b0c0f] text-[10px] font-semibold shadow-[0_0_12px_rgba(14,165,233,0.35)] transition-all duration-200 active:scale-95"
                      >
                        <Play className="w-2.5 h-2.5 fill-current" />
                        <span>Jetzt starten</span>
                      </button>
                    )}
                  </div>

                  {/* Connected 3-Step TelePort Pipeline Stepper */}
                  <div className="flex items-center gap-1.5">
                    {renderStepNode('Bot sendet', info.step1)}
                    {renderConnector(connector1State)}
                    {renderStepNode('Media3 Init', info.step2)}
                    {renderConnector(connector2State)}
                    {renderStepNode('Wiedergabe', info.step3, true)}
                  </div>
                </div>
              </div>
            );
          })()}

        {/* Docked Automatic In-UI Bot Media Player */}
        {activeMedia && (
          <div className="shrink-0 bg-[#0b0c0f] border-b border-white/[0.09] shadow-lg">
            {/* Player Top Bar */}
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[#13151a] border-b border-white/[0.08]">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[10px] font-semibold shrink-0 border transition-all duration-300 ease-out ${
                    isPlaying
                      ? 'bg-[#10b981]/15 text-[#6ee7b7] border-[#10b981]/45'
                      : pipelineStage === 'preparing_player'
                        ? 'bg-[#0ea5e9]/15 text-[#38bdf8] border-[#38bdf8]/40'
                        : 'bg-amber-500/15 text-amber-300 border-amber-400/35'
                  }`}
                >
                  <span className="relative flex h-1.5 w-1.5 shrink-0 items-center justify-center">
                    {(isPlaying || pipelineStage === 'preparing_player') && (
                      <span
                        className={`tp-live-dot-ring absolute inset-0 rounded-full ${
                          isPlaying ? 'bg-[#10b981]/75' : 'bg-[#38bdf8]/80'
                        }`}
                      />
                    )}
                    <span
                      className={`relative h-1.5 w-1.5 rounded-full transition-colors duration-300 ${
                        isPlaying
                          ? 'bg-[#10b981] shadow-[0_0_6px_rgba(16,185,129,0.9)]'
                          : pipelineStage === 'preparing_player'
                            ? 'bg-[#38bdf8] shadow-[0_0_6px_rgba(56,189,248,0.9)]'
                            : 'bg-amber-400'
                      }`}
                    />
                  </span>
                  {isPlaying
                    ? lastTriggerWasAuto
                      ? 'Auto-Play läuft'
                      : 'Wiedergabe'
                    : pipelineStage === 'preparing_player'
                      ? 'Bereite vor…'
                      : needsUserGesture
                        ? 'Klick zum Start'
                        : 'Pausiert'}
                </span>
                <span className="text-[11px] font-semibold text-[#f3f4f6] truncate">
                  {extractMediaTitle(activeMedia)}
                </span>
                <span className="hidden sm:inline-block text-[10px] font-mono text-[#9ca3af] shrink-0">
                  {activeMedia.method}
                </span>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {playableBotMessages.length > 1 && activeMediaIndex >= 0 && (
                  <div className="flex items-center gap-0.5 mr-1 px-1.5 py-0.5 rounded bg-slate-800/80 text-[10px] text-slate-300 font-mono">
                    <button
                      onClick={() => handleStepQueue(-1)}
                      disabled={activeMediaIndex <= 0}
                      className="p-0.5 hover:text-white disabled:opacity-35"
                      title="Vorheriges Bot-Medium"
                    >
                      <SkipBack className="w-3 h-3" />
                    </button>
                    <span className="px-1">
                      {activeMediaIndex + 1}/{playableBotMessages.length}
                    </span>
                    <button
                      onClick={() => handleStepQueue(1)}
                      disabled={activeMediaIndex >= playableBotMessages.length - 1}
                      className="p-0.5 hover:text-white disabled:opacity-35"
                      title="Nächstes Bot-Medium"
                    >
                      <SkipForward className="w-3 h-3" />
                    </button>
                  </div>
                )}

                {isPlayerMinimized && (
                  <button
                    onClick={handleTogglePlayPause}
                    className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200"
                    title={isPlaying ? 'Pause' : 'Abspielen'}
                  >
                    {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                  </button>
                )}

                <button
                  onClick={() => setIsPlayerMinimized((prev) => !prev)}
                  className="p-1 rounded bg-slate-800/80 hover:bg-slate-700 text-slate-300"
                  title={isPlayerMinimized ? 'Player erweitern' : 'Player minimieren'}
                >
                  {isPlayerMinimized ? (
                    <Maximize2 className="w-3 h-3" />
                  ) : (
                    <Minimize2 className="w-3 h-3" />
                  )}
                </button>
                <button
                  onClick={stopAndClosePlayer}
                  className="p-1 rounded bg-slate-800/80 hover:bg-red-900/70 text-slate-300 hover:text-red-200"
                  title="Player schließen"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </div>

            {!isPlayerMinimized && (
              <div className="p-2.5 space-y-2">
                {useHtml5MediaEngine && directMediaUrl ? (
                  <div className="relative rounded-lg overflow-hidden bg-black border border-slate-800">
                    {activeMedia.mediaKind === 'audio' ? (
                      <div className="p-4 flex flex-col items-center gap-2 bg-gradient-to-br from-slate-900 to-[#0e1621]">
                        <div className="text-xs font-medium text-slate-200 truncate max-w-full">
                          {extractMediaTitle(activeMedia)}
                        </div>
                        <audio
                          key={activeMedia.id}
                          ref={(node) => {
                            mediaElRef.current = node;
                          }}
                          src={directMediaUrl}
                          controls
                          autoPlay
                          muted={isMuted}
                          className="w-full"
                          onLoadedMetadata={(e) => {
                            const el = e.currentTarget;
                            if (
                              activeMedia.startTimestamp &&
                              activeMedia.startTimestamp > 0 &&
                              appliedStartTimestampMsgIdRef.current !== activeMedia.id
                            ) {
                              appliedStartTimestampMsgIdRef.current = activeMedia.id;
                              try {
                                el.currentTime = activeMedia.startTimestamp;
                              } catch {
                                // ignore seek errors on non-seekable streams
                              }
                            }
                          }}
                          onCanPlay={(e) => {
                            if (pendingAutoStartRef.current) {
                              void attemptHtml5Play(e.currentTarget, pendingUserGestureRef.current);
                            }
                          }}
                          onPlay={(e) => {
                            setIsPlaying(true);
                            setNeedsUserGesture(false);
                            setPipelineStage(
                              e.currentTarget.muted && autoplayMutedFallback
                                ? 'playing_muted'
                                : 'playing'
                            );
                          }}
                          onPause={() => {
                            setIsPlaying(false);
                            setPipelineStage((curr) =>
                              curr === 'blocked' || curr === 'preparing_player' ? curr : 'paused'
                            );
                          }}
                          onEnded={() => {
                            if (
                              autoPlayEnabled &&
                              activeMediaIndex >= 0 &&
                              activeMediaIndex + 1 < playableBotMessages.length
                            ) {
                              startMediaPlayback(playableBotMessages[activeMediaIndex + 1], {
                                autoTriggered: true,
                              });
                            } else {
                              setIsPlaying(false);
                              setPipelineStage('paused');
                            }
                          }}
                          onError={() => {
                            setUrlFallbackActive(true);
                            setIsPlaying(true);
                            setPipelineStage('fallback_playing');
                          }}
                        />
                      </div>
                    ) : (
                      <video
                        key={activeMedia.id}
                        ref={(node) => {
                          mediaElRef.current = node;
                        }}
                        src={directMediaUrl}
                        poster={activeMedia.coverUrl || activeMedia.photoUrl}
                        controls
                        autoPlay
                        playsInline
                        muted={isMuted}
                        className="w-full max-h-52 bg-black object-contain"
                        onLoadedMetadata={(e) => {
                          const el = e.currentTarget;
                          if (
                            activeMedia.startTimestamp &&
                            activeMedia.startTimestamp > 0 &&
                            appliedStartTimestampMsgIdRef.current !== activeMedia.id
                          ) {
                            appliedStartTimestampMsgIdRef.current = activeMedia.id;
                            try {
                              el.currentTime = activeMedia.startTimestamp;
                            } catch {
                              // ignore seek errors on non-seekable streams
                            }
                          }
                        }}
                        onCanPlay={(e) => {
                          if (pendingAutoStartRef.current) {
                            void attemptHtml5Play(e.currentTarget, pendingUserGestureRef.current);
                          }
                        }}
                        onPlay={(e) => {
                          setIsPlaying(true);
                          setNeedsUserGesture(false);
                          setPipelineStage(
                            e.currentTarget.muted && autoplayMutedFallback
                              ? 'playing_muted'
                              : 'playing'
                          );
                        }}
                        onPause={() => {
                          setIsPlaying(false);
                          setPipelineStage((curr) =>
                            curr === 'blocked' || curr === 'preparing_player' ? curr : 'paused'
                          );
                        }}
                        onEnded={() => {
                          if (
                            autoPlayEnabled &&
                            activeMediaIndex >= 0 &&
                            activeMediaIndex + 1 < playableBotMessages.length
                          ) {
                            startMediaPlayback(playableBotMessages[activeMediaIndex + 1], {
                              autoTriggered: true,
                            });
                          } else {
                            setIsPlaying(false);
                            setPipelineStage('paused');
                          }
                        }}
                        onError={() => {
                          setUrlFallbackActive(true);
                          setIsPlaying(true);
                          setPipelineStage('fallback_playing');
                        }}
                      />
                    )}

                    {/* Autoplay Muted Banner (1-Tap Unmute) */}
                    {autoplayMutedFallback && isMuted && !needsUserGesture && (
                      <button
                        onClick={handleToggleMute}
                        className="absolute top-2 right-2 flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-black/80 hover:bg-red-600 border border-white/20 text-white text-[11px] font-semibold shadow-md transition-colors"
                      >
                        <VolumeX className="w-3.5 h-3.5" />
                        <span>Ton aktivieren</span>
                      </button>
                    )}

                    {/* Strict Browser Autoplay Block 1-Tap Overlay */}
                    {needsUserGesture && (
                      <div className="absolute inset-0 bg-black/65 flex items-center justify-center">
                        <button
                          onClick={handleTogglePlayPause}
                          className="flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold shadow-xl transition-transform active:scale-95"
                        >
                          <Play className="w-4 h-4 fill-current" />
                          <span>Jetzt abspielen</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  /* Built-in TelePort Simulator Stream Player for Telegram file_id / copyMessage */
                  <div className="relative rounded-lg overflow-hidden border border-slate-800 bg-gradient-to-br from-[#0f172a] via-[#131d2c] to-[#090d16]">
                    {(activeMedia.coverUrl || activeMedia.photoUrl) && (
                      <img
                        src={activeMedia.coverUrl || activeMedia.photoUrl}
                        alt=""
                        className="absolute inset-0 w-full h-full object-cover opacity-25 blur-[2px] scale-105 pointer-events-none"
                        onError={(e) => {
                          (e.target as HTMLImageElement).style.display = 'none';
                        }}
                      />
                    )}
                    <div className="relative z-10 p-3 flex flex-col gap-2.5 bg-gradient-to-t from-black/85 via-black/45 to-black/35">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-400/30 text-sky-300 text-[10px] font-semibold">
                              TelePort In-App Stream
                            </span>
                            {urlFallbackActive && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/30 text-amber-300 text-[10px]">
                                Stream-Fallback aktiv
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-semibold text-white truncate">
                            {extractMediaTitle(activeMedia)}
                          </div>
                          <div className="text-[10px] font-mono text-slate-300/80 truncate">
                            {activeMedia.fileName
                              ? activeMedia.fileName
                              : activeMedia.videoFileId
                                ? `Ref: ${activeMedia.videoFileId.slice(0, 44)}`
                                : `Msg #${activeMedia.id}`}
                          </div>
                        </div>

                        {/* Live Motion Equalizer Indicator */}
                        <div className="flex items-end gap-0.5 h-5 shrink-0 px-1.5 py-1 rounded bg-black/45 border border-white/10">
                          <span
                            className={`w-1 rounded-xs bg-emerald-400 transition-all ${
                              isPlaying ? 'h-3.5 animate-pulse' : 'h-1 opacity-40'
                            }`}
                          />
                          <span
                            className={`w-1 rounded-xs bg-sky-400 transition-all ${
                              isPlaying ? 'h-2.5 animate-bounce' : 'h-1 opacity-40'
                            }`}
                          />
                          <span
                            className={`w-1 rounded-xs bg-red-400 transition-all ${
                              isPlaying ? 'h-4 animate-pulse' : 'h-1 opacity-40'
                            }`}
                          />
                        </div>
                      </div>

                      {/* Scrubber & Controls */}
                      <div className="space-y-1.5">
                        <input
                          type="range"
                          min={0}
                          max={simDuration}
                          step={1}
                          value={Math.min(simDuration, Math.floor(simCurrentTime))}
                          onChange={(e) => setSimCurrentTime(Number(e.target.value))}
                          aria-label="Wiedergabeposition"
                          className="w-full h-1.5 accent-red-500 cursor-pointer bg-slate-700/80 rounded-lg"
                        />
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-200">
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={handleTogglePlayPause}
                              className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-500 text-white font-semibold transition-colors"
                            >
                              {isPlaying ? (
                                <>
                                  <Pause className="w-3 h-3 fill-current" />
                                  <span>Pause</span>
                                </>
                              ) : (
                                <>
                                  <Play className="w-3 h-3 fill-current" />
                                  <span>Abspielen</span>
                                </>
                              )}
                            </button>
                            <button
                              onClick={() => handleSeekRelative(-10)}
                              className="px-1.5 py-1 rounded bg-slate-800/90 hover:bg-slate-700 text-slate-200 font-mono text-[10px]"
                              title="10 Sekunden zurück"
                            >
                              -10s
                            </button>
                            <button
                              onClick={() => handleSeekRelative(10)}
                              className="px-1.5 py-1 rounded bg-slate-800/90 hover:bg-slate-700 text-slate-200 font-mono text-[10px]"
                              title="10 Sekunden vor"
                            >
                              +10s
                            </button>
                            <button
                              onClick={() => {
                                clearPrepareTimer();
                                setSimCurrentTime(Math.max(0, Number(activeMedia.startTimestamp || 0)));
                                setIsPlaying(true);
                                setPipelineStage(urlFallbackActive ? 'fallback_playing' : 'playing');
                              }}
                              className="p-1 rounded bg-slate-800/90 hover:bg-slate-700 text-slate-300"
                              title="Von vorn starten"
                            >
                              <RotateCcw className="w-3 h-3" />
                            </button>
                            <button
                              onClick={handleToggleMute}
                              className="p-1 rounded bg-slate-800/90 hover:bg-slate-700 text-slate-300"
                              title={isMuted ? 'Ton einschalten' : 'Stummschalten'}
                            >
                              {isMuted ? (
                                <VolumeX className="w-3.5 h-3.5 text-amber-300" />
                              ) : (
                                <Volume2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>

                          <span className="font-mono text-[10px] text-slate-300">
                            {formatPlaybackTime(simCurrentTime)} / {formatPlaybackTime(simDuration)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Telegram Messages Stream */}
        <div
          ref={chatScrollRef}
          className="relative z-0 flex-1 min-h-0 overflow-y-auto px-4 py-3.5 space-y-3 bg-[#0e1621] bg-[radial-gradient(circle_at_top_right,rgba(56,189,248,0.06),transparent_42%),radial-gradient(circle_at_bottom_left,rgba(14,165,233,0.05),transparent_40%)]"
        >
          {userMessages.length > 0 && (
            <div className="flex justify-end">
              <div className="max-w-[78%] bg-[#2b5278] text-white px-3.5 py-2 rounded-2xl rounded-br-sm text-[13px] shadow-sm">
                <span>{userMessages[userMessages.length - 1].text}</span>
                <span className="ml-2 text-[10px] text-sky-200/75">
                  {userMessages[userMessages.length - 1].timestamp}
                </span>
              </div>
            </div>
          )}

          {allBotMessages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-slate-400 p-6">
              <Bot className="w-10 h-10 text-slate-600 mb-2" />
              <p className="text-xs font-medium text-slate-300">
                Noch keine Bot-Antwort im Verlauf
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Klicke oben auf <code>/start</code>, <code>MDv2 Demo</code> oder gib unten einen Filmtitel wie <em>Interstellar</em> ein.
              </p>
            </div>
          ) : (
            allBotMessages.map((msg) => {
              const playable = isPlayableBotMedia(msg);
              const isCurrentActive = activeMedia?.id === msg.id;
              const coverThumb = msg.coverUrl || msg.photoUrl;
              const modeBadge = msg.parseMode
                ? msg.parseMode.toLowerCase() === 'markdownv2'
                  ? 'MDv2'
                  : msg.parseMode
                : 'MDv2';

              return (
                <div key={msg.id} className="flex flex-col items-start max-w-[88%] sm:max-w-[84%]">
                  <div
                    className={`w-full bg-[#182533] border text-slate-100 rounded-2xl rounded-bl-sm overflow-hidden shadow-md ${
                      isCurrentActive
                        ? 'border-emerald-500/60 ring-1 ring-emerald-500/25'
                        : 'border-slate-700/60'
                    }`}
                  >
                    {playable ? (
                      <div className="relative bg-gradient-to-r from-[#101a28] to-[#172436] border-b border-slate-800/80 overflow-hidden">
                        {coverThumb && (
                          <img
                            src={coverThumb}
                            alt=""
                            className="absolute inset-0 w-full h-full object-cover opacity-35 pointer-events-none"
                            onError={(e) => {
                              (e.target as HTMLImageElement).style.display = 'none';
                            }}
                          />
                        )}
                        <div className="relative z-10 flex items-center justify-between gap-2.5 px-3 py-2.5 bg-gradient-to-r from-black/75 via-black/45 to-black/55">
                          <div className="flex items-center gap-2 min-w-0">
                            <div
                              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                                isCurrentActive && isPlaying
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-red-600/90 text-white'
                              }`}
                            >
                              {isCurrentActive && isPlaying ? (
                                <Pause className="w-4 h-4 fill-current" />
                              ) : (
                                <Play className="w-4 h-4 fill-current ml-0.5" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="text-[11.5px] font-semibold text-white truncate">
                                {msg.fileName || extractMediaTitle(msg)}
                              </div>
                              <div className="text-[10px] text-slate-300/80 font-mono truncate">
                                {isCurrentActive && isPlaying
                                  ? 'Läuft direkt im Player'
                                  : `${msg.method}${msg.startTimestamp ? ` · ab ${formatPlaybackTime(msg.startTimestamp)}` : ''}`}
                              </div>
                            </div>
                          </div>
                          <button
                            onClick={() => {
                              if (isCurrentActive) {
                                setIsPlayerMinimized(false);
                                handleTogglePlayPause();
                              } else {
                                startMediaPlayback(msg, { fromUserGesture: true });
                              }
                            }}
                            className={`shrink-0 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                              isCurrentActive && isPlaying
                                ? 'bg-emerald-600/90 hover:bg-emerald-500 text-white'
                                : 'bg-red-600 hover:bg-red-500 text-white'
                            }`}
                          >
                            {isCurrentActive && isPlaying ? 'Pause' : isCurrentActive ? 'Fortsetzen' : 'Abspielen'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      msg.photoUrl && (
                        <div className="relative bg-black/40 max-h-56 overflow-hidden flex justify-center">
                          <img
                            src={msg.photoUrl}
                            alt="Poster"
                            className="object-contain max-h-56 w-auto"
                            onError={(e) => {
                              (e.target as HTMLImageElement).style.display = 'none';
                            }}
                          />
                        </div>
                      )
                    )}
                    <div className="px-3.5 py-2.5 text-[13px] leading-[1.5] break-words">
                      <div>
                        <TelegramFormattedMessage text={msg.text} parseMode={msg.parseMode} />
                      </div>
                      <div className="mt-2 flex items-center justify-end gap-1.5 text-[10px] text-slate-400">
                        <span className="px-1.5 py-0.25 rounded bg-white/[0.05] text-sky-300/90 font-mono text-[9.5px]">
                          {modeBadge}
                        </span>
                        <span>·</span>
                        <span>{msg.method}</span>
                        <span>·</span>
                        <span>{msg.timestamp}</span>
                      </div>
                    </div>
                  </div>

                  {/* Inline Keyboard Grid */}
                  {msg.replyMarkup?.inline_keyboard && (
                    <div className="w-full mt-1.5 flex flex-col gap-1">
                      {msg.replyMarkup.inline_keyboard.map((row, rIdx) => (
                        <div key={rIdx} className="grid grid-flow-col auto-cols-fr gap-1">
                          {row.map((btn, bIdx) =>
                            btn.url && isSafeExternalUrl(btn.url) ? (
                              <a
                                key={bIdx}
                                href={btn.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#202b36]/95 hover:bg-[#2b3947] active:scale-[0.99] border border-slate-700/60 text-slate-100 text-[11.5px] font-medium transition-all truncate shadow-xs no-underline"
                                title={btn.url}
                              >
                                <span className="truncate">{btn.text}</span>
                                <ExternalLink className="w-3 h-3 shrink-0 opacity-70" />
                              </a>
                            ) : (
                              <button
                                key={bIdx}
                                onClick={() => handleInlineButtonClick(btn, msg.id)}
                                disabled={isSending}
                                className="flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#202b36]/95 hover:bg-[#2b3947] active:scale-[0.99] border border-slate-700/60 text-slate-100 text-[11.5px] font-medium transition-all truncate shadow-xs cursor-pointer"
                                title={btn.callback_data || btn.url || btn.web_app?.url}
                              >
                                <span className="truncate">{btn.text}</span>
                                {(btn.url || btn.web_app) && (
                                  <ExternalLink className="w-3 h-3 shrink-0 opacity-70" />
                                )}
                              </button>
                            )
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
          <div ref={chatEndRef} />
        </div>

        {/* Telegram Chat Input Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendText();
          }}
          className="relative z-10 flex items-center gap-2 px-3 py-2 bg-[#17212b] border-t border-slate-800 shrink-0"
        >
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder="Film/Serie suchen oder Befehl senden (z.B. Interstellar, /start, /stats xyz)…"
            className="flex-1 bg-[#0e1621] border border-slate-700/80 focus:border-sky-500 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder-slate-500 outline-none"
          />
          <button
            type="submit"
            disabled={isSending || !inputText.trim()}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Senden</span>
          </button>
        </form>
      </div>

      {/* Right: Request Workbench & Response Inspector (full height on compact tab, 5 cols on xl+) */}
      <div
        className={`${
          compactPane === 'inspector'
            ? 'flex'
            : showDesktopInspector
              ? 'hidden xl:flex'
              : 'hidden'
        } xl:col-span-5 h-full min-h-0 flex-col gap-2.5 overflow-hidden`}
      >
        <div className="shrink-0">
          <RequestWorkbench
            requestData={requestData}
            onChange={onChangeRequestData}
            onExecute={handleExecuteRawWorkbench}
            isExecuting={isSending}
          />
        </div>
        <div className="flex-1 min-h-0">
          <ResponseInspector
            response={response}
            logs={logs}
            onClearLogs={onClearLogs}
            isExecuting={isSending}
            onDispatchWorkerStream={onDispatchWorkerStream}
            onDispatchWorkerImportBatch={onDispatchWorkerImportBatch}
            kvNamespace={kvNamespace}
            kvTick={kvTick}
          />
        </div>
      </div>
      </div>
    </div>
  );
};

export default TelegramBotSimulator;
