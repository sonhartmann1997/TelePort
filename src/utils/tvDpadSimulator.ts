import { WorkerEnvVar, WorkerRequestData } from '../types/worker';
import { executeWorkerSandbox, SimulatedKVNamespace } from './workerSandbox';

export type TvDpadKey = 'Up' | 'Down' | 'Left' | 'Right' | 'Enter' | 'Back';

export type TvDpadInputProfile = 'firetv' | 'keyboard';

export type TvActiveScope =
  | 'hero'
  | 'catalog'
  | 'topbar'
  | 'detail'
  | 'sidebar'
  | 'right-menu'
  | 'overlay'
  | 'dialog'
  | 'unknown';

export interface TvFocusSnapshot {
  selector: string;
  tag: string;
  id: string;
  label: string;
  scope: TvActiveScope;
  connected: boolean;
  visible: boolean;
  hasVisibleFocusRing: boolean;
  ringStyle: string;
  rect: { x: number; y: number; w: number; h: number } | null;
}

export interface TvDpadStepTrace {
  stepIndex: number;
  key: TvDpadKey;
  inputProfile: TvDpadInputProfile;
  delayBetweenStepsMs: number;
  latencyMs: number;
  beforeFocus: TvFocusSnapshot | null;
  afterFocus: TvFocusSnapshot | null;
  focusChanged: boolean;
  scopeChanged: boolean;
  hasVisibleFocusRing: boolean;
  deadEnd: boolean;
  note: string;
}

export interface TvDpadSimulationReport {
  scenarioId: string;
  scenarioName: string;
  inputProfile: TvDpadInputProfile;
  totalSteps: number;
  totalDurationMs: number;
  avgStepLatencyMs: number;
  maxStepLatencyMs: number;
  focusTransitions: number;
  scopeTransitions: number;
  deadEnds: number;
  missingFocusRings: number;
  passed: boolean;
  summary: string;
  steps: TvDpadStepTrace[];
  executedAt: number;
}

export interface TvDpadScenarioPreset {
  id: string;
  name: string;
  description: string;
  profile: TvDpadInputProfile;
  sequence: TvDpadKey[];
}

export const TV_DPAD_KEY_LIST: TvDpadKey[] = ['Up', 'Down', 'Left', 'Right', 'Enter', 'Back'];

export const TV_DPAD_SCENARIO_PRESETS: TvDpadScenarioPreset[] = [
  {
    id: 'tv_full_chain',
    name: 'Vollständige TV-Kette (Hero → Katalog → Detail → Back → Menü)',
    description:
      'Durchläuft synchron mit 0ms Verzögerung alle 6 Steuerkreuz-Tasten (Up, Down, Left, Right, Enter, Back) über Katalog, Detail-Ansicht und Rücksprung.',
    profile: 'firetv',
    sequence: [
      'Down',
      'Right',
      'Right',
      'Down',
      'Left',
      'Enter',
      'Down',
      'Right',
      'Up',
      'Back',
      'Left',
      'Up',
      'Down',
      'Back',
    ],
  },
  {
    id: 'tv_grid_zigzag_burst',
    name: '0ms-Burst: Katalog-Raster Zickzack (32 Schritte)',
    description:
      'Stresstest für lückenlose 0ms-Fokuswechsel ohne Layout-Stau, Fokusverlust oder Sackgassen im Katalog- und Kopfbereich.',
    profile: 'firetv',
    sequence: [
      'Down', 'Right', 'Right', 'Right', 'Down', 'Left', 'Left', 'Left',
      'Down', 'Right', 'Down', 'Right', 'Up', 'Left', 'Up', 'Right',
      'Down', 'Right', 'Right', 'Down', 'Left', 'Up', 'Left', 'Up',
      'Right', 'Down', 'Left', 'Up', 'Up', 'Right', 'Left', 'Down',
    ],
  },
  {
    id: 'tv_enter_back_cycle',
    name: 'Enter / Back Overlay- & Fokus-Wiederherstellung',
    description:
      'Öffnet Elemente per Enter und schließt sie unmittelbar per Back (0ms), um Fokus-Rückkehr und Back-Stack-Stabilität zu verifizieren.',
    profile: 'firetv',
    sequence: [
      'Down',
      'Enter',
      'Down',
      'Right',
      'Back',
      'Right',
      'Enter',
      'Down',
      'Back',
      'Up',
      'Enter',
      'Back',
    ],
  },
  {
    id: 'tv_keyboard_compat_chain',
    name: 'Desktop-Keyboard & TV-Remote Kompatibilitätskette',
    description:
      'Prüft Standard-DOM-Tastaturevents (Arrow*, Enter, Escape) kettenartig mit 0ms Verzögerung im TV-Modus.',
    profile: 'keyboard',
    sequence: [
      'Down', 'Right', 'Down', 'Left', 'Enter', 'Down', 'Up', 'Back', 'Left', 'Up', 'Down', 'Right',
    ],
  },
];

interface ResolvedKeySpec {
  key: string;
  code: string;
  keyCode: number;
}

export function resolveTvDpadKeySpec(
  dpadKey: TvDpadKey,
  profile: TvDpadInputProfile
): ResolvedKeySpec {
  if (profile === 'firetv') {
    switch (dpadKey) {
      case 'Up':
        return { key: 'ArrowUp', code: 'ArrowUp', keyCode: 19 };
      case 'Down':
        return { key: 'ArrowDown', code: 'ArrowDown', keyCode: 20 };
      case 'Left':
        return { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 21 };
      case 'Right':
        return { key: 'ArrowRight', code: 'ArrowRight', keyCode: 22 };
      case 'Enter':
        return { key: 'Select', code: 'Enter', keyCode: 23 };
      case 'Back':
        return { key: 'GoBack', code: 'Escape', keyCode: 4 };
    }
  }
  switch (dpadKey) {
    case 'Up':
      return { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 };
    case 'Down':
      return { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 };
    case 'Left':
      return { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 };
    case 'Right':
      return { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 };
    case 'Enter':
      return { key: 'Enter', code: 'Enter', keyCode: 13 };
    case 'Back':
      return { key: 'Escape', code: 'Escape', keyCode: 27 };
  }
}

export function parseDpadSequenceText(raw: string): TvDpadKey[] {
  const tokens = raw
    .split(/[\s,;>→|+]+/)
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  const out: TvDpadKey[] = [];
  for (const tok of tokens) {
    if (tok === 'up' || tok === 'u' || tok === 'arrowup' || tok === '↑') out.push('Up');
    else if (tok === 'down' || tok === 'd' || tok === 'arrowdown' || tok === '↓') out.push('Down');
    else if (tok === 'left' || tok === 'l' || tok === 'arrowleft' || tok === '←') out.push('Left');
    else if (tok === 'right' || tok === 'r' || tok === 'arrowright' || tok === '→') out.push('Right');
    else if (tok === 'enter' || tok === 'ok' || tok === 'select' || tok === '↵') out.push('Enter');
    else if (tok === 'back' || tok === 'esc' || tok === 'escape' || tok === 'goback' || tok === '⌫') out.push('Back');
  }
  return out;
}

function detectActiveScope(doc: Document, el: HTMLElement | null): TvActiveScope {
  if (
    doc.getElementById('tpSecureContextGuardModal') ||
    doc.getElementById('tpEmergencyVaultConfigOverlay') ||
    doc.getElementById('tpMtprotoLoginModalOverlay') ||
    doc.getElementById('tpBotNotStartedModal') ||
    doc.getElementById('tpVaultOpenBrowserModal') ||
    doc.getElementById('tpWebCodecHintOverlay') ||
    doc.getElementById('tpWebStreamPlayerOverlay') ||
    doc.getElementById('tpV1KeyringModalOverlay')
  ) {
    return 'overlay';
  }
  if (doc.getElementById('customDialogRoot')?.firstElementChild) return 'dialog';
  if (doc.getElementById('subModalOverlayRoot')?.firstElementChild) return 'overlay';
  if (doc.getElementById('modalRoot')?.firstElementChild) return 'detail';
  const sidebar = doc.getElementById('filterSidebarDrawer');
  if (sidebar && sidebar.classList.contains('open')) return 'sidebar';
  const elev = doc.getElementById('tvQuickJumpElevator');
  if (
    elev &&
    (elev.classList.contains('has-subpanel') ||
      elev.classList.contains('is-visible') ||
      elev.classList.contains('is-hover-expanded'))
  ) {
    return 'right-menu';
  }
  if (el) {
    if (el.closest('#topUnifiedBar')) return 'topbar';
    if (el.closest('.hero, #heroStageWrapEl, #heroBannerSlot')) return 'hero';
    if (el.closest('#modalRoot')) return 'detail';
    if (el.closest('#filterSidebarDrawer')) return 'sidebar';
    if (el.closest('#tvQuickJumpElevator')) return 'right-menu';
    if (el.closest('#resultsGridContainer, #appRoot')) return 'catalog';
  }
  if (doc.body?.classList.contains('in-hero-slider')) return 'hero';
  return 'catalog';
}

function describeElementSelector(el: HTMLElement): string {
  const tag = el.tagName.toLowerCase();
  const idPart = el.id ? `#${el.id}` : '';
  const clsList = Array.from(el.classList || [])
    .filter((c) => c !== 'spatial-focus' && c !== 'is-enter-holding' && !c.startsWith('kb-'))
    .slice(0, 2);
  const clsPart = clsList.length > 0 ? `.${clsList.join('.')}` : '';
  return `${tag}${idPart}${clsPart}`;
}

function describeElementLabel(el: HTMLElement): string {
  const raw =
    el.getAttribute('data-card-title') ||
    el.getAttribute('aria-label') ||
    el.getAttribute('title') ||
    el.getAttribute('placeholder') ||
    el.textContent ||
    '';
  const compact = raw.replace(/\s+/g, ' ').trim();
  if (compact.length > 44) return `${compact.slice(0, 41)}...`;
  return compact || describeElementSelector(el);
}

function inspectFocusRing(win: Window, el: HTMLElement): { visible: boolean; styleSummary: string } {
  const targets: HTMLElement[] = [el];
  if (el.classList.contains('card')) {
    const posterWrap = el.querySelector('.card-poster-wrap') as HTMLElement | null;
    if (posterWrap) targets.unshift(posterWrap);
  }
  for (const t of targets) {
    try {
      const cs = win.getComputedStyle(t);
      const outlineW = parseFloat(cs.outlineWidth || '0') || 0;
      const hasOutline = cs.outlineStyle !== 'none' && outlineW >= 1.5;
      const hasShadow = Boolean(cs.boxShadow && cs.boxShadow !== 'none');
      if (hasOutline) {
        return { visible: true, styleSummary: `outline ${cs.outlineWidth} ${cs.outlineStyle} ${cs.outlineColor}` };
      }
      if (hasShadow) {
        return { visible: true, styleSummary: `box-shadow active` };
      }
    } catch {
      // Ignore cross-frame/detached style inspection errors
    }
  }
  return { visible: false, styleSummary: 'none' };
}

export function captureTvFocusSnapshot(win: Window, doc: Document): TvFocusSnapshot | null {
  const spatialEl = doc.querySelector('.spatial-focus') as HTMLElement | null;
  const activeEl =
    doc.activeElement && doc.activeElement !== doc.body && doc.activeElement !== doc.documentElement
      ? (doc.activeElement as HTMLElement)
      : null;
  const target = spatialEl || activeEl;
  if (!target) return null;

  const connected = Boolean(doc.body && doc.body.contains(target));
  let rectObj: { x: number; y: number; w: number; h: number } | null = null;
  let visible = false;
  if (connected) {
    try {
      const r = target.getBoundingClientRect();
      rectObj = {
        x: Math.round(r.left),
        y: Math.round(r.top),
        w: Math.round(r.width),
        h: Math.round(r.height),
      };
      visible = r.width > 0 && r.height > 0;
    } catch {
      rectObj = null;
      visible = false;
    }
  }
  const ring = connected ? inspectFocusRing(win, target) : { visible: false, styleSummary: 'detached' };
  return {
    selector: describeElementSelector(target),
    tag: target.tagName.toLowerCase(),
    id: target.id || '',
    label: describeElementLabel(target),
    scope: detectActiveScope(doc, target),
    connected,
    visible,
    hasVisibleFocusRing: ring.visible,
    ringStyle: ring.styleSummary,
    rect: rectObj,
  };
}

function createSyntheticKeyEvent(
  win: Window,
  type: 'keydown' | 'keyup',
  spec: ResolvedKeySpec
): KeyboardEvent {
  const Ctor = (win as unknown as { KeyboardEvent?: typeof KeyboardEvent }).KeyboardEvent || KeyboardEvent;
  const ev = new Ctor(type, {
    key: spec.key,
    code: spec.code,
    bubbles: true,
    cancelable: true,
    repeat: false,
  });
  try {
    Object.defineProperty(ev, 'keyCode', { get: () => spec.keyCode, configurable: true });
    Object.defineProperty(ev, 'which', { get: () => spec.keyCode, configurable: true });
  } catch {
    // Fallback if engine forbids redefining keyCode
  }
  return ev;
}

/**
 * Dispatches a single D-Pad press (keydown + immediate keyup, 0ms gap) into the
 * target TMA iframe window/document and returns the measured focus transition.
 */
export function dispatchSingleTvDpadStep(
  win: Window,
  doc: Document,
  dpadKey: TvDpadKey,
  profile: TvDpadInputProfile,
  stepIndex: number
): TvDpadStepTrace {
  // Ensure TV device profile & keyboard-nav mode stay active
  if (doc.body) {
    if (doc.body.getAttribute('data-device') !== 'tv') {
      doc.body.setAttribute('data-device', 'tv');
    }
    if (profile === 'firetv' && doc.body.getAttribute('data-tv-profile') !== 'firetv') {
      doc.body.setAttribute('data-tv-profile', 'firetv');
    }
    doc.body.classList.add('kb-nav-active');
  }

  const beforeFocus = captureTvFocusSnapshot(win, doc);
  const spec = resolveTvDpadKeySpec(dpadKey, profile);

  const t0 = performance.now();
  const dispatchTarget: EventTarget =
    (doc.activeElement && doc.activeElement !== doc.body ? doc.activeElement : doc.body) || doc;

  const downEv = createSyntheticKeyEvent(win, 'keydown', spec);
  dispatchTarget.dispatchEvent(downEv);

  // Immediately release key (0ms) so card Enter-hold opens details immediately
  // and vertical turbo streak resets cleanly for the next chained 0ms step.
  const upTarget: EventTarget =
    (doc.activeElement && doc.activeElement !== doc.body ? doc.activeElement : doc.body) || win;
  const upEv = createSyntheticKeyEvent(win, 'keyup', spec);
  upTarget.dispatchEvent(upEv);

  const latencyMs = Number((performance.now() - t0).toFixed(2));
  const afterFocus = captureTvFocusSnapshot(win, doc);

  const focusChanged = Boolean(
    beforeFocus?.selector !== afterFocus?.selector ||
      beforeFocus?.label !== afterFocus?.label ||
      beforeFocus?.rect?.x !== afterFocus?.rect?.x ||
      beforeFocus?.rect?.y !== afterFocus?.rect?.y
  );
  const scopeChanged = Boolean(beforeFocus && afterFocus && beforeFocus.scope !== afterFocus.scope);

  // A dead-end occurs when focus disappears completely, detaches from the DOM, or collapses to 0x0
  const deadEnd = Boolean(!afterFocus || !afterFocus.connected || !afterFocus.visible);
  const hasVisibleFocusRing = Boolean(afterFocus && afterFocus.hasVisibleFocusRing);

  let note = 'Fokus aktiv';
  if (deadEnd) {
    note = !afterFocus
      ? 'Sackgasse: Kein aktives Fokus-Element gefunden'
      : !afterFocus.connected
        ? 'Sackgasse: Fokus-Element aus DOM entfernt'
        : 'Sackgasse: Fokus-Element hat 0×0 Größe (unsichtbar)';
  } else if (scopeChanged) {
    note = `Ansicht gewechselt: ${beforeFocus?.scope} → ${afterFocus?.scope}`;
  } else if (focusChanged) {
    note = `Fokus → ${afterFocus?.label}`;
  } else if (dpadKey === 'Enter' || dpadKey === 'Back') {
    note = `${dpadKey} ausgeführt (${afterFocus?.scope})`;
  } else {
    note = `Rand/Grenze erreicht (${afterFocus?.scope})`;
  }

  return {
    stepIndex,
    key: dpadKey,
    inputProfile: profile,
    delayBetweenStepsMs: 0,
    latencyMs,
    beforeFocus,
    afterFocus,
    focusChanged,
    scopeChanged,
    hasVisibleFocusRing,
    deadEnd,
    note,
  };
}

/**
 * Runs an entire sequence of TV D-Pad events chained synchronously with 0ms delay
 * between events directly against the mounted TMA iframe document.
 */
export function runChainedZeroMsTvDpadSimulation(
  win: Window,
  doc: Document,
  sequence: TvDpadKey[],
  options: {
    scenarioId: string;
    scenarioName: string;
    profile: TvDpadInputProfile;
  }
): TvDpadSimulationReport {
  const chainStart = performance.now();
  const steps: TvDpadStepTrace[] = [];

  // Seed TV mode cleanly before chain starts
  if (doc.body) {
    doc.body.setAttribute('data-device', 'tv');
    if (options.profile === 'firetv') {
      doc.body.setAttribute('data-tv-profile', 'firetv');
    } else {
      doc.body.removeAttribute('data-tv-profile');
    }
    doc.body.classList.add('kb-nav-active');
  }

  // Execute every D-Pad event tightly chained with 0ms delay
  for (let i = 0; i < sequence.length; i++) {
    const trace = dispatchSingleTvDpadStep(win, doc, sequence[i], options.profile, i + 1);
    steps.push(trace);
  }

  const totalDurationMs = Number((performance.now() - chainStart).toFixed(2));
  const avgStepLatencyMs =
    steps.length > 0
      ? Number((steps.reduce((acc, s) => acc + s.latencyMs, 0) / steps.length).toFixed(2))
      : 0;
  const maxStepLatencyMs =
    steps.length > 0 ? Number(Math.max(...steps.map((s) => s.latencyMs)).toFixed(2)) : 0;
  const focusTransitions = steps.filter((s) => s.focusChanged).length;
  const scopeTransitions = steps.filter((s) => s.scopeChanged).length;
  const deadEnds = steps.filter((s) => s.deadEnd).length;
  const missingFocusRings = steps.filter((s) => !s.deadEnd && !s.hasVisibleFocusRing).length;

  const passed = steps.length > 0 && deadEnds === 0 && focusTransitions > 0;
  const summary = passed
    ? `${steps.length} D-Pad-Events in ${totalDurationMs}ms (Ø ${avgStepLatencyMs}ms/Schritt, max ${maxStepLatencyMs}ms) · ${focusTransitions} Fokuswechsel · 0 Sackgassen · Fokus-Indikatoren: ${steps.length - missingFocusRings}/${steps.length}.`
    : deadEnds > 0
      ? `Fehlgeschlagen: ${deadEnds} Fokus-Sackgasse(n) bei ${steps.length} verketteten 0ms-Events (${totalDurationMs}ms).`
      : `Warnung: 0 Fokuswechsel bei ${steps.length} D-Pad-Events (${totalDurationMs}ms) — Fokus-Einstieg prüfen.`;

  return {
    scenarioId: options.scenarioId,
    scenarioName: options.scenarioName,
    inputProfile: options.profile,
    totalSteps: steps.length,
    totalDurationMs,
    avgStepLatencyMs,
    maxStepLatencyMs,
    focusTransitions,
    scopeTransitions,
    deadEnds,
    missingFocusRings,
    passed,
    summary,
    steps,
    executedAt: Date.now(),
  };
}

/**
 * Builds an injected TMA srcDoc configured in Fire TV / Android TV mode with
 * an isolated fetch bridge routed through `executeWorkerSandbox`.
 */
export function buildTvSimInjectedHtml(rawHtml: string, simId: string): string {
  const personaUser = {
    id: 100998877,
    first_name: 'TV-Tester',
    username: 'teleport_tv_sim',
    language_code: 'de',
  };
  const simulatedInitData = `user=${encodeURIComponent(
    JSON.stringify(personaUser)
  )}&auth_date=${Math.floor(Date.now() / 1000)}&hash=sim_valid_hmac`;

  const bridgeScript = `
<script>
(function() {
  const SIM_ID = ${JSON.stringify(simId)};
  const PERSONA_USER = ${JSON.stringify(personaUser)};
  const SIM_INIT_DATA = ${JSON.stringify(simulatedInitData)};

  // Pre-seed TV device mode before TMA boots
  try {
    localStorage.setItem("tp_device_override", "tv");
    document.addEventListener("DOMContentLoaded", function() {
      if (document.body) {
        document.body.setAttribute("data-device", "tv");
        document.body.setAttribute("data-tv-profile", "firetv");
        document.body.classList.add("kb-nav-active");
      }
    });
  } catch (e) {}

  window.Telegram = {
    WebApp: {
      initData: SIM_INIT_DATA,
      initDataUnsafe: { user: PERSONA_USER },
      platform: "tdesktop",
      colorScheme: "dark",
      version: "7.10",
      isExpanded: true,
      viewportHeight: 720,
      viewportStableHeight: 720,
      ready: function() {},
      expand: function() {},
      close: function() {},
      openTelegramLink: function() {},
      openLink: function() {},
      HapticFeedback: {
        impactOccurred: function() {},
        notificationOccurred: function() {},
        selectionChanged: function() {}
      },
      CloudStorage: {
        setItem: function(k, v, cb) { if (cb) cb(null, true); },
        getItem: function(k, cb) { if (cb) cb(null, ""); },
        getItems: function(ks, cb) { if (cb) cb(null, {}); },
        removeItem: function(k, cb) { if (cb) cb(null, true); },
        removeItems: function(ks, cb) { if (cb) cb(null, true); },
        getKeys: function(cb) { if (cb) cb(null, []); }
      },
      MainButton: { text: "", isVisible: false, show: function() {}, hide: function() {}, onClick: function() {}, offClick: function() {} },
      BackButton: { isVisible: false, show: function() {}, hide: function() {}, onClick: function() {}, offClick: function() {} }
    }
  };

  const pending = new Map();
  let reqSeq = 1;
  const simTargetOrigin = (window.location && window.location.origin && window.location.origin !== "null")
    ? window.location.origin
    : "*";
  window.addEventListener("message", function(event) {
    if (event.source !== window.parent) return;
    if (simTargetOrigin !== "*" && event.origin !== simTargetOrigin) return;
    const d = event.data;
    if (!d || d.type !== "TP_DPAD_SIM_FETCH_RESPONSE" || d.simId !== SIM_ID) return;
    const entry = pending.get(d.reqId);
    if (!entry) return;
    pending.delete(d.reqId);
    try {
      entry.resolve(new Response(d.body, { status: d.status || 200, headers: new Headers(d.headers || { "content-type": "application/json" }) }));
    } catch (err) {
      entry.reject(err);
    }
  });

  const nativeFetch = window.fetch.bind(window);
  window.fetch = function(input, init) {
    let urlStr = typeof input === "string" ? input : (input && input.url ? input.url : String(input));
    const isWorkerApi =
      urlStr.startsWith("/api/") ||
      urlStr.startsWith("https://edge-worker.workers.dev/api/") ||
      urlStr.includes("/api/tma/") ||
      urlStr.includes("/api/import-json");

    if (!isWorkerApi) {
      return nativeFetch(input, init);
    }
    try {
      if (urlStr.startsWith("http")) {
        const u = new URL(urlStr);
        urlStr = u.pathname + u.search;
      }
    } catch (e) {}

    const reqId = "dpad_req_" + (reqSeq++) + "_" + Date.now();
    const method = (init && init.method) ? String(init.method).toUpperCase() : "GET";
    const headersObj = {};
    if (init && init.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach(function(v, k) { headersObj[k] = v; });
      } else if (typeof init.headers === "object") {
        Object.assign(headersObj, init.headers);
      }
    }
    if (SIM_INIT_DATA && !headersObj["X-Telegram-Init-Data"] && !headersObj["x-telegram-init-data"]) {
      headersObj["X-Telegram-Init-Data"] = SIM_INIT_DATA;
    }
    const bodyStr = (init && typeof init.body === "string") ? init.body : "";
    return new Promise(function(resolve, reject) {
      pending.set(reqId, { resolve: resolve, reject: reject });
      window.parent.postMessage({
        type: "TP_DPAD_SIM_FETCH_REQUEST",
        simId: SIM_ID,
        reqId: reqId,
        url: urlStr,
        method: method,
        headers: headersObj,
        body: bodyStr
      }, simTargetOrigin);
    });
  };
})();
</script>`;

  const sanitizedHtml = rawHtml.replace(
    /<script\b[^>]*\bsrc=["']https:\/\/telegram\.org\/js\/telegram-web-app\.js["'][^>]*>\s*<\/script>/gi,
    ''
  );
  if (sanitizedHtml.includes('<head>')) {
    return sanitizedHtml.replace('<head>', `<head>${bridgeScript}`);
  }
  return `${bridgeScript}${sanitizedHtml}`;
}

export function buildTvSimEnvMap(envVars: WorkerEnvVar[]): Record<string, string> {
  const map: Record<string, string> = {
    ADMIN_IDS: '100998877',
    TELEGRAM_ADMIN_IDS: '100998877',
  };
  for (const v of envVars) {
    if (v.key && v.value) map[v.key] = v.value;
  }
  return map;
}

/**
 * Boots an ephemeral offscreen 1280x720 TV iframe, runs a 0ms chained D-Pad simulation,
 * and cleans up cleanly afterwards (used by "Run Suite" automated test case).
 */
export async function runAutomatedTvDpadSuiteTest(
  workerCode: string,
  envVars: WorkerEnvVar[],
  kvNamespace: SimulatedKVNamespace,
  preset: TvDpadScenarioPreset = TV_DPAD_SCENARIO_PRESETS[0]
): Promise<TvDpadSimulationReport> {
  const simId = `suite_dpad_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const envMap = buildTvSimEnvMap(envVars);

  const htmlRes = await executeWorkerSandbox(
    workerCode,
    {
      method: 'GET',
      url: '/app',
      headers: { Accept: 'text/html' },
      body: '',
      cf: {
        country: 'DE',
        city: 'Frankfurt',
        colo: 'FRA',
        asn: 13335,
        rayId: 'tv-dpad-suite-run',
        clientTrustScore: 99,
        tlsVersion: 'TLSv1.3',
      },
    },
    envMap,
    kvNamespace
  );

  const rawBody = htmlRes.response.body || '';
  if (!rawBody.includes('<html') && !rawBody.trim().startsWith('<!DOCTYPE')) {
    throw new Error(`GET /app lieferte kein TMA-HTML (HTTP ${htmlRes.response.status}).`);
  }

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.className = 'fixed -left-[9999px] top-0 w-[1280px] h-[720px] border-0 opacity-0 pointer-events-none';
  document.body.appendChild(iframe);

  const onMessage = async (event: MessageEvent) => {
    if (!iframe.contentWindow || event.source !== iframe.contentWindow) return;
    if (window.location.origin && window.location.origin !== 'null' && event.origin !== window.location.origin) {
      return;
    }
    const data = event.data;
    if (!data || data.type !== 'TP_DPAD_SIM_FETCH_REQUEST' || data.simId !== simId) return;
    const reqData: WorkerRequestData = {
      method: data.method || 'GET',
      url: data.url || '/api/tma/discover',
      headers: data.headers || { Accept: 'application/json' },
      body: data.body || '',
      cf: {
        country: 'DE',
        city: 'Frankfurt',
        colo: 'FRA',
        asn: 13335,
        rayId: 'tv-dpad-suite-api',
        clientTrustScore: 99,
        tlsVersion: 'TLSv1.3',
      },
    };
    const apiRes = await executeWorkerSandbox(workerCode, reqData, envMap, kvNamespace);
    try {
      const targetOrigin =
        window.location.origin && window.location.origin !== 'null' ? window.location.origin : '*';
      iframe.contentWindow?.postMessage(
        {
          type: 'TP_DPAD_SIM_FETCH_RESPONSE',
          simId,
          reqId: data.reqId,
          status: apiRes.response.status,
          headers: apiRes.response.headers,
          body: apiRes.response.body,
        },
        targetOrigin
      );
    } catch {
      // Ignore if iframe already torn down
    }
  };

  window.addEventListener('message', onMessage);

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Timeout beim Laden der TMA-Vorschau')), 7000);
      iframe.onload = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      iframe.srcdoc = buildTvSimInjectedHtml(rawBody, simId);
    });

    // Wait until TMA spatial navigation & initial DOM focusables are hydrated (max 2.5s)
    const win = iframe.contentWindow;
    const doc = iframe.contentDocument;
    if (!win || !doc) {
      throw new Error('Kein Zugriff auf iframe contentWindow/contentDocument.');
    }

    const waitDeadline = performance.now() + 2600;
    while (performance.now() < waitDeadline) {
      const hasCards = doc.querySelectorAll('.card').length > 0;
      const hasHeroOrBtns = doc.querySelectorAll('.hero-btn-play, #searchInput, .btn, .brand-logo').length >= 3;
      const hasSpatialScript = typeof (win as unknown as { moveSpatialFocus?: unknown }).moveSpatialFocus === 'function' ||
        Boolean(doc.getElementById('topUnifiedBar'));
      if (hasSpatialScript && (hasCards || (hasHeroOrBtns && performance.now() > waitDeadline - 1400))) {
        break;
      }
      await new Promise((r) => window.setTimeout(r, 40));
    }

    // Small settle tick so initial render paints layout rects
    await new Promise((r) => window.requestAnimationFrame(() => r(undefined)));

    return runChainedZeroMsTvDpadSimulation(win, doc, preset.sequence, {
      scenarioId: preset.id,
      scenarioName: preset.name,
      profile: preset.profile,
    });
  } finally {
    window.removeEventListener('message', onMessage);
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  }
}
