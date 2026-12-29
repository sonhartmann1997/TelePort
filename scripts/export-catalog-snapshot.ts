#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  deriveR2SnapshotPaths,
  encryptGcmV2Envelope,
  signR2SnapshotManifest,
  type R2SnapshotChunkEntry,
  type R2SnapshotManifestSigned,
  type R2SnapshotManifestUnsigned,
  type R2SnapshotPaths,
} from '../src/crypto/teleport-crypto-v2';
import {
  detectInputFormat,
  MediaIdSanitizer,
  normalizeRecord,
  streamInputRecords,
  type InputFormat,
} from './import-catalog-bulk';

/**
 * TelePort V1.4-Final -> K4 — Encrypted Catalog Snapshot Exporter (0-Worker R2 & Static Assets).
 *
 * Encrypts the master catalog into 1..N compressed AES-256-GCM (0x02, 4096-B bucket padding)
 * chunks (`tp-snap-0001.bin`, ..., 4,000 titles/chunk; `media_sources` stay in D1).
 *
 * Targets:
 * - `--target r2 --bucket <BUCKET_NAME>`:
 *     Derives deterministic, unguessable HKDF paths (`m/<hex32>/tp-snap-manifest.json` and
 *     `s/<hex32>/tp-snap-XXXX.bin`), signs `tp-snap-manifest.json` with Admin Ed25519
 *     (`signR2SnapshotManifest`), uploads ALL chunks first with immutable 1-year Cache-Control,
 *     and ONLY after 100% chunk upload success publishes the signed manifest (`max-age=60`).
 *     Survives every GitHub auto-deploy with 0 Worker CPU and 0 D1 reads!
 * - `--target static` (legacy default fallback):
 *     Writes chunks + manifest locally (e.g. `public/assets/`) for Workers Static Assets / KV.
 *
 * Security Invariants:
 * - Private keys (`live_app_key`, `admin_ed25519_private.key`) are NEVER accepted as CLI args,
 *   ONLY via protected key files (`0600`) or environment variables (`TELEPORT_APP_KEY`,
 *   `TELEPORT_ADMIN_PRIVATE_KEY`), and all key buffers are zeroed via `.fill(0)` in `finally`.
 */

export type SnapshotExportTarget = 'static' | 'r2';

export interface SnapshotPartEntry {
  file: string;
  sha256: string;
  sha256_b64u: string;
  bytes: number;
  item_count: number;
}

export interface CatalogSnapshotManifest {
  version: 1;
  envelope_version: '0x02';
  key_version: number;
  snapshot_revision_id: number;
  db_epoch_id: string;
  total_items: number;
  created_at_ms: number;
  parts: SnapshotPartEntry[];
}

export interface R2UploadResult {
  bucket: string;
  manifestPath: string;
  chunkPrefix: string;
  uploadedChunks: string[];
  totalBytes: number;
  manifestUploaded: boolean;
}

export interface ExportSnapshotOptions {
  inputPath: string;
  outDir: string;
  keyVersion: number;
  snapshotRevisionId: number;
  dbEpochId: string;
  target?: SnapshotExportTarget;
  bucket?: string;
  vaultDir?: string;
  appKeyFile?: string;
  appKeyBytes?: Uint8Array;
  adminKeyFile?: string;
  adminPrivKeyBytes?: Uint8Array;
  format?: InputFormat;
  mapInvalidIds?: boolean;
  itemsPerPart?: number;
  nowMs?: number;
  onProgress?: (event: {
    phase: 'pack' | 'upload_chunk' | 'upload_manifest';
    current: number;
    total: number;
    file?: string;
    bytes?: number;
    items?: number;
  }) => void;
}

export interface ExportCatalogSnapshotR2Result {
  target: 'r2';
  outDir: string;
  manifest: R2SnapshotManifestSigned;
  legacyManifest: CatalogSnapshotManifest;
  r2Paths: R2SnapshotPaths;
  totalBytes: number;
}

const R2_BUCKET_NAME_RE = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const SNAPSHOT_CHUNK_FILE_RE = /^tp-snap-\d{4}\.bin$/;

export function buildSnapshotPartAadV2(partIndex: number, keyVersion: number, snapshotRevisionId: number): string {
  return `v2|catalog_snapshot|part:${partIndex}|${keyVersion}|${snapshotRevisionId}`;
}

export function validateR2BucketName(bucketName: string): string {
  const clean = String(bucketName || '').trim();
  if (!R2_BUCKET_NAME_RE.test(clean)) {
    throw new Error(`INVALID_R2_BUCKET_NAME: '${clean}' (expected lowercase alphanumeric/hyphen 3..63 chars)`);
  }
  return clean;
}

function decodeKey32(raw: string, label: string): Uint8Array {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(`MISSING_${label.toUpperCase()}`);
  }
  const buf = /^[0-9a-fA-F]{64}$/.test(trimmed)
    ? new Uint8Array(Buffer.from(trimmed, 'hex'))
    : base64UrlToBytes(trimmed);
  if (buf.byteLength !== 32) {
    buf.fill(0);
    throw new Error(`INVALID_${label.toUpperCase()}_LENGTH: got ${buf.byteLength} bytes, expected 32`);
  }
  return buf;
}

function loadAppKey(opts: ExportSnapshotOptions): Uint8Array {
  if (opts.appKeyBytes) {
    if (opts.appKeyBytes.length !== 32) throw new Error('INVALID_APP_KEY_LENGTH');
    return new Uint8Array(opts.appKeyBytes);
  }
  const resolvedFile = opts.appKeyFile
    ? path.resolve(opts.appKeyFile)
    : opts.vaultDir
      ? path.join(path.resolve(opts.vaultDir), 'live_app_key.key')
      : '';
  const raw =
    resolvedFile && fs.existsSync(resolvedFile)
      ? fs.readFileSync(resolvedFile, 'utf8').trim()
      : String(process.env.TELEPORT_APP_KEY || '').trim();
  if (!raw) {
    throw new Error('MISSING_APP_KEY: Pass --app-key-file <path>, --vault-dir <dir>, or TELEPORT_APP_KEY env');
  }
  return decodeKey32(raw, 'app_key');
}

function loadAdminEd25519Seed(opts: ExportSnapshotOptions): Uint8Array {
  if (opts.adminPrivKeyBytes) {
    if (opts.adminPrivKeyBytes.length !== 32) throw new Error('INVALID_ADMIN_PRIV_KEY_LENGTH');
    return new Uint8Array(opts.adminPrivKeyBytes);
  }
  const candidates: string[] = [];
  if (opts.adminKeyFile) candidates.push(path.resolve(opts.adminKeyFile));
  if (opts.vaultDir) candidates.push(path.join(path.resolve(opts.vaultDir), 'admin_ed25519_private.key'));
  if (opts.appKeyFile) candidates.push(path.join(path.dirname(path.resolve(opts.appKeyFile)), 'admin_ed25519_private.key'));

  for (const cand of candidates) {
    if (cand && fs.existsSync(cand)) {
      const raw = fs.readFileSync(cand, 'utf8').trim();
      return decodeKey32(raw, 'admin_ed25519_private');
    }
  }
  const envRaw = String(process.env.TELEPORT_ADMIN_PRIVATE_KEY || '').trim();
  if (envRaw) {
    return decodeKey32(envRaw, 'admin_ed25519_private');
  }
  throw new Error(
    'MISSING_ADMIN_PRIVATE_KEY: R2 manifest signing requires --admin-key-file <path>, --vault-dir <dir>, sibling admin_ed25519_private.key, or TELEPORT_ADMIN_PRIVATE_KEY env'
  );
}

function emitProgressLine(payload: Record<string, unknown>): void {
  process.stderr.write(`[R2_PROGRESS] ${JSON.stringify(payload)}\n`);
}

function assertSafeSnapshotDir(dir: string): void {
  const resolved = path.resolve(dir);
  let exists = false;
  try {
    const st = fs.lstatSync(resolved);
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new Error(`UNSAFE_SNAPSHOT_DIR: '${resolved}' must be a real directory (not a symlink)`);
    }
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) {
      throw new Error(`UNSAFE_SNAPSHOT_DIR_OWNER: '${resolved}' is owned by uid ${st.uid}`);
    }
    exists = true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
  }
  if (!exists) {
    fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
  }
  try {
    fs.chmodSync(resolved, 0o700);
  } catch {}
}

function writeSnapshotFileAtomic0600(filePath: string, content: string): void {
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  const tmp = path.join(dir, `.${path.basename(resolved)}.tmp.${process.pid}.${crypto.randomBytes(8).toString('hex')}`);
  const flags =
    fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | (fs.constants.O_NOFOLLOW ?? 0);
  let fd: number | null = null;
  try {
    fd = fs.openSync(tmp, flags, 0o600);
    fs.writeFileSync(fd, content, { encoding: 'utf8' });
    fs.fchmodSync(fd, 0o600);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmp, resolved);
    fs.chmodSync(resolved, 0o600);
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
    try {
      fs.unlinkSync(tmp);
    } catch {}
    throw err;
  }
}

async function packEncryptedCatalogChunks(
  opts: ExportSnapshotOptions,
  appKey: Uint8Array,
  outDir: string,
  nowMs: number
): Promise<{ parts: SnapshotPartEntry[]; r2Chunks: R2SnapshotChunkEntry[]; totalItems: number; totalBytes: number }> {
  const inputPath = path.resolve(opts.inputPath);
  if (!fs.existsSync(inputPath)) {
    throw new Error(`INPUT_FILE_NOT_FOUND: ${inputPath}`);
  }
  assertSafeSnapshotDir(outDir);

  // Clean old snapshot parts in outDir
  for (const existing of fs.readdirSync(outDir)) {
    if (SNAPSHOT_CHUNK_FILE_RE.test(existing) || existing === 'tp-snap-manifest.json') {
      const p = path.join(outDir, existing);
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink() || st.isDirectory()) {
        throw new Error(`UNSAFE_STALE_SNAPSHOT_ENTRY: '${p}'`);
      }
      fs.unlinkSync(p);
    }
  }

  const itemsPerPart = Math.max(250, Math.min(10000, Math.floor(Number(opts.itemsPerPart ?? 4000) || 4000)));
  const fmt = detectInputFormat(inputPath, opts.format ?? 'auto');
  const sanitizer = new MediaIdSanitizer(Boolean(opts.mapInvalidIds));

  const parts: SnapshotPartEntry[] = [];
  const r2Chunks: R2SnapshotChunkEntry[] = [];
  let buffer: Array<Record<string, unknown>> = [];
  let totalItems = 0;
  let totalBytes = 0;
  let recIdx = 0;

  const flushPart = async () => {
    if (buffer.length === 0) return;
    const partIndex = parts.length + 1;
    const file = `tp-snap-${String(partIndex).padStart(4, '0')}.bin`;
    const aad = buildSnapshotPartAadV2(partIndex, opts.keyVersion, opts.snapshotRevisionId);
    const enc = await encryptGcmV2Envelope(JSON.stringify(buffer), appKey, aad, 4096);
    const outPath = path.join(outDir, file);
    writeSnapshotFileAtomic0600(outPath, enc);
    const encBuf = Buffer.from(enc, 'utf8');
    const bytes = encBuf.byteLength;
    const shaDigest = crypto.createHash('sha256').update(encBuf).digest();
    const sha256Hex = shaDigest.toString('hex');
    const sha256B64u = bytesToBase64Url(new Uint8Array(shaDigest));
    const count = buffer.length;
    parts.push({ file, sha256: sha256Hex, sha256_b64u: sha256B64u, bytes, item_count: count });
    r2Chunks.push({ file, sha256_b64u: sha256B64u, bytes, count });
    totalBytes += bytes;
    opts.onProgress?.({ phase: 'pack', current: partIndex, total: partIndex, file, bytes, items: totalItems });
    buffer = [];
  };

  for await (const rawRecord of streamInputRecords(inputPath, fmt)) {
    const normalized = normalizeRecord(rawRecord, sanitizer, nowMs, recIdx++);
    if (!normalized.catalog || normalized.catalog.isDeleted === 1) continue;
    const c = normalized.catalog;
    buffer.push({
      media_id: c.mediaId,
      tmdb_id: c.tmdbId,
      media_type: c.mediaType,
      revision_id: opts.snapshotRevisionId,
      key_version: opts.keyVersion,
      updated_at: c.updatedAt,
      meta: c.meta,
    });
    totalItems++;
    if (buffer.length >= itemsPerPart) {
      await flushPart();
    }
  }
  await flushPart();

  return { parts, r2Chunks, totalItems, totalBytes };
}

/**
 * Legacy-compatible Static-Asset Basis-Snapshot Exporter (`--target static`).
 */
export async function exportCatalogSnapshot(opts: ExportSnapshotOptions): Promise<CatalogSnapshotManifest> {
  const outDir = path.resolve(opts.outDir);
  const appKey = loadAppKey(opts);
  const nowMs = opts.nowMs ?? Date.now();
  try {
    const { parts, r2Chunks, totalItems } = await packEncryptedCatalogChunks(opts, appKey, outDir, nowMs);
    let adminSeed: Uint8Array | null = null;
    if (opts.adminKeyFile || opts.vaultDir) {
      adminSeed = loadAdminEd25519Seed(opts);
    }
    const baseManifest: CatalogSnapshotManifest = {
      version: 1,
      envelope_version: '0x02',
      key_version: opts.keyVersion,
      snapshot_revision_id: opts.snapshotRevisionId,
      db_epoch_id: opts.dbEpochId,
      total_items: totalItems,
      created_at_ms: nowMs,
      parts,
    };
    let manifestToWrite: Record<string, unknown> = baseManifest as unknown as Record<string, unknown>;
    if (adminSeed && r2Chunks.length > 0) {
      try {
        const r2Paths = await deriveR2SnapshotPaths(appKey, opts.snapshotRevisionId);
        const signed = signR2SnapshotManifest(
          {
            schema: 1,
            snapshot_rev: opts.snapshotRevisionId,
            key_version: opts.keyVersion,
            chunk_prefix: r2Paths.chunkPrefix,
            db_epoch_id: opts.dbEpochId,
            total_items: totalItems,
            created_at_ms: nowMs,
            chunks: r2Chunks,
          },
          adminSeed
        );
        manifestToWrite = {
          ...baseManifest,
          ...signed,
          parts,
        };
      } finally {
        adminSeed.fill(0);
      }
    }
    writeSnapshotFileAtomic0600(
      path.join(outDir, 'tp-snap-manifest.json'),
      `${JSON.stringify(manifestToWrite, null, 2)}\n`
    );
    return manifestToWrite as unknown as CatalogSnapshotManifest;
  } finally {
    appKey.fill(0);
  }
}

/**
 * 0-Worker-R2 Encrypted Snapshot Exporter (`--target r2`).
 * Packs 0x02 AES-256-GCM chunks (4,000 titles/chunk), derives HKDF obfuscated paths
 * (`m/<hex32>/tp-snap-manifest.json` & `s/<hex32>/`), and signs `tp-snap-manifest.json`
 * with the local Admin Ed25519 private key.
 */
export async function exportCatalogSnapshotR2(opts: ExportSnapshotOptions): Promise<ExportCatalogSnapshotR2Result> {
  const outDir = path.resolve(opts.outDir);
  const appKey = loadAppKey(opts);
  const adminSeed = loadAdminEd25519Seed(opts);
  const nowMs = opts.nowMs ?? Date.now();
  try {
    const { parts, r2Chunks, totalItems, totalBytes } = await packEncryptedCatalogChunks(opts, appKey, outDir, nowMs);
    if (r2Chunks.length === 0) {
      throw new Error('SNAPSHOT_EMPTY: No non-deleted catalog items found in input file');
    }
    const r2Paths = await deriveR2SnapshotPaths(appKey, opts.snapshotRevisionId);
    const unsignedManifest: R2SnapshotManifestUnsigned = {
      schema: 1,
      snapshot_rev: opts.snapshotRevisionId,
      key_version: opts.keyVersion,
      chunk_prefix: r2Paths.chunkPrefix,
      db_epoch_id: opts.dbEpochId,
      total_items: totalItems,
      created_at_ms: nowMs,
      chunks: r2Chunks,
    };
    const signedManifest = signR2SnapshotManifest(unsignedManifest, adminSeed);
    writeSnapshotFileAtomic0600(
      path.join(outDir, 'tp-snap-manifest.json'),
      `${JSON.stringify(signedManifest, null, 2)}\n`
    );

    const legacyManifest: CatalogSnapshotManifest = {
      version: 1,
      envelope_version: '0x02',
      key_version: opts.keyVersion,
      snapshot_revision_id: opts.snapshotRevisionId,
      db_epoch_id: opts.dbEpochId,
      total_items: totalItems,
      created_at_ms: nowMs,
      parts,
    };

    return {
      target: 'r2',
      outDir,
      manifest: signedManifest,
      legacyManifest,
      r2Paths,
      totalBytes,
    };
  } finally {
    appKey.fill(0);
    adminSeed.fill(0);
  }
}

/**
 * Atomic 0-Worker-R2 Upload via `npx wrangler r2 object put --remote`:
 * 1. Uploads ALL `tp-snap-XXXX.bin` chunks FIRST with `Cache-Control: public, max-age=31536000, immutable`.
 * 2. ONLY after 100% of chunks upload cleanly, uploads the Ed25519-signed `tp-snap-manifest.json`
 *    with `Cache-Control: public, max-age=60` (atomic switchover!).
 */
export function uploadSnapshotDirToWranglerR2(
  outDir: string,
  manifest: R2SnapshotManifestSigned,
  r2Paths: R2SnapshotPaths,
  bucketName: string,
  opts?: {
    cwd?: string;
    dryRun?: boolean;
    onProgress?: ExportSnapshotOptions['onProgress'];
  }
): R2UploadResult {
  const cleanBucket = validateR2BucketName(bucketName);
  const resolvedDir = path.resolve(outDir);
  if (!manifest.chunks || manifest.chunks.length === 0) {
    throw new Error('R2_UPLOAD_NO_CHUNKS');
  }
  if (manifest.chunk_prefix !== r2Paths.chunkPrefix) {
    throw new Error('R2_UPLOAD_CHUNK_PREFIX_MISMATCH');
  }

  const uploadedChunks: string[] = [];
  let totalBytes = 0;
  const totalChunks = manifest.chunks.length;

  const runR2Put = (objectKey: string, filePath: string, contentType: string, cacheControl: string) => {
    if (opts?.dryRun) return;
    const res = spawnSync(
      'npx',
      [
        'wrangler',
        'r2',
        'object',
        'put',
        '--remote',
        `${cleanBucket}/${objectKey}`,
        '--file',
        filePath,
        '--content-type',
        contentType,
        '--cache-control',
        cacheControl,
      ],
      { cwd: opts?.cwd || process.cwd(), stdio: 'pipe', encoding: 'utf8' }
    );
    if (res.status !== 0) {
      throw new Error(`WRANGLER_R2_PUT_FAILED(${objectKey}): ${String(res.stderr || res.stdout || '').trim()}`);
    }
  };

  // Phase 1: Upload ALL immutable chunks first (never publish manifest until every chunk is live!)
  const realDir = fs.realpathSync(resolvedDir);
  for (let i = 0; i < totalChunks; i++) {
    const chunk = manifest.chunks[i];
    if (!SNAPSHOT_CHUNK_FILE_RE.test(chunk.file)) {
      throw new Error(`INVALID_SNAPSHOT_PART_FILE: ${chunk.file}`);
    }
    const localChunkPath = path.join(resolvedDir, chunk.file);
    const st = fs.lstatSync(localChunkPath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(`UNSAFE_SNAPSHOT_CHUNK: ${localChunkPath}`);
    }
    const realChunk = fs.realpathSync(localChunkPath);
    if (path.dirname(realChunk) !== realDir) {
      throw new Error(`SNAPSHOT_CHUNK_ESCAPE: ${localChunkPath}`);
    }
    const chunkBytes = fs.readFileSync(realChunk);
    const actualShaB64u = bytesToBase64Url(new Uint8Array(crypto.createHash('sha256').update(chunkBytes).digest()));
    if (chunk.sha256_b64u && actualShaB64u !== chunk.sha256_b64u) {
      throw new Error(`SNAPSHOT_CHUNK_SHA256_MISMATCH: ${chunk.file}`);
    }
    const objectKey = `${r2Paths.chunkPrefix}${chunk.file}`;
    runR2Put(objectKey, realChunk, 'application/octet-stream', 'public, max-age=31536000, immutable');
    uploadedChunks.push(objectKey);
    totalBytes += chunk.bytes;
    opts?.onProgress?.({
      phase: 'upload_chunk',
      current: i + 1,
      total: totalChunks,
      file: chunk.file,
      bytes: chunk.bytes,
    });
  }

  // Phase 2: Atomic switchover — publish signed manifest ONLY after 100% chunk success
  const manifestLocalPath = path.join(resolvedDir, 'tp-snap-manifest.json');
  const manStat = fs.lstatSync(manifestLocalPath);
  if (manStat.isSymbolicLink() || !manStat.isFile()) {
    throw new Error(`UNSAFE_SNAPSHOT_MANIFEST: ${manifestLocalPath}`);
  }
  const realManifest = fs.realpathSync(manifestLocalPath);
  if (path.dirname(realManifest) !== realDir) {
    throw new Error(`SNAPSHOT_MANIFEST_ESCAPE: ${manifestLocalPath}`);
  }
  runR2Put(r2Paths.manifestPath, realManifest, 'application/json', 'public, max-age=60');
  opts?.onProgress?.({
    phase: 'upload_manifest',
    current: totalChunks,
    total: totalChunks,
    file: 'tp-snap-manifest.json',
    bytes: fs.statSync(manifestLocalPath).size,
  });

  return {
    bucket: cleanBucket,
    manifestPath: r2Paths.manifestPath,
    chunkPrefix: r2Paths.chunkPrefix,
    uploadedChunks,
    totalBytes,
    manifestUploaded: true,
  };
}

export function uploadSnapshotDirToWranglerKv(
  outDir: string,
  manifest: CatalogSnapshotManifest,
  kvBinding = 'MOVIE_SAVED'
): { uploadedKeys: string[] } {
  const cleanBinding = String(kvBinding || 'MOVIE_SAVED').trim();
  if (!/^[A-Za-z0-9_]+$/.test(cleanBinding)) {
    throw new Error(`INVALID_KV_BINDING: ${cleanBinding}`);
  }
  const uploadedKeys: string[] = [];
  const runKvPut = (kvKey: string, filePath: string) => {
    const res = spawnSync(
      'npx',
      ['wrangler', 'kv', 'key', 'put', '--remote', '--binding', cleanBinding, kvKey, '--path', filePath],
      { stdio: 'pipe', encoding: 'utf8' }
    );
    if (res.status !== 0) {
      throw new Error(`WRANGLER_KV_PUT_FAILED(${kvKey}): ${String(res.stderr || res.stdout || '').trim()}`);
    }
    uploadedKeys.push(kvKey);
  };
  for (const part of manifest.parts) {
    if (!SNAPSHOT_CHUNK_FILE_RE.test(part.file)) {
      throw new Error(`INVALID_SNAPSHOT_PART_FILE: ${part.file}`);
    }
    runKvPut(`tp_catalog_snapshot_v1:part:${part.file}`, path.join(outDir, part.file));
  }
  runKvPut('tp_catalog_snapshot_v1:manifest', path.join(outDir, 'tp-snap-manifest.json'));
  return { uploadedKeys };
}

const isDirectExecution =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  const argv = process.argv.slice(2);
  let inputPath = '';
  let outDir = '';
  let target: SnapshotExportTarget = 'static';
  let bucket = '';
  let vaultDir: string | undefined;
  let keyVersion = 1;
  let snapshotRevisionId = 1;
  let dbEpochId = `ep_${new Date().toISOString().slice(0, 10).replace(/-/g, '_')}_${crypto.randomBytes(3).toString('hex')}`;
  let appKeyFile: string | undefined;
  let adminKeyFile: string | undefined;
  let mapInvalidIds = false;
  let itemsPerPart = 4000;
  let uploadKv = false;
  let kvBinding = 'MOVIE_SAVED';
  let dryRun = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--input') inputPath = argv[++i] ?? '';
    else if (arg === '--out-dir') outDir = argv[++i] ?? '';
    else if (arg === '--target') {
      const t = String(argv[++i] ?? 'static').trim().toLowerCase();
      if (t !== 'static' && t !== 'r2') {
        console.error(`[export-catalog-snapshot] ERROR: Invalid --target '${t}' (expected 'r2' or 'static')`);
        process.exit(1);
      }
      target = t;
    } else if (arg === '--bucket') bucket = argv[++i] ?? '';
    else if (arg === '--vault-dir') vaultDir = argv[++i] ?? '';
    else if (arg === '--key-version') keyVersion = Number(argv[++i] ?? '1');
    else if (arg === '--snapshot-revision') snapshotRevisionId = Number(argv[++i] ?? '1');
    else if (arg === '--db-epoch-id') dbEpochId = argv[++i] ?? dbEpochId;
    else if (arg === '--app-key-file') appKeyFile = argv[++i] ?? '';
    else if (arg === '--admin-key-file') adminKeyFile = argv[++i] ?? '';
    else if (arg === '--items-per-part') itemsPerPart = Number(argv[++i] ?? '4000');
    else if (arg === '--map-invalid-ids') mapInvalidIds = true;
    else if (arg === '--upload-kv') uploadKv = true;
    else if (arg === '--kv-binding') kvBinding = argv[++i] ?? 'MOVIE_SAVED';
    else if (arg === '--dry-run') dryRun = true;
  }

  if (!inputPath) {
    console.error('[export-catalog-snapshot] ERROR: --input <file> is required');
    process.exit(1);
  }
  if (!outDir) {
    outDir =
      target === 'r2'
        ? path.join(os.homedir(), '.local', 'share', 'teleport-setup', 'snapshot-r2')
        : path.resolve('public/assets');
  }

  const onProgress: ExportSnapshotOptions['onProgress'] = (ev) => {
    emitProgressLine(ev);
  };

  if (target === 'r2') {
    if (!bucket && !dryRun) {
      console.error('[export-catalog-snapshot] ERROR: --bucket <BUCKET_NAME> is required for --target r2');
      process.exit(1);
    }
    exportCatalogSnapshotR2({
      inputPath,
      outDir,
      target: 'r2',
      bucket,
      vaultDir,
      keyVersion,
      snapshotRevisionId,
      dbEpochId,
      appKeyFile,
      adminKeyFile,
      mapInvalidIds,
      itemsPerPart,
      onProgress,
    })
      .then((res) => {
        const r2Upload = bucket
          ? uploadSnapshotDirToWranglerR2(outDir, res.manifest, res.r2Paths, bucket, {
              dryRun,
              onProgress,
            })
          : null;
        console.log(
          JSON.stringify(
            {
              ok: true,
              target: 'r2',
              outDir,
              totalBytes: res.totalBytes,
              r2Paths: res.r2Paths,
              manifest: res.manifest,
              r2Upload,
            },
            null,
            2
          )
        );
      })
      .catch((err) => {
        console.error(`[export-catalog-snapshot] ERROR: ${err instanceof Error ? err.message : String(err)}`);
        process.exit(1);
      });
  } else {
    exportCatalogSnapshot({
      inputPath,
      outDir,
      target: 'static',
      vaultDir,
      keyVersion,
      snapshotRevisionId,
      dbEpochId,
      appKeyFile,
      adminKeyFile,
      mapInvalidIds,
      itemsPerPart,
      onProgress,
    })
      .then((manifest) => {
        const kvUpload = uploadKv ? uploadSnapshotDirToWranglerKv(outDir, manifest, kvBinding) : null;
        const totalBytes = manifest.parts.reduce((acc, p) => acc + p.bytes, 0);
        console.log(JSON.stringify({ ok: true, target: 'static', outDir, totalBytes, manifest, kvUpload }, null, 2));
      })
      .catch((err) => {
        console.error(`[export-catalog-snapshot] ERROR: ${err instanceof Error ? err.message : String(err)}`);
        process.exit(1);
      });
  }
}
