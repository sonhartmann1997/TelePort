#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  BUCKET_SIZE_CATALOG,
  assertRawKeyBytes32,
  assertValidContractId,
  base64UrlToBytes,
  encryptGcmV2Envelope,
  hexToBytes,
} from '../src/crypto/teleport-crypto-v2';
import { buildCatalogAadV2, buildSourcesAadV2 } from '../src/crypto/teleport-crypto';

/**
 * TelePort V1.4-Final — Local Zero-Knowledge 0x02 Encryption & D1 Bulk SQL Exporter.
 *
 * Security & Contract Invariants (docs/CONTRACT.md §0, §1.2, §4.1–4.3):
 * - Zero-Knowledge: Plaintext metadata & `app_key` never leave the local machine.
 * - No custom crypto: Exclusively delegates to `src/crypto/teleport-crypto-v2.ts`
 *   and `src/crypto/teleport-crypto.ts` (0x02 GCM envelope, 1024-B bucket, canonical v2 AAD).
 * - Key hygiene: `app_key` is accepted ONLY via `TELEPORT_APP_KEY` env, `--app-key-file`,
 *   or `--app-key-stdin` (NEVER as a CLI argument) and zeroized in `finally`.
 * - Streaming input: NDJSON, JSON-Array, CSV, and SQLite (`node:sqlite` cursor) without
 *   loading multi-100-MB inputs into RAM.
 * - D1 compatibility: No `BEGIN TRANSACTION`/`COMMIT` (forbidden by `wrangler d1 execute --remote`),
 *   <= 500 statements and <= 10 MB per chunk, idempotent `ON CONFLICT DO UPDATE`, monotonic
 *   `revision_id`, and final `system_meta.catalog_revision_id` update in the last chunk.
 */

export type InputFormat = 'auto' | 'ndjson' | 'json-array' | 'csv' | 'sqlite';

export interface BulkImportOptions {
  inputPath: string;
  format: InputFormat;
  outDir: string;
  keyVersion: number;
  startRevision: number;
  dryRun: boolean;
  mapInvalidIds: boolean;
  idMapOutPath?: string;
  maxRowsPerChunk: number;
  maxChunkBytes: number;
  sqliteTable?: string;
  nowMs?: number;
  /** Programmatic injection for tests/callers (buffer is zeroized in finally). */
  appKeyBytes?: Uint8Array;
  appKeyFile?: string;
  appKeyStdin?: boolean;
  /** Optional local state file (outside repo) for delta-only updates (skips unchanged rows). */
  stateFilePath?: string;
  /** Optional deferred output path for updated delta state (promoted only after remote upload succeeds). */
  pendingStateOutPath?: string;
  /** Opt-in: emit is_deleted=1 tombstones for entries present in stateFilePath but absent in current input. NEVER enable for multi-channel additive imports! */
  pruneMissing?: boolean;
  /** Opt-in: pack all TV episodes of a season into a single media_sources row (season=S, episode=0) -> 80-90% fewer D1 writes! */
  packSeasons?: boolean;
  /** Multi-row INSERT batch size (1..50, default 25) for 5x-8x faster D1 chunk uploads. */
  multiRowBatchSize?: number;
  /** Optional repo root guard to prevent accidental writes into git tree. */
  repoRoot?: string;
  allowRepoOut?: boolean;
  /** Optional USER_ID_PEPPER (or env USER_ID_PEPPER/USER_HASH_PEPPER) to emit opaque HMAC zk_source_allowlist rows. */
  userIdPepper?: string;
}

export interface ChunkManifestEntry {
  file: string;
  sha256: string;
  bytes: number;
  statements: number;
  catalogRows: number;
  sourcesRows: number;
  allowlistRows?: number;
  includesSystemMetaUpdate: boolean;
}

export interface BulkImportManifest {
  schemaVersion: 2;
  envelopeVersion: '0x02';
  bucketSize: number;
  keyVersion: number;
  startRevision: number;
  endRevision: number;
  totalInputRecords: number;
  catalogRows: number;
  sourcesRows: number;
  uniqueCatalogRows: number;
  uniqueSourcesRows: number;
  tombstoneCatalogRows: number;
  tombstoneSourcesRows: number;
  allowlistRows?: number;
  estimatedD1Writes: number;
  skippedUnchangedRows: number;
  previousDeltaEntriesCount?: number;
  deltaPackModeMismatch?: boolean;
  mappedIdsCount: number;
  chunkCount: number;
  createdAtMs: number;
  chunks: ChunkManifestEntry[];
}

export interface BulkImportResult {
  dryRun: boolean;
  outDir: string;
  manifestPath: string | null;
  idMapOutPath: string | null;
  manifest: BulkImportManifest;
}

interface NormalizedCatalogRow {
  mediaId: string;
  tmdbId: number;
  mediaType: 'movie' | 'tv';
  isDeleted: 0 | 1;
  deletedAt: number;
  updatedAt: number;
  meta: Record<string, unknown>;
}

interface NormalizedSourcesRow {
  mediaId: string;
  tmdbId: number;
  season: number;
  episode: number;
  isDeleted: 0 | 1;
  deletedAt: number;
  updatedAt: number;
  sourcesPayload: Record<string, unknown>;
}

interface NormalizedBatchItem {
  catalog?: NormalizedCatalogRow;
  sources: NormalizedSourcesRow[];
}

const CONTRACT_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const B64U_STRICT_RE = /^[A-Za-z0-9_-]+$/;
const LEGACY_SERIES_ID_RE = /^s_([0-9]+)$/;
const HARD_MAX_ROWS_PER_CHUNK = 500;
const HARD_MAX_CHUNK_BYTES = 10_000_000; // 10 MB hard ceiling for D1 remote file upload
const DEFAULT_MAX_CHUNK_BYTES = 9_500_000;

// ============================================================================
// 0. Private Directory & File Hardening (CWE-377 / CWE-732)
// ============================================================================

/**
 * Resolves the user-private base directory shared with Setup Studio (Flatpak `--filesystem=home`):
 * `$XDG_STATE_HOME/teleport-import` (if absolute) -> `~/.local/state/teleport-import`
 * -> `<tmpdir>/teleport-import-<uid>` fallback.
 */
export function getDefaultImportBaseDir(): string {
  const xdgStateHome = (process.env.XDG_STATE_HOME ?? '').trim();
  if (xdgStateHome && !xdgStateHome.includes('\0') && path.isAbsolute(xdgStateHome)) {
    return path.join(xdgStateHome, 'teleport-import');
  }
  const homeDir = (os.homedir() ?? '').trim();
  if (homeDir && path.isAbsolute(homeDir)) {
    return path.join(homeDir, '.local', 'state', 'teleport-import');
  }
  const uid = typeof process.getuid === 'function' ? process.getuid() : 'user';
  return path.join(os.tmpdir(), `teleport-import-${uid}`);
}

export function getDefaultOutDir(): string {
  return path.join(getDefaultImportBaseDir(), 'chunks');
}

export function getDefaultIdMapOut(): string {
  return path.join(getDefaultImportBaseDir(), 'id-mapping.ndjson');
}

export const DEFAULT_OUT_DIR = getDefaultOutDir();
export const DEFAULT_ID_MAP_OUT = getDefaultIdMapOut();

function isSameOrChildPath(candidate: string, base: string): boolean {
  const rel = path.relative(path.resolve(base), path.resolve(candidate));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function createExclusiveTempPath(targetPath: string, suffix = 'tmp'): string {
  const resolved = path.resolve(targetPath);
  const dir = path.dirname(resolved);
  const base = path.basename(resolved);
  return path.join(dir, `.${base}.${suffix}.${process.pid}.${crypto.randomBytes(8).toString('hex')}`);
}

/**
 * Validates an existing directory (no symlinks, regular directory, owned by current user).
 * When `enforceMode0700` is true, also creates missing segments with `0o700` and tightens
 * the target directory's permissions to `0o700` via an `O_DIRECTORY | O_NOFOLLOW` descriptor.
 */
export function validatePrivateDir(
  dirPath: string,
  label = 'dir',
  options: { enforceMode0700?: boolean; createIfMissing?: boolean; skipChmodIfHome?: boolean } = {}
): string {
  const enforceMode0700 = options.enforceMode0700 ?? true;
  const createIfMissing = options.createIfMissing ?? true;
  const skipChmodIfHome = options.skipChmodIfHome ?? false;
  const resolvedDir = path.resolve(dirPath);
  const currentUid = typeof process.getuid === 'function' ? process.getuid() : null;
  const baseDir = path.resolve(getDefaultImportBaseDir());
  const isHomeDir = (() => {
    const h = (os.homedir() ?? '').trim();
    return Boolean(h) && path.isAbsolute(h) && resolvedDir === path.resolve(h);
  })();

  if (resolvedDir !== baseDir && isSameOrChildPath(resolvedDir, baseDir)) {
    validatePrivateDir(baseDir, 'importBaseDir', { enforceMode0700, createIfMissing });
  }

  let exists = false;
  try {
    const st = fs.lstatSync(resolvedDir);
    if (st.isSymbolicLink()) {
      throw new Error(`PRIVATE_DIR_SYMLINK_FORBIDDEN (${label}): '${resolvedDir}' must not be a symlink`);
    }
    if (!st.isDirectory()) {
      throw new Error(`PRIVATE_DIR_NOT_A_DIRECTORY (${label}): '${resolvedDir}' must be a directory`);
    }
    if (currentUid !== null && st.uid !== currentUid) {
      throw new Error(
        `PRIVATE_DIR_WRONG_OWNER (${label}): '${resolvedDir}' is owned by uid ${st.uid}, expected ${currentUid}`
      );
    }
    exists = true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err;
    }
  }

  if (!exists) {
    if (!createIfMissing) {
      throw new Error(`PRIVATE_DIR_NOT_FOUND (${label}): '${resolvedDir}'`);
    }
    const missingSegments: string[] = [];
    let cursor = resolvedDir;
    while (true) {
      missingSegments.push(cursor);
      const parent = path.dirname(cursor);
      if (parent === cursor) break;
      try {
        fs.lstatSync(parent);
        break;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw err;
        }
        cursor = parent;
      }
    }
    for (let i = missingSegments.length - 1; i >= 0; i--) {
      const seg = missingSegments[i];
      try {
        fs.mkdirSync(seg, { mode: 0o700 });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') {
          throw err;
        }
      }
      const segFlags = fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0) | (fs.constants.O_NOFOLLOW ?? 0);
      let segFd: number | null = null;
      try {
        segFd = fs.openSync(seg, segFlags);
        const segStat = fs.fstatSync(segFd);
        if (!segStat.isDirectory()) {
          throw new Error(`PRIVATE_DIR_NOT_A_DIRECTORY (${label}): '${seg}' must be a directory`);
        }
        if (currentUid !== null && segStat.uid !== currentUid) {
          throw new Error(
            `PRIVATE_DIR_WRONG_OWNER (${label}): '${seg}' is owned by uid ${segStat.uid}, expected ${currentUid}`
          );
        }
        if (enforceMode0700 && (segStat.mode & 0o777) !== 0o700) {
          fs.fchmodSync(segFd, 0o700);
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ELOOP') {
          throw new Error(`PRIVATE_DIR_SYMLINK_FORBIDDEN (${label}): '${seg}' must not be a symlink`);
        }
        throw err;
      } finally {
        if (segFd !== null) {
          fs.closeSync(segFd);
        }
      }
    }
    return resolvedDir;
  }

  const openFlags = fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0) | (fs.constants.O_NOFOLLOW ?? 0);
  let fd: number | null = null;
  try {
    fd = fs.openSync(resolvedDir, openFlags);
    const fstat = fs.fstatSync(fd);
    if (!fstat.isDirectory()) {
      throw new Error(`PRIVATE_DIR_NOT_A_DIRECTORY (${label}): '${resolvedDir}' must be a directory`);
    }
    if (currentUid !== null && fstat.uid !== currentUid) {
      throw new Error(
        `PRIVATE_DIR_WRONG_OWNER (${label}): '${resolvedDir}' is owned by uid ${fstat.uid}, expected ${currentUid}`
      );
    }
    if (enforceMode0700 && !(skipChmodIfHome && isHomeDir) && (fstat.mode & 0o777) !== 0o700) {
      fs.fchmodSync(fd, 0o700);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ELOOP') {
      throw new Error(`PRIVATE_DIR_SYMLINK_FORBIDDEN (${label}): '${resolvedDir}' must not be a symlink`);
    }
    throw err;
  } finally {
    if (fd !== null) {
      fs.closeSync(fd);
    }
  }

  return resolvedDir;
}

export function ensurePrivateDir0700(
  dirPath: string,
  label = 'dir',
  options: { skipChmodIfHome?: boolean } = {}
): string {
  return validatePrivateDir(dirPath, label, {
    enforceMode0700: true,
    createIfMissing: true,
    skipChmodIfHome: options.skipChmodIfHome,
  });
}

export function assertNotSymlinkOrForeignFile(filePath: string, label = 'file'): void {
  const resolved = path.resolve(filePath);
  let st: fs.Stats;
  try {
    st = fs.lstatSync(resolved);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return;
    }
    throw err;
  }
  if (st.isSymbolicLink()) {
    throw new Error(`PRIVATE_FILE_SYMLINK_FORBIDDEN (${label}): '${resolved}' must not be a symlink`);
  }
  if (!st.isFile()) {
    throw new Error(`PRIVATE_FILE_NOT_A_FILE (${label}): '${resolved}' must be a regular file`);
  }
  const currentUid = typeof process.getuid === 'function' ? process.getuid() : null;
  if (currentUid !== null && st.uid !== currentUid) {
    throw new Error(
      `PRIVATE_FILE_WRONG_OWNER (${label}): '${resolved}' is owned by uid ${st.uid}, expected ${currentUid}`
    );
  }
}

export function writeExclusiveFile0600(filePath: string, content: string): void {
  const resolved = path.resolve(filePath);
  const flags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    fs.constants.O_EXCL |
    (fs.constants.O_NOFOLLOW ?? 0);
  let fd: number | null = null;
  try {
    fd = fs.openSync(resolved, flags, 0o600);
    fs.writeFileSync(fd, content, { encoding: 'utf8' });
    fs.fchmodSync(fd, 0o600);
    fs.closeSync(fd);
    fd = null;
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
      try {
        fs.unlinkSync(resolved);
      } catch {}
    }
    throw err;
  }
}

export function writePrivateFileAtomic0600(filePath: string, content: string, label = 'file'): void {
  const resolved = path.resolve(filePath);
  ensurePrivateDir0700(path.dirname(resolved), `${label}Dir`, { skipChmodIfHome: true });
  assertNotSymlinkOrForeignFile(resolved, label);
  const tmpPath = createExclusiveTempPath(resolved, 'tmp');
  try {
    writeExclusiveFile0600(tmpPath, content);
    fs.renameSync(tmpPath, resolved);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

// ============================================================================
// 1. Key Parsing & Zeroization (§4.1)
// ============================================================================

export function parseAppKeyMaterial(rawText: string): Uint8Array {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('APP_KEY_EMPTY: Provide 32-byte app_key as 43-char Base64URL or 64-char hex');
  }
  let bytes: Uint8Array;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    bytes = hexToBytes(trimmed);
  } else if (/^[A-Za-z0-9_-]{43}$/.test(trimmed)) {
    bytes = base64UrlToBytes(trimmed);
  } else {
    throw new Error(
      'APP_KEY_INVALID_FORMAT: Expected 32 raw bytes as 43-char unpadded Base64URL or 64-char hex'
    );
  }
  assertRawKeyBytes32(bytes, 'app_key');
  return bytes;
}

async function readSingleLineFromStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
    });
    process.stdin.on('end', () => {
      const full = Buffer.concat(chunks);
      const line = full.toString('utf8').split(/\r?\n/)[0] ?? '';
      full.fill(0);
      resolve(line);
    });
    process.stdin.on('error', reject);
  });
}

async function resolveAppKeyBytes(opts: BulkImportOptions): Promise<Uint8Array> {
  if (opts.appKeyBytes) {
    const copy = new Uint8Array(opts.appKeyBytes);
    assertRawKeyBytes32(copy, 'app_key');
    return copy;
  }
  if (opts.appKeyFile) {
    const resolved = path.resolve(opts.appKeyFile);
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      throw new Error(`APP_KEY_FILE_NOT_A_FILE: ${resolved}`);
    }
    const raw = fs.readFileSync(resolved, 'utf8');
    return parseAppKeyMaterial(raw);
  }
  if (opts.appKeyStdin) {
    const raw = await readSingleLineFromStdin();
    return parseAppKeyMaterial(raw);
  }
  const envVal = process.env.TELEPORT_APP_KEY;
  if (envVal && envVal.trim().length > 0) {
    return parseAppKeyMaterial(envVal);
  }
  throw new Error(
    'APP_KEY_MISSING: Provide app_key via TELEPORT_APP_KEY env var, --app-key-file <path>, or --app-key-stdin (CLI --app-key is forbidden).'
  );
}

// ============================================================================
// 2. Strict SQLite Escaping & Safety (§4.4)
// ============================================================================

export function sqlQuoteString(value: string): string {
  if (value.includes('\0')) {
    throw new Error('SQL_NUL_BYTE_FORBIDDEN');
  }
  return `'${value.replace(/'/g, "''")}'`;
}

export function sqlSafeInt(value: number, label: string): string {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`SQL_UNSAFE_INT:${label}:${String(value)}`);
  }
  return String(value);
}

export function sqlSafeB64u(value: string, label: string): string {
  if (!value || !B64U_STRICT_RE.test(value)) {
    throw new Error(`SQL_INVALID_B64U:${label}`);
  }
  return sqlQuoteString(value);
}

function buildCatalogValuesTuple(
  row: NormalizedCatalogRow,
  revisionId: number,
  keyVersion: number,
  encryptedMetaB64u: string
): string {
  assertValidContractId(row.mediaId, 'media_id');
  if (row.mediaType !== 'movie' && row.mediaType !== 'tv') {
    throw new Error(`INVALID_MEDIA_TYPE:${String(row.mediaType)}`);
  }
  return (
    `(${sqlQuoteString(row.mediaId)}, ${sqlSafeInt(row.tmdbId, 'tmdb_id')}, ${sqlQuoteString(row.mediaType)}, ` +
    `${sqlSafeInt(revisionId, 'revision_id')}, ${sqlSafeInt(keyVersion, 'key_version')}, ` +
    `${sqlSafeInt(row.isDeleted, 'is_deleted')}, ${sqlSafeInt(row.deletedAt, 'deleted_at')}, ` +
    `${sqlSafeB64u(encryptedMetaB64u, 'encrypted_meta_b64u')}, ${sqlSafeInt(row.updatedAt, 'updated_at')})`
  );
}

function buildCatalogMultiUpsertSql(tuples: string[]): string {
  return (
    `INSERT INTO media_catalog (media_id, tmdb_id, media_type, revision_id, key_version, is_deleted, deleted_at, encrypted_meta_b64u, updated_at) ` +
    `VALUES ${tuples.join(', ')} ` +
    `ON CONFLICT(media_id) DO UPDATE SET ` +
    `tmdb_id = excluded.tmdb_id, media_type = excluded.media_type, revision_id = excluded.revision_id, ` +
    `key_version = excluded.key_version, is_deleted = excluded.is_deleted, deleted_at = excluded.deleted_at, ` +
    `encrypted_meta_b64u = excluded.encrypted_meta_b64u, updated_at = excluded.updated_at ` +
    `WHERE excluded.revision_id >= media_catalog.revision_id;`
  );
}

function buildSourcesValuesTuple(
  row: NormalizedSourcesRow,
  revisionId: number,
  keyVersion: number,
  encryptedSourcesB64u: string
): string {
  assertValidContractId(row.mediaId, 'media_id');
  return (
    `(${sqlQuoteString(row.mediaId)}, ${sqlSafeInt(row.tmdbId, 'tmdb_id')}, ` +
    `${sqlSafeInt(row.season, 'season')}, ${sqlSafeInt(row.episode, 'episode')}, ` +
    `${sqlSafeInt(revisionId, 'revision_id')}, ${sqlSafeInt(keyVersion, 'key_version')}, ` +
    `${sqlSafeInt(row.isDeleted, 'is_deleted')}, ${sqlSafeInt(row.deletedAt, 'deleted_at')}, ` +
    `${sqlSafeB64u(encryptedSourcesB64u, 'encrypted_sources_b64u')}, ${sqlSafeInt(row.updatedAt, 'updated_at')})`
  );
}

function buildSourcesMultiUpsertSql(tuples: string[]): string {
  return (
    `INSERT INTO media_sources (media_id, tmdb_id, season, episode, revision_id, key_version, is_deleted, deleted_at, encrypted_sources_b64u, updated_at) ` +
    `VALUES ${tuples.join(', ')} ` +
    `ON CONFLICT(media_id, season, episode) DO UPDATE SET ` +
    `tmdb_id = excluded.tmdb_id, revision_id = excluded.revision_id, key_version = excluded.key_version, ` +
    `is_deleted = excluded.is_deleted, deleted_at = excluded.deleted_at, ` +
    `encrypted_sources_b64u = excluded.encrypted_sources_b64u, updated_at = excluded.updated_at ` +
    `WHERE excluded.revision_id >= media_sources.revision_id;`
  );
}

function buildSystemMetaUpdateSql(headRevisionId: number, updatedAtMs: number): string {
  return (
    `UPDATE system_meta SET catalog_revision_id = MAX(catalog_revision_id, ${sqlSafeInt(headRevisionId, 'catalog_revision_id')}), ` +
    `updated_at = ${sqlSafeInt(updatedAtMs, 'updated_at')} WHERE id = 1;`
  );
}

function buildCatalogTombstoneSql(
  mediaId: string,
  revisionId: number,
  keyVersion: number,
  deletedAtMs: number,
  encryptedMetaB64u: string
): string {
  assertValidContractId(mediaId, 'media_id');
  const safeRev = sqlSafeInt(revisionId, 'revision_id');
  return (
    `UPDATE media_catalog SET revision_id = ${safeRev}, ` +
    `key_version = ${sqlSafeInt(keyVersion, 'key_version')}, is_deleted = 1, ` +
    `deleted_at = ${sqlSafeInt(deletedAtMs, 'deleted_at')}, ` +
    `encrypted_meta_b64u = ${sqlSafeB64u(encryptedMetaB64u, 'encrypted_meta_b64u')}, ` +
    `updated_at = ${sqlSafeInt(deletedAtMs, 'updated_at')} ` +
    `WHERE media_id = ${sqlQuoteString(mediaId)} AND revision_id <= ${safeRev};`
  );
}

function buildSourcesTombstoneSql(
  mediaId: string,
  season: number,
  episode: number,
  revisionId: number,
  keyVersion: number,
  deletedAtMs: number,
  encryptedSourcesB64u: string
): string {
  assertValidContractId(mediaId, 'media_id');
  const safeRev = sqlSafeInt(revisionId, 'revision_id');
  return (
    `UPDATE media_sources SET revision_id = ${safeRev}, ` +
    `key_version = ${sqlSafeInt(keyVersion, 'key_version')}, is_deleted = 1, ` +
    `deleted_at = ${sqlSafeInt(deletedAtMs, 'deleted_at')}, ` +
    `encrypted_sources_b64u = ${sqlSafeB64u(encryptedSourcesB64u, 'encrypted_sources_b64u')}, ` +
    `updated_at = ${sqlSafeInt(deletedAtMs, 'updated_at')} ` +
    `WHERE media_id = ${sqlQuoteString(mediaId)} AND season = ${sqlSafeInt(season, 'season')} AND episode = ${sqlSafeInt(episode, 'episode')} AND revision_id <= ${safeRev};`
  );
}

/**
 * Estimates Cloudflare D1 row writes including secondary index maintenance:
 * - media_catalog: PK + UNIQUE(tmdb_id,media_type) + 2 secondary indexes (~4 writes/row)
 * - media_sources: PK + 2 secondary indexes (~3 writes/row)
 */
export function estimateD1RowWrites(
  catalogRows: number,
  sourcesRows: number,
  tombstoneCatalogRows = 0,
  tombstoneSourcesRows = 0,
  allowlistRows = 0
): number {
  const totalCatalog = Math.max(0, catalogRows) + Math.max(0, tombstoneCatalogRows);
  const totalSources = Math.max(0, sourcesRows) + Math.max(0, tombstoneSourcesRows);
  const totalAllowlist = Math.max(0, allowlistRows);
  if (totalCatalog === 0 && totalSources === 0 && totalAllowlist === 0) return 0;
  return totalCatalog * 4 + totalSources * 3 + totalAllowlist * 2 + 2;
}

// ============================================================================
// 3. ID Validation & Deterministic Collision-Checked Sanitizing (§4.2)
// ============================================================================

export class MediaIdSanitizer {
  private readonly forward = new Map<string, string>();
  private readonly reverse = new Map<string, string>();
  private readonly mappedEntries: Array<{ original: string; mapped: string; reason: string }> = [];

  constructor(private readonly mapInvalidIds: boolean) {}

  resolve(rawMediaId: string, mediaType: 'movie' | 'tv'): string {
    const trimmed = String(rawMediaId ?? '').trim();
    if (!trimmed) {
      throw new Error('INVALID_MEDIA_ID: empty media_id');
    }

    const legacySeriesMatch = LEGACY_SERIES_ID_RE.exec(trimmed);
    const isValidSyntax = CONTRACT_ID_RE.test(trimmed);

    if (isValidSyntax && !legacySeriesMatch) {
      this.registerNoCollision(trimmed, trimmed);
      return trimmed;
    }

    if (!this.mapInvalidIds) {
      if (legacySeriesMatch) {
        throw new Error(
          `LEGACY_SERIES_ID_FORBIDDEN: '${trimmed}' violates CONTRACT.md §0.2 (use canonical 'tv_${legacySeriesMatch[1]}' or pass --map-invalid-ids)`
        );
      }
      throw new Error(
        `INVALID_MEDIA_ID: '${trimmed}' does not match ^[a-zA-Z0-9_-]{1,64}$ (pass --map-invalid-ids to deterministically map)`
      );
    }

    const existing = this.forward.get(trimmed);
    if (existing) {
      return existing;
    }

    let mapped: string;
    let reason: string;
    if (legacySeriesMatch) {
      mapped = `tv_${legacySeriesMatch[1]}`;
      reason = 'legacy_s_prefix_to_tv';
    } else {
      const prefix = mediaType === 'tv' ? 'tv' : 'm';
      const digest = crypto.createHash('sha256').update(`tp-id-map:v1:${trimmed}`).digest('hex').slice(0, 16);
      mapped = `${prefix}_map_${digest}`;
      reason = 'invalid_chars_or_length_sha256';
    }

    assertValidContractId(mapped, 'mapped_media_id');
    this.registerNoCollision(trimmed, mapped);
    this.mappedEntries.push({ original: trimmed, mapped, reason });
    return mapped;
  }

  private registerNoCollision(original: string, canonical: string): void {
    const prevOwner = this.reverse.get(canonical);
    if (prevOwner !== undefined && prevOwner !== original) {
      throw new Error(
        `ID_MAPPING_COLLISION: '${original}' and '${prevOwner}' both map to '${canonical}'`
      );
    }
    this.forward.set(original, canonical);
    this.reverse.set(canonical, original);
  }

  getMappedCount(): number {
    return this.mappedEntries.length;
  }

  writeMappingFile(filePath: string): void {
    const lines = this.mappedEntries.map((entry) => JSON.stringify(entry)).join('\n');
    writePrivateFileAtomic0600(filePath, lines.length > 0 ? `${lines}\n` : '', 'idMapOutPath');
  }
}

function validateSourceNestedIds(sourcesPayload: Record<string, unknown>, contextLabel: string): void {
  const arr = sourcesPayload.sources;
  if (!Array.isArray(arr)) return;
  for (let i = 0; i < arr.length; i++) {
    const src = arr[i];
    if (!src || typeof src !== 'object') continue;
    const rec = src as Record<string, unknown>;
    if (rec.source_id !== undefined && rec.source_id !== null && String(rec.source_id).trim() !== '') {
      assertValidContractId(String(rec.source_id).trim(), `${contextLabel}.sources[${i}].source_id`);
    }
    if (Array.isArray(rec.extents)) {
      for (let j = 0; j < rec.extents.length; j++) {
        const ext = rec.extents[j] as Record<string, unknown> | null;
        if (ext && ext.slab_id !== undefined && ext.slab_id !== null && String(ext.slab_id).trim() !== '') {
          assertValidContractId(String(ext.slab_id).trim(), `${contextLabel}.sources[${i}].extents[${j}].slab_id`);
        }
      }
    }
  }
}

// ============================================================================
// 4. Record Normalization (Flexible Input -> Strict D1 Contract Rows)
// ============================================================================

function parseNonNegSafeInt(raw: unknown, fallback: number, label: string): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new Error(`INVALID_INT:${label}:${String(raw)}`);
  }
  return n;
}

function normalizeMediaType(raw: unknown, mediaIdHint?: string): 'movie' | 'tv' {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'movie' || s === 'm' || s === 'film') return 'movie';
  if (s === 'tv' || s === 'series' || s === 's' || s === 'show') return 'tv';
  if (mediaIdHint) {
    if (mediaIdHint.startsWith('tv_') || mediaIdHint.startsWith('s_')) return 'tv';
    if (mediaIdHint.startsWith('m_')) return 'movie';
  }
  throw new Error(`INVALID_MEDIA_TYPE: '${String(raw ?? '')}' (expected 'movie' or 'tv')`);
}

function parseJsonObjectMaybe(raw: unknown, label: string): Record<string, unknown> | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      throw new Error(`INVALID_JSON:${label}:${err instanceof Error ? err.message : String(err)}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`INVALID_JSON_OBJECT:${label}: expected JSON object`);
    }
    return parsed as Record<string, unknown>;
  }
  throw new Error(`INVALID_OBJECT:${label}`);
}

function rankSourceResolutionLabel(label: string): number {
  const s = label.toLowerCase();
  if (s.includes('2160') || s === '4k' || s.includes('uhd')) return 400;
  if (s.includes('1080') || s === 'fhd' || s.includes('full hd')) return 300;
  if (s.includes('720')) return 200;
  if (s === 'hd') return 180;
  if (s.includes('576') || s.includes('480') || s.includes('360') || s === 'sd') return 100;
  return 50;
}

function extractResolutionsFromSourcesPayload(payload: Record<string, unknown> | null | undefined): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const out = new Set<string>();
  const scanArr = (arr: unknown) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const raw = String(rec.resolution ?? rec.quality ?? '').trim();
      if (!raw || raw.toLowerCase() === 'unknown') continue;
      out.add(raw);
    }
  };
  scanArr((payload as { sources?: unknown }).sources);
  const packed = (payload as { packed_episodes?: unknown }).packed_episodes;
  if (packed && typeof packed === 'object' && !Array.isArray(packed)) {
    for (const epArr of Object.values(packed as Record<string, unknown>)) {
      scanArr(epArr);
    }
  }
  return Array.from(out).sort((a, b) => rankSourceResolutionLabel(b) - rankSourceResolutionLabel(a) || a.localeCompare(b));
}

function enrichCatalogMetaWithResolutions(metaObj: Record<string, unknown>, resolutions: string[]): void {
  if (!metaObj || resolutions.length === 0) return;
  const existing = new Set<string>();
  if (typeof metaObj.resolution === 'string' && metaObj.resolution.trim()) existing.add(metaObj.resolution.trim());
  if (Array.isArray(metaObj.resolutions)) {
    for (const r of metaObj.resolutions) {
      const s = String(r || '').trim();
      if (s) existing.add(s);
    }
  }
  for (const r of resolutions) {
    const s = String(r || '').trim();
    if (s) existing.add(s);
  }
  const merged = Array.from(existing).sort((a, b) => rankSourceResolutionLabel(b) - rankSourceResolutionLabel(a) || a.localeCompare(b));
  if (merged.length === 0) return;
  metaObj.resolutions = merged;
  if (!metaObj.resolution || typeof metaObj.resolution !== 'string' || !metaObj.resolution.trim()) {
    metaObj.resolution = merged[0];
  }
  if (merged.some((r) => /(?:2160|4k|uhd)/i.test(r))) {
    metaObj.is_4k = true;
  }
}

export function normalizeRecord(
  raw: Record<string, unknown>,
  sanitizer: MediaIdSanitizer,
  nowMs: number,
  recordIndex: number
): NormalizedBatchItem {
  const kind = String(raw.kind ?? raw.record_type ?? '').trim().toLowerCase();
  const tmdbId = parseNonNegSafeInt(raw.tmdb_id ?? raw.tmdbId, -1, `record[${recordIndex}].tmdb_id`);
  if (tmdbId < 0) {
    throw new Error(`MISSING_REQUIRED_FIELD: record[${recordIndex}].tmdb_id`);
  }

  const rawMediaIdInput = String(raw.media_id ?? raw.mediaId ?? '').trim();
  const mediaType = normalizeMediaType(raw.media_type ?? raw.mediaType ?? raw.type, rawMediaIdInput);
  const effectiveRawMediaId = rawMediaIdInput || (mediaType === 'tv' ? `tv_${tmdbId}` : `m_${tmdbId}`);
  const mediaId = sanitizer.resolve(effectiveRawMediaId, mediaType);

  const isDeletedNum = parseNonNegSafeInt(raw.is_deleted ?? raw.isDeleted, 0, `record[${recordIndex}].is_deleted`);
  const isDeleted: 0 | 1 = isDeletedNum === 1 ? 1 : 0;
  const deletedAt = isDeleted === 1 ? parseNonNegSafeInt(raw.deleted_at ?? raw.deletedAt, nowMs, `record[${recordIndex}].deleted_at`) : 0;
  const updatedAt = parseNonNegSafeInt(raw.updated_at ?? raw.updatedAt, nowMs, `record[${recordIndex}].updated_at`);

  const sourcesOut: NormalizedSourcesRow[] = [];

  // Source-only record
  if (kind === 'source' || kind === 'sources' || kind === 'media_sources') {
    const season = parseNonNegSafeInt(raw.season, 0, `record[${recordIndex}].season`);
    const episode = parseNonNegSafeInt(raw.episode, 0, `record[${recordIndex}].episode`);
    const payload = Array.isArray(raw.sources)
      ? { schema_version: 2, tmdb_id: tmdbId, season, episode, sources: raw.sources }
      : parseJsonObjectMaybe(
          raw.sources_payload ?? raw.sources_json ?? raw.payload ?? raw.sources,
          `record[${recordIndex}].sources`
        );
    if (!payload) {
      throw new Error(`MISSING_REQUIRED_FIELD: record[${recordIndex}].sources`);
    }
    validateSourceNestedIds(payload, `record[${recordIndex}]`);
    sourcesOut.push({
      mediaId,
      tmdbId,
      season,
      episode,
      isDeleted,
      deletedAt,
      updatedAt,
      sourcesPayload: payload,
    });
    return { sources: sourcesOut };
  }

  // Catalog record (optionally carrying embedded sources/episodes)
  let metaObj = parseJsonObjectMaybe(raw.meta ?? raw.meta_json ?? raw.details_json, `record[${recordIndex}].meta`);
  if (!metaObj) {
    // Support flat records (e.g., CSV rows with title, year, overview, genres, poster_path, etc.)
    const title = String(raw.title ?? '').trim();
    if (!title && isDeleted === 0) {
      throw new Error(`MISSING_REQUIRED_FIELD: record[${recordIndex}].meta or title`);
    }
    const flatMeta: Record<string, unknown> = {
      media_id: mediaId,
      tmdb_id: tmdbId,
      media_type: mediaType,
      title,
    };
    const optionalFlatKeys = [
      'original_title',
      'year',
      'release_year',
      'release_date',
      'overview',
      'poster_path',
      'backdrop_path',
      'genres',
      'vote_average',
      'fsk',
      'runtime',
      'languages',
    ];
    for (const key of optionalFlatKeys) {
      if (raw[key] !== undefined && raw[key] !== null && raw[key] !== '') {
        flatMeta[key] = raw[key];
      }
    }
    metaObj = flatMeta;
  }

  const catalog: NormalizedCatalogRow = {
    mediaId,
    tmdbId,
    mediaType,
    isDeleted,
    deletedAt,
    updatedAt,
    meta: metaObj,
  };

  // Optional embedded sources_json / sources / episodes_sources on the same record
  const rawSourcesField = raw.sources_payload ?? raw.sources_json ?? raw.sources;
  if (rawSourcesField !== undefined && rawSourcesField !== null && rawSourcesField !== '') {
    if (Array.isArray(rawSourcesField)) {
      const season = parseNonNegSafeInt(raw.season, 0, `record[${recordIndex}].season`);
      const episode = parseNonNegSafeInt(raw.episode, 0, `record[${recordIndex}].episode`);
      const payload: Record<string, unknown> = {
        schema_version: 2,
        tmdb_id: tmdbId,
        season,
        episode,
        sources: rawSourcesField,
      };
      validateSourceNestedIds(payload, `record[${recordIndex}]`);
      if (isDeleted === 0) {
        enrichCatalogMetaWithResolutions(catalog.meta, extractResolutionsFromSourcesPayload(payload));
      }
      sourcesOut.push({
        mediaId,
        tmdbId,
        season,
        episode,
        isDeleted,
        deletedAt,
        updatedAt,
        sourcesPayload: payload,
      });
    } else {
      const parsedPayload = parseJsonObjectMaybe(rawSourcesField, `record[${recordIndex}].sources`);
      if (parsedPayload) {
        const season = parseNonNegSafeInt(parsedPayload.season ?? raw.season, 0, `record[${recordIndex}].season`);
        const episode = parseNonNegSafeInt(parsedPayload.episode ?? raw.episode, 0, `record[${recordIndex}].episode`);
        validateSourceNestedIds(parsedPayload, `record[${recordIndex}]`);
        if (isDeleted === 0) {
          enrichCatalogMetaWithResolutions(catalog.meta, extractResolutionsFromSourcesPayload(parsedPayload));
        }
        sourcesOut.push({
          mediaId,
          tmdbId,
          season,
          episode,
          isDeleted,
          deletedAt,
          updatedAt,
          sourcesPayload: parsedPayload,
        });
      }
    }
  }

  return { catalog, sources: sourcesOut };
}

// ============================================================================
// 5. Streaming Input Adapters (NDJSON, JSON-Array, CSV, SQLite) (§4.2)
// ============================================================================

export function detectInputFormat(inputPath: string, explicit: InputFormat): Exclude<InputFormat, 'auto'> {
  if (explicit !== 'auto') return explicit;
  const ext = path.extname(inputPath).toLowerCase();
  if (ext === '.ndjson' || ext === '.jsonl') return 'ndjson';
  if (ext === '.json') return 'json-array';
  if (ext === '.csv') return 'csv';
  if (ext === '.db' || ext === '.sqlite' || ext === '.sqlite3') return 'sqlite';
  throw new Error(`UNKNOWN_INPUT_FORMAT: Cannot auto-detect format for '${inputPath}'; pass --format ndjson|json-array|csv|sqlite`);
}

async function* streamNdjsonRecords(filePath: string): AsyncGenerator<Record<string, unknown>> {
  const stream = fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let lineNo = 0;
  try {
    for await (const line of rl) {
      lineNo++;
      const trimmed = line.trim();
      if (!trimmed) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch (err) {
        throw new Error(`NDJSON_PARSE_ERROR at line ${lineNo}: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`NDJSON_NOT_OBJECT at line ${lineNo}`);
      }
      yield parsed as Record<string, unknown>;
    }
  } finally {
    rl.close();
    stream.destroy();
  }
}

/**
 * True streaming top-level JSON array parser (`[ {...}, {...} ]`) over `fs.createReadStream`.
 * Never loads the full file into memory.
 */
async function* streamJsonArrayRecords(filePath: string): AsyncGenerator<Record<string, unknown>> {
  const stream = fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 });
  let startedArray = false;
  let finishedArray = false;
  let inString = false;
  let escaped = false;
  let depth = 0;
  let currentElem = '';
  let elemIndex = 0;

  try {
    for await (const rawChunk of stream) {
      const chunk = typeof rawChunk === 'string' ? rawChunk : rawChunk.toString('utf8');
      for (let i = 0; i < chunk.length; i++) {
        const ch = chunk[i];

        if (!startedArray) {
          if (ch === '\uFEFF' || ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') continue;
          if (ch !== '[') {
            throw new Error(`JSON_ARRAY_EXPECTED_OPEN_BRACKET: got '${ch}'`);
          }
          startedArray = true;
          continue;
        }

        if (finishedArray) {
          if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') continue;
          throw new Error(`JSON_ARRAY_TRAILING_CONTENT: unexpected '${ch}' after ']'`);
        }

        if (depth === 0) {
          if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === ',') continue;
          if (ch === ']') {
            finishedArray = true;
            continue;
          }
          if (ch !== '{') {
            throw new Error(`JSON_ARRAY_ELEMENT_NOT_OBJECT at index ${elemIndex}: got '${ch}'`);
          }
          depth = 1;
          currentElem = '{';
          inString = false;
          escaped = false;
          continue;
        }

        currentElem += ch;
        if (inString) {
          if (escaped) {
            escaped = false;
          } else if (ch === '\\') {
            escaped = true;
          } else if (ch === '"') {
            inString = false;
          }
        } else {
          if (ch === '"') {
            inString = true;
          } else if (ch === '{') {
            depth++;
          } else if (ch === '}') {
            depth--;
            if (depth === 0) {
              let parsed: unknown;
              try {
                parsed = JSON.parse(currentElem);
              } catch (err) {
                throw new Error(
                  `JSON_ARRAY_PARSE_ERROR at index ${elemIndex}: ${err instanceof Error ? err.message : String(err)}`
                );
              }
              currentElem = '';
              elemIndex++;
              if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                throw new Error(`JSON_ARRAY_ELEMENT_NOT_OBJECT at index ${elemIndex - 1}`);
              }
              yield parsed as Record<string, unknown>;
            }
          }
        }
      }
    }
    if (!startedArray || !finishedArray || depth !== 0) {
      throw new Error('JSON_ARRAY_UNEXPECTED_EOF');
    }
  } finally {
    stream.destroy();
  }
}

/**
 * RFC-4180 streaming CSV parser over `fs.createReadStream` (supports quoted fields,
 * escaped `""`, and embedded newlines without reading the whole file into memory).
 */
async function* streamCsvRecords(filePath: string): AsyncGenerator<Record<string, unknown>> {
  const stream = fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 });
  let headers: string[] | null = null;
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let pendingQuote = false;
  let isFirstChar = true;

  const flushRow = (): Record<string, unknown> | null => {
    row.push(field);
    field = '';
    const nonEmpty = row.some((cell) => cell.trim() !== '');
    if (!nonEmpty) {
      row = [];
      return null;
    }
    if (!headers) {
      headers = row.map((h) => h.trim());
      row = [];
      return null;
    }
    const obj: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c];
      if (!key) continue;
      obj[key] = c < row.length ? row[c] : '';
    }
    row = [];
    return obj;
  };

  try {
    for await (const rawChunk of stream) {
      const chunk = typeof rawChunk === 'string' ? rawChunk : rawChunk.toString('utf8');
      for (let i = 0; i < chunk.length; i++) {
        let ch = chunk[i];
        if (isFirstChar) {
          isFirstChar = false;
          if (ch === '\uFEFF') continue;
        }

        if (pendingQuote) {
          pendingQuote = false;
          if (ch === '"') {
            field += '"';
            continue;
          }
          inQuotes = false;
          // fall through to process `ch` outside quotes
        }

        if (inQuotes) {
          if (ch === '"') {
            pendingQuote = true;
          } else {
            field += ch;
          }
          continue;
        }

        if (ch === '"' && field.length === 0) {
          inQuotes = true;
        } else if (ch === ',') {
          row.push(field);
          field = '';
        } else if (ch === '\r') {
          // ignore CR; LF handles row break
        } else if (ch === '\n') {
          const rec = flushRow();
          if (rec) yield rec;
        } else {
          field += ch;
        }
      }
    }

    if (pendingQuote) {
      inQuotes = false;
    }
    if (inQuotes) {
      throw new Error('CSV_UNTERMINATED_QUOTE');
    }
    if (field.length > 0 || row.length > 0) {
      const rec = flushRow();
      if (rec) yield rec;
    }
  } finally {
    stream.destroy();
  }
}

/**
 * Cursor-based SQLite streaming adapter via Node built-in `node:sqlite`.
 * Supports:
 * - Explicit `--sqlite-table <table>`
 * - Standard plaintext tables `media_catalog` + `media_sources`
 * - Legacy D1 dump tables `movies` + `series`
 */
async function* streamSqliteRecords(filePath: string, explicitTable?: string): AsyncGenerator<Record<string, unknown>> {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(filePath, { open: true, readOnly: true });
  try {
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>
    ).map((r) => String(r.name));
    const tableSet = new Set(tables);

    if (explicitTable) {
      if (!/^[a-zA-Z0-9_]+$/.test(explicitTable) || !tableSet.has(explicitTable)) {
        throw new Error(`SQLITE_TABLE_NOT_FOUND: '${explicitTable}'`);
      }
      const stmt = db.prepare(`SELECT * FROM "${explicitTable}"`);
      for (const row of stmt.iterate() as Iterable<Record<string, unknown>>) {
        yield { ...row };
      }
      return;
    }

    let yieldedAnyTable = false;
    if (tableSet.has('media_catalog')) {
      yieldedAnyTable = true;
      for (const row of db.prepare('SELECT * FROM media_catalog').iterate() as Iterable<Record<string, unknown>>) {
        yield { kind: 'catalog', ...row };
      }
    }
    if (tableSet.has('media_sources')) {
      yieldedAnyTable = true;
      for (const row of db.prepare('SELECT * FROM media_sources').iterate() as Iterable<Record<string, unknown>>) {
        yield { kind: 'sources', ...row };
      }
    }
    if (tableSet.has('movies')) {
      yieldedAnyTable = true;
      for (const row of db.prepare('SELECT * FROM movies').iterate() as Iterable<Record<string, unknown>>) {
        yield {
          kind: 'catalog',
          media_id: `m_${row.tmdb_id}`,
          tmdb_id: row.tmdb_id,
          media_type: 'movie',
          meta_json: row.details_json ?? undefined,
          title: row.title,
          release_year: row.release_year,
          overview: row.overview,
          updated_at: row.updated_at,
        };
      }
    }
    if (tableSet.has('series')) {
      yieldedAnyTable = true;
      for (const row of db.prepare('SELECT * FROM series').iterate() as Iterable<Record<string, unknown>>) {
        yield {
          kind: 'catalog',
          media_id: `tv_${row.tmdb_id}`,
          tmdb_id: row.tmdb_id,
          media_type: 'tv',
          meta_json: row.details_json ?? undefined,
          title: row.title,
          release_year: row.release_year,
          overview: row.overview,
          updated_at: row.updated_at,
        };
      }
    }

    if (!yieldedAnyTable) {
      throw new Error(
        `SQLITE_NO_RECOGNIZED_TABLES: Found [${tables.join(', ')}]. Expected media_catalog/media_sources or movies/series, or pass --sqlite-table <table>.`
      );
    }
  } finally {
    db.close();
  }
}

export function streamInputRecords(
  inputPath: string,
  format: Exclude<InputFormat, 'auto'>,
  sqliteTable?: string
): AsyncGenerator<Record<string, unknown>> {
  switch (format) {
    case 'ndjson':
      return streamNdjsonRecords(inputPath);
    case 'json-array':
      return streamJsonArrayRecords(inputPath);
    case 'csv':
      return streamCsvRecords(inputPath);
    case 'sqlite':
      return streamSqliteRecords(inputPath, sqliteTable);
  }
}

// ============================================================================
// 6. Chunked SQL Writer (No BEGIN/COMMIT, <= 500 rows, <= 10 MB) (§4.4)
// ============================================================================

class SqlChunkWriter {
  private chunkIndex = 0;
  private buffer: string[] = [];
  private bufferBytes = 0;
  private chunkCatalogRows = 0;
  private chunkSourcesRows = 0;
  private chunkAllowlistRows = 0;
  private chunkRowCount = 0;
  private chunkStateKeys = new Set<string>();
  readonly entries: ChunkManifestEntry[] = [];
  readonly stateKeysByChunk: Record<string, string[]> = {};

  constructor(
    private readonly outDir: string,
    private readonly dryRun: boolean,
    private readonly maxRowsPerChunk: number,
    private readonly maxChunkBytes: number
  ) {
    if (!this.dryRun) {
      ensurePrivateDir0700(this.outDir, 'outDir');
    }
  }

  addStatement(
    sql: string,
    kind: 'catalog' | 'sources' | 'meta' | 'allowlist',
    rowCount = 1,
    stateKeys?: Iterable<string>
  ): void {
    // Hard safety guard: never allow transaction statements in remote D1 chunk files
    if (/^\s*(BEGIN|COMMIT|ROLLBACK)\b/i.test(sql)) {
      throw new Error('D1_TRANSACTION_STATEMENT_FORBIDDEN');
    }
    const line = `${sql}\n`;
    const lineBytes = Buffer.byteLength(line, 'utf8');
    if (lineBytes > this.maxChunkBytes) {
      throw new Error(`SINGLE_STATEMENT_EXCEEDS_CHUNK_LIMIT: ${lineBytes} > ${this.maxChunkBytes}`);
    }

    const effectiveRows = Math.max(1, rowCount);
    const wouldExceedRows = this.chunkRowCount + effectiveRows > this.maxRowsPerChunk;
    const wouldExceedBytes = this.bufferBytes + lineBytes > this.maxChunkBytes;
    if (this.buffer.length > 0 && (wouldExceedRows || wouldExceedBytes)) {
      this.flush(false);
    }

    this.buffer.push(line);
    this.bufferBytes += lineBytes;
    this.chunkRowCount += effectiveRows;
    if (kind === 'catalog') this.chunkCatalogRows += effectiveRows;
    if (kind === 'sources') this.chunkSourcesRows += effectiveRows;
    if (kind === 'allowlist') this.chunkAllowlistRows += effectiveRows;
    if (stateKeys) {
      for (const k of stateKeys) {
        if (k) this.chunkStateKeys.add(k);
      }
    }
  }

  finalizeWithSystemMeta(metaSql: string, extraStatements: string[] = []): void {
    this.addStatement(metaSql, 'meta');
    for (const extraSql of extraStatements) {
      if (!extraSql || !extraSql.trim()) continue;
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)\b/i.test(extraSql)) {
        throw new Error('D1_TRANSACTION_STATEMENT_FORBIDDEN');
      }
      const line = `${extraSql.trim()}\n`;
      this.buffer.push(line);
      this.bufferBytes += Buffer.byteLength(line, 'utf8');
    }
    this.flush(true);
  }

  finalizeExtraOnly(extraStatements: string[] = []): void {
    for (const extraSql of extraStatements) {
      if (!extraSql || !extraSql.trim()) continue;
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)\b/i.test(extraSql)) {
        throw new Error('D1_TRANSACTION_STATEMENT_FORBIDDEN');
      }
      const line = `${extraSql.trim()}\n`;
      this.buffer.push(line);
      this.bufferBytes += Buffer.byteLength(line, 'utf8');
    }
    this.flush(false);
  }

  private flush(includesSystemMetaUpdate: boolean): void {
    if (this.buffer.length === 0) return;
    this.chunkIndex++;
    const fileName = `${String(this.chunkIndex).padStart(4, '0')}.sql`;
    const content = this.buffer.join('');
    const bytes = Buffer.byteLength(content, 'utf8');
    const sha256 = crypto.createHash('sha256').update(content, 'utf8').digest('hex');

    if (!this.dryRun) {
      writeExclusiveFile0600(path.join(this.outDir, fileName), content);
    }

    this.entries.push({
      file: fileName,
      sha256,
      bytes,
      statements: this.buffer.length,
      catalogRows: this.chunkCatalogRows,
      sourcesRows: this.chunkSourcesRows,
      ...(this.chunkAllowlistRows > 0 ? { allowlistRows: this.chunkAllowlistRows } : {}),
      includesSystemMetaUpdate,
    });
    if (this.chunkStateKeys.size > 0) {
      this.stateKeysByChunk[fileName] = Array.from(this.chunkStateKeys);
    }

    this.buffer = [];
    this.bufferBytes = 0;
    this.chunkCatalogRows = 0;
    this.chunkSourcesRows = 0;
    this.chunkAllowlistRows = 0;
    this.chunkRowCount = 0;
    this.chunkStateKeys.clear();
  }
}

// ============================================================================
// 7. Main Pipeline Function
// ============================================================================

function assertPathOutsideRepo(targetPath: string, repoRoot: string | undefined, label: string, allowRepoOut: boolean): void {
  if (!repoRoot || allowRepoOut) return;
  const resolvedTarget = path.resolve(targetPath);
  const resolvedRepo = path.resolve(repoRoot);
  const rel = path.relative(resolvedRepo, resolvedTarget);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    throw new Error(
      `OUTPUT_INSIDE_REPO_FORBIDDEN (${label}): '${resolvedTarget}' is inside repo '${resolvedRepo}'. Use an external private path like ${getDefaultImportBaseDir()}/ (or pass --allow-repo-out).`
    );
  }
}

function stableStringify(val: unknown): string {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map((v) => stableStringify(v)).join(',')}]`;
  const obj = val as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

function computeLocalDeltaHash(parts: unknown): string {
  return crypto.createHash('sha256').update(stableStringify(parts), 'utf8').digest('hex');
}

export function computeZkSourceAllowlistHash(pepper: string, canonicalRef: string): string {
  const cleanPepper = String(pepper || '').trim();
  const cleanRef = String(canonicalRef || '').trim().replace(/^tg_export_/i, 'tg_export_');
  if (!cleanPepper || !cleanRef) {
    throw new Error('INVALID_ZK_ALLOWLIST_HASH_INPUT');
  }
  return crypto
    .createHmac('sha256', cleanPepper)
    .update(`tp_zk_src_allow_v1:${cleanRef}`, 'utf8')
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export interface LocalDeltaState {
  version: 1;
  updatedAtMs: number;
  packSeasons?: boolean;
  zkAllowlistSynced?: boolean;
  entries: Record<string, string>;
  chunkStateKeys?: Record<string, string[]>;
}

export function inferDeltaStatePackSeasons(state: LocalDeltaState | null | undefined): boolean | null {
  if (!state || typeof state !== 'object') return null;
  if (typeof state.packSeasons === 'boolean') return state.packSeasons;
  let packedCount = 0;
  let unpackedCount = 0;
  for (const key of Object.keys(state.entries || {})) {
    if (!key.startsWith('src:')) continue;
    const lastColon = key.lastIndexOf(':');
    const secondLastColon = lastColon > 4 ? key.lastIndexOf(':', lastColon - 1) : -1;
    if (secondLastColon <= 4) continue;
    const season = Number(key.slice(secondLastColon + 1, lastColon));
    const episode = Number(key.slice(lastColon + 1));
    if (!Number.isSafeInteger(season) || season <= 0 || !Number.isSafeInteger(episode)) continue;
    if (episode === 0) packedCount++;
    else if (episode > 0) unpackedCount++;
  }
  if (packedCount > 0 && unpackedCount === 0) return true;
  if (unpackedCount > 0 && packedCount === 0) return false;
  if (packedCount > 0 || unpackedCount > 0) return packedCount >= unpackedCount;
  return null;
}

function loadLocalDeltaState(stateFilePath: string): LocalDeltaState {
  assertNotSymlinkOrForeignFile(stateFilePath, 'stateFile');
  if (!fs.existsSync(stateFilePath)) {
    return { version: 1, updatedAtMs: 0, entries: {} };
  }
  const parsed = JSON.parse(fs.readFileSync(stateFilePath, 'utf8')) as Partial<LocalDeltaState>;
  return {
    version: 1,
    updatedAtMs: Number(parsed.updatedAtMs ?? 0),
    ...(typeof parsed.packSeasons === 'boolean' ? { packSeasons: parsed.packSeasons } : {}),
    ...(typeof parsed.zkAllowlistSynced === 'boolean' ? { zkAllowlistSynced: parsed.zkAllowlistSynced } : {}),
    entries: parsed.entries && typeof parsed.entries === 'object' ? { ...parsed.entries } : {},
  };
}

function saveLocalDeltaState(stateFilePath: string, state: LocalDeltaState): void {
  writePrivateFileAtomic0600(stateFilePath, `${JSON.stringify(state, null, 2)}\n`, 'stateFile');
}

/**
 * Promotes delta state entries from a deferred `pending-import-state.json` into `stateFilePath`.
 * - When `fullCommit` is true, writes the full pending state (stripping transient `chunkStateKeys`).
 * - When `fullCommit` is false (e.g. quota pause exit 42 or abort), merges ONLY the keys belonging
 *   to `completedChunks` so already-uploaded chunks are never re-uploaded even if the checkpoint is discarded.
 */
export function promoteCompletedChunksIntoDeltaState(
  stateFilePath: string,
  pendingStatePath: string,
  completedChunks: Iterable<string>,
  fullCommit = false
): { promotedEntries: number; removedEntries: number } {
  if (!fs.existsSync(pendingStatePath)) {
    return { promotedEntries: 0, removedEntries: 0 };
  }
  assertNotSymlinkOrForeignFile(pendingStatePath, 'pendingState');
  const pending = JSON.parse(fs.readFileSync(pendingStatePath, 'utf8')) as Partial<LocalDeltaState>;
  const pendingEntries = pending.entries && typeof pending.entries === 'object' ? pending.entries : {};

  if (fullCommit) {
    const cleanState: LocalDeltaState = {
      version: 1,
      updatedAtMs: Number(pending.updatedAtMs ?? Date.now()),
      ...(typeof pending.packSeasons === 'boolean' ? { packSeasons: pending.packSeasons } : {}),
      ...(typeof pending.zkAllowlistSynced === 'boolean' ? { zkAllowlistSynced: pending.zkAllowlistSynced } : {}),
      entries: { ...pendingEntries },
    };
    saveLocalDeltaState(stateFilePath, cleanState);
    return { promotedEntries: Object.keys(cleanState.entries).length, removedEntries: 0 };
  }

  const chunkMap =
    pending.chunkStateKeys && typeof pending.chunkStateKeys === 'object' ? pending.chunkStateKeys : null;
  if (!chunkMap) {
    return { promotedEntries: 0, removedEntries: 0 };
  }

  const current = loadLocalDeltaState(stateFilePath);
  let promotedEntries = 0;
  let removedEntries = 0;
  for (const chunkFile of completedChunks) {
    const keys = chunkMap[chunkFile];
    if (!Array.isArray(keys)) continue;
    for (const k of keys) {
      if (typeof k !== 'string' || !k) continue;
      if (Object.prototype.hasOwnProperty.call(pendingEntries, k)) {
        if (current.entries[k] !== pendingEntries[k]) {
          current.entries[k] = pendingEntries[k];
          promotedEntries++;
        }
      } else if (Object.prototype.hasOwnProperty.call(current.entries, k)) {
        delete current.entries[k];
        removedEntries++;
      }
    }
  }
  if (promotedEntries > 0 || removedEntries > 0) {
    current.updatedAtMs = Date.now();
    if (typeof pending.packSeasons === 'boolean') {
      current.packSeasons = pending.packSeasons;
    }
    // Keep existing zkAllowlistSynced status on partial promotion (full allowlist seed finishes in the final chunk).
    saveLocalDeltaState(stateFilePath, current);
  }
  return { promotedEntries, removedEntries };
}

export async function runBulkCatalogImport(opts: BulkImportOptions): Promise<BulkImportResult> {
  if (!Number.isSafeInteger(opts.keyVersion) || opts.keyVersion < 1) {
    throw new Error(`INVALID_KEY_VERSION: expected integer >= 1, got ${String(opts.keyVersion)}`);
  }
  if (!Number.isSafeInteger(opts.startRevision) || opts.startRevision < 1) {
    throw new Error(`INVALID_START_REVISION: expected integer >= 1, got ${String(opts.startRevision)}`);
  }
  if (
    !Number.isSafeInteger(opts.maxRowsPerChunk) ||
    opts.maxRowsPerChunk < 1 ||
    opts.maxRowsPerChunk > HARD_MAX_ROWS_PER_CHUNK
  ) {
    throw new Error(`INVALID_MAX_ROWS_PER_CHUNK: must be 1..${HARD_MAX_ROWS_PER_CHUNK}`);
  }
  if (
    !Number.isSafeInteger(opts.maxChunkBytes) ||
    opts.maxChunkBytes < 1024 ||
    opts.maxChunkBytes > HARD_MAX_CHUNK_BYTES
  ) {
    throw new Error(`INVALID_MAX_CHUNK_BYTES: must be 1024..${HARD_MAX_CHUNK_BYTES}`);
  }

  const inputPath = path.resolve(opts.inputPath);
  if (!fs.existsSync(inputPath)) {
    throw new Error(`INPUT_FILE_NOT_FOUND: ${inputPath}`);
  }

  const resolvedFormat = detectInputFormat(inputPath, opts.format);
  const outDir = path.resolve(opts.outDir || getDefaultOutDir());
  const idMapOutPath = opts.mapInvalidIds ? path.resolve(opts.idMapOutPath || getDefaultIdMapOut()) : null;
  const stateFilePath = opts.stateFilePath ? path.resolve(opts.stateFilePath) : null;
  const pendingStateOutPath = opts.pendingStateOutPath ? path.resolve(opts.pendingStateOutPath) : null;

  if (!opts.dryRun) {
    assertPathOutsideRepo(outDir, opts.repoRoot, 'outDir', Boolean(opts.allowRepoOut));
    if (idMapOutPath) {
      assertPathOutsideRepo(idMapOutPath, opts.repoRoot, 'idMapOutPath', Boolean(opts.allowRepoOut));
    }
    if (stateFilePath) {
      assertPathOutsideRepo(stateFilePath, opts.repoRoot, 'stateFilePath', Boolean(opts.allowRepoOut));
    }
    if (pendingStateOutPath) {
      assertPathOutsideRepo(pendingStateOutPath, opts.repoRoot, 'pendingStateOutPath', Boolean(opts.allowRepoOut));
    }
  }
  // Validate app_key BEFORE deleting any existing resumable chunks/checkpoints in outDir!
  let appKey: Uint8Array | null = null;
  if (!opts.dryRun || opts.appKeyBytes || opts.appKeyFile || opts.appKeyStdin || process.env.TELEPORT_APP_KEY) {
    appKey = await resolveAppKeyBytes(opts);
  }

  if (!opts.dryRun) {
    // Validate existing outDir (no symlinks, owner match, 0700) before cleaning stale chunk files
    let outDirExists = false;
    try {
      fs.lstatSync(outDir);
      outDirExists = true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }
    if (outDirExists) {
      ensurePrivateDir0700(outDir, 'outDir');
      for (const existing of fs.readdirSync(outDir)) {
        if (
          /^\d{4}\.sql$/.test(existing) ||
          existing === 'upload-checkpoint.json' ||
          existing === 'manifest.json' ||
          existing === 'pending-import-state.json'
        ) {
          const existingPath = path.join(outDir, existing);
          assertNotSymlinkOrForeignFile(existingPath, 'staleOutput');
          fs.unlinkSync(existingPath);
        }
      }
    }
  }

  const sanitizer = new MediaIdSanitizer(opts.mapInvalidIds);
  const writer = new SqlChunkWriter(outDir, opts.dryRun, opts.maxRowsPerChunk, opts.maxChunkBytes);
  const nowMs = opts.nowMs ?? Date.now();
  const deltaState = stateFilePath ? loadLocalDeltaState(stateFilePath) : null;
  const previousDeltaEntriesCount = deltaState ? Object.keys(deltaState.entries).length : 0;
  const hadPreviousDeltaEntries = previousDeltaEntriesCount > 0;
  const prevDeltaPackMode = deltaState ? inferDeltaStatePackSeasons(deltaState) : null;
  const deltaPackModeMismatch = Boolean(
    deltaState && hadPreviousDeltaEntries && prevDeltaPackMode !== null && prevDeltaPackMode !== Boolean(opts.packSeasons)
  );
  // Only re-seed zk_source_allowlist for ALL rows on an initial import or one-time upgrade from a pre-allowlist state file.
  // Once zkAllowlistSynced is true, delta runs emit zk_source_allowlist ONLY for newly emitted/changed source rows!
  const needsFullZkAllowlistSeed = !deltaState || !hadPreviousDeltaEntries || deltaState.zkAllowlistSynced !== true;
  const seenStateKeys = deltaState ? new Set<string>() : null;

  const batchSize = Math.max(1, Math.min(50, Math.floor(Number(opts.multiRowBatchSize ?? 25) || 25)));
  // Cloudflare D1 hard limit: SQLITE_MAX_SQL_LENGTH = 100 KB -> keep every single multi-row INSERT <= 75 KB!
  const MAX_MULTI_INSERT_BYTES = 75_000;
  const catalogTupleBatch: string[] = [];
  const catalogBatchStateKeys: string[] = [];
  let catalogBatchBytes = 0;
  const sourcesTupleBatch: string[] = [];
  const sourcesBatchStateKeys: string[] = [];
  const sourcesBatchZkRefs = new Map<string, string>();
  let sourcesBatchBytes = 0;
  let allowlistRows = 0;
  let zkAllowlistSchemaEmitted = false;
  const emittedZkAllowlistRefs = new Set<string>();
  const discoveredStorageChannels = new Set<string>();
  const discoveredZkSourceRefs = new Map<string, string>();
  const zkAllowlistPepper = String(
    opts.userIdPepper ?? process.env.USER_ID_PEPPER ?? process.env.USER_HASH_PEPPER ?? ''
  ).trim();
  const emitZkAllowlistRefs = (refs: Map<string, string>) => {
    const freshRefs = new Map<string, string>();
    for (const [ref, ch] of refs.entries()) {
      if (!emittedZkAllowlistRefs.has(ref)) {
        freshRefs.set(ref, ch);
      }
    }
    if (freshRefs.size === 0) return;
    if (!zkAllowlistPepper) {
      throw new Error(
        'USER_ID_PEPPER_REQUIRED: USER_ID_PEPPER (Umgebungsvariable USER_ID_PEPPER oder opts.userIdPepper) ist zwingend erforderlich, um die opake zk_source_allowlist beim Bulk-Import zu erzeugen.'
      );
    }
    const zkStmts = buildZkSourceAllowlistSqlStatements(
      freshRefs,
      zkAllowlistPepper,
      nowMs,
      200,
      !zkAllowlistSchemaEmitted
    );
    zkAllowlistSchemaEmitted = true;
    for (const zStmt of zkStmts) {
      if (zStmt.isAllowlistData) {
        allowlistRows += zStmt.rowCount;
        writer.addStatement(zStmt.sql, 'allowlist', zStmt.rowCount);
      } else {
        writer.addStatement(zStmt.sql, 'meta', zStmt.rowCount);
      }
    }
    for (const ref of freshRefs.keys()) {
      emittedZkAllowlistRefs.add(ref);
    }
  };
  const flushCatalogBatch = () => {
    if (catalogTupleBatch.length === 0) return;
    writer.addStatement(
      buildCatalogMultiUpsertSql(catalogTupleBatch),
      'catalog',
      catalogTupleBatch.length,
      catalogBatchStateKeys
    );
    catalogTupleBatch.length = 0;
    catalogBatchStateKeys.length = 0;
    catalogBatchBytes = 0;
  };
  const flushSourcesBatch = () => {
    if (sourcesTupleBatch.length === 0) return;
    // Emit zk_source_allowlist hashes BEFORE the corresponding media_sources batch so every chunk
    // is immediately playable on Day 1 and partial checkpoint promotion never leaves un-allowlisted sources.
    if (sourcesBatchZkRefs.size > 0) {
      emitZkAllowlistRefs(sourcesBatchZkRefs);
      sourcesBatchZkRefs.clear();
    }
    writer.addStatement(
      buildSourcesMultiUpsertSql(sourcesTupleBatch),
      'sources',
      sourcesTupleBatch.length,
      sourcesBatchStateKeys
    );
    sourcesTupleBatch.length = 0;
    sourcesBatchStateKeys.length = 0;
    sourcesBatchBytes = 0;
  };
  const pushCatalogTuple = (tuple: string, stateKey: string) => {
    const tBytes = Buffer.byteLength(tuple, 'utf8') + 2;
    if (catalogTupleBatch.length > 0 && (catalogTupleBatch.length >= batchSize || catalogBatchBytes + tBytes > MAX_MULTI_INSERT_BYTES)) {
      flushCatalogBatch();
    }
    catalogTupleBatch.push(tuple);
    catalogBatchStateKeys.push(stateKey);
    catalogBatchBytes += tBytes;
    if (catalogTupleBatch.length >= batchSize || catalogBatchBytes >= MAX_MULTI_INSERT_BYTES) {
      flushCatalogBatch();
    }
  };
  const pushSourcesTuple = (tuple: string, stateKey: string) => {
    const tBytes = Buffer.byteLength(tuple, 'utf8') + 2;
    if (sourcesTupleBatch.length > 0 && (sourcesTupleBatch.length >= batchSize || sourcesBatchBytes + tBytes > MAX_MULTI_INSERT_BYTES)) {
      flushSourcesBatch();
    }
    sourcesTupleBatch.push(tuple);
    sourcesBatchStateKeys.push(stateKey);
    sourcesBatchBytes += tBytes;
    if (sourcesTupleBatch.length >= batchSize || sourcesBatchBytes >= MAX_MULTI_INSERT_BYTES) {
      flushSourcesBatch();
    }
  };

  // Optional Season-Packing buffer: packs all episodes of (mediaId, season) into 1 media_sources row (season=S, episode=0)
  // Also buffers season-level (season>0, episode=0) rows so they merge cleanly into the same key without delta hash ping-pong.
  const packedSeasons = new Map<
    string,
    {
      mediaId: string;
      tmdbId: number;
      season: number;
      updatedAt: number;
      episodes: Record<string, unknown[]>;
      seasonSources: unknown[];
    }
  >();

  let totalInputRecords = 0;
  let catalogRows = 0;
  let sourcesRows = 0;
  const uniqueCatalogKeys = new Set<string>();
  const uniqueSourcesKeys = new Set<string>();
  let tombstoneCatalogRows = 0;
  let tombstoneSourcesRows = 0;
  let skippedUnchangedRows = 0;
  let nextRevision = opts.startRevision;

  const emitSourcesRow = async (srcRow: NormalizedSourcesRow) => {
    const stateKey = `src:${srcRow.mediaId}:${srcRow.season}:${srcRow.episode}`;
    if (seenStateKeys) seenStateKeys.add(stateKey);
    const rowHash = deltaState
      ? computeLocalDeltaHash({
          kv: opts.keyVersion,
          tmdbId: srcRow.tmdbId,
          season: srcRow.season,
          episode: srcRow.episode,
          isDeleted: srcRow.isDeleted,
          payload: srcRow.sourcesPayload,
        })
      : '';
    if (deltaState && deltaState.entries[stateKey] === rowHash) {
      skippedUnchangedRows++;
      return;
    }
    if (srcRow.isDeleted === 0) {
      collectCanonicalChannelIds(srcRow.sourcesPayload, discoveredStorageChannels);
      collectZkAllowlistSourceRefs(srcRow.sourcesPayload, sourcesBatchZkRefs);
    }
    const rev = nextRevision++;
    const aad = buildSourcesAadV2(srcRow.mediaId, srcRow.season, srcRow.episode, opts.keyVersion, rev);
    const encSources = opts.dryRun
      ? 'A'.repeat(1420)
      : await encryptGcmV2Envelope(
          JSON.stringify(srcRow.sourcesPayload),
          appKey!,
          aad,
          BUCKET_SIZE_CATALOG
        );
    pushSourcesTuple(buildSourcesValuesTuple(srcRow, rev, opts.keyVersion, encSources), stateKey);
    sourcesRows++;
    uniqueSourcesKeys.add(`${srcRow.mediaId}:${srcRow.season}:${srcRow.episode}`);
    if (deltaState) deltaState.entries[stateKey] = rowHash;
  };

const CANONICAL_TG_CHANNEL_RE = /-100\d{6,16}/g;
const TME_PRIVATE_CHANNEL_RE = /t\.me\/c\/(\d{6,16})/gi;

function collectCanonicalChannelIds(value: unknown, out: Set<string>): void {
  if (!value) return;
  if (typeof value === 'string') {
    let m: RegExpExecArray | null;
    CANONICAL_TG_CHANNEL_RE.lastIndex = 0;
    while ((m = CANONICAL_TG_CHANNEL_RE.exec(value)) !== null) {
      out.add(m[0]);
    }
    TME_PRIVATE_CHANNEL_RE.lastIndex = 0;
    while ((m = TME_PRIVATE_CHANNEL_RE.exec(value)) !== null) {
      out.add(`-100${m[1]}`);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectCanonicalChannelIds(item, out);
    return;
  }
  if (typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectCanonicalChannelIds(v, out);
    }
  }
}

function buildStorageChannelsInsertOrIgnoreSql(channelIds: string[], nowMs: number): string {
  const unique = Array.from(new Set(channelIds.filter((c) => /^-100\d{6,16}$/.test(c)))).sort();
  if (unique.length === 0) return '';
  const tuples = unique.map(
    (cid) =>
      `(${sqlQuoteString(cid)}, 'storage', 'eu-central', 1, 2, 1, 'healthy', 0, ${sqlSafeInt(nowMs, 'created_at')})`
  );
  return (
    `INSERT OR IGNORE INTO storage_channels ` +
    `(channel_id, role, zone, account_slot, dc_id, is_active, health_status, fail_count, created_at) VALUES ` +
    `${tuples.join(', ')};`
  );
}

const CANONICAL_TG_EXPORT_REF_RE = /^tg_export_(-100\d{6,16}|\d{6,16})_(\d{1,12})$/i;

function normalizeCanonicalTgExportSourceRef(raw: string): { canonicalRef: string; channelId: string } | null {
  const m = CANONICAL_TG_EXPORT_REF_RE.exec(String(raw || '').trim());
  if (!m) return null;
  const ch = m[1].startsWith('-100') ? m[1] : `-100${m[1]}`;
  const mid = Number(m[2]);
  if (!Number.isSafeInteger(mid) || mid <= 0) return null;
  return { canonicalRef: `tg_export_${ch}_${mid}`, channelId: ch };
}

function collectZkAllowlistSourceRefs(value: unknown, out: Map<string, string>): void {
  if (!value) return;
  if (typeof value === 'string') {
    const parsed = normalizeCanonicalTgExportSourceRef(value);
    if (parsed) out.set(parsed.canonicalRef, parsed.channelId);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectZkAllowlistSourceRefs(item, out);
    return;
  }
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    const roleStr = String(rec.role ?? '').trim().toLowerCase();
    if (roleStr && roleStr !== 'data' && roleStr !== 'storage') {
      return;
    }
    const rawCh = String(rec.channel_id ?? rec.chat_id ?? '').trim();
    const rawMid = Number(rec.bot_api_message_id ?? rec.message_id ?? 0);
    if (rawCh && Number.isSafeInteger(rawMid) && rawMid > 0) {
      const normCh = /^-100\d{6,16}$/.test(rawCh)
        ? rawCh
        : /^\d{6,16}$/.test(rawCh)
          ? `-100${rawCh}`
          : '';
      if (normCh) {
        out.set(`tg_export_${normCh}_${rawMid}`, normCh);
      }
    }
    for (const v of Object.values(rec)) {
      collectZkAllowlistSourceRefs(v, out);
    }
  }
}

function buildZkSourceAllowlistSqlStatements(
  sourceRefs: Map<string, string>,
  pepper: string,
  nowMs: number,
  batchSize = 200,
  includeSchema = true
): Array<{ sql: string; rowCount: number; isAllowlistData: boolean }> {
  if (sourceRefs.size === 0) return [];
  const cleanPepper = String(pepper || '').trim();
  if (!cleanPepper) {
    throw new Error(
      'USER_ID_PEPPER_REQUIRED: USER_ID_PEPPER (Umgebungsvariable USER_ID_PEPPER oder opts.userIdPepper) ist zwingend erforderlich, um die opake zk_source_allowlist für Telegram-Quellen zu erzeugen.'
    );
  }
  const entries = Array.from(sourceRefs.entries()).sort(([a], [b]) => a.localeCompare(b));
  const stmts: Array<{ sql: string; rowCount: number; isAllowlistData: boolean }> = includeSchema
    ? [
        {
          sql: `CREATE TABLE IF NOT EXISTS zk_source_allowlist (ref_hash TEXT PRIMARY KEY, channel_id TEXT NOT NULL, created_at INTEGER NOT NULL);`,
          rowCount: 1,
          isAllowlistData: false,
        },
        {
          sql: `CREATE INDEX IF NOT EXISTS idx_zk_source_allowlist_ch ON zk_source_allowlist (channel_id);`,
          rowCount: 1,
          isAllowlistData: false,
        },
      ]
    : [];
  for (let i = 0; i < entries.length; i += batchSize) {
    const slice = entries.slice(i, i + batchSize);
    const tuples = slice.map(([canonicalRef, channelId]) => {
      const refHash = computeZkSourceAllowlistHash(cleanPepper, canonicalRef);
      return `(${sqlSafeB64u(refHash, 'ref_hash')}, ${sqlQuoteString(channelId)}, ${sqlSafeInt(nowMs, 'created_at')})`;
    });
    stmts.push({
      sql: `INSERT OR IGNORE INTO zk_source_allowlist (ref_hash, channel_id, created_at) VALUES ${tuples.join(', ')};`,
      rowCount: slice.length,
      isAllowlistData: true,
    });
  }
  return stmts;
}

  const emitCatalogRow = async (catRow: NormalizedCatalogRow) => {
    const stateKey = `cat:${catRow.mediaId}`;
    if (seenStateKeys) seenStateKeys.add(stateKey);
    const rowHash = deltaState
      ? computeLocalDeltaHash({
          kv: opts.keyVersion,
          tmdbId: catRow.tmdbId,
          mediaType: catRow.mediaType,
          isDeleted: catRow.isDeleted,
          meta: catRow.meta,
        })
      : '';
    if (deltaState && deltaState.entries[stateKey] === rowHash) {
      skippedUnchangedRows++;
    } else {
      const rev = nextRevision++;
      const aad = buildCatalogAadV2(catRow.mediaId, opts.keyVersion, rev);
      const encMeta = opts.dryRun
        ? 'A'.repeat(1420) // deterministic 1-KiB-bucket envelope size estimate for dry-run chunk estimation
        : await encryptGcmV2Envelope(
            JSON.stringify(catRow.meta),
            appKey!,
            aad,
            BUCKET_SIZE_CATALOG
          );
      pushCatalogTuple(buildCatalogValuesTuple(catRow, rev, opts.keyVersion, encMeta), stateKey);
      catalogRows++;
      uniqueCatalogKeys.add(catRow.mediaId);
      if (deltaState) deltaState.entries[stateKey] = rowHash;
    }
  };

  // Buffer TV catalog rows that don't yet carry meta.resolutions so separate episode source lines can enrich them before encryption
  const pendingTvCatalogRows = new Map<string, NormalizedCatalogRow>();
  const tvResolutionsByMediaId = new Map<string, Set<string>>();

  try {
    for await (const rawRecord of streamInputRecords(inputPath, resolvedFormat, opts.sqliteTable)) {
      const normalized = normalizeRecord(rawRecord, sanitizer, nowMs, totalInputRecords);
      totalInputRecords++;

      if (normalized.catalog) {
        const isUnenrichedTv =
          normalized.catalog.mediaType === 'tv' &&
          normalized.catalog.isDeleted === 0 &&
          !normalized.catalog.meta.resolution &&
          !Array.isArray(normalized.catalog.meta.resolutions);
        if (isUnenrichedTv) {
          pendingTvCatalogRows.set(normalized.catalog.mediaId, normalized.catalog);
        } else {
          await emitCatalogRow(normalized.catalog);
        }
      }

      for (const srcRow of normalized.sources) {
        if (srcRow.isDeleted === 0) {
          const srcRes = extractResolutionsFromSourcesPayload(srcRow.sourcesPayload);
          if (srcRes.length > 0 && (srcRow.mediaId.startsWith('tv_') || pendingTvCatalogRows.has(srcRow.mediaId))) {
            let rSet = tvResolutionsByMediaId.get(srcRow.mediaId);
            if (!rSet) {
              rSet = new Set<string>();
              tvResolutionsByMediaId.set(srcRow.mediaId, rSet);
            }
            for (const r of srcRes) rSet.add(r);
          }
        }
        if (srcRow.isDeleted === 0 && needsFullZkAllowlistSeed) {
          collectCanonicalChannelIds(srcRow.sourcesPayload, discoveredStorageChannels);
          collectZkAllowlistSourceRefs(srcRow.sourcesPayload, discoveredZkSourceRefs);
        }
        if (opts.packSeasons && srcRow.season > 0 && srcRow.episode >= 0) {
          const packKey = `${srcRow.mediaId}::${srcRow.season}`;
          if (srcRow.isDeleted === 1) {
            if (srcRow.episode === 0) {
              // Season-level tombstone: drop buffered seasonSources so an earlier live row cannot resurrect it.
              const existingBucket = packedSeasons.get(packKey);
              if (existingBucket) {
                existingBucket.seasonSources = [];
                if (Object.keys(existingBucket.episodes).length === 0) {
                  packedSeasons.delete(packKey);
                }
              }
            } else {
              // Prevent stale earlier live rows in packedSeasons from resurrecting a deleted episode!
              const epKey = String(srcRow.episode);
              const existingBucket = packedSeasons.get(packKey);
              if (existingBucket) {
                delete existingBucket.episodes[epKey];
                if (Object.keys(existingBucket.episodes).length === 0 && existingBucket.seasonSources.length === 0) {
                  packedSeasons.delete(packKey);
                }
              }
            }
            await emitSourcesRow(srcRow);
            continue;
          }
          const rawSources = (srcRow.sourcesPayload as { sources?: unknown }).sources;
          if (!Array.isArray(rawSources)) {
            await emitSourcesRow(srcRow);
            continue;
          }
          let bucket = packedSeasons.get(packKey);
          if (!bucket) {
            bucket = {
              mediaId: srcRow.mediaId,
              tmdbId: srcRow.tmdbId,
              season: srcRow.season,
              updatedAt: srcRow.updatedAt,
              episodes: {},
              seasonSources: [],
            };
            packedSeasons.set(packKey, bucket);
          }
          if (srcRow.updatedAt > bucket.updatedAt) bucket.updatedAt = srcRow.updatedAt;
          if (srcRow.episode === 0) {
            bucket.seasonSources.push(...rawSources);
          } else {
            const epKey = String(srcRow.episode);
            if (!bucket.episodes[epKey]) bucket.episodes[epKey] = [];
            bucket.episodes[epKey].push(...rawSources);
          }
          continue;
        }
        await emitSourcesRow(srcRow);
      }
    }

    // Flush packed TV seasons (1 row per season -> 80-90% fewer D1 writes!)
    // Safety guard: if a mega-season (e.g. 200+ episodes anime) would exceed D1's 100 KB SQL statement limit,
    // automatically fall back to individual (season, episode) rows so SQLITE_TOOBIG can NEVER occur!
    const MAX_PACKED_SEASON_JSON_BYTES = 45_000;
    for (const bucket of packedSeasons.values()) {
      const hasPackedEpisodes = Object.keys(bucket.episodes).length > 0;
      const packedPayload: Record<string, unknown> = {
        schema_version: 2,
        tmdb_id: bucket.tmdbId,
        season: bucket.season,
        episode: 0,
        ...(hasPackedEpisodes ? { packed_episodes: bucket.episodes } : {}),
        sources: bucket.seasonSources,
      };
      if (hasPackedEpisodes && Buffer.byteLength(JSON.stringify(packedPayload), 'utf8') > MAX_PACKED_SEASON_JSON_BYTES) {
        if (bucket.seasonSources.length > 0) {
          await emitSourcesRow({
            mediaId: bucket.mediaId,
            tmdbId: bucket.tmdbId,
            season: bucket.season,
            episode: 0,
            isDeleted: 0,
            deletedAt: 0,
            updatedAt: bucket.updatedAt,
            sourcesPayload: {
              schema_version: 2,
              tmdb_id: bucket.tmdbId,
              season: bucket.season,
              episode: 0,
              sources: bucket.seasonSources,
            },
          });
        }
        const epKeys = Object.keys(bucket.episodes).sort((a, b) => Number(a) - Number(b));
        for (const epKey of epKeys) {
          const epNum = Number(epKey);
          await emitSourcesRow({
            mediaId: bucket.mediaId,
            tmdbId: bucket.tmdbId,
            season: bucket.season,
            episode: epNum,
            isDeleted: 0,
            deletedAt: 0,
            updatedAt: bucket.updatedAt,
            sourcesPayload: {
              schema_version: 2,
              tmdb_id: bucket.tmdbId,
              season: bucket.season,
              episode: epNum,
              sources: bucket.episodes[epKey],
            },
          });
        }
        continue;
      }
      await emitSourcesRow({
        mediaId: bucket.mediaId,
        tmdbId: bucket.tmdbId,
        season: bucket.season,
        episode: 0,
        isDeleted: 0,
        deletedAt: 0,
        updatedAt: bucket.updatedAt,
        sourcesPayload: packedPayload,
      });
    }

    // Flush deferred TV catalog rows with aggregated source resolutions (4K / 1080p / 720p / 480p)
    for (const [tvMid, tvCatRow] of pendingTvCatalogRows.entries()) {
      const rSet = tvResolutionsByMediaId.get(tvMid);
      if (rSet && rSet.size > 0) {
        enrichCatalogMetaWithResolutions(tvCatRow.meta, Array.from(rSet));
      }
      await emitCatalogRow(tvCatRow);
    }
    pendingTvCatalogRows.clear();
    tvResolutionsByMediaId.clear();

    flushCatalogBatch();
    flushSourcesBatch();

    // Opt-in Auto-Tombstones for removed/re-keyed entries (ONLY when --prune-missing is explicitly enabled for a full master snapshot!)
    if (opts.pruneMissing && deltaState && hadPreviousDeltaEntries && seenStateKeys) {
      const removedKeys = Object.keys(deltaState.entries)
        .filter((k) => !seenStateKeys.has(k))
        .sort();
      for (const prevKey of removedKeys) {
        if (prevKey.startsWith('cat:')) {
          const mediaId = prevKey.slice(4);
          if (CONTRACT_ID_RE.test(mediaId)) {
            const rev = nextRevision++;
            const aad = buildCatalogAadV2(mediaId, opts.keyVersion, rev);
            const encMeta = opts.dryRun
              ? 'A'.repeat(1420)
              : await encryptGcmV2Envelope(
                  JSON.stringify({ schema_version: 2, deleted: true }),
                  appKey!,
                  aad,
                  BUCKET_SIZE_CATALOG
                );
            writer.addStatement(buildCatalogTombstoneSql(mediaId, rev, opts.keyVersion, nowMs, encMeta), 'catalog', 1, [prevKey]);
            tombstoneCatalogRows++;
          }
          delete deltaState.entries[prevKey];
        } else if (prevKey.startsWith('src:')) {
          const lastColon = prevKey.lastIndexOf(':');
          const secondLastColon = lastColon > 4 ? prevKey.lastIndexOf(':', lastColon - 1) : -1;
          if (secondLastColon > 4 && lastColon > secondLastColon + 1) {
            const mediaId = prevKey.slice(4, secondLastColon);
            const season = Number(prevKey.slice(secondLastColon + 1, lastColon));
            const episode = Number(prevKey.slice(lastColon + 1));
            if (
              CONTRACT_ID_RE.test(mediaId) &&
              Number.isSafeInteger(season) &&
              season >= 0 &&
              Number.isSafeInteger(episode) &&
              episode >= 0
            ) {
              const rev = nextRevision++;
              const aad = buildSourcesAadV2(mediaId, season, episode, opts.keyVersion, rev);
              const encSources = opts.dryRun
                ? 'A'.repeat(1420)
                : await encryptGcmV2Envelope(
                    JSON.stringify({ schema_version: 2, deleted: true, sources: [] }),
                    appKey!,
                    aad,
                    BUCKET_SIZE_CATALOG
                  );
              writer.addStatement(
                buildSourcesTombstoneSql(mediaId, season, episode, rev, opts.keyVersion, nowMs, encSources),
                'sources',
                1,
                [prevKey]
              );
              tombstoneSourcesRows++;
            }
          }
          delete deltaState.entries[prevKey];
        }
      }
    }

    const totalEmittedRows = catalogRows + sourcesRows + tombstoneCatalogRows + tombstoneSourcesRows;
    const endRevision = totalEmittedRows > 0 ? nextRevision - 1 : opts.startRevision - 1;
    const remainingLegacyAllowlistRefs = new Map<string, string>();
    for (const [ref, ch] of discoveredZkSourceRefs.entries()) {
      if (!emittedZkAllowlistRefs.has(ref)) {
        remainingLegacyAllowlistRefs.set(ref, ch);
      }
    }
    const hasPendingAllowlistSeed = needsFullZkAllowlistSeed && remainingLegacyAllowlistRefs.size > 0;
    if (totalEmittedRows > 0 || hasPendingAllowlistSeed) {
      if ((remainingLegacyAllowlistRefs.size > 0 || discoveredStorageChannels.size > 0) && !zkAllowlistPepper) {
        throw new Error(
          'USER_ID_PEPPER_REQUIRED: USER_ID_PEPPER (Umgebungsvariable USER_ID_PEPPER oder opts.userIdPepper) ist zwingend erforderlich, um die opake zk_source_allowlist beim Bulk-Import zu erzeugen.'
        );
      }
      if (remainingLegacyAllowlistRefs.size > 0) {
        emitZkAllowlistRefs(remainingLegacyAllowlistRefs);
      }
      const storageChSql = buildStorageChannelsInsertOrIgnoreSql(Array.from(discoveredStorageChannels), nowMs);
      if (totalEmittedRows > 0) {
        writer.finalizeWithSystemMeta(
          buildSystemMetaUpdateSql(endRevision, nowMs),
          storageChSql ? [storageChSql] : []
        );
      } else {
        writer.finalizeExtraOnly(storageChSql ? [storageChSql] : []);
      }
    }

    const estimatedD1Writes = estimateD1RowWrites(
      catalogRows,
      sourcesRows,
      tombstoneCatalogRows,
      tombstoneSourcesRows,
      allowlistRows
    );

    const manifest: BulkImportManifest = {
      schemaVersion: 2,
      envelopeVersion: '0x02',
      bucketSize: BUCKET_SIZE_CATALOG,
      keyVersion: opts.keyVersion,
      startRevision: opts.startRevision,
      endRevision,
      totalInputRecords,
      catalogRows,
      sourcesRows,
      uniqueCatalogRows: uniqueCatalogKeys.size,
      uniqueSourcesRows: uniqueSourcesKeys.size,
      tombstoneCatalogRows,
      tombstoneSourcesRows,
      ...(allowlistRows > 0 ? { allowlistRows } : {}),
      estimatedD1Writes,
      skippedUnchangedRows,
      ...(stateFilePath ? { previousDeltaEntriesCount, deltaPackModeMismatch } : {}),
      mappedIdsCount: sanitizer.getMappedCount(),
      chunkCount: writer.entries.length,
      createdAtMs: nowMs,
      chunks: writer.entries,
    };

    let manifestPath: string | null = null;
    if (!opts.dryRun) {
      manifestPath = path.join(outDir, 'manifest.json');
      writePrivateFileAtomic0600(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'manifest');
      if (idMapOutPath && sanitizer.getMappedCount() > 0) {
        sanitizer.writeMappingFile(idMapOutPath);
      }
      if (stateFilePath && deltaState) {
        deltaState.updatedAtMs = nowMs;
        deltaState.packSeasons = Boolean(opts.packSeasons);
        deltaState.zkAllowlistSynced = true;
        if (pendingStateOutPath) {
          saveLocalDeltaState(pendingStateOutPath, {
            ...deltaState,
            chunkStateKeys: writer.stateKeysByChunk,
          });
        } else {
          saveLocalDeltaState(stateFilePath, deltaState);
        }
      }
    }

    return {
      dryRun: opts.dryRun,
      outDir,
      manifestPath,
      idMapOutPath: !opts.dryRun && idMapOutPath && sanitizer.getMappedCount() > 0 ? idMapOutPath : null,
      manifest,
    };
  } finally {
    if (appKey) {
      appKey.fill(0);
    }
  }
}

// ============================================================================
// 8. CLI Entrypoint (Rejects --app-key CLI Args!)
// ============================================================================

export function parseBulkImportCliArgs(argv: string[], repoRoot: string): BulkImportOptions {
  let inputPath = '';
  let format: InputFormat = 'auto';
  let outDir = getDefaultOutDir();
  let keyVersion = NaN;
  let startRevision = NaN;
  let dryRun = false;
  let mapInvalidIds = false;
  let idMapOutPath: string | undefined;
  let maxRowsPerChunk = HARD_MAX_ROWS_PER_CHUNK;
  let maxChunkBytes = DEFAULT_MAX_CHUNK_BYTES;
  let sqliteTable: string | undefined;
  let stateFilePath: string | undefined;
  let pendingStateOutPath: string | undefined;
  let pruneMissing = false;
  let packSeasons = false;
  let multiRowBatchSize = 25;
  let appKeyFile: string | undefined;
  let appKeyStdin = false;
  let allowRepoOut = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--app-key' || arg.startsWith('--app-key=') || arg === '--key' || arg.startsWith('--key=')) {
      throw new Error(
        'SECURITY_ERROR: Passing app_key as a CLI argument is forbidden (ps aux leak). Use TELEPORT_APP_KEY env var, --app-key-file <path>, or --app-key-stdin.'
      );
    }
    if (arg === '--input' || arg === '-i') {
      inputPath = argv[++i] ?? '';
    } else if (arg === '--format') {
      format = (argv[++i] ?? 'auto') as InputFormat;
    } else if (arg === '--out-dir' || arg === '-o') {
      outDir = argv[++i] ?? '';
    } else if (arg === '--key-version') {
      keyVersion = Number(argv[++i]);
    } else if (arg === '--start-revision') {
      startRevision = Number(argv[++i]);
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--map-invalid-ids') {
      mapInvalidIds = true;
    } else if (arg === '--id-map-out') {
      idMapOutPath = argv[++i] ?? '';
    } else if (arg === '--max-rows') {
      maxRowsPerChunk = Number(argv[++i]);
    } else if (arg === '--max-bytes') {
      maxChunkBytes = Number(argv[++i]);
    } else if (arg === '--sqlite-table') {
      sqliteTable = argv[++i] ?? '';
    } else if (arg === '--state-file') {
      stateFilePath = argv[++i] ?? '';
    } else if (arg === '--pending-state-out') {
      pendingStateOutPath = argv[++i] ?? '';
    } else if (arg === '--prune-missing') {
      pruneMissing = true;
    } else if (arg === '--pack-seasons') {
      packSeasons = true;
    } else if (arg === '--batch-size') {
      multiRowBatchSize = Number(argv[++i] ?? '25');
    } else if (arg === '--app-key-file') {
      appKeyFile = argv[++i] ?? '';
    } else if (arg === '--app-key-stdin') {
      appKeyStdin = true;
    } else if (arg === '--allow-repo-out') {
      allowRepoOut = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'TelePort V1.4-Final — Local Zero-Knowledge 0x02 Bulk Encryptor & D1 SQL Exporter',
          '',
          'Usage:',
          '  TELEPORT_APP_KEY=<b64u|hex> USER_ID_PEPPER=<secret> npx tsx scripts/import-catalog-bulk.ts \\',
          '    --input <file.ndjson|file.json|file.csv|file.db> \\',
          '    --key-version <int> --start-revision <int> [options]',
          '',
          'Options:',
          '  --format auto|ndjson|json-array|csv|sqlite   Input adapter (default: auto)',
          `  --out-dir <dir>                              Chunk output dir outside repo (default: ${getDefaultOutDir()})`,
          '  --dry-run                                    Validate only; write 0 .sql files',
          '  --map-invalid-ids                            Deterministically map invalid legacy IDs (default: strict abort)',
          `  --id-map-out <path>                          ID mapping log outside repo (default: ${getDefaultIdMapOut()})`,
          '  --max-rows <1..500>                          Max SQL statements per chunk (default: 500)',
          '  --max-bytes <1024..10000000>                 Max bytes per chunk (default: 9500000)',
          '  --sqlite-table <name>                        Specific SQLite table to stream',
          '  --app-key-file <path>                        Read 32-byte app_key from protected local file',
          '  --app-key-stdin                              Read 32-byte app_key from stdin',
        ].join('\n')
      );
      process.exit(0);
    } else {
      throw new Error(`UNKNOWN_ARGUMENT: ${arg}`);
    }
  }

  if (!inputPath) {
    throw new Error('MISSING_ARGUMENT: --input <path> is required');
  }

  return {
    inputPath,
    format,
    outDir,
    keyVersion,
    startRevision,
    dryRun,
    mapInvalidIds,
    idMapOutPath,
    maxRowsPerChunk,
    maxChunkBytes,
    sqliteTable,
    stateFilePath,
    pendingStateOutPath,
    pruneMissing,
    packSeasons,
    multiRowBatchSize,
    appKeyFile,
    appKeyStdin,
    repoRoot,
    allowRepoOut,
  };
}

const isDirectExecution =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  (async () => {
    const opts = parseBulkImportCliArgs(process.argv.slice(2), repoRoot);
    const result = await runBulkCatalogImport(opts);
    console.log(
      JSON.stringify(
        {
          ok: true,
          dryRun: result.dryRun,
          outDir: result.outDir,
          manifestPath: result.manifestPath,
          idMapOutPath: result.idMapOutPath,
          summary: {
            keyVersion: result.manifest.keyVersion,
            startRevision: result.manifest.startRevision,
            endRevision: result.manifest.endRevision,
            totalInputRecords: result.manifest.totalInputRecords,
            catalogRows: result.manifest.catalogRows,
            sourcesRows: result.manifest.sourcesRows,
            uniqueCatalogRows: result.manifest.uniqueCatalogRows,
            uniqueSourcesRows: result.manifest.uniqueSourcesRows,
            tombstoneCatalogRows: result.manifest.tombstoneCatalogRows,
            tombstoneSourcesRows: result.manifest.tombstoneSourcesRows,
            estimatedD1Writes: result.manifest.estimatedD1Writes,
            skippedUnchangedRows: result.manifest.skippedUnchangedRows,
            mappedIdsCount: result.manifest.mappedIdsCount,
            chunkCount: result.manifest.chunkCount,
          },
        },
        null,
        2
      )
    );
  })().catch((err) => {
    console.error(`[import-catalog-bulk] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
