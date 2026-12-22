// Pure rules for the owner-only Vercel deploy kit (docs/110, A-1202-1915). No I/O here, so every rule is tested
// (tests/unit/hosted-vercel.test.ts). Nothing in this file ever returns or prints a value from the env file.

/** Names that go to the Vercel project (Production only). Everything else stays on the Mac. */
export const VERCEL_NAMES = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_APP_URL",
  "RATE_LIMIT_KEY",
  "RATE_LIMIT_SALT",
  "TRUSTED_ADDRESS_HEADER",
  "CONTACT_EMAIL",
  "PRIVATE_SITE",
];

/** Names that must never reach Vercel, whatever the file says. */
export const NEVER_TO_VERCEL = [
  "DATABASE_URL",
  "SUPABASE_DB_PASSWORD",
  "SUPABASE_SECRET_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "HOSTED_BYPASS_SECRET",
  "VFP_HOSTED_REF", // not secret (it is part of the public Supabase URL), but only the Mac scripts need it
];

/** Where the street map sits in the deploy folder, and the only MAP_STREET_FILE value a hosted site may have. */
export const MAP_FILE = "local-maps/boston.pmtiles";
/** The CLI's upload limit is 100 MB (docs/116); the Boston file is about 38 MB. */
export const MAP_MAX_BYTES = 100_000_000;

/**
 * Whether the hosted map may be switched on (docs/116 option A; docs/121 N3). Only with our own street-map file in the
 * deploy folder, so no map company is ever involved. Without the file the map stays off and Discover is a list.
 * `file` is null when there is none, otherwise { size, head } with the file's first bytes.
 */
export function mapPlan(file) {
  if (!file) return { pairs: [], block: null };
  if (String(file.head).slice(0, 7) !== "PMTiles") return { pairs: [], block: "the street-map file is not a .pmtiles map" };
  if (file.size > MAP_MAX_BYTES) return { pairs: [], block: "the street-map file is larger than Vercel's 100 MB upload limit" };
  return { pairs: [["MAP_ENABLED", "true"], ["MAP_STREET_FILE", MAP_FILE]], block: null };
}

/** Names the deploy kit sets itself. They must not also be in the env file, or the two could disagree. */
export const KIT_NAMES = ["MAP_ENABLED", "MAP_STREET_FILE"];

/** KEY=VALUE lines -> Map (later duplicates are reported, not silently kept). */
export function parseEnv(text) {
  const values = new Map();
  const duplicates = [];
  for (const raw of String(text).split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const name = line.slice(0, line.indexOf("=")).replace(/^export\s+/, "").trim();
    let value = line.slice(line.indexOf("=") + 1).trim();
    if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    if (values.has(name)) duplicates.push(name);
    values.set(name, value);
  }
  return { values, duplicates };
}

/**
 * Which names would be sent, which are missing, and whether anything blocks sending. Returns NAMES only.
 * Blocks: a duplicate name; PRIVATE_SITE not "true"; a browser-visible (NEXT_PUBLIC_) name that holds a value shaped
 * like a secret; a NEXT_PUBLIC_ name whose own name says secret.
 */
export function planVercelEnv(text) {
  const { values, duplicates } = parseEnv(text);
  const send = VERCEL_NAMES.filter((n) => values.get(n));
  const missing = VERCEL_NAMES.filter((n) => !values.get(n));
  const kept = [...values.keys()].filter((n) => !VERCEL_NAMES.includes(n));
  const blocks = [];
  if (duplicates.length) blocks.push(`defined twice: ${[...new Set(duplicates)].join(", ")}`);
  if (values.has("PRIVATE_SITE") && values.get("PRIVATE_SITE") !== "true") blocks.push("PRIVATE_SITE is not true");
  for (const n of KIT_NAMES) if (values.get(n) && values.get(n) !== "false") blocks.push(`${n} is set by the deploy kit; remove it from the env file`);
  const secretValues = NEVER_TO_VERCEL.filter((n) => n !== "VFP_HOSTED_REF").map((n) => values.get(n)).filter((v) => v && v.length >= 8);
  for (const n of [...values.keys()].filter((k) => k.startsWith("NEXT_PUBLIC_"))) {
    if (/SECRET|SERVICE_ROLE|DATABASE|BYPASS|PASSWORD|RATE_LIMIT/.test(n)) blocks.push(`${n} is browser-visible but named like a secret`);
    const v = values.get(n) ?? "";
    if (secretValues.some((s) => v.includes(s)) || /^sb_secret_|postgres(ql)?:\/\//.test(v)) blocks.push(`${n} holds a secret value`);
  }
  return { send, missing, kept, blocks };
}

/** Refuses any Vercel login that can see a GameTimePicks project (the owner's other team must never be touched). */
export function forbiddenScope(projectListText) {
  return /game\s*-?\s*time\s*-?\s*picks/i.test(String(projectListText));
}

/** The global config folder must be the dedicated one, never the default login. */
export function dedicatedConfig(dir, home) {
  if (!dir) return false;
  const d = String(dir).replace(/^~(?=\/)/, home).replace(/\/+$/, "");
  return d === `${home}/vfp-secrets/vercel-cli`;
}

/** A deploy folder is clean when it holds no local env file of any kind. */
export function envFilesIn(fileNames) {
  return fileNames.filter((f) => /^\.env(\..*)?$/.test(f) && f !== ".env.example");
}

/**
 * Whether the site's own address (NEXT_PUBLIC_APP_URL) is one Vercel really gave this deployment. When a name is taken,
 * Vercel adds a suffix; sign-in emails would then link to someone else's site. `inspectText` is `vercel inspect` output.
 */
export function addressBelongs(inspectText, appUrl) {
  const host = /^https:\/\/([a-z0-9-]+\.vercel\.app)\/?$/.exec(String(appUrl ?? "").trim())?.[1];
  if (!host) return false;
  return (String(inspectText).toLowerCase().match(/[a-z0-9-]+(?:\.[a-z0-9-]+)+/g) ?? []).includes(host);
}
