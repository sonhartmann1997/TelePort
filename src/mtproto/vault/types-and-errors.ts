// ============================================================================
// TelePort MTProto Vault — Shared Types, Error Translation, 1-MB Alignment & Safe DOM
// ============================================================================

export const ONE_MB = 1_048_576; // 1 MB harte MTProto-Grenze
export const ALIGN_4K = 4096;
export const ALLOWED_GETFILE_LIMITS = [524288, 262144, 131072, 65536, 32768, 16384, 8192, 4096] as const;
export const DEFAULT_SLICE_LIMIT = 524288; // 512 KB (Teiler von 1048576)

export interface TelePortChunkDescriptor {
  uri: string;
  size: number;
  offset: number;
  sha256?: string;
}

export interface TelePortStreamSource {
  source_id: string;
  zone?: string;
  account_slot?: number;
  delivery_mode?: "bot_bridge" | "direct_mtproto" | string;
  resolution?: string;
  hdr?: string;
  codec?: string;
  languages?: string[];
  dc_id?: number;
  target_replicas?: number;
  stream_enc: "aes-256-ctr" | null;
  stream_key: string | null;
  stream_iv: string | null;
  orig_mime_type: string;
  total_size: number;
  chunks: TelePortChunkDescriptor[];
}

export interface TelePortVaultConfig {
  api_id: number;
  api_hash: string;
  active_bot_username: string;
  serverless_direct_mode?: boolean;
  credential_source?: "custom" | "server" | "emergency";
  server_tg_api_configured?: boolean;
}

export interface CustomTgApiCredentials {
  custom_tg_api_id: number;
  custom_tg_api_hash: string;
  updated_at?: number;
}

export interface CustomTgApiCredentialMetadata {
  has_custom: boolean;
  custom_tg_api_id: number;
  masked_hash: string;
  updated_at?: number;
}

export interface TgApiCredentialStatus {
  source: "custom" | "server" | "none";
  has_custom: boolean;
  custom_tg_api_id: number | null;
  custom_api_id: number | null;
  custom_api_hash_masked: string;
  server_loaded: boolean;
  server_configured: boolean;
  server_api_id: number | null;
  active_api_id: number | null;
  active_bot_username: string;
  mtproto_logged_in: boolean;
}

export interface RingBufferEntry {
  correlationTag: string;
  localMsgId: number;
  chatId: string | number;
  message: any;
  rawMessage: any;
  fileLocation: InputDocumentLocationInfo | null;
  receivedAt: number;
}

export interface InputDocumentLocationInfo {
  id: bigint | string | number;
  accessHash: bigint | string | number;
  fileReference: Uint8Array;
  dcId: number;
  size: number;
  mimeType: string;
}

export interface ResolvedChunkHandle {
  sourceId: string;
  chunkIndex: number;
  uri: string;
  sourceChatId: string;
  sourceMessageId: number;
  mode: "bot_bridge" | "direct_mtproto";
  botUsername: string;
  botUserId: string;
  correlationTag: string | null;
  localMsgId: number;
  peerChatId: string | number;
  location: InputDocumentLocationInfo;
  preloadingNextTriggered: boolean;
  resolvedAt: number;
}


export type TelePortKnownWorkerErrorCode =
  | "D1_DAILY_WRITE_LIMIT_EXCEEDED"
  | "PROTECT_CONTENT_ENABLED"
  | "BOT_MISSING_CHANNEL_ADMIN"
  | "BOT_CHAT_NOT_STARTED"
  | "STORAGE_CHANNELS_EMPTY"
  | "CHUNK_SOURCE_MISSING"
  | "MESSAGE_NOT_FOUND"
  | "RATE_LIMITED"
  | "DEVICE_REVOKED"
  | "DEVICE_OR_USER_REVOKED"
  | "USER_NOT_AUTHORIZED"
  | "UNAUTHORIZED"
  | "FORBIDDEN";

export const TELEPORT_MKV_DTS_IOS_NOTICE =
  "Dieses Format (MKV/HEVC/AC3/DTS) wird im Web-Browser nicht nativ unterstützt. Für MKV/DTS bitte die Android/Fire-TV-App nutzen oder MP4/H.264-Quelle wählen.";

export const TELEPORT_UNSUPPORTED_WEB_FORMAT_NOTICE =
  "Dieses Video-/Audio-Format (MKV, HEVC/H.265 oder AC3/DTS) wird von diesem Browser nicht nativ unterstützt. Für MKV/DTS bitte die Android/Fire-TV-App nutzen oder MP4/H.264-Quelle wählen.";

export function isIosSafariOrTmaBrowser(): boolean {
  try {
    if (typeof window !== "undefined") {
      const tgPlat = String((window as any).Telegram?.WebApp?.platform || "").toLowerCase();
      if (tgPlat === "ios") return true;
    }
    if (typeof navigator !== "undefined") {
      const ua = String(navigator.userAgent || "");
      if (/iP(?:hone|ad|od)/i.test(ua)) return true;
      if (navigator.platform === "MacIntel" && Number(navigator.maxTouchPoints || 0) > 1) return true;
    }
  } catch (_e) {}
  return false;
}

export function extractKnownWorkerErrorCode(
  respOrErr: any
): TelePortKnownWorkerErrorCode | "" {
  const candidates = [
    respOrErr?.errorCode,
    respOrErr?.code,
    respOrErr?.error,
    respOrErr?.rawError,
    respOrErr?.message,
    typeof respOrErr === "string" ? respOrErr : ""
  ];
  for (const raw of candidates) {
    const upper = String(raw || "").trim().toUpperCase();
    if (!upper) continue;
    if (upper.includes("D1_DAILY_WRITE_LIMIT_EXCEEDED")) return "D1_DAILY_WRITE_LIMIT_EXCEEDED";
    if (upper.includes("PROTECT_CONTENT_ENABLED")) return "PROTECT_CONTENT_ENABLED";
    if (upper.includes("STORAGE_CHANNELS_EMPTY") || upper.includes("NO_ACTIVE_STORAGE_CHANNELS")) return "STORAGE_CHANNELS_EMPTY";
    if (upper.includes("BOT_MISSING_CHANNEL_ADMIN")) return "BOT_MISSING_CHANNEL_ADMIN";
    if (upper.includes("BOT_CHAT_NOT_STARTED")) return "BOT_CHAT_NOT_STARTED";
    if (upper.includes("CHUNK_SOURCE_MISSING")) return "CHUNK_SOURCE_MISSING";
    if (upper.includes("MESSAGE_NOT_FOUND")) return "MESSAGE_NOT_FOUND";
    if (upper.includes("RATE_LIMITED") || upper.includes("FLOOD_WAIT") || upper.includes("HTTP_429")) return "RATE_LIMITED";
    if (upper === "DEVICE_REVOKED") return "DEVICE_REVOKED";
    if (upper.includes("DEVICE_OR_USER_REVOKED") || upper.includes("DEVICE_NOT_REGISTERED")) return "DEVICE_OR_USER_REVOKED";
    if (upper.includes("USER_NOT_AUTHORIZED")) return "USER_NOT_AUTHORIZED";
    if (upper === "UNAUTHORIZED" || upper.includes("HTTP_401")) return "UNAUTHORIZED";
    if (upper === "FORBIDDEN" || upper.includes("HTTP_403")) return "FORBIDDEN";
  }
  return "";
}

export function formatTelePortWorkerErrorMessage(
  codeOrResp: any,
  fallbackDetail?: string,
  extra?: { botUsername?: string }
): string {
  const knownCode = extractKnownWorkerErrorCode(codeOrResp);
  const cleanBotUser = String(
    extra?.botUsername ||
      (codeOrResp && typeof codeOrResp === "object" ? codeOrResp.bot_username : "") ||
      ""
  )
    .replace(/^@+/, "")
    .replace(/[^A-Za-z0-9_]/g, "")
    .trim();

  switch (knownCode) {
    case "D1_DAILY_WRITE_LIMIT_EXCEEDED":
      return "Das tägliche Datenbank-Schreiblimit (Cloudflare D1 Free Tier) wurde erreicht. Der Zähler wird um 00:00 UTC (01:00 MEZ) automatisch zurückgesetzt – Lesezugriffe bleiben verfügbar, bitte Schreibvorgänge oder neue Lieferungen danach erneut versuchen.";
    case "PROTECT_CONTENT_ENABLED":
      return "Im Telegram-Speicherkanal ist „Inhalt schützen“ (protect_content) aktiviert, sodass der Bot den Stream nicht kopieren darf. Bitte im Kanal unter „Kanal verwalten → Kanaltyp“ den Inhaltsschutz deaktivieren.";
    case "STORAGE_CHANNELS_EMPTY":
      return "Es sind aktuell keine aktiven Speicherkanäle (storage_channels) konfiguriert. Bitte im Setup Studio mindestens einen Speicherkanal aktivieren.";
    case "BOT_MISSING_CHANNEL_ADMIN":
      return "Dem Liefer-Bot fehlen Administrator-Rechte im Telegram-Speicherkanal. Bitte den Bot im Speicherkanal als Admin hinzufügen (ohne Recht zum Löschen von Nachrichten) und erneut versuchen.";
    case "BOT_CHAT_NOT_STARTED":
      return cleanBotUser
        ? `Der Bot-Chat mit @${cleanBotUser} wurde noch nicht gestartet. Bitte öffne @${cleanBotUser} in Telegram, tippe einmalig auf „Starten“ (/start) und starte die Wiedergabe erneut.`
        : "Der TelePort-Bot-Chat wurde noch nicht gestartet. Bitte öffne den Bot in Telegram, tippe einmalig auf „Starten“ (/start) und starte die Wiedergabe erneut.";
    case "CHUNK_SOURCE_MISSING":
    case "MESSAGE_NOT_FOUND":
      return "Diese Stream-Datei wurde im Speicherkanal nicht gefunden. Bitte eine alternative Quelle wählen oder das Problem melden.";
    case "RATE_LIMITED":
      return "Telegram bremst Anfragen kurzzeitig aus (429 FloodWait). Bitte warte den Countdown ab und versuche es erneut.";
    case "DEVICE_REVOKED":
      return "Dieses Gerät wurde abgemeldet. Bitte kopple das Gerät neu.";
    case "DEVICE_OR_USER_REVOKED":
      return "Dieses Gerät hat noch keinen freigegebenen Film-Schlüssel. Verbinde es oben in der Startkarte mit deinem Hauptgerät oder importiere deinen Schlüssel lokal.";
    case "USER_NOT_AUTHORIZED":
      return "Dein Telegram-Konto ist für diese Mediathek noch nicht freigeschaltet. Bitte wende dich kurz an den Administrator.";
    case "UNAUTHORIZED":
      return "Deine Sitzung ist abgelaufen oder noch nicht vollständig eingerichtet. Bitte kurz neu anmelden oder oben den Film-Schlüssel einrichten.";
    case "FORBIDDEN":
      return "Für diese Aktion fehlt diesem Gerät noch die Freigabe. Bitte prüfe oben die Startkarte oder deinen Gerätestatus.";
    default: {
      const detailStr = String(
        fallbackDetail ||
          (codeOrResp && typeof codeOrResp === "object" ? codeOrResp.detail || codeOrResp.error || codeOrResp.message : "") ||
          (typeof codeOrResp === "string" ? codeOrResp : "")
      ).trim();
      return detailStr || "Unbekannter Server-Fehler. Bitte kurz warten und erneut versuchen.";
    }
  }
}

export function checkBrowserCanPlaySource(source: Partial<TelePortStreamSource> | null | undefined): {
  playable: boolean;
  reason?: string;
  notice?: string;
} {
  if (!source) {
    return { playable: true };
  }

  const rawMime = String(source.orig_mime_type || "").trim();
  const rawCodec = String(source.codec || "").trim().toLowerCase();
  const srcAny = source as any;
  const extraHint = [
    srcAny?.filename,
    srcAny?.raw_filename,
    srcAny?.label,
    srcAny?.container,
    srcAny?.video_codec,
    srcAny?.audio_codec,
  ]
    .filter(Boolean)
    .join(" ")
    .trim()
    .toLowerCase();
  const combinedCodecHint = `${rawMime.toLowerCase()} ${rawCodec} ${extraHint}`;
  const lowerMime = rawMime.toLowerCase();
  const techMaskLo = Number((source as any)?.tech_mask_lo || 0);
  const hasDtsBit = Number.isFinite(techMaskLo) && (techMaskLo & 32) !== 0;
  const isIosBrowser = isIosSafariOrTmaBrowser();

  const hasMkv =
    lowerMime.includes("video/x-matroska") ||
    lowerMime.includes("application/x-matroska") ||
    /\b(?:mkv|matroska)\b|\.mkv\b/i.test(combinedCodecHint);

  const hasDts = hasDtsBit || /\bdts(?:c|e|h|l|-hd|-ma)?\b/i.test(combinedCodecHint);

  // iOS Safari / Telegram iOS WKWebView unterstützt MKV und DTS niemals nativ
  if (isIosBrowser && (hasMkv || hasDts)) {
    return {
      playable: false,
      reason: hasMkv ? "mkv" : "dts",
      notice: TELEPORT_MKV_DTS_IOS_NOTICE
    };
  }

  if (typeof document === "undefined") {
    return { playable: true };
  }

  const probeVideo = document.createElement("video");
  const canPlay = (mimeStr: string): string => {
    try {
      return HTMLVideoElement.prototype.canPlayType.call(probeVideo, mimeStr) || "";
    } catch (_e) {
      return "";
    }
  };

  if (hasMkv) {
    const mkvSupport = canPlay(rawMime || 'video/x-matroska; codecs="avc1.42E01E, mp4a.40.2"');
    if (!mkvSupport) {
      return { playable: false, reason: "mkv", notice: TELEPORT_MKV_DTS_IOS_NOTICE };
    }
  }

  if (hasDts) {
    const dtsSupport = canPlay('video/mp4; codecs="dts"') || canPlay('video/mp4; codecs="mp4a.a9"');
    if (!dtsSupport) {
      return { playable: false, reason: "dts", notice: TELEPORT_MKV_DTS_IOS_NOTICE };
    }
  }

  const hasEc3 = /\bec-3\b|\beac3\b|\bddp(?:5\.?1|7\.?1|2\.?0)?\b|\bdd\+\b|\bdolby\s*digital\s*plus\b/i.test(combinedCodecHint);
  if (hasEc3) {
    const ec3Support = canPlay('video/mp4; codecs="ec-3"');
    if (!ec3Support) {
      return { playable: false, reason: "ec-3", notice: TELEPORT_UNSUPPORTED_WEB_FORMAT_NOTICE };
    }
  }

  const hasAc3 =
    !hasEc3 && /\bac-3\b|\bac3\b|\bdd5\.?1\b|\bdolby\s+digital\b(?!\s*plus)|\bdolby\s+audio\b/i.test(combinedCodecHint);
  if (hasAc3) {
    const ac3Support = canPlay('video/mp4; codecs="ac-3"');
    if (!ac3Support) {
      return { playable: false, reason: "ac-3", notice: TELEPORT_UNSUPPORTED_WEB_FORMAT_NOTICE };
    }
  }

  const hasHevc = /\b(?:hevc|h\.?265|x265|hev1|hvc1)\b/i.test(combinedCodecHint);
  if (hasHevc) {
    const hevcMimeToTest =
      lowerMime.includes("hev1") || lowerMime.includes("hvc1")
        ? rawMime
        : 'video/mp4; codecs="hev1.1.6.L93.B0, mp4a.40.2"';
    const hevcAlt = 'video/mp4; codecs="hvc1.1.6.L93.B0, mp4a.40.2"';
    if (!canPlay(hevcMimeToTest) && !canPlay(hevcAlt)) {
      return { playable: false, reason: "hevc", notice: TELEPORT_UNSUPPORTED_WEB_FORMAT_NOTICE };
    }
  }

  if (rawMime && lowerMime !== "application/octet-stream") {
    const directRes = canPlay(rawMime);
    if (!directRes) {
      return { playable: false, reason: "mime", notice: TELEPORT_UNSUPPORTED_WEB_FORMAT_NOTICE };
    }
  }

  return { playable: true };
}


export function parseTelegramChunkUri(uri: string): { sourceChatId: string; sourceMessageId: number } {
  const raw = String(uri || "").trim();
  const m = raw.match(/^tg:\/\/(-?\d+)\/(\d+)$/i);
  if (!m) {
    throw new Error(`Ungültige Chunk-URI: ${raw}`);
  }
  return {
    sourceChatId: m[1],
    sourceMessageId: parseInt(m[2], 10)
  };
}


export interface AlignedGetFilePartPlan {
  alignedOffset: number;
  limit: number;
  sliceStartInPart: number;
  sliceEndInPart: number;
  destOffset: number;
}

export function plan1MbAlignedGetFileCalls(
  byteOffset: number,
  byteLength: number
): AlignedGetFilePartPlan[] {
  if (!(byteLength > 0) || byteOffset < 0) return [];

  const plans: AlignedGetFilePartPlan[] = [];
  const requestedEnd = byteOffset + byteLength;
  let cursor = byteOffset;

  while (cursor < requestedEnd) {
    // Abrunden auf 4096-Byte-Grenze
    const alignedOffset = cursor - (cursor % ALIGN_4K);
    const currentMbIndex = Math.floor(alignedOffset / ONE_MB);
    const nextMbBoundary = (currentMbIndex + 1) * ONE_MB;
    const maxBytesBefore1MbBoundary = nextMbBoundary - alignedOffset;

    const neededFromAligned = requestedEnd - alignedOffset;

    // Wähle einen Teiler von 1048576 (max 512 KB), der:
    // 1. alignedOffset % limit === 0 erfüllt (oder die 1-MB-Grenze niemals überschreitet)
    // 2. limit <= maxBytesBefore1MbBoundary erfüllt
    let chosenLimit = ALIGN_4K;
    for (const candidateLimit of ALLOWED_GETFILE_LIMITS) {
      if (candidateLimit > maxBytesBefore1MbBoundary) continue;
      if (Math.floor(alignedOffset / ONE_MB) !== Math.floor((alignedOffset + candidateLimit - 1) / ONE_MB)) {
        continue;
      }
      // Bevorzuge 512 KB / 256 KB für hohen Durchsatz, oder kleineren Teiler bei kleinen Probes
      if (candidateLimit <= DEFAULT_SLICE_LIMIT) {
        if (neededFromAligned >= candidateLimit / 2 || candidateLimit <= 65536) {
          chosenLimit = candidateLimit;
          break;
        }
      }
    }

    // Harte Invarianten-Prüfung gemäß Anforderung #4:
    // 1. offset durch 4096 teilbar
    // 2. limit Teiler von 1048576
    // 3. Math.floor(offset / 1048576) === Math.floor((offset + limit - 1) / 1048576)
    if (
      alignedOffset % ALIGN_4K !== 0 ||
      ONE_MB % chosenLimit !== 0 ||
      Math.floor(alignedOffset / ONE_MB) !== Math.floor((alignedOffset + chosenLimit - 1) / ONE_MB)
    ) {
      throw new Error(
        `MTProto 1-MB-Alignment-Verletzung: offset=${alignedOffset}, limit=${chosenLimit}`
      );
    }

    const partEnd = alignedOffset + chosenLimit;
    const validEnd = Math.min(requestedEnd, partEnd);
    const sliceStartInPart = cursor - alignedOffset;
    const sliceEndInPart = validEnd - alignedOffset;
    const destOffset = cursor - byteOffset;

    plans.push({
      alignedOffset,
      limit: chosenLimit,
      sliceStartInPart,
      sliceEndInPart,
      destOffset
    });

    cursor = validEnd;
  }

  return plans;
}


export function escapeHtml(str: unknown): string {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function createCloseIconSvg(): SVGSVGElement {
  const svgNs = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNs, "svg");
  svg.setAttribute("class", "ui-ico tp-close-ico");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svgNs, "path");
  path.setAttribute("d", "M18 6 6 18M6 6l12 12");
  svg.appendChild(path);
  return svg;
}

export function clearElementChildren(el: Element): void {
  const win = typeof window !== "undefined" ? (window as any) : null;
  if (typeof win?.tpClearElClient === "function") {
    win.tpClearElClient(el);
    return;
  }
  if (typeof el.replaceChildren === "function") {
    el.replaceChildren();
  } else {
    while (el.firstChild) el.removeChild(el.firstChild);
  }
}

export function createVaultDomEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | boolean | null | undefined>,
  children?: Array<Node | string | null | undefined | false>
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "className" || k === "class") {
        el.className = String(v);
      } else if (k === "style") {
        el.style.cssText = String(v);
      } else if (k === "text") {
        el.textContent = String(v);
      } else if (v === true) {
        el.setAttribute(k, "");
      } else {
        el.setAttribute(k, String(v));
      }
    }
  }
  if (children) {
    for (const child of children) {
      if (child === null || child === undefined || child === false) continue;
      if (typeof child === "string") {
        el.appendChild(document.createTextNode(child));
      } else {
        el.appendChild(child);
      }
    }
  }
  return el;
}

export function showTelePortBanner(message: string, level: "warn" | "error" | "info" = "warn"): void {
  const win = window as any;
  const icon = level === "error" ? "❌" : level === "info" ? "ℹ️" : "⚠️";
  if (typeof win.showHudToast === "function") {
    win.showHudToast(`${icon} ${message}`);
  }
  if (typeof document === "undefined") return;

  const borderColor =
    level === "error"
      ? "rgba(244,63,94,0.85)"
      : level === "info"
        ? "rgba(56,189,248,0.75)"
        : "rgba(245,158,11,0.75)";

  let banner = document.getElementById("tpVaultGlobalBanner");
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "tpVaultGlobalBanner";
    banner.className = "tp-vault-banner";
    banner.setAttribute("role", "status");
    banner.style.borderColor = borderColor;
    document.body.appendChild(banner);
  } else {
    banner.style.borderColor = borderColor;
  }
  clearElementChildren(banner);
  const msgSpan = createVaultDomEl("span", {
    style: "min-width:0;line-height:1.4",
    text: `${icon} ${message}`,
  });
  const dismissBtn = createVaultDomEl(
    "button",
    {
      type: "button",
      id: "tpVaultBannerDismissBtn",
      className: "btn close-slate tp-close-btn is-compact",
      title: "Hinweis schließen",
      "aria-label": "Hinweis schließen",
    },
    [createCloseIconSvg()]
  );
  dismissBtn.addEventListener("click", () => {
    banner?.remove();
  });
  banner.append(msgSpan, dismissBtn);
}

export function setWebStreamLoadingStatus(message: string | null): void {
  if (typeof window === "undefined") return;
  const win = window as any;
  if (typeof win.setBusyState !== "function") return;
  try {
    if (message) {
      win.setBusyState(true, message);
    } else {
      win.setBusyState(false);
    }
  } catch (_e) {}
}

export function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

