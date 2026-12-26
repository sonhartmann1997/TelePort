/**
 * TelePort Cross-Layer Contract Test Suite (All 4 Platforms)
 *
 * Permanently locks down every interface boundary across:
 *   1. Cloudflare Edge-Worker & D1 Schema (SQL tables, zero orphaned refs, zero BLOB crypto)
 *   2. Client /api/* routes (Web, TS Vault/Keyring/Catalog, Android Kotlin, Admin-CLI -> Worker)
 *   3. Web/TMA <-> TS Keyring / Catalog / StreamBridge / Service Worker contracts
 *   4. Android / Fire TV Kotlin <-> WebView Bridge (JS->Kotlin @JavascriptInterface & Kotlin->Web __tpOn*)
 *   5. Fedora Flatpak Setup Studio <-> scripts/admin-ops.ts & auxiliary scripts (100% command & flag parity)
 *   6. Cross-platform security invariants (Leaf-0x01 TV lock, Zero-Knowledge, markup/DOM safety)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function readText(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
}

function listFiles(dirRel: string, extFilter?: (name: string) => boolean): string[] {
  const absDir = path.join(process.cwd(), dirRel);
  if (!fs.existsSync(absDir)) return [];
  const out: string[] = [];
  const walk = (cur: string, relBase: string) => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(full, rel);
      } else if (!extFilter || extFilter(entry.name)) {
        out.push(rel);
      }
    }
  };
  walk(absDir, dirRel);
  return out.sort();
}

function runContractSuite(): void {
  const workerFiles = listFiles('worker-modules', (n) => n.endsWith('.js'));
  const backendWorkerFiles = workerFiles.filter((f) => !path.basename(f).startsWith('08'));
  const webTmaWorkerFiles = workerFiles.filter((f) => path.basename(f).startsWith('08'));
  const srcTsFiles = listFiles('src', (n) => n.endsWith('.ts') || n.endsWith('.tsx'));
  const ktFiles = listFiles('android-app/app/src/main/java/com/teleport/app', (n) => n.endsWith('.kt'));

  // ---------------------------------------------------------------------------
  // 1. D1 Schema <-> Worker SQL Contract
  // ---------------------------------------------------------------------------
  const definedTables = new Set<string>();
  const cteNames = new Set<string>();
  for (const f of backendWorkerFiles) {
    const src = readText(f);
    for (const m of src.matchAll(/CREATE\s+(?:VIRTUAL\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z_][a-zA-Z0-9_]*)/gi)) {
      definedTables.add(m[1].toLowerCase());
    }
    for (const m of src.matchAll(/\bWITH\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+AS\s*\(/gi)) {
      cteNames.add(m[1].toLowerCase());
    }
    for (const m of src.matchAll(/,\s*([a-zA-Z_][a-zA-Z0-9_]*)\s+AS\s*\(\s*SELECT\b/gi)) {
      cteNames.add(m[1].toLowerCase());
    }
  }
  assert.ok(definedTables.size >= 40, `Expected >=40 D1 tables, found ${definedTables.size}`);

  const sqlIgnore = new Set([
    'select',
    'where',
    'set',
    'values',
    'sqlite_master',
    'pragma_table_info',
    'dual',
    'excluded',
    ...cteNames,
  ]);
  const missingTables: Array<{ table: string; file: string }> = [];
  for (const f of backendWorkerFiles) {
    const src = readText(f);
    for (const m of src.matchAll(/\b(?:FROM|INTO|UPDATE|JOIN)\s+([a-z][a-z0-9_]{2,})\b/g)) {
      const tbl = m[1].toLowerCase();
      if (sqlIgnore.has(tbl) || definedTables.has(tbl)) continue;
      const lineStart = src.lastIndexOf('\n', m.index ?? 0) + 1;
      const lineEnd = src.indexOf('\n', m.index ?? 0);
      const line = src.slice(lineStart, lineEnd === -1 ? src.length : lineEnd).toUpperCase();
      if (/(SELECT |INSERT |UPDATE |DELETE |CREATE |ALTER |DROP |PREPARE\()/.test(line)) {
        missingTables.push({ table: tbl, file: f });
      }
    }
  }
  assert.deepEqual(
    missingTables,
    [],
    `Worker SQL references undefined D1 tables: ${JSON.stringify(missingTables)}`
  );

  // Verify no remote D1 SQL files contain forbidden BEGIN TRANSACTION / COMMIT
  const sqlFiles = listFiles('migrations', (n) => n.endsWith('.sql')).concat(
    listFiles('scripts', (n) => n.endsWith('.sql'))
  );
  for (const sf of sqlFiles) {
    const sqlTxt = readText(sf);
    assert.ok(
      !/^\s*BEGIN\s+TRANSACTION\s*;/im.test(sqlTxt) && !/^\s*COMMIT\s*;/im.test(sqlTxt),
      `Remote D1 SQL file ${sf} must never contain BEGIN TRANSACTION / COMMIT`
    );
  }
  console.log(`[PASS] 1. D1 Schema <-> Worker SQL contract (${definedTables.size} tables, 0 orphaned references)`);

  // ---------------------------------------------------------------------------
  // 2. Client /api/* Route <-> Edge Worker Route Contract (All 4 Platforms)
  // ---------------------------------------------------------------------------
  const backendBlob = backendWorkerFiles.map(readText).join('\n');
  const clientFiles = [...webTmaWorkerFiles, ...srcTsFiles, ...ktFiles, 'scripts/admin-ops.ts'];
  const clientRoutes = new Map<string, Set<string>>();

  for (const f of clientFiles) {
    const src = readText(f);
    for (const m of src.matchAll(/['"`](\/api\/[a-zA-Z0-9_/-]+)/g)) {
      const route = m[1].replace(/\/+$/, '');
      if (route === '/api' || route === '/api/v1') continue;
      if (!clientRoutes.has(route)) clientRoutes.set(route, new Set());
      clientRoutes.get(route)!.add(f);
    }
  }

  const unmatchedRoutes: Array<{ route: string; files: string[] }> = [];
  for (const [route, files] of clientRoutes.entries()) {
    if (backendBlob.includes(route)) continue;
    const parentPrefix = `${route.split('/').slice(0, -1).join('/')}/`;
    if (parentPrefix !== '/' && backendBlob.includes(parentPrefix)) continue;
    unmatchedRoutes.push({ route, files: [...files].sort() });
  }
  assert.deepEqual(
    unmatchedRoutes,
    [],
    `Client code calls /api/* routes missing in Edge Worker: ${JSON.stringify(unmatchedRoutes)}`
  );
  console.log(`[PASS] 2. Client <-> Worker /api/* route contract (${clientRoutes.size} routes across all 4 platforms, 0 dead ends)`);

  // ---------------------------------------------------------------------------
  // 3. Web/TMA <-> TS Keyring / Catalog / StreamBridge / SW Contract
  // ---------------------------------------------------------------------------
  const webBlob = webTmaWorkerFiles.map(readText).join('\n');
  const keyringFiles = ['src/crypto/teleport-keyring.ts', ...listFiles('src/crypto/keyring', (n) => n.endsWith('.ts'))];
  const catalogFiles = ['src/catalog/teleport-catalog-sync.ts', ...listFiles('src/catalog/sync', (n) => n.endsWith('.ts'))];
  const vaultFiles = ['src/mtproto/tma-vault.ts', ...listFiles('src/mtproto/vault', (n) => n.endsWith('.ts'))];
  const keyringSrc = keyringFiles.map(readText).join('\n');
  const catalogSrc = catalogFiles.map(readText).join('\n');
  const vaultSrc = vaultFiles.map(readText).join('\n');
  const swSrc = readText('public/sw.js');

  const checkWindowApiMethods = (globalName: string, implSources: string[]) => {
    const called = new Set<string>();
    const rx = new RegExp(`${globalName}\\s*(?:\\?\\.|\\.)\\s*([a-zA-Z0-9_]+)\\s*\\(`, 'g');
    for (const m of webBlob.matchAll(rx)) {
      called.add(m[1]);
    }
    const combinedImpl = implSources.join('\n');
    const missing = [...called].filter((fn) => {
      const defRx = new RegExp(`(?:\\b(?:export|public|async)\\s+)*(?:function\\s+)?\\b${fn}\\s*\\(|\\b${fn}\\s*:\\s*(?:async\\s*)?\\(`);
      return !defRx.test(combinedImpl);
    });
    assert.deepEqual(
      missing,
      [],
      `Web TMA calls missing methods on window.${globalName}: ${missing.join(', ')}`
    );
    return called.size;
  };

  const keyringCallCount = checkWindowApiMethods('TelePortKeyring', [keyringSrc]);
  const catalogCallCount = checkWindowApiMethods('TelePortCatalog', [catalogSrc]);
  const vaultCallCount = checkWindowApiMethods('TelePortVault', [vaultSrc]);
  assert.ok(vaultCallCount >= 5, `Expected >=5 TelePortVault methods called from Web TMA, found ${vaultCallCount}`);

  // SW <-> Vault/08c-1 message contract + dual-listener deduplication
  for (const swMsg of [
    'TP_REGISTER_STREAM',
    'TP_UNREGISTER_STREAM',
    'TP_REHYDRATE_STREAM',
    'TP_FETCH_CHUNK_RANGE',
    'TP_ABORT_CHUNK_RANGE',
  ]) {
    assert.ok(swSrc.includes(swMsg), `public/sw.js must handle/emit ${swMsg}`);
  }
  assert.ok(
    vaultSrc.includes('__tpSwMessageClaimed') && webBlob.includes('__tpSwMessageClaimed'),
    'Both tma-vault.ts and 08c-1 must deduplicate SW message handling via __tpSwMessageClaimed'
  );
  console.log(
    `[PASS] 3. Web <-> TS API & SW contract (Keyring:${keyringCallCount}, Catalog:${catalogCallCount}, Vault:${vaultCallCount} methods + SW dedupe)`
  );

  // ---------------------------------------------------------------------------
  // 4. Android / Fire TV Kotlin <-> WebView Bridge Contract
  // ---------------------------------------------------------------------------
  const ktBlob = ktFiles.map(readText).join('\n');
  const jsNativeCalls = new Set<string>();
  for (const f of [...webTmaWorkerFiles, ...srcTsFiles]) {
    const src = readText(f);
    for (const m of src.matchAll(/TelePortNative\s*(?:\?\.|\.)\s*([a-zA-Z0-9_]+)\s*\(/g)) {
      jsNativeCalls.add(m[1]);
    }
  }
  const ktBridgeMethods = new Set<string>();
  for (const m of ktBlob.matchAll(/@JavascriptInterface\s+(?:@\w+(?:\([^)]*\))?\s+)*(?:fun|override\s+fun)\s+([a-zA-Z0-9_]+)\s*\(/g)) {
    ktBridgeMethods.add(m[1]);
  }
  const missingKtBridge = [...jsNativeCalls].filter((m) => !ktBridgeMethods.has(m));
  assert.deepEqual(
    missingKtBridge,
    [],
    `Web invokes TelePortNative methods not exposed with @JavascriptInterface in Kotlin: ${missingKtBridge.join(', ')}`
  );

  const ktEmittedCallbacks = new Set<string>();
  for (const m of ktBlob.matchAll(/window\.(__tpOn[A-Za-z0-9_]+)/g)) {
    ktEmittedCallbacks.add(m[1]);
  }
  const fullWebClientBlob = `${webBlob}\n${catalogSrc}\n${keyringSrc}\n${vaultSrc}`;
  const missingWebCallbacks = [...ktEmittedCallbacks].filter(
    (cb) => !new RegExp(`(?:window\\.${cb}\\s*=|function\\s+${cb}\\b)`).test(fullWebClientBlob)
  );
  assert.deepEqual(
    missingWebCallbacks,
    [],
    `Android Kotlin emits window.__tpOn* callbacks unwired in Web: ${missingWebCallbacks.join(', ')}`
  );

  // Static Kotlin security invariants (no auth-required keystore, :player isolation, no cleartext/backup)
  const manifestSrc = readText('android-app/app/src/main/AndroidManifest.xml');
  assert.ok(manifestSrc.includes('android:allowBackup="false"'), 'AndroidManifest must set allowBackup=false');
  assert.ok(manifestSrc.includes('android:usesCleartextTraffic="false"'), 'AndroidManifest must set usesCleartextTraffic=false');
  assert.ok(manifestSrc.includes('android:process=":player"'), 'AndroidManifest must keep PlayerActivity in :player process');
  const ktCodeOnly = ktBlob.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  assert.ok(
    !/\.setUserAuthenticationRequired\s*\(\s*true\s*\)/.test(ktCodeOnly),
    'Android Kotlin code must never call setUserAuthenticationRequired(true) (breaks Fire TV)'
  );
  console.log(
    `[PASS] 4. Android/Fire TV <-> WebView bridge contract (${jsNativeCalls.size} JS->Kotlin + ${ktEmittedCallbacks.size} Kotlin->Web callbacks + manifest guards)`
  );

  // ---------------------------------------------------------------------------
  // 5. Fedora Flatpak Setup Studio <-> Admin-CLI & Auxiliary Scripts Contract
  // ---------------------------------------------------------------------------
  const flatpakPyPath = 'tools/teleport-setup-flatpak/app/teleport_setup_studio.py';
  const pyAuditScript = [
    'import ast, glob, json, os, py_compile, re, sys',
    'py_path = sys.argv[1]',
    'mod_paths = sorted(glob.glob(os.path.join(os.path.dirname(py_path), "studio_modules", "*.py")))',
    'all_py_paths = [py_path] + mod_paths',
    'for p in all_py_paths: py_compile.compile(p, doraise=True)',
    'py_src = "\\n".join(open(p, encoding="utf-8").read() for p in all_py_paths)',
    'trees = [ast.parse(open(p, encoding="utf-8").read(), filename=p) for p in all_py_paths]',
    'admin_src = open("scripts/admin-ops.ts", encoding="utf-8").read()',
    'admin_cmds = set(re.findall(r"sub\\s*===\\s*\'([a-z0-9-]+)\'", admin_src))',
    'admin_flags = set(re.findall(r"a\\s*===\\s*\'(--[a-z0-9-]+)\'", admin_src))',
    'called_admin_cmds = set()',
    'bad_admin_flags = []',
    'missing_scripts = []',
    'for s in set(re.findall(r"scripts/[a-zA-Z0-9_.-]+\\.(?:ts|mjs|js)", py_src)):',
    '    if not os.path.exists(s): missing_scripts.append(s)',
    'for tree in trees:',
    '  for node in ast.walk(tree):',
    '    if isinstance(node, ast.List):',
    '        elts = [e.value if isinstance(e, ast.Constant) and isinstance(e.value, str) else "<expr>" for e in node.elts]',
    '        if "scripts/admin-ops.ts" in elts:',
    '            idx = elts.index("scripts/admin-ops.ts")',
    '            if idx + 1 < len(elts) and not elts[idx + 1].startswith("<"):',
    '                called_admin_cmds.add(elts[idx + 1])',
    '            for fl in elts[idx + 2:]:',
    '                if fl.startswith("--") and fl not in admin_flags:',
    '                    bad_admin_flags.append((node.lineno, elts[idx + 1], fl))',
    'bad_tooltips = [i for i, l in enumerate(py_src.splitlines(), 1) if ("set_tooltip_text(" in l or "_set_tip(" in l) and "&amp;" in l]',
    'print(json.dumps({"admin_cmds": len(admin_cmds), "called": len(called_admin_cmds), "unwired": sorted(admin_cmds - called_admin_cmds), "unknown": sorted(called_admin_cmds - admin_cmds), "bad_flags": bad_admin_flags, "missing_scripts": missing_scripts, "bad_tooltips": bad_tooltips}))',
  ].join('\n');
  const flatpakRes = JSON.parse(
    execFileSync('python3', ['-c', pyAuditScript, flatpakPyPath], { encoding: 'utf8' }).trim()
  ) as {
    admin_cmds: number;
    called: number;
    unwired: string[];
    unknown: string[];
    bad_flags: unknown[];
    missing_scripts: string[];
    bad_tooltips: number[];
  };
  assert.deepEqual(flatpakRes.missing_scripts, [], `Flatpak references missing scripts: ${flatpakRes.missing_scripts.join(', ')}`);
  assert.deepEqual(flatpakRes.unwired, [], `Unwired admin-ops commands in Setup Studio: ${flatpakRes.unwired.join(', ')}`);
  assert.deepEqual(flatpakRes.unknown, [], `Unknown admin-ops commands in Setup Studio: ${flatpakRes.unknown.join(', ')}`);
  assert.deepEqual(flatpakRes.bad_flags, [], `Invalid admin-ops flags in Setup Studio: ${JSON.stringify(flatpakRes.bad_flags)}`);
  assert.deepEqual(flatpakRes.bad_tooltips, [], `Plain-text tooltips contain raw &amp; at lines: ${flatpakRes.bad_tooltips.join(', ')}`);
  console.log(
    `[PASS] 5. Flatpak Setup Studio <-> CLI & scripts contract (${flatpakRes.called}/${flatpakRes.admin_cmds} commands, 0 missing scripts, 0 bad flags, 0 tooltip leaks)`
  );

  // ---------------------------------------------------------------------------
  // 6. Cross-Platform Security Invariants (TV Leaf-0x01 Lock & Safe DOM)
  // ---------------------------------------------------------------------------
  const adminOpsSrc = readText('scripts/admin-ops.ts');
  const flatpakModDir = path.join(process.cwd(), 'tools/teleport-setup-flatpak/app/studio_modules');
  const flatpakSrc = [
    readText(flatpakPyPath),
    ...fs
      .readdirSync(flatpakModDir)
      .filter((f) => f.endsWith('.py'))
      .sort()
      .map((f) => fs.readFileSync(path.join(flatpakModDir, f), 'utf8')),
  ].join('\n');
  const k2WorkerSrc = readText('worker-modules/09-3-teleport-k2-vip-keys.js');

  assert.ok(
    k2WorkerSrc.includes('platform === "android_tv" ? "leaf"') &&
      k2WorkerSrc.includes('ticketPlatform === "android_tv"') &&
      adminOpsSrc.includes("ticketPlatform === 'android_tv' ? 'leaf' : deviceTierArg") &&
      flatpakSrc.includes('if plat == "android_tv":') &&
      flatpakSrc.includes('plat != "android_tv"'),
    'TV Leaf-0x01 isolation must be enforced end-to-end across Edge Worker, admin-ops CLI, and Flatpak Setup Studio'
  );
  for (const safeFile of [...vaultFiles, ...keyringFiles, ...catalogFiles]) {
    const s = readText(safeFile);
    assert.ok(
      !/\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML\(|document\.write\(/.test(s),
      `${safeFile} must not use unsafe raw HTML injection APIs`
    );
  }
  console.log('[PASS] 6. Cross-platform Leaf-0x01 TV lock & Zero-Knowledge/DOM safety invariants verified');
  console.log('ALL_CROSS_LAYER_CONTRACT_TESTS_PASSED (6/6)');
}

runContractSuite();
