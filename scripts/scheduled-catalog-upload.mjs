#!/usr/bin/env node
/**
 * TelePort V1.4-Final — Headless Scheduled Catalog Upload Runner (for systemd --user timers).
 *
 * Allows a planned Pre-00:00-UTC or Quota-Resume upload to execute reliably on the host
 * even if the Setup Studio Flatpak window was closed beforehand.
 *
 * Behavior:
 * 1. If chunks/manifest.json + upload-checkpoint.json don't exist yet, runs import-catalog-bulk.ts
 *    using the saved arguments.
 * 2. Runs upload-d1-bulk.ts against Cloudflare D1.
 * 3. On verified success, atomically promotes pending-import-state.json -> stateFile (cross-device safe)
 *    and cleans up upload-checkpoint.json.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const opts = {
    repoDir: process.cwd(),
    dbName: 'teleport-db',
    inputFile: '',
    appKeyFile: '',
    chunksDir: '/tmp/teleport-import/chunks',
    backupDir: '/tmp/teleport-import/backups',
    stateFile: '',
    deltaMode: true,
    packSeasons: true,
    pruneMissing: false,
    mapInvalidIds: false,
    maxDailyWrites: 0,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo-dir') opts.repoDir = argv[++i] || opts.repoDir;
    else if (a === '--db') opts.dbName = argv[++i] || opts.dbName;
    else if (a === '--input') opts.inputFile = argv[++i] || '';
    else if (a === '--app-key-file') opts.appKeyFile = argv[++i] || '';
    else if (a === '--chunks-dir') opts.chunksDir = argv[++i] || opts.chunksDir;
    else if (a === '--backup-dir') opts.backupDir = argv[++i] || opts.backupDir;
    else if (a === '--state-file') opts.stateFile = argv[++i] || '';
    else if (a === '--no-delta') opts.deltaMode = false;
    else if (a === '--no-pack-seasons') opts.packSeasons = false;
    else if (a === '--prune-missing') opts.pruneMissing = true;
    else if (a === '--map-invalid-ids') opts.mapInvalidIds = true;
    else if (a === '--max-daily-writes') opts.maxDailyWrites = Number(argv[++i] || '0');
  }
  return opts;
}

function run(cmd, args, cwd) {
  const res = spawnSync(cmd, args, { cwd, stdio: 'inherit' });
  return res.status ?? 1;
}

function fetchD1Head(dbName, cwd) {
  const sql = 'SELECT catalog_revision_id, current_key_version FROM system_meta WHERE id = 1;';
  const res = spawnSync('npx', ['-y', 'wrangler', 'd1', 'execute', dbName, '--remote', '--json', '--command', sql], {
    cwd,
    encoding: 'utf8',
  });
  if (res.status === 0 && res.stdout && res.stdout.includes('[')) {
    try {
      const row = JSON.parse(res.stdout.slice(res.stdout.indexOf('[')))[0].results[0];
      return {
        startRev: Math.max(1, Number(row.catalog_revision_id || 0) + 1),
        keyVersion: Math.max(1, Number(row.current_key_version || 1)),
      };
    } catch {}
  }
  return { startRev: 1, keyVersion: 1 };
}

const opts = parseArgs(process.argv.slice(2));
const ckptPath = path.join(opts.chunksDir, 'upload-checkpoint.json');
const manifestPath = path.join(opts.chunksDir, 'manifest.json');
const pendingStatePath = path.join(opts.chunksDir, 'pending-import-state.json');

if (!(fs.existsSync(ckptPath) && fs.existsSync(manifestPath))) {
  if (!opts.inputFile || !fs.existsSync(opts.inputFile)) {
    console.error(`[scheduled-catalog-upload] Input file missing: ${opts.inputFile}`);
    process.exit(1);
  }
  const { startRev, keyVersion } = fetchD1Head(opts.dbName, opts.repoDir);
  const encArgs = [
    'tsx',
    'scripts/import-catalog-bulk.ts',
    '--input',
    opts.inputFile,
    '--key-version',
    String(keyVersion),
    '--start-revision',
    String(startRev),
    '--out-dir',
    opts.chunksDir,
    '--app-key-file',
    opts.appKeyFile,
  ];
  if (opts.deltaMode && opts.stateFile) {
    encArgs.push('--state-file', opts.stateFile, '--pending-state-out', pendingStatePath);
    if (opts.pruneMissing) encArgs.push('--prune-missing');
  }
  if (opts.packSeasons) encArgs.push('--pack-seasons');
  if (opts.mapInvalidIds) encArgs.push('--map-invalid-ids');

  const rcEnc = run('npx', encArgs, opts.repoDir);
  if (rcEnc !== 0) process.exit(rcEnc);
}

if (!fs.existsSync(manifestPath)) {
  console.log('[scheduled-catalog-upload] Nothing to upload (0 chunks).');
  process.exit(0);
}

const upArgs = [
  'tsx',
  'scripts/upload-d1-bulk.ts',
  '--db',
  opts.dbName,
  '--chunks-dir',
  opts.chunksDir,
  '--backup-dir',
  opts.backupDir,
];
if (opts.maxDailyWrites > 0) {
  upArgs.push('--max-daily-writes', String(opts.maxDailyWrites));
}

const rcUp = run('npx', upArgs, opts.repoDir);
if (rcUp !== 0) process.exit(rcUp);

// Cross-device safe atomic promotion (/tmp -> /home)
if (opts.stateFile && fs.existsSync(pendingStatePath)) {
  fs.mkdirSync(path.dirname(opts.stateFile), { recursive: true });
  const tmpTarget = `${opts.stateFile}.tmp`;
  fs.copyFileSync(pendingStatePath, tmpTarget);
  fs.renameSync(tmpTarget, opts.stateFile);
  try {
    fs.unlinkSync(pendingStatePath);
  } catch {}
}
try {
  if (fs.existsSync(ckptPath)) fs.unlinkSync(ckptPath);
} catch {}
console.log('[scheduled-catalog-upload] Completed & verified successfully!');
