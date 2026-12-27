import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const workerPath = path.join(rootDir, 'build', 'worker.js');
const distAssetsDir = path.join(rootDir, 'dist', 'assets');
const androidAssetsDir = path.join(rootDir, 'android-app', 'app', 'src', 'main', 'assets');
const androidShellDir = path.join(androidAssetsDir, 'shell');

const PLACEHOLDER_ORIGIN = 'https://tp-export.invalid';
const TOKEN_WORKER_ORIGIN = '__TP_WORKER_ORIGIN__';
const ALLOWED_ASSET_RE = /^tma-(?!vault\b)[a-z0-9-]+\.[a-f0-9]{8,16}\.(css|js)$/i;

async function main() {
  if (!fs.existsSync(workerPath)) {
    throw new Error('Missing build/worker.js — run `node scripts/build-worker.mjs --bundle-slim` first.');
  }
  if (!fs.existsSync(distAssetsDir)) {
    throw new Error('Missing dist/assets — run `node scripts/build-worker.mjs --bundle-slim` first.');
  }

  const workerMod = await import(pathToFileURL(workerPath).href);
  const worker = workerMod.default;
  if (!worker || typeof worker.fetch !== 'function') {
    throw new Error('build/worker.js does not export a default fetch handler.');
  }

  const res = await worker.fetch(new Request(`${PLACEHOLDER_ORIGIN}/app`), {}, { waitUntil: () => {} });
  if (!res.ok) {
    throw new Error(`Failed to render /app shell: HTTP ${res.status}`);
  }
  let html = await res.text();
  if (!html.includes('<html') || !html.includes('/assets/tma-')) {
    throw new Error('Rendered /app HTML does not look like the TelePort Kino shell.');
  }

  // Strip external Telegram WebApp SDK (not needed inside standalone Android/Fire TV APK)
  html = html.replace(/<script[^>]*src=["']https:\/\/telegram\.org\/js\/telegram-web-app\.js["'][^>]*><\/script>\s*/gi, '');
  // Defensive: strip any direct tma-vault asset preload/script tags (APK uses native KeystoreVault)
  html = html.replace(/<(?:script|link)[^>]*\/assets\/tma-vault[^"']*["'][^>]*>(?:<\/script>)?\s*/gi, '');
  // Replace placeholder worker origin with runtime token substituted strictly by TeleportOfflineShellManager
  html = html.replaceAll(PLACEHOLDER_ORIGIN, TOKEN_WORKER_ORIGIN);

  if (html.includes('telegram.org/js/telegram-web-app.js')) {
    throw new Error('Failed to strip external Telegram SDK script tag.');
  }
  if (html.includes('/assets/tma-vault')) {
    throw new Error('Refusing to bundle tma-vault references into Android shell.');
  }

  fs.mkdirSync(androidShellDir, { recursive: true });

  // Collect exact non-vault TMA assets from dist/assets
  const distFiles = fs.readdirSync(distAssetsDir).filter((f) => ALLOWED_ASSET_RE.test(f)).sort();
  if (distFiles.length === 0) {
    throw new Error('No compiled tma-* assets found in dist/assets.');
  }

  // Verify every /assets/tma-*.{css,js} referenced in HTML is present
  const htmlRefs = [...new Set(html.match(/\/assets\/tma-[a-z0-9-]+\.[a-f0-9]{8,16}\.(css|js)/gi) || [])];
  for (const ref of htmlRefs) {
    const fname = ref.slice('/assets/'.length);
    if (!distFiles.includes(fname)) {
      throw new Error(`HTML references ${fname}, which is missing from dist/assets.`);
    }
  }

  // Clean stale tma-* assets in android assets dir
  for (const existing of fs.readdirSync(androidAssetsDir)) {
    if (/^tma-[a-z0-9-]+\.[a-f0-9]{8,16}\.(css|js)$/i.test(existing) && !distFiles.includes(existing)) {
      fs.rmSync(path.join(androidAssetsDir, existing), { force: true });
    }
  }

  let totalBytes = 0;
  const manifestEntries = {};
  for (const fileName of distFiles) {
    const src = path.join(distAssetsDir, fileName);
    const dst = path.join(androidAssetsDir, fileName);
    const buf = fs.readFileSync(src);
    fs.writeFileSync(dst, buf);
    totalBytes += buf.byteLength;
    manifestEntries[fileName] = crypto.createHash('sha256').update(buf).digest('hex');
  }

  const indexPath = path.join(androidShellDir, 'index.html');
  const htmlBuf = Buffer.from(html, 'utf8');
  fs.writeFileSync(indexPath, htmlBuf);
  totalBytes += htmlBuf.byteLength;

  const manifestPath = path.join(androidShellDir, 'shell-manifest.json');
  fs.writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        version: 1,
        index_sha256: crypto.createHash('sha256').update(htmlBuf).digest('hex'),
        assets: manifestEntries,
      },
      null,
      2
    ) + '\n',
    'utf8'
  );

  console.log(
    `[export-android-shell] Exported Kino shell (${(htmlBuf.byteLength / 1024).toFixed(1)} KB HTML) + ${distFiles.length} assets (${(totalBytes / 1024 / 1024).toFixed(2)} MB total) -> android-app/app/src/main/assets/`
  );
  console.log(`[export-android-shell] Assets: ${distFiles.join(', ')}`);
}

main().catch((err) => {
  console.error('[export-android-shell] FAILED:', err);
  process.exit(1);
});
