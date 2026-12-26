import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { webcrypto } from 'node:crypto';
import {
  bytesToBase64Url,
  computeCtrCounterBlock,
  decryptGcmEnvelopeUtf8,
  deriveEd25519PublicKey,
  derivePairingSasCode,
  deriveX25519PublicKey,
  ed25519Sign,
  ed25519Verify,
  encryptGcmEnvelope,
  generateEd25519Keypair,
  generateX25519Keypair,
  hexToBytes,
  xcryptCtrChunkAtOffset,
} from '../../src/crypto/teleport-crypto';
import {
  VISUAL_SAS_SYMBOLS_32,
  computeInviteRegMacB64u,
  deriveClubCardKeysV1,
  deriveDevicePsk,
  deriveEd25519PublicKeyRaw,
  deriveR2SnapshotPaths,
  deriveVisualSas3,
  encodeWrappedUserKeyPayload,
  generateAdminEscrowX25519KeyPair,
  parseClubCardPayloadV1,
  sealRecoveryVaultV1,
  signR2SnapshotManifest,
  splitRecoverySecret2of2,
  verifyR2SnapshotManifest,
  wrapKeyEnvelopeV2,
} from '../../src/crypto/teleport-crypto-v2';
import { TelePortCatalogSyncEngine } from '../../src/catalog/teleport-catalog-sync';
import { TelePortClientKeyring, TelePortKeyring, TP_TG_RECOVERY_PART_B_SLOT } from '../../src/crypto/teleport-keyring';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore - ESM build script
import { assembleWorkerFromModules, extractStaticTmaAssets } from '../build-worker.mjs';
import {
  CHUNK_200MB,
  listWorkerModuleGroupFiles,
  readWorkerModuleGroup,
  readSetupStudioSource,
  readMainActivityKtGroup,
} from './helpers';

export async function testPhase4WebTmaSwAndStudioUiHardening(): Promise<void> {
  // 1. Dynamic Service Worker checks (Findings 2, 4, 6):
  //    - MIME allowlist + sandbox CSP on /__tp_stream/*
  //    - Malformed percent-encoding -> 400 Bad Request (no uncaught URIError)
  //    - Empty chunks / zero total_size rejected on TP_REGISTER_STREAM
  //    - Bounded LRU eviction on _streamMetaMap (<= 32)
  //    - Plaintext stream_key cleared after CryptoKey import
  {
    const swPath = path.resolve(process.cwd(), 'public/sw.js');
    const swCode = fs.readFileSync(swPath, 'utf8');
    const listeners = new Map<string, Function>();
    const ctx: any = {
      self: {
        addEventListener: (name: string, fn: Function) => listeners.set(name, fn),
        skipWaiting: () => Promise.resolve(),
        clients: {
          claim: () => Promise.resolve(),
          get: async () => null,
          matchAll: async () => [],
        },
        location: new URL('https://teleport.example/sw.js'),
      },
      crypto: webcrypto,
      TextEncoder,
      TextDecoder,
      Uint8Array,
      ArrayBuffer,
      BigInt,
      URL,
      Request,
      Response,
      Headers,
      ReadableStream,
      AbortController,
      Map,
      Set,
      Promise,
      Date,
      Math,
      Number,
      String,
      Object,
      Array,
      JSON,
      Error,
      setTimeout,
      clearTimeout,
      atob: (b64: string) => Buffer.from(b64, 'base64').toString('binary'),
      btoa: (bin: string) => Buffer.from(bin, 'binary').toString('base64'),
      caches: {
        open: async () => ({
          match: async () => undefined,
          put: async () => undefined,
          keys: async () => [],
          delete: async () => false,
        }),
        keys: async () => [],
        delete: async () => false,
      },
      fetch: async () => new Response('ok'),
      console,
    };
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    vm.runInContext(swCode, ctx);

    const onMessage = listeners.get('message');
    assert.ok(typeof onMessage === 'function', 'SW message listener must be registered');

    // A) Malformed percent-encoding in /__tp_stream/ must return 400 with sandbox CSP (not throw URIError)
    const malformedReq = new Request('https://teleport.example/__tp_stream/%E0%A4%A', { method: 'GET' });
    const malformedResp: Response = await ctx.handleTeleportStreamFetch(
      { request: malformedReq, clientId: 'c1' },
      new URL(malformedReq.url)
    );
    assert.equal(malformedResp.status, 400, 'Malformed streamId URI must return 400');
    assert.equal(
      malformedResp.headers.get('Content-Security-Policy'),
      "default-src 'none'; sandbox",
      'Stream responses must send sandbox CSP'
    );

    // B) Active XSS MIME types (text/html, image/svg+xml) must be coerced to video/mp4
    assert.equal(ctx.sanitizeStreamMimeType('text/html'), 'video/mp4');
    assert.equal(ctx.sanitizeStreamMimeType('text/html; charset=utf-8'), 'video/mp4');
    assert.equal(ctx.sanitizeStreamMimeType('image/svg+xml'), 'video/mp4');
    assert.equal(ctx.sanitizeStreamMimeType('application/javascript'), 'video/mp4');
    assert.equal(ctx.sanitizeStreamMimeType('video/webm; codecs=vp9'), 'video/webm');
    assert.equal(ctx.sanitizeStreamMimeType('audio/mp4'), 'audio/mp4');

    // C) Empty chunks registration must be rejected
    let emptyRegReply: any = null;
    onMessage({
      data: {
        type: 'TP_REGISTER_STREAM',
        streamId: 'src_empty_bad',
        source: { source_id: 'src_empty_bad', stream_enc: null, orig_mime_type: 'text/html', total_size: 0, chunks: [] },
      },
      source: { id: 'c1' },
      ports: [{ postMessage: (msg: any) => { emptyRegReply = msg; } }],
    });
    assert.equal(emptyRegReply?.ok, false, 'Empty-chunk stream registration must be rejected');

    // D) Registering a stream with text/html must serve video/mp4 + sandbox CSP on HEAD and clear stream_key after importKey
    const rawKey = new Uint8Array(32).fill(0x2a);
    const rawIv = new Uint8Array(16).fill(0x1b);
    let xssRegReply: any = null;
    onMessage({
      data: {
        type: 'TP_REGISTER_STREAM',
        streamId: 'src_xss_mime',
        source: {
          source_id: 'src_xss_mime',
          stream_enc: 'aes-256-ctr',
          stream_key: Buffer.from(rawKey).toString('base64url'),
          stream_iv: Buffer.from(rawIv).toString('base64url'),
          orig_mime_type: 'image/svg+xml',
          total_size: 4096,
          chunks: [{ index: 0, offset: 0, size: 4096, uri: 'tg://-1001234567890/99' }],
        },
      },
      source: { id: 'c1' },
      ports: [{ postMessage: (msg: any) => { xssRegReply = msg; } }],
    });
    assert.equal(xssRegReply?.ok, true);
    const headReq = new Request('https://teleport.example/__tp_stream/src_xss_mime', { method: 'HEAD' });
    const headResp: Response = await ctx.handleTeleportStreamFetch(
      { request: headReq, clientId: 'c1' },
      new URL(headReq.url)
    );
    assert.equal(headResp.status, 200);
    assert.equal(headResp.headers.get('Content-Type'), 'video/mp4', 'Dangerous SVG MIME must be sanitized to video/mp4');
    assert.equal(headResp.headers.get('Content-Security-Policy'), "default-src 'none'; sandbox");

    const regMeta = vm.runInContext('_streamMetaMap.get("src_xss_mime")', ctx);
    assert.ok(typeof regMeta.stream_key === 'string' && regMeta.stream_key.length > 0);
    const imported = await ctx.getOrImportStreamCryptoKey(regMeta);
    assert.ok(imported, 'CryptoKey import must succeed');
    assert.equal(regMeta.stream_key, null, 'Plaintext stream_key must be cleared from SW memory after CryptoKey import');

    // E) Bounded LRU eviction: registering 40 streams must cap _streamMetaMap.size <= 32
    for (let i = 0; i < 40; i++) {
      onMessage({
        data: {
          type: 'TP_REGISTER_STREAM',
          streamId: `src_lru_${i}`,
          source: {
            source_id: `src_lru_${i}`,
            stream_enc: null,
            orig_mime_type: 'video/mp4',
            total_size: 1024,
            chunks: [{ index: 0, offset: 0, size: 1024, uri: `tg://-1001234567890/${200 + i}` }],
          },
        },
        source: { id: 'c1' },
      });
    }
    const mapSize = vm.runInContext('_streamMetaMap.size', ctx);
    assert.ok(mapSize <= 32, `Expected bounded _streamMetaMap size <= 32, got ${mapSize}`);
  }

  // 2. Dynamic wranglerGenerator.ts checks (Finding 10):
  //    - No hardcoded personal Cloudflare D1/KV UUIDs
  //    - TOML injection via newlines/quotes/backslashes/keys neutralized
  {
    const { generateWranglerToml } = await import('../../src/utils/wranglerGenerator');
    const defaultToml = generateWranglerToml({
      name: 'teleport',
      hasKv: true,
      envVars: [],
    });
    assert.ok(!defaultToml.includes('12475ed9f06b4899bc2930d1a7de0ba9'), 'Default wrangler.toml must not embed personal KV UUID');
    assert.ok(!defaultToml.includes('5a29a16f-663f-4392-85b8-461a15753829'), 'Default wrangler.toml must not embed personal D1 UUID');
    assert.ok(defaultToml.includes('id = "<YOUR_KV_NAMESPACE_ID>"'), 'Default KV ID must be a neutral placeholder');
    assert.ok(defaultToml.includes('database_id = "<YOUR_D1_DATABASE_ID>"'), 'Default D1 ID must be a neutral placeholder');

    const injectedToml = generateWranglerToml({
      name: 'demo"\n[evil]\nx = "1',
      compatibilityDate: '2026-01-01"\n[bad]',
      hasKv: true,
      kvNamespaceName: 'MY_KV"\n[bad]',
      kvNamespaceId: 'abc"\n[injected]\npwn = "1',
      envVars: [
        { key: 'FOO', value: 'bar"\n[vars_pwn]\na = "b\\c', isSecret: false },
        { key: 'BAD KEY\n[sec]', value: 'ok', isSecret: false },
      ],
    });
    assert.ok(!injectedToml.includes('\n[evil]\n'), 'Worker name must not inject TOML sections');
    assert.ok(!injectedToml.includes('\n[bad]'), 'compatibility_date / binding must not inject TOML sections');
    assert.ok(!injectedToml.includes('\n[injected]\n'), 'kvNamespaceId must not inject TOML sections');
    assert.ok(!injectedToml.includes('\n[vars_pwn]\n'), 'Var values must escape newlines/quotes/backslashes');
    assert.ok(!injectedToml.includes('\n[sec]'), 'Var keys must escape newlines and quote unsafe characters');
  }

  // 3. Static + invariant checks across Web-TMA, tma-vault & Studio Simulators (Findings 1, 3, 5, 7, 8, 9, 11, 12, 13)
  {
    const c08 = readWorkerModuleGroup('08c');
    assert.ok(!c08.includes('"teleport-v1-local-vault"'), '08c must not fall back to hardcoded local vault seed constant');
    assert.ok(c08.includes('const TP_DEVICE_WRAP_KEY_IDB_NAME = "teleport_v1_device_wrap_keys"'), '08c must use non-extractable IDB wrap key');
    assert.ok(c08.includes('key_mode: keyMode'), '08c must persist key_mode for tma-vault.ts interoperability');
    assert.ok(
      c08.includes('if (data.type === "TP_GET_STREAM_META" || data.type === "TP_REHYDRATE_STREAM")'),
      '08c SW message listener must handle TP_REHYDRATE_STREAM'
    );
    assert.ok(c08.includes('scrubSensitiveAuthParamsFromUrlClient'), '08c must scrub tgLaunch/tgWebAppData from URL via replaceState');
    assert.ok(
      c08.includes('if (!parsed || (parsed.protocol !== "https:" && parsed.protocol !== "http:"))'),
      'openExternalUrlSafe must enforce http(s) protocol allowlist'
    );

    const d08 = readWorkerModuleGroup('08d');
    assert.ok(
      d08.includes('if (window.location.origin && window.location.origin !== "null" && ev.origin !== window.location.origin) return;'),
      '08d hero swipe listener must enforce same-origin check'
    );

    const j08 = readWorkerModuleGroup('08j');
    assert.ok(
      !j08.includes('for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);'),
      'generateRandomWebhookPasswordClient must not fall back to Math.random()'
    );
    assert.ok(!j08.includes('target="_blank" rel="noopener" '), 'BotFather link must include noreferrer');
    assert.ok(
      j08.includes('parsedTmdbUrl.hostname === "www.themoviedb.org" || parsedTmdbUrl.hostname === "themoviedb.org"'),
      'startTmdbAuth must validate TMDB authUrl protocol and hostname'
    );

    const vaultSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/mtproto/tma-vault.ts'), 'utf8');
    assert.ok(vaultSrc.includes('.replace(/\'/g, "&#39;")'), 'tma-vault escapeHtml must escape single quotes');

    const simSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/NetflixTmaSimulator.tsx'), 'utf8');
    const dpadSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/utils/tvDpadSimulator.ts'), 'utf8');
    const runnerSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/TestRunnerModal.tsx'), 'utf8');
    const deferScriptTag = '<script defer src="https://telegram.org/js/telegram-web-app.js"></script>';
    const stripRegex = /<script\b[^>]*\bsrc=["']https:\/\/telegram\.org\/js\/telegram-web-app\.js["'][^>]*>\s*<\/script>/gi;
    assert.equal(deferScriptTag.replace(stripRegex, ''), '', 'Updated strip regex must remove <script defer src="...telegram-web-app.js">');
    assert.ok(simSrc.includes('<script\\b[^>]*\\bsrc=["\']https:\\/\\/telegram\\.org\\/js\\/telegram-web-app\\.js["\'][^>]*>\\s*<\\/script>'), 'NetflixTmaSimulator must strip defer telegram-web-app.js');
    assert.ok(dpadSrc.includes('<script\\b[^>]*\\bsrc=["\']https:\\/\\/telegram\\.org\\/js\\/telegram-web-app\\.js["\'][^>]*>\\s*<\\/script>'), 'tvDpadSimulator must strip defer telegram-web-app.js');
    assert.ok(!simSrc.includes("targetOrigin: '*'"), 'NetflixTmaSimulator must not hardcode wildcard targetOrigin');
    assert.ok(simSrc.includes('event.origin !== window.location.origin'), 'NetflixTmaSimulator must verify event.origin');
    assert.ok(dpadSrc.includes('event.origin !== window.location.origin'), 'tvDpadSimulator must verify event.origin');
    assert.ok(runnerSrc.includes('event.origin !== window.location.origin'), 'TestRunnerModal must verify event.origin');

    // Verify all dynamic external <img> templates in worker-modules/08c..08j have referrerpolicy="no-referrer"
    const tmaModules = ['08c', '08d', '08e', '08f', '08g', '08i', '08j'].flatMap((p) =>
      listWorkerModuleGroupFiles(p).map((abs) => path.relative(process.cwd(), abs))
    );
    for (const relPath of tmaModules) {
      const lines = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8').split('\n');
      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i];
        if (!ln.includes('<img')) continue;
        if (ln.includes('src="/assets/')) continue; // local same-origin static assets
        assert.ok(
          ln.includes('referrerpolicy="no-referrer"'),
          `Missing referrerpolicy="no-referrer" at ${relPath}:${i + 1}`
        );
      }
    }
  }
}


export async function testPhase5AndroidFireTvTdlibAndMedia3Hardening(): Promise<void> {
  const androidDir = path.resolve(process.cwd(), 'android-app/app/src/main/java/com/teleport/app');
  const readKt = (fileName: string) => fs.readFileSync(path.join(androidDir, fileName), 'utf8');

  // 1. MainActivity: no unsafe origin fallback on null extractOrigin, strict subframe allowlist,
  //    central evaluateJsOnTrustedOrigin guard, strict openSafeExternalIntent scheme allowlist,
  //    and zeroing of liveAppKeys in hasActivePairedKeyring
  const mainAct = readMainActivityKtGroup();
  assert.ok(
    !mainAct.includes('currentWebViewOrigin = ServerConfigStore.extractOrigin(url)\n                    ?: configuredServerOrigin'),
    'MainActivity must not fall back to configuredServerOrigin when extractOrigin(url) is null'
  );
  assert.ok(
    mainAct.includes('private fun isSubframeDocumentNavigationRequest(request: WebResourceRequest): Boolean') &&
      mainAct.includes('if (!isTrustedOriginString(reqOrigin) && isSubframeDocumentNavigationRequest(request))'),
    'MainActivity shouldInterceptRequest must block third-party subframe documents'
  );
  assert.ok(
    mainAct.includes('if (request.isForMainFrame == false) {\n                    return true\n                }'),
    'MainActivity shouldOverrideUrlLoading must strictly block all third-party subframes'
  );
  assert.ok(
    /(?:private|internal) fun evaluateJsOnTrustedOrigin\(/.test(mainAct),
    'MainActivity must route WebView JS callbacks through evaluateJsOnTrustedOrigin()'
  );
  const directEvalMatches = mainAct.match(/webView\.evaluateJavascript\(/g) || [];
  assert.equal(
    directEvalMatches.length,
    1,
    `Expected exactly 1 webView.evaluateJavascript call (inside evaluateJsOnTrustedOrigin), found ${directEvalMatches.length}`
  );
  assert.ok(
    mainAct.includes('if (parsedUri == null || (scheme != "https" && scheme != "tg" && scheme != "otpauth"))'),
    'openSafeExternalIntent must enforce URI scheme allowlist directly'
  );
  assert.ok(
    mainAct.includes('private enum class KeyringPairingState') &&
      mainAct.includes('CLOCK_NOT_SYNCED') &&
      mainAct.includes('KeyringPairingState.CLOCK_NOT_SYNCED ->') &&
      mainAct.includes('liveKeys.values.forEach { java.util.Arrays.fill(it, 0.toByte()) }'),
    'MainActivity must use tri-state KeyringPairingState (PAIRED/UNPAIRED/CLOCK_NOT_SYNCED) and zeroize liveKeys'
  );
  assert.ok(
    mainAct.includes('fun getPairingState(): String') &&
      mainAct.includes('if (!keystoreVault.isClockSyncedForKeystore())'),
    'MainActivity JS bridge must expose tri-state getPairingState() and avoid blocking JavaBridge when clock is unsynced'
  );

  // 2. LanQrSetupServer: private RFC1918 bind only (no public IPv4 fallback) + security headers
  const lanServer = readKt('LanQrSetupServer.kt');
  assert.ok(!lanServer.includes('preferredPublicIp'), 'LanQrSetupServer must not fall back to public IPv4');
  assert.ok(!lanServer.includes('fallbackIp'), 'LanQrSetupServer must not use unrestricted fallbackIp');
  assert.ok(lanServer.includes('if (!isPrivateLanIpv4(ip)) continue'), 'LanQrSetupServer must skip non-RFC1918 IPv4 addresses');
  assert.ok(lanServer.includes('X-Frame-Options: DENY'), 'LanQrSetupServer must send X-Frame-Options: DENY');
  assert.ok(lanServer.includes('Content-Security-Policy:'), 'LanQrSetupServer must send strict CSP header');

  // 3. TeleportAuthClient: no redirect following + strict same-origin HTTPS check on authenticated requests
  const authClient = readKt('TeleportAuthClient.kt');
  assert.ok(!authClient.includes('.followRedirects(true)'), 'TeleportAuthClient must disable HTTP redirect following');
  assert.ok(authClient.includes('.followRedirects(false)'), 'TeleportAuthClient must explicitly set followRedirects(false)');
  assert.ok(
    authClient.includes('Authentifizierte Requests sind nur an die konfigurierte HTTPS-Origin erlaubt.'),
    'executeAuthenticatedRequestWithAutoRetry must enforce exact configured HTTPS origin'
  );

  // 4. ServerConfigStore: exact isOfflineOrigin helper + Link-Local/IPv6 loopback blocks; zero substring checks left
  const serverStore = readKt('ServerConfigStore.kt');
  assert.ok(serverStore.includes('fun isOfflineOrigin(rawUrlOrOrigin: String?): Boolean'), 'ServerConfigStore must expose isOfflineOrigin');
  assert.ok(serverStore.includes('cleanHost.startsWith("169.254.")'), 'ServerConfigStore must block 169.254.* link-local');
  assert.ok(serverStore.includes('cleanHost == "::1"'), 'ServerConfigStore must block IPv6 loopback');
  const allKtFiles = fs.readdirSync(androidDir).filter((f) => f.endsWith('.kt'));
  for (const ktFile of allKtFiles) {
    const content = readKt(ktFile);
    assert.ok(
      !content.includes('.contains("teleport.offline.local"'),
      `${ktFile} must use ServerConfigStore.isOfflineOrigin() instead of substring .contains("teleport.offline.local")`
    );
  }

  // 5. TeleportOfflineShellManager & TeleportImageCache: bounded responses, final origin check,
  //    HTML-escaped origin, strict TMDB host check, and CSS/SVG-safe image URLs (incl. VM check)
  const offlineMgr = readKt('TeleportOfflineShellManager.kt');
  assert.ok(offlineMgr.includes('MAX_MIRRORED_ASSET_BYTES'), 'OfflineShellManager must cap mirrored asset bytes');
  assert.ok(offlineMgr.includes('MAX_MIRRORED_HTML_BYTES'), 'OfflineShellManager must cap mirrored HTML bytes');
  assert.ok(offlineMgr.includes('finalOrigin == reqOrigin'), 'OfflineShellManager must verify final response origin');
  assert.ok(offlineMgr.includes('${escapeHtmlText(origin)}'), 'OfflineShellManager must HTML-escape origin in embedded GUI');
  assert.ok(offlineMgr.includes('TeleportImageCache.isAllowedTmdbImageUrl(urlStr)'), 'OfflineShellManager must use strict TMDB URL check');
  assert.ok(offlineMgr.includes('isSafeCssImageUrl(backdropUrl)'), 'OfflineShellManager openModal must validate backdropUrl before CSS url()');

  // Execute embedded JS resolveTmdbImageUrl + isSafeCssImageUrl inside Node VM
  const jsStart = offlineMgr.indexOf('  function resolveTmdbImageUrl(raw, size) {');
  const jsEnd = offlineMgr.indexOf('  var lastFocusedElement = null;');
  assert.ok(jsStart > 0 && jsEnd > jsStart, 'Must locate embedded resolveTmdbImageUrl & isSafeCssImageUrl JS');
  const snippet = offlineMgr.slice(jsStart, jsEnd);
  const vmCtx: Record<string, any> = {};
  vm.createContext(vmCtx);
  vm.runInContext(snippet, vmCtx);
  assert.equal(vmCtx.resolveTmdbImageUrl('/poster.jpg', 'w342'), 'https://image.tmdb.org/t/p/w342/poster.jpg');
  assert.equal(vmCtx.resolveTmdbImageUrl('https://evil.example/a.jpg");background:red', 'w780'), '');
  assert.equal(vmCtx.isSafeCssImageUrl('https://image.tmdb.org/t/p/w780/ok.jpg'), true);
  assert.equal(vmCtx.isSafeCssImageUrl('https://evil.example/a.jpg")'), false);
  assert.equal(vmCtx.isSafeCssImageUrl('javascript:alert(1)'), false);

  const imgCache = readKt('TeleportImageCache.kt');
  assert.ok(imgCache.includes('SAFE_RASTER_DATA_URI_REGEX'), 'TeleportImageCache must allow only safe raster data URIs');
  assert.ok(imgCache.includes('fun isAllowedTmdbImageUrl('), 'TeleportImageCache must expose strict isAllowedTmdbImageUrl');
  assert.ok(imgCache.includes('if (!isAllowedTmdbImageUrl(urlString))'), 'interceptTmdbPosterForWebView must use isAllowedTmdbImageUrl');

  // 6. TeleportLocalCatalogDb & WatchProgressSyncWorker: no plaintext remote meta fallback & key zeroing
  const catalogDb = readKt('TeleportLocalCatalogDb.kt');
  assert.ok(
    !catalogDb.includes('} else if (item.optJSONObject("meta") != null) {'),
    'TeleportLocalCatalogDb must not accept unauthenticated plaintext meta from remote sync'
  );
  assert.ok(
    (catalogDb.match(/java\.util\.Arrays\.fill\(it, 0\.toByte\(\)\)/g) || []).length >= 5,
    'TeleportLocalCatalogDb must zero liveAppKeys and userKey after use'
  );
  const wpWorker = readKt('WatchProgressSyncWorker.kt');
  assert.ok(
    wpWorker.includes('userPrivateKey?.let { java.util.Arrays.fill(it, 0.toByte()) }'),
    'WatchProgressSyncWorker must zero userPrivateKey in finally'
  );

  // 7. TdLibManager: no silent DB-key persistence swallow + bounded allowlisted snapshot unzip
  const tdLib = readKt('TdLibManager.kt');
  assert.ok(
    tdLib.includes('TDLib-Datenbankschlüssel konnte nicht sicher im AndroidKeyStore verschlüsselt/gespeichert werden.'),
    'TdLibManager must fail closed instead of swallowing DB-key encryption/persistence errors'
  );
  assert.ok(tdLib.includes('maxTotalExtractedBytes'), 'TdLibManager snapshot recovery must enforce zip-bomb byte cap');
  assert.ok(
    tdLib.includes('(safeName.startsWith("td.binlog") || safeName.startsWith("db.sqlite"))'),
    'TdLibManager snapshot recovery must enforce filename allowlist'
  );

  // 8. AesCtrMultiChunkDataSource & PlayerActivity & TdLibSinglePassUploader: streamKey/streamIv zeroing
  const dataSource = readKt('AesCtrMultiChunkDataSource.kt');
  assert.ok(
    dataSource.includes('activeStreamKey?.let { java.util.Arrays.fill(it, 0.toByte()) }') &&
      dataSource.includes('activeStreamIv?.let { java.util.Arrays.fill(it, 0.toByte()) }'),
    'AesCtrMultiChunkDataSource.release() must zero activeStreamKey and activeStreamIv'
  );
  const playerAct = readKt('PlayerActivity.kt');
  const playerOnDestroyStart = playerAct.indexOf('override fun onDestroy()');
  const playerOnDestroyEnd =
    playerOnDestroyStart >= 0 ? playerAct.indexOf('\n    // =', playerOnDestroyStart) : -1;
  const playerOnDestroyBody =
    playerOnDestroyStart >= 0 && playerOnDestroyEnd > playerOnDestroyStart
      ? playerAct.slice(playerOnDestroyStart, playerOnDestroyEnd)
      : '';
  const zeroizeHelperStart = playerAct.indexOf('fun zeroizeCandidates(');
  const zeroizeHelperBody =
    zeroizeHelperStart >= 0 ? playerAct.slice(zeroizeHelperStart, zeroizeHelperStart + 700) : '';
  const cleanupTarget =
    playerOnDestroyBody.includes('zeroizeCandidates(sourcesList)') ? zeroizeHelperBody : playerOnDestroyBody;
  assert.ok(
    /is\s+PlayableSourceCandidate\.SlabV2\s*->[\s\S]*?src\.manifest\.close\(\)/.test(cleanupTarget) &&
      /is\s+PlayableSourceCandidate\.LegacyV1\s*->[\s\S]*?src\.manifest\.streamKey\?\.let\s*\{[^}]*Arrays\.fill\([^)]*,\s*0\.toByte\(\)\)[^}]*\}/.test(
        cleanupTarget
      ) &&
      /is\s+PlayableSourceCandidate\.LegacyV1\s*->[\s\S]*?src\.manifest\.streamIv\?\.let\s*\{[^}]*Arrays\.fill\([^)]*,\s*0\.toByte\(\)\)[^}]*\}/.test(
        cleanupTarget
      ),
    'PlayerActivity.onDestroy() must close SlabV2 manifests and zero LegacyV1 streamKey/streamIv across sourcesList'
  );
  const uploader = readKt('TdLibSinglePassUploader.kt');
  assert.ok(
    uploader.includes('Arrays.fill(freshKeyIv.streamKey, 0.toByte())'),
    'TdLibSinglePassUploader must zero freshKeyIv raw bytes after base64url serialization'
  );
}


export async function testPhase6CiCdSecretGuardsAndBuildHardening(): Promise<void> {
  const { spawnSync } = await import('node:child_process');
  const rootDir = process.cwd();

  // 1. Workflow hardening checks (.github/workflows/build-android-apk.yml & ci-quality-gate.yml)
  const apkWf = fs.readFileSync(path.join(rootDir, '.github/workflows/build-android-apk.yml'), 'utf8');
  assert.ok(apkWf.includes('persist-credentials: false'), 'build-android-apk.yml must disable checkout credential persistence');
  assert.ok(apkWf.includes('find android-app/app/src -type f -print0'), 'build-android-apk.yml must hash files with null delimiters');
  assert.ok(apkWf.includes('KEYSTORE_SIGNED: ${{ steps.keystore.outputs.signed }}'), 'build-android-apk.yml must pass signed output via env');
  assert.ok(!apkWf.includes('elif [ "${{ steps.keystore.outputs.signed }}" = "true" ]'), 'build-android-apk.yml must not inline step output inside bash script');
  assert.ok(apkWf.includes('Cleanup Temporary Release Keystore'), 'build-android-apk.yml must clean up temporary keystore with if: always()');
  assert.ok(
    apkWf.includes("steps.keystore.outputs.signed == 'true' && (github.ref == 'refs/heads/main'"),
    'build-android-apk.yml must only publish signed APKs on main/master/v* tags to latest-apk'
  );

  const ciWf = fs.readFileSync(path.join(rootDir, '.github/workflows/ci-quality-gate.yml'), 'utf8');
  assert.ok(ciWf.includes('TelePort Regex Secret & Key Guard'), 'ci-quality-gate.yml must run TelePort regex secret guard on PRs');
  assert.ok((ciWf.match(/persist-credentials: false/g) || []).length >= 3, 'All checkout steps in ci-quality-gate.yml must set persist-credentials: false');

  // 2. Run the actual CI secret-guard regexes across the repository (must return exit code 1 = zero matches!)
  const scanTargets = [
    'src/',
    'scripts/',
    'android-app/',
    'worker-modules/',
    'public/',
    'wrangler.jsonc',
    'vite.config.ts',
    '.github/workflows/',
  ];
  const secretPatterns = [
    '[0-9]{8,10}:[A-Za-z0-9_-]{35}',
    '-----BEGIN (EC |RSA |OPENSSH |PRIVATE |ED25519 )?PRIVATE KEY-----',
    'ADMIN_ED25519_PRIVATE_KEY\\s*=\\s*["\'][A-Za-z0-9_-]{32,}["\']',
  ];
  for (const pat of secretPatterns) {
    const res = spawnSync('grep', ['-rnE', '-e', pat, ...scanTargets], { cwd: rootDir, encoding: 'utf8' });
    assert.equal(
      res.status,
      1,
      `CI secret-guard pattern "${pat}" matched unexpectedly:\n${res.stdout || res.stderr}`
    );
  }

  // 3. build-worker.mjs declarative template-literal unescaper (no new Function, rejects raw backticks & ${)
  const buildWorkerSrc = fs.readFileSync(path.join(rootDir, 'scripts/build-worker.mjs'), 'utf8');
  assert.ok(
    !buildWorkerSrc.includes('new Function(\'"use strict"; return `\''),
    'scripts/build-worker.mjs must not use new Function to unescape template literal slices'
  );
  const { unescapeTemplateLiteralSlice } = await import('../build-worker.mjs');
  assert.equal(
    unescapeTemplateLiteralSlice('hello \\`world\\` \\${x} \\\\ \\n \\u0041', 'TEST'),
    'hello `world` ${x} \\ \n A'
  );
  assert.throws(
    () => unescapeTemplateLiteralSlice('safe ` + process.exit(1) + `', 'TEST'),
    /unescaped Backtick/i,
    'unescapeTemplateLiteralSlice must reject raw backticks'
  );
  assert.throws(
    () => unescapeTemplateLiteralSlice('safe ${process.exit(1)}', 'TEST'),
    /Template-Interpolation/i,
    'unescapeTemplateLiteralSlice must reject unescaped ${...}'
  );

  // 4. vite.config.ts CSP & Permissions-Policy parity with Worker
  const viteCfg = fs.readFileSync(path.join(rootDir, 'vite.config.ts'), 'utf8');
  assert.ok(viteCfg.includes('https://oauth.telegram.org'), 'vite.config.ts dist/_headers CSP must allow oauth.telegram.org in frame-src');
  assert.ok(
    viteCfg.includes('Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()'),
    'vite.config.ts dist/_headers must send Permissions-Policy'
  );

  // 5. smoke-test-live.mjs must refuse sending X-Health-Secret over cleartext HTTP to non-loopback hosts
  const smokeRes = spawnSync(
    process.execPath,
    [path.join(rootDir, 'scripts/smoke-test-live.mjs'), 'http://teleport.example.com'],
    {
      cwd: rootDir,
      encoding: 'utf8',
      env: { ...process.env, HEALTH_SECRET: 'dummy-unit-health-secret' },
    }
  );
  assert.equal(smokeRes.status, 1, 'smoke-test-live.mjs must fail closed when sending HEALTH_SECRET over non-loopback HTTP');
  assert.ok(
    (smokeRes.stderr || '').includes('Refusing to send X-Health-Secret over cleartext HTTP'),
    'smoke-test-live.mjs must report cleartext HTTP refusal'
  );
}


export async function testRound22ContractAndMemoryHardening(): Promise<void> {
  const rootDir = process.cwd();
  const cryptoMod = await import('../../src/crypto/teleport-crypto.ts');

  // 1. Canonical AAD & binding builders reject delimiter injection while accepting valid IDs
  assert.equal(cryptoMod.buildCatalogAad('m_603', 1), 'v1|media_catalog|m_603|1');
  assert.equal(
    cryptoMod.buildProgressAad('uh_' + 'a'.repeat(61), 'default', 'tv_1399', 1, 2, 1),
    `v1|watch_progress|uh_${'a'.repeat(61)}:default:tv_1399:1:2|1`
  );
  assert.throws(
    () => cryptoMod.buildProgressAad('uh_' + 'a'.repeat(62), 'default', 'tv_1399', 1, 2, 1),
    /Invalid userHash/i
  );
  for (const badId of ['m_603|1', 'm_603:0:0', 'm_603\nfoo', 'm_603\x00', 'bad id', 'a'.repeat(65)]) {
    assert.throws(() => cryptoMod.buildCatalogAad(badId, 1), /Invalid mediaId/i);
    assert.throws(() => cryptoMod.buildSourcesAad(badId, 0, 0, 1), /Invalid mediaId/i);
    assert.throws(() => cryptoMod.buildProgressAad('uh_1', badId, 'm_1', 0, 0, 1), /Invalid profileId/i);
    assert.throws(() => cryptoMod.buildWatchlistAad('uh_1', 'default', badId, 1), /Invalid mediaId/i);
    assert.throws(() => cryptoMod.buildDeviceEncBindString(badId, 'abc123'), /Invalid deviceId/i);
    assert.throws(() => cryptoMod.buildX25519WrapInfo('uh_1', badId, '1'), /Invalid deviceId/i);
  }

  // 2. Worker live check: duplicate initData keys rejected + IPv6 /48 rate-limit normalization + ID delimiter rejection
  const assembledR22 = assembleWorkerFromModules();
  assert.ok(typeof assembledR22 === 'string' && assembledR22.length > 10000);
  const tmpR22Path = path.join(os.tmpdir(), `tp-r22-audit-${process.pid}-${Date.now()}.mjs`);
  fs.writeFileSync(tmpR22Path, assembledR22, 'utf8');
  let worker: { fetch: (request: Request, env: Record<string, any>, ctx: any) => Promise<Response> };
  try {
    const workerMod = (await import(pathToFileURL(tmpR22Path).href)) as {
      default: typeof worker;
    };
    worker = workerMod.default;
  } finally {
    try {
      fs.unlinkSync(tmpR22Path);
    } catch {}
  }
  const { DatabaseSync } = await import('node:sqlite');
  const sqlite = new DatabaseSync(':memory:');
  const d1 = {
    prepare(sql: string) {
      const stmt = sqlite.prepare(sql);
      let bound: any[] = [];
      const self = {
        bind(...args: any[]) {
          bound = args;
          return self;
        },
        async first() {
          return stmt.get(...bound) ?? null;
        },
        async all() {
          return { results: stmt.all(...bound), success: true, meta: { changes: 0 } };
        },
        async run() {
          const r = stmt.run(...bound);
          return { success: true, meta: { changes: Number(r.changes ?? 0) } };
        },
        _execSync() {
          const isSelect = /^\s*(SELECT|PRAGMA|WITH)\b/i.test(sql);
          if (isSelect) return { results: stmt.all(...bound), success: true, meta: { changes: 0 } };
          const r = stmt.run(...bound);
          return { success: true, results: [], meta: { changes: Number(r.changes ?? 0) } };
        },
      };
      return self;
    },
    async batch(stmts: Array<{ _execSync: () => unknown }>) {
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const out = stmts.map((s) => s._execSync());
        sqlite.exec('COMMIT');
        return out;
      } catch (e) {
        try { sqlite.exec('ROLLBACK'); } catch {}
        throw e;
      }
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
  };

  const botToken = '777777:ROUND22_TEST_BOT_TOKEN';
  const env = {
    DB: d1,
    TELEGRAM_BOT_TOKEN: botToken,
    BOT_TOKEN: botToken,
    USER_ID_PEPPER: 'round22-pepper-secret-value-123456',
    TELEPORT_SESSION_SECRET: 'round22-session-secret-value-123456',
    ALLOWED_ORIGINS: 'https://tma.example.com',
  };
  const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };

  // 2a. Duplicate query key in Telegram initData must be rejected (401) even with a valid HMAC over the duplicated string
  const authDate = Math.floor(Date.now() / 1000);
  const userJson = JSON.stringify({ id: 91234567, first_name: 'R22' });
  const dupDataCheck = `auth_date=${authDate}\nuser=${userJson}\nuser=${userJson}`;
  const webAppKey = await webcrypto.subtle.importKey('raw', cryptoMod.utf8ToBytes('WebAppData'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const secretKeyBytes = new Uint8Array(await webcrypto.subtle.sign('HMAC', webAppKey, cryptoMod.utf8ToBytes(botToken)));
  const hmacKey = await webcrypto.subtle.importKey('raw', secretKeyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const dupHash = Buffer.from(await webcrypto.subtle.sign('HMAC', hmacKey, cryptoMod.utf8ToBytes(dupDataCheck))).toString('hex');
  const dupInitData = `auth_date=${authDate}&user=${encodeURIComponent(userJson)}&user=${encodeURIComponent(userJson)}&hash=${dupHash}`;
  const dupResp = await worker.fetch(
    new Request('https://tma.example.com/api/v1/auth/tma', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.211',
      },
      body: JSON.stringify({ initData: dupInitData }),
    }),
    env,
    ctx
  );
  assert.equal(dupResp.status, 401, 'Duplicate query keys in Telegram initData must be rejected with 401 on /api/v1/auth/tma');

  const dupLegacyResp = await worker.fetch(
    new Request('https://tma.example.com/api/tma/tmdb-sync', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Origin': 'https://tma.example.com',
        'User-Agent': 'Mozilla/5.0 (TelePortTest)',
        'X-Telegram-Init-Data': dupInitData,
        'CF-Connecting-IP': '198.51.100.212',
      },
      body: JSON.stringify({ action: 'disconnect' }),
    }),
    env,
    ctx
  );
  const dupLegacyText = await dupLegacyResp.text();
  assert.equal(dupLegacyResp.status, 401, `Duplicate query keys in Telegram initData must be rejected with 401 on /api/tma/tmdb-sync (got ${dupLegacyResp.status}: ${dupLegacyText})`);

  // 2b. IPv6 /64 rotation within the same /48 prefix must share the same IP rate-limit bucket
  let ipv6RateLimited = false;
  for (let i = 1; i <= 12; i++) {
    const rotatingIpv6 = `2001:db8:r22a:${i.toString(16)}::${i}`.replace('r22a', 'b22a');
    const r = await worker.fetch(
      new Request('https://tma.example.com/api/v1/pairing/start', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': rotatingIpv6,
        },
        body: JSON.stringify({ device_id: 'dev_bad:injected', device_pubkey_b64u: 'a', device_enc_pub_key: 'b', enc_key_sig_b64u: 'c' }),
      }),
      env,
      ctx
    );
    if (i === 1) {
      assert.equal(r.status, 400, 'device_id containing ":" must be rejected with 400');
      const j = (await r.json()) as { error?: string };
      assert.equal(j.error, 'INVALID_DEVICE_ID');
    }
    if (r.status === 429) {
      ipv6RateLimited = true;
      break;
    }
  }
  assert.ok(ipv6RateLimited, 'Rotating IPv6 /64 addresses in the same /48 prefix must hit 429 rate limit');

  // 3. Static verification of Android Round 22 hardening invariants
  const authClientKt = fs.readFileSync(path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app/TeleportAuthClient.kt'), 'utf8');
  const uploaderKt = fs.readFileSync(path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app/TdLibSinglePassUploader.kt'), 'utf8');
  const offlineKt = fs.readFileSync(path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app/TeleportOfflineShellManager.kt'), 'utf8');
  const cryptoKt = fs.readFileSync(path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app/TeleportCrypto.kt'), 'utf8');
  const catalogDbKt = fs.readFileSync(path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app/TeleportLocalCatalogDb.kt'), 'utf8');

  assert.ok(authClientKt.includes('fun readBoundedResponseBody('), 'TeleportAuthClient must cap HTTP response reads');
  assert.ok(authClientKt.includes('private fun zeroizeIdentityKeys('), 'TeleportAuthClient must zeroize temporary DeviceIdentity keys');
  assert.ok(authClientKt.includes('Uri.encode(identity.deviceId)'), 'TeleportAuthClient must URL-encode device_id query param');
  assert.ok(uploaderKt.includes('ivLen in 12..16 && 2 + ivLen + 16 < blob.size'), 'TdLibSinglePassUploader must validate checkpoint ivLen bounds');
  assert.ok(
    uploaderKt.includes('authClient.executeCancellableCall('),
    'TdLibSinglePassUploader must route admin batch requests through bounded cancellable HTTP helper'
  );
  assert.ok(offlineKt.includes('private fun isExpectedAssetContentType('), 'TeleportOfflineShellManager must validate asset Content-Type before mirroring');
  assert.ok(!offlineKt.includes("if (val.indexOf('https://') === 0) return val;"), 'Offline shell must restrict external image URLs to image.tmdb.org');
  assert.ok(cryptoKt.includes('SAFE_AAD_TOKEN_REGEX'), 'TeleportCrypto.kt must validate canonical AAD tokens');
  assert.ok(
    catalogDbKt.includes('authClient.executeCancellableCall('),
    'TeleportLocalCatalogDb must route catalog sync requests through bounded cancellable HTTP helper'
  );
}


export async function testRound23DeepHardening(): Promise<void> {
  const rootDir = process.cwd();

  // 1. TelePortClientKeyring behavioral tests: canonical AAD enforcement, RAM zeroization on clearUserSession,
  //    no plaintext api_hash in DeviceStorage, and same-origin guard in fetchWithKeyringAuth
  {
    const lsMap = new Map<string, string>();
    const prevWindow = (globalThis as any).window;
    const prevLocalStorage = (globalThis as any).localStorage;
    const prevFetch = globalThis.fetch;
    try {
      const mockStorage = {
        getItem: (k: string) => (lsMap.has(k) ? lsMap.get(k)! : null),
        setItem: (k: string, v: string) => { lsMap.set(String(k), String(v)); },
        removeItem: (k: string) => { lsMap.delete(String(k)); },
      };
      (globalThis as any).localStorage = mockStorage;
      (globalThis as any).window = {
        location: { origin: 'https://tma.example.com' },
        localStorage: mockStorage,
      };
      globalThis.fetch = (async () => {
        throw new Error('fetch should not be invoked for blocked cross-origin requests');
      }) as any;

      const { TelePortClientKeyring, KEYRING_META_KEY } = await import('../../src/crypto/teleport-keyring');
      const { TelePortAdminClient } = await import('../../src/crypto/teleport-admin-client');
      const kr = new TelePortClientKeyring();
      const liveKeyBuf = new Uint8Array(32).fill(0x5a);
      const userKeyBuf = new Uint8Array(32).fill(0x7c);

      kr.setMonotonicLiveAppKey(1, liveKeyBuf);
      (kr as any).userPrivateKey = userKeyBuf;
      (kr as any).meta.user_hash = 'uh_' + 'b'.repeat(61);
      (kr as any).meta.api_id = 123456;
      (kr as any).meta.api_hash = '0123456789abcdef0123456789abcdef';
      (kr as any).initialized = true;
      (kr as any).clockSynced = true;
      kr.setSessionToken('tp1s.dummy-session-token');

      // 1a. Canonical AAD validators must reject delimiter injection via TelePortClientKeyring helpers
      await assert.rejects(
        () => kr.decryptCatalogPayload('m_603|1', 1, 'AAAA'),
        /Invalid mediaId/i,
        'decryptCatalogPayload must reject delimiter-injected mediaId'
      );
      await assert.rejects(
        () => kr.decryptSourcesPayload('m_603:0:0', 0, 0, 1, 'AAAA'),
        /Invalid mediaId/i,
        'decryptSourcesPayload must reject delimiter-injected mediaId'
      );
      await assert.rejects(
        () => kr.encryptWatchProgressPayload('m_603', 0, 0, { pos: 10 }, 'bad|profile'),
        /Invalid profileId/i,
        'encryptWatchProgressPayload must reject delimiter-injected profileId'
      );
      await assert.rejects(
        () => kr.encryptWatchlistPayload('m_603|evil', { added: true }),
        /Invalid mediaId/i,
        'encryptWatchlistPayload must reject delimiter-injected mediaId'
      );

      // 1b. Negative test: persistToHardwareStorage & admin IDB helpers must NEVER write key material or fallback blobs to localStorage (admin_idb_* / idb_fallback_*)
      await kr.persistToHardwareStorage();
      for (const [lsKey, lsVal] of lsMap.entries()) {
        assert.ok(
          !lsKey.startsWith('idb_fallback_') && !lsKey.startsWith('admin_idb_'),
          `Key material must NEVER land in localStorage under ${lsKey}`
        );
        assert.ok(
          !lsVal.includes('0123456789abcdef0123456789abcdef'),
          'Plaintext Telegram api_hash must never be written to localStorage'
        );
      }
      assert.equal(
        lsMap.has(`idb_fallback_dev_${KEYRING_META_KEY}`),
        false,
        'idb_fallback_* localStorage fallback must be completely removed'
      );

      // 1c. fetchWithKeyringAuth & fetchSignedAdminRequest must block worker-origin admin execution and cross-origin URLs
      await assert.rejects(
        () => kr.fetchWithKeyringAuth('https://attacker.example/steal'),
        /fremden Origin blockiert/i,
        'fetchWithKeyringAuth must reject cross-origin requests before attaching auth headers'
      );

      const admin = new TelePortAdminClient();
      (globalThis as any).window.TelePortKeyring = kr;
      (admin as any).unlockedAdminPrivKeyRam = new Uint8Array(32).fill(0x33);
      await assert.rejects(
        () => admin.fetchSignedAdminRequest('https://tma.example.com/api/v1/admin/users'),
        /127\.0\.0\.1/i,
        'fetchSignedAdminRequest must refuse execution when Admin-UI runs on a non-127.0.0.1 Worker origin'
      );

      // Switch to local 127.0.0.1 Admin-UI origin and verify cross-origin target protection & zero admin_idb_* localStorage writes
      (globalThis as any).window.location = {
        protocol: 'http:',
        hostname: '127.0.0.1',
        origin: 'http://127.0.0.1:4173',
      };
      admin.setWorkerApiOrigin('https://tma.example.com');
      await assert.rejects(
        () => admin.fetchSignedAdminRequest('https://attacker.example/api/v1/admin/users'),
        /fremden Origin blockiert/i,
        'fetchSignedAdminRequest must reject requests to a foreign Worker API origin'
      );
      assert.equal(await admin.hasEncryptedAdminKeyInIdb(), false);
      await admin.clearEncryptedAdminKeyFromIdb();
      for (const lsKey of lsMap.keys()) {
        assert.ok(
          !lsKey.startsWith('admin_idb_') && !lsKey.startsWith('idb_fallback_'),
          `Admin storage operations must NEVER touch localStorage (${lsKey})`
        );
      }
      admin.lockAdminKeyRam();

      // 1d. clearUserSession must zeroize userPrivateKey and liveAppKeys byte buffers in-place
      await kr.clearUserSession();
      assert.ok(liveKeyBuf.every((b) => b === 0), 'clearUserSession must zeroize liveAppKeys buffer in RAM');
      assert.ok(userKeyBuf.every((b) => b === 0), 'clearUserSession must zeroize userPrivateKey buffer in RAM');

      // 1e. pollNewDevicePairing must deterministically zeroize pendingPairPsk and roll back partial keys/meta on every approved error path
      const devKeys = await kr.ensureDeviceKeypair();
      const pollTargetUh = 'uh_' + 'c'.repeat(61);
      const runPollWithResponse = async (respObj: Record<string, unknown>, pairPskBuf: Uint8Array) => {
        (kr as any).pendingPairPsk = pairPskBuf;
        (kr as any).activeTvPairingState = {
          pairing_code: 'ZERO1234',
          qr_url: 'tp-pair:#c=ZERO1234',
          expires_at: Date.now() + 120_000,
          ttl_seconds: 120,
          device_id: devKeys.device_id,
          status: 'pending',
        };
        globalThis.fetch = (async () =>
          new Response(JSON.stringify(respObj), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })) as any;
        return kr.pollNewDevicePairing('ZERO1234');
      };

      // Case A: PAIRING_DEVICE_MISMATCH -> throws, zeroes pendingPairPsk, does NOT set status='approved'
      const pskMismatch = new Uint8Array(32).fill(0xaa);
      await assert.rejects(
        () =>
          runPollWithResponse(
            { ok: true, status: 'approved', device_id: 'dev_foreign_attacker', user_hash: pollTargetUh },
            pskMismatch
          ),
        /PAIRING_DEVICE_MISMATCH|Sicherheitsalarm/i
      );
      assert.ok(pskMismatch.every((b) => b === 0), 'PAIRING_DEVICE_MISMATCH must zeroize pendingPairPsk in-place');
      assert.equal((kr as any).pendingPairPsk, null);
      assert.notEqual((kr as any).activeTvPairingState?.status, 'approved');

      // Case B: KeyVersionRollbackError -> throws, zeroes pendingPairPsk, restores meta.user_hash & highest_seen_key_version
      (kr as any).meta.user_hash = pollTargetUh;
      (kr as any).meta.highest_seen_key_version = 5;
      const pskRollback = new Uint8Array(32).fill(0xbb);
      await assert.rejects(
        () =>
          runPollWithResponse(
            { ok: true, status: 'approved', device_id: devKeys.device_id, user_hash: pollTargetUh, current_key_version: 2 },
            pskRollback
          ),
        /Rollback|KeyVersionRollbackError|key_version/i
      );
      assert.ok(pskRollback.every((b) => b === 0), 'KeyVersionRollbackError must zeroize pendingPairPsk in-place');
      assert.equal((kr as any).pendingPairPsk, null);
      assert.equal((kr as any).meta.highest_seen_key_version, 5);

      // Case C: PAIRING_ENVELOPE_UNWRAP_FAILED with partial unwrap (valid user key envelope, invalid app keys)
      const pskPartial = new Uint8Array(32).fill(0xcc);
      const fakeUserPriv = new Uint8Array(32).fill(0x41);
      const fakeDevPsk = new Uint8Array(32).fill(0x42);
      const leafPlain = encodeWrappedUserKeyPayload({
        kind: 'leaf',
        userPrivateKey32: fakeUserPriv,
        devicePsk32: fakeDevPsk,
      });
      const validPairingUserEnv = await wrapKeyEnvelopeV2({
        plaintextKeyBytes: leafPlain,
        recipientEncPubB64u: devKeys.x25519_pub_b64u,
        activePsk32: pskPartial,
        userHash: 'uh_' + 'd'.repeat(61),
        deviceId: devKeys.device_id,
        keySlot: 'pair-user',
      });
      leafPlain.fill(0);
      (kr as any).meta.user_hash = pollTargetUh;
      (kr as any).meta.highest_seen_key_version = 3;
      await assert.rejects(
        () =>
          runPollWithResponse(
            {
              ok: true,
              status: 'approved',
              device_id: devKeys.device_id,
              user_hash: 'uh_' + 'd'.repeat(61),
              current_key_version: 1,
              pairing_wrapped_user_key_b64u: validPairingUserEnv,
              wrapped_app_keys_b64u: { '1': 'corrupted_not_valid_envelope' },
            },
            pskPartial
          ),
        /Schlüssel-Umschläge|PAIRING_ENVELOPE_UNWRAP_FAILED/i
      );
      assert.ok(pskPartial.every((b) => b === 0), 'PAIRING_ENVELOPE_UNWRAP_FAILED must zeroize pendingPairPsk in-place');
      assert.equal((kr as any).pendingPairPsk, null);
      assert.equal(kr.hasUserPrivateKey(), false, 'Partial unwrap failure must zeroize/clear userPrivateKey');
      assert.equal((kr as any).devicePsk, null, 'Partial unwrap failure must zeroize/clear devicePsk');
      assert.equal((kr as any).meta.user_hash, pollTargetUh, 'Partial unwrap failure must restore previous meta.user_hash');
      assert.equal((kr as any).meta.highest_seen_key_version, 3, 'Partial unwrap failure must restore previous highest_seen_key_version');

      // Case D: { ok: true, status: 'expired' } -> zeroes pendingPairPsk
      const pskExpired = new Uint8Array(32).fill(0xdd);
      const expiredState = await runPollWithResponse({ ok: true, status: 'expired' }, pskExpired);
      assert.equal(expiredState.status, 'expired');
      assert.ok(pskExpired.every((b) => b === 0), 'ok:true expired status must zeroize pendingPairPsk in-place');
      assert.equal((kr as any).pendingPairPsk, null);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevWindow === undefined) delete (globalThis as any).window;
      else (globalThis as any).window = prevWindow;
      if (prevLocalStorage === undefined) delete (globalThis as any).localStorage;
      else (globalThis as any).localStorage = prevLocalStorage;
    }
  }

  // 2. Service Worker Round 23 dynamic checks: 405 on POST, unsafe total_size rejected,
  //    _ivBytes zeroized on TP_UNREGISTER_STREAM, and bounded _streamMetaEpochMap (<= 256)
  {
    const swCode = fs.readFileSync(path.join(rootDir, 'public/sw.js'), 'utf8');
    const listeners = new Map<string, Function>();
    const ctx: any = {
      self: {
        addEventListener: (name: string, fn: Function) => listeners.set(name, fn),
        skipWaiting: () => Promise.resolve(),
        clients: { claim: () => Promise.resolve(), get: async () => null, matchAll: async () => [] },
        location: new URL('https://teleport.example/sw.js'),
      },
      crypto: webcrypto,
      TextEncoder,
      TextDecoder,
      Uint8Array,
      ArrayBuffer,
      BigInt,
      URL,
      Request,
      Response,
      Headers,
      ReadableStream,
      AbortController,
      Map,
      Set,
      Promise,
      Date,
      Math,
      Number,
      String,
      Object,
      Array,
      JSON,
      Error,
      setTimeout,
      clearTimeout,
      atob: (b64: string) => Buffer.from(b64, 'base64').toString('binary'),
      btoa: (bin: string) => Buffer.from(bin, 'binary').toString('base64'),
      caches: {
        open: async () => ({ match: async () => undefined, put: async () => undefined, keys: async () => [], delete: async () => false }),
        keys: async () => [],
        delete: async () => false,
      },
      fetch: async () => new Response('ok'),
      console,
    };
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    vm.runInContext(swCode, ctx);

    const onMessage = listeners.get('message')!;

    // 2a. Non-GET/HEAD on /__tp_stream/ must return 405 Method Not Allowed
    const postReq = new Request('https://teleport.example/__tp_stream/src_test', { method: 'POST' });
    const postResp: Response = await ctx.handleTeleportStreamFetch(
      { request: postReq, clientId: 'c1' },
      new URL(postReq.url)
    );
    assert.equal(postResp.status, 405, 'POST to /__tp_stream/ must return 405');
    assert.equal(postResp.headers.get('Allow'), 'GET, HEAD');

    // 2b. Unsafe integer total_size must be rejected
    let unsafeReply: any = null;
    onMessage({
      data: {
        type: 'TP_REGISTER_STREAM',
        streamId: 'src_unsafe_int',
        source: {
          source_id: 'src_unsafe_int',
          stream_enc: null,
          orig_mime_type: 'video/mp4',
          total_size: Number.MAX_SAFE_INTEGER + 100,
          chunks: [{ index: 0, offset: 0, size: 1024, uri: 'tg://-1001234567890/1' }],
        },
      },
      source: { id: 'c1' },
      ports: [{ postMessage: (m: any) => { unsafeReply = m; } }],
    });
    assert.equal(unsafeReply?.ok, false, 'Unsafe integer total_size must be rejected in normalizeStreamMeta');

    // 2c. TP_UNREGISTER_STREAM must zeroize _ivBytes in-place
    const keyB64 = Buffer.from(new Uint8Array(32).fill(0x11)).toString('base64url');
    const ivB64 = Buffer.from(new Uint8Array(16).fill(0x22)).toString('base64url');
    onMessage({
      data: {
        type: 'TP_REGISTER_STREAM',
        streamId: 'src_wipe_iv',
        source: {
          source_id: 'src_wipe_iv',
          stream_enc: 'aes-256-ctr',
          stream_key: keyB64,
          stream_iv: ivB64,
          orig_mime_type: 'video/mp4',
          total_size: 2048,
          chunks: [{ index: 0, offset: 0, size: 2048, uri: 'tg://-1001234567890/2' }],
        },
      },
      source: { id: 'c1' },
    });
    const metaRef = vm.runInContext('_streamMetaMap.get("src_wipe_iv")', ctx);
    const ivBytesRef: Uint8Array = metaRef._ivBytes;
    assert.ok(ivBytesRef && ivBytesRef.byteLength === 16 && ivBytesRef[0] === 0x22);
    onMessage({
      data: { type: 'TP_UNREGISTER_STREAM', streamId: 'src_wipe_iv' },
      source: { id: 'c1' },
    });
    assert.ok(ivBytesRef.every((b) => b === 0), 'TP_UNREGISTER_STREAM must zeroize _ivBytes in-place');
    assert.equal(metaRef.stream_key, null);
    assert.equal(metaRef._ivBytes, null);

    // 2d. _streamMetaEpochMap must stay bounded <= 256
    for (let i = 0; i < 300; i++) {
      ctx.bumpStreamMetaEpoch(`ep_${i}`);
    }
    const epochSize = vm.runInContext('_streamMetaEpochMap.size', ctx);
    assert.ok(epochSize <= 256, `Expected _streamMetaEpochMap.size <= 256, got ${epochSize}`);
  }

  // 3. Static checks for Android Round 23 hardening invariants
  const ktDir = path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app');
  const readKt = (f: string) => fs.readFileSync(path.join(ktDir, f), 'utf8');

  const vaultKt = readKt('TeleportKeystoreVault.kt');
  assert.ok(vaultKt.includes('fun zeroizeSensitiveCopies()'), 'TeleportKeystoreVault must expose zeroizeSensitiveCopies()');
  assert.ok(vaultKt.includes('MAX_VAULT_FILE_BYTES'), 'TeleportKeystoreVault must bound vault file size before readBytes()');
  assert.ok(vaultKt.includes('overwrittenKeys.forEach { Arrays.fill(it, 0.toByte()) }'), 'saveLiveAppKeys must zeroize overwritten keys');

  assert.ok(readMainActivityKtGroup().includes('snap.zeroizeSensitiveCopies()'), 'MainActivity must zeroize VaultSnapshot copies');
  assert.ok(readKt('TdLibManager.kt').includes('snap.zeroizeSensitiveCopies()'), 'TdLibManager must zeroize VaultSnapshot copies');
  assert.ok(readKt('TeleportAuthClient.kt').includes('cached.zeroizeSensitiveCopies()'), 'TeleportAuthClient must zeroize VaultSnapshot copies');

  const serverStoreKt = readKt('ServerConfigStore.kt');
  assert.ok(serverStoreKt.includes('val javaUri = URI(withScheme)'), 'ServerConfigStore must cross-check Uri against java.net.URI');
  assert.ok(serverStoreKt.includes('cleanHost.endsWith(".localhost")'), 'ServerConfigStore must block *.localhost');

  const imgCacheKt = readKt('TeleportImageCache.kt');
  assert.ok(imgCacheKt.includes('private fun isBlockedNonPublicImageHost('), 'TeleportImageCache must block private/loopback/link-local image hosts');
  assert.ok(imgCacheKt.includes('throw IOException("Blocked non-public or non-HTTPS image request host")'), 'noReferrerInterceptor must reject non-public or non-HTTPS redirects/requests');
  assert.ok(imgCacheKt.includes('MAX_WEBVIEW_META_BYTES'), 'TeleportImageCache must bound cached metadata file reads');

  const lanKt = readKt('LanQrSetupServer.kt');
  assert.ok(lanKt.includes('private val pinLock = Any()'), 'LanQrSetupServer must serialize PIN checks with pinLock');
  assert.ok(lanKt.includes('Transfer-Encoding:'), 'LanQrSetupServer must reject Transfer-Encoding headers');
  assert.ok(lanKt.includes('if (headerEndByteIdx < 0)'), 'LanQrSetupServer must reject incomplete HTTP headers');

  const dsKt = readKt('AesCtrMultiChunkDataSource.kt');
  assert.ok(dsKt.includes('java.util.Arrays.fill(ctrSkipOutBytes, 0.toByte())'), 'AesCtrMultiChunkDataSource.release() must zeroize ctrSkipOutBytes');
  assert.ok(dsKt.includes('Regex("^https://t\\\\.me/[A-Za-z0-9_]{3,64}'), 'AesCtrMultiChunkDataSource must validate bot_start_url to https://t.me/');
}

