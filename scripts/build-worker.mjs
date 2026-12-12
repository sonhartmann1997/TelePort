import crypto from 'node:crypto';
import fs from 'fs';
import path from 'path';
import { build as esbuildBuild, transform as esbuildTransform } from 'esbuild';

const rootDir = import.meta.dirname ? path.resolve(import.meta.dirname, '..') : process.cwd();
const workerPath = path.join(rootDir, 'worker.js');
const modulesDir = path.join(rootDir, 'worker-modules');
const tmaV1EntryPath = path.join(rootDir, 'src', 'tma-v1-entry.ts');
const tmaAdminV1EntryPath = path.join(rootDir, 'src', 'crypto', 'teleport-admin-client.ts');
const tmaVaultEntryPath = path.join(rootDir, 'src', 'mtproto', 'tma-vault.ts');

export const TMA_STATIC_MARKERS = {
  cssStart: '<!-- @TMA_STATIC_CSS_START -->',
  cssEnd: '<!-- @TMA_STATIC_CSS_END -->',
  jsStart: '<!-- @TMA_STATIC_JS_START -->',
  jsEnd: '<!-- @TMA_STATIC_JS_END -->',
  adminJsStart: '/* @TMA_LAZY_ADMIN_JS_START */',
  adminJsEnd: '/* @TMA_LAZY_ADMIN_JS_END */',
};

function buildTmaAdminLazyShim(adminPublicPath, adminV1PublicPath, vaultPublicPath) {
  const safePathJson = JSON.stringify(adminPublicPath);
  const safeAdminV1PathJson = JSON.stringify(adminV1PublicPath);
  const safeVaultPathJson = JSON.stringify(vaultPublicPath);
  return `
window.__TMA_ADMIN_ASSET_URL__ = ${safePathJson};
window.__TMA_ADMIN_V1_ASSET_URL__ = ${safeAdminV1PathJson};
window.__TMA_VAULT_ASSET_URL__ = ${safeVaultPathJson};
window.__TMA_ADMIN_LOADED__ = false;
window.__TMA_ADMIN_V1_LOADED__ = false;
window.__TMA_VAULT_LOADED__ = false;
window.__tmaAdminBundlePromise = null;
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
window.ensureTelePortVaultLoaded = function ensureTelePortVaultLoaded() {
  if (Boolean(window.TelePortNative)) return Promise.resolve(false);
  if (window.__TMA_VAULT_LOADED__ && window.TelePortVault) return Promise.resolve(true);
  if (window.__tmaVaultBundlePromise) return window.__tmaVaultBundlePromise;
  window.__tmaVaultBundlePromise = new Promise((res, rej) => {
    if (Boolean(window.TelePortNative)) { res(false); return; }
    if (window.__TMA_VAULT_LOADED__ && window.TelePortVault) { res(true); return; }
    const s = document.createElement("script");
    s.src = window.__TMA_VAULT_ASSET_URL__;
    s.async = true;
    s.onload = () => {
      if (window.TelePortVault) {
        window.__TMA_VAULT_LOADED__ = true;
        __tpClearLazyHashSkewFlag();
        res(true);
      } else {
        window.__tmaVaultBundlePromise = null;
        rej(new Error("MTProto-Vault-Bundle geladen, aber window.TelePortVault nicht initialisiert."));
      }
    };
    s.onerror = () => {
      window.__tmaVaultBundlePromise = null;
      rej(__tpHandleLazyScriptHashSkew(window.__TMA_VAULT_ASSET_URL__, "MTProto-Vault"));
    };
    document.head.appendChild(s);
  });
  return window.__tmaVaultBundlePromise;
};
window.ensureTmaAdminBundleLoaded = function ensureTmaAdminBundleLoaded() {
  if (window.__TMA_ADMIN_LOADED__ && window.__TMA_ADMIN_V1_LOADED__) return Promise.resolve(true);
  if (window.__tmaAdminBundlePromise) return window.__tmaAdminBundlePromise;
  const loadScript = (url, flagName) => new Promise((res, rej) => {
    if (window[flagName]) { res(true); return; }
    const s = document.createElement("script");
    s.src = url;
    s.async = true;
    s.onload = () => { window[flagName] = true; __tpClearLazyHashSkewFlag(); res(true); };
    s.onerror = () => rej(__tpHandleLazyScriptHashSkew(url, "Admin-Modul"));
    document.head.appendChild(s);
  });
  window.__tmaAdminBundlePromise = Promise.all([
    loadScript(window.__TMA_ADMIN_V1_ASSET_URL__, "__TMA_ADMIN_V1_LOADED__"),
    loadScript(window.__TMA_ADMIN_ASSET_URL__, "__TMA_ADMIN_LOADED__")
  ]).then(() => true).catch((err) => {
    window.__tmaAdminBundlePromise = null;
    throw err;
  });
  return window.__tmaAdminBundlePromise;
};
window.loadAdminPanelView = async function loadAdminPanelViewLazy(...args) {
  try {
    if (typeof setBusyState === "function") setBusyState(true, "👑 Lade Admin-Dashboard...");
    await window.ensureTmaAdminBundleLoaded();
    if (typeof window.__tmaRealLoadAdminPanelView === "function") {
      return await window.__tmaRealLoadAdminPanelView(...args);
    }
  } catch (err) {
    if (typeof showHudToast === "function") showHudToast("⚠️ " + (err && err.message ? err.message : "Admin-Modul Fehler"));
  } finally {
    if (typeof setBusyState === "function") setBusyState(false);
  }
};
window.restoreBackupImportSessionAfterReload = async function restoreBackupImportSessionLazy(...args) {
  try {
    await window.ensureTmaAdminBundleLoaded();
    if (typeof window.__tmaRealRestoreBackupImportSession === "function") {
      return await window.__tmaRealRestoreBackupImportSession(...args);
    }
  } catch (_err) {}
};
`;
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

  const rawAdminJs = fullRawJs.slice(
    adminStartIdx + TMA_STATIC_MARKERS.adminJsStart.length,
    adminEndIdx
  );

  const adminJsTransformed = await esbuildTransform(rawAdminJs, {
    loader: 'js',
    target: 'es2022',
    minify,
    sourcefile: 'tma-admin.js',
    logLevel: 'silent',
  });
  const adminJsOutput = adminJsTransformed.code;
  const adminJsHash = crypto.createHash('sha256').update(adminJsOutput).digest('hex').slice(0, 10);
  const adminJsFileName = `tma-admin.${adminJsHash}.js`;
  const adminJsPublicPath = `/assets/${adminJsFileName}`;

  if (!fs.existsSync(tmaAdminV1EntryPath)) {
    throw new Error(`[extractStaticTmaAssets] Lazy-Admin-V1-Entry fehlt: ${tmaAdminV1EntryPath}`);
  }
  const adminV1RawSource = fs.readFileSync(tmaAdminV1EntryPath, 'utf8');
  const adminV1BundleResult = await esbuildBuild({
    entryPoints: [tmaAdminV1EntryPath],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    minify,
    legalComments: 'none',
    logLevel: 'silent',
  });
  const adminV1OutputFile = adminV1BundleResult.outputFiles && adminV1BundleResult.outputFiles[0];
  if (!adminV1OutputFile) {
    throw new Error('[extractStaticTmaAssets] esbuild konnte tma-admin-v1 Bundle nicht erzeugen.');
  }
  const adminV1Output = adminV1OutputFile.text;
  const adminV1Hash = crypto.createHash('sha256').update(adminV1Output).digest('hex').slice(0, 10);
  const adminV1FileName = `tma-admin-v1.${adminV1Hash}.js`;
  const adminV1PublicPath = `/assets/${adminV1FileName}`;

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

  const rawJs =
    fullRawJs.slice(0, adminStartIdx) +
    buildTmaAdminLazyShim(adminJsPublicPath, adminV1PublicPath, vaultPublicPath) +
    fullRawJs.slice(adminEndIdx + TMA_STATIC_MARKERS.adminJsEnd.length);

  const cssTransformed = await esbuildTransform(rawCss, {
    loader: 'css',
    minify,
    sourcefile: 'tma-style.css',
    logLevel: 'silent',
  });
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

  const cssReplacement = `<link rel="stylesheet" href="/assets/${cssFileName}" /><link rel="preload" as="script" href="/assets/${cryptoFileName}" /><link rel="preload" as="script" href="/assets/${jsFileName}" />`;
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

  const cssRawBytes = Buffer.byteLength(rawCss, 'utf8');
  const cssBytes = Buffer.byteLength(cssOutput, 'utf8');
  const cryptoRawBytes = Buffer.byteLength(cryptoRawSource, 'utf8');
  const cryptoBytes = Buffer.byteLength(cryptoOutput, 'utf8');
  const jsRawBytes = Buffer.byteLength(rawJs, 'utf8');
  const jsBytes = Buffer.byteLength(jsOutput, 'utf8');
  const adminJsRawBytes = Buffer.byteLength(rawAdminJs, 'utf8');
  const adminJsBytes = Buffer.byteLength(adminJsOutput, 'utf8');
  const adminV1RawBytes = Buffer.byteLength(adminV1RawSource, 'utf8');
  const adminV1Bytes = Buffer.byteLength(adminV1Output, 'utf8');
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
        fileName: adminJsFileName,
        publicPath: adminJsPublicPath,
        content: adminJsOutput,
        rawBytes: adminJsRawBytes,
        bytes: adminJsBytes,
        type: 'js',
      },
      {
        fileName: adminV1FileName,
        publicPath: adminV1PublicPath,
        content: adminV1Output,
        rawBytes: adminV1RawBytes,
        bytes: adminV1Bytes,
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
    ],
    stats: {
      originalWorkerBytes,
      unminifiedSlimWorkerBytes,
      slimWorkerBytes,
      savedBytes,
      savedPercent,
      workerMinified: Boolean(minifyWorker),
      cssFileName,
      cryptoFileName,
      jsFileName,
      adminJsFileName,
      vaultFileName,
      cssRawBytes,
      cssBytes,
      cryptoRawBytes,
      cryptoBytes,
      jsRawBytes,
      jsBytes,
      adminJsRawBytes,
      adminJsBytes,
      vaultRawBytes,
      vaultBytes,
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

  fs.mkdirSync(modulesDir, { recursive: true });
  for (const oldFile of fs.readdirSync(modulesDir)) {
    fs.rmSync(path.join(modulesDir, oldFile), { force: true });
  }

  for (const dept of WORKER_DEPARTMENTS) {
    const startIdx = dept.anchorStart ? findAnchorIndex(dept.anchorStart) : 0;
    const endIdx = dept.anchorEnd ? findAnchorIndex(dept.anchorEnd) : rawLines.length;
    if (startIdx === -1 || endIdx === -1) {
      throw new Error(`Missing anchor for ${dept.id}: start=${startIdx}, end=${endIdx}`);
    }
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
        const coreContent = [coreHeader, ...deptLines.slice(1, splitIdx)].join('\n').trimEnd() + '\n';
        const exportContent = [header, ...deptLines.slice(splitIdx)].join('\n').trimEnd() + '\n';
        fs.writeFileSync(path.join(modulesDir, '09-0-teleport-v1-core.js'), coreContent, 'utf8');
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
      fs.writeFileSync(workerPath, combined, 'utf8');
      console.log(`[build-worker] Bundled modules -> worker.js (${(Buffer.byteLength(combined) / 1024).toFixed(1)} KB)`);
    }
  } else if (mode === '--bundle-slim') {
    const combined = assembleWorkerFromModules();
    if (combined) {
      extractStaticTmaAssets(combined, { minify: true }).then(({ slimWorkerCode, assets, stats }) => {
        const distAssetsDir = path.join(rootDir, 'dist', 'assets');
        fs.mkdirSync(distAssetsDir, { recursive: true });
        for (const asset of assets) {
          fs.writeFileSync(path.join(distAssetsDir, asset.fileName), asset.content, 'utf8');
        }
        fs.writeFileSync(workerPath, slimWorkerCode, 'utf8');
        console.log(
          `[build-worker] Bundled SLIM worker -> worker.js (${(stats.slimWorkerBytes / 1024).toFixed(1)} KB, -${stats.savedPercent}% vs ${(stats.originalWorkerBytes / 1024).toFixed(1)} KB) + ${assets.map((a) => a.fileName).join(', ')}`
        );
      });
    }
  } else if (mode === '--stub') {
    fs.writeFileSync(workerPath, WORKER_REPO_STUB, 'utf8');
    console.log('[build-worker] Wrote repo stub -> worker.js');
  } else {
    splitWorkerIntoModules();
  }
}
