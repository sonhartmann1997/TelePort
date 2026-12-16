import fs from 'node:fs/promises';
import path from 'node:path';
import {
  SupportedContainer,
  probeContainerFirst4MiB,
} from '../src/uploader/container-probe';
import {
  probeMediaMetadata,
  sanitizingRemuxAndProbe,
} from '../src/uploader/remux-sanitize';
import {
  packMovieToSlabs,
  verifyPackedSlabFile,
} from '../src/uploader/slab-packer';

/**
 * TelePort V1.4-Final (Phase 0) — PC Uploader CLI (Single-Movie Mode `slot_start = 0`).
 *
 * Pipeline:
 * 1. Sanitizing Remux (`ffmpeg -map 0:v:0 -map 0:a -map 0:s? -map_metadata -1 -map_chapters 0 -c copy`,
 *    MP4 `+faststart` / MKV `-reserve_index_space 2048k`) + hard 4-MiB byte probe (`moov` / `Cues 0x1C53BB6B`).
 * 2. Continuous `aes-256-ctr-v2` encryption + `192 MiB + 8 KiB` (`201,334,784` B) slab packing with CSPRNG
 *    rest-slots and opaque `<16-B-rand-hex>.bin` filenames (0 captions, 0 previews).
 * 3. Emits `schema_version: 2` `sources[]` manifest (without `uri` in `extents[]`) and upload slab descriptors.
 */

interface CliOptions {
  inputPath: string;
  outDir: string;
  tmdbId: number;
  season: number;
  episode: number;
  container: SupportedContainer;
  zone: string;
  accountSlot: number;
  dcId: number;
  skipRemux: boolean;
  verifySlabs: boolean;
  keepRemuxed: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const map = new Map<string, string>();
  const flags = new Set<string>();

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--skip-remux' || arg === '--verify' || arg === '--keep-remuxed' || arg === '--help') {
      flags.add(arg);
      continue;
    }
    if (arg.startsWith('--')) {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error(`Missing value for argument ${arg}`);
      }
      map.set(arg, next);
      i++;
    }
  }

  if (flags.has('--help')) {
    console.log(
      [
        'Usage: npx tsx scripts/pc-uploader.ts --input <file> --out-dir <dir> --tmdb-id <id> [options]',
        'Options:',
        '  --container mkv|mp4   Target container (default: inferred from input, fallback mkv)',
        '  --season <n>          Season number (default: 0 for movie)',
        '  --episode <n>         Episode number (default: 0 for movie)',
        '  --zone <zone>         Storage zone (default: eu-central)',
        '  --account-slot <n>    Storage account slot (default: 1)',
        '  --dc-id <n>           Telegram DC ID (default: 2)',
        '  --skip-remux          Skip ffmpeg remux (still enforces mandatory 4-MiB probe!)',
        '  --verify              Re-read and verify all packed 201,334,784-B slab files',
        '  --keep-remuxed        Keep intermediate sanitized container file in out-dir',
      ].join('\n')
    );
    process.exit(0);
  }

  const inputPath = map.get('--input');
  const outDir = map.get('--out-dir');
  const tmdbIdRaw = map.get('--tmdb-id');
  if (!inputPath || !outDir || !tmdbIdRaw) {
    throw new Error('Required arguments: --input, --out-dir, --tmdb-id (use --help for usage)');
  }

  const tmdbId = Number.parseInt(tmdbIdRaw, 10);
  const season = Number.parseInt(map.get('--season') ?? '0', 10);
  const episode = Number.parseInt(map.get('--episode') ?? '0', 10);
  const accountSlot = Number.parseInt(map.get('--account-slot') ?? '1', 10);
  const dcId = Number.parseInt(map.get('--dc-id') ?? '2', 10);

  const ext = path.extname(inputPath).toLowerCase();
  const inferredContainer: SupportedContainer = ext === '.mp4' || ext === '.m4v' ? 'mp4' : 'mkv';
  const containerRaw = (map.get('--container') ?? inferredContainer).toLowerCase();
  if (containerRaw !== 'mkv' && containerRaw !== 'mp4') {
    throw new Error(`Unsupported --container '${containerRaw}' (expected 'mkv' or 'mp4')`);
  }

  return {
    inputPath: path.resolve(inputPath),
    outDir: path.resolve(outDir),
    tmdbId,
    season,
    episode,
    container: containerRaw,
    zone: map.get('--zone') ?? 'eu-central',
    accountSlot,
    dcId,
    skipRemux: flags.has('--skip-remux'),
    verifySlabs: flags.has('--verify'),
    keepRemuxed: flags.has('--keep-remuxed'),
  };
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  await fs.mkdir(opts.outDir, { recursive: true });

  const slabsDir = path.join(opts.outDir, 'slabs');
  let preparedPath = opts.inputPath;
  let tempRemuxPath: string | null = null;

  try {
    let mimeType: 'video/mp4' | 'video/x-matroska';
    let metadata;

    if (opts.skipRemux) {
      const probe = await probeContainerFirst4MiB(opts.inputPath, opts.container);
      mimeType = probe.mimeType;
      metadata = await probeMediaMetadata(opts.inputPath);
    } else {
      tempRemuxPath = path.join(opts.outDir, `sanitized_input.${opts.container}`);
      const remuxed = await sanitizingRemuxAndProbe({
        inputPath: opts.inputPath,
        outputPath: tempRemuxPath,
        container: opts.container,
      });
      preparedPath = remuxed.outputPath;
      mimeType = remuxed.mimeType;
      metadata = remuxed.metadata;
    }

    const packed = await packMovieToSlabs({
      inputPath: preparedPath,
      outputDir: slabsDir,
      tmdbId: opts.tmdbId,
      season: opts.season,
      episode: opts.episode,
      origMimeType: mimeType,
      zone: opts.zone,
      accountSlot: opts.accountSlot,
      dcId: opts.dcId,
      resolution: metadata.resolution,
      hdr: metadata.hdr,
      codec: metadata.codec,
      languages: metadata.languages,
      techMaskLo: metadata.techMaskLo,
      techMaskHi: metadata.techMaskHi,
    });

    if (opts.verifySlabs) {
      for (const slab of packed.slabs) {
        await verifyPackedSlabFile(slab.file_path, slab.slab_id, slab.slab_root_hex);
      }
    }

    const manifestPath = path.join(opts.outDir, 'sources-manifest.v2.json');
    const slabsPlanPath = path.join(opts.outDir, 'slabs-upload-plan.json');
    await fs.writeFile(manifestPath, `${JSON.stringify(packed.manifest, null, 2)}\n`, 'utf8');
    await fs.writeFile(
      slabsPlanPath,
      `${JSON.stringify({ slabs: packed.slabs }, null, 2)}\n`,
      'utf8'
    );

    console.log(
      JSON.stringify(
        {
          ok: true,
          manifest_path: manifestPath,
          slabs_plan_path: slabsPlanPath,
          slab_count: packed.slabs.length,
          real_total_size: packed.manifest.sources[0].real_total_size,
          source_id: packed.manifest.sources[0].source_id,
          verified: opts.verifySlabs,
        },
        null,
        2
      )
    );
  } finally {
    if (tempRemuxPath && !opts.keepRemuxed) {
      await fs.rm(tempRemuxPath, { force: true }).catch(() => undefined);
    }
  }
}

main().catch((err) => {
  console.error('PC-Uploader failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
