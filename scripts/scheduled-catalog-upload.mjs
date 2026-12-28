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

const UPLOAD_LOCK_FILENAME = '.teleport-upload.lock';

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if (err && err.code === 'EPERM') return true;
    return false;
  }
}

function acquireUploadLock(chunksDir, label = 'scheduled-catalog-upload') {
  ensurePrivateDir0700(chunksDir, 'chunksDir');
  const lockPath = path.resolve(chunksDir, UPLOAD_LOCK_FILENAME);
  const token = crypto.randomBytes(16).toString('hex');
  const flags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    fs.constants.O_EXCL |
    (fs.constants.O_NOFOLLOW ?? 0);

  for (let attempt = 0; attempt < 2; attempt++) {
    assertNotSymlinkOrForeignFile(lockPath, 'uploadLock');
    let fd = null;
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
          const cur = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
          if (cur && cur.pid === process.pid && cur.token === token) {
            fs.unlinkSync(lockPath);
          }
        } catch {}
      };
      return { lockPath, token, release };
    } catch (err) {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {}
      }
      if (!err || err.code !== 'EEXIST') throw err;
      let st;
      try {
        st = fs.lstatSync(lockPath);
      } catch (statErr) {
        if (statErr && statErr.code === 'ENOENT') continue;
        throw statErr;
      }
      if (st.isSymbolicLink()) {
        throw new Error(`PRIVATE_FILE_SYMLINK_FORBIDDEN (uploadLock): '${lockPath}' must not be a symlink`);
      }
      assertNotSymlinkOrForeignFile(lockPath, 'uploadLock');
      let existing = null;
      try {
        const rfd = fs.openSync(lockPath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
        try {
          existing = JSON.parse(fs.readFileSync(rfd, 'utf8'));
        } finally {
          fs.closeSync(rfd);
        }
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
      try {
        safeUnlinkRegularFile(lockPath);
      } catch {}
    }
  }
  throw new Error(`UPLOAD_LOCK_HELD: Failed to acquire exclusive lock '${lockPath}'`);
}

function stripAnsi(s) {
  return String(s || '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
}

function fetchD1Head(dbName, cwd) {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(String(dbName || ''))) {
    throw new Error(`INVALID_DB_NAME: '${dbName}'`);
  }
  const sql = 'SELECT catalog_revision_id, current_key_version FROM system_meta WHERE id = 1;';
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
  return {
    startRev: Math.max(1, Number(row.catalog_revision_id || 0) + 1),
    keyVersion: Math.max(1, Number(row.current_key_version || 1)),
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
try {
  if (!(fs.existsSync(ckptPath) && fs.existsSync(manifestPath))) {
    if (!opts.inputFile || !fs.existsSync(opts.inputFile)) {
      console.error(`[scheduled-catalog-upload] Input file missing: ${opts.inputFile}`);
      exitCode = 1;
    } else {
      const { startRev, keyVersion } = fetchD1Head(opts.dbName, opts.repoDir);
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

      const rcEnc = run('npx', encArgs, opts.repoDir);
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

        const rcUp = run('npx', upArgs, opts.repoDir, {
          TELEPORT_UPLOAD_LOCK_OWNER_PID: String(process.pid),
          TELEPORT_UPLOAD_LOCK_TOKEN: uploadLock.token,
          TELEPORT_UPLOAD_LOCK_PATH: uploadLock.lockPath,
        });
        if (rcUp !== 0) {
          exitCode = rcUp;
        } else {
          // Cross-device safe atomic promotion (0700 dir, 0600 file, O_EXCL | O_NOFOLLOW)
          if (opts.deltaMode && opts.stateFile && fs.existsSync(pendingStatePath)) {
            assertNotSymlinkOrForeignFile(pendingStatePath, 'pendingState');
            const resolvedState = path.resolve(opts.stateFile);
            ensurePrivateDir0700(path.dirname(resolvedState), 'stateFileDir');
            assertNotSymlinkOrForeignFile(resolvedState, 'stateFile');
            const payload = fs.readFileSync(pendingStatePath);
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
