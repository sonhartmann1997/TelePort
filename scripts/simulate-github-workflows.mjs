#!/usr/bin/env node
/**
 * Lokale Simulation der GitHub-Actions-Workflows (.github/workflows/*.yml)
 *
 * Prüft alle im Container/Lokal ausführbaren Jobs & Sicherheits-Gates aus:
 *  - ci-quality-gate.yml (Worker & Web Quality Gate + Regex Secret & Key Guard + Worker Size/SW Gate)
 *  - build-android-apk.yml (Security Guard, Exact Semver, Verification Metadata & Android Shell Export)
 *  - publish-flatpak-repo.yml (Flatpak Python Syntax, Metainfo XML, Icon & Build-Script Syntax)
 *  - refresh-gradle-verification.yml (Gradle Verification Metadata & Wrapper Präsenz)
 *
 * Aufruf:
 *   node scripts/simulate-github-workflows.mjs          (Vollständiger CI-Durchlauf inkl. aller Tests)
 *   node scripts/simulate-github-workflows.mjs --fast   (Schnell-Gate: Guard, Lint, Build, Size, Secrets & Kerntests)
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const args = new Set(process.argv.slice(2));
const FAST_MODE = args.has('--fast');
const SKIP_BUILD = args.has('--skip-build');

const results = [];

function hasCmd(cmd) {
  const r = spawnSync('bash', ['-lc', `command -v ${cmd}`], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  return r.status === 0;
}

function runShellStep(workflow, name, command, opts = {}) {
  const started = Date.now();
  const env = { ...process.env, ...(opts.env || {}) };
  const res = spawnSync('bash', ['-lc', `set -euo pipefail\n${command}`], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env,
    maxBuffer: 16 * 1024 * 1024,
  });
  const durationMs = Date.now() - started;
  const ok = res.status === 0;
  const outputTail = `${res.stdout || ''}\n${res.stderr || ''}`.trim().split('\n').slice(-10).join('\n');
  results.push({
    workflow,
    name,
    status: ok ? 'PASS' : 'FAIL',
    durationMs,
    detail: ok ? (opts.okSummary || '') : outputTail,
  });
  const badge = ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m';
  console.log(`[${badge}] (${workflow}) ${name} — ${durationMs}ms`);
  if (!ok) {
    console.error(outputTail);
  }
  return ok;
}

function recordSkip(workflow, name, reason) {
  results.push({
    workflow,
    name,
    status: 'SKIP',
    durationMs: 0,
    detail: reason,
  });
  console.log(`[\x1b[33mSKIP\x1b[0m] (${workflow}) ${name} — ${reason}`);
}

function runInlineCheck(workflow, name, fn) {
  const started = Date.now();
  try {
    const detail = fn() || '';
    const durationMs = Date.now() - started;
    results.push({ workflow, name, status: 'PASS', durationMs, detail });
    console.log(`[\x1b[32mPASS\x1b[0m] (${workflow}) ${name} — ${durationMs}ms${detail ? ` (${detail})` : ''}`);
    return true;
  } catch (err) {
    const durationMs = Date.now() - started;
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ workflow, name, status: 'FAIL', durationMs, detail: msg });
    console.log(`[\x1b[31mFAIL\x1b[0m] (${workflow}) ${name} — ${durationMs}ms`);
    console.error(`  -> ${msg}`);
    return false;
  }
}

console.log(`\n=== TelePort GitHub Workflows Simulator (${FAST_MODE ? 'FAST' : 'FULL'}) ===\n`);

// ---------------------------------------------------------------------------
// 1. ci-quality-gate.yml — Exact package.json Versions & Lockfile Check
// ---------------------------------------------------------------------------
runInlineCheck('ci-quality-gate', 'Verify Exact package.json Versions & Lockfiles', () => {
  const hasBunLock = fs.existsSync(path.join(REPO_ROOT, 'bun.lock'));
  const hasNpmLock = fs.existsSync(path.join(REPO_ROOT, 'package-lock.json'));
  if (!hasBunLock && !hasNpmLock) {
    throw new Error('Weder bun.lock noch package-lock.json vorhanden!');
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  const exactSemver = /^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
  let count = 0;
  for (const sec of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    for (const [name, ver] of Object.entries(pkg[sec] || {})) {
      count++;
      if (!exactSemver.test(String(ver))) {
        throw new Error(`Non-exact version spec in ${sec}.${name}: ${ver}`);
      }
    }
  }
  const lockInfo = [hasBunLock ? 'bun.lock' : null, hasNpmLock ? 'package-lock.json' : null].filter(Boolean).join(' + ');
  return `${count} Pakete exakt gepinnt (${lockInfo})`;
});

// ---------------------------------------------------------------------------
// 2. ci-quality-gate.yml & build-android-apk.yml — Regex Secret & Key Guard
// ---------------------------------------------------------------------------
runShellStep(
  'secret-scan',
  'TelePort Regex Secret & Key Guard (Bot-Tokens, PEM, Admin/Runtime Secrets)',
  `
  for pattern in \\
    '[0-9]{8,10}:[A-Za-z0-9_-]{35}' \\
    '-----BEGIN (EC |RSA |OPENSSH |PRIVATE |ED25519 )?PRIVATE KEY-----' \\
    'ADMIN_ED25519_PRIVATE_KEY\\s*=\\s*["'"'"'][A-Za-z0-9_-]{32,}["'"'"']' \\
    '(D1_ENCRYPTION_KEY|WEBHOOK_SECRET|CLOUDFLARE_API_TOKEN|TG_API_HASH)\\s*[:=]\\s*["'"'"'][A-Za-z0-9_/+=-]{24,}["'"'"']'
  do
    rc=0
    grep -rnE \\
      --exclude-dir=hardening \\
      --exclude=test-teleport-hardening.ts \\
      --exclude=simulate-concurrency-collisions.ts \\
      --exclude=TestRunnerModal.tsx \\
      --exclude=workerTemplates.ts \\
      -e "$pattern" src/ scripts/ android-app/ worker-modules/ public/ tools/teleport-setup-flatpak/ wrangler.jsonc vite.config.ts .github/workflows/ || rc=$?
    if [ "$rc" -eq 0 ]; then
      echo "SICHERHEITSVERSTOSS: Verbotenes Secret-Muster gefunden ($pattern)!"
      exit 1
    elif [ "$rc" -gt 1 ]; then
      exit "$rc"
    fi
  done
  rc=0
  grep -rnE -e '[s]ecrets\\.ADMIN_ED25519_PRIVATE_KEY' .github/workflows/ || rc=$?
  if [ "$rc" -eq 0 ]; then
    echo "SICHERHEITSVERSTOSS: ADMIN_ED25519_PRIVATE_KEY darf niemals in Workflows stehen!"
    exit 1
  elif [ "$rc" -gt 1 ]; then
    exit "$rc"
  fi
  `,
  { okSummary: '0 Secret-Leaks' }
);

if (hasCmd('gitleaks')) {
  runShellStep('secret-scan', 'Gitleaks Git History Scan', 'gitleaks git --config .gitleaks.toml --redact --no-banner .');
} else {
  recordSkip('secret-scan', 'Gitleaks Binary Scan (v8.30.1)', 'gitleaks Binary nicht lokal installiert (Regex-Guard oben bestanden)');
}

// ---------------------------------------------------------------------------
// 3. ci-quality-gate.yml — Typecheck, Build, Worker Size & SW Gate
// ---------------------------------------------------------------------------
runShellStep('ci-quality-gate', 'Typecheck (npm run lint)', 'npm run lint');

if (!SKIP_BUILD) {
  runShellStep('ci-quality-gate', 'Production Build (GITHUB_ACTIONS=true npm run build)', 'npm run build', {
    env: { GITHUB_ACTIONS: 'true' },
  });
}

runInlineCheck('ci-quality-gate', 'Worker Size (< 1,000,000 B gzip) & Service Worker Gate', () => {
  const workerPath = path.join(REPO_ROOT, 'build', 'worker.js');
  if (!fs.existsSync(workerPath)) {
    throw new Error('build/worker.js fehlt (Build vorher ausführen)');
  }
  const gzipBytes = zlib.gzipSync(fs.readFileSync(workerPath)).length;
  if (gzipBytes >= 1000000) {
    throw new Error(`build/worker.js gzip (${gzipBytes} B) überschreitet 1.000.000 B Limit!`);
  }
  const swPath = path.join(REPO_ROOT, 'dist', 'sw.js');
  if (!fs.existsSync(swPath)) {
    throw new Error('dist/sw.js fehlt!');
  }
  const swText = fs.readFileSync(swPath, 'utf8');
  if (!swText.includes('/__tp_stream/')) {
    throw new Error('dist/sw.js fehlt "/__tp_stream/"!');
  }
  return `build/worker.js gzip=${gzipBytes.toLocaleString('de-DE')} B (< 1 MB), dist/sw.js OK`;
});

// ---------------------------------------------------------------------------
// 4. Flatpak Setup Studio Syntax & publish-flatpak-repo.yml Pre-Checks
// ---------------------------------------------------------------------------
if (hasCmd('python3')) {
  runShellStep(
    'publish-flatpak-repo',
    'Flatpak Setup Studio Python Syntax (py_compile)',
    'python3 -m py_compile tools/teleport-setup-flatpak/app/teleport_setup_studio.py tools/teleport-setup-flatpak/app/studio_modules/*.py'
  );
  runInlineCheck('publish-flatpak-repo', 'Flatpak Metainfo XML, Icon & build-flatpak.sh Syntax', () => {
    const metainfoPath = path.join(REPO_ROOT, 'tools', 'teleport-setup-flatpak', 'io.teleport.SetupStudio.metainfo.xml');
    const iconPath = path.join(REPO_ROOT, 'tools', 'teleport-setup-flatpak', 'io.teleport.SetupStudio.svg');
    const buildSh = path.join(REPO_ROOT, 'tools', 'teleport-setup-flatpak', 'build-flatpak.sh');
    if (!fs.existsSync(metainfoPath)) throw new Error('io.teleport.SetupStudio.metainfo.xml fehlt');
    if (!fs.existsSync(iconPath)) throw new Error('io.teleport.SetupStudio.svg fehlt');
    const xmlCheck = spawnSync(
      'python3',
      [
        '-c',
        'import xml.etree.ElementTree as ET; r=ET.parse("tools/teleport-setup-flatpak/io.teleport.SetupStudio.metainfo.xml").getroot(); rel=r.find("./releases/release"); assert rel is not None and rel.attrib.get("version"), "Missing release version"; print(rel.attrib["version"])',
      ],
      { cwd: REPO_ROOT, encoding: 'utf8' }
    );
    if (xmlCheck.status !== 0) throw new Error(xmlCheck.stderr || 'Metainfo XML ungültig');
    if (fs.existsSync(buildSh)) {
      const shCheck = spawnSync('bash', ['-n', buildSh], { cwd: REPO_ROOT, encoding: 'utf8' });
      if (shCheck.status !== 0) throw new Error(shCheck.stderr || 'build-flatpak.sh Syntaxfehler');
    }
    return `AppStream v${xmlCheck.stdout.trim()}`;
  });
} else {
  recordSkip('publish-flatpak-repo', 'Python & Metainfo Checks', 'python3 nicht verfügbar');
}

if (!hasCmd('flatpak') || !hasCmd('ostree')) {
  recordSkip('publish-flatpak-repo', 'OSTree Repo Build & GitHub Pages Deploy', 'benötigt flatpak + ostree (läuft auf GitHub ubuntu-latest)');
}

// ---------------------------------------------------------------------------
// 5. ci-quality-gate.yml — TypeScript & Worker Test Suites
// ---------------------------------------------------------------------------
const coreSuites = [
  ['Cross-Layer Contract (All 4 Platforms)', 'npx tsx tests/cross-layer-contract.test.ts'],
  ['Crypto V2 Golden Vectors (A-E)', 'npx tsx tests/crypto-v2.test.ts'],
  ['Worker V1.4 Guards & 0x02 Pairing', 'npx tsx tests/worker-v14-guards.test.ts'],
  ['Audit 2026 Hardening', 'npx tsx tests/audit-2026-hardening.test.ts'],
  ['Random, D1 Optimization, VIP Stealth & Lite Mode', 'npx tsx tests/random-and-d1-optimization.test.ts'],
  ['Offline Privacy, Backup & Optimization Parity (Rounds 1-8)', 'npx tsx tests/offline-privacy-and-backup.test.ts'],
  ['UI Scale & No-Bleed Guards', 'npx tsx tests/ui-scale-nobleed.test.ts'],
];

const extendedSuites = [
  ['Audit No-Dead-Ends', 'npx tsx tests/audit-no-dead-ends.test.ts'],
  ['Worker D1 Write-Diet', 'npx tsx tests/worker-d1-write-diet.test.ts'],
  ['Sync D1 Bugfixes', 'npx tsx tests/sync-d1-bugfixes.test.ts'],
  ['Flatpak Invite E2E', 'npx tsx tests/flatpak-invite-e2e.test.ts'],
  ['Bot Cast MarkdownV2', 'npx tsx tests/bot-cast-mdv2.test.ts'],
  ['Telegram MarkdownV2 & DeepLinks', 'npx tsx tests/telegram-mdv2-and-deeplinks.test.ts'],
  ['R2 Snapshot', 'npx tsx tests/r2-snapshot.test.ts'],
  ['Import Catalog Bulk', 'npx tsx tests/import-catalog-bulk.test.ts'],
  ['Stage-2 Airlock Cron', 'npx tsx tests/stage2-airlock-cron.test.ts'],
  ['Stage-2 Hydra Failover', 'npx tsx tests/stage2-hydra-failover.test.ts'],
  ['Stage-2 Mesh Curators Pool', 'npx tsx tests/stage2-mesh-curators-pool.test.ts'],
  ['Stage-2 Self-Heal Mesh Sync', 'npx tsx tests/stage2-selfheal-mesh-sync.test.ts'],
  ['Stage-2 Vault Shamir Emergency', 'npx tsx tests/stage2-vault-shamir-emergency.test.ts'],
  ['Stage-3 Invites', 'npx tsx tests/stage3-invites.test.ts'],
  ['Stage-3 Profiles & Guest', 'npx tsx tests/stage3-profiles-guest.test.ts'],
  ['Stage-3 Wishes', 'npx tsx tests/stage3-wishes.test.ts'],
  ['Hardening Script Suite', 'npx tsx scripts/test-teleport-hardening.ts'],
  ['Concurrency Collision Simulation', 'npx tsx scripts/simulate-concurrency-collisions.ts'],
  ['Cloudflare Workers Free-Tier Simulation', 'npx tsx scripts/simulate-cf-worker-free.ts'],
];

for (const [label, cmd] of coreSuites) {
  runShellStep('ci-quality-gate', label, cmd);
}

if (!FAST_MODE) {
  for (const [label, cmd] of extendedSuites) {
    runShellStep('ci-quality-gate', label, cmd);
  }
  if (hasCmd('ffmpeg') && hasCmd('ffprobe')) {
    runShellStep('ci-quality-gate', 'Video Pipeline Tests (ffmpeg/ffprobe)', 'npx tsx tests/video-pipeline.test.ts');
  } else {
    recordSkip('ci-quality-gate', 'Video Pipeline Tests', 'ffmpeg/ffprobe fehlt');
  }
} else {
  recordSkip('ci-quality-gate', 'Extended Stage-2/3, Video & Concurrency Suites', '--fast Modus aktiv (ohne --fast voll ausführbar)');
}

// ---------------------------------------------------------------------------
// 6. build-android-apk.yml & refresh-gradle-verification.yml — Local Guards
// ---------------------------------------------------------------------------
runInlineCheck('build-android-apk', 'Gradle Verification Metadata & Offline Shell Script Präsenz', () => {
  const verMeta = path.join(REPO_ROOT, 'android-app', 'gradle', 'verification-metadata.xml');
  const exportScript = path.join(REPO_ROOT, 'scripts', 'export-android-shell.mjs');
  if (!fs.existsSync(verMeta)) throw new Error('android-app/gradle/verification-metadata.xml fehlt');
  if (!fs.existsSync(exportScript)) throw new Error('scripts/export-android-shell.mjs fehlt');
  return 'verification-metadata.xml + export-android-shell.mjs vorhanden';
});

if (hasCmd('java') && (hasCmd('gradle') || fs.existsSync(path.join(REPO_ROOT, 'android-app', 'gradlew')))) {
  recordSkip('build-android-apk', 'Gradle testDebugUnitTest / assembleApk / 16-KB ELF Check', 'benötigt Android SDK (ANDROID_HOME)');
} else {
  recordSkip('build-android-apk', 'Android Unit Tests, Universal APK Build & 16-KB Alignment', 'benötigt JDK 17 + Gradle + Android SDK (läuft auf GitHub ubuntu-latest)');
}

// ---------------------------------------------------------------------------
// Summary Table
// ---------------------------------------------------------------------------
const passed = results.filter((r) => r.status === 'PASS').length;
const failed = results.filter((r) => r.status === 'FAIL').length;
const skipped = results.filter((r) => r.status === 'SKIP').length;
const totalMs = results.reduce((sum, r) => sum + r.durationMs, 0);

console.log('\n------------------------------------------------------------');
console.log(`Zusammenfassung: ${passed} PASS · ${failed} FAIL · ${skipped} SKIP (${(totalMs / 1000).toFixed(1)}s)`);
console.log('------------------------------------------------------------\n');

if (failed > 0) {
  process.exit(1);
}
