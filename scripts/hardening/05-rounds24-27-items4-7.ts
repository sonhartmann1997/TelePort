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

export async function testRound24DeepHardening(): Promise<void> {
  const rootDir = process.cwd();

  // 1. Dynamic resolveTmdbImageUrl hardening tests (SVG XSS, private/loopback SSRF, CSS breakout, size injection, traversal)
  {
    const { resolveTmdbImageUrl } = await import('../../src/catalog/teleport-catalog-sync');
    assert.equal(resolveTmdbImageUrl('/abc123.jpg', 'w342'), 'https://image.tmdb.org/t/p/w342/abc123.jpg');
    assert.equal(
      resolveTmdbImageUrl('https://image.tmdb.org/t/p/original/xyz987.jpg', 'w500'),
      'https://image.tmdb.org/t/p/w500/xyz987.jpg'
    );
    assert.equal(
      resolveTmdbImageUrl('https://m.media-amazon.com/images/M/poster.jpg', 'w342'),
      'https://m.media-amazon.com/images/M/poster.jpg'
    );
    assert.equal(
      resolveTmdbImageUrl('data:image/png;base64,iVBORw0KGgo=', 'w342'),
      'data:image/png;base64,iVBORw0KGgo='
    );
    assert.equal(
      resolveTmdbImageUrl('/abc123.jpg', 'w342" onclick=alert(1)'),
      'https://image.tmdb.org/t/p/w342/abc123.jpg',
      'Invalid size parameter must fall back to safe w342'
    );

    const rejectedUrls = [
      'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      'data:image/svg+xml,<svg onload=alert(1)>',
      'https://m.media-amazon.com/a.jpg");background:url(x)',
      '/abc.jpg" onclick=alert(1)',
      'https://127.0.0.1/a.jpg',
      'https://localhost/a.jpg',
      'https://169.254.169.254/latest/meta-data',
      'https://192.168.1.1/a.jpg',
      'https://10.0.0.1/a.jpg',
      'https://172.16.0.1/a.jpg',
      'https://[::1]/a.jpg',
      'https://router.local/a.jpg',
      'https://user:pass@example.com/a.jpg',
      'https://example.com:8443/a.jpg',
      '../etc/passwd',
      '/abc.jpg?foo=1',
      '/abc.jpg#frag',
    ];
    for (const bad of rejectedUrls) {
      assert.equal(
        resolveTmdbImageUrl(bad, 'w342'),
        '',
        `resolveTmdbImageUrl must reject unsafe URL/path: ${bad}`
      );
    }
  }

  // 2. Static Web/TMA & Vault checks (08c, 08d, 08e, 08f, tma-vault.ts)
  {
    const c08 = readWorkerModuleGroup('08c', rootDir);
    assert.ok(c08.includes('function isBlockedPrivateOrLocalImageHostClient('), '08c must block private/local image hosts');
    assert.ok(c08.includes('function normalizeSafePublicHttpsImageUrlClient('), '08c must normalize & validate public HTTPS image URLs');
    assert.ok(
      c08.includes('data:image\\\\/(?:png|jpe?g|webp|gif|avif);base64,'),
      '08c must restrict data:image URIs to raster base64 formats (blocking SVG)'
    );

    const d08 = readWorkerModuleGroup('08d', rootDir);
    const e08 = readWorkerModuleGroup('08e', rootDir);
    const f08 = readWorkerModuleGroup('08f', rootDir);
    assert.ok(d08.includes('function getYoutubeEmbedTargetOriginClient('), '08d must resolve exact YouTube embed origin');
    assert.ok(!/contentWindow\.postMessage\([^;\n]+,\s*["']\*["']\)/.test(d08), '08d must not use wildcard targetOrigin in YouTube postMessage');
    assert.ok(!/contentWindow\.postMessage\([^;\n]+,\s*["']\*["']\)/.test(e08), '08e must not use wildcard targetOrigin in YouTube postMessage');
    assert.ok(e08.includes('getYoutubeEmbedTargetOriginClient('), '08e must use exact YouTube embed origin');
    assert.ok(d08.includes('toSafeCssUrlTokenClient('), '08d must sanitize CSS url() tokens');
    assert.ok(f08.includes('toSafeCssUrlTokenClient('), '08f must sanitize detail modal CSS url() tokens');

    const vaultSrc = fs.readFileSync(path.join(rootDir, 'src/mtproto/tma-vault.ts'), 'utf8');
    assert.ok(
      !vaultSrc.includes('escapeHtml(existingCustom.custom_tg_api_hash)'),
      'tma-vault promptCustomTgApiCredentialsModal must not prefill custom_tg_api_hash into DOM value'
    );
    assert.ok(
      !vaultSrc.includes('escapeHtml(customCreds.custom_tg_api_hash)'),
      'tma-vault runInteractiveMtprotoLoginDialog must not prefill custom_tg_api_hash into DOM value'
    );
    assert.ok(
      vaultSrc.includes('if (hashInp) hashInp.value = "";') &&
        vaultSrc.includes('input[type="password"], #tpLoginByoApiHashInp, #tpLogin2faInp'),
      'tma-vault modals must scrub hashInp and password/2FA inputs on cleanup'
    );
  }

  // 3. Worker Telegram Bot API fetch timeouts & bot-token redaction (static + VM dynamic test)
  {
    const core09 = readWorkerModuleGroup('09-0', rootDir);
    const guards091 = fs.readFileSync(path.join(rootDir, 'worker-modules/09-1-teleport-v14-guards.js'), 'utf8');
    assert.ok(core09.includes('function tpV1TimeoutSignal('), '09-0 must define tpV1TimeoutSignal');
    assert.ok(core09.includes('function tpV1RedactBotToken('), '09-0 must define tpV1RedactBotToken');
    assert.ok(core09.includes('signal: tpV1TimeoutSignal(6000)'), '09-0 getMe must set timeout signal');
    assert.ok(guards091.includes('signal: tpV1TimeoutSignal(12000)'), '09-1 copyMessage must set timeout signal');
    assert.ok(guards091.includes('signal: tpV1TimeoutSignal(6000)'), '09-1 deleteMessages must set timeout signal');
    assert.ok(
      guards091.includes('tpV1RedactBotToken('),
      '09-1 Telegram delivery errors must redact bot token from error details'
    );

    const fnStart = core09.indexOf('function tpV1RedactBotToken(');
    const fnEnd = core09.indexOf('\nasync function tpV1ResolveActiveBotUsername(', fnStart);
    assert.ok(fnStart > 0 && fnEnd > fnStart, 'Must locate tpV1RedactBotToken in 09-0');
    const vmCtx: Record<string, any> = {};
    vm.createContext(vmCtx);
    vm.runInContext(core09.slice(fnStart, fnEnd), vmCtx);
    const fakeToken = ['987654321', 'AAHfakeSecretBotTokenValue1234567890'].join(':');
    const leaked = `request to https://api.telegram.org/bot${fakeToken}/copyMessage failed`;
    const redacted = vmCtx.tpV1RedactBotToken(leaked, fakeToken);
    assert.ok(!redacted.includes(fakeToken), 'tpV1RedactBotToken must strip exact bot token');
    assert.ok(redacted.includes('<REDACTED>'), 'tpV1RedactBotToken must insert redaction marker');
    const regexRedacted = vmCtx.tpV1RedactBotToken(`timeout on https://api.telegram.org/bot${fakeToken}/getMe`, '');
    assert.ok(!regexRedacted.includes(fakeToken), 'tpV1RedactBotToken must strip bot token pattern even without explicit token arg');
  }

  // 4. Android Kotlin Round 24 hardening checks (zeroization, HTML Content-Type, embedded resolveTmdbImageUrl, dialog hygiene)
  {
    const ktDir = path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app');
    const readKt = (f: string) => fs.readFileSync(path.join(ktDir, f), 'utf8');

    const cryptoKt = readKt('TeleportCrypto.kt');
    assert.ok(cryptoKt.includes('Arrays.fill(buffer, 0.toByte())'), 'TeleportCrypto must zeroize deflate/inflate buffers');
    assert.ok(cryptoKt.includes('Arrays.fill(deflated, 0.toByte())'), 'TeleportCrypto must zeroize deflated temp buffer');
    assert.ok(cryptoKt.includes('Arrays.fill(plaintextBytes, 0.toByte())'), 'TeleportCrypto encryptGcmEnvelope must zeroize plaintextBytes');
    assert.ok(cryptoKt.includes('Arrays.fill(bytes, 0.toByte())'), 'TeleportCrypto decryptGcmEnvelope must zeroize decrypted bytes');
    assert.ok(cryptoKt.includes('ikm?.let { Arrays.fill(it, 0.toByte()) }'), 'TeleportCrypto wrapKeyX25519 must zeroize ephPriv/ikm even on early throw');
    assert.ok(cryptoKt.includes('hkdfBytes?.let { Arrays.fill(it, 0.toByte()) }'), 'TeleportCrypto computeSasCode must zeroize hkdfBytes');
    assert.ok(cryptoKt.includes('Arrays.fill(decryptedAligned, 0.toByte())'), 'TeleportCrypto decryptCtrFromAlignedOffset must zeroize decryptedAligned');

    const dbKt = readKt('TeleportLocalCatalogDb.kt');
    assert.ok(
      dbKt.includes('currentKeys.values.forEach { Arrays.fill(it, 0.toByte()) }'),
      'TeleportLocalCatalogDb.ensureKeyVersionsAvailable must zeroize decrypted Live-App-Key copies'
    );

    const uploaderKt = readKt('TdLibSinglePassUploader.kt');
    assert.ok(
      uploaderKt.includes('if (!handedOff) {\n                    decryptedPriv32?.let { Arrays.fill(it, 0.toByte()) }'),
      'AdminLocalPassphraseVault.unlockWithPassphrase must zeroize decryptedPriv32 on failure'
    );
    assert.ok(
      uploaderKt.includes('wrapKey?.let { Arrays.fill(it, 0.toByte()) }'),
      'AdminLocalPassphraseVault.provisionAdminKeyWithPassphrase must zeroize privBytes/wrapKey on early throw'
    );

    const offlineKt = readKt('TeleportOfflineShellManager.kt');
    assert.ok(
      offlineKt.includes('val isHtmlResponse = respContentType == "text/html" || respContentType == "application/xhtml+xml"'),
      'TeleportOfflineShellManager must verify HTML Content-Type before mirroring main-frame shell'
    );
    const jsStart = offlineKt.indexOf('  function resolveTmdbImageUrl(raw, size) {');
    const jsEnd = offlineKt.indexOf('  var lastFocusedElement = null;');
    const vmCtx: Record<string, any> = {};
    vm.createContext(vmCtx);
    vm.runInContext(offlineKt.slice(jsStart, jsEnd), vmCtx);
    assert.equal(vmCtx.resolveTmdbImageUrl('/ok_poster.jpg', 'w342" x'), 'https://image.tmdb.org/t/p/w342/ok_poster.jpg');
    assert.equal(vmCtx.resolveTmdbImageUrl('../secret.jpg', 'w342'), '');
    assert.equal(vmCtx.resolveTmdbImageUrl('/abc.jpg?x=1', 'w342'), '');

    const loginDlgKt = readKt('TdLibLoginDialog.kt');
    assert.ok(loginDlgKt.includes('private fun clearSensitiveInputs()'), 'TdLibLoginDialog must define clearSensitiveInputs()');
    assert.ok(loginDlgKt.includes('clearSensitiveInputs()'), 'TdLibLoginDialog cleanupScope must clear sensitive EditTexts');
    assert.ok(
      loginDlgKt.includes('val passwordInput = primaryEditText.text?.toString().orEmpty()\n                    primaryEditText.setText("")'),
      'TdLibLoginDialog must clear 2FA password EditText on submit'
    );
  }
}


export async function testRound25DeepHardening(): Promise<void> {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

  // 1. Dynamic WebCrypto behavioral & caller-buffer immutability checks
  {
    const masterKey = hexToBytes('00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff');
    const masterKeySnapshot = Array.from(masterKey);
    const plainBytes = new TextEncoder().encode('TelePort-V1-Round25-Zeroize-Check');
    const plainBytesSnapshot = Array.from(plainBytes);
    const aad = 'v1|media_catalog|m_12345|kv1';

    const envFromBytes = await encryptGcmEnvelope(masterKey, plainBytes, aad);
    assert.deepEqual(Array.from(masterKey), masterKeySnapshot, 'encryptGcmEnvelope must not mutate caller Uint8Array key');
    assert.deepEqual(Array.from(plainBytes), plainBytesSnapshot, 'encryptGcmEnvelope must not mutate caller Uint8Array plaintext');
    assert.equal(await decryptGcmEnvelopeUtf8(masterKey, envFromBytes, aad), 'TelePort-V1-Round25-Zeroize-Check');
    assert.deepEqual(Array.from(masterKey), masterKeySnapshot, 'decryptGcmEnvelopeUtf8 must not mutate caller Uint8Array key');

    const envFromStrings = await encryptGcmEnvelope(bytesToBase64Url(masterKey), 'string-secret-payload', aad);
    assert.equal(await decryptGcmEnvelopeUtf8(bytesToBase64Url(masterKey), envFromStrings, aad), 'string-secret-payload');

    // Unaligned CTR offset (19 % 16 = 3) with Uint8Array key & input
    const iv = hexToBytes('10203040506070800000000000000000');
    const ctrCipher = await xcryptCtrChunkAtOffset(masterKey, iv, plainBytes, 19);
    const ctrDec = await xcryptCtrChunkAtOffset(masterKey, iv, ctrCipher, 19);
    assert.deepEqual(Array.from(ctrDec), plainBytesSnapshot, 'Unaligned CTR round-trip must succeed');
    assert.deepEqual(Array.from(masterKey), masterKeySnapshot, 'xcryptCtrChunkAtOffset must not mutate caller Uint8Array key');
    assert.deepEqual(Array.from(plainBytes), plainBytesSnapshot, 'xcryptCtrChunkAtOffset must not mutate caller chunkBytes');

    // Ed25519 / X25519 helpers with both Uint8Array and string private keys
    const ed = generateEd25519Keypair();
    const edPrivCopy = Array.from(ed.privateKeyBytes);
    assert.deepEqual(Array.from(deriveEd25519PublicKey(ed.privateKeyBytes)), Array.from(ed.publicKeyBytes));
    assert.deepEqual(Array.from(deriveEd25519PublicKey(ed.privateKeyB64u)), Array.from(ed.publicKeyBytes));
    const sig1 = ed25519Sign(ed.privateKeyBytes, 'round25-msg');
    const sig2 = ed25519Sign(ed.privateKeyB64u, 'round25-msg');
    assert.equal(sig1, sig2);
    assert.equal(ed25519Verify(ed.publicKeyBytes, 'round25-msg', sig1), true);
    assert.deepEqual(Array.from(ed.privateKeyBytes), edPrivCopy, 'Ed25519 helpers must not mutate caller Uint8Array privateKey');

    const xDev = generateX25519Keypair();
    const xPhone = generateX25519Keypair();
    const xDevPrivCopy = Array.from(xDev.privateKeyBytes);
    assert.deepEqual(Array.from(deriveX25519PublicKey(xDev.privateKeyBytes)), Array.from(xDev.publicKeyBytes));
    assert.deepEqual(Array.from(deriveX25519PublicKey(xDev.privateKeyB64u)), Array.from(xDev.publicKeyBytes));
    const sasDev = await derivePairingSasCode({
      myEncPrivKey: xDev.privateKeyBytes,
      peerEncPubKey: xPhone.publicKeyBytes,
      pairingCode: 'ABCD2345',
      deviceEncPubB64u: xDev.publicKeyB64u,
      phoneEncPubB64u: xPhone.publicKeyB64u,
    });
    const sasPhone = await derivePairingSasCode({
      myEncPrivKey: xPhone.privateKeyB64u,
      peerEncPubKey: xDev.publicKeyB64u,
      pairingCode: 'abcd2345',
      deviceEncPubB64u: xDev.publicKeyB64u,
      phoneEncPubB64u: xPhone.publicKeyB64u,
    });
    assert.equal(sasDev.length, 5);
    assert.equal(sasDev, sasPhone);
    assert.deepEqual(Array.from(xDev.privateKeyBytes), xDevPrivCopy, 'X25519/SAS helpers must not mutate caller Uint8Array privateKey');
  }

  // 2. Dynamic Worker bot-token redaction test (synthetic token built dynamically)
  {
    const tgEngineJs = readWorkerModuleGroup('03', rootDir);
    const fnStart = tgEngineJs.indexOf('function redactTelegramBotTokens(');
    const fnEnd = tgEngineJs.indexOf('function isGroupOrChannelChatId(', fnStart);
    assert.ok(fnStart > 0 && fnEnd > fnStart, '03-telegram-kv-engine.js must define redactTelegramBotTokens');
    const vmCtx: Record<string, any> = {};
    vm.createContext(vmCtx);
    vm.runInContext(tgEngineJs.slice(fnStart, fnEnd), vmCtx);

    const syntheticTok = ['987654321', 'AAH' + 'AbCdEfGhIjKlMnOpQrStUvWxYz012345'].join(':');
    const leakedErr = `Fetch failed for https://api.telegram.org/bot${syntheticTok}/copyMessages (raw ${syntheticTok})`;
    const scrubbed = vmCtx.redactTelegramBotTokens(leakedErr, syntheticTok);
    assert.ok(!scrubbed.includes(syntheticTok), 'redactTelegramBotTokens must strip explicit bot token');
    assert.ok(!scrubbed.includes('987654321:'), 'redactTelegramBotTokens must strip token prefix');

    const scrubbedNoExplicit = vmCtx.redactTelegramBotTokens(leakedErr);
    assert.ok(!scrubbedNoExplicit.includes(syntheticTok), 'redactTelegramBotTokens must regex-scrub bot tokens even without explicitToken');
    assert.ok(scrubbedNoExplicit.includes('bot<REDACTED>'), 'URL bot<token> pattern must become bot<REDACTED>');

    assert.ok(
      tgEngineJs.includes('redactTelegramBotTokens(sent.error || sent.description, job.customBotToken)'),
      'Anti-spam queue error must be redacted'
    );
    assert.ok(
      tgEngineJs.includes('redactTelegramBotTokens(err?.message || "copyMessages Netzwerkfehler", activeToken)'),
      'copyMessagesBatch catch error must be redacted'
    );

    const webhookJs = readWorkerModuleGroup('07', rootDir);
    assert.ok(
      webhookJs.includes('redactTelegramBotTokens(err?.message || "Netzwerkfehler")'),
      'Webhook forwardMessage catch error must be redacted'
    );
  }

  // 3. Static Web keyring & crypto memory hygiene invariants
  {
    const cryptoTs = fs.readFileSync(path.join(rootDir, 'src/crypto/teleport-crypto.ts'), 'utf8');
    assert.ok(cryptoTs.includes('if (shouldZeroPlainCopy && plainBytes) plainBytes.fill(0);'), 'encryptGcmEnvelope must zeroize string plaintext copy');
    assert.ok(cryptoTs.includes('if (deflated) deflated.fill(0);'), 'encryptGcmEnvelope must zeroize deflated buffer');
    assert.ok(cryptoTs.includes('if (padded) padded.fill(0);'), 'GCM encrypt/decrypt must zeroize padded buffers');
    assert.ok(cryptoTs.includes('if (alignedInputCopy) alignedInputCopy.fill(0);'), 'xcryptCtrChunkAtOffset must zeroize alignedInputCopy');
    assert.ok(cryptoTs.includes('if (processedBytesToZero) processedBytesToZero.fill(0);'), 'xcryptCtrChunkAtOffset must zeroize processedBytesToZero');
    assert.ok(cryptoTs.includes('if (hkdfBytes) hkdfBytes.fill(0);'), 'derivePairingSasCode must zeroize hkdfBytes');

    const keyringTs = fs.readFileSync(path.join(rootDir, 'src/crypto/teleport-keyring.ts'), 'utf8');
    assert.ok(
      keyringTs.includes("if (legacySess && legacySess.startsWith('tp1s.')) {\n        localStorage.removeItem('tma_session_token');"),
      'clearUserSession must clear legacy tp1s session token from localStorage'
    );
    assert.ok(
      keyringTs.includes('edPriv?.fill(0);\n        xPriv?.fill(0);') ||
        keyringTs.includes('edPriv.fill(0);\n        xPriv.fill(0);'),
      'ensureDeviceKeypair must zeroize transient Ed25519/X25519 privateKeyBytes'
    );
  }

  // 4. Static Android SAF URI, JS-bridge bounds, key & TDLib snapshot zeroization invariants
  {
    const ktDir = path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app');
    const readKt = (f: string) => fs.readFileSync(path.join(ktDir, f), 'utf8');

    const mainKt = readMainActivityKtGroup(rootDir);
    assert.ok(
      mainKt.includes('!parsedSafUri.scheme.equals("content", ignoreCase = true)'),
      'MainActivity.startModeASafUpload must strictly enforce content:// SAF URIs'
    );
    assert.ok(
      mainKt.includes('payload.length > 256 * 1024'),
      'MainActivity.playSource must bound JS-bridge payload size'
    );
    assert.ok(
      mainKt.includes('rawSpec.length > 256 * 1024'),
      'MainActivity upload bridge methods must bound rawSpec size'
    );
    assert.ok(
      mainKt.includes('id.contains("..")'),
      'MainActivity must reject path traversal characters in upload jobId'
    );

    const uploaderKt = readKt('TdLibSinglePassUploader.kt');
    assert.ok(
      uploaderKt.includes('private fun requireContentSafUri(uri: Uri)'),
      'TdLibSinglePassUploader must enforce content:// SAF URIs before openFileDescriptor'
    );
    assert.ok(
      uploaderKt.includes('candidate.parentFile != baseDir'),
      'checkpointFileForJob must enforce canonical parent directory containment'
    );
    assert.ok(
      uploaderKt.includes('refreshedKeys.values.forEach { Arrays.fill(it, 0.toByte()) }'),
      'TdLibSinglePassUploader must zeroize refreshed Live-App-Key map copies'
    );

    const authKt = readKt('TeleportAuthClient.kt');
    assert.ok(
      authKt.includes('unwrapped.values.forEach { Arrays.fill(it, 0.toByte()) }'),
      'TeleportAuthClient.unwrapAppKeysMap must zeroize unwrapped keys on error'
    );
    assert.ok(
      authKt.includes('var unwrappedHandedOff = false'),
      'TeleportAuthClient.refreshStaleKeyEnvelopes must zeroize unwrapped keys if not handed off'
    );
    assert.ok(
      authKt.includes('refreshed.values.forEach { Arrays.fill(it, 0.toByte()) }'),
      'TeleportAuthClient.executeAuthenticatedRequestWithAutoRetry must zeroize refreshed key copies'
    );

    const dbKt = readKt('TeleportLocalCatalogDb.kt');
    assert.ok(
      dbKt.includes('refreshed.values.forEach { Arrays.fill(it, 0.toByte()) }'),
      'TeleportLocalCatalogDb.ensureKeyVersionsAvailable must zeroize refreshed key copies'
    );

    const tdKt = readKt('TdLibManager.kt');
    assert.ok(tdKt.includes('import java.util.Arrays'), 'TdLibManager must import java.util.Arrays');
    assert.ok(tdKt.includes('Arrays.fill(bytes, 0.toByte())'), 'TdLibManager.saveEncryptedAuthSnapshot must zeroize binlog bytes');
    assert.ok(tdKt.includes('Arrays.fill(zipBytes, 0.toByte())'), 'TdLibManager.saveEncryptedAuthSnapshot must zeroize zipBytes');
    assert.ok(
      tdKt.includes('authSnapshotFile.length() in 1L..maxEncryptedSnapshotBytes'),
      'TdLibManager.recoverFromBrokenDatabaseAndRestart must bound encrypted snapshot file size before readBytes'
    );
    assert.ok(tdKt.includes('Arrays.fill(copyBuf, 0.toByte())'), 'TdLibManager recovery must zeroize copyBuf');
    assert.ok(tdKt.includes('snapshotBytes?.let { Arrays.fill(it, 0.toByte()) }'), 'TdLibManager recovery must zeroize snapshotBytes');
  }
}


export async function testRound26DeepHardening(): Promise<void> {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

  // 1. Dynamic Service Worker hardening checks (origin guard, streamId validation, 4096-chunk cap, tight CTR slice)
  {
    const swSrc = fs.readFileSync(path.join(rootDir, 'public/sw.js'), 'utf8');
    const listeners: Record<string, ((ev: any) => void)[]> = {};
    const swCtx: Record<string, any> = {
      self: {
        location: { origin: 'https://teleport.example' },
        registration: { active: true },
        skipWaiting: () => {},
        clients: { claim: async () => {}, get: async () => null, matchAll: async () => [] },
        addEventListener: (type: string, fn: (ev: any) => void) => {
          (listeners[type] ||= []).push(fn);
        },
      },
      caches: {
        open: async () => ({ addAll: async () => {}, match: async () => null, put: async () => {}, keys: async () => [] }),
        keys: async () => [],
        delete: async () => true,
      },
      crypto: webcrypto,
      atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
      btoa: (s: string) => Buffer.from(s, 'binary').toString('base64'),
      Uint8Array,
      ArrayBuffer,
      BigInt,
      Map,
      Set,
      Promise,
      Error,
      RangeError,
      DOMException,
      URL,
      Request,
      Response,
      AbortController,
      ReadableStream,
      setTimeout,
      clearTimeout,
      Number,
      String,
      Object,
      Array,
      Math,
      Date,
      parseInt,
    };
    vm.createContext(swCtx);
    vm.runInContext(swSrc, swCtx);

    // Verify golden vector self-test still passes with zeroization
    const gvRes = await swCtx.verifyAes256CtrGoldenVectorSw();
    assert.equal(gvRes.ok, true, 'SW golden vector self-test must pass');

    // Verify decryptAes256CtrAlignedSlice returns a tightly-sized standalone ArrayBuffer when intraBlockSkip > 0
    const keyBytes = hexToBytes('603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4');
    const ivBytes = hexToBytes('6bc1bee22e409f96e93d7e1172cb172a');
    const cryptoKey = await webcrypto.subtle.importKey('raw', keyBytes, { name: 'AES-CTR' }, false, ['decrypt']);
    const paddedCipher = new Uint8Array(7 + 9);
    paddedCipher.set(hexToBytes('6843071f2e72e3d5c9'), 7);
    const slicedPlain: Uint8Array = await swCtx.decryptAes256CtrAlignedSlice(cryptoKey, ivBytes, paddedCipher, 209715207, 9);
    assert.equal(slicedPlain.byteLength, 9);
    assert.equal(slicedPlain.buffer.byteLength, 9, 'Sliced CTR output must not retain skipped alignment bytes in underlying ArrayBuffer');
    assert.equal(Buffer.from(slicedPlain).toString('utf8'), 'TELEPORT1');

    // Verify normalizeStreamMeta rejects > 4096 chunks
    const tooManyChunks = Array.from({ length: 4097 }, (_, idx) => ({ uri: `tg://-1001/${idx + 1}`, size: 16, offset: idx * 16 }));
    assert.throws(
      () => swCtx.normalizeStreamMeta({ source_id: 'src_huge', stream_enc: null, total_size: 4097 * 16, chunks: tooManyChunks }),
      /4096/,
      'SW normalizeStreamMeta must cap chunks[] at 4096'
    );

    // Verify message listener rejects cross-origin messages and path-traversal streamIds
    const msgHandler = listeners.message?.[0];
    assert.ok(typeof msgHandler === 'function', 'SW must register a message listener');

    let crossOriginReplies = 0;
    msgHandler({
      origin: 'https://evil.example',
      data: {
        type: 'TP_REGISTER_STREAM',
        streamId: 'src_cross_origin',
        source: { source_id: 'src_cross_origin', stream_enc: null, total_size: 16, chunks: [{ uri: 'tg://-1001/1', size: 16, offset: 0 }] },
      },
      ports: [{ postMessage: () => { crossOriginReplies++; } }],
    });
    assert.equal(crossOriginReplies, 0, 'SW must ignore cross-origin postMessage');

    let badIdReply: any = null;
    msgHandler({
      origin: 'https://teleport.example',
      data: {
        type: 'TP_REGISTER_STREAM',
        streamId: '../escape',
        source: { source_id: '../escape', stream_enc: null, total_size: 16, chunks: [{ uri: 'tg://-1001/1', size: 16, offset: 0 }] },
      },
      ports: [{ postMessage: (msg: any) => { badIdReply = msg; } }],
    });
    assert.equal(badIdReply?.ok, false, 'SW must reject streamId containing path traversal characters');
  }

  // 2. Static TMA Vault memory-hygiene & SW chunk-range validation invariants
  {
    const vaultTs = fs.readFileSync(path.join(rootDir, 'src/mtproto/tma-vault.ts'), 'utf8');
    assert.ok(vaultTs.includes('rand.fill(0);'), 'getOrCreateStableEmergencySeed must zeroize rand buffer');
    assert.ok(vaultTs.includes('if (seedBytes) seedBytes.fill(0);'), 'deriveLegacySeedEmergencyAesKey must zeroize seedBytes');
    assert.ok(vaultTs.includes('if (hashView) hashView.fill(0);'), 'deriveLegacySeedEmergencyAesKey must zeroize SHA-256 hashView');
    assert.ok(vaultTs.includes('plain.fill(0);'), 'tma-vault encryption helpers must zeroize plaintext api_hash buffers');
    assert.ok(vaultTs.includes('plainView.fill(0);'), 'tma-vault decryption helpers must zeroize decrypted api_hash buffers');
    assert.ok(
      vaultTs.includes('reqByteLength > 4 * 1024 * 1024'),
      'bindServiceWorkerStreamBridge must enforce 4 MB max byteLength on TP_FETCH_CHUNK_RANGE'
    );
  }

  // 3. Static Android LanQrSetupServer, TeleportKeystoreVault & AesCtrMultiChunkDataSource invariants
  {
    const ktDir = path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app');
    const readKt = (f: string) => fs.readFileSync(path.join(ktDir, f), 'utf8');

    const lanKt = readKt('LanQrSetupServer.kt');
    assert.ok(lanKt.includes('if (a.isEmpty() || b.isEmpty()) return false'), 'LanQrSetupServer.constantTimeEquals must reject empty secrets');
    assert.ok(lanKt.includes('sessionToken = ""\n        pinCode = ""'), 'LanQrSetupServer.stop() must clear sessionToken and pinCode');
    assert.ok(lanKt.includes('if (!hostAllowed)'), 'LanQrSetupServer must validate Host header against bound LAN IP:port');
    assert.ok(lanKt.includes('if (secFetchSiteHeader == "cross-site")'), 'LanQrSetupServer must reject cross-site POST /submit');
    assert.ok(lanKt.includes('if (!originAllowed)'), 'LanQrSetupServer must validate Origin header on POST /submit');
    assert.ok(lanKt.includes('Arrays.fill(chunk, 0.toByte())'), 'LanQrSetupServer must zeroize request chunk buffer');
    assert.ok(lanKt.includes('Arrays.fill(bytes, 0.toByte())'), 'LanQrSetupServer.generateHexToken must zeroize entropy bytes');

    const kvKt = readKt('TeleportKeystoreVault.kt');
    assert.ok(
      kvKt.includes('newlyCopiedKeys.forEach { Arrays.fill(it, 0.toByte()) }'),
      'TeleportKeystoreVault must zeroize newly copied keys if persistSnapshotLocked throws'
    );
    assert.ok(
      kvKt.includes('fresh.zeroizeSensitiveCopies()'),
      'TeleportKeystoreVault.loadFromDiskOrCreateNewLocked must zeroize fresh keypair if persist fails'
    );
    assert.ok(
      kvKt.includes('if (kv < 1) continue'),
      'TeleportKeystoreVault.parseSnapshotJson must ignore non-positive key_version entries'
    );
    assert.ok(
      kvKt.includes('edPriv?.let { Arrays.fill(it, 0.toByte()) }'),
      'TeleportKeystoreVault.parseSnapshotJson must zeroize partially decoded keys on error'
    );

    const dsKt = readKt('AesCtrMultiChunkDataSource.kt');
    assert.ok(
      dsKt.includes('require(chunksArr.length() in 1..4096)'),
      'AesCtrMultiChunkDataSource.parseSingleSourceObject must bound chunks[] count to 4096'
    );
    assert.ok(
      dsKt.includes('require(chunk.size <= Long.MAX_VALUE - expectedOffset)'),
      'AesCtrMultiChunkDataSource.parseSingleSourceObject must prevent 64-bit offset overflow'
    );
    assert.ok(
      dsKt.includes('streamKey?.let { java.util.Arrays.fill(it, 0.toByte()) }'),
      'AesCtrMultiChunkDataSource.parseSingleSourceObject must zeroize streamKey/streamIv on parse error'
    );

    const cryptoKt = readKt('TeleportCrypto.kt');
    assert.ok(
      cryptoKt.includes('inflater.setInput(byteArrayOf(0))') &&
        cryptoKt.includes('Trailing bytes after raw-deflate stream'),
      'TeleportCrypto.inflateRaw must include Fire OS 6 dummy-byte EOF fallback and trailing-byte check'
    );

    const uploaderKt = readKt('TdLibSinglePassUploader.kt');
    assert.ok(
      uploaderKt.includes('pbkdf2HmacSha256Fallback32') &&
        uploaderKt.includes('newSoftwareAesGcmCipher()'),
      'TdLibSinglePassUploader must provide API 24/25 PBKDF2-HMAC-SHA256 fallback and Conscrypt AES-GCM guard'
    );

    const playerKt = readKt('PlayerActivity.kt');
    assert.ok(
      playerKt.includes('WindowManager.LayoutParams.FLAG_SECURE'),
      'PlayerActivity must set FLAG_SECURE on its window'
    );

    const pkgJson = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'));
    assert.equal(
      pkgJson.dependencies['@mtkruto/browser'],
      '0.224.0',
      'package.json must pin @mtkruto/browser to exact version 0.224.0'
    );
  }
}


export async function testRound27TmaIosErrorAndSecurityHardening(): Promise<void> {
  const rootDir = process.cwd();
  const { translateDeviceErrorToGerman } = await import('../../src/crypto/teleport-keyring');
  const vault = await import('../../src/mtproto/tma-vault');

  // 1. All 4 new Worker error codes yield actionable German hints in keyring + tma-vault + 08e
  const requiredErrorCodes = [
    'D1_DAILY_WRITE_LIMIT_EXCEEDED',
    'PROTECT_CONTENT_ENABLED',
    'BOT_MISSING_CHANNEL_ADMIN',
    'BOT_CHAT_NOT_STARTED',
  ] as const;

  for (const code of requiredErrorCodes) {
    assert.equal(
      vault.extractKnownWorkerErrorCode({ error: code }),
      code,
      `extractKnownWorkerErrorCode must detect ${code} from object`
    );
    assert.equal(
      vault.extractKnownWorkerErrorCode(new Error(`Worker Fehler: ${code}`)),
      code,
      `extractKnownWorkerErrorCode must detect ${code} from Error`
    );
    const vaultMsg = vault.formatTelePortWorkerErrorMessage({ error: code });
    const keyringMsg = translateDeviceErrorToGerman(code);
    assert.ok(
      vaultMsg.length >= 35 && !vaultMsg.startsWith(code),
      `tma-vault must translate ${code} into actionable German hint (got: ${vaultMsg})`
    );
    assert.ok(
      keyringMsg.length >= 35 && !keyringMsg.startsWith(code),
      `teleport-keyring must translate ${code} into actionable German hint (got: ${keyringMsg})`
    );
  }

  const mod08e = readWorkerModuleGroup('08e', rootDir);
  for (const code of requiredErrorCodes) {
    assert.ok(mod08e.includes(code), `08e-tma-js-detail-trailer.js must explicitly handle ${code}`);
  }
  assert.ok(
    mod08e.includes('preKnownWorkerErrCode') &&
      mod08e.includes('formatTelePortWorkerErrorClient') &&
      mod08e.indexOf('preKnownWorkerErrCode') < mod08e.indexOf('const isHtmlError'),
    '08e apiFetchJson must intercept known Worker error codes before generic 5xx/HTML fallback'
  );

  // 2. iOS Safari/TMA: SecureStorage failure -> DeviceStorage encrypted fallback + ITP eviction recovery + clean wipe
  const prevLocalStorage = (globalThis as any).localStorage;
  const prevWindow = (globalThis as any).window;
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const lsMap = new Map<string, string>();
  const devStore = new Map<string, string>();

  (globalThis as any).localStorage = {
    getItem: (k: string) => (lsMap.has(k) ? lsMap.get(k)! : null),
    setItem: (k: string, v: string) => {
      lsMap.set(k, String(v));
    },
    removeItem: (k: string) => {
      lsMap.delete(k);
    },
    clear: () => lsMap.clear(),
  };
  if (!globalThis.crypto) {
    (globalThis as any).crypto = webcrypto;
  }

  try {
    (globalThis as any).window = {
      dispatchEvent: () => true,
      Telegram: {
        WebApp: {
          platform: 'ios',
          isVersionAtLeast: (v: string) => v === '9.0',
          SecureStorage: {
            setItem: (_k: string, _val: string, cb: (err: any) => void) => cb(new Error('SecureStorage unavailable')),
            getItem: (_k: string, cb: (err: any, res?: string) => void) => cb(new Error('SecureStorage unavailable')),
            removeItem: (_k: string, cb: () => void) => cb(),
          },
          DeviceStorage: {
            setItem: (k: string, val: string, cb: (err: any) => void) => {
              devStore.set(k, val);
              cb(null);
            },
            getItem: (k: string, cb: (err: any, res?: string) => void) => {
              cb(null, devStore.get(k));
            },
            removeItem: (k: string, cb: () => void) => {
              devStore.delete(k);
              cb();
            },
          },
        },
      },
    };

    const apiId = 29876543;
    const apiHash = 'fedcba9876543210fedcba9876543210';
    await vault.clearCustomTgApiCredentials();
    const saveRes = await vault.setCustomTgApiCredentials(apiId, apiHash);
    assert.equal(saveRes.ok, true, 'DeviceStorage fallback save must succeed');

    const lsRaw = lsMap.get('tp_v1_custom_tg_api_credentials_v1') || '';
    const dsCipher = devStore.get('tp_v1_custom_tg_api_hash_enc_v2') || '';
    const dsMeta = devStore.get('tp_v1_custom_tg_api_credentials_v1') || '';
    assert.ok(dsMeta.length > 20, 'Safe v2 metadata must be mirrored to DeviceStorage under tp_v1_custom_tg_api_credentials_v1');
    assert.ok(!lsRaw.includes(apiHash), 'Plaintext api_hash must NEVER appear in localStorage');
    assert.ok(!dsCipher.includes(apiHash) && !dsMeta.includes(apiHash), 'Plaintext api_hash must NEVER appear in DeviceStorage');
    const parsedLs = JSON.parse(lsRaw);
    const parsedDsMeta = JSON.parse(dsMeta);
    assert.equal(parsedLs.device_storage, true, 'Metadata record must flag device_storage fallback');
    assert.equal(parsedDsMeta.device_storage, true, 'Mirrored DeviceStorage metadata must flag device_storage fallback');
    assert.equal(parsedLs.encrypted_api_hash_b64u, undefined, 'Ciphertext must stay out of localStorage when stored in DeviceStorage');
    assert.equal(parsedDsMeta.encrypted_api_hash_b64u, undefined, 'Ciphertext must not be duplicated into metadata record');
    assert.ok(dsCipher.length > 24, 'Encrypted api_hash ciphertext must be stored in DeviceStorage');

    const decNormal = await vault.getCustomTgApiCredentials();
    assert.equal(decNormal?.custom_tg_api_id, apiId);
    assert.equal(decNormal?.custom_tg_api_hash, apiHash);

    // Force RAM cache invalidation via temporary empty read, then restore ONLY DeviceStorage (simulating evicted localStorage metadata)
    const savedDsMeta = dsMeta;
    const savedDsCipher = dsCipher;
    lsMap.delete('tp_v1_custom_tg_api_credentials_v1');
    devStore.clear();
    assert.equal(await vault.getCustomTgApiCredentials(), null, 'Empty storages must clear RAM cache');
    devStore.set('tp_v1_custom_tg_api_credentials_v1', savedDsMeta);
    devStore.set('tp_v1_custom_tg_api_hash_enc_v2', savedDsCipher);
    const decAfterMetaEvict = await vault.getCustomTgApiCredentials();
    assert.equal(decAfterMetaEvict?.custom_tg_api_id, apiId, 'Metadata must recover from DeviceStorage after localStorage eviction without RAM cache');
    assert.equal(decAfterMetaEvict?.custom_tg_api_hash, apiHash, 'api_hash must decrypt from DeviceStorage after localStorage eviction without RAM cache');

    // Upgrading to SecureStorage must wipe stale DeviceStorage ciphertext
    const secStoreUpgrade = new Map<string, string>();
    (globalThis as any).window.Telegram.WebApp.SecureStorage = {
      setItem: (k: string, val: string, cb: (err: any) => void) => {
        secStoreUpgrade.set(k, val);
        cb(null);
      },
      getItem: (k: string, cb: (err: any, res?: string) => void) => cb(null, secStoreUpgrade.get(k)),
      removeItem: (k: string, cb: () => void) => {
        secStoreUpgrade.delete(k);
        cb();
      },
    };
    const upgradedRes = await vault.setCustomTgApiCredentials(apiId, apiHash);
    assert.equal(upgradedRes.ok, true);
    assert.equal(
      devStore.get('tp_v1_custom_tg_api_hash_enc_v2'),
      undefined,
      'Upgrading to SecureStorage must remove stale DeviceStorage ciphertext'
    );

    await vault.clearCustomTgApiCredentials();
    assert.equal(secStoreUpgrade.get('tp_v1_custom_tg_api_hash_enc_v2'), undefined, 'clearCustomTgApiCredentials must wipe SecureStorage ciphertext');
    assert.equal(devStore.get('tp_v1_custom_tg_api_hash_enc_v2'), undefined, 'clearCustomTgApiCredentials must wipe DeviceStorage ciphertext');
    assert.equal(devStore.get('tp_v1_custom_tg_api_credentials_v1'), undefined, 'clearCustomTgApiCredentials must wipe DeviceStorage metadata');

    // 3. iOS Safari/TMA MKV/DTS detection & required German message
    assert.equal(vault.isIosSafariOrTmaBrowser(), true, 'Must detect Telegram.WebApp.platform=ios');
    const requiredIosPhrase = 'Für MKV/DTS bitte die Android/Fire-TV-App nutzen oder MP4/H.264-Quelle wählen';

    const iosMkvCheck = vault.checkBrowserCanPlaySource({
      source_id: 'src_ios_mkv',
      orig_mime_type: 'video/x-matroska',
      codec: 'h264',
    });
    assert.equal(iosMkvCheck.playable, false, 'iOS Safari/TMA must block MKV playback cleanly');
    assert.equal(iosMkvCheck.reason, 'mkv', 'iOS MKV check must report mkv reason');
    assert.ok(
      String(iosMkvCheck.notice || '').includes(requiredIosPhrase),
      `iOS MKV notice must include required German hint (got: ${iosMkvCheck.notice})`
    );

    const iosDtsMaskCheck = vault.checkBrowserCanPlaySource({
      source_id: 'src_ios_dts',
      orig_mime_type: 'video/mp4',
      codec: 'h264',
      tech_mask_lo: 32, // Bit 5 = HAS_DTS
    } as any);
    assert.equal(iosDtsMaskCheck.playable, false, 'iOS Safari/TMA must block DTS (tech_mask_lo bit 5) cleanly');
    assert.equal(iosDtsMaskCheck.reason, 'dts', 'iOS DTS check must report dts reason');
    assert.ok(
      String(iosDtsMaskCheck.notice || '').includes(requiredIosPhrase),
      `iOS DTS notice must include required German hint (got: ${iosDtsMaskCheck.notice})`
    );
  } finally {
    if (prevLocalStorage === undefined) delete (globalThis as any).localStorage;
    else (globalThis as any).localStorage = prevLocalStorage;
    if (prevWindow === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = prevWindow;
    if (prevNavigator) Object.defineProperty(globalThis, 'navigator', prevNavigator);
  }

  // 4. Hard Security Rules: Zero forbidden DOM sinks, zero unescaped ${...} outside hardened bootstrap, strict CSP, Safe-Area Insets
  const workerModulesDir = path.join(rootDir, 'worker-modules');
  const tmaModuleFiles = fs
    .readdirSync(workerModulesDir)
    .filter((f) => /^08.*\.js$/i.test(f))
    .sort();
  assert.ok(tmaModuleFiles.length >= 10, 'Expected modular 08*.js TMA files');

  const forbiddenDomSinkRe = /\.(?:innerHTML|outerHTML|insertAdjacentHTML)\b|\bdocument\.write\s*\(/;
  const stripJsComments = (src: string) =>
    src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*\/\/.*$/, ''))
      .join('\n');

  for (const file of tmaModuleFiles) {
    const raw = fs.readFileSync(path.join(workerModulesDir, file), 'utf8');
    const noComments = stripJsComments(raw);
    assert.ok(
      !forbiddenDomSinkRe.test(noComments),
      `${file} must contain ZERO .innerHTML/.outerHTML/.insertAdjacentHTML/document.write calls`
    );

    // Check unescaped ${...} inside HTML template literal (starting at `<!DOCTYPE html>` in 08a)
    const lines = raw.split(/\r?\n/);
    const startLineIdx =
      file === '08a-tma-auth-shell.js' || file.startsWith('08a-1-')
        ? Math.max(0, lines.findIndex((l) => l.includes('<!DOCTYPE html>')))
        : 0;
    for (let i = startLineIdx; i < lines.length; i++) {
      const line = lines[i];
      if (!/(?<!\\)(?:\\\\)*\$\{/.test(line)) continue;
      if ((file === '08c-tma-js-core-catalog.js' || file.startsWith('08c-1-')) && i <= 14) {
        assert.ok(
          line.includes('replace(/</g'),
          `08c bootstrap interpolation on line ${i + 1} must escape "<" against </script> breakout`
        );
        continue;
      }
      assert.fail(`Unexpected unescaped \${...} in ${file}:${i + 1}: ${line.trim()}`);
    }
  }

  const vaultTsRaw = fs.readFileSync(path.join(rootDir, 'src/mtproto/tma-vault.ts'), 'utf8');
  assert.ok(
    !forbiddenDomSinkRe.test(stripJsComments(vaultTsRaw)),
    'src/mtproto/tma-vault.ts must contain ZERO .innerHTML/.outerHTML/.insertAdjacentHTML/document.write calls'
  );

  const mod08a = readWorkerModuleGroup('08a', rootDir);
  const mod08b = readWorkerModuleGroup('08b', rootDir);
  const mod08c = readWorkerModuleGroup('08c', rootDir);
  const mod08f = readWorkerModuleGroup('08f', rootDir);
  const mod09 = fs.readFileSync(path.join(workerModulesDir, '09-tma-api-worker-export.js'), 'utf8');

  assert.ok(mod08a.includes('viewport-fit=cover') && mod08a.includes('env(safe-area-inset-top, 0px)'), '08a must set viewport-fit=cover and safe-area-inset defaults');
  assert.ok(mod08b.includes('@media (max-width: 390px)') && mod08b.includes('var(--tg-safe-bottom'), '08b must include narrow iPhone responsive rules and safe-area insets');
  assert.ok(mod08c.includes('isTgBotApi90DeviceStorageAvailableClient') && mod08c.includes('env(safe-area-inset-bottom, 0px)'), '08c must include DeviceStorage fallback and preserve iOS safe-area insets');
  assert.ok(mod08f.includes('Für MKV/DTS bitte die Android/Fire-TV-App nutzen oder MP4/H.264-Quelle wählen'), '08f must include exact German iOS MKV/DTS notice');
  assert.ok(
    mod09.includes("object-src 'none'") &&
      mod09.includes("base-uri 'self'") &&
      mod09.includes("frame-ancestors 'self' https://web.telegram.org https://*.telegram.org"),
    '09-tma-api-worker-export.js must enforce strict CSP headers'
  );

  // 5. Slim assembled worker.js gzipped size must stay strictly < 1 MiB (Cloudflare Free Tier limit)
  const assembled = assembleWorkerFromModules();
  assert.ok(assembled && assembled.length > 1000, 'assembleWorkerFromModules must succeed');
  const { slimWorkerCode } = await extractStaticTmaAssets(assembled, { minify: true });
  const gzippedBytes = zlib.gzipSync(Buffer.from(slimWorkerCode, 'utf8'), { level: 9 }).byteLength;
  assert.ok(
    gzippedBytes < 1024 * 1024,
    `Slim worker.js gzip size must remain strictly < 1 MiB (got ${gzippedBytes} bytes)`
  );
}


export async function testItem4TmaApiErrorPropagationHardening(): Promise<void> {
  const rootDir = path.resolve(process.cwd());
  const mod09 = fs.readFileSync(path.join(rootDir, 'worker-modules', '09-tma-api-worker-export.js'), 'utf8');

  // 1. Static invariants for all Item 4 hardened catch sites in 09-tma-api-worker-export.js
  assert.ok(
    mod09.includes('[Webhook Error]:') &&
      mod09.includes('bot[REDACTED]') &&
      mod09.includes('[episode-story]:') &&
      mod09.includes('[tv-pair/start D1]:') &&
      mod09.includes('[pre-seed version D1]:') &&
      mod09.includes('[detail episode_files D1]:') &&
      mod09.includes('[custom-bot/verify]:'),
    '09-tma-api-worker-export.js must log & handle all Item 4 catch sites explicitly'
  );
  assert.ok(
    !/d1DecryptAtRest(?:Json|Text)\([^;{}]+\)\s*\}?\s*catch\s*\{\s*(?:return\s+null)?\s*\}/.test(mod09),
    '09-tma-api-worker-export.js must have ZERO bare catch{} blocks swallowing d1DecryptAtRest* errors (SERVER_MISCONFIGURED_PEPPER must propagate)'
  );
  assert.ok(
    mod09.includes('/UNIQUE constraint failed|PRIMARY KEY/i.test(g)'),
    'tv-pair/start D1 INSERT loop must retry ONLY on UNIQUE/PRIMARY KEY collisions'
  );
  assert.ok(
    mod09.includes('y=f,C=f?"Webhook-Registrierung konnte nicht in D1 gespeichert werden."') &&
      mod09.includes('y?503:502,y?{...n,[qe]:"5"}:n'),
    'custom-bot/verify must return 503 (Retry-After: 5) on D1 failure and 502 on Telegram setWebhook failure'
  );

  // 2. Runtime tests against assembled worker module
  const assembled = assembleWorkerFromModules();
  assert.ok(typeof assembled === 'string' && assembled.length > 10000, 'assembleWorkerFromModules() must return worker source');
  const tmpPath = path.join(os.tmpdir(), `tp-item4-audit-${process.pid}-${Date.now()}.mjs`);
  fs.writeFileSync(tmpPath, assembled, 'utf8');
  let mod: {
    default: {
      fetch(
        request: Request,
        env: Record<string, unknown>,
        ctx: { waitUntil(p: Promise<unknown>): void; passThroughOnException(): void }
      ): Promise<Response>;
    };
    handleTeleportV1WebhookGate: (
      req: Request,
      url: URL,
      env: Record<string, unknown>,
      ctx: { waitUntil(p: Promise<unknown>): void },
      handler: (update: Record<string, unknown>) => Promise<void>
    ) => Promise<Response>;
  };
  try {
    mod = (await import(pathToFileURL(tmpPath).href)) as typeof mod;
  } finally {
    try { fs.unlinkSync(tmpPath); } catch {}
  }

  const noopCtx = { waitUntil(_p: Promise<unknown>) {}, passThroughOnException() {} };
  const secret = 'wh_item4_secret_test_value_12345';
  const baseEnv: Record<string, unknown> = {
    TELEGRAM_WEBHOOK_SECRET: secret,
    USER_ID_PEPPER: 'item4-pepper-secret-0123456789abcdef',
    SESSION_HMAC_SECRET: 'item4-session-secret-0123456789abcdef',
  };

  // 2a. Webhook gate: D1 transient error -> 503 D1_UNAVAILABLE (so Telegram retries)
  const whReqD1 = new Request('https://example.test/webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Telegram-Bot-Api-Secret-Token': secret,
    },
    body: JSON.stringify({ update_id: 940001, message: { text: '/start' } }),
  });
  const whResD1 = await mod.handleTeleportV1WebhookGate(
    whReqD1,
    new URL(whReqD1.url),
    baseEnv,
    noopCtx,
    async () => {
      throw new Error('D1_ERROR: database is locked');
    }
  );
  assert.equal(whResD1.status, 503, 'Webhook gate must return 503 on transient D1 error');
  assert.equal((await whResD1.json() as { error?: string }).error, 'D1_UNAVAILABLE');

  // 2b. Webhook gate: SERVER_MISCONFIGURED_PEPPER -> 500
  const whReqPepper = new Request('https://example.test/webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Telegram-Bot-Api-Secret-Token': secret,
    },
    body: JSON.stringify({ update_id: 940002, message: { text: '/start' } }),
  });
  const whResPepper = await mod.handleTeleportV1WebhookGate(
    whReqPepper,
    new URL(whReqPepper.url),
    baseEnv,
    noopCtx,
    async () => {
      throw new Error('SERVER_MISCONFIGURED_PEPPER');
    }
  );
  assert.equal(whResPepper.status, 500, 'Webhook gate must return 500 on SERVER_MISCONFIGURED_PEPPER');
  assert.equal((await whResPepper.json() as { error?: string }).error, 'SERVER_MISCONFIGURED_PEPPER');

  // 2c. Webhook gate: non-transient bug containing bot token -> 200 & redacted log
  const loggedErrors: string[] = [];
  const origConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    loggedErrors.push(args.map((a) => String(a)).join(' '));
  };
  try {
    const whReqBug = new Request('https://example.test/webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': secret,
      },
      body: JSON.stringify({ update_id: 940003, message: { text: '/start' } }),
    });
    const whResBug = await mod.handleTeleportV1WebhookGate(
      whReqBug,
      new URL(whReqBug.url),
      baseEnv,
      noopCtx,
      async () => {
        throw new Error('upstream fetch failed for https://api.telegram.org/bot12345678:AABBCCDD_SECRET_TOKEN_999/sendMessage');
      }
    );
    assert.equal(whResBug.status, 200, 'Webhook gate must still ACK 200 for non-transient handler bugs');
  } finally {
    console.error = origConsoleError;
  }
  assert.ok(
    loggedErrors.some((line) => line.includes('[Webhook Error]:') && line.includes('bot[REDACTED]')),
    'Webhook error log must redact bot tokens'
  );
  assert.ok(
    loggedErrors.every((line) => !line.includes('AABBCCDD_SECRET_TOKEN_999')),
    'Webhook error log must NEVER leak raw Telegram bot token'
  );

  // 2d. /api/tma/auth/tv-pair/start: non-UNIQUE D1 error breaks immediately after 1 attempt with 503 + Retry-After: 5
  let lockInsertCalls = 0;
  const makeTvPairDb = (mode: 'locked' | 'unique_then_ok') => ({
    prepare(sql: string) {
      const stmt = {
        bind() {
          return stmt;
        },
        async first() {
          return null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          if (/INSERT INTO tma_tv_login_pairs/i.test(sql)) {
            lockInsertCalls++;
            if (mode === 'locked') {
              throw new Error('D1_ERROR: database is locked');
            }
            if (mode === 'unique_then_ok' && lockInsertCalls === 1) {
              throw new Error('UNIQUE constraint failed: tma_tv_login_pairs.code');
            }
          }
          return { success: true, meta: { changes: 1 } };
        },
      };
      return stmt;
    },
    async batch(stmts: Array<{ run?: () => Promise<unknown> }>) {
      const out = [];
      for (const s of stmts) out.push(s.run ? await s.run() : { success: true });
      return out;
    },
  });

  const tvFailReq = new Request('https://example.test/api/tma/auth/tv-pair/start', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': '203.0.113.41',
      'User-Agent': 'TelePortAPK/1.4',
    },
    body: '{}',
  });
  const tvFailRes = await mod.default.fetch(
    tvFailReq,
    { ...baseEnv, DB: makeTvPairDb('locked'), MOVIE_DB: makeTvPairDb('locked') },
    noopCtx
  );
  assert.equal(tvFailRes.status, 503, 'tv-pair/start must return 503 on D1 lock');
  assert.equal(tvFailRes.headers.get('Retry-After'), '5');
  assert.equal(lockInsertCalls, 1, 'tv-pair/start must break immediately on non-UNIQUE D1 errors instead of retrying 4 times');

  // 2e. /api/tma/auth/tv-pair/start: UNIQUE collision retries and succeeds on 2nd attempt
  lockInsertCalls = 0;
  const tvRetryReq = new Request('https://example.test/api/tma/auth/tv-pair/start', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': '203.0.113.42',
      'User-Agent': 'TelePortAPK/1.4',
    },
    body: '{}',
  });
  const tvRetryRes = await mod.default.fetch(
    tvRetryReq,
    { ...baseEnv, DB: makeTvPairDb('unique_then_ok'), MOVIE_DB: makeTvPairDb('unique_then_ok') },
    noopCtx
  );
  assert.equal(tvRetryRes.status, 200, 'tv-pair/start must retry on UNIQUE collision and succeed');
  assert.equal(lockInsertCalls, 2, 'tv-pair/start must execute exactly 2 INSERT attempts after 1 UNIQUE collision');
}


export async function testItem6TeleportCryptoZeroingHygiene(): Promise<void> {
  const cryptoMod = await import('../../src/crypto/teleport-crypto');
  const rootDir = process.cwd();
  const src = fs.readFileSync(path.join(rootDir, 'src/crypto/teleport-crypto.ts'), 'utf8');

  // Helper to spy on Uint8Array.prototype.fill(0) and snapshot pre-zero buffer contents
  const captureZeroedBuffers = async (fn: () => Promise<void>): Promise<Uint8Array[]> => {
    const snapshots: Uint8Array[] = [];
    const origFill = Uint8Array.prototype.fill;
    Uint8Array.prototype.fill = function (this: Uint8Array, value: number, start?: number, end?: number) {
      if (value === 0 && start === undefined && end === undefined && this.byteLength > 0) {
        snapshots.push(new Uint8Array(this));
      }
      return origFill.call(this, value, start, end);
    };
    try {
      await fn();
    } finally {
      Uint8Array.prototype.fill = origFill;
    }
    return snapshots;
  };
  const containsExactBytes = (snaps: Uint8Array[], needle: Uint8Array): boolean =>
    snaps.some(
      (s) => s.byteLength === needle.byteLength && s.every((b, idx) => b === needle[idx])
    );

  // Deterministic 32-byte test keys (not production secrets)
  const rawSecret = new Uint8Array(32).map((_, i) => (0xa1 + i) & 0xff);
  const rawSecretB64u = cryptoMod.bytesToBase64Url(rawSecret);
  const myPriv = new Uint8Array(32).map((_, i) => (0x51 + i) & 0xff);
  const myPrivB64u = cryptoMod.bytesToBase64Url(myPriv);
  const pairPsk = new Uint8Array(32).map((_, i) => (0x71 + i) & 0xff);
  const pairPskB64u = cryptoMod.bytesToBase64Url(pairPsk);
  const peerKp = cryptoMod.generateX25519Keypair();
  const badPubB64u = cryptoMod.bytesToBase64Url(new Uint8Array(44).fill(0x30)); // 44B SPKI DER style

  // 1a. wrapKeyForDeviceX25519: invalid recipientEncPubKey MUST still zero decoded rawKeyToWrap copy
  {
    const zeroed = await captureZeroedBuffers(async () => {
      await assert.rejects(
        () =>
          cryptoMod.wrapKeyForDeviceX25519({
            rawKeyToWrap: rawSecretB64u,
            recipientEncPubKey: badPubB64u,
            userHash: 'u_test_item6',
            deviceId: 'dev_test_item6',
            keySlot: '1',
          }),
        /Invalid recipientEncPubKey length/
      );
    });
    assert.ok(
      containsExactBytes(zeroed, rawSecret),
      'wrapKeyForDeviceX25519 must zero decoded rawKeyToWrap string copy when recipientEncPubKey fails validation'
    );
  }

  // 1b. derivePairingSasCodeV2: invalid peerEncPubKey MUST still zero decoded myEncPrivKey copy
  {
    const zeroed = await captureZeroedBuffers(async () => {
      await assert.rejects(
        () =>
          cryptoMod.derivePairingSasCodeV2({
            myEncPrivKey: myPrivB64u,
            peerEncPubKey: badPubB64u,
            pairPsk: pairPskB64u,
            pairingCode: 'ABCD2345',
            deviceEncPubB64u: peerKp.publicKeyB64u,
            phoneEncPubB64u: peerKp.publicKeyB64u,
          }),
        /Invalid peerEncPubKey length/
      );
    });
    assert.ok(
      containsExactBytes(zeroed, myPriv),
      'derivePairingSasCodeV2 must zero decoded myEncPrivKey string copy when peerEncPubKey fails validation'
    );
  }

  // 1c. derivePairingSasCodeV2: invalid pairPsk MUST still zero decoded myEncPrivKey copy
  {
    const zeroed = await captureZeroedBuffers(async () => {
      await assert.rejects(
        () =>
          cryptoMod.derivePairingSasCodeV2({
            myEncPrivKey: myPrivB64u,
            peerEncPubKey: peerKp.publicKeyB64u,
            pairPsk: cryptoMod.bytesToBase64Url(new Uint8Array(16).fill(0xee)),
            pairingCode: 'ABCD2345',
            deviceEncPubB64u: peerKp.publicKeyB64u,
            phoneEncPubB64u: peerKp.publicKeyB64u,
          }),
        /Invalid pairPsk length/
      );
    });
    assert.ok(
      containsExactBytes(zeroed, myPriv),
      'derivePairingSasCodeV2 must zero decoded myEncPrivKey string copy when pairPsk fails validation'
    );
  }

  // 1d. derivePairingSasCode (legacy v1): invalid peerEncPubKey MUST still zero decoded myEncPrivKey copy
  {
    const zeroed = await captureZeroedBuffers(async () => {
      await assert.rejects(
        () =>
          cryptoMod.derivePairingSasCode({
            myEncPrivKey: myPrivB64u,
            peerEncPubKey: badPubB64u,
            pairingCode: 'ABCD2345',
            deviceEncPubB64u: peerKp.publicKeyB64u,
            phoneEncPubB64u: peerKp.publicKeyB64u,
          }),
        /Invalid peerEncPubKey length/
      );
    });
    assert.ok(
      containsExactBytes(zeroed, myPriv),
      'derivePairingSasCode must zero decoded myEncPrivKey string copy when peerEncPubKey fails validation'
    );
  }

  // 1e. encryptGcmV2: error during plaintext conversion MUST still zero decoded masterKey string copy
  {
    const zeroed = await captureZeroedBuffers(async () => {
      await assert.rejects(
        () =>
          cryptoMod.encryptGcmV2(
            rawSecretB64u,
            ({ bad: true } as unknown) as Uint8Array,
            cryptoMod.buildCatalogAadV2('m_1234', 1, 1),
            cryptoMod.BUCKET_SIZE_CATALOG
          ),
        TypeError
      );
    });
    assert.ok(
      containsExactBytes(zeroed, rawSecret),
      'encryptGcmV2 must zero decoded masterKey string copy if plaintext UTF-8 conversion throws'
    );
  }

  // 1f. Caller-owned Uint8Array inputs must NOT be zeroed, while temporary WebCrypto ArrayBuffer copies ARE zeroed
  {
    const callerKey = new Uint8Array(rawSecret);
    const callerPriv = new Uint8Array(myPriv);
    const callerPsk = new Uint8Array(pairPsk);
    const zeroed = await captureZeroedBuffers(async () => {
      const wrapped = await cryptoMod.wrapKeyForDeviceX25519({
        rawKeyToWrap: callerKey,
        recipientEncPubKey: peerKp.publicKeyBytes,
        userHash: 'u_test_item6',
        deviceId: 'dev_test_item6',
        keySlot: '1',
      });
      const unwrapped = await cryptoMod.unwrapKeyForDeviceX25519({
        wrappedKeyB64u: wrapped,
        recipientEncPrivKey: peerKp.privateKeyBytes,
        userHash: 'u_test_item6',
        deviceId: 'dev_test_item6',
        keySlot: '1',
      });
      assert.deepEqual(unwrapped, callerKey, 'X25519 wrap/unwrap roundtrip must remain bit-identical');
      unwrapped.fill(0);

      const sasV2 = await cryptoMod.derivePairingSasCodeV2({
        myEncPrivKey: callerPriv,
        peerEncPubKey: peerKp.publicKeyBytes,
        pairPsk: callerPsk,
        pairingCode: 'ABCD2345',
        deviceEncPubB64u: peerKp.publicKeyB64u,
        phoneEncPubB64u: peerKp.publicKeyB64u,
      });
      assert.equal(sasV2.length, 5);

      const encAdmin = await cryptoMod.encryptAdminPrivateKeyWithPassphrase(
        callerPriv,
        'item6-test-passphrase',
        1000
      );
      const decAdmin = await cryptoMod.decryptAdminPrivateKeyWithPassphrase(
        encAdmin,
        'item6-test-passphrase',
        1000
      );
      assert.deepEqual(decAdmin, callerPriv, 'Admin PBKDF2 wrap/unwrap roundtrip must remain bit-identical');
      decAdmin.fill(0);
    });
    assert.deepEqual(callerKey, rawSecret, 'Caller-owned Uint8Array rawKeyToWrap must remain intact');
    assert.deepEqual(callerPriv, myPriv, 'Caller-owned Uint8Array myEncPrivKey must remain intact');
    assert.deepEqual(callerPsk, pairPsk, 'Caller-owned Uint8Array pairPsk must remain intact');
    assert.ok(
      containsExactBytes(zeroed, rawSecret),
      'Temporary WebCrypto ArrayBuffer copy of rawKeyToWrap must be zeroed via withExactSecretBuffer'
    );
    assert.ok(
      containsExactBytes(zeroed, myPriv),
      'Temporary WebCrypto ArrayBuffer copy of admin private key must be zeroed via withExactSecretBuffer'
    );
    peerKp.privateKeyBytes.fill(0);
  }

  // 2. Static invariant: no pre-try normalizeKeyBytes/randomBytes before first try in hardened crypto functions
  assert.ok(src.includes('async function withExactSecretBuffer<T>('), 'teleport-crypto.ts must define withExactSecretBuffer');
  const checkedFns = [
    'export async function encryptGcmEnvelope(',
    'export async function decryptGcmEnvelope(',
    'export async function encryptGcmV2(',
    'export async function xcryptCtrChunkAtOffset(',
    'export function deriveEd25519PublicKey(',
    'export function deriveX25519PublicKey(',
    'export function ed25519Sign(',
    'export async function wrapKeyForDeviceX25519(',
    'export async function unwrapKeyForDeviceX25519(',
    'export async function derivePairingSasCodeV2(',
    'export async function derivePairingSasCode(',
    'export async function encryptAdminPrivateKeyWithPassphrase(',
  ];
  for (const sig of checkedFns) {
    const start = src.indexOf(sig);
    assert.ok(start >= 0, `Expected function signature not found: ${sig}`);
    const tryIdx = src.indexOf('try {', start);
    assert.ok(tryIdx > start, `Expected try block in ${sig}`);
    const preTry = src.slice(start, tryIdx);
    assert.ok(
      !preTry.includes('normalizeKeyBytes(') && !preTry.includes('randomBytes('),
      `Function ${sig} must not allocate/normalize secret keys before try {`
    );
  }
}


export async function testItem7CryptoV2AndRecoveryZeroingHygiene(): Promise<void> {
  const v2 = await import('../../src/crypto/teleport-crypto-v2');
  const rec = await import('../../src/crypto/teleport-v15-recovery');
  const cryptoMod = await import('../../src/crypto/teleport-crypto');
  const rootDir = process.cwd();

  const captureZeroedBuffers = async (fn: () => Promise<void>): Promise<Uint8Array[]> => {
    const snapshots: Uint8Array[] = [];
    const origFill = Uint8Array.prototype.fill;
    Uint8Array.prototype.fill = function (this: Uint8Array, value: number, start?: number, end?: number) {
      if (value === 0 && start === undefined && end === undefined && this.byteLength > 0) {
        snapshots.push(new Uint8Array(this));
      }
      return origFill.call(this, value, start, end);
    };
    try {
      await fn();
    } finally {
      Uint8Array.prototype.fill = origFill;
    }
    return snapshots;
  };
  const containsExactBytes = (snaps: Uint8Array[], needle: Uint8Array): boolean =>
    snaps.some(
      (s) => s.byteLength === needle.byteLength && s.every((b, idx) => b === needle[idx])
    );

  // 1a. xcryptCtrAtOffset (unaligned): roundtrip bit-identical + temp key32, paddedInput, and pre-slice encrypted buffers zeroed
  {
    const key32 = new Uint8Array(32).map((_, i) => (0x31 + i) & 0xff);
    const iv16 = new Uint8Array(16).map((_, i) => (0x10 + i) & 0xff);
    const plain = v2.utf8ToBytes('teleport-item7-ctr-unaligned-payload');
    let cipher: Uint8Array = new Uint8Array(0);
    const zeroed = await captureZeroedBuffers(async () => {
      cipher = await v2.xcryptCtrAtOffset(key32, iv16, 7n, plain);
      const dec = await v2.xcryptCtrAtOffset(key32, iv16, 7n, cipher);
      assert.deepEqual(dec, plain, 'xcryptCtrAtOffset unaligned roundtrip must match');
      dec.fill(0);
    });
    assert.ok(containsExactBytes(zeroed, key32), 'xcryptCtrAtOffset must zero temporary key32 ArrayBuffer copy');
    assert.ok(
      zeroed.some((s) => s.byteLength === 7 + plain.byteLength && s[7] === plain[0]),
      'xcryptCtrAtOffset must zero unaligned paddedInput buffer in finally'
    );
    assert.ok(
      zeroed.some((s) => s.byteLength === 7 + cipher.byteLength && s[7] === cipher[0]),
      'xcryptCtrAtOffset must zero pre-slice encrypted output buffer in finally'
    );
  }

  // 1b. deriveMediaCtrV2Material & verifyKeyCheckValue: kcvFull zeroed on success; encKey/nonce8/streamIv zeroed on error
  {
    const mediaKey = new Uint8Array(32).map((_, i) => (0x61 + i) & 0xff);
    const salt16 = new Uint8Array(16).map((_, i) => (0x21 + i) & 0xff);
    let expectedKcv = new Uint8Array(0);
    const zeroedOk = await captureZeroedBuffers(async () => {
      const mat = await v2.deriveMediaCtrV2Material(mediaKey, salt16);
      expectedKcv = new Uint8Array(mat.keyCheckValue);
      assert.equal(mat.encKey.byteLength, 32);
      assert.equal(mat.nonce8.byteLength, 8);
      assert.equal(mat.streamIv.byteLength, 16);
      assert.equal(await v2.verifyKeyCheckValue(mediaKey, salt16, mat.keyCheckValue), true);
      assert.equal(await v2.verifyKeyCheckValue(mediaKey, salt16, new Uint8Array(16)), false);
      mat.encKey.fill(0);
      mat.nonce8.fill(0);
      mat.streamIv.fill(0);
    });
    // Both deriveMediaCtrV2Material and verifyKeyCheckValue zero the 32-byte kcvFull whose prefix equals expectedKcv
    const kcvFullZeros = zeroedOk.filter(
      (s) => s.byteLength === 32 && expectedKcv.every((b, idx) => s[idx] === b)
    );
    assert.ok(kcvFullZeros.length >= 3, `Expected >= 3 zeroed 32B kcvFull buffers, got ${kcvFullZeros.length}`);

    // Inject HMAC failure after HKDF encKey & nonce8 succeed -> encKey, nonce8, streamIv must be zeroed!
    const origSign = crypto.subtle.sign.bind(crypto.subtle);
    const expectedEncKey = await v2.hkdfSha256(mediaKey, salt16, v2.utf8ToBytes('teleport:v1:media-ctr:key'), 32);
    const zeroedFail = await captureZeroedBuffers(async () => {
      (crypto.subtle as any).sign = async () => {
        throw new Error('INJECTED_HMAC_FAILURE');
      };
      try {
        await assert.rejects(
          () => v2.deriveMediaCtrV2Material(mediaKey, salt16),
          /INJECTED_HMAC_FAILURE/
        );
      } finally {
        (crypto.subtle as any).sign = origSign;
      }
    });
    assert.ok(
      containsExactBytes(zeroedFail, expectedEncKey),
      'deriveMediaCtrV2Material must zero derived encKey in finally if HMAC step fails'
    );
    expectedEncKey.fill(0);
  }

  // 1c. packBucketPaddedDeflate & unpackBucketPaddedDeflate: intermediate deflated + inflate chunks zeroed
  {
    const plain = v2.utf8ToBytes(JSON.stringify({ secret_title: 'TelePort Item 7 Test', items: [1, 2, 3, 4, 5] }));
    let padded: Uint8Array = new Uint8Array(0);
    const zeroedPack = await captureZeroedBuffers(async () => {
      padded = v2.packBucketPaddedDeflate(plain, v2.BUCKET_SIZE_CATALOG);
    });
    const deflateLen = new DataView(padded.buffer).getUint32(0, false);
    const deflatedSlice = padded.slice(4, 4 + deflateLen);
    assert.ok(
      containsExactBytes(zeroedPack, deflatedSlice),
      'packBucketPaddedDeflate must zero intermediate deflated buffer in finally'
    );

    const zeroedUnpack = await captureZeroedBuffers(async () => {
      const unpacked = v2.unpackBucketPaddedDeflate(padded, v2.BUCKET_SIZE_CATALOG, 64 * 1024);
      assert.deepEqual(unpacked, plain);
      unpacked.fill(0);
    });
    assert.ok(
      zeroedUnpack.some((s) => s.byteLength > 0 && s[0] === plain[0]),
      'unpackBucketPaddedDeflate must zero intermediate inflated plaintext chunks in finally'
    );
    padded.fill(0);
  }

  // 2. teleport-v15-recovery.ts: Shamir combineSecretShamirGf256 zeroes secret on digest error + lagrangeAtZero always
  {
    const secret = new Uint8Array(32).map((_, i) => (0x91 + i) & 0xff);
    const shares = await rec.splitSecretShamirGf256(secret, 3, 2);

    // Normal combine succeeds and zeroes lagrangeAtZero & share yBytes
    const zeroedOk = await captureZeroedBuffers(async () => {
      const recovered = await rec.combineSecretShamirGf256([shares[0], shares[2]]);
      assert.deepEqual(recovered, secret);
      recovered.fill(0);
    });
    assert.ok(
      zeroedOk.some((s) => s.byteLength === 2),
      'combineSecretShamirGf256 must zero 2-byte lagrangeAtZero buffer in finally'
    );

    // Inject crypto.subtle.digest error during checksum verification -> reconstructed secret MUST be zeroed in finally!
    const origDigest = crypto.subtle.digest.bind(crypto.subtle);
    const zeroedDigestErr = await captureZeroedBuffers(async () => {
      (crypto.subtle as any).digest = async () => {
        throw new Error('INJECTED_DIGEST_ERROR');
      };
      try {
        await assert.rejects(
          () => rec.combineSecretShamirGf256([shares[0], shares[1]]),
          /INJECTED_DIGEST_ERROR/
        );
      } finally {
        (crypto.subtle as any).digest = origDigest;
      }
    });
    assert.ok(
      containsExactBytes(zeroedDigestErr, secret),
      'combineSecretShamirGf256 must zero reconstructed secret in finally when sha256Hex throws'
    );

    // Emergency catalog snapshot build + verify roundtrip + temp ArrayBuffer zeroing
    const liveAppKey = new Uint8Array(32).map((_, i) => (0x41 + i) & 0xff);
    const adminKp = cryptoMod.generateEd25519Keypair();
    const snap = await rec.buildSignedEmergencyCatalogSnapshot({
      catalogRevisionId: 42,
      keyVersion: 1,
      catalogRows: [{ media_id: 'm_100' }],
      sourcesRows: [],
      liveAppKey32: liveAppKey,
      adminPrivKey32: adminKp.privateKeyBytes,
      exportedAtMs: 1700000000000,
    });
    const verified = await rec.verifyAndDecryptEmergencyCatalogSnapshot({
      snapshotBytes: snap,
      adminPubKeyB64u: adminKp.publicKeyB64u,
      getLiveAppKeyByVersion: (kv) => (kv === 1 ? liveAppKey : null),
      minCatalogRevisionId: 41,
    });
    assert.equal(verified.catalogRevisionId, 42);
    assert.equal(verified.catalog.length, 1);
    adminKp.privateKeyBytes.fill(0);
  }

  // 3. Static checks for Kotlin TeleportCryptoV2.kt zeroing hygiene
  const ktV2 = fs.readFileSync(
    path.join(rootDir, 'android-app/app/src/main/java/com/teleport/app/TeleportCryptoV2.kt'),
    'utf8'
  );
  assert.ok(
    ktV2.includes('private class ZeroingByteArrayOutputStream : ByteArrayOutputStream()'),
    'TeleportCryptoV2.kt must define ZeroingByteArrayOutputStream to wipe internal buf'
  );
  assert.ok(
    ktV2.includes('baos.wipe()') && ktV2.includes('Arrays.fill(deflated, 0.toByte())'),
    'TeleportCryptoV2.kt pack/unpackBucketPaddedDeflate must wipe baos, buf, and deflated in finally'
  );
  assert.ok(
    ktV2.includes('skipKeystream?.let { Arrays.fill(it, 0.toByte()) }'),
    'TeleportCryptoV2.kt xcryptCtrAtOffset must zero discarded CTR skip keystream bytes'
  );
}

