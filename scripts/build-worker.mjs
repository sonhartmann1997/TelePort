import crypto from 'node:crypto';
import fs from 'fs';
import path from 'path';
import { build as esbuildBuild, transform as esbuildTransform } from 'esbuild';

const rootDir = import.meta.dirname ? path.resolve(import.meta.dirname, '..') : process.cwd();
const workerPath = path.join(rootDir, 'build', 'worker.js');
const modulesDir = path.join(rootDir, 'worker-modules');
const tmaV1EntryPath = path.join(rootDir, 'src', 'tma-v1-entry.ts');
const tmaVaultEntryPath = path.join(rootDir, 'src', 'mtproto', 'tma-vault.ts');

export const TMA_STATIC_MARKERS = {
  cssStart: '<!-- @TMA_STATIC_CSS_START -->',
  cssEnd: '<!-- @TMA_STATIC_CSS_END -->',
  jsStart: '<!-- @TMA_STATIC_JS_START -->',
  jsEnd: '<!-- @TMA_STATIC_JS_END -->',
  modalsJsStart: '/* @TMA_LAZY_MODALS_JS_START */',
  modalsJsEnd: '/* @TMA_LAZY_MODALS_JS_END */',
  adminJsStart: '/* @TMA_LAZY_ADMIN_JS_START */',
  adminJsEnd: '/* @TMA_LAZY_ADMIN_JS_END */',
  spatialJsStart: '/* @TMA_LAZY_SPATIAL_JS_START */',
  spatialJsEnd: '/* @TMA_LAZY_SPATIAL_JS_END */',
};

function buildTmaVaultLazyShim(vaultPublicPath) {
  const safeVaultPathJson = JSON.stringify(vaultPublicPath);
  return `
window.__TMA_VAULT_ASSET_URL__ = ${safeVaultPathJson};
window.__TMA_VAULT_LOADED__ = false;
window.__tmaVaultBundlePromise = null;
const __TP_LAZY_HASH_SKEW_RELOAD_KEY__ = "tp_lazy_asset_reload_once_v1";
let __tpLazyReloadTriggered = false;
const __tpClearLazyHashSkewFlag = () => {
  try { sessionStorage.removeItem(__TP_LAZY_HASH_SKEW_RELOAD_KEY__); } catch (_e) {}
};
const __tpHandleLazyScriptHashSkew = (url, label) => {
  if (__tpLazyReloadTriggered) {
    return new Error("App wurde aktualisiert – Seite wird neu geladen.");
  }
  try {
    const prev = Number(sessionStorage.getItem(__TP_LAZY_HASH_SKEW_RELOAD_KEY__) || 0);
    const now = Date.now();
    if (!prev || (now - prev) > 60000) {
      __tpLazyReloadTriggered = true;
      sessionStorage.setItem(__TP_LAZY_HASH_SKEW_RELOAD_KEY__, String(now));
      if (typeof showHudToast === "function") showHudToast("🔄 App wurde aktualisiert – lade neu...");
      window.location.reload();
      return new Error("App wurde aktualisiert – Seite wird neu geladen.");
    }
  } catch (_e) {}
  const msg = "App wurde aktualisiert – bitte neu laden";
  if (typeof showHudToast === "function") showHudToast("⚠️ " + msg);
  return new Error(msg + " (" + label + ": " + url + ")");
};
window.__tpLoadLazyScriptOnce = function __tpLoadLazyScriptOnce(url, label, isReadyFn, promiseKey) {
  if (isReadyFn()) return Promise.resolve(true);
  if (window[promiseKey]) return window[promiseKey];
  window[promiseKey] = new Promise((res, rej) => {
    if (isReadyFn()) { res(true); return; }
    const s = document.createElement("script");
    s.src = url;
    s.async = true;
    s.onload = () => {
      if (isReadyFn()) {
        __tpClearLazyHashSkewFlag();
        res(true);
      } else {
        window[promiseKey] = null;
        rej(new Error(label + "-Bundle geladen, aber nicht initialisiert."));
      }
    };
    s.onerror = () => {
      window[promiseKey] = null;
      rej(__tpHandleLazyScriptHashSkew(url, label));
    };
    document.head.appendChild(s);
  });
  return window[promiseKey];
};
window.ensureTelePortVaultLoaded = function ensureTelePortVaultLoaded() {
  if (Boolean(window.TelePortNative)) return Promise.resolve(false);
  return window.__tpLoadLazyScriptOnce(
    window.__TMA_VAULT_ASSET_URL__,
    "MTProto-Vault",
    () => {
      if (window.TelePortVault) {
        window.__TMA_VAULT_LOADED__ = true;
        return true;
      }
      return false;
    },
    "__tmaVaultBundlePromise"
  );
};
`;
}

function buildTmaModalsLazyShim(modalsPublicPath) {
  const safePathJson = JSON.stringify(modalsPublicPath);
  return `
window.__TMA_MODALS_ASSET_URL__ = ${safePathJson};
window.__TMA_MODALS_LOADED__ = false;
window.__tmaModalsBundlePromise = null;
window.ensureTelePortModalsLoaded = function ensureTelePortModalsLoaded() {
  return window.__tpLoadLazyScriptOnce(
    window.__TMA_MODALS_ASSET_URL__,
    "Modals-Wishlist",
    () => Boolean(window.__TMA_MODALS_LOADED__),
    "__tmaModalsBundlePromise"
  );
};
function ensureSubModalMountClient() {
  let el = document.getElementById("subModalOverlayRoot");
  if (!el) {
    el = document.createElement("div");
    el.id = "subModalOverlayRoot";
    document.body.appendChild(el);
  }
  return el;
}
function closeSubModalOverlayClient() {
  const el = document.getElementById("subModalOverlayRoot");
  if (el && typeof tpClearElClient === "function") tpClearElClient(el);
}
function invalidateClientWishlistCache() {}
function renderWishlistViewDomOnly() {}
function focusFirstVisibleSettingsOptionClient() { return false; }
function __tpMakeLazyModalForwarder(fnName) {
  const stub = function() {
    const args = arguments;
    const selfCtx = this;
    return window.ensureTelePortModalsLoaded().then(() => {
      const realFn = window[fnName];
      if (typeof realFn === "function" && realFn !== stub) {
        return realFn.apply(selfCtx, args);
      }
      return undefined;
    }).catch((err) => {
      if (typeof showHudToast === "function") showHudToast("⚠️ " + String((err && err.message) || err || "Modul konnte nicht geladen werden."));
    });
  };
  return stub;
}
var openEpisodeCorrectionModal = __tpMakeLazyModalForwarder("openEpisodeCorrectionModal");
var openMediaReportModal = __tpMakeLazyModalForwarder("openMediaReportModal");
var openEpisodeStory = __tpMakeLazyModalForwarder("openEpisodeStory");
var openEpisodeStoryFromEl = __tpMakeLazyModalForwarder("openEpisodeStoryFromEl");
var loadWishlist = __tpMakeLazyModalForwarder("loadWishlist");
var loadSettingsView = __tpMakeLazyModalForwarder("loadSettingsView");
var toggleWishlistItem = __tpMakeLazyModalForwarder("toggleWishlistItem");
var toggleEpisodeSave = __tpMakeLazyModalForwarder("toggleEpisodeSave");
var deleteSavedUid = __tpMakeLazyModalForwarder("deleteSavedUid");
var ensureWishlistDataCachedClient = __tpMakeLazyModalForwarder("ensureWishlistDataCachedClient");
var filterSeasonEpisodesInlineClient = __tpMakeLazyModalForwarder("filterSeasonEpisodesInlineClient");
var scrollToActiveProgressEpisodeClient = __tpMakeLazyModalForwarder("scrollToActiveProgressEpisodeClient");
var switchSettingsSectionTabClient = __tpMakeLazyModalForwarder("switchSettingsSectionTabClient");
`;
}

function buildTmaSpatialLazyShim(spatialPublicPath) {
  const safePathJson = JSON.stringify(spatialPublicPath);
  return `
window.__TMA_SPATIAL_ASSET_URL__ = ${safePathJson};
window.__TMA_SPATIAL_LOADED__ = false;
window.__tmaSpatialBundlePromise = null;
var currentSpatialEl = null;
var lastElevatorReturnEl = null;
window.ensureTelePortSpatialLoaded = function ensureTelePortSpatialLoaded() {
  return window.__tpLoadLazyScriptOnce(
    window.__TMA_SPATIAL_ASSET_URL__,
    "Spatial-Nav",
    () => Boolean(window.__TMA_SPATIAL_LOADED__),
    "__tmaSpatialBundlePromise"
  );
};
function syncStickyHeaderCssVars() {
  try {
    const hdr = document.querySelector("header");
    if (hdr && document.documentElement) {
      const h = Math.round(hdr.getBoundingClientRect().height || 0);
      if (h > 0) document.documentElement.style.setProperty("--sticky-header-h", h + "px");
    }
  } catch (_e) {}
}
function invalidateSpatialVisibleFocusablesCache() {}
function invalidateSpatialTickRectCache() {}
function clearAllSpatialFocusClasses() {}
function clearCardSubnavState() {}
function isCardSubElement() { return false; }
function getActiveForegroundCinemaContextClient() { return null; }
function syncCatalogFocusInfoBarClient() {}
function clearSearchShortcutReturnCardClient() {}
function getTopTpVaultOverlayClient() { return null; }
function isManualNoTmdbModalOpenClient() {
  const el = document.getElementById("manualNoTmdbConfirmModalOverlay");
  return Boolean(el && el.style.display && el.style.display !== "none");
}
function isSpatialElTrulyVisibleClient(el) {
  if (!el || !el.isConnected) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}
function getSpatialScrollBehaviorClient() {
  const isTv = Boolean(document.body && document.body.getAttribute("data-device") === "tv");
  return isTv ? "auto" : "smooth";
}
function focusSearchWithoutScrollClient(ev) {
  if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
  const inp = document.getElementById("searchInput");
  if (inp && typeof inp.focus === "function") {
    try { inp.focus({ preventScroll: true }); } catch (_e) { inp.focus(); }
  }
}
function __tpForwardSpatialCall(fnName, args) {
  const shouldLoad = Boolean(
    window.__TMA_SPATIAL_LOADED__ ||
    window.__tmaSpatialBundlePromise ||
    (document.body && document.body.getAttribute("data-device") === "tv")
  );
  if (!shouldLoad) return;
  window.ensureTelePortSpatialLoaded().then(() => {
    const realFn = window[fnName];
    if (typeof realFn === "function" && !realFn.__tpSpatialStub) {
      realFn.apply(window, args);
    }
  }).catch(() => {});
}
function setSpatialFocus() { __tpForwardSpatialCall("setSpatialFocus", arguments); }
setSpatialFocus.__tpSpatialStub = true;
function jumpSpatialFocus() { __tpForwardSpatialCall("jumpSpatialFocus", arguments); }
jumpSpatialFocus.__tpSpatialStub = true;
function focusFirstResultCard() { __tpForwardSpatialCall("focusFirstResultCard", arguments); }
focusFirstResultCard.__tpSpatialStub = true;
(function bindLazySpatialTriggers() {
  if (window.__tpLazySpatialTriggersBound) return;
  window.__tpLazySpatialTriggersBound = true;
  const onFirstNavKey = (ev) => {
    if (window.__TMA_SPATIAL_LOADED__) {
      window.removeEventListener("keydown", onFirstNavKey, true);
      return;
    }
    const k = String((ev && ev.key) || "");
    const isNavKey =
      k === "ArrowUp" || k === "ArrowDown" || k === "ArrowLeft" || k === "ArrowRight" ||
      k === "Tab" || k === "Escape" || k === "F1" || k === "?" || k === "/" ||
      k === "MediaPlayPause" || k === "MediaFastForward" || k === "MediaRewind" ||
      k === "ContextMenu" || k === "BrowserBack" || k === "GoBack" || k === "Select";
    if (!isNavKey) return;
    const activeTag = document.activeElement ? String(document.activeElement.tagName || "").toUpperCase() : "";
    const inEditable = activeTag === "INPUT" || activeTag === "TEXTAREA" || activeTag === "SELECT";
    const arrowDir = !inEditable
      ? (k === "ArrowUp" ? "up" : k === "ArrowDown" ? "down" : k === "ArrowLeft" ? "left" : k === "ArrowRight" ? "right" : "")
      : "";
    if (arrowDir) ev.preventDefault();
    window.removeEventListener("keydown", onFirstNavKey, true);
    window.ensureTelePortSpatialLoaded().then(() => {
      if (arrowDir && typeof window.moveSpatialFocus === "function") {
        window.moveSpatialFocus(arrowDir, false, false);
      }
    }).catch(() => {});
  };
  window.addEventListener("keydown", onFirstNavKey, true);
  window.addEventListener("gamepadconnected", () => {
    window.ensureTelePortSpatialLoaded().catch(() => {});
  }, { once: true });
})();
`;
}

function escapeForJsTemplateLiteral(str) {
  return String(str).replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
}

function parseCssTopLevelNodes(css) {
  const nodes = [];
  let i = 0;
  const n = css.length;
  while (i < n) {
    while (i < n && /\s/.test(css[i])) i++;
    if (i >= n) break;
    if (css[i] === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      continue;
    }
    const start = i;
    if (css[i] === '@') {
      let inStr = null;
      while (i < n) {
        const c = css[i];
        if (inStr) {
          if (c === '\\') i += 2;
          else {
            if (c === inStr) inStr = null;
            i++;
          }
          continue;
        }
        if (c === '"' || c === "'") {
          inStr = c;
          i++;
          continue;
        }
        if (c === '/' && css[i + 1] === '*') {
          const e = css.indexOf('*/', i + 2);
          i = e === -1 ? n : e + 2;
          continue;
        }
        if (c === '{' || c === ';') break;
        i++;
      }
      const header = css.slice(start, i).trim().replace(/\s+/g, ' ');
      if (css[i] === ';') {
        i++;
        nodes.push({ type: 'at-stmt', text: css.slice(start, i) });
        continue;
      }
      if (i >= n) break;
      i++; // {
      const bStart = i;
      let depth = 1;
      let inStr2 = null;
      while (i < n && depth > 0) {
        const c = css[i];
        if (inStr2) {
          if (c === '\\') i += 2;
          else {
            if (c === inStr2) inStr2 = null;
            i++;
          }
          continue;
        }
        if (c === '"' || c === "'") {
          inStr2 = c;
          i++;
          continue;
        }
        if (c === '/' && css[i + 1] === '*') {
          const e = css.indexOf('*/', i + 2);
          i = e === -1 ? n : e + 2;
          continue;
        }
        if (c === '{') depth++;
        else if (c === '}') depth--;
        i++;
      }
      nodes.push({ type: 'at-block', header, body: css.slice(bStart, i - 1), text: css.slice(start, i) });
    } else {
      let inStr = null;
      while (i < n) {
        const c = css[i];
        if (inStr) {
          if (c === '\\') i += 2;
          else {
            if (c === inStr) inStr = null;
            i++;
          }
          continue;
        }
        if (c === '"' || c === "'") {
          inStr = c;
          i++;
          continue;
        }
        if (c === '/' && css[i + 1] === '*') {
          const e = css.indexOf('*/', i + 2);
          i = e === -1 ? n : e + 2;
          continue;
        }
        if (c === '{') break;
        i++;
      }
      if (i >= n) break;
      const selector = css.slice(start, i).trim();
      i++; // {
      const bStart = i;
      let depth = 1;
      let inStr2 = null;
      while (i < n && depth > 0) {
        const c = css[i];
        if (inStr2) {
          if (c === '\\') i += 2;
          else {
            if (c === inStr2) inStr2 = null;
            i++;
          }
          continue;
        }
        if (c === '"' || c === "'") {
          inStr2 = c;
          i++;
          continue;
        }
        if (c === '/' && css[i + 1] === '*') {
          const e = css.indexOf('*/', i + 2);
          i = e === -1 ? n : e + 2;
          continue;
        }
        if (c === '{') depth++;
        else if (c === '}') depth--;
        i++;
      }
      nodes.push({ type: 'rule', selector, body: css.slice(bStart, i - 1), text: css.slice(start, i) });
    }
  }
  return nodes;
}

function splitCssSelectorBranches(sel) {
  const parts = [];
  let cur = '';
  let paren = 0;
  let brack = 0;
  let inStr = null;
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i];
    if (inStr) {
      cur += c;
      if (c === '\\') cur += sel[++i] || '';
      else if (c === inStr) inStr = null;
      continue;
    }
    if (c === '"' || c === "'") {
      inStr = c;
      cur += c;
      continue;
    }
    if (c === '(') paren++;
    else if (c === ')') paren--;
    else if (c === '[') brack++;
    else if (c === ']') brack--;
    if (c === ',' && paren === 0 && brack === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function classifyCssSelectorMode(sel) {
  const withoutNot = sel.replace(/:not\([^()]*\)/g, '');
  const isLight = /\[data-theme\s*=\s*["']?light["']?\]/.test(withoutNot);
  const isCyberpunk = /\[data-theme\s*=\s*["']?cyberpunk["']?\]/.test(withoutNot);
  const isTv = /\[data-device\s*=\s*["']?tv["']?\]/.test(withoutNot);
  // Combined [data-device="tv"][data-theme="light"|"cyberpunk"] rules stay in their theme bundle (higher specificity than both)
  if (isLight) return 'light';
  if (isCyberpunk) return 'cyberpunk';
  if (isTv) return 'tv';
  return 'base';
}

function splitTmaCssByMode(rawCss) {
  const buckets = { base: [], light: [], cyberpunk: [], tv: [] };

  function pushToBucket(bucketName, entry) {
    const arr = buckets[bucketName];
    const key = entry.wrappers.join(' || ');
    // Merge directly adjacent identical @media / @supports wrappers without altering cascade order
    if (key && arr.length > 0 && arr[arr.length - 1].key === key) {
      arr[arr.length - 1].rules.push(...entry.rules);
    } else {
      arr.push({ key, wrappers: entry.wrappers, rules: entry.rules });
    }
  }

  function routeNodes(nodes, wrappers = []) {
    for (const node of nodes) {
      if (node.type === 'rule') {
        const grouped = { base: [], light: [], cyberpunk: [], tv: [] };
        for (const s of splitCssSelectorBranches(node.selector)) {
          grouped[classifyCssSelectorMode(s)].push(s);
        }
        for (const mode of ['base', 'light', 'cyberpunk', 'tv']) {
          if (grouped[mode].length > 0) {
            pushToBucket(mode, {
              wrappers,
              rules: [`${grouped[mode].join(',')} {${node.body}}`],
            });
          }
        }
      } else if (node.type === 'at-block') {
        if (/^@(-webkit-)?keyframes\b/i.test(node.header)) {
          pushToBucket('base', { wrappers: [], rules: [node.text] });
        } else {
          routeNodes(parseCssTopLevelNodes(node.body), [...wrappers, node.header]);
        }
      } else if (node.type === 'at-stmt') {
        pushToBucket('base', { wrappers: [], rules: [node.text] });
      }
    }
  }

  routeNodes(parseCssTopLevelNodes(rawCss));

  function serializeBucket(entries) {
    return entries
      .map((e) => {
        let content = e.rules.join('\n');
        for (let i = e.wrappers.length - 1; i >= 0; i--) {
          content = `${e.wrappers[i]} {\n${content}\n}`;
        }
        return content;
      })
      .join('\n');
  }

  return {
    baseCss: serializeBucket(buckets.base),
    lightCss: serializeBucket(buckets.light),
    cyberpunkCss: serializeBucket(buckets.cyberpunk),
    tvCss: serializeBucket(buckets.tv),
  };
}

function buildModeCssLoaderScript(lightPublicPath, cyberpunkPublicPath, tvPublicPath) {
  const lightJson = JSON.stringify(lightPublicPath || '');
  const cyberJson = JSON.stringify(cyberpunkPublicPath || '');
  const tvJson = JSON.stringify(tvPublicPath || '');
  return `(function(){var l=${lightJson},c=${cyberJson},t=${tvJson},h=document.head;if(!h)return;function ensure(id,href,beforeId){if(!href||document.getElementById(id))return;var el=document.createElement("link");el.id=id;el.rel="stylesheet";el.href=href;var ref=beforeId?document.getElementById(beforeId):null;if(ref&&ref.parentNode===h)h.insertBefore(el,ref);else h.appendChild(el);}function isTvHint(){try{var n=window.TelePortNative;if(n&&typeof n.getPlatform==="function"&&String(n.getPlatform()||"").toLowerCase().indexOf("tv")!==-1)return true;var u=String(navigator.userAgent||"").toLowerCase();if(/firetv|androidtv|fire\\s?tv|android.*tv|smart-?tv|googletv|bravia|webos|tizen|crkey|playstation|xbox|nintendo/.test(u)||/(^|[^a-z0-9])aft[a-z0-9]{1,5}([^a-z0-9]|$)/.test(u))return true;if(u.indexOf("android")!==-1&&u.indexOf("mobile")===-1&&Number(navigator.maxTouchPoints||0)===0&&(window.innerWidth||0)>=900)return true;}catch(_e){}return false;}function sync(){var b=document.body;var theme=b?String(b.getAttribute("data-theme")||""):"";var isTv=b&&b.getAttribute("data-device")==="tv";if(!b){try{theme=String(localStorage.getItem("tma_theme")||"");}catch(_e){}isTv=isTvHint();}if(theme==="light")ensure("tpThemeLightCss",l,"tpDeviceTvCss");if(theme==="cyberpunk")ensure("tpThemeCyberpunkCss",c,"tpDeviceTvCss");if(isTv)ensure("tpDeviceTvCss",t,null);}window.__TMA_THEME_LIGHT_CSS_URL__=l;window.__TMA_THEME_CYBERPUNK_CSS_URL__=c;window.__TMA_DEVICE_TV_CSS_URL__=t;window.__tpSyncModeStylesheets=sync;sync();function watch(){var b=document.body;if(!b)return;sync();if(typeof MutationObserver==="function"){new MutationObserver(sync).observe(b,{attributes:true,attributeFilter:["data-theme","data-device"]});}}if(document.body)watch();else document.addEventListener("DOMContentLoaded",watch,{once:true});})();`;
}

export function unescapeTemplateLiteralSlice(rawSlice, label) {
  // Security/integrity check: extracted static blocks must contain ZERO unescaped ${...} interpolations or raw backticks
  const unescapedInterpRe = /(?<!\\)(?:\\\\)*\$\{/g;
  const badMatch = unescapedInterpRe.exec(rawSlice);
  if (badMatch) {
    const lineNum = rawSlice.slice(0, badMatch.index).split(/\r?\n/).length;
    throw new Error(
      `[extractStaticTmaAssets] Unerwartete Template-Interpolation "\${...}" im ${label}-Block (Zeile ${lineNum}) gefunden.`
    );
  }
  const unescapedBacktickRe = /(?<!\\)(?:\\\\)*`/g;
  const badBacktick = unescapedBacktickRe.exec(rawSlice);
  if (badBacktick) {
    const lineNum = rawSlice.slice(0, badBacktick.index).split(/\r?\n/).length;
    throw new Error(
      `[extractStaticTmaAssets] Unerwarteter unescaped Backtick im ${label}-Block (Zeile ${lineNum}) gefunden.`
    );
  }
  // Declarative JS template-literal unescaping without new Function / eval
  let out = '';
  for (let i = 0; i < rawSlice.length; i++) {
    const ch = rawSlice[i];
    if (ch === '\r') {
      if (rawSlice[i + 1] === '\n') i++;
      out += '\n';
      continue;
    }
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    if (i + 1 >= rawSlice.length) {
      throw new Error(`[extractStaticTmaAssets] Unvollständige Escape-Sequenz am Ende des ${label}-Blocks.`);
    }
    const next = rawSlice[++i];
    if (next === '\r') {
      if (rawSlice[i + 1] === '\n') i++;
      continue; // line continuation
    }
    if (next === '\n' || next === '\u2028' || next === '\u2029') {
      continue; // line continuation
    }
    switch (next) {
      case '\\':
      case '`':
      case '$':
      case "'":
      case '"':
        out += next;
        break;
      case 'n':
        out += '\n';
        break;
      case 'r':
        out += '\r';
        break;
      case 't':
        out += '\t';
        break;
      case 'b':
        out += '\b';
        break;
      case 'f':
        out += '\f';
        break;
      case 'v':
        out += '\v';
        break;
      case '0':
        out += '\0';
        break;
      case 'x': {
        const hex = rawSlice.slice(i + 1, i + 3);
        if (!/^[0-9a-fA-F]{2}$/.test(hex)) {
          throw new Error(`[extractStaticTmaAssets] Ungültige \\x-Escape-Sequenz im ${label}-Block.`);
        }
        out += String.fromCharCode(parseInt(hex, 16));
        i += 2;
        break;
      }
      case 'u': {
        if (rawSlice[i + 1] === '{') {
          const closeIdx = rawSlice.indexOf('}', i + 2);
          const hex = closeIdx !== -1 ? rawSlice.slice(i + 2, closeIdx) : '';
          if (!/^[0-9a-fA-F]+$/.test(hex)) {
            throw new Error(`[extractStaticTmaAssets] Ungültige \\u{...}-Escape-Sequenz im ${label}-Block.`);
          }
          out += String.fromCodePoint(parseInt(hex, 16));
          i = closeIdx;
        } else {
          const hex = rawSlice.slice(i + 1, i + 5);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
            throw new Error(`[extractStaticTmaAssets] Ungültige \\u-Escape-Sequenz im ${label}-Block.`);
          }
          out += String.fromCharCode(parseInt(hex, 16));
          i += 4;
        }
        break;
      }
      default:
        out += next;
        break;
    }
  }
  return out;
}

export async function extractStaticTmaAssets(assembledCode, { minify = true, minifyWorker = minify } = {}) {
  if (typeof assembledCode !== 'string' || assembledCode.length < 1000) {
    throw new Error('[extractStaticTmaAssets] Ungültiger Worker-Quellcode übergeben.');
  }

  const cssStartIdx = assembledCode.indexOf(TMA_STATIC_MARKERS.cssStart);
  const cssEndIdx = assembledCode.indexOf(TMA_STATIC_MARKERS.cssEnd, cssStartIdx + 1);
  if (cssStartIdx === -1 || cssEndIdx === -1) {
    throw new Error(
      `[extractStaticTmaAssets] CSS-Marker fehlen (${TMA_STATIC_MARKERS.cssStart} / ${TMA_STATIC_MARKERS.cssEnd}).`
    );
  }

  const jsStartIdx = assembledCode.indexOf(TMA_STATIC_MARKERS.jsStart, cssEndIdx);
  const jsEndIdx = assembledCode.indexOf(TMA_STATIC_MARKERS.jsEnd, jsStartIdx + 1);
  if (jsStartIdx === -1 || jsEndIdx === -1) {
    throw new Error(
      `[extractStaticTmaAssets] JS-Marker fehlen (${TMA_STATIC_MARKERS.jsStart} / ${TMA_STATIC_MARKERS.jsEnd}).`
    );
  }

  const rawCssSlice = assembledCode.slice(
    cssStartIdx + TMA_STATIC_MARKERS.cssStart.length,
    cssEndIdx
  );
  const rawJsSlice = assembledCode.slice(
    jsStartIdx + TMA_STATIC_MARKERS.jsStart.length,
    jsEndIdx
  );

  const renderedCssBlock = unescapeTemplateLiteralSlice(rawCssSlice, 'CSS').trim();
  const renderedJsBlock = unescapeTemplateLiteralSlice(rawJsSlice, 'JS').trim();

  const cssMatch = renderedCssBlock.match(/^<style\b[^>]*>([\s\S]*?)<\/style>$/i);
  if (!cssMatch) {
    throw new Error(
      '[extractStaticTmaAssets] CSS-Marker umschließen keinen gültigen <style>...</style>-Block.'
    );
  }
  const jsMatch = renderedJsBlock.match(/^<script\b[^>]*>([\s\S]*?)<\/script>$/i);
  if (!jsMatch) {
    throw new Error(
      '[extractStaticTmaAssets] JS-Marker umschließen keinen gültigen <script>...</script>-Block.'
    );
  }

  const rawCss = cssMatch[1];
  const fullRawJs = jsMatch[1];

  const adminStartIdx = fullRawJs.indexOf(TMA_STATIC_MARKERS.adminJsStart);
  const adminEndIdx =
    adminStartIdx !== -1
      ? fullRawJs.indexOf(TMA_STATIC_MARKERS.adminJsEnd, adminStartIdx + TMA_STATIC_MARKERS.adminJsStart.length)
      : -1;
  if (adminStartIdx === -1 || adminEndIdx === -1) {
    throw new Error(
      `[extractStaticTmaAssets] Lazy-Admin-JS-Marker fehlen (${TMA_STATIC_MARKERS.adminJsStart} / ${TMA_STATIC_MARKERS.adminJsEnd}).`
    );
  }

  // CONTRACT §6.2 #3: Admin-Panel (tma-admin.* / tma-admin-v1.*) wird niemals im Worker-Bundle mitgebaut oder vom Worker-Origin ausgeliefert.

  if (!fs.existsSync(tmaVaultEntryPath)) {
    throw new Error(`[extractStaticTmaAssets] Lazy-MTProto-Vault-Entry fehlt: ${tmaVaultEntryPath}`);
  }
  const vaultRawSource = fs.readFileSync(tmaVaultEntryPath, 'utf8');
  const vaultBundleResult = await esbuildBuild({
    entryPoints: [tmaVaultEntryPath],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'TelePortVault',
    platform: 'browser',
    target: 'es2020',
    minify,
    legalComments: 'none',
    logLevel: 'silent',
    plugins: [
      {
        name: 'ignore-unused-node-builtins',
        setup(build) {
          build.onResolve({ filter: /^node:/ }, (args) => ({
            path: args.path,
            namespace: 'tp-empty-node-builtin',
          }));
          build.onLoad({ filter: /.*/, namespace: 'tp-empty-node-builtin' }, () => ({
            contents: 'export default {}; export class Socket {}',
            loader: 'js',
          }));
        },
      },
    ],
  });
  const vaultOutputFile = vaultBundleResult.outputFiles && vaultBundleResult.outputFiles[0];
  if (!vaultOutputFile) {
    throw new Error('[extractStaticTmaAssets] esbuild konnte tma-vault Bundle nicht erzeugen.');
  }
  const vaultOutput = vaultOutputFile.text;
  const vaultHash = crypto.createHash('sha256').update(vaultOutput).digest('hex').slice(0, 10);
  const vaultFileName = `tma-vault.${vaultHash}.js`;
  const vaultPublicPath = `/assets/${vaultFileName}`;

  let rawJs =
    fullRawJs.slice(0, adminStartIdx) +
    buildTmaVaultLazyShim(vaultPublicPath) +
    fullRawJs.slice(adminEndIdx + TMA_STATIC_MARKERS.adminJsEnd.length);

  // Lazy-Chunk 1: Corrections, Reports, Episode Stories, Wishlist & Settings (08g)
  const extraLazyAssets = [];
  let modalsFileName = '';
  let modalsRawBytes = 0;
  let modalsBytes = 0;
  const modalsStartIdx = rawJs.indexOf(TMA_STATIC_MARKERS.modalsJsStart);
  const modalsEndIdx =
    modalsStartIdx !== -1
      ? rawJs.indexOf(TMA_STATIC_MARKERS.modalsJsEnd, modalsStartIdx + TMA_STATIC_MARKERS.modalsJsStart.length)
      : -1;
  if (modalsStartIdx !== -1 && modalsEndIdx !== -1) {
    const rawModalsSlice =
      rawJs.slice(modalsStartIdx + TMA_STATIC_MARKERS.modalsJsStart.length, modalsEndIdx) +
      '\nwindow.__TMA_MODALS_LOADED__ = true;\n';
    const modalsTransformed = await esbuildTransform(rawModalsSlice, {
      loader: 'js',
      target: 'es2022',
      minify,
      sourcefile: 'tma-modals.js',
      logLevel: 'silent',
    });
    const modalsOutput = modalsTransformed.code;
    const modalsHash = crypto.createHash('sha256').update(modalsOutput).digest('hex').slice(0, 10);
    modalsFileName = `tma-modals.${modalsHash}.js`;
    const modalsPublicPath = `/assets/${modalsFileName}`;
    modalsRawBytes = Buffer.byteLength(rawModalsSlice, 'utf8');
    modalsBytes = Buffer.byteLength(modalsOutput, 'utf8');
    extraLazyAssets.push({
      fileName: modalsFileName,
      publicPath: modalsPublicPath,
      content: modalsOutput,
      rawBytes: modalsRawBytes,
      bytes: modalsBytes,
      type: 'js',
    });
    rawJs =
      rawJs.slice(0, modalsStartIdx) +
      buildTmaModalsLazyShim(modalsPublicPath) +
      rawJs.slice(modalsEndIdx + TMA_STATIC_MARKERS.modalsJsEnd.length);
  }

  // Lazy-Chunk 2: Spatial TV / Keyboard / Gamepad Navigation Engine (08k-1..4)
  let spatialFileName = '';
  let spatialRawBytes = 0;
  let spatialBytes = 0;
  const spatialStartIdx = rawJs.indexOf(TMA_STATIC_MARKERS.spatialJsStart);
  const spatialEndIdx =
    spatialStartIdx !== -1
      ? rawJs.indexOf(TMA_STATIC_MARKERS.spatialJsEnd, spatialStartIdx + TMA_STATIC_MARKERS.spatialJsStart.length)
      : -1;
  if (spatialStartIdx !== -1 && spatialEndIdx !== -1) {
    const rawSpatialSlice =
      rawJs.slice(spatialStartIdx + TMA_STATIC_MARKERS.spatialJsStart.length, spatialEndIdx) +
      '\nwindow.__TMA_SPATIAL_LOADED__ = true;\n';
    const spatialTransformed = await esbuildTransform(rawSpatialSlice, {
      loader: 'js',
      target: 'es2022',
      minify,
      sourcefile: 'tma-spatial.js',
      logLevel: 'silent',
    });
    const spatialOutput = spatialTransformed.code;
    const spatialHash = crypto.createHash('sha256').update(spatialOutput).digest('hex').slice(0, 10);
    spatialFileName = `tma-spatial.${spatialHash}.js`;
    const spatialPublicPath = `/assets/${spatialFileName}`;
    spatialRawBytes = Buffer.byteLength(rawSpatialSlice, 'utf8');
    spatialBytes = Buffer.byteLength(spatialOutput, 'utf8');
    extraLazyAssets.push({
      fileName: spatialFileName,
      publicPath: spatialPublicPath,
      content: spatialOutput,
      rawBytes: spatialRawBytes,
      bytes: spatialBytes,
      type: 'js',
    });
    rawJs =
      rawJs.slice(0, spatialStartIdx) +
      buildTmaSpatialLazyShim(spatialPublicPath) +
      rawJs.slice(spatialEndIdx + TMA_STATIC_MARKERS.spatialJsEnd.length);
  }

  const { baseCss, lightCss, cyberpunkCss, tvCss } = splitTmaCssByMode(rawCss);

  const cssTransformed = await esbuildTransform(baseCss, {
    loader: 'css',
    minify,
    sourcefile: 'tma-style.css',
    logLevel: 'warning',
  });
  let lightCssFileName = '';
  let lightCssPublicPath = '';
  let lightCssRawBytes = 0;
  let lightCssBytes = 0;
  if (lightCss.trim()) {
    const lightTransformed = await esbuildTransform(lightCss, {
      loader: 'css',
      minify,
      sourcefile: 'tma-theme-light.css',
      logLevel: 'warning',
    });
    const lightOutput = lightTransformed.code;
    const lightHash = crypto.createHash('sha256').update(lightOutput).digest('hex').slice(0, 10);
    lightCssFileName = `tma-theme-light.${lightHash}.css`;
    lightCssPublicPath = `/assets/${lightCssFileName}`;
    lightCssRawBytes = Buffer.byteLength(lightCss, 'utf8');
    lightCssBytes = Buffer.byteLength(lightOutput, 'utf8');
    extraLazyAssets.push({
      fileName: lightCssFileName,
      publicPath: lightCssPublicPath,
      content: lightOutput,
      rawBytes: lightCssRawBytes,
      bytes: lightCssBytes,
      type: 'css',
    });
  }
  let cyberpunkCssFileName = '';
  let cyberpunkCssPublicPath = '';
  let cyberpunkCssRawBytes = 0;
  let cyberpunkCssBytes = 0;
  if (cyberpunkCss.trim()) {
    const cyberTransformed = await esbuildTransform(cyberpunkCss, {
      loader: 'css',
      minify,
      sourcefile: 'tma-theme-cyberpunk.css',
      logLevel: 'warning',
    });
    const cyberOutput = cyberTransformed.code;
    const cyberHash = crypto.createHash('sha256').update(cyberOutput).digest('hex').slice(0, 10);
    cyberpunkCssFileName = `tma-theme-cyberpunk.${cyberHash}.css`;
    cyberpunkCssPublicPath = `/assets/${cyberpunkCssFileName}`;
    cyberpunkCssRawBytes = Buffer.byteLength(cyberpunkCss, 'utf8');
    cyberpunkCssBytes = Buffer.byteLength(cyberOutput, 'utf8');
    extraLazyAssets.push({
      fileName: cyberpunkCssFileName,
      publicPath: cyberpunkCssPublicPath,
      content: cyberOutput,
      rawBytes: cyberpunkCssRawBytes,
      bytes: cyberpunkCssBytes,
      type: 'css',
    });
  }
  let tvCssFileName = '';
  let tvCssPublicPath = '';
  let tvCssRawBytes = 0;
  let tvCssBytes = 0;
  if (tvCss.trim()) {
    const tvTransformed = await esbuildTransform(tvCss, {
      loader: 'css',
      minify,
      sourcefile: 'tma-device-tv.css',
      logLevel: 'warning',
    });
    const tvOutput = tvTransformed.code;
    const tvHash = crypto.createHash('sha256').update(tvOutput).digest('hex').slice(0, 10);
    tvCssFileName = `tma-device-tv.${tvHash}.css`;
    tvCssPublicPath = `/assets/${tvCssFileName}`;
    tvCssRawBytes = Buffer.byteLength(tvCss, 'utf8');
    tvCssBytes = Buffer.byteLength(tvOutput, 'utf8');
    extraLazyAssets.push({
      fileName: tvCssFileName,
      publicPath: tvCssPublicPath,
      content: tvOutput,
      rawBytes: tvCssRawBytes,
      bytes: tvCssBytes,
      type: 'css',
    });
  }

  const jsTransformed = await esbuildTransform(rawJs, {
    loader: 'js',
    target: 'es2022',
    minify,
    sourcefile: 'tma-app.js',
    logLevel: 'silent',
  });

  const cssOutput = cssTransformed.code;
  const jsOutput = jsTransformed.code;

  if (!fs.existsSync(tmaV1EntryPath)) {
    throw new Error(`[extractStaticTmaAssets] Client-Krypto-Entry fehlt: ${tmaV1EntryPath}`);
  }
  const cryptoRawSource = fs.readFileSync(tmaV1EntryPath, 'utf8');
  const cryptoBundleResult = await esbuildBuild({
    entryPoints: [tmaV1EntryPath],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    minify,
    legalComments: 'none',
    logLevel: 'silent',
  });
  const cryptoOutputFile = cryptoBundleResult.outputFiles && cryptoBundleResult.outputFiles[0];
  if (!cryptoOutputFile) {
    throw new Error('[extractStaticTmaAssets] esbuild konnte tma-crypto Bundle nicht erzeugen.');
  }
  const cryptoOutput = cryptoOutputFile.text;

  const cssHash = crypto.createHash('sha256').update(cssOutput).digest('hex').slice(0, 10);
  const cryptoHash = crypto.createHash('sha256').update(cryptoOutput).digest('hex').slice(0, 10);
  const jsHash = crypto.createHash('sha256').update(jsOutput).digest('hex').slice(0, 10);

  const cssFileName = `tma-style.${cssHash}.css`;
  const cryptoFileName = `tma-crypto.${cryptoHash}.js`;
  const jsFileName = `tma-app.${jsHash}.js`;

  const modeCssLoaderTag =
    lightCssPublicPath || cyberpunkCssPublicPath || tvCssPublicPath
      ? `<script>${escapeForJsTemplateLiteral(buildModeCssLoaderScript(lightCssPublicPath, cyberpunkCssPublicPath, tvCssPublicPath))}</script>`
      : '';
  const cssReplacement = `<link rel="stylesheet" href="/assets/${cssFileName}" />${modeCssLoaderTag}<link rel="preload" as="script" href="/assets/${cryptoFileName}" /><link rel="preload" as="script" href="/assets/${jsFileName}" />`;
  const jsReplacement = `<script defer src="/assets/${cryptoFileName}"></script><script defer src="/assets/${jsFileName}"></script>`;

  // Splice from end to start so indices remain exact
  let unminifiedSlimWorkerCode =
    assembledCode.slice(0, cssStartIdx) +
    cssReplacement +
    assembledCode.slice(cssEndIdx + TMA_STATIC_MARKERS.cssEnd.length, jsStartIdx) +
    jsReplacement +
    assembledCode.slice(jsEndIdx + TMA_STATIC_MARKERS.jsEnd.length);

  const appShellBuildSig = crypto
    .createHash('sha256')
    .update(unminifiedSlimWorkerCode)
    .digest('hex')
    .slice(0, 12);
  if (unminifiedSlimWorkerCode.includes('__TMA_APP_SHELL_SIG__')) {
    unminifiedSlimWorkerCode = unminifiedSlimWorkerCode.replaceAll('__TMA_APP_SHELL_SIG__', appShellBuildSig);
  }
  const earlyHintsLinkHeader = `</assets/${cssFileName}>; rel=preload; as=style, </assets/${cryptoFileName}>; rel=preload; as=script, </assets/${jsFileName}>; rel=preload; as=script`;
  if (unminifiedSlimWorkerCode.includes('__TMA_EARLY_HINTS_LINK__')) {
    unminifiedSlimWorkerCode = unminifiedSlimWorkerCode.replaceAll('__TMA_EARLY_HINTS_LINK__', earlyHintsLinkHeader);
  }

  let slimWorkerCode = unminifiedSlimWorkerCode;
  if (minifyWorker) {
    const workerTransformed = await esbuildTransform(unminifiedSlimWorkerCode, {
      loader: 'js',
      target: 'es2022',
      format: 'esm',
      minify: true,
      legalComments: 'none',
      sourcefile: 'worker.js',
      logLevel: 'silent',
    });
    slimWorkerCode = workerTransformed.code;
  }

  const originalWorkerBytes = Buffer.byteLength(assembledCode, 'utf8');
  const unminifiedSlimWorkerBytes = Buffer.byteLength(unminifiedSlimWorkerCode, 'utf8');
  const slimWorkerBytes = Buffer.byteLength(slimWorkerCode, 'utf8');
  const savedBytes = Math.max(0, originalWorkerBytes - slimWorkerBytes);
  const savedPercent = originalWorkerBytes > 0 ? Number(((savedBytes / originalWorkerBytes) * 100).toFixed(1)) : 0;

  const cssRawBytes = Buffer.byteLength(baseCss, 'utf8');
  const cssBytes = Buffer.byteLength(cssOutput, 'utf8');
  const cryptoRawBytes = Buffer.byteLength(cryptoRawSource, 'utf8');
  const cryptoBytes = Buffer.byteLength(cryptoOutput, 'utf8');
  const jsRawBytes = Buffer.byteLength(rawJs, 'utf8');
  const jsBytes = Buffer.byteLength(jsOutput, 'utf8');
  const vaultRawBytes = Buffer.byteLength(vaultRawSource, 'utf8');
  const vaultBytes = Buffer.byteLength(vaultOutput, 'utf8');

  return {
    slimWorkerCode,
    assets: [
      {
        fileName: cssFileName,
        publicPath: `/assets/${cssFileName}`,
        content: cssOutput,
        rawBytes: cssRawBytes,
        bytes: cssBytes,
        type: 'css',
      },
      {
        fileName: cryptoFileName,
        publicPath: `/assets/${cryptoFileName}`,
        content: cryptoOutput,
        rawBytes: cryptoRawBytes,
        bytes: cryptoBytes,
        type: 'js',
      },
      {
        fileName: jsFileName,
        publicPath: `/assets/${jsFileName}`,
        content: jsOutput,
        rawBytes: jsRawBytes,
        bytes: jsBytes,
        type: 'js',
      },
      {
        fileName: vaultFileName,
        publicPath: vaultPublicPath,
        content: vaultOutput,
        rawBytes: vaultRawBytes,
        bytes: vaultBytes,
        type: 'js',
      },
      ...extraLazyAssets,
    ],
    stats: {
      originalWorkerBytes,
      unminifiedSlimWorkerBytes,
      slimWorkerBytes,
      savedBytes,
      savedPercent,
      workerMinified: Boolean(minifyWorker),
      cssFileName,
      lightCssFileName,
      cyberpunkCssFileName,
      tvCssFileName,
      cryptoFileName,
      jsFileName,
      vaultFileName,
      modalsFileName,
      spatialFileName,
      cssRawBytes,
      cssBytes,
      lightCssRawBytes,
      lightCssBytes,
      cyberpunkCssRawBytes,
      cyberpunkCssBytes,
      tvCssRawBytes,
      tvCssBytes,
      cryptoRawBytes,
      cryptoBytes,
      jsRawBytes,
      jsBytes,
      vaultRawBytes,
      vaultBytes,
      modalsRawBytes,
      modalsBytes,
      spatialRawBytes,
      spatialBytes,
    },
  };
}

export const WORKER_DEPARTMENTS = [
  {
    id: '01-config-catalog',
    title: '1. Konfiguration, Filmreihen & Genres',
    shortTitle: '01 · Config & Genres',
    anchorStart: null,
    anchorEnd: '// @ANCHOR: PARSER_SWITCH',
  },
  {
    id: '02-parser-ingester',
    title: '2. Erkennungs-Weiche, Regex-Parser & JSON-Ingester',
    shortTitle: '02 · Parser & Ingester',
    anchorStart: '// @ANCHOR: PARSER_SWITCH',
    anchorEnd: '// @ANCHOR: ANTI_SPAM_ENGINE',
  },
  {
    id: '03-telegram-kv-engine',
    title: '3. Telegram Bot API, Anti-Spam & KV-Merkliste',
    shortTitle: '03 · Telegram & KV',
    anchorStart: '// @ANCHOR: ANTI_SPAM_ENGINE',
    anchorEnd: '// @ANCHOR: D1_MOVIES',
  },
  {
    id: '04-d1-database',
    title: '4. Cloudflare D1 Datenbank (Filme, Serien & Logs)',
    shortTitle: '04 · D1 Datenbank',
    anchorStart: '// @ANCHOR: D1_MOVIES',
    anchorEnd: '// @ANCHOR: TELEGRAPH_ENGINE',
  },
  {
    id: '05-tmdb-telegraph',
    title: '5. TMDb-API, Confidence-Scoring & Multi-API Fallback',
    shortTitle: '05 · TMDb & Fallbacks',
    anchorStart: '// @ANCHOR: TELEGRAPH_ENGINE',
    anchorEnd: '// @ANCHOR: ADMIN_PANEL',
  },
  {
    id: '06-bot-ui-menus',
    title: '6. Bot-Menüs, Filter-Cockpit, Detailkarten & Suche',
    shortTitle: '06 · Bot UI & Menüs',
    anchorStart: '// @ANCHOR: ADMIN_PANEL',
    anchorEnd: '// @ANCHOR: WEBHOOK_ROUTER',
  },
  {
    id: '07-webhook-callbacks',
    title: '7. Telegram Webhook-Router & Callback-Handler',
    shortTitle: '07 · Webhook & Callbacks',
    anchorStart: '// @ANCHOR: WEBHOOK_ROUTER',
    anchorEnd: '// @ANCHOR: TMA_ROUTES',
  },
  {
    id: '08-tma-netflix-frontend',
    title: '8. TelePort Mini-App (TMA) Frontend & Auth-Crypto',
    shortTitle: '08 · TelePort UI & Auth',
    anchorStart: '// @ANCHOR: TMA_ROUTES',
    anchorEnd: '// @ANCHOR: TMA_BACKEND_API',
  },
  {
    id: '09-tma-api-worker-export',
    title: '9. TMA Backend-API Router, Series-Health & Worker-Export',
    shortTitle: '09 · TMA API & Export',
    anchorStart: '// @ANCHOR: TMA_BACKEND_API',
    anchorEnd: null,
  },
];

export function assembleWorkerFromModules(customModulesDir = modulesDir) {
  if (!fs.existsSync(customModulesDir)) return null;
  const files = fs
    .readdirSync(customModulesDir)
    .filter((f) => f.endsWith('.js'))
    .sort();
  if (files.length === 0) return null;
  return (
    files
      .map((f) => fs.readFileSync(path.join(customModulesDir, f), 'utf8').trimEnd())
      .join('\n\n') + '\n'
  );
}

export const WORKER_REPO_STUB = `// [CLOUDFLARE WORKER REPO STUB]
// Full worker source is modularized into ./worker-modules/*.js (< 300 KB per file)
// and automatically assembled into ./worker.js during \`bun run build\` / \`vite build\`.
export default {
  async fetch() {
    return new Response("Worker stub: Run \`bun run build\` before deploying.", { status: 500 });
  }
};
`;

export function splitWorkerIntoModules(sourceCode) {
  let raw = sourceCode ?? (fs.existsSync(workerPath) ? fs.readFileSync(workerPath, 'utf8') : '');
  if (Buffer.byteLength(raw) < 50000 && fs.existsSync(modulesDir)) {
    raw = assembleWorkerFromModules() || raw;
  }

  if (!raw.includes('// @ANCHOR: TMA_BACKEND_API')) {
    raw = raw.replace(
      /(\n\s*async function handleTmaRequest\(request,\s*env,\s*ctx\s*=\s*null\)\s*\{)/,
      '\n  // @ANCHOR: TMA_BACKEND_API$1'
    );
  }

  const rawLines = raw.split(/\r?\n/).filter((l) => !l.trim().startsWith('// @DEPARTMENT:'));

  function findAnchorIndex(anchorComment) {
    if (!anchorComment) return -1;
    return rawLines.findIndex((l) => l.trim() === anchorComment.trim());
  }

  // Validate ALL department anchors BEFORE deleting anything in worker-modules/
  const plannedSlices = [];
  for (const dept of WORKER_DEPARTMENTS) {
    const startIdx = dept.anchorStart ? findAnchorIndex(dept.anchorStart) : 0;
    const endIdx = dept.anchorEnd ? findAnchorIndex(dept.anchorEnd) : rawLines.length;
    if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
      throw new Error(`Missing or invalid anchor for ${dept.id}: start=${startIdx}, end=${endIdx}`);
    }
    plannedSlices.push({ dept, startIdx, endIdx });
  }

  fs.mkdirSync(modulesDir, { recursive: true });
  for (const oldFile of fs.readdirSync(modulesDir)) {
    fs.rmSync(path.join(modulesDir, oldFile), { force: true });
  }

  for (const { dept, startIdx, endIdx } of plannedSlices) {
    const slice = rawLines.slice(startIdx, endIdx);
    const cleaned = [];
    let blankRun = 0;
    for (const line of slice) {
      const r = line.replace(/[ \t]+$/, '');
      if (r === '') {
        blankRun++;
        if (blankRun <= 1) cleaned.push('');
      } else {
        blankRun = 0;
        cleaned.push(r);
      }
    }
    const header = `  // @DEPARTMENT: ${dept.id} | ${dept.title}`;
    const deptLines = [header, ...cleaned];

    // Split 08-tma-netflix-frontend into 11 semantic domain modules (08a..08k, all < 250 KB)
    if (dept.id === '08-tma-netflix-frontend' && deptLines.length > 3000) {
      const semanticSplits = [
        { file: '08a-tma-auth-shell.js', idx: 0 },
        { file: '08b-tma-css-hero-player.js', find: '/* 100% Vollbild TelePort Kino-Spotlight:' },
        { file: '08c-tma-js-core-catalog.js', find: 'window.__TMA_BOOTSTRAP__ = {', offset: -1 },
        { file: '08d-tma-js-hero-cinema-player.js', find: '// HAUPTSLIDER INLINE-KINO-TRAILER ENGINE', offset: -1 },
        { file: '08e-tma-js-detail-trailer.js', find: 'async function openStudioView(companyId, companyName, presetStudioId = "") {' },
        { file: '08f-tma-js-detail-modal-streams.js', find: 'function renderOrPatchDetailStageClient(type, id, d, forceSeasonNum = null' },
        { file: '08g-tma-js-corrections-wishlist.js', find: '// GRANULARER "FOLGEN KORRIGIEREN"-DIALOG & "FEHLER MELDEN"-MODAL (CLIENT)', offset: -1 },
        { file: '08h-tma-js-backup-parser.js', find: '// ADMIN-PANEL: USER-LISTE, VIP-STATUS TOGGLE, SMART PLAYLIST MANAGER, FILM-CRUD & 100K+ BACKUP-IMPORTER', offset: -1 },
        { file: '08i-tma-js-backup-review.js', find: 'async function handleBackupFileInput(ev) {' },
        { file: '08j-tma-js-admin-diagnostics.js', find: '// PERSISTENTES DIAGNOSE-LOG (D1 + Browser localStorage + KI-Analyse-Export)', offset: -1 },
        { file: '08k-tma-js-spatial-navigation.js', find: '// SPATIAL NAVIGATION: PFEILTASTEN, ANDROID-TV REMOTE, GAMEPAD, MAUS-HOVER & TYPE-TO-SEARCH', offset: -1 },
      ];

      const resolved = [];
      let allFound = true;
      for (const spec of semanticSplits) {
        if (typeof spec.idx === 'number') {
          resolved.push({ file: spec.file, idx: spec.idx });
          continue;
        }
        const hit = deptLines.findIndex((l) => l.includes(spec.find));
        if (hit === -1) {
          allFound = false;
          break;
        }
        resolved.push({ file: spec.file, idx: Math.max(0, hit + (spec.offset || 0)) });
      }

      if (allFound && resolved.every((r, i) => i === 0 || r.idx > resolved[i - 1].idx)) {
        for (let i = 0; i < resolved.length; i++) {
          const start = resolved[i].idx;
          const end = i + 1 < resolved.length ? resolved[i + 1].idx : deptLines.length;
          const chunk = deptLines.slice(start, end).join('\n').trimEnd() + '\n';
          fs.writeFileSync(path.join(modulesDir, resolved[i].file), chunk, 'utf8');
        }
      } else {
        const chunkCount = Math.max(4, Math.ceil(Buffer.byteLength(deptLines.join('\n')) / (230 * 1024)));
        const linesPerChunk = Math.ceil(deptLines.length / chunkCount);
        for (let i = 0; i < chunkCount; i++) {
          const letter = String.fromCharCode(97 + i);
          const chunk = deptLines.slice(i * linesPerChunk, (i + 1) * linesPerChunk).join('\n').trimEnd() + '\n';
          if (chunk.trim()) {
            fs.writeFileSync(path.join(modulesDir, `08${letter}-tma-frontend-part.js`), chunk, 'utf8');
          }
        }
      }
    } else if (dept.id === '09-tma-api-worker-export') {
      const splitIdx = deptLines.findIndex((l) => l.startsWith('const{_wexp,computeLightweightEtag,'));
      if (splitIdx > 1) {
        const coreHeader = '  // @DEPARTMENT: 09-0-teleport-v1-core | 9.0 TelePort V1 Core Engine (Zero-Knowledge Auth, Ed25519 Admin Gate, Delta-Sync & Bot-Fallback)';
        const guardsIdx = deptLines.findIndex((l, idx) => idx > 0 && idx < splitIdx && l.trim() === '// @ANCHOR: TP_V14_GUARDS');
        if (guardsIdx > 1) {
          const coreContent = [coreHeader, ...deptLines.slice(1, guardsIdx)].join('\n').trimEnd() + '\n';
          const guardsHeader = '  // @DEPARTMENT: 09-1-teleport-v14-guards | 9.1 TelePort V1.4-Final Guards (Catalog-CAS, Composite Keyset, Delivery-Guard & 0x02-Pairing)';
          const guardsContent = [guardsHeader, ...deptLines.slice(guardsIdx, splitIdx)].join('\n').trimEnd() + '\n';
          fs.writeFileSync(path.join(modulesDir, '09-0-teleport-v1-core.js'), coreContent, 'utf8');
          fs.writeFileSync(path.join(modulesDir, '09-1-teleport-v14-guards.js'), guardsContent, 'utf8');
        } else {
          const coreContent = [coreHeader, ...deptLines.slice(1, splitIdx)].join('\n').trimEnd() + '\n';
          fs.writeFileSync(path.join(modulesDir, '09-0-teleport-v1-core.js'), coreContent, 'utf8');
        }
        const exportContent = [header, ...deptLines.slice(splitIdx)].join('\n').trimEnd() + '\n';
        fs.writeFileSync(path.join(modulesDir, '09-tma-api-worker-export.js'), exportContent, 'utf8');
      } else {
        const content = deptLines.join('\n').trimEnd() + '\n';
        fs.writeFileSync(path.join(modulesDir, `${dept.id}.js`), content, 'utf8');
      }
    } else {
      const content = deptLines.join('\n').trimEnd() + '\n';
      fs.writeFileSync(path.join(modulesDir, `${dept.id}.js`), content, 'utf8');
    }
  }

  console.log(`[build-worker] Split worker into ${fs.readdirSync(modulesDir).length} module files in worker-modules/`);
}

if (process.argv[1] && process.argv[1].endsWith('build-worker.mjs')) {
  const mode = process.argv[2] || '--split';
  if (mode === '--bundle') {
    const combined = assembleWorkerFromModules();
    if (combined) {
      fs.mkdirSync(path.dirname(workerPath), { recursive: true });
      fs.writeFileSync(workerPath, combined, 'utf8');
      console.log(`[build-worker] Bundled modules -> build/worker.js (${(Buffer.byteLength(combined) / 1024).toFixed(1)} KB)`);
    }
  } else if (mode === '--bundle-slim') {
    const combined = assembleWorkerFromModules();
    if (combined) {
      extractStaticTmaAssets(combined, { minify: true }).then(({ slimWorkerCode, assets, stats }) => {
        const distAssetsDir = path.join(rootDir, 'dist', 'assets');
        fs.mkdirSync(distAssetsDir, { recursive: true });
        fs.mkdirSync(path.dirname(workerPath), { recursive: true });
        const nextAssetNames = new Set(assets.map((a) => a.fileName));
        for (const existing of fs.readdirSync(distAssetsDir)) {
          if (/^tma-[a-z0-9-]+\.[a-f0-9]{8,16}\.(css|js)$/i.test(existing) && !nextAssetNames.has(existing)) {
            fs.rmSync(path.join(distAssetsDir, existing), { force: true });
          }
        }
        for (const asset of assets) {
          fs.writeFileSync(path.join(distAssetsDir, asset.fileName), asset.content, 'utf8');
        }
        fs.writeFileSync(workerPath, slimWorkerCode, 'utf8');
        console.log(
          `[build-worker] Bundled SLIM worker -> build/worker.js (${(stats.slimWorkerBytes / 1024).toFixed(1)} KB, -${stats.savedPercent}% vs ${(stats.originalWorkerBytes / 1024).toFixed(1)} KB) + ${assets.map((a) => a.fileName).join(', ')}`
        );
      });
    }
  } else if (mode === '--stub') {
    const legacyRoot = path.join(rootDir, 'worker.js');
    if (fs.existsSync(legacyRoot)) fs.rmSync(legacyRoot, { force: true });
    if (fs.existsSync(workerPath)) fs.rmSync(workerPath, { force: true });
    console.log('[build-worker] Cleaned generated worker.js artifacts (source of truth: worker-modules/*.js)');
  } else {
    splitWorkerIntoModules();
  }
}
