import fs from 'node:fs';
import path from 'node:path';

export const CHUNK_200MB = 200 * 1024 * 1024; // 209_715_200 bytes

export function listWorkerModuleGroupFiles(prefix: string, baseDir: string = process.cwd()): string[] {
  const dir = path.resolve(baseDir, 'worker-modules');
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.js') && f.startsWith(prefix))
    .sort();
  if (files.length === 0) {
    throw new Error(`No worker-modules/*.js files found for prefix "${prefix}" in ${dir}`);
  }
  return files.map((f) => path.join(dir, f));
}

export function readWorkerModuleGroup(prefix: string, baseDir: string = process.cwd()): string {
  return listWorkerModuleGroupFiles(prefix, baseDir)
    .map((p) => fs.readFileSync(p, 'utf8').trimEnd())
    .join('\n\n');
}

export function readSetupStudioSource(baseDir: string = process.cwd()): string {
  const appDir = path.resolve(baseDir, 'tools', 'teleport-setup-flatpak', 'app');
  const modDir = path.join(appDir, 'studio_modules');
  const modFiles = fs.existsSync(modDir)
    ? fs
        .readdirSync(modDir)
        .filter((f) => f.endsWith('.py'))
        .sort()
        .map((f) => path.join(modDir, f))
    : [];
  return [path.join(appDir, 'teleport_setup_studio.py'), ...modFiles]
    .map((p) => fs.readFileSync(p, 'utf8'))
    .join('\n');
}

export function readMainActivityKtGroup(baseDir: string = process.cwd()): string {
  const ktDir = path.resolve(baseDir, 'android-app/app/src/main/java/com/teleport/app');
  const files = fs
    .readdirSync(ktDir)
    .filter((f) => f.endsWith('.kt') && f.startsWith('MainActivity'))
    .sort();
  if (files.length === 0) {
    throw new Error(`No MainActivity*.kt files found in ${ktDir}`);
  }
  return files.map((f) => fs.readFileSync(path.join(ktDir, f), 'utf8')).join('\n\n');
}

function readTsEntryWithSubdir(entryRel: string, subdirRel: string, baseDir: string = process.cwd()): string {
  const entryAbs = path.resolve(baseDir, entryRel);
  const subAbs = path.resolve(baseDir, subdirRel);
  const subFiles = fs.existsSync(subAbs)
    ? fs
        .readdirSync(subAbs)
        .filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'))
        .sort()
        .map((f) => path.join(subAbs, f))
    : [];
  return [entryAbs, ...subFiles].map((p) => fs.readFileSync(p, 'utf8')).join('\n\n');
}

export function readKeyringSource(baseDir: string = process.cwd()): string {
  return readTsEntryWithSubdir('src/crypto/teleport-keyring.ts', 'src/crypto/keyring', baseDir);
}

export function readCatalogSyncSource(baseDir: string = process.cwd()): string {
  return readTsEntryWithSubdir('src/catalog/teleport-catalog-sync.ts', 'src/catalog/sync', baseDir);
}

export function readTmaVaultSource(baseDir: string = process.cwd()): string {
  return readTsEntryWithSubdir('src/mtproto/tma-vault.ts', 'src/mtproto/vault', baseDir);
}
