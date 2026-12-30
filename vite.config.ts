import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import {defineConfig, Plugin} from 'vite';
import {extractStaticTmaAssets} from './scripts/build-worker.mjs';

const rootDir = import.meta.dirname || path.resolve();
const modulesDir = path.resolve(rootDir, 'worker-modules');
const buildDir = path.resolve(rootDir, 'build');
const workerFile = path.resolve(buildDir, 'worker.js');
const legacyRootWorkerFile = path.resolve(rootDir, 'worker.js');

function assembleWorkerFromModulesSync(): string | null {
  if (!fs.existsSync(modulesDir)) return null;
  const files = fs
    .readdirSync(modulesDir)
    .filter((f) => f.endsWith('.js'))
    .sort();
  if (files.length === 0) return null;
  const combined =
    files
      .map((f) => fs.readFileSync(path.join(modulesDir, f), 'utf8').trimEnd())
      .join('\n\n') + '\n';

  return combined;
}

function cleanAiStudioAttachments(baseDir: string) {
  const aiStudioDir = path.join(baseDir, 'assets', 'aistudio');
  if (fs.existsSync(aiStudioDir)) {
    fs.rmSync(aiStudioDir, {recursive: true, force: true});
  }
}

function isAiStudioWorkspace(): boolean {
  if (process.env.WORKERS_CI || process.env.CF_PAGES || process.env.GITHUB_ACTIONS) {
    return false;
  }
  return (
    process.env.DISABLE_HMR === 'true' ||
    fs.existsSync('/.aistudio') ||
    fs.existsSync(path.join(rootDir, '.aistudio'))
  );
}

function cloudflareStudioPlugin(): Plugin {
  return {
    name: 'cloudflare-studio-plugin',
    buildStart() {
      cleanAiStudioAttachments(path.resolve(rootDir, 'public'));
      if (isAiStudioWorkspace()) {
        // Keep AI Studio VFS clean of generated worker artifacts so GitHub Sync only tracks worker-modules/*.js
        if (fs.existsSync(legacyRootWorkerFile)) {
          fs.rmSync(legacyRootWorkerFile, {force: true});
        }
        if (fs.existsSync(buildDir)) {
          fs.rmSync(buildDir, {recursive: true, force: true});
        }
      }
    },
    configureServer(server) {
      cleanAiStudioAttachments(path.resolve(rootDir, 'public'));
      let cachedMtimeKey = '';
      let cachedEtag = '';
      let cachedRawBuf: Buffer | null = null;
      let cachedGzipBuf: Buffer | null = null;

      const getAssembledWorkerBuffers = () => {
        if (!fs.existsSync(modulesDir)) return null;
        const files = fs
          .readdirSync(modulesDir)
          .filter((f) => f.endsWith('.js'))
          .sort();
        if (files.length === 0) return null;
        let mtimeKey = String(files.length);
        for (const f of files) {
          const st = fs.statSync(path.join(modulesDir, f));
          mtimeKey += `:${st.mtimeMs}:${st.size}`;
        }
        if (cachedRawBuf && cachedMtimeKey === mtimeKey) {
          return { raw: cachedRawBuf, gzip: cachedGzipBuf, etag: cachedEtag };
        }
        const combined =
          files
            .map((f) => fs.readFileSync(path.join(modulesDir, f), 'utf8').trimEnd())
            .join('\n\n') + '\n';
        cachedRawBuf = Buffer.from(combined, 'utf8');
        cachedGzipBuf = zlib.gzipSync(cachedRawBuf, { level: 6 });
        cachedEtag = `W/"tpw-${crypto.createHash('sha256').update(mtimeKey).digest('hex').slice(0, 16)}"`;
        cachedMtimeKey = mtimeKey;
        return { raw: cachedRawBuf, gzip: cachedGzipBuf, etag: cachedEtag };
      };

      server.middlewares.use((req, res, next) => {
        if (req.url && req.url.split('?')[0] === '/worker.js') {
          const bufs = getAssembledWorkerBuffers();
          if (bufs) {
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('ETag', bufs.etag);
            res.setHeader('Vary', 'Accept-Encoding');
            const ifNoneMatch = String(req.headers['if-none-match'] || '').trim();
            if (ifNoneMatch && ifNoneMatch.includes(bufs.etag)) {
              res.statusCode = 304;
              res.end();
              return;
            }
            const acceptEnc = String(req.headers['accept-encoding'] || '');
            if (acceptEnc.includes('gzip') && bufs.gzip) {
              res.setHeader('Content-Encoding', 'gzip');
              res.setHeader('Content-Length', String(bufs.gzip.byteLength));
              res.end(bufs.gzip);
              return;
            }
            res.setHeader('Content-Length', String(bufs.raw.byteLength));
            res.end(bufs.raw);
            return;
          }
          if (fs.existsSync(workerFile)) {
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
            fs.createReadStream(workerFile).pipe(res);
            return;
          }
        }
        next();
      });
    },
    async closeBundle() {
      const distDir = path.resolve(rootDir, 'dist');
      if (fs.existsSync(legacyRootWorkerFile)) {
        fs.rmSync(legacyRootWorkerFile, {force: true});
      }
      if (isAiStudioWorkspace()) {
        // Keep AI Studio VFS clean of /dist and /build so GitHub Sync only uploads source files (< 400 KB each)
        if (fs.existsSync(distDir)) {
          fs.rmSync(distDir, {recursive: true, force: true});
        }
        if (fs.existsSync(buildDir)) {
          fs.rmSync(buildDir, {recursive: true, force: true});
        }
        return;
      }
      if (!fs.existsSync(distDir)) {
        fs.mkdirSync(distDir, {recursive: true});
      }
      if (!fs.existsSync(buildDir)) {
        fs.mkdirSync(buildDir, {recursive: true});
      }
      cleanAiStudioAttachments(distDir);
      const distWorkerCopy = path.join(distDir, 'worker.js');
      if (fs.existsSync(distWorkerCopy)) {
        fs.rmSync(distWorkerCopy, {force: true});
      }

      // Extract & minify static TMA CSS/JS into dist/assets/ and emit SLIM build/worker.js (~55%+ kleiner!)
      const assembled = assembleWorkerFromModulesSync();
      if (assembled) {
        const {slimWorkerCode, assets, stats} = await extractStaticTmaAssets(assembled, {
          minify: true,
        });
        const distAssetsDir = path.join(distDir, 'assets');
        fs.mkdirSync(distAssetsDir, {recursive: true});
        for (const asset of assets) {
          fs.writeFileSync(path.join(distAssetsDir, asset.fileName), asset.content, 'utf8');
        }
        fs.writeFileSync(workerFile, slimWorkerCode, 'utf8');
        const lazySummary = [
          stats.modalsFileName ? `${stats.modalsFileName} (${(stats.modalsBytes / 1024).toFixed(1)} KB)` : '',
          stats.spatialFileName ? `${stats.spatialFileName} (${(stats.spatialBytes / 1024).toFixed(1)} KB)` : '',
        ]
          .filter(Boolean)
          .join(', ');
        console.log(
          `[Cloudflare Static Asset Offload] Slim build/worker.js: ${(stats.slimWorkerBytes / 1024).toFixed(1)} KB (vorher ${(stats.originalWorkerBytes / 1024).toFixed(1)} KB, -${stats.savedPercent}%) | Assets: ${stats.cssFileName} (${(stats.cssBytes / 1024).toFixed(1)} KB), ${stats.jsFileName} (${(stats.jsBytes / 1024).toFixed(1)} KB), ${stats.vaultFileName} (${(stats.vaultBytes / 1024).toFixed(1)} KB)${lazySummary ? `, Lazy: ${lazySummary}` : ''}`
        );
      }

      const tmaCsp =
        "default-src 'self'; script-src 'self' 'unsafe-inline' https://telegram.org; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; media-src 'self' blob:; img-src 'self' data: blob: https://image.tmdb.org https://i.ytimg.com https://img.youtube.com; connect-src 'self' wss://*.web.telegram.org wss://*.telegram.org https://api.themoviedb.org; frame-src 'self' https://oauth.telegram.org https://www.youtube.com https://www.youtube-nocookie.com; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://web.telegram.org https://*.telegram.org";
      fs.writeFileSync(
        path.join(distDir, '_headers'),
        `/*\n  Referrer-Policy: no-referrer\n  X-Content-Type-Options: nosniff\n  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()\n  Access-Control-Expose-Headers: Date, Retry-After, ETag\n  Content-Security-Policy: ${tmaCsp}\n\n/\n  Cache-Control: no-cache, no-store, must-revalidate\n\n/app\n  Cache-Control: no-cache, no-store, must-revalidate\n\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n\n/favicon.svg\n  Cache-Control: public, max-age=86400\n\n/manifest.json\n  Cache-Control: public, max-age=86400\n\n/robots.txt\n  Cache-Control: public, max-age=86400\n\n/sw.js\n  Cache-Control: no-cache, no-store, must-revalidate\n  Service-Worker-Allowed: /\n  Referrer-Policy: no-referrer\n  X-Content-Type-Options: nosniff\n  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()\n  Content-Security-Policy: ${tmaCsp}\n`,
        'utf8'
      );
      fs.writeFileSync(
        path.join(distDir, '.assetsignore'),
        'aistudio\naistudio/**\nassets/aistudio\nassets/aistudio/**\n*.zip\n*.rar\n*.tar.gz\n',
        'utf8'
      );
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), cloudflareStudioPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(rootDir, '.'),
      },
    },
    build: {
      chunkSizeWarningLimit: 1000,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'vendor-react',
                test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                priority: 20,
              },
              {
                name: 'vendor-icons',
                test: /node_modules[\\/]lucide-react[\\/]/,
                priority: 15,
              },
              {
                name: 'vendor-zip',
                test: /node_modules[\\/]jszip[\\/]/,
                priority: 10,
              },
            ],
          },
        },
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
