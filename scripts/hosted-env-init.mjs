// Owner-only hosted test (docs/110 section 3): create or top up the Mac's hosted env file SAFELY.
//
//   node scripts/hosted-env-init.mjs            create/top up ~/vfp-secrets/hosted.env, then report
//   node scripts/hosted-env-init.mjs --check    report only, change nothing
//   (--file <path> uses another file; used by the tests)
//
// Safe to run any number of times (owner, 1 Dec 2026, A-1201-1449):
//  - never overwrites or reorders an existing line, never changes an existing value;
//  - adds a name only when it is absent: the two generated secrets (RATE_LIMIT_KEY, RATE_LIMIT_SALT)
//    and the two fixed settings (TRUSTED_ADDRESS_HEADER, PRIVATE_SITE);
//  - refuses to add anything while a name is defined twice, and says which name, so there is never
//    a second definition;
//  - folder 700, file 600 (only the owner's Mac user can read it);
//  - prints NAMES and yes/no checks only, never a value.
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const file = args.includes("--file") ? args[args.indexOf("--file") + 1] : join(homedir(), "vfp-secrets", "hosted.env");

// Every name the file should end up with, who fills it, and a shape check that never reveals the value.
const EXPECTED = [
  { name: "DATABASE_URL", by: "you (Supabase: Connect > Session pooler)", ok: (v) => /^postgres(ql)?:\/\/postgres\.[a-z0-9]{20}:[^@]+@[^/]*pooler\.supabase\.com:5432\//.test(v), shape: "a Session pooler address" },
  { name: "VFP_HOSTED_REF", by: "you (the 20-character project id)", ok: (v) => /^[a-z0-9]{20}$/.test(v), shape: "20 lower-case letters and digits" },
  { name: "NEXT_PUBLIC_SUPABASE_URL", by: "you (Supabase project URL)", ok: (v) => /^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(v), shape: "https://<project id>.supabase.co" },
  { name: "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", by: "you (Supabase publishable key)", ok: (v) => /^sb_publishable_/.test(v), shape: "starts sb_publishable_" },
  { name: "NEXT_PUBLIC_APP_URL", by: "you, once the Vercel name is known", ok: (v) => /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(v), shape: "https://<name>.vercel.app" },
  { name: "RATE_LIMIT_KEY", by: "this script", gen: () => randomBytes(32).toString("hex"), ok: (v) => /^[0-9a-f]{64}$/.test(v), shape: "64 hex characters" },
  { name: "RATE_LIMIT_SALT", by: "this script", gen: () => randomBytes(32).toString("hex"), ok: (v) => /^[0-9a-f]{64}$/.test(v), shape: "64 hex characters" },
  { name: "TRUSTED_ADDRESS_HEADER", by: "this script", gen: () => "x-vercel-forwarded-for", ok: (v) => v === "x-vercel-forwarded-for", shape: "x-vercel-forwarded-for" },
  { name: "PRIVATE_SITE", by: "this script", gen: () => "true", ok: (v) => v === "true", shape: "true" },
  { name: "CONTACT_EMAIL", by: "you (your contact address)", ok: (v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), shape: "an email address" },
  { name: "HOSTED_BYPASS_SECRET", by: "you, after Vercel step 6", ok: (v) => v.length >= 32 && /^[A-Za-z0-9_-]+$/.test(v), shape: "32+ letters/digits" },
];
// Secrets the hosted test never needs anywhere; their presence is reported so they can be removed.
const NEVER = ["SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"];

function parse(text) {
  const entries = [];
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const name = t.slice(0, t.indexOf("=")).replace(/^export\s+/, "").trim();
    let value = t.slice(t.indexOf("=") + 1).trim();
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    entries.push({ name, value });
  }
  return entries;
}

const created = [];
if (!checkOnly) {
  if (!existsSync(dirname(file))) { mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); created.push("folder"); }
  chmodSync(dirname(file), 0o700);
  if (!existsSync(file)) { writeFileSync(file, "# Owner-only hosted test (docs/110). Values never leave this Mac.\n", { mode: 0o600 }); created.push("file"); }
  chmodSync(file, 0o600);
} else if (!existsSync(file)) {
  console.log(`No file yet at ${file.replace(homedir(), "~")}. Run without --check to create it.`);
  process.exit(1);
}

const text = readFileSync(file, "utf8");
const entries = parse(text);
const counts = new Map();
for (const e of entries) counts.set(e.name, (counts.get(e.name) ?? 0) + 1);
const duplicates = [...counts].filter(([, n]) => n > 1).map(([name]) => name);

const added = [];
if (!checkOnly && !duplicates.length) {
  const lines = [];
  for (const x of EXPECTED) if (x.gen && !counts.has(x.name)) { lines.push(`${x.name}=${x.gen()}`); added.push(x.name); }
  if (lines.length) appendFileSync(file, (text.endsWith("\n") || !text ? "" : "\n") + lines.join("\n") + "\n", { mode: 0o600 });
}

const now = parse(readFileSync(file, "utf8"));
const value = (name) => now.find((e) => e.name === name)?.value;
const mode = (p) => (statSync(p).mode & 0o777).toString(8);
console.log(`File ${file.replace(homedir(), "~")} (permissions ${mode(file)}, folder ${mode(dirname(file))})${created.length ? `; created: ${created.join(", ")}` : ""}`);
if (duplicates.length) console.log(`STOP: defined more than once: ${duplicates.join(", ")}. Nothing was added. Keep one line for each name, then run this again.`);
let missing = 0, wrong = 0;
for (const x of EXPECTED) {
  const v = value(x.name);
  const state = v === undefined || v === "" ? (missing++, `missing, to be added by ${x.by}`) : !x.ok(v) ? (wrong++, `present but does not look like ${x.shape}`) : added.includes(x.name) ? "added now" : "present";
  console.log(`  ${x.name}: ${state}`);
}
const extra = now.map((e) => e.name).filter((n) => NEVER.includes(n));
for (const n of extra) console.log(`  ${n}: present, but the hosted test never needs it; please delete that line`);
const leakyPublic = now.filter((e) => e.name.startsWith("NEXT_PUBLIC_") && /sb_secret_|postgres(ql)?:\/\//.test(e.value)).map((e) => e.name);
for (const n of leakyPublic) console.log(`  ${n}: STOP, holds a secret value; names starting NEXT_PUBLIC_ are sent to every browser`);
console.log(`Summary: ${missing} missing, ${wrong} unexpected shape, ${duplicates.length} duplicated, ${added.length} added now. Values are never printed.`);
process.exit(duplicates.length || leakyPublic.length ? 1 : 0);
