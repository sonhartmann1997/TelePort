#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  detectInputFormat,
  MediaIdSanitizer,
  normalizeRecord,
  streamInputRecords,
  type InputFormat,
} from './import-catalog-bulk';

/**
 * TelePort V1.4-Final — Local Multi-Channel Catalog Merger.
 *
 * Merges 2+ channel exports (.ndjson, .json, .csv, .db/.sqlite) into a SINGLE clean master .ndjson:
 * - Deduplicates `media_catalog` by `media_id` (keeps newest/richest metadata).
 * - Merges `sources[]` arrays across channels for the same (media_id, season, episode),
 *   deduplicating by `source_id`, `file_id`, or `channel_id:msg_id` so overlapping movies/episodes
 *   keep sources from ALL channels instead of overwriting each other!
 */

export interface MergeCatalogOptions {
  inputs: string[];
  outputPath: string;
  format?: InputFormat;
  mapInvalidIds?: boolean;
  nowMs?: number;
}

export interface MergeCatalogResult {
  inputsCount: number;
  outputPath: string;
  totalInputRecords: number;
  uniqueCatalogItems: number;
  uniqueSourceGroups: number;
  mergedSourceEntries: number;
  deduplicatedSources: number;
}

function sourceDedupeKey(src: unknown, fallbackIdx: number): string {
  if (!src || typeof src !== 'object') return `raw:${fallbackIdx}`;
  const s = src as Record<string, unknown>;
  const sid = String(s.source_id || s.id || '').trim();
  if (sid) return `sid:${sid}`;
  const fid = String(s.file_id || s.tg_file_id || '').trim();
  if (fid) return `fid:${fid}`;
  const ch = String(s.channel_id || s.chat_id || '').trim();
  const mid = String(s.msg_id || s.message_id || '').trim();
  if (ch && mid) return `tg:${ch}:${mid}`;
  const url = String(s.url || s.stream_url || '').trim();
  if (url) return `url:${url}`;
  return `json:${JSON.stringify(s)}`;
}

export async function mergeCatalogFiles(opts: MergeCatalogOptions): Promise<MergeCatalogResult> {
  if (!Array.isArray(opts.inputs) || opts.inputs.length === 0) {
    throw new Error('MISSING_INPUTS: Provide at least one input file to merge');
  }
  const outputPath = path.resolve(opts.outputPath);
  const nowMs = opts.nowMs ?? Date.now();
  const sanitizer = new MediaIdSanitizer(Boolean(opts.mapInvalidIds));

  const catalogMap = new Map<
    string,
    {
      media_id: string;
      tmdb_id: number;
      media_type: 'movie' | 'tv';
      updated_at: number;
      is_deleted: 0 | 1;
      deleted_at: number;
      meta: Record<string, unknown>;
    }
  >();

  const sourcesMap = new Map<
    string,
    {
      media_id: string;
      tmdb_id: number;
      season: number;
      episode: number;
      updated_at: number;
      is_deleted: 0 | 1;
      deleted_at: number;
      seenKeys: Set<string>;
      sources: unknown[];
    }
  >();

  let totalInputRecords = 0;
  let deduplicatedSources = 0;

  for (const rawPath of opts.inputs) {
    const absInput = path.resolve(rawPath);
    if (!fs.existsSync(absInput)) {
      throw new Error(`INPUT_FILE_NOT_FOUND: ${absInput}`);
    }
    const fmt = detectInputFormat(absInput, opts.format ?? 'auto');
    let fileRecIdx = 0;
    for await (const rawRecord of streamInputRecords(absInput, fmt)) {
      const normalized = normalizeRecord(rawRecord, sanitizer, nowMs, fileRecIdx++);
      totalInputRecords++;

      if (normalized.catalog) {
        const c = normalized.catalog;
        const existing = catalogMap.get(c.mediaId);
        if (!existing) {
          catalogMap.set(c.mediaId, {
            media_id: c.mediaId,
            tmdb_id: c.tmdbId,
            media_type: c.mediaType,
            updated_at: c.updatedAt,
            is_deleted: c.isDeleted,
            deleted_at: c.isDeleted === 1 ? c.deletedAt : 0,
            meta: { ...c.meta },
          });
        } else if (c.updatedAt > existing.updated_at) {
          existing.tmdb_id = c.tmdbId;
          existing.media_type = c.mediaType;
          existing.updated_at = c.updatedAt;
          existing.is_deleted = c.isDeleted;
          existing.deleted_at = c.isDeleted === 1 ? c.deletedAt : 0;
          existing.meta = c.isDeleted === 0 ? { ...existing.meta, ...c.meta } : { ...c.meta };
        } else if (c.updatedAt === existing.updated_at) {
          if (c.isDeleted === 1) {
            existing.tmdb_id = c.tmdbId;
            existing.media_type = c.mediaType;
            existing.is_deleted = 1;
            existing.deleted_at = Math.max(existing.deleted_at, c.deletedAt);
            existing.meta = { ...c.meta };
          } else if (existing.is_deleted === 0) {
            existing.tmdb_id = c.tmdbId;
            existing.media_type = c.mediaType;
            existing.meta = { ...existing.meta, ...c.meta };
          }
        } else if (existing.is_deleted === 0 && c.isDeleted === 0) {
          existing.meta = { ...c.meta, ...existing.meta };
        }
      }

      for (const srcRow of normalized.sources) {
        const sKey = `${srcRow.mediaId}::${srcRow.season}::${srcRow.episode}`;
        let bucket = sourcesMap.get(sKey);
        if (!bucket) {
          bucket = {
            media_id: srcRow.mediaId,
            tmdb_id: srcRow.tmdbId,
            season: srcRow.season,
            episode: srcRow.episode,
            updated_at: srcRow.updatedAt,
            is_deleted: srcRow.isDeleted,
            deleted_at: srcRow.isDeleted === 1 ? srcRow.deletedAt : 0,
            seenKeys: new Set<string>(),
            sources: [],
          };
          sourcesMap.set(sKey, bucket);
        } else if (srcRow.isDeleted === 1) {
          if (srcRow.updatedAt >= bucket.updated_at) {
            bucket.tmdb_id = srcRow.tmdbId;
            bucket.updated_at = srcRow.updatedAt;
            bucket.is_deleted = 1;
            bucket.deleted_at = Math.max(bucket.deleted_at, srcRow.deletedAt);
            bucket.seenKeys.clear();
            bucket.sources = [];
          }
          continue;
        } else if (bucket.is_deleted === 1) {
          if (srcRow.updatedAt > bucket.updated_at) {
            bucket.tmdb_id = srcRow.tmdbId;
            bucket.updated_at = srcRow.updatedAt;
            bucket.is_deleted = 0;
            bucket.deleted_at = 0;
            bucket.seenKeys.clear();
            bucket.sources = [];
          } else {
            continue;
          }
        } else if (srcRow.updatedAt >= bucket.updated_at) {
          bucket.tmdb_id = srcRow.tmdbId;
          bucket.updated_at = srcRow.updatedAt;
        }

        if (srcRow.isDeleted === 1) continue;
        const rawArr = Array.isArray((srcRow.sourcesPayload as { sources?: unknown[] }).sources)
          ? ((srcRow.sourcesPayload as { sources?: unknown[] }).sources as unknown[])
          : [];
        for (let i = 0; i < rawArr.length; i++) {
          const item = rawArr[i];
          const dk = sourceDedupeKey(item, i);
          if (bucket.seenKeys.has(dk)) {
            deduplicatedSources++;
            continue;
          }
          bucket.seenKeys.add(dk);
          bucket.sources.push(item);
        }
      }
    }
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const tmpPath = `${outputPath}.tmp`;
  const outStream = fs.createWriteStream(tmpPath, { encoding: 'utf8' });

  let mergedSourceEntries = 0;
  try {
    for (const c of catalogMap.values()) {
      outStream.write(`${JSON.stringify({ kind: 'catalog', ...c })}\n`);
    }
    for (const b of sourcesMap.values()) {
      mergedSourceEntries += b.sources.length;
      outStream.write(
        `${JSON.stringify({
          kind: 'sources',
          media_id: b.media_id,
          tmdb_id: b.tmdb_id,
          season: b.season,
          episode: b.episode,
          updated_at: b.updated_at,
          is_deleted: b.is_deleted,
          deleted_at: b.deleted_at,
          sources: b.sources,
        })}\n`
      );
    }
    await new Promise<void>((resolve, reject) => {
      outStream.on('error', reject);
      outStream.end(() => resolve());
    });
    fs.renameSync(tmpPath, outputPath);
  } catch (err) {
    outStream.destroy();
    try {
      fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }

  return {
    inputsCount: opts.inputs.length,
    outputPath,
    totalInputRecords,
    uniqueCatalogItems: catalogMap.size,
    uniqueSourceGroups: sourcesMap.size,
    mergedSourceEntries,
    deduplicatedSources,
  };
}

const isDirectExecution =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  const argv = process.argv.slice(2);
  const inputs: string[] = [];
  let outputPath = '';
  let mapInvalidIds = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--input' || arg === '-i') {
      inputs.push(argv[++i] ?? '');
    } else if (arg === '--output' || arg === '-o') {
      outputPath = argv[++i] ?? '';
    } else if (arg === '--map-invalid-ids') {
      mapInvalidIds = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: npx tsx scripts/merge-catalog-sources.ts --input <a.db> --input <b.db> --output <master.ndjson> [--map-invalid-ids]');
      process.exit(0);
    } else if (!arg.startsWith('-')) {
      inputs.push(arg);
    }
  }
  if (inputs.length === 0 || !outputPath) {
    console.error('[merge-catalog-sources] ERROR: --input <file> (1+) and --output <file.ndjson> are required');
    process.exit(1);
  }
  mergeCatalogFiles({ inputs, outputPath, mapInvalidIds })
    .then((res) => console.log(JSON.stringify({ ok: true, ...res }, null, 2)))
    .catch((err) => {
      console.error(`[merge-catalog-sources] ERROR: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
