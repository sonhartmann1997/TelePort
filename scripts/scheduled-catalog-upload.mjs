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
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { acquireUploadLock } from './upload-lock.mjs';

function getDefaultImportBaseDir() {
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

function ensurePrivateDir0700(dirPath, label = 'dir') {
  const resolved = path.resolve(dirPath);
  const currentUid = typeof process.getuid === 'function' ? process.getuid() : null;
  const homeDir = (os.homedir() ?? '').trim();
  const isHomeDir = Boolean(homeDir) && path.isAbsolute(homeDir) && resolved === path.resolve(homeDir);
  let exists = false;
  try {
    const st = fs.lstatSync(resolved);
    if (st.isSymbolicLink()) {
      throw new Error(`PRIVATE_DIR_SYMLINK_FORBIDDEN (${label}): '${resolved}' must not be a symlink`);
    }
    if (!st.isDirectory()) {
      throw new Error(`PRIVATE_DIR_NOT_A_DIRECTORY (${label}): '${resolved}' must be a directory`);
    }
    if (currentUid !== null && st.uid !== currentUid) {
      throw new Error(`PRIVATE_DIR_WRONG_OWNER (${label}): '${resolved}' is owned by uid ${st.uid}, expected ${currentUid}`);
    }
    exists = true;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (!exists) {
    const missing = [];
    let cur = resolved;
    while (true) {
      missing.push(cur);
      const parent = path.dirname(cur);
      if (parent === cur) break;
      try {
        fs.lstatSync(parent);
        break;
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
        cur = parent;
      }
    }
    for (let i = missing.length - 1; i >= 0; i--) {
      const seg = missing[i];
      try {
        fs.mkdirSync(seg, { mode: 0o700 });
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
      const fd = fs.openSync(seg, fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0) | (fs.constants.O_NOFOLLOW ?? 0));
      try {
        const st = fs.fstatSync(fd);
        if (!st.isDirectory()) throw new Error(`PRIVATE_DIR_NOT_A_DIRECTORY (${label}): '${seg}'`);
        if (currentUid !== null && st.uid !== currentUid) {
          throw new Error(`PRIVATE_DIR_WRONG_OWNER (${label}): '${seg}'`);
        }
        if ((st.mode & 0o777) !== 0o700) fs.fchmodSync(fd, 0o700);
      } finally {
        fs.closeSync(fd);
      }
    }
    return;
  }
  const fd = fs.openSync(resolved, fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0) | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const st = fs.fstatSync(fd);
    if (!st.isDirectory()) throw new Error(`PRIVATE_DIR_NOT_A_DIRECTORY (${label}): '${resolved}'`);
    if (currentUid !== null && st.uid !== currentUid) {
      throw new Error(`PRIVATE_DIR_WRONG_OWNER (${label}): '${resolved}'`);
    }
    if (!isHomeDir && (st.mode & 0o777) !== 0o700) fs.fchmodSync(fd, 0o700);
  } finally {
    fs.closeSync(fd);
  }
}

function assertNotSymlinkOrForeignFile(filePath, label = 'file') {
  const resolved = path.resolve(filePath);
  let st;
  try {
    st = fs.lstatSync(resolved);
  } catch (err) {
    if (err.code === 'ENOENT') return;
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
    throw new Error(`PRIVATE_FILE_WRONG_OWNER (${label}): '${resolved}' is owned by uid ${st.uid}, expected ${currentUid}`);
  }
}

function parseArgs(argv) {
  const defaultBaseDir = getDefaultImportBaseDir();
  const opts = {
    repoDir: process.cwd(),
    dbName: 'teleport-db',
    inputFile: '',
    appKeyFile: '',
    chunksDir: path.join(defaultBaseDir, 'chunks'),
    backupDir: path.join(defaultBaseDir, 'backups'),
    stateFile: '',
    vaultDir: '',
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
    else if (a === '--vault-dir') opts.vaultDir = argv[++i] || '';
    else if (a === '--no-delta') opts.deltaMode = false;
    else if (a === '--no-pack-seasons') opts.packSeasons = false;
    else if (a === '--prune-missing') opts.pruneMissing = true;
    else if (a === '--map-invalid-ids') opts.mapInvalidIds = true;
    else if (a === '--max-daily-writes') opts.maxDailyWrites = Number(argv[++i] || '0');
  }
  return opts;
}

function run(cmd, args, cwd, extraEnv = null) {
  const res = spawnSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
  });
  return res.status ?? 1;
}

function resolveUserIdPepperEnv(appKeyFile, vaultDir = '') {
  const fromEnv = String(process.env.USER_ID_PEPPER || process.env.USER_HASH_PEPPER || '').trim();
  if (fromEnv) {
    return { USER_ID_PEPPER: fromEnv };
  }
  const candidateDirs = [];
  if (vaultDir && String(vaultDir).trim()) {
    candidateDirs.push(path.resolve(String(vaultDir).trim()));
  }
  if (appKeyFile && String(appKeyFile).trim()) {
    const akDir = path.dirname(path.resolve(String(appKeyFile).trim()));
    if (!candidateDirs.includes(akDir)) {
      candidateDirs.push(akDir);
    }
  }
  for (const dir of candidateDirs) {
    const secPath = path.join(dir, 'cloudflare-worker-secrets.json');
    try {
      assertNotSymlinkOrForeignFile(secPath, 'cloudflare-worker-secrets.json');
      const fd = fs.openSync(secPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      try {
        const st = fs.fstatSync(fd);
        if (!st.isFile()) continue;
        const raw = fs.readFileSync(fd, 'utf8');
        const sec = JSON.parse(raw);
        const pepper = String(sec?.USER_ID_PEPPER || sec?.USER_HASH_PEPPER || '').trim();
        if (pepper) {
          return { USER_ID_PEPPER: pepper };
        }
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      // Try next candidate directory
    }
  }
  return null;
}

function stripAnsi(s) {
  return String(s || '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
}

function fetchD1Head(dbName, cwd) {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(String(dbName || ''))) {
    throw new Error(`INVALID_DB_NAME: '${dbName}'`);
  }
  const sql =
    'SELECT MAX(COALESCE(catalog_revision_id, 0), COALESCE((SELECT MAX(revision_id) FROM media_catalog), 0), COALESCE((SELECT MAX(revision_id) FROM media_sources), 0)) AS effective_head_rev, catalog_revision_id, current_key_version FROM system_meta WHERE id = 1;';
  const res = spawnSync('npx', ['-y', 'wrangler', 'd1', 'execute', dbName, '--remote', '--json', '--command', sql], {
    cwd,
    encoding: 'utf8',
  });
  if (res.status !== 0) {
    throw new Error(
      `D1_HEAD_FETCH_FAILED (exit ${res.status}): ${stripAnsi(res.stderr || res.stdout || '').trim().slice(0, 400)}`
    );
  }
  const cleanOut = stripAnsi(res.stdout || '').trim();
  const candidates = [];
  for (let idx = cleanOut.indexOf('['); idx >= 0; idx = cleanOut.indexOf('[', idx + 1)) {
    candidates.push(idx);
  }
  let parsed = null;
  for (let i = candidates.length - 1; i >= 0; i--) {
    try {
      const val = JSON.parse(cleanOut.slice(candidates[i]));
      if (Array.isArray(val) && val[0] && Array.isArray(val[0].results)) {
        parsed = val;
        break;
      }
    } catch {}
  }
  if (!parsed) {
    throw new Error(`D1_HEAD_PARSE_FAILED: Could not parse JSON from wrangler output: ${cleanOut.slice(0, 300)}`);
  }
  const row = parsed[0].results[0];
  if (!row || typeof row !== 'object') {
    throw new Error('D1_HEAD_MISSING_SYSTEM_META: system_meta row id=1 not found');
  }
  const metaRev = Number(row.catalog_revision_id || 0);
  const effectiveRev = Math.max(metaRev, Number(row.effective_head_rev ?? metaRev) || 0);
  return {
    startRev: Math.max(1, Math.floor(effectiveRev) + 1),
    keyVersion: Math.max(1, Number(row.current_key_version || 1)),
    metaRev: Math.floor(metaRev),
    effectiveRev: Math.floor(effectiveRev),
  };
}

const opts = parseArgs(process.argv.slice(2));
const ckptPath = path.join(opts.chunksDir, 'upload-checkpoint.json');
const manifestPath = path.join(opts.chunksDir, 'manifest.json');
const pendingStatePath = path.join(opts.chunksDir, 'pending-import-state.json');

let uploadLock = null;
try {
  uploadLock = acquireUploadLock(opts.chunksDir, 'scheduled-catalog-upload');
} catch (err) {
  console.error(`[scheduled-catalog-upload] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

const onSignal = (sig) => {
  try {
    uploadLock?.release();
  } catch {}
  process.exit(sig === 'SIGINT' ? 130 : 143);
};
process.on('SIGINT', () => onSignal('SIGINT'));
process.on('SIGTERM', () => onSignal('SIGTERM'));

let exitCode = 0;
let fetchedHeadInfo = null;
try {
  if (!(fs.existsSync(ckptPath) && fs.existsSync(manifestPath))) {
    if (!opts.inputFile || !fs.existsSync(opts.inputFile)) {
      console.error(`[scheduled-catalog-upload] Input file missing: ${opts.inputFile}`);
      exitCode = 1;
    } else {
      fetchedHeadInfo = fetchD1Head(opts.dbName, opts.repoDir);
      const { startRev, keyVersion } = fetchedHeadInfo;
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

      const pepperEnv = resolveUserIdPepperEnv(opts.appKeyFile, opts.vaultDir);
      const rcEnc = run('npx', encArgs, opts.repoDir, pepperEnv);
      if (rcEnc !== 0) exitCode = rcEnc;
    }
  }

  if (exitCode === 0) {
    if (!fs.existsSync(manifestPath)) {
      console.log('[scheduled-catalog-upload] Nothing to upload (0 chunks).');
    } else {
      let hasChunks = false;
      try {
        const manifestObj = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (!Array.isArray(manifestObj?.chunks) || manifestObj.chunks.length === 0) {
          console.log('[scheduled-catalog-upload] Nothing to upload (manifest has 0 chunks).');
          try {
            if (fs.existsSync(ckptPath)) fs.unlinkSync(ckptPath);
          } catch {}
        } else {
          hasChunks = true;
        }
      } catch (err) {
        console.error(`[scheduled-catalog-upload] Invalid manifest.json: ${err.message}`);
        exitCode = 1;
      }

      if (exitCode === 0 && !hasChunks && fetchedHeadInfo && fetchedHeadInfo.effectiveRev > fetchedHeadInfo.metaRev) {
        const healSql = `UPDATE system_meta SET catalog_revision_id = MAX(catalog_revision_id, ${fetchedHeadInfo.effectiveRev}), updated_at = ${Date.now()} WHERE id = 1;`;
        spawnSync('npx', ['-y', 'wrangler', 'd1', 'execute', opts.dbName, '--remote', '--command', healSql], {
          cwd: opts.repoDir,
          encoding: 'utf8',
        });
      }

      if (exitCode === 0 && hasChunks) {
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

        const rcUp = run('npx', upArgs, opts.repoDir, uploadLock.childEnv);
        const atomicWriteJson0600 = (targetPath, obj) => {
          const resolvedState = path.resolve(targetPath);
          ensurePrivateDir0700(path.dirname(resolvedState), 'stateFileDir');
          assertNotSymlinkOrForeignFile(resolvedState, 'stateFile');
          const payload = Buffer.from(`${JSON.stringify(obj, null, 2)}\n`, 'utf8');
          const tmpTarget = path.join(
            path.dirname(resolvedState),
            `.${path.basename(resolvedState)}.tmp.${process.pid}.${crypto.randomBytes(8).toString('hex')}`
          );
          const flags =
            fs.constants.O_WRONLY |
            fs.constants.O_CREAT |
            fs.constants.O_EXCL |
            (fs.constants.O_NOFOLLOW ?? 0);
          let fd = null;
          try {
            fd = fs.openSync(tmpTarget, flags, 0o600);
            fs.writeFileSync(fd, payload);
            fs.fchmodSync(fd, 0o600);
            fs.closeSync(fd);
            fd = null;
            fs.renameSync(tmpTarget, resolvedState);
          } catch (err) {
            if (fd !== null) {
              try {
                fs.closeSync(fd);
              } catch {}
            }
            try {
              fs.unlinkSync(tmpTarget);
            } catch {}
            throw err;
          }
        };

        const readOwnedRegularJsonNofollow = (filePath, label) => {
          const resolved = path.resolve(filePath);
          const fd = fs.openSync(resolved, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
          try {
            const st = fs.fstatSync(fd);
            if (!st.isFile()) {
              throw new Error(`PRIVATE_FILE_NOT_A_FILE (${label}): '${resolved}' must be a regular file`);
            }
            const currentUid = typeof process.getuid === 'function' ? process.getuid() : null;
            if (currentUid !== null && st.uid !== currentUid) {
              throw new Error(`PRIVATE_FILE_WRONG_OWNER (${label}): '${resolved}' owned by uid ${st.uid}`);
            }
            const parsed = JSON.parse(fs.readFileSync(fd, 'utf8'));
            return parsed && typeof parsed === 'object' ? parsed : null;
          } finally {
            fs.closeSync(fd);
          }
        };

        if (rcUp !== 0) {
          // Promote already-completed chunks into stateFile so they are never re-uploaded if the user later discards the checkpoint
          if (opts.deltaMode && opts.stateFile && fs.existsSync(pendingStatePath) && fs.existsSync(ckptPath)) {
            try {
              const ckptObj = readOwnedRegularJsonNofollow(ckptPath, 'uploadCheckpoint');
              const completedChunks = Array.isArray(ckptObj?.completedChunks) ? ckptObj.completedChunks : [];
              const pendingObj = readOwnedRegularJsonNofollow(pendingStatePath, 'pendingState');
              const chunkMap = pendingObj?.chunkStateKeys && typeof pendingObj.chunkStateKeys === 'object' ? pendingObj.chunkStateKeys : null;
              const pendingEntries = pendingObj?.entries && typeof pendingObj.entries === 'object' ? pendingObj.entries : {};
              if (chunkMap && completedChunks.length > 0) {
                let current = { version: 1, updatedAtMs: 0, entries: {} };
                if (fs.existsSync(opts.stateFile)) {
                  const parsedCur = readOwnedRegularJsonNofollow(opts.stateFile, 'stateFile');
                  if (parsedCur) {
                    current = {
                      version: 1,
                      updatedAtMs: Number(parsedCur.updatedAtMs ?? 0),
                      ...(typeof parsedCur.packSeasons === 'boolean' ? { packSeasons: parsedCur.packSeasons } : {}),
                      ...(typeof parsedCur.zkAllowlistSynced === 'boolean' ? { zkAllowlistSynced: parsedCur.zkAllowlistSynced } : {}),
                      entries: parsedCur.entries && typeof parsedCur.entries === 'object' ? { ...parsedCur.entries } : {},
                    };
                  }
                }
                let promoted = 0;
                for (const cf of completedChunks) {
                  const keys = chunkMap[cf];
                  if (!Array.isArray(keys)) continue;
                  for (const k of keys) {
                    if (typeof k !== 'string' || !k) continue;
                    if (Object.prototype.hasOwnProperty.call(pendingEntries, k)) {
                      if (current.entries[k] !== pendingEntries[k]) {
                        current.entries[k] = pendingEntries[k];
                        promoted++;
                      }
                    } else if (Object.prototype.hasOwnProperty.call(current.entries, k)) {
                      delete current.entries[k];
                      promoted++;
                    }
                  }
                }
                if (promoted > 0) {
                  current.updatedAtMs = Date.now();
                  if (typeof pendingObj.packSeasons === 'boolean') current.packSeasons = pendingObj.packSeasons;
                  atomicWriteJson0600(opts.stateFile, current);
                  console.log(`[scheduled-catalog-upload] Promoted ${promoted} completed delta entries into state file.`);
                }
              }
            } catch (err) {
              console.warn(`[scheduled-catalog-upload] Partial delta promotion skipped: ${err instanceof Error ? err.message : String(err)}`);
            }
          }
          exitCode = rcUp;
        } else {
          // Cross-device safe atomic promotion (0700 dir, 0600 file, O_EXCL | O_NOFOLLOW)
          if (opts.deltaMode && opts.stateFile && fs.existsSync(pendingStatePath)) {
            const pendingObj = readOwnedRegularJsonNofollow(pendingStatePath, 'pendingState');
            const cleanState = {
              version: 1,
              updatedAtMs: Number(pendingObj?.updatedAtMs ?? Date.now()),
              ...(typeof pendingObj?.packSeasons === 'boolean' ? { packSeasons: pendingObj.packSeasons } : {}),
              ...(typeof pendingObj?.zkAllowlistSynced === 'boolean' ? { zkAllowlistSynced: pendingObj.zkAllowlistSynced } : {}),
              entries: pendingObj?.entries && typeof pendingObj.entries === 'object' ? pendingObj.entries : {},
            };
            atomicWriteJson0600(opts.stateFile, cleanState);
            try {
              fs.unlinkSync(pendingStatePath);
            } catch {}
          }
          try {
            if (fs.existsSync(ckptPath)) fs.unlinkSync(ckptPath);
          } catch {}
          console.log('[scheduled-catalog-upload] Completed & verified successfully!');
        }
      }
    }
  }
} finally {
  uploadLock.release();
}
if (exitCode !== 0) {
  process.exit(exitCode);
}
