#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type BulkImportManifest,
  assertNotSymlinkOrForeignFile,
  ensurePrivateDir0700,
  getDefaultOutDir,
  validatePrivateDir,
  writePrivateFileAtomic0600,
} from './import-catalog-bulk';

/**
 * TelePort V1.4-Final — Cloudflare D1 Bulk Chunk Upload Runner (§4.4).
 *
 * Guarantees:
 * 1. Mandatory Pre-Flight Backup Gate: runs `npx wrangler d1 export <DB_NAME> --remote --output=<backup.sql>`
 *    before the first remote chunk and verifies the backup file is non-empty.
 * 2. Pre-Flight Safety Check: verifies `startRevision > remote.catalog_revision_id` and
 *    `keyVersion >= remote.min_write_key_version` (unless `--skip-preflight`).
 * 3. Integrity & No-Transaction Gate: re-verifies SHA-256 of every `.sql` chunk against
 *    `manifest.json` and rejects any `BEGIN`/`COMMIT` statements.
 * 4. Resume-Capable Checkpointing: atomically persists `upload-checkpoint.json` after each chunk.
 * 5. Post-Import Verification: queries remote `COUNT(*)` on `media_catalog` & `media_sources`
 *    plus `system_meta.catalog_revision_id` to confirm complete application.
 */

export interface CommandExecResult {
  status: number;
  stdout: string;
  stderr: string;
}

export type CommandExecutor = (cmd: string, args: string[], cwd: string) => CommandExecResult;

export const D1_QUOTA_PAUSE_EXIT_CODE = 42;

export interface UploadProgressEvent {
  phase: 'preflight' | 'backup' | 'chunk' | 'paused' | 'verify' | 'done';
  current: number;
  total: number;
  percent: number;
  message: string;
}

export interface UploadD1BulkOptions {
  dbName: string;
  chunksDir: string;
  backupDir?: string;
  checkpointPath?: string;
  dryRun?: boolean;
  skipPreflight?: boolean;
  /** Optional safety cap on estimated D1 row writes per run (e.g. 85000 to keep 15k/day free for live users). 0 = unlimited. */
  maxDailyWrites?: number;
  cwd?: string;
  nowMs?: number;
  execCommand?: CommandExecutor;
  onProgress?: (event: UploadProgressEvent) => void;
}

export interface UploadCheckpoint {
  dbName: string;
  manifestStartRevision: number;
  manifestEndRevision: number;
  manifestKeyVersion: number;
  backupFile: string;
  backupCreatedAtMs: number;
  completedChunks: string[];
  updatedAtMs: number;
}

export interface PostImportVerification {
  remoteCatalogCount: number;
  remoteSourcesCount: number;
  remoteCatalogRevisionId: number;
  expectedMinCatalogRows: number;
  expectedMinSourcesRows: number;
  expectedMinRevisionId: number;
  verified: boolean;
}

export interface UploadD1BulkResult {
  dryRun: boolean;
  dbName: string;
  backupFile: string;
  appliedChunks: string[];
  skippedChunks: string[];
  totalChunks: number;
  checkpointPath: string;
  verification: PostImportVerification | null;
  pausedByQuota?: boolean;
  pauseReason?: 'DAILY_BUDGET_GUARD' | 'D1_QUOTA_7500';
  resumeAfterMs?: number;
  remainingChunks?: number;
  estimatedWritesApplied?: number;
}

const DB_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export function isD1DailyWriteQuotaError(text: string): boolean {
  return /code:\s*7500|daily row write limit|exceeded D1's free tier/i.test(String(text || ''));
}

export function computeNextUtcResetMs(nowMs: number = Date.now(), bufferMinutes: number = 5): number {
  const d = new Date(nowMs);
  const nextMidnightUtc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, bufferMinutes, 0, 0);
  return nextMidnightUtc;
}

function estimateChunkD1Writes(entry: { catalogRows?: number; sourcesRows?: number; includesSystemMetaUpdate?: boolean }): number {
  const cat = Number(entry.catalogRows ?? 0);
  const src = Number(entry.sourcesRows ?? 0);
  return cat * 4 + src * 3 + (entry.includesSystemMetaUpdate ? 2 : 1);
}

function defaultExecCommand(cmd: string, args: string[], cwd: string): CommandExecResult {
  const res = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  return {
    status: res.status ?? 1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? (res.error ? String(res.error) : ''),
  };
}

function atomicWriteJson(filePath: string, data: unknown): void {
  writePrivateFileAtomic0600(filePath, `${JSON.stringify(data, null, 2)}\n`, 'checkpoint');
}

function safeUnlinkRegularFile(filePath: string): void {
  try {
    const st = fs.lstatSync(filePath);
    if (!st.isSymbolicLink() && st.isFile()) {
      fs.unlinkSync(filePath);
    }
  } catch {}
}

export const UPLOAD_LOCK_FILENAME = '.teleport-upload.lock';

export interface UploadLockHandle {
  lockPath: string;
  token: string;
  inherited: boolean;
  release: () => void;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'EPERM') return true;
    return false;
  }
}

export function acquireUploadLock(chunksDir: string, label = 'upload-d1-bulk'): UploadLockHandle {
  const lockPath = path.resolve(chunksDir, UPLOAD_LOCK_FILENAME);

  // Allow safe parent -> child handoff (e.g. scheduled-catalog-upload.mjs -> upload-d1-bulk.ts)
  const envOwnerPid = Number(process.env.TELEPORT_UPLOAD_LOCK_OWNER_PID || '0');
  const envOwnerToken = String(process.env.TELEPORT_UPLOAD_LOCK_TOKEN || '').trim();
  const envLockPath = String(process.env.TELEPORT_UPLOAD_LOCK_PATH || '').trim();
  if (
    envOwnerPid > 0 &&
    envOwnerToken &&
    envLockPath &&
    path.resolve(envLockPath) === lockPath &&
    isPidAlive(envOwnerPid)
  ) {
    try {
      assertNotSymlinkOrForeignFile(lockPath, 'uploadLock');
      const rfd = fs.openSync(lockPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
      let existing: { pid?: number; token?: string };
      try {
        existing = JSON.parse(fs.readFileSync(rfd, 'utf8')) as { pid?: number; token?: string };
      } finally {
        fs.closeSync(rfd);
      }
      if (existing && Number(existing.pid) === envOwnerPid && String(existing.token || '') === envOwnerToken) {
        return {
          lockPath,
          token: envOwnerToken,
          inherited: true,
          release: () => {},
        };
      }
    } catch {}
  }

  const token = crypto.randomBytes(16).toString('hex');
  const flags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    fs.constants.O_EXCL |
    (fs.constants.O_NOFOLLOW ?? 0);

  for (let attempt = 0; attempt < 2; attempt++) {
    assertNotSymlinkOrForeignFile(lockPath, 'uploadLock');
    let fd: number | null = null;
    try {
      fd = fs.openSync(lockPath, flags, 0o600);
      const payload = `${JSON.stringify({
        pid: process.pid,
        token,
        label,
        startedAtMs: Date.now(),
      })}\n`;
      fs.writeFileSync(fd, payload, 'utf8');
      fs.fchmodSync(fd, 0o600);
      fs.closeSync(fd);
      fd = null;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        try {
          assertNotSymlinkOrForeignFile(lockPath, 'uploadLock');
          const cur = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as { pid?: number; token?: string };
          if (cur && Number(cur.pid) === process.pid && String(cur.token || '') === token) {
            fs.unlinkSync(lockPath);
          }
        } catch {}
      };
      return { lockPath, token, inherited: false, release };
    } catch (err) {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {}
      }
      if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') throw err;
      let st: fs.Stats;
      try {
        st = fs.lstatSync(lockPath);
      } catch (statErr) {
        if ((statErr as NodeJS.ErrnoException)?.code === 'ENOENT') continue;
        throw statErr;
      }
      if (st.isSymbolicLink()) {
        throw new Error(`PRIVATE_FILE_SYMLINK_FORBIDDEN (uploadLock): '${lockPath}' must not be a symlink`);
      }
      assertNotSymlinkOrForeignFile(lockPath, 'uploadLock');
      let existing: { pid?: number; label?: string } | null = null;
      try {
        existing = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as { pid?: number; label?: string };
      } catch {}
      const holderPid = Number(existing?.pid ?? 0);
      if (holderPid > 0 && isPidAlive(holderPid)) {
        throw new Error(
          `UPLOAD_LOCK_HELD: Active upload process (pid=${holderPid}, label=${String(existing?.label || 'unknown')}) already holds '${lockPath}'`
        );
      }
      if (holderPid <= 0 && Date.now() - st.mtimeMs < 5000) {
        throw new Error(`UPLOAD_LOCK_HELD: Lockfile '${lockPath}' is being initialized by another process`);
      }
      // Stale lock from a dead process — reclaim cleanly and retry once
      safeUnlinkRegularFile(lockPath);
    }
  }
  throw new Error(`UPLOAD_LOCK_HELD: Failed to acquire exclusive lock '${lockPath}'`);
}

function verifyAndLockBackupFile0600(tmpBackupFile: string, finalBackupFile: string): void {
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
  let fd: number | null = null;
  try {
    fd = fs.openSync(tmpBackupFile, flags);
    const st = fs.fstatSync(fd);
    if (!st.isFile()) {
      throw new Error(`BACKUP_GATE_NOT_A_FILE: ${tmpBackupFile}`);
    }
    const currentUid = typeof process.getuid === 'function' ? process.getuid() : null;
    if (currentUid !== null && st.uid !== currentUid) {
      throw new Error(
        `BACKUP_GATE_WRONG_OWNER: '${tmpBackupFile}' is owned by uid ${st.uid}, expected ${currentUid}`
      );
    }
    if (st.size === 0) {
      throw new Error(`BACKUP_GATE_EMPTY_FILE: ${finalBackupFile}`);
    }
    fs.fchmodSync(fd, 0o600);
    fs.closeSync(fd);
    fd = null;
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
    safeUnlinkRegularFile(tmpBackupFile);
    if ((err as NodeJS.ErrnoException).code === 'ELOOP') {
      throw new Error(`PRIVATE_FILE_SYMLINK_FORBIDDEN (backupFile): '${tmpBackupFile}' must not be a symlink`);
    }
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`BACKUP_GATE_EMPTY_FILE: ${finalBackupFile}`);
    }
    throw err;
  }
}

function extractFirstRowFromWranglerJson(stdout: string): Record<string, unknown> {
  const trimmed = stdout.trim();
  const parsed = JSON.parse(trimmed) as unknown;
  if (Array.isArray(parsed) && parsed.length > 0) {
    const first = parsed[0] as { results?: Array<Record<string, unknown>> };
    if (first && Array.isArray(first.results) && first.results.length > 0) {
      return first.results[0];
    }
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const obj = parsed as { results?: Array<Record<string, unknown>> };
    if (Array.isArray(obj.results) && obj.results.length > 0) {
      return obj.results[0];
    }
  }
  throw new Error(`WRANGLER_JSON_NO_ROWS: Unexpected response: ${trimmed.slice(0, 200)}`);
}

function queryRemoteJsonRow(
  exec: CommandExecutor,
  dbName: string,
  sql: string,
  cwd: string
): Record<string, unknown> {
  const res = exec('npx', ['-y', 'wrangler', 'd1', 'execute', dbName, '--remote', '--json', '--command', sql], cwd);
  if (res.status !== 0) {
    throw new Error(`WRANGLER_QUERY_FAILED (exit ${res.status}): ${res.stderr || res.stdout}`);
  }
  return extractFirstRowFromWranglerJson(res.stdout);
}

export function resolveSafeChunkPath(chunksDir: string, entryFile: string): string {
  if (typeof entryFile !== 'string' || entryFile.length === 0) {
    throw new Error('INVALID_CHUNK_FILE_PATH: chunk filename must be a non-empty string');
  }
  if (
    entryFile.includes('\0') ||
    entryFile.includes('/') ||
    entryFile.includes('\\') ||
    entryFile === '.' ||
    entryFile === '..' ||
    path.isAbsolute(entryFile) ||
    path.basename(entryFile) !== entryFile
  ) {
    throw new Error(`INVALID_CHUNK_FILE_PATH: '${entryFile}' contains forbidden path separators or traversal`);
  }
  const resolvedBase = path.resolve(chunksDir);
  const resolvedChunk = path.resolve(resolvedBase, entryFile);
  if (!resolvedChunk.startsWith(resolvedBase + path.sep)) {
    throw new Error(`INVALID_CHUNK_FILE_PATH: '${entryFile}' escapes chunksDir`);
  }
  return resolvedChunk;
}

export function runUploadD1Bulk(opts: UploadD1BulkOptions): UploadD1BulkResult {
  if (!DB_NAME_RE.test(opts.dbName)) {
    throw new Error(`INVALID_DB_NAME: '${opts.dbName}' must match ^[a-zA-Z0-9_-]{1,64}$`);
  }

  const dryRun = Boolean(opts.dryRun);
  const chunksDir = validatePrivateDir(opts.chunksDir, 'chunksDir', {
    enforceMode0700: !dryRun,
    createIfMissing: false,
  });
  const uploadLock = dryRun ? null : acquireUploadLock(chunksDir, 'upload-d1-bulk');
  const onSignal = uploadLock && !uploadLock.inherited
    ? (sig: string) => {
        try {
          uploadLock.release();
        } catch {}
        process.exit(sig === 'SIGINT' ? 130 : 143);
      }
    : null;
  const sigIntHandler = onSignal ? () => onSignal('SIGINT') : null;
  const sigTermHandler = onSignal ? () => onSignal('SIGTERM') : null;
  if (sigIntHandler) process.on('SIGINT', sigIntHandler);
  if (sigTermHandler) process.on('SIGTERM', sigTermHandler);

  try {
  const manifestPath = path.join(chunksDir, 'manifest.json');
  assertNotSymlinkOrForeignFile(manifestPath, 'manifest');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`MANIFEST_NOT_FOUND: ${manifestPath}`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BulkImportManifest;
  if (!Array.isArray(manifest.chunks) || manifest.chunks.length === 0) {
    throw new Error('MANIFEST_EMPTY: manifest.json contains 0 SQL chunks');
  }

  // Verify every chunk file path stays strictly inside chunksDir, exists, matches SHA-256, and contains NO transaction statements
  for (const entry of manifest.chunks) {
    const chunkPath = resolveSafeChunkPath(chunksDir, entry.file);
    assertNotSymlinkOrForeignFile(chunkPath, 'chunkFile');
    if (!fs.existsSync(chunkPath)) {
      throw new Error(`CHUNK_FILE_MISSING: ${chunkPath}`);
    }
    const realBase = fs.realpathSync(chunksDir);
    const realChunk = fs.realpathSync(chunkPath);
    if (!realChunk.startsWith(realBase + path.sep)) {
      throw new Error(`INVALID_CHUNK_FILE_PATH: '${entry.file}' resolves outside chunksDir`);
    }
    const content = fs.readFileSync(realChunk, 'utf8');
    const actualSha = crypto.createHash('sha256').update(content, 'utf8').digest('hex');
    if (actualSha !== entry.sha256) {
      throw new Error(`CHUNK_SHA256_MISMATCH (${entry.file}): expected ${entry.sha256}, got ${actualSha}`);
    }
    if (/^\s*(BEGIN|COMMIT|ROLLBACK)\b/im.test(content)) {
      throw new Error(`CHUNK_CONTAINS_FORBIDDEN_TRANSACTION (${entry.file})`);
    }
  }

  const checkpointPath = path.resolve(opts.checkpointPath ?? path.join(chunksDir, 'upload-checkpoint.json'));
  const backupDir = path.resolve(opts.backupDir ?? path.join(path.dirname(chunksDir), 'backups'));
  const cwd = path.resolve(opts.cwd ?? process.cwd());
  const nowMs = opts.nowMs ?? Date.now();
  const exec = opts.execCommand ?? defaultExecCommand;

  assertNotSymlinkOrForeignFile(checkpointPath, 'checkpoint');
  let checkpoint: UploadCheckpoint | null = null;
  if (fs.existsSync(checkpointPath)) {
    const loaded = JSON.parse(fs.readFileSync(checkpointPath, 'utf8')) as UploadCheckpoint;
    if (
      loaded.dbName !== opts.dbName ||
      loaded.manifestStartRevision !== manifest.startRevision ||
      loaded.manifestEndRevision !== manifest.endRevision ||
      loaded.manifestKeyVersion !== manifest.keyVersion
    ) {
      throw new Error(
        `CHECKPOINT_MISMATCH: Existing checkpoint (${checkpointPath}) belongs to a different db/revision/key_version run.`
      );
    }
    checkpoint = loaded;
  }

  const completedSet = new Set<string>(checkpoint?.completedChunks ?? []);
  const pendingChunks = manifest.chunks.filter((c) => !completedSet.has(c.file));
  const skippedChunks = manifest.chunks.filter((c) => completedSet.has(c.file)).map((c) => c.file);

  let backupFile = checkpoint?.backupFile ?? path.join(backupDir, `${opts.dbName}-backup-${nowMs}.sql`);

  if (dryRun) {
    return {
      dryRun: true,
      dbName: opts.dbName,
      backupFile,
      appliedChunks: pendingChunks.map((c) => c.file),
      skippedChunks,
      totalChunks: manifest.chunks.length,
      checkpointPath,
      verification: null,
    };
  }

  const emit = (
    phase: UploadProgressEvent['phase'],
    current: number,
    total: number,
    percent: number,
    message: string
  ) => {
    if (opts.onProgress) {
      opts.onProgress({ phase, current, total, percent, message });
    }
  };

  // 1. Pre-Flight Check on remote system_meta (only before first chunk if not skipped)
  if (!opts.skipPreflight && completedSet.size === 0) {
    emit('preflight', 0, manifest.chunks.length, 5, `Pre-Flight Check auf '${opts.dbName}'...`);
    const meta = queryRemoteJsonRow(
      exec,
      opts.dbName,
      'SELECT catalog_revision_id, current_key_version, min_write_key_version FROM system_meta WHERE id = 1',
      cwd
    );
    const remoteRev = Number(meta.catalog_revision_id ?? 0);
    const remoteMinWriteKv = Number(meta.min_write_key_version ?? 1);
    if (manifest.startRevision <= remoteRev) {
      throw new Error(
        `PREFLIGHT_REVISION_CONFLICT: startRevision (${manifest.startRevision}) must be > remote catalog_revision_id (${remoteRev})`
      );
    }
    if (manifest.keyVersion < remoteMinWriteKv) {
      throw new Error(
        `PREFLIGHT_KEY_VERSION_STALE: keyVersion (${manifest.keyVersion}) < remote min_write_key_version (${remoteMinWriteKv})`
      );
    }
  }

  // 2. Mandatory Pre-Flight Remote Backup Gate before chunk 1
  let hasVerifiedExistingBackup = false;
  if (checkpoint?.backupFile) {
    assertNotSymlinkOrForeignFile(checkpoint.backupFile, 'backupFile');
    hasVerifiedExistingBackup = fs.existsSync(checkpoint.backupFile);
  }
  if (!checkpoint || !hasVerifiedExistingBackup) {
    emit('backup', 0, manifest.chunks.length, 10, `Backup-Gate: Exportiere '${opts.dbName}' vor Upload...`);
    ensurePrivateDir0700(backupDir, 'backupDir');
    backupFile = path.join(backupDir, `${opts.dbName}-backup-${nowMs}.sql`);
    assertNotSymlinkOrForeignFile(backupFile, 'backupFile');
    const tmpBackupFile = path.join(
      backupDir,
      `.${path.basename(backupFile)}.bkp.${process.pid}.${crypto.randomBytes(8).toString('hex')}`
    );
    const backupRes = exec('npx', ['-y', 'wrangler', 'd1', 'export', opts.dbName, '--remote', `--output=${tmpBackupFile}`], cwd);
    if (backupRes.status !== 0) {
      safeUnlinkRegularFile(tmpBackupFile);
      throw new Error(`BACKUP_GATE_FAILED (exit ${backupRes.status}): ${backupRes.stderr || backupRes.stdout}`);
    }
    verifyAndLockBackupFile0600(tmpBackupFile, backupFile);
    try {
      assertNotSymlinkOrForeignFile(backupFile, 'backupFile');
      fs.renameSync(tmpBackupFile, backupFile);
    } catch (err) {
      safeUnlinkRegularFile(tmpBackupFile);
      throw err;
    }
    checkpoint = {
      dbName: opts.dbName,
      manifestStartRevision: manifest.startRevision,
      manifestEndRevision: manifest.endRevision,
      manifestKeyVersion: manifest.keyVersion,
      backupFile,
      backupCreatedAtMs: nowMs,
      completedChunks: [...completedSet],
      updatedAtMs: nowMs,
    };
    atomicWriteJson(checkpointPath, checkpoint);
  }

  // 3. Apply pending chunks sequentially with atomic checkpointing & D1 daily-write quota protection
  const appliedChunks: string[] = [];
  const totalChunks = manifest.chunks.length;
  const maxDailyWrites = Math.max(0, Number(opts.maxDailyWrites ?? 0));
  let estimatedWritesApplied = 0;

  for (const entry of pendingChunks) {
    const chunkEstWrites = estimateChunkD1Writes(entry);
    if (maxDailyWrites > 0 && estimatedWritesApplied > 0 && estimatedWritesApplied + chunkEstWrites > maxDailyWrites) {
      const resumeAfterMs = computeNextUtcResetMs(Date.now(), 5);
      const remainingChunks = totalChunks - completedSet.size;
      const pctPaused = Math.min(92, 15 + Math.round((completedSet.size / totalChunks) * 75));
      emit(
        'paused',
        completedSet.size,
        totalChunks,
        pctPaused,
        `Sicherheits-Pause bei ~${estimatedWritesApplied} D1-Writes (Reserve für Live-Nutzer geschützt). Noch ${remainingChunks} Pakete offen — Fortsetzung nach 00:05 UTC.`
      );
      return {
        dryRun: false,
        dbName: opts.dbName,
        backupFile,
        appliedChunks,
        skippedChunks,
        totalChunks,
        checkpointPath,
        verification: null,
        pausedByQuota: true,
        pauseReason: 'DAILY_BUDGET_GUARD',
        resumeAfterMs,
        remainingChunks,
        estimatedWritesApplied,
      };
    }

    const doneBefore = completedSet.size;
    const pctStart = Math.min(90, 15 + Math.round((doneBefore / totalChunks) * 75));
    emit(
      'chunk',
      doneBefore + 1,
      totalChunks,
      pctStart,
      `Lade Chunk ${doneBefore + 1}/${totalChunks} (${entry.file}, ${entry.statements} Statements)...`
    );
    const chunkPath = resolveSafeChunkPath(chunksDir, entry.file);
    const realBase = fs.realpathSync(chunksDir);
    const realChunk = fs.realpathSync(chunkPath);
    if (!realChunk.startsWith(realBase + path.sep)) {
      throw new Error(`INVALID_CHUNK_FILE_PATH: '${entry.file}' resolves outside chunksDir`);
    }
    const res = exec('npx', ['-y', 'wrangler', 'd1', 'execute', opts.dbName, '--remote', `--file=${realChunk}`], cwd);
    if (res.status !== 0) {
      const combinedErr = `${res.stderr || ''}\n${res.stdout || ''}`;
      if (isD1DailyWriteQuotaError(combinedErr)) {
        const resumeAfterMs = computeNextUtcResetMs(Date.now(), 5);
        const remainingChunks = totalChunks - completedSet.size;
        const pctPaused = Math.min(92, 15 + Math.round((completedSet.size / totalChunks) * 75));
        emit(
          'paused',
          completedSet.size,
          totalChunks,
          pctPaused,
          `Cloudflare D1 Tageslimit (code: 7500) erreicht. Checkpoint gespeichert (${completedSet.size}/${totalChunks} fertig, ${remainingChunks} offen) — Fortsetzung nach 00:05 UTC.`
        );
        return {
          dryRun: false,
          dbName: opts.dbName,
          backupFile,
          appliedChunks,
          skippedChunks,
          totalChunks,
          checkpointPath,
          verification: null,
          pausedByQuota: true,
          pauseReason: 'D1_QUOTA_7500',
          resumeAfterMs,
          remainingChunks,
          estimatedWritesApplied,
        };
      }
      throw new Error(
        `CHUNK_UPLOAD_FAILED (${entry.file}, exit ${res.status}): ${res.stderr || res.stdout}`
      );
    }
    completedSet.add(entry.file);
    appliedChunks.push(entry.file);
    estimatedWritesApplied += chunkEstWrites;
    checkpoint = {
      ...checkpoint,
      completedChunks: [...completedSet],
      updatedAtMs: Date.now(),
    };
    atomicWriteJson(checkpointPath, checkpoint);
    const pctDone = Math.min(92, 15 + Math.round((completedSet.size / totalChunks) * 75));
    emit('chunk', completedSet.size, totalChunks, pctDone, `Chunk ${entry.file} fertig (${completedSet.size}/${totalChunks})`);
  }

  // 4. Post-Import Row Count & Head Revision Verification
  emit('verify', totalChunks, totalChunks, 95, `Post-Import-Verifikation auf '${opts.dbName}'...`);
  const verifyRow = queryRemoteJsonRow(
    exec,
    opts.dbName,
    'SELECT (SELECT COUNT(*) FROM media_catalog) AS catalog_count, (SELECT COUNT(*) FROM media_sources) AS sources_count, (SELECT catalog_revision_id FROM system_meta WHERE id = 1) AS catalog_revision_id',
    cwd
  );
  const remoteCatalogCount = Number(verifyRow.catalog_count ?? 0);
  const remoteSourcesCount = Number(verifyRow.sources_count ?? 0);
  const remoteCatalogRevisionId = Number(verifyRow.catalog_revision_id ?? 0);

  const expectedMinCatalogRows = Number(manifest.uniqueCatalogRows ?? manifest.catalogRows ?? 0);
  const expectedMinSourcesRows = Number(manifest.uniqueSourcesRows ?? manifest.sourcesRows ?? 0);

  const verified =
    remoteCatalogCount >= expectedMinCatalogRows &&
    remoteSourcesCount >= expectedMinSourcesRows &&
    remoteCatalogRevisionId >= manifest.endRevision;

  if (!verified) {
    throw new Error(
      `POST_IMPORT_VERIFICATION_FAILED: remote=(catalog:${remoteCatalogCount}, sources:${remoteSourcesCount}, rev:${remoteCatalogRevisionId}) vs expected>=(catalog:${expectedMinCatalogRows}, sources:${expectedMinSourcesRows}, rev:${manifest.endRevision})`
    );
  }
  emit('done', totalChunks, totalChunks, 100, `Upload abgeschlossen (${remoteCatalogCount} Katalog, ${remoteSourcesCount} Quellen, Rev ${remoteCatalogRevisionId})`);

  return {
    dryRun: false,
    dbName: opts.dbName,
    backupFile,
    appliedChunks,
    skippedChunks,
    totalChunks: manifest.chunks.length,
    checkpointPath,
    verification: {
      remoteCatalogCount,
      remoteSourcesCount,
      remoteCatalogRevisionId,
      expectedMinCatalogRows,
      expectedMinSourcesRows,
      expectedMinRevisionId: manifest.endRevision,
      verified,
    },
  };
  } finally {
    if (sigIntHandler) process.off('SIGINT', sigIntHandler);
    if (sigTermHandler) process.off('SIGTERM', sigTermHandler);
    uploadLock?.release();
  }
}

function parseUploadCliArgs(argv: string[]): UploadD1BulkOptions {
  let dbName = '';
  let chunksDir = getDefaultOutDir();
  let backupDir: string | undefined;
  let checkpointPath: string | undefined;
  let dryRun = false;
  let skipPreflight = false;
  let maxDailyWrites = 0;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--db') {
      dbName = argv[++i] ?? '';
    } else if (arg === '--chunks-dir') {
      chunksDir = argv[++i] ?? '';
    } else if (arg === '--backup-dir') {
      backupDir = argv[++i] ?? '';
    } else if (arg === '--checkpoint') {
      checkpointPath = argv[++i] ?? '';
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--skip-preflight') {
      skipPreflight = true;
    } else if (arg === '--max-daily-writes') {
      maxDailyWrites = Number(argv[++i] ?? '0');
      if (!Number.isFinite(maxDailyWrites) || maxDailyWrites < 0) {
        throw new Error('INVALID_MAX_DAILY_WRITES: must be >= 0');
      }
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'TelePort V1.4-Final — Cloudflare D1 Bulk Upload Runner (Backup Gate + Resume + Verify)',
          '',
          'Usage:',
          '  npx tsx scripts/upload-d1-bulk.ts --db <DB_NAME> --chunks-dir <dir> [options]',
          '',
          'Options:',
          '  --db <name>                Cloudflare D1 database name (e.g. teleport-db)',
          `  --chunks-dir <dir>         Directory containing manifest.json & 0001.sql.. (default: ${getDefaultOutDir()})`,
          '  --backup-dir <dir>         Directory for mandatory pre-flight D1 export backup',
          '  --checkpoint <path>        Resume checkpoint JSON file path',
          '  --max-daily-writes <N>     Safety pause before exceeding N estimated D1 row writes (e.g. 85000)',
          '  --dry-run                  Verify chunks/SHA-256 and print plan without running wrangler',
          '  --skip-preflight           Skip remote system_meta pre-flight check',
        ].join('\n')
      );
      process.exit(0);
    } else {
      throw new Error(`UNKNOWN_ARGUMENT: ${arg}`);
    }
  }

  if (!dbName) {
    throw new Error('MISSING_ARGUMENT: --db <DB_NAME> is required');
  }

  return { dbName, chunksDir, backupDir, checkpointPath, dryRun, skipPreflight, maxDailyWrites };
}

const isDirectExecution =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  try {
    const opts = parseUploadCliArgs(process.argv.slice(2));
    opts.onProgress = (ev) => {
      process.stdout.write(`PROGRESS_JSON:${JSON.stringify(ev)}\n`);
    };
    const result = runUploadD1Bulk(opts);
    if (result.pausedByQuota) {
      console.log(JSON.stringify({ ok: false, paused: true, ...result }, null, 2));
      process.exit(D1_QUOTA_PAUSE_EXIT_CODE);
    }
    console.log(JSON.stringify({ ok: true, ...result }, null, 2));
  } catch (err) {
    console.error(`[upload-d1-bulk] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
