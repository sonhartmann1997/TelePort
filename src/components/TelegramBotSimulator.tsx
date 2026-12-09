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

const AUTOPLAY_STORAGE_KEY = 'tp_bot_sim_autoplay_v1';
const SIMULATED_STREAM_DEFAULT_DURATION_SEC = 180;
const FRESH_MEDIA_AUTOPLAY_WINDOW_MS = 30_000;

// Persists across tab switches so older chat history is never replayed unexpectedly
let lastAutoPlayedGlobalMsgId = 0;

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
  const plain = String(msg.text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const firstLine = String(msg.text || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/<[^>]+>/g, '').replace(/\*\*/g, '').trim())
    .find((line) => line.length > 0);
  if (firstLine) return firstLine.slice(0, 72);
  if (msg.fileName) return msg.fileName;
  if (plain) return plain.slice(0, 72);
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

function renderSafeTelegramNodes(node: ChildNode, keyPrefix: string): React.ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();
  if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object' || tag === 'embed') {
    return null;
  }
  if (tag === 'br') {
    return <br key={keyPrefix} />;
  }
  const children = Array.from(el.childNodes).map((child, idx) =>
    renderSafeTelegramNodes(child, `${keyPrefix}_${idx}`)
  );
  if (tag === 'b' || tag === 'strong') return <strong key={keyPrefix}>{children}</strong>;
  if (tag === 'i' || tag === 'em') return <em key={keyPrefix}>{children}</em>;
  if (tag === 'u') return <u key={keyPrefix}>{children}</u>;
  if (tag === 's' || tag === 'del' || tag === 'strike') return <s key={keyPrefix}>{children}</s>;
  if (tag === 'code') return <code key={keyPrefix} className="px-1 py-0.5 rounded bg-black/30 font-mono text-[11px]">{children}</code>;
  if (tag === 'pre') return <pre key={keyPrefix} className="p-2 my-1 rounded bg-black/40 font-mono text-[11px] overflow-x-auto">{children}</pre>;
  if (tag === 'blockquote') return <blockquote key={keyPrefix} className="border-l-2 border-sky-400/60 pl-2 my-1 text-slate-300">{children}</blockquote>;
  if (tag === 'a') {
    const href = (el.getAttribute('href') || '').trim();
    if (isSafeExternalUrl(href)) {
      return (
        <a
          key={keyPrefix}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sky-400 underline hover:text-sky-300"
        >
          {children}
        </a>
      );
    }
    return <React.Fragment key={keyPrefix}>{children}</React.Fragment>;
  }
  return <React.Fragment key={keyPrefix}>{children}</React.Fragment>;
}

function renderSafeTelegramText(rawText: string): React.ReactNode {
  const prepared = String(rawText || '')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br/>');
  if (typeof DOMParser === 'undefined') {
    return String(rawText || '');
  }
  try {
    const doc = new DOMParser().parseFromString(`<div>${prepared}</div>`, 'text/html');
    const root = doc.body.firstElementChild;
    if (!root) return String(rawText || '');
    return Array.from(root.childNodes).map((child, idx) =>
      renderSafeTelegramNodes(child, `tg_${idx}`)
    );
  } catch {
    return String(rawText || '');
  }
}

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
  const chatEndRef = useRef<HTMLDivElement>(null);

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

  const mediaElRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const pendingAutoStartRef = useRef<boolean>(false);
  const pendingUserGestureRef = useRef<boolean>(false);
  const appliedStartTimestampMsgIdRef = useRef<number | null>(null);
  const initializedMountRef = useRef<boolean>(false);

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
        } catch {
          pendingAutoStartRef.current = false;
          setNeedsUserGesture(true);
          setIsPlaying(false);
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

      lastAutoPlayedGlobalMsgId = Math.max(lastAutoPlayedGlobalMsgId, msg.id);
      appliedStartTimestampMsgIdRef.current = null;
      setActiveMedia(msg);
      setIsPlayerMinimized(false);
      setUrlFallbackActive(false);
      setNeedsUserGesture(false);
      setAutoplayMutedFallback(false);
      setLastTriggerWasAuto(autoTriggered);
      setSimCurrentTime(initialStart);
      setSimDuration(Math.max(SIMULATED_STREAM_DEFAULT_DURATION_SEC, initialStart + 120));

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
        setIsPlaying(true);
      }
    },
    []
  );

  const stopAndClosePlayer = useCallback(() => {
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
    setIsPlaying(false);
    setNeedsUserGesture(false);
    setAutoplayMutedFallback(false);
    setUrlFallbackActive(false);
  }, []);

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
    if (useHtml5MediaEngine) {
      const el = mediaElRef.current;
      if (!el) return;
      if (el.paused) {
        void attemptHtml5Play(el, true);
      } else {
        el.pause();
        setIsPlaying(false);
      }
      return;
    }
    setIsPlaying((prev) => {
      if (!prev && simCurrentTime >= simDuration) {
        setSimCurrentTime(Math.max(0, Number(activeMedia.startTimestamp || 0)));
      }
      return !prev;
    });
  }, [activeMedia, useHtml5MediaEngine, attemptHtml5Play, simCurrentTime, simDuration]);

  const handleToggleMute = useCallback(() => {
    if (useHtml5MediaEngine && mediaElRef.current) {
      const nextMuted = !mediaElRef.current.muted;
      mediaElRef.current.muted = nextMuted;
      setIsMuted(nextMuted);
      if (!nextMuted) setAutoplayMutedFallback(false);
      return;
    }
    setIsMuted((prev) => !prev);
    setAutoplayMutedFallback(false);
  }, [useHtml5MediaEngine]);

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
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [botMessages, userMessages]);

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
      sendWebhookUpdate({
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
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 h-full">
      {/* Left 6 cols: Interactive Telegram Bot Messenger Simulator */}
      <div className="lg:col-span-6 h-full flex flex-col bg-[#0e1621] border border-slate-800 rounded-xl overflow-hidden shadow-xl">
        {/* Telegram Chat Header */}
        <div className="flex items-center justify-between px-4 py-2.5 bg-[#17212b] border-b border-slate-800/80">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-red-600 to-amber-500 flex items-center justify-center text-white font-bold text-xs shadow-sm">
              <Bot className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-white">
                  TelePort Movie &amp; Series Bot
                </span>
                <span className="text-[10px] text-emerald-400 font-medium">
                  bot · online
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Interaktiver Webhook-Simulator (Klicke Buttons oder sende Dateien/Befehle)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setAutoPlayEnabled((prev) => !prev)}
              className={`flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                autoPlayEnabled
                  ? 'bg-emerald-950/80 border-emerald-600/50 text-emerald-300 hover:bg-emerald-900/80'
                  : 'bg-slate-800/80 border-slate-700 text-slate-400 hover:bg-slate-700'
              }`}
              title="Empfangene Bot-Medien automatisch direkt im Player starten"
            >
              <Radio className={`w-3 h-3 ${autoPlayEnabled ? 'animate-pulse' : ''}`} />
              <span>Auto-Play: {autoPlayEnabled ? 'An' : 'Aus'}</span>
            </button>
            <button
              onClick={onOpenMiniAppTab}
              className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold transition-colors"
            >
              <Play className="w-3 h-3 fill-current" />
              <span>Mini-App öffnen</span>
            </button>
            <button
              onClick={() => {
                clearSimulatedTelegramOutbox();
                setUserMessages([]);
                stopAndClosePlayer();
              }}
              className="p-1.5 rounded-md bg-slate-800/80 hover:bg-slate-700 text-slate-300 transition-colors"
              title="Chat-Verlauf leeren"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Quick Command & File Ingest Bar */}
        <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 bg-[#131c26] border-b border-slate-800/70 text-[11px]">
          <button
            onClick={() => handleSendText('/start')}
            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 font-mono transition-colors"
          >
            /start
          </button>
          <button
            onClick={() => handleSendText('film Action')}
            className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors"
          >
            <Film className="w-3 h-3 text-red-400" />
            <span>film Action</span>
          </button>
          <button
            onClick={() => handleSendText('serie Sci-Fi')}
            className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors"
          >
            <Tv className="w-3 h-3 text-sky-400" />
            <span>serie Sci-Fi</span>
          </button>
          <button
            onClick={() => handleSendText('/random')}
            className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-amber-300 transition-colors"
          >
            <Sparkles className="w-3 h-3" />
            <span>/random</span>
          </button>
          <button
            onClick={() => handleSendText('/stats xyz')}
            className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-emerald-300 font-mono transition-colors"
          >
            <ShieldAlert className="w-3 h-3" />
            <span>/stats xyz</span>
          </button>
          <button
            onClick={() =>
              handleSimulateVideoUpload('Frontier.S01E03.1080p.WEB.H264.mkv', 2820)
            }
            className="flex items-center gap-1 px-2 py-1 rounded bg-indigo-950/80 hover:bg-indigo-900 border border-indigo-700/50 text-indigo-200 transition-colors"
            title="Simuliert eingehende Serien-Videodatei beim Videobot"
          >
            <FileVideo className="w-3 h-3" />
            <span>+ S01E03.mkv</span>
          </button>
          <button
            onClick={() => handleSimulateSubtitleUpload('Frontier.S01E03.German.srt')}
            className="flex items-center gap-1 px-2 py-1 rounded bg-teal-950/80 hover:bg-teal-900 border border-teal-700/50 text-teal-200 transition-colors"
            title="Simuliert eingehende .srt Untertitel-Datei zur zuletzt gesendeten Folge"
          >
            <Subtitles className="w-3 h-3" />
            <span>+ .srt Untertitel</span>
          </button>
        </div>

        {/* Docked Automatic In-UI Bot Media Player */}
        {activeMedia && (
          <div className="shrink-0 bg-[#0b111a] border-b border-slate-800/90 shadow-lg">
            {/* Player Top Bar */}
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[#121c29] border-b border-slate-800/70">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                    isPlaying
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      isPlaying ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                    }`}
                  />
                  {isPlaying
                    ? lastTriggerWasAuto
                      ? 'Auto-Play läuft'
                      : 'Wiedergabe'
                    : needsUserGesture
                      ? 'Klick zum Start'
                      : 'Pausiert'}
                </span>
                <span className="text-[11px] font-semibold text-slate-100 truncate">
                  {extractMediaTitle(activeMedia)}
                </span>
                <span className="hidden sm:inline-block text-[10px] font-mono text-slate-400 shrink-0">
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
                          onPlay={() => {
                            setIsPlaying(true);
                            setNeedsUserGesture(false);
                          }}
                          onPause={() => setIsPlaying(false)}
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
                            }
                          }}
                          onError={() => {
                            setUrlFallbackActive(true);
                            setIsPlaying(true);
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
                        onPlay={() => {
                          setIsPlaying(true);
                          setNeedsUserGesture(false);
                        }}
                        onPause={() => setIsPlaying(false)}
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
                          }
                        }}
                        onError={() => {
                          setUrlFallbackActive(true);
                          setIsPlaying(true);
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
                                setSimCurrentTime(Math.max(0, Number(activeMedia.startTimestamp || 0)));
                                setIsPlaying(true);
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
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
          {userMessages.length > 0 && (
            <div className="flex justify-end">
              <div className="max-w-[80%] bg-[#2b5278] text-white px-3 py-1.5 rounded-xl rounded-br-xs text-xs shadow-sm">
                <span>{userMessages[userMessages.length - 1].text}</span>
                <span className="ml-2 text-[10px] text-sky-200/70">
                  {userMessages[userMessages.length - 1].timestamp}
                </span>
              </div>
            </div>
          )}

          {botMessages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-slate-400 p-6">
              <Bot className="w-10 h-10 text-slate-600 mb-2" />
              <p className="text-xs font-medium text-slate-300">
                Noch keine Bot-Antwort im Verlauf
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Klicke oben auf <code>/start</code>, <code>/random</code> oder gib unten einen Filmtitel wie <em>Interstellar</em> ein.
              </p>
            </div>
          ) : (
            botMessages.map((msg) => {
              const playable = isPlayableBotMedia(msg);
              const isCurrentActive = activeMedia?.id === msg.id;
              const coverThumb = msg.coverUrl || msg.photoUrl;

              return (
              <div key={msg.id} className="flex flex-col items-start max-w-[92%]">
                <div
                  className={`w-full bg-[#182533] border text-slate-100 rounded-xl rounded-bl-xs overflow-hidden shadow-md ${
                    isCurrentActive ? 'border-emerald-500/60 ring-1 ring-emerald-500/25' : 'border-slate-800/90'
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
                            <div className="text-[11px] font-semibold text-white truncate">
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
                          className={`shrink-0 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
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
                  <div className="p-3 text-xs leading-relaxed whitespace-pre-wrap break-words">
                    <div>{renderSafeTelegramText(msg.text)}</div>
                    <div className="mt-1.5 flex items-center justify-end gap-2 text-[10px] text-slate-400">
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
                              className="flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#202b36]/95 hover:bg-[#2b3947] active:scale-[0.99] border border-slate-700/60 text-slate-100 text-[11px] font-medium transition-all truncate shadow-xs no-underline"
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
                              className="flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#202b36]/95 hover:bg-[#2b3947] active:scale-[0.99] border border-slate-700/60 text-slate-100 text-[11px] font-medium transition-all truncate shadow-xs"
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
          className="flex items-center gap-2 p-2.5 bg-[#17212b] border-t border-slate-800"
        >
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder="Film/Serie suchen oder Befehl senden (z.B. Interstellar, /start, /stats xyz)…"
            className="flex-1 bg-[#0e1621] border border-slate-800 focus:border-sky-500 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder-slate-500 outline-none"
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

      {/* Right 6 cols: Request Workbench & Response Inspector (inkl. JSON Splitter & Telegram Rate HUD) */}
      <div className="lg:col-span-6 h-full flex flex-col gap-3.5 overflow-hidden">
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
  );
};

export default TelegramBotSimulator;
