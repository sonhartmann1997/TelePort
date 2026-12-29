#!/usr/bin/env node
import crypto from 'node:crypto';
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
  // Never silently stamp missing updated_at with nowMs (Date.now()):
  // untimestamped legacy exports must stay at 0 so they cannot overwrite or resurrect newer timestamped records.
  const missingTimestampSentinel = 0;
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
      max_tombstone_at: number;
      meta: Record<string, unknown>;
      meta_field_ts: Record<string, number>;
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
      max_tombstone_at: number;
      sourcesByKey: Map<string, { ts: number; item: unknown }>;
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
      const normalized = normalizeRecord(rawRecord, sanitizer, missingTimestampSentinel, fileRecIdx++);
      totalInputRecords++;

      if (normalized.catalog) {
        const c = normalized.catalog;
        const cDeletedAt = c.isDeleted === 1 ? (c.deletedAt > 0 ? c.deletedAt : c.updatedAt) : 0;
        const cTs = Math.max(c.updatedAt, cDeletedAt);
        const existing = catalogMap.get(c.mediaId);
        if (!existing) {
          const metaFieldTs: Record<string, number> = {};
          for (const k of Object.keys(c.meta)) {
            metaFieldTs[k] = cTs;
          }
          catalogMap.set(c.mediaId, {
            media_id: c.mediaId,
            tmdb_id: c.tmdbId,
            media_type: c.mediaType,
            updated_at: cTs,
            is_deleted: c.isDeleted,
            deleted_at: cDeletedAt,
            max_tombstone_at: c.isDeleted === 1 ? cTs : -1,
            meta: { ...c.meta },
            meta_field_ts: metaFieldTs,
          });
        } else if (c.isDeleted === 1) {
          existing.max_tombstone_at = Math.max(existing.max_tombstone_at, cTs);
          const existingTs = Math.max(existing.updated_at, existing.deleted_at);
          if (cTs >= existingTs) {
            existing.tmdb_id = c.tmdbId;
            existing.media_type = c.mediaType;
            existing.updated_at = cTs;
            existing.is_deleted = 1;
            existing.deleted_at = Math.max(existing.deleted_at, cDeletedAt);
            existing.meta = { ...c.meta };
            existing.meta_field_ts = {};
            for (const k of Object.keys(c.meta)) {
              existing.meta_field_ts[k] = cTs;
            }
          } else {
            // Older tombstone arriving after a newer resurrected live record:
            // prune any meta fields that originated at or before max_tombstone_at.
            for (const k of Object.keys(existing.meta)) {
              if ((existing.meta_field_ts[k] ?? 0) <= existing.max_tombstone_at) {
                delete existing.meta[k];
                delete existing.meta_field_ts[k];
              }
            }
          }
        } else if (cTs <= existing.max_tombstone_at) {
          // Live record at or before a known tombstone must not resurrect or inject stale metadata.
        } else if (existing.is_deleted === 1) {
          // Resurrection over a tombstone (cTs > existing.max_tombstone_at >= existingTs):
          // replace metadata cleanly without carrying over stale tombstone/deleted fields.
          existing.tmdb_id = c.tmdbId;
          existing.media_type = c.mediaType;
          existing.updated_at = cTs;
          existing.is_deleted = 0;
          existing.deleted_at = 0;
          existing.meta = { ...c.meta };
          existing.meta_field_ts = {};
          for (const k of Object.keys(c.meta)) {
            existing.meta_field_ts[k] = cTs;
          }
        } else if (cTs > existing.updated_at) {
          existing.tmdb_id = c.tmdbId;
          existing.media_type = c.mediaType;
          existing.updated_at = cTs;
          for (const [k, v] of Object.entries(c.meta)) {
            existing.meta[k] = v;
            existing.meta_field_ts[k] = cTs;
          }
        } else if (cTs === existing.updated_at) {
          existing.tmdb_id = c.tmdbId;
          existing.media_type = c.mediaType;
          for (const [k, v] of Object.entries(c.meta)) {
            existing.meta[k] = v;
            existing.meta_field_ts[k] = Math.max(existing.meta_field_ts[k] ?? -1, cTs);
          }
        } else {
          // Older live record strictly after any tombstone: backfill missing meta fields only.
          for (const [k, v] of Object.entries(c.meta)) {
            if (!(k in existing.meta)) {
              existing.meta[k] = v;
              existing.meta_field_ts[k] = cTs;
            }
          }
        }
      }

      for (const srcRow of normalized.sources) {
        const srcDeletedAt =
          srcRow.isDeleted === 1 ? (srcRow.deletedAt > 0 ? srcRow.deletedAt : srcRow.updatedAt) : 0;
        const srcTs = Math.max(srcRow.updatedAt, srcDeletedAt);
        const sKey = `${srcRow.mediaId}::${srcRow.season}::${srcRow.episode}`;
        let bucket = sourcesMap.get(sKey);
        if (!bucket) {
          bucket = {
            media_id: srcRow.mediaId,
            tmdb_id: srcRow.tmdbId,
            season: srcRow.season,
            episode: srcRow.episode,
            updated_at: srcTs,
            is_deleted: srcRow.isDeleted,
            deleted_at: srcDeletedAt,
            max_tombstone_at: srcRow.isDeleted === 1 ? srcTs : -1,
            sourcesByKey: new Map<string, { ts: number; item: unknown }>(),
          };
          sourcesMap.set(sKey, bucket);
        } else if (srcRow.isDeleted === 1) {
          bucket.max_tombstone_at = Math.max(bucket.max_tombstone_at, srcTs);
          const bucketTs = Math.max(bucket.updated_at, bucket.deleted_at);
          if (srcTs >= bucketTs) {
            bucket.tmdb_id = srcRow.tmdbId;
            bucket.updated_at = srcTs;
            bucket.is_deleted = 1;
            bucket.deleted_at = Math.max(bucket.deleted_at, srcDeletedAt);
            bucket.sourcesByKey.clear();
          } else {
            for (const [k, entry] of bucket.sourcesByKey) {
              if (entry.ts <= bucket.max_tombstone_at) {
                bucket.sourcesByKey.delete(k);
              }
            }
          }
          continue;
        } else if (srcTs <= bucket.max_tombstone_at) {
          continue;
        } else if (bucket.is_deleted === 1) {
          bucket.tmdb_id = srcRow.tmdbId;
          bucket.updated_at = srcTs;
          bucket.is_deleted = 0;
          bucket.deleted_at = 0;
          bucket.sourcesByKey.clear();
        } else if (srcTs >= bucket.updated_at) {
          bucket.tmdb_id = srcRow.tmdbId;
          bucket.updated_at = srcTs;
        }

        if (srcRow.isDeleted === 1) continue;
        const payloadObj = srcRow.sourcesPayload as {
          sources?: unknown;
          packed_episodes?: Record<string, unknown>;
        };
        const packed = payloadObj?.packed_episodes;
        if (packed && typeof packed === 'object' && !Array.isArray(packed)) {
          for (const [epKeyRaw, epVal] of Object.entries(packed)) {
            const epNum = Math.floor(Number(epKeyRaw));
            if (!Number.isFinite(epNum) || epNum <= 0 || !Array.isArray(epVal)) continue;
            const epBucketKey = `${srcRow.mediaId}::${srcRow.season}::${epNum}`;
            let epBucket = sourcesMap.get(epBucketKey);
            if (!epBucket) {
              epBucket = {
                media_id: srcRow.mediaId,
                tmdb_id: srcRow.tmdbId,
                season: srcRow.season,
                episode: epNum,
                updated_at: srcTs,
                is_deleted: 0,
                deleted_at: 0,
                max_tombstone_at: -1,
                sourcesByKey: new Map(),
              };
              sourcesMap.set(epBucketKey, epBucket);
            } else if (srcTs <= epBucket.max_tombstone_at) {
              continue;
            } else if (srcTs > epBucket.max_tombstone_at && srcTs >= epBucket.updated_at) {
              epBucket.tmdb_id = srcRow.tmdbId;
              epBucket.updated_at = srcTs;
              epBucket.is_deleted = 0;
            }
            for (let i = 0; i < epVal.length; i++) {
              const item = epVal[i];
              const dk = sourceDedupeKey(item, i);
              const prev = epBucket.sourcesByKey.get(dk);
              if (prev) {
                deduplicatedSources++;
                if (srcTs > prev.ts) {
                  prev.ts = srcTs;
                  prev.item = item;
                }
                continue;
              }
              epBucket.sourcesByKey.set(dk, { ts: srcTs, item });
            }
          }
          continue;
        }
        const rawArr = Array.isArray(payloadObj?.sources) ? payloadObj.sources : [];
        for (let i = 0; i < rawArr.length; i++) {
          const item = rawArr[i];
          const dk = sourceDedupeKey(item, i);
          const prev = bucket.sourcesByKey.get(dk);
          if (prev) {
            deduplicatedSources++;
            if (srcTs > prev.ts) {
              prev.ts = srcTs;
              prev.item = item;
            }
            continue;
          }
          bucket.sourcesByKey.set(dk, { ts: srcTs, item });
        }
      }
    }
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 });
  const tmpPath = path.join(
    path.dirname(outputPath),
    `.${path.basename(outputPath)}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`
  );
  const outStream = fs.createWriteStream(tmpPath, { encoding: 'utf8', flags: 'wx', mode: 0o600 });
  let streamError: Error | null = null;
  outStream.on('error', (err) => {
    streamError = err instanceof Error ? err : new Error(String(err));
  });

  let mergedSourceEntries = 0;
  try {
    for (const c of catalogMap.values()) {
      outStream.write(
        `${JSON.stringify({
          kind: 'catalog',
          media_id: c.media_id,
          tmdb_id: c.tmdb_id,
          media_type: c.media_type,
          updated_at: c.updated_at,
          is_deleted: c.is_deleted,
          deleted_at: c.deleted_at,
          meta: c.meta,
        })}\n`
      );
    }
    for (const b of sourcesMap.values()) {
      const mergedSources = Array.from(b.sourcesByKey.values()).map((entry) => entry.item);
      mergedSourceEntries += mergedSources.length;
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
          sources: mergedSources,
        })}\n`
      );
    }
    await new Promise<void>((resolve, reject) => {
      if (streamError) {
        reject(streamError);
        return;
      }
      outStream.once('error', reject);
      outStream.end(() => (streamError ? reject(streamError) : resolve()));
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
