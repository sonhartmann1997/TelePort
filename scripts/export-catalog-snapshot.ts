#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { encryptGcmV2Envelope } from '../src/crypto/teleport-crypto-v2';
import {
  detectInputFormat,
  MediaIdSanitizer,
  normalizeRecord,
  streamInputRecords,
  type InputFormat,
} from './import-catalog-bulk';

/**
 * TelePort V1.4-Final — Encrypted Static-Asset Basis-Snapshot Exporter (0 D1 Writes / 0 D1 Reads!).
 *
 * Encrypts the master catalog into 1..N compressed AES-256-GCM (0x02) binary/b64u parts
 * inside `public/assets/` (gitignored!) so `npm run build && npx wrangler deploy` serves
 * the full basis catalog via Cloudflare Workers Static Assets with ZERO D1 row writes.
 *
 * Clients automatically load `/assets/tp-snap-manifest.json` on cold start (cursor_rev === 0),
 * decrypt locally with `live_app_key`, and then pull only tiny live D1 deltas afterwards.
 */

export interface SnapshotPartEntry {
  file: string;
  sha256: string;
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

export interface ExportSnapshotOptions {
  inputPath: string;
  outDir: string;
  keyVersion: number;
  snapshotRevisionId: number;
  dbEpochId: string;
  appKeyFile?: string;
  appKeyBytes?: Uint8Array;
  format?: InputFormat;
  mapInvalidIds?: boolean;
  itemsPerPart?: number;
  nowMs?: number;
}

export function buildSnapshotPartAadV2(partIndex: number, keyVersion: number, snapshotRevisionId: number): string {
  return `v2|catalog_snapshot|part:${partIndex}|${keyVersion}|${snapshotRevisionId}`;
}

function loadAppKey(opts: ExportSnapshotOptions): Uint8Array {
  if (opts.appKeyBytes) {
    if (opts.appKeyBytes.length !== 32) throw new Error('INVALID_APP_KEY_LENGTH');
    return new Uint8Array(opts.appKeyBytes);
  }
  const raw = opts.appKeyFile
    ? fs.readFileSync(path.resolve(opts.appKeyFile), 'utf8').trim()
    : String(process.env.TELEPORT_APP_KEY || '').trim();
  if (!raw) throw new Error('MISSING_APP_KEY: Pass --app-key-file <path> or TELEPORT_APP_KEY env');
  const buf = /^[0-9a-fA-F]{64}$/.test(raw)
    ? Buffer.from(raw, 'hex')
    : Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (buf.length !== 32) throw new Error(`INVALID_APP_KEY_LENGTH: got ${buf.length} bytes, expected 32`);
  return new Uint8Array(buf);
}

export async function exportCatalogSnapshot(opts: ExportSnapshotOptions): Promise<CatalogSnapshotManifest> {
  const inputPath = path.resolve(opts.inputPath);
  if (!fs.existsSync(inputPath)) {
    throw new Error(`INPUT_FILE_NOT_FOUND: ${inputPath}`);
  }
  const outDir = path.resolve(opts.outDir);
  fs.mkdirSync(outDir, { recursive: true });

  // Clean old snapshot parts in outDir
  for (const existing of fs.readdirSync(outDir)) {
    if (/^tp-snap-\d{4}\.bin$/.test(existing) || existing === 'tp-snap-manifest.json') {
      fs.unlinkSync(path.join(outDir, existing));
    }
  }

  const appKey = loadAppKey(opts);
  const nowMs = opts.nowMs ?? Date.now();
  const itemsPerPart = Math.max(250, Math.min(10000, Math.floor(Number(opts.itemsPerPart ?? 4000) || 4000)));
  const fmt = detectInputFormat(inputPath, opts.format ?? 'auto');
  const sanitizer = new MediaIdSanitizer(Boolean(opts.mapInvalidIds));

  const parts: SnapshotPartEntry[] = [];
  let buffer: Array<Record<string, unknown>> = [];
  let totalItems = 0;
  let recIdx = 0;

  const flushPart = async () => {
    if (buffer.length === 0) return;
    const partIndex = parts.length + 1;
    const file = `tp-snap-${String(partIndex).padStart(4, '0')}.bin`;
    const aad = buildSnapshotPartAadV2(partIndex, opts.keyVersion, opts.snapshotRevisionId);
    const enc = await encryptGcmV2Envelope(JSON.stringify(buffer), appKey, aad, 4096);
    const outPath = path.join(outDir, file);
    fs.writeFileSync(outPath, enc, 'utf8');
    const bytes = Buffer.byteLength(enc, 'utf8');
    const sha256 = crypto.createHash('sha256').update(enc, 'utf8').digest('hex');
    parts.push({ file, sha256, bytes, item_count: buffer.length });
    buffer = [];
  };

  try {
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

    const manifest: CatalogSnapshotManifest = {
      version: 1,
      envelope_version: '0x02',
      key_version: opts.keyVersion,
      snapshot_revision_id: opts.snapshotRevisionId,
      db_epoch_id: opts.dbEpochId,
      total_items: totalItems,
      created_at_ms: nowMs,
      parts,
    };
    fs.writeFileSync(path.join(outDir, 'tp-snap-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    return manifest;
  } finally {
    appKey.fill(0);
  }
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
    if (!/^tp-snap-\d{4}\.bin$/.test(part.file)) {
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
  let outDir = '/tmp/teleport-snapshot';
  let keyVersion = 1;
  let snapshotRevisionId = 1;
  let dbEpochId = `ep_${new Date().toISOString().slice(0, 10).replace(/-/g, '_')}_snap`;
  let appKeyFile: string | undefined;
  let mapInvalidIds = false;
  let itemsPerPart = 4000;
  let uploadKv = false;
  let kvBinding = 'MOVIE_SAVED';

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--input') inputPath = argv[++i] ?? '';
    else if (arg === '--out-dir') outDir = argv[++i] ?? outDir;
    else if (arg === '--key-version') keyVersion = Number(argv[++i] ?? '1');
    else if (arg === '--snapshot-revision') snapshotRevisionId = Number(argv[++i] ?? '1');
    else if (arg === '--db-epoch-id') dbEpochId = argv[++i] ?? dbEpochId;
    else if (arg === '--app-key-file') appKeyFile = argv[++i] ?? '';
    else if (arg === '--items-per-part') itemsPerPart = Number(argv[++i] ?? '4000');
    else if (arg === '--map-invalid-ids') mapInvalidIds = true;
    else if (arg === '--upload-kv') uploadKv = true;
    else if (arg === '--kv-binding') kvBinding = argv[++i] ?? 'MOVIE_SAVED';
  }

  if (!inputPath) {
    console.error('[export-catalog-snapshot] ERROR: --input <file> is required');
    process.exit(1);
  }

  exportCatalogSnapshot({
    inputPath,
    outDir,
    keyVersion,
    snapshotRevisionId,
    dbEpochId,
    appKeyFile,
    mapInvalidIds,
    itemsPerPart,
  })
    .then((manifest) => {
      const kvUpload = uploadKv ? uploadSnapshotDirToWranglerKv(outDir, manifest, kvBinding) : null;
      console.log(JSON.stringify({ ok: true, outDir, manifest, kvUpload }, null, 2));
    })
    .catch((err) => {
      console.error(`[export-catalog-snapshot] ERROR: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
