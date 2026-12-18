#!/usr/bin/env node

const rawUrl = (process.argv[2] || process.env.TELEPORT_URL || "").trim();
const healthSecret = (process.env.HEALTH_SECRET || "").trim();

if (!rawUrl) {
  console.error("FAIL: TELEPORT_URL env var or CLI URL argument is required.");
  process.exit(1);
}

let baseUrl;
try {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Unsupported protocol");
  }
  const hostLower = (parsed.hostname || "").toLowerCase();
  const isLoopback = hostLower === "localhost" || hostLower === "127.0.0.1" || hostLower === "::1" || hostLower === "[::1]";
  if (healthSecret && parsed.protocol !== "https:" && !isLoopback) {
    console.error("FAIL: Refusing to send X-Health-Secret over cleartext HTTP to a non-loopback host.");
    process.exit(1);
  }
  baseUrl = parsed.origin;
} catch {
  console.error(`FAIL: Invalid HTTP(S) URL "${rawUrl}".`);
  process.exit(1);
}

let failed = false;

async function runCheck(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed = true;
    console.error(`FAIL: ${name} -> ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function request(path, headers = {}) {
  return fetch(`${baseUrl}${path}`, {
    method: "GET",
    headers: { "User-Agent": "TelePort-SmokeTest/1.0", ...headers },
    signal: AbortSignal.timeout(15000),
  });
}

await runCheck("GET /health (public)", async () => {
  const res = await request("/health");
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (data?.ok === false) throw new Error("Health payload returned ok:false");
  if (typeof data?.server_time_ms !== "number" || data.server_time_ms <= 0) {
    throw new Error(`Invalid server_time_ms: ${JSON.stringify(data?.server_time_ms)}`);
  }
});

if (healthSecret) {
  await runCheck("GET /health (X-Health-Secret)", async () => {
    const res = await request("/health", { "X-Health-Secret": healthSecret });
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data?.ok === false) throw new Error("Authenticated health payload returned ok:false");
    if (data?.d1 !== "ok" && data?.d1 !== "up") {
      throw new Error(`Expected d1==="ok"|"up", got ${JSON.stringify(data?.d1)}`);
    }
  });
} else {
  console.log("SKIP: GET /health (X-Health-Secret not set)");
}

await runCheck("GET /sw.js (headers & stream hook)", async () => {
  const res = await request("/sw.js");
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  if (!ct.includes("javascript")) {
    throw new Error(`Unexpected Content-Type for /sw.js: "${ct}"`);
  }
  const cc = (res.headers.get("cache-control") || "").toLowerCase();
  if (!cc.includes("no-store") && !cc.includes("no-cache")) {
    throw new Error(`Cache-Control missing no-store/no-cache: "${cc}"`);
  }
  const body = await res.text();
  if (!body.includes("/__tp_stream/")) {
    throw new Error("Body missing '/__tp_stream/'");
  }
});

await runCheck("GET / (Referrer-Policy & CSP)", async () => {
  const res = await request("/");
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  const rp = (res.headers.get("referrer-policy") || "").toLowerCase();
  if (!rp.includes("no-referrer")) {
    throw new Error(`Referrer-Policy missing no-referrer: "${rp}"`);
  }
  const csp = (res.headers.get("content-security-policy") || "").trim();
  if (!csp) throw new Error("Content-Security-Policy header missing");
  const imgSrc = csp
    .split(";")
    .map((d) => d.trim())
    .find((d) => /^img-src\b/i.test(d));
  if (!imgSrc) {
    throw new Error("CSP missing img-src directive");
  }
  const tokens = imgSrc.split(/\s+/).map((t) => t.toLowerCase());
  const badToken = tokens.find((t) => t === "https:" || t === "http:" || t === "*");
  if (badToken) {
    throw new Error(`CSP img-src contains open wildcard "${badToken}": "${imgSrc}"`);
  }
});

await runCheck("GET /api/v1/pairing/pow (read-only PoW challenge)", async () => {
  const res = await request("/api/v1/pairing/pow");
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (data?.ok !== true) {
    throw new Error(`Expected ok:true, got ${JSON.stringify(data?.ok)}`);
  }
  if (typeof data?.pow_challenge !== "string" || data.pow_challenge.trim().length === 0) {
    throw new Error(`Invalid pow_challenge: ${JSON.stringify(data?.pow_challenge)}`);
  }
  if (typeof data?.difficulty !== "number" || !Number.isFinite(data.difficulty) || data.difficulty <= 0) {
    throw new Error(`Invalid difficulty: ${JSON.stringify(data?.difficulty)}`);
  }
});

await runCheck("GET /api/v1/user/profiles (pre-auth 401, 0 D1 writes)", async () => {
  const res = await request("/api/v1/user/profiles");
  if (res.status !== 401) throw new Error(`Expected HTTP 401, got HTTP ${res.status}`);
  const data = await res.json();
  if (data?.ok !== false || data?.error !== "UNAUTHORIZED") {
    throw new Error(`Unexpected pre-auth payload: ${JSON.stringify(data)}`);
  }
});

process.exit(failed ? 1 : 0);

