// Owner-only hosted test (A-1201-1449): prove that no database address, bypass secret or server-side
// key can reach public files, browser responses or the build log. LOCAL ONLY, uses DUMMY values.
//
//   node scripts/secret-leak-check.mjs [--port 3100] [--keep] [--control]
//
// 1. Builds the app into its own folder (.next-leakcheck) with the hosted settings (PRIVATE_SITE=true)
//    and distinctive made-up values for every secret name: DATABASE_URL, HOSTED_BYPASS_SECRET,
//    RATE_LIMIT_KEY, RATE_LIMIT_SALT, SUPABASE_SECRET_KEY, SUPABASE_SERVICE_ROLE_KEY.
// 2. Searches the build log, every public file (public/ and the build's static/ folder: the code
//    sent to browsers) and every prerendered page for those values or recognisable parts of them.
// 3. Starts the built app, requests the public pages, the sign-in page, the APIs and every script
//    file the pages reference, and searches response bodies AND headers, then the server log.
// 4. Checks the source: no browser-visible (NEXT_PUBLIC_) name is a secret name.
// Prints where a value was found (never a real value: none is used). Exit 1 on any finding.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const port = args.includes("--port") ? Number(args[args.indexOf("--port") + 1]) : 3100;
const keep = args.includes("--keep");
// --control: deliberately puts the made-up bypass secret into a browser-visible setting (the app
// name), to prove this check notices a real leak. It must then FAIL.
const control = args.includes("--control");
const dist = ".next-leakcheck";
const tag = randomBytes(6).toString("hex");
const ref = ("leak" + tag + "zzzzzzzzzz").slice(0, 20);

const secrets = {
  DATABASE_URL: `postgresql://postgres.${ref}:LeakDbPw${tag}@aws-0-us-east-1.pooler.supabase.com:5432/postgres`,
  HOSTED_BYPASS_SECRET: `LeakBypass${tag}${randomBytes(12).toString("hex")}`,
  RATE_LIMIT_KEY: randomBytes(32).toString("hex"),
  RATE_LIMIT_SALT: randomBytes(32).toString("hex"),
  SUPABASE_SECRET_KEY: `sb_secret_Leak${tag}`,
  SUPABASE_SERVICE_ROLE_KEY: `LeakServiceRole${tag}`,
};
// Each whole value plus the parts someone could still use (the database password, the pooler user).
const needles = [...Object.entries(secrets).map(([name, v]) => ({ name, v })), { name: "DATABASE_URL password", v: `LeakDbPw${tag}` }, { name: "DATABASE_URL user", v: `postgres.${ref}` }];
const findings = [];
const scan = (where, text) => {
  for (const n of needles) if (text.includes(n.v)) findings.push(`${n.name} found in ${where}`);
};
const env = { ...process.env, ...secrets, PRIVATE_SITE: "true", NEXT_DIST_DIR: dist, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", ...(control ? { NEXT_PUBLIC_APP_NAME: secrets.HOSTED_BYPASS_SECRET } : {}) };
const walk = (dir) => (existsSync(dir) ? readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)])) : []);
const textual = (f) => /\.(js|mjs|cjs|css|html|json|rsc|txt|map|body|meta|svg|webmanifest|xml)$/.test(f);

// 4. Source: secret names must never be browser-visible.
for (const f of walk("src").filter((f) => /\.(ts|tsx)$/.test(f))) {
  const t = readFileSync(f, "utf8");
  for (const m of t.matchAll(/NEXT_PUBLIC_[A-Z_]+/g)) if (/SECRET|SERVICE_ROLE|DATABASE|BYPASS|RATE_LIMIT|PASSWORD/.test(m[0])) findings.push(`browser-visible secret name ${m[0]} in ${f}`);
}

// 1. Build.
rmSync(dist, { recursive: true, force: true });
// The framework adds the build folder's type paths to tsconfig.json; put the file back afterwards so the
// check leaves the working copy unchanged (the Mac's checkout stays clean).
const tsconfig = readFileSync("tsconfig.json", "utf8");
console.log(`Building into ${dist} with made-up secrets (PRIVATE_SITE=true)...`);
const build = spawnSync("pnpm", ["exec", "next", "build"], { env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const buildLog = (build.stdout ?? "") + (build.stderr ?? "");
writeFileSync("tsconfig.json", tsconfig);
if (build.status !== 0) { console.log(buildLog.slice(-3000)); throw new Error("Build failed"); }
scan("the build log", buildLog);

// 2. Files.
let files = 0;
for (const f of [...walk("public"), ...walk(join(dist, "static")), ...walk(join(dist, "server", "app")), ...walk(join(dist, "server", "pages"))].filter(textual)) {
  files += 1;
  scan(f, readFileSync(f, "utf8"));
}
const clientFiles = walk(join(dist, "static")).length;

// 3. Running app.
const server = spawn("pnpm", ["exec", "next", "start", "--port", String(port)], { env, stdio: ["ignore", "pipe", "pipe"] });
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));
const base = `http://127.0.0.1:${port}`;
for (let i = 0; i < 60; i++) {
  try { await fetch(base + "/login"); break; } catch { await new Promise((r) => setTimeout(r, 1000)); }
}
const seen = new Set();
let responses = 0;
const get = async (path, init) => {
  const key = (init?.method ?? "GET") + " " + path;
  if (seen.has(key)) return "";
  seen.add(key);
  const r = await fetch(base + path, { redirect: "manual", ...init });
  const body = await r.text();
  responses += 1;
  scan(`${key} (${r.status}) body`, body);
  scan(`${key} headers`, JSON.stringify([...r.headers]));
  return body;
};
const pages = ["/", "/login", "/discover", "/discover?view=map", "/protein", "/cook", "/diary", "/friends", "/privacy", "/terms", "/places/review/verification", "/robots.txt", "/sitemap.xml", "/manifest.webmanifest"];
const apis = ["/api/health", "/api/v1/catalog/search?q=tofu", "/api/v1/map/search?q=tofu", "/api/v1/nearby?lat=42.35&lng=-71.08"];
const bodies = [];
for (const p of [...pages, ...apis]) bodies.push(await get(p));
await get("/login", { method: "POST", headers: { "content-type": "application/json", "next-action": "0".repeat(40) }, body: "[]" });
// Every script/style file the served pages point at (the code a browser would download).
for (const b of bodies) for (const m of b.matchAll(/\/_next\/static\/[^"'\s)]+/g)) await get(m[0].replace(/\\u0026/g, "&"));
server.kill("SIGTERM");
await new Promise((r) => setTimeout(r, 1500));
scan("the server log", serverLog);
if (!keep) rmSync(dist, { recursive: true, force: true });

console.log(`Checked: build log, ${files} built/public files (${clientFiles} browser files), ${responses} responses (bodies and headers), server log, source names.`);
if (findings.length) {
  console.log(`FAIL: ${findings.length} finding(s):`);
  for (const f of [...new Set(findings)]) console.log("  " + f);
  process.exit(1);
}
console.log("PASS: no secret value or part of one appeared anywhere.");
