/**
 * TelePort V1.4-Final — Cross-Process Kernel `flock(2)` + Inode-Verified Upload Mutex.
 *
 * Eliminates:
 * 1. Stale-lock unlink TOCTOU races: `flock(LOCK_EX | LOCK_NB)` is acquired on an open FD
 *    opened with `O_NOFOLLOW`, followed by atomic `(dev, ino)` verification against `lstat(path)`.
 *    Unlink on release occurs ONLY while holding `LOCK_EX` and matching `(dev, ino)`.
 * 2. Parent `SIGKILL` gap during child handoff (`TELEPORT_UPLOAD_LOCK_PATH`):
 *    - Parent holds kernel `LOCK_EX` on `.teleport-upload.lock`.
 *    - Inherited child verifies parent's token + inode + live kernel `LOCK_EX` on `.teleport-upload.lock`
 *      (works even across Flatpak PID namespaces!) AND immediately acquires its OWN kernel `LOCK_EX`
 *      on `.teleport-upload.child.lock` before proceeding (zero-gap coverage).
 *    - Any new primary contender acquiring `.teleport-upload.lock` probes `.teleport-upload.child.lock`
 *      BEFORE modifying `.teleport-upload.lock`; if an orphaned child still holds `LOCK_EX` on the
 *      child lease, the contender immediately closes its fd untouched and fails with `UPLOAD_LOCK_HELD`.
 * 3. Symlink attacks: every open uses `O_NOFOLLOW`, every read uses the opened FD (`fs.readSync`),
 *    and UID ownership is checked via `fstatSync(fd)` (zero path-based `readFileSync`).
 *
 * Zero external dependencies: uses util-linux `flock(1)` on fd 3 (retaining the kernel OFD lock in
 * the Node.js process for the lifetime of `fd`) with automatic `python3` `fcntl.flock` fallback.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const UPLOAD_LOCK_FILENAME = '.teleport-upload.lock';
export const UPLOAD_CHILD_LOCK_FILENAME = '.teleport-upload.child.lock';

const FLOCK_CONFLICT_EXIT_CODE = 75;
const MAX_INODE_RETRY_ATTEMPTS = 8;

/** @type {'flock' | 'python3' | null} */
let cachedFlockBackend = null;

/**
 * Ensures `dirPath` exists as a private `0700` directory owned by the current UID and is not a symlink.
 * @param {string} dirPath
 * @param {string} [label]
 */
export function ensurePrivateLockDir0700(dirPath, label = 'chunksDir') {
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
      throw new Error(
        `PRIVATE_DIR_WRONG_OWNER (${label}): '${resolved}' is owned by uid ${st.uid}, expected ${currentUid}`
      );
    }
    exists = true;
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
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
        if (!err || err.code !== 'ENOENT') throw err;
        cur = parent;
      }
    }
    for (let i = missing.length - 1; i >= 0; i--) {
      const seg = missing[i];
      try {
        fs.mkdirSync(seg, { mode: 0o700 });
      } catch (err) {
        if (!err || err.code !== 'EEXIST') throw err;
      }
      const fd = fs.openSync(
        seg,
        fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0) | (fs.constants.O_NOFOLLOW ?? 0)
      );
      try {
        const st = fs.fstatSync(fd);
        if (!st.isDirectory()) throw new Error(`PRIVATE_DIR_NOT_A_DIRECTORY (${label}): '${seg}'`);
        if (currentUid !== null && st.uid !== currentUid) {
          throw new Error(`PRIVATE_DIR_WRONG_OWNER (${label}): '${seg}' is owned by uid ${st.uid}, expected ${currentUid}`);
        }
        if ((st.mode & 0o777) !== 0o700) fs.fchmodSync(fd, 0o700);
      } finally {
        fs.closeSync(fd);
      }
    }
    return;
  }

  const fd = fs.openSync(
    resolved,
    fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY ?? 0) | (fs.constants.O_NOFOLLOW ?? 0)
  );
  try {
    const st = fs.fstatSync(fd);
    if (!st.isDirectory()) throw new Error(`PRIVATE_DIR_NOT_A_DIRECTORY (${label}): '${resolved}'`);
    if (currentUid !== null && st.uid !== currentUid) {
      throw new Error(
        `PRIVATE_DIR_WRONG_OWNER (${label}): '${resolved}' is owned by uid ${st.uid}, expected ${currentUid}`
      );
    }
    if (!isHomeDir && (st.mode & 0o777) !== 0o700) fs.fchmodSync(fd, 0o700);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Opens `filePath` strictly with `O_NOFOLLOW`, rejecting symlinks, non-regular files, and foreign owners.
 * @param {string} filePath
 * @param {number} flags
 * @param {number} mode
 * @param {string} label
 * @returns {{ fd: number; stat: fs.Stats }}
 */
function openRegularOwnedNoFollow(filePath, flags, mode, label) {
  let fd = null;
  try {
    fd = fs.openSync(filePath, flags | (fs.constants.O_NOFOLLOW ?? 0), mode);
  } catch (err) {
    if (err && err.code === 'ELOOP') {
      throw new Error(`PRIVATE_FILE_SYMLINK_FORBIDDEN (${label}): '${filePath}' must not be a symlink`);
    }
    throw err;
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) {
      throw new Error(`PRIVATE_FILE_NOT_A_FILE (${label}): '${filePath}' must be a regular file`);
    }
    const currentUid = typeof process.getuid === 'function' ? process.getuid() : null;
    if (currentUid !== null && st.uid !== currentUid) {
      throw new Error(
        `PRIVATE_FILE_WRONG_OWNER (${label}): '${filePath}' is owned by uid ${st.uid}, expected ${currentUid}`
      );
    }
    return { fd, stat: st };
  } catch (err) {
    try {
      fs.closeSync(fd);
    } catch {}
    throw err;
  }
}

/**
 * Reads up to 16 KiB of JSON metadata directly from an already-opened FD at offset 0 (never path-based).
 * @param {number} fd
 * @returns {Record<string, unknown> | null}
 */
function readLockMetadataFromFd(fd) {
  try {
    const buf = Buffer.alloc(16384);
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    if (bytesRead <= 0) return null;
    const raw = buf.subarray(0, bytesRead).toString('utf8').trim();
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Resets the cached flock backend detection (for tests verifying BusyBox / fallback behavior).
 */
export function _resetFlockBackendForTests() {
  cachedFlockBackend = null;
}

/**
 * Canonicalizes a lock file path by resolving symlinks in its parent directory (matching Python's `Path.resolve()`),
 * without following a symlink on the lock file leaf itself.
 * @param {string} targetFilePath
 * @returns {string}
 */
function canonicalizeLockFilePath(targetFilePath) {
  const resolved = path.resolve(targetFilePath);
  const dir = path.dirname(resolved);
  const base = path.basename(resolved);
  try {
    return path.join(fs.realpathSync(dir), base);
  } catch {
    return resolved;
  }
}

/**
 * Acquires a non-blocking kernel `flock(LOCK_EX | LOCK_NB)` or `flock(LOCK_SH | LOCK_NB)` on the open
 * file description of `fd`. The kernel lock stays held by the current Node.js process until `fd` is closed
 * or the process exits/dies.
 *
 * Automatically falls back to `python3` (`fcntl.flock`) not only when `flock` is missing (`ENOENT`),
 * but also when a minimal BusyBox `flock` exits non-zero because it does not support `-E <code` / `-s`.
 *
 * @param {number} fd
 * @param {'exclusive' | 'shared'} [mode]
 * @returns {boolean} `true` if acquired, `false` if already held (`EWOULDBLOCK`).
 */
function tryFlockNonBlocking(fd, mode = 'exclusive') {
  const isShared = mode === 'shared';
  const flockArgs = isShared
    ? ['-s', '-n', '-E', String(FLOCK_CONFLICT_EXIT_CODE), '3']
    : ['-n', '-E', String(FLOCK_CONFLICT_EXIT_CODE), '3'];
  const pyLockFlag = isShared ? 'fcntl.LOCK_SH | fcntl.LOCK_NB' : 'fcntl.LOCK_EX | fcntl.LOCK_NB';

  const runFlockBin = () =>
    spawnSync('flock', flockArgs, {
      stdio: ['ignore', 'pipe', 'pipe', fd],
      encoding: 'utf8',
    });

  const runPythonFlock = () =>
    spawnSync(
      'python3',
      [
        '-c',
        `import errno, fcntl, sys\ntry:\n fcntl.flock(3, ${pyLockFlag})\nexcept OSError as exc:\n if exc.errno in (errno.EAGAIN, errno.EWOULDBLOCK, errno.EACCES):\n  sys.exit(${FLOCK_CONFLICT_EXIT_CODE})\n raise\n`,
      ],
      {
        stdio: ['ignore', 'pipe', 'pipe', fd],
        encoding: 'utf8',
      }
    );

  let res;
  if (cachedFlockBackend === 'python3') {
    res = runPythonFlock();
  } else {
    res = runFlockBin();
    const flockValidOutcome =
      !res.error && (res.status === 0 || res.status === FLOCK_CONFLICT_EXIT_CODE);
    if (flockValidOutcome) {
      cachedFlockBackend = 'flock';
    } else {
      // Fallback to python3 on ENOENT, EACCES, or unsupported BusyBox flock flags (e.g. exit 1 on `-E 75`)
      const pyRes = runPythonFlock();
      if (!pyRes.error && (pyRes.status === 0 || pyRes.status === FLOCK_CONFLICT_EXIT_CODE)) {
        cachedFlockBackend = 'python3';
        res = pyRes;
      } else if (res.error && !pyRes.error) {
        res = pyRes;
      }
    }
  }

  if (res.error) {
    throw new Error(`UPLOAD_LOCK_FLOCK_UNAVAILABLE: Failed to invoke kernel flock(2): ${res.error.message}`);
  }
  if (res.status === 0) {
    return true;
  }
  if (res.status === FLOCK_CONFLICT_EXIT_CODE) {
    return false;
  }
  const detail = String(res.stderr || res.stdout || '').trim().slice(0, 240);
  throw new Error(`UPLOAD_LOCK_FLOCK_FAILED (exit ${res.status}): ${detail || 'unexpected flock error'}`);
}

/**
 * Probes whether an existing lockfile at `targetPath` is currently held via kernel `flock(LOCK_EX)`.
 * Uses `O_RDONLY | O_NOFOLLOW` and a non-blocking SHARED lock (`LOCK_SH | LOCK_NB`) so probing never
 * takes an exclusive lock, never creates files or follows symlinks, and closes its FD immediately.
 * @param {string} targetPath
 * @param {string} label
 * @returns {{ exists: boolean; held: boolean; metadata: Record<string, unknown> | null; stat: fs.Stats | null; inoStr?: string; devStr?: string }}
 */
function probeLockFileState(targetPath, label) {
  let opened;
  try {
    opened = openRegularOwnedNoFollow(targetPath, fs.constants.O_RDONLY, 0o600, label);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { exists: false, held: false, metadata: null, stat: null };
    }
    throw err;
  }
  const { fd, stat } = opened;
  try {
    const metadata = readLockMetadataFromFd(fd);
    const bigStat = fs.fstatSync(fd, { bigint: true });
    const acquiredSharedProbe = tryFlockNonBlocking(fd, 'shared');
    return {
      exists: true,
      held: !acquiredSharedProbe,
      metadata,
      stat,
      inoStr: String(bigStat.ino),
      devStr: String(bigStat.dev),
    };
  } finally {
    try {
      fs.closeSync(fd);
    } catch {}
  }
}

/**
 * Acquires an exclusive kernel `flock(2)` on `targetPath` and atomically verifies that the locked FD's
 * `(dev, ino)` still matches `lstat(targetPath)` (eliminating stale-unlink TOCTOU races completely).
 * @param {string} targetPath
 * @param {string} label
 * @returns {{ fd: number; stat: fs.Stats }}
 */
function acquireVerifiedFlockFile(targetPath, label) {
  const openFlags = fs.constants.O_RDWR | fs.constants.O_CREAT;
  for (let attempt = 0; attempt < MAX_INODE_RETRY_ATTEMPTS; attempt++) {
    const { fd, stat } = openRegularOwnedNoFollow(targetPath, openFlags, 0o600, label);
    let acquired = false;
    try {
      acquired = tryFlockNonBlocking(fd, 'exclusive');
    } catch (err) {
      try {
        fs.closeSync(fd);
      } catch {}
      throw err;
    }

    if (!acquired) {
      const existing = readLockMetadataFromFd(fd);
      try {
        fs.closeSync(fd);
      } catch {}
      const holderPid = Number(existing?.pid ?? 0);
      const holderLabel = String(existing?.label || 'unknown');
      throw new Error(
        `UPLOAD_LOCK_HELD: Active upload process (pid=${holderPid || 'unknown'}, label=${holderLabel}) already holds '${targetPath}'`
      );
    }

    // Re-verify path inode AFTER acquiring kernel LOCK_EX to defeat unlink-on-release races
    let pathSt;
    try {
      pathSt = fs.lstatSync(targetPath);
    } catch (statErr) {
      try {
        fs.closeSync(fd);
      } catch {}
      if (statErr && statErr.code === 'ENOENT') {
        continue;
      }
      throw statErr;
    }
    if (pathSt.isSymbolicLink()) {
      try {
        fs.closeSync(fd);
      } catch {}
      throw new Error(`PRIVATE_FILE_SYMLINK_FORBIDDEN (${label}): '${targetPath}' must not be a symlink`);
    }
    if (pathSt.dev !== stat.dev || pathSt.ino !== stat.ino) {
      try {
        fs.closeSync(fd);
      } catch {}
      continue;
    }

    return { fd, stat };
  }

  throw new Error(`UPLOAD_LOCK_HELD: Failed to acquire inode-verified exclusive lock '${targetPath}' after retries`);
}

/**
 * Writes JSON metadata atomically at offset 0 of an already-locked FD and enforces `0600` permissions.
 * @param {number} fd
 * @param {Record<string, unknown>} payloadObj
 */
function writeMetadataToLockedFd(fd, payloadObj) {
  const buf = Buffer.from(`${JSON.stringify(payloadObj)}\n`, 'utf8');
  fs.ftruncateSync(fd, 0);
  fs.writeSync(fd, buf, 0, buf.length, 0);
  fs.fchmodSync(fd, 0o600);
}

/**
 * Safely unlinks `targetPath` ONLY if `lstat(targetPath)` still points to the exact `(dev, ino)` we locked,
 * while our process STILL holds `LOCK_EX` on `fd`, and then closes `fd`.
 * @param {string} targetPath
 * @param {number} fd
 * @param {fs.Stats} lockedStat
 */
function unlinkOwnedInodeAndCloseFd(targetPath, fd, lockedStat) {
  try {
    const curSt = fs.lstatSync(targetPath);
    if (!curSt.isSymbolicLink() && curSt.isFile() && curSt.dev === lockedStat.dev && curSt.ino === lockedStat.ino) {
      fs.unlinkSync(targetPath);
    }
  } catch {}
  try {
    fs.closeSync(fd);
  } catch {}
}

/**
 * Best-effort cleanup of an orphaned parent lockfile when an inherited child finishes after its parent died
 * via `SIGKILL`. Only unlinks if we can acquire `LOCK_EX` on `parentLockPath` AND both inode and token match.
 * @param {string} parentLockPath
 * @param {string} expectedToken
 * @param {number} expectedDev
 * @param {number} expectedIno
 */
function cleanupOrphanedParentLockIfUnheld(parentLockPath, expectedToken, expectedDev, expectedIno) {
  let opened;
  try {
    opened = openRegularOwnedNoFollow(parentLockPath, fs.constants.O_RDWR, 0o600, 'uploadLock');
  } catch {
    return;
  }
  const { fd, stat } = opened;
  try {
    if (stat.dev !== expectedDev || stat.ino !== expectedIno) {
      return;
    }
    if (!tryFlockNonBlocking(fd, 'exclusive')) {
      // Parent is still alive and holds LOCK_EX -> never touch parent lockfile
      return;
    }
    const meta = readLockMetadataFromFd(fd);
    if (meta && String(meta.token || '') === expectedToken) {
      const curSt = fs.lstatSync(parentLockPath);
      if (!curSt.isSymbolicLink() && curSt.isFile() && curSt.dev === stat.dev && curSt.ino === stat.ino) {
        fs.unlinkSync(parentLockPath);
      }
    }
  } catch {
  } finally {
    try {
      fs.closeSync(fd);
    } catch {}
  }
}

/**
 * Acquires the cross-process TelePort upload mutex for `chunksDir`.
 *
 * @param {string} chunksDir
 * @param {string} [label]
 * @returns {{
 *   lockPath: string;
 *   childLockPath: string;
 *   token: string;
 *   ino: number;
 *   dev: number;
 *   inherited: boolean;
 *   childEnv: Record<string, string>;
 *   release: () => void;
 * }}
 */
export function acquireUploadLock(chunksDir, label = 'upload-d1-bulk') {
  ensurePrivateLockDir0700(chunksDir, 'chunksDir');
  // Canonicalize chunksDir via realpathSync (after rejecting symlinked leaf chunksDir) so symlinked parent
  // directories match Python's `Path.resolve()` identically during cross-process handoff.
  const canonicalChunksDir = fs.realpathSync(path.resolve(chunksDir));
  const lockPath = path.join(canonicalChunksDir, UPLOAD_LOCK_FILENAME);
  const childLockPath = path.join(canonicalChunksDir, UPLOAD_CHILD_LOCK_FILENAME);

  // Path A: Verified parent -> child handoff (e.g. scheduled-catalog-upload.mjs or Setup Studio -> upload-d1-bulk.ts)
  const envOwnerPid = Number(process.env.TELEPORT_UPLOAD_LOCK_OWNER_PID || '0');
  const envOwnerToken = String(process.env.TELEPORT_UPLOAD_LOCK_TOKEN || '').trim();
  const envLockPath = String(process.env.TELEPORT_UPLOAD_LOCK_PATH || '').trim();
  const envLockIno = String(process.env.TELEPORT_UPLOAD_LOCK_INO || '').trim();
  const envLockDev = String(process.env.TELEPORT_UPLOAD_LOCK_DEV || '').trim();
  const canonicalEnvLockPath = envLockPath ? canonicalizeLockFilePath(envLockPath) : '';

  if (envOwnerToken && canonicalEnvLockPath && canonicalEnvLockPath === lockPath) {
    // Acquire our OWN kernel LOCK_EX on `.teleport-upload.child.lock` FIRST before probing `.teleport-upload.lock`.
    // Combined with Path B holding LOCK_EX(lockPath) -> LOCK_EX(childLockPath) before modifying lockPath,
    // this completely eliminates the parent-SIGKILL TOCTOU window (both locks are non-blocking -> deadlock-free).
    const { fd: childFd, stat: childStat } = acquireVerifiedFlockFile(childLockPath, 'uploadChildLock');
    let parentProbe;
    try {
      parentProbe = probeLockFileState(lockPath, 'uploadLock');
    } catch (probeErr) {
      unlinkOwnedInodeAndCloseFd(childLockPath, childFd, childStat);
      throw probeErr;
    }

    const metaPid = Number(parentProbe.metadata?.pid ?? 0);
    const metaToken = String(parentProbe.metadata?.token || '');
    const pidMatches = !envOwnerPid || (metaPid > 0 && metaPid === envOwnerPid);
    const inoMatches = !envLockIno || (parentProbe.inoStr !== undefined && parentProbe.inoStr === envLockIno);
    const devMatches = !envLockDev || (parentProbe.devStr !== undefined && parentProbe.devStr === envLockDev);

    const parentValid = Boolean(
      parentProbe.exists &&
        parentProbe.held &&
        parentProbe.stat &&
        metaToken === envOwnerToken &&
        pidMatches &&
        inoMatches &&
        devMatches
    );

    if (!parentValid) {
      // Fail-closed: if parent already died / released before child started, NEVER silently continue standalone!
      unlinkOwnedInodeAndCloseFd(childLockPath, childFd, childStat);
      throw new Error(
        `UPLOAD_LOCK_HANDOFF_FAILED: Parent lock '${lockPath}' is no longer held by expected owner (exists=${parentProbe.exists}, held=${parentProbe.held})`
      );
    }

    try {
      writeMetadataToLockedFd(childFd, {
        pid: process.pid,
        parentPid: metaPid || envOwnerPid || 0,
        token: envOwnerToken,
        parentIno: parentProbe.stat.ino,
        parentDev: parentProbe.stat.dev,
        label,
        startedAtMs: Date.now(),
      });
    } catch (writeErr) {
      unlinkOwnedInodeAndCloseFd(childLockPath, childFd, childStat);
      throw writeErr;
    }

    const parentDev = parentProbe.stat.dev;
    const parentIno = parentProbe.stat.ino;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      unlinkOwnedInodeAndCloseFd(childLockPath, childFd, childStat);
      // If parent was SIGKILLed while child was running, clean up orphaned parent lockfile cleanly
      cleanupOrphanedParentLockIfUnheld(lockPath, envOwnerToken, parentDev, parentIno);
    };

    return {
      lockPath,
      childLockPath,
      token: envOwnerToken,
      ino: parentIno,
      dev: parentDev,
      inherited: true,
      childEnv: {
        TELEPORT_UPLOAD_LOCK_OWNER_PID: String(metaPid || envOwnerPid || process.pid),
        TELEPORT_UPLOAD_LOCK_TOKEN: envOwnerToken,
        TELEPORT_UPLOAD_LOCK_PATH: lockPath,
        TELEPORT_UPLOAD_LOCK_INO: String(parentIno),
        TELEPORT_UPLOAD_LOCK_DEV: String(parentDev),
      },
      release,
    };
  }

  // Path B: Primary kernel flock acquisition on `.teleport-upload.lock` + atomic child-lock exclusion & cleanup
  const { fd, stat } = acquireVerifiedFlockFile(lockPath, 'uploadLock');

  // BEFORE modifying `.teleport-upload.lock`, acquire kernel LOCK_EX on `.teleport-upload.child.lock`.
  // Never swallow UPLOAD_LOCK_HELD: if an orphaned child (or Path A handoff) holds childLockPath,
  // close `fd` untouched (without unlinking lockPath!) and rethrow immediately.
  let childGuard;
  try {
    childGuard = acquireVerifiedFlockFile(childLockPath, 'uploadChildLock');
  } catch (childErr) {
    try {
      fs.closeSync(fd);
    } catch {}
    throw childErr;
  }

  const token = crypto.randomBytes(16).toString('hex');
  try {
    writeMetadataToLockedFd(fd, {
      pid: process.pid,
      token,
      label,
      ino: stat.ino,
      dev: stat.dev,
      startedAtMs: Date.now(),
    });
  } catch (writeErr) {
    unlinkOwnedInodeAndCloseFd(childLockPath, childGuard.fd, childGuard.stat);
    unlinkOwnedInodeAndCloseFd(lockPath, fd, stat);
    throw writeErr;
  }

  // Now that lockPath contains our fresh token while holding both locks, cleanly remove stale child lockfile.
  unlinkOwnedInodeAndCloseFd(childLockPath, childGuard.fd, childGuard.stat);

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    unlinkOwnedInodeAndCloseFd(lockPath, fd, stat);
  };

  return {
    lockPath,
    childLockPath,
    token,
    ino: stat.ino,
    dev: stat.dev,
    inherited: false,
    childEnv: {
      TELEPORT_UPLOAD_LOCK_OWNER_PID: String(process.pid),
      TELEPORT_UPLOAD_LOCK_TOKEN: token,
      TELEPORT_UPLOAD_LOCK_PATH: lockPath,
      TELEPORT_UPLOAD_LOCK_INO: String(stat.ino),
      TELEPORT_UPLOAD_LOCK_DEV: String(stat.dev),
    },
    release,
  };
}
