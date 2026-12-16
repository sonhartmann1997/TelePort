import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ContainerProbeResult,
  SupportedContainer,
  probeContainerFirst4MiB,
} from './container-probe';

/**
 * TelePort V1.4-Final (Phase 0) — Sanitizing Remux & Media Metadata Probe (`docs/CONTRACT.md` §2.1 & §2.2).
 *
 * Enforces exact contract remux flags:
 *   ffmpeg -map 0:v:0 -map 0:a -map 0:s? -map_metadata -1 -map_chapters 0 -c copy
 *   + MP4: -movflags +faststart
 *   + MKV: -reserve_index_space 2048k
 * followed by the hard 4-MiB Cues (0x1C53BB6B) / moov byte probe.
 */

export const TECH_MASK_LO_HDR10 = 1n << 0n;
export const TECH_MASK_LO_DV_P7 = 1n << 1n;
export const TECH_MASK_LO_DV_P8 = 1n << 2n;
export const TECH_MASK_LO_HAS_AC3_EAC3 = 1n << 3n;
export const TECH_MASK_LO_HAS_TRUEHD = 1n << 4n;
export const TECH_MASK_LO_HAS_DTS = 1n << 5n;
export const TECH_MASK_LO_HAS_PGS_ONLY = 1n << 6n;
export const TECH_MASK_LO_HAS_FORCED_DE = 1n << 7n;

export interface RemuxSanitizeOptions {
  inputPath: string;
  outputPath: string;
  container: SupportedContainer;
  ffmpegBin?: string;
  ffprobeBin?: string;
  reserveIndexSpace?: string;
}

export interface ProbedMediaMetadata {
  resolution: string;
  hdr: string;
  codec: string;
  languages: string[];
  techMaskLo: number;
  techMaskHi: number;
}

export interface RemuxSanitizeResult {
  outputPath: string;
  container: SupportedContainer;
  mimeType: 'video/mp4' | 'video/x-matroska';
  probe: ContainerProbeResult;
  metadata: ProbedMediaMetadata;
  ffmpegArgs: string[];
}

export function buildSanitizingRemuxArgs(params: {
  inputPath: string;
  outputPath: string;
  container: SupportedContainer;
  reserveIndexSpace?: string;
}): string[] {
  const args: string[] = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-i',
    params.inputPath,
    '-map',
    '0:v:0',
    '-map',
    '0:a',
    '-map',
    '0:s?',
    '-map_metadata',
    '-1',
    '-map_chapters',
    '0',
    '-c',
    'copy',
  ];

  if (params.container === 'mp4') {
    args.push('-movflags', '+faststart', '-f', 'mp4');
  } else {
    args.push('-reserve_index_space', params.reserveIndexSpace ?? '2048k', '-f', 'matroska');
  }

  args.push(params.outputPath);
  return args;
}

function runCommandChecked(bin: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));
    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      const stdout = Buffer.concat(stdoutChunks).toString('utf8');
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
      if (code !== 0) {
        reject(new Error(`${bin} exited with code ${code}: ${stderr.trim() || 'unknown error'}`));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

function inferResolutionLabel(height: number, width: number): string {
  if (height >= 2000 || width >= 3800) return '2160p';
  if (height >= 1000 || width >= 1900) return '1080p';
  if (height >= 700 || width >= 1200) return '720p';
  if (height > 0) return `${height}p`;
  return 'unknown';
}

function normalizeLanguageCode(raw: string | undefined): string | null {
  if (!raw) return null;
  const clean = raw.trim().toLowerCase();
  if (!clean || clean === 'und') return null;
  if (clean === 'ger' || clean === 'deu') return 'de';
  if (clean === 'eng') return 'en';
  if (clean === 'fra' || clean === 'fre') return 'fr';
  if (clean === 'spa') return 'es';
  if (clean === 'ita') return 'it';
  if (clean === 'jpn') return 'ja';
  return clean.slice(0, 3);
}

/**
 * Inspects stream codecs/HDR/languages via `ffprobe` and builds 64-bit-safe `(tech_mask_lo, tech_mask_hi)`
 * using BigInt (Contract §0.5 & §2.2 — NEVER JS signed 32-bit Number bit-ops).
 */
export async function probeMediaMetadata(
  filePath: string,
  ffprobeBin = 'ffprobe'
): Promise<ProbedMediaMetadata> {
  try {
    const { stdout } = await runCommandChecked(ffprobeBin, [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_streams',
      filePath,
    ]);
    const parsed = JSON.parse(stdout) as { streams?: Array<Record<string, unknown>> };
    const streams = Array.isArray(parsed.streams) ? parsed.streams : [];

    let resolution = 'unknown';
    let codec = 'unknown';
    let hdr = 'sdr';
    let mask = 0n;
    const languagesSet = new Set<string>();
    let subtitleCount = 0;
    let pgsSubtitleCount = 0;

    for (const s of streams) {
      const codecType = String(s.codec_type ?? '').toLowerCase();
      const codecName = String(s.codec_name ?? '').toLowerCase();
      const tags = (s.tags && typeof s.tags === 'object' ? s.tags : {}) as Record<string, unknown>;
      const disp = (s.disposition && typeof s.disposition === 'object'
        ? s.disposition
        : {}) as Record<string, unknown>;

      if (codecType === 'video' && codec === 'unknown') {
        codec = codecName || 'unknown';
        resolution = inferResolutionLabel(Number(s.height ?? 0), Number(s.width ?? 0));

        const colorTransfer = String(s.color_transfer ?? '').toLowerCase();
        const sideData = Array.isArray(s.side_data_list)
          ? (s.side_data_list as Array<Record<string, unknown>>)
          : [];

        let hasDv = false;
        let dvProfile = -1;
        for (const sd of sideData) {
          const sdType = String(sd.side_data_type ?? '').toLowerCase();
          if (sdType.includes('dovi') || sdType.includes('dolby vision')) {
            hasDv = true;
            if (typeof sd.dv_profile === 'number') {
              dvProfile = sd.dv_profile;
            }
          }
        }
        const isHdr10 = colorTransfer === 'smpte2084';
        if (isHdr10) mask |= TECH_MASK_LO_HDR10;
        if (hasDv && dvProfile === 7) mask |= TECH_MASK_LO_DV_P7;
        if (hasDv && dvProfile === 8) mask |= TECH_MASK_LO_DV_P8;

        if (hasDv && isHdr10) hdr = 'dv_hdr10';
        else if (hasDv) hdr = 'dv';
        else if (isHdr10) hdr = 'hdr10';
        else if (colorTransfer === 'arib-std-b67') hdr = 'hlg';
        else hdr = 'sdr';
      } else if (codecType === 'audio') {
        const lang = normalizeLanguageCode(typeof tags.language === 'string' ? tags.language : undefined);
        if (lang) languagesSet.add(lang);
        if (codecName === 'ac3' || codecName === 'eac3') mask |= TECH_MASK_LO_HAS_AC3_EAC3;
        if (codecName === 'truehd') mask |= TECH_MASK_LO_HAS_TRUEHD;
        if (codecName === 'dts') mask |= TECH_MASK_LO_HAS_DTS;
      } else if (codecType === 'subtitle') {
        subtitleCount++;
        if (codecName === 'hdmv_pgs_subtitle' || codecName === 'pgssub') {
          pgsSubtitleCount++;
        }
        const lang = normalizeLanguageCode(typeof tags.language === 'string' ? tags.language : undefined);
        if (lang === 'de' && Number(disp.forced ?? 0) === 1) {
          mask |= TECH_MASK_LO_HAS_FORCED_DE;
        }
      }
    }

    if (subtitleCount > 0 && pgsSubtitleCount === subtitleCount) {
      mask |= TECH_MASK_LO_HAS_PGS_ONLY;
    }

    const techMaskLo = Number(mask & 0xffffffffn);
    const techMaskHi = Number((mask >> 32n) & 0xffffffffn);

    return {
      resolution,
      hdr,
      codec,
      languages: Array.from(languagesSet),
      techMaskLo,
      techMaskHi,
    };
  } catch {
    return {
      resolution: 'unknown',
      hdr: 'sdr',
      codec: 'unknown',
      languages: [],
      techMaskLo: 0,
      techMaskHi: 0,
    };
  }
}

/**
 * Executes the Sanitizing-Remux into a temporary file, runs the mandatory 4-MiB byte probe,
 * and atomically renames to `outputPath` only after the probe succeeds.
 */
export async function sanitizingRemuxAndProbe(
  options: RemuxSanitizeOptions
): Promise<RemuxSanitizeResult> {
  const ffmpegBin = options.ffmpegBin ?? 'ffmpeg';
  const ffprobeBin = options.ffprobeBin ?? 'ffprobe';

  await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
  const tmpPath = `${options.outputPath}.remux.tmp`;

  const ffmpegArgs = buildSanitizingRemuxArgs({
    inputPath: options.inputPath,
    outputPath: tmpPath,
    container: options.container,
    reserveIndexSpace: options.reserveIndexSpace,
  });

  try {
    await runCommandChecked(ffmpegBin, ffmpegArgs);
    const probe = await probeContainerFirst4MiB(tmpPath, options.container);
    const outMeta = await probeMediaMetadata(tmpPath, ffprobeBin);
    const inMeta = await probeMediaMetadata(options.inputPath, ffprobeBin);

    // `-map_metadata -1` intentionally strips tags from the sanitized output container;
    // preserve audio language list & forced-DE flag strictly for the E2E-encrypted manifest.
    const mergedLanguages = outMeta.languages.length > 0 ? outMeta.languages : inMeta.languages;
    const outMask = (BigInt(outMeta.techMaskHi >>> 0) << 32n) | BigInt(outMeta.techMaskLo >>> 0);
    const inMask = (BigInt(inMeta.techMaskHi >>> 0) << 32n) | BigInt(inMeta.techMaskLo >>> 0);
    const mergedMask = outMask | (inMask & TECH_MASK_LO_HAS_FORCED_DE);

    const metadata: ProbedMediaMetadata = {
      resolution: outMeta.resolution !== 'unknown' ? outMeta.resolution : inMeta.resolution,
      hdr: outMeta.hdr !== 'sdr' ? outMeta.hdr : inMeta.hdr,
      codec: outMeta.codec !== 'unknown' ? outMeta.codec : inMeta.codec,
      languages: mergedLanguages,
      techMaskLo: Number(mergedMask & 0xffffffffn),
      techMaskHi: Number((mergedMask >> 32n) & 0xffffffffn),
    };

    await fs.rename(tmpPath, options.outputPath);

    return {
      outputPath: options.outputPath,
      container: options.container,
      mimeType: probe.mimeType,
      probe,
      metadata,
      ffmpegArgs,
    };
  } catch (err) {
    await fs.rm(tmpPath, { force: true }).catch(() => undefined);
    throw err;
  }
}
