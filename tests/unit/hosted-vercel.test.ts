// Owner-only Vercel deploy kit (docs/110, A-1202-1915): only the allowed names reach Vercel, secrets never do, the
// GameTimePicks team is refused, and the deploy folder holds no env file.
import { describe, expect, it } from "vitest";
import { addressBelongs, dedicatedConfig, envFilesIn, forbiddenScope, MAP_FILE, MAP_MAX_BYTES, mapPlan, NEVER_TO_VERCEL, parseEnv, planVercelEnv, VERCEL_NAMES } from "../../scripts/lib/hosted-vercel.mjs";

const full = [
  "DATABASE_URL=postgresql://postgres.abcdefghijklmnopqrst:pw-very-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres",
  "VFP_HOSTED_REF=abcdefghijklmnopqrst",
  "SUPABASE_DB_PASSWORD=pw-very-secret",
  "NEXT_PUBLIC_SUPABASE_URL=https://abcdefghijklmnopqrst.supabase.co",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_xyz",
  "NEXT_PUBLIC_APP_URL=https://vfp-owner-test.vercel.app",
  `RATE_LIMIT_KEY=${"a".repeat(64)}`,
  `RATE_LIMIT_SALT=${"b".repeat(64)}`,
  "TRUSTED_ADDRESS_HEADER=x-vercel-forwarded-for",
  "PRIVATE_SITE=true",
  "CONTACT_EMAIL=owner@example.test",
  "HOSTED_BYPASS_SECRET=bypassbypassbypassbypassbypass1234",
].join("\n");

describe("hosted Vercel env plan", () => {
  it("sends exactly the allowed names and keeps every secret on the Mac", () => {
    const p = planVercelEnv(full);
    expect(p.blocks).toEqual([]);
    expect(p.send).toEqual(VERCEL_NAMES);
    expect(p.missing).toEqual([]);
    for (const n of NEVER_TO_VERCEL) expect(p.send).not.toContain(n);
    expect(p.kept.sort()).toEqual(["DATABASE_URL", "HOSTED_BYPASS_SECRET", "SUPABASE_DB_PASSWORD", "VFP_HOSTED_REF"]);
  });

  it("returns names only, never a value", () => {
    const text = JSON.stringify(planVercelEnv(full));
    for (const line of full.split("\n")) expect(text).not.toContain(line.slice(line.indexOf("=") + 1));
  });

  it("reports missing names before the app address exists", () => {
    const p = planVercelEnv(full.replace(/^NEXT_PUBLIC_APP_URL=.*$/m, ""));
    expect(p.missing).toEqual(["NEXT_PUBLIC_APP_URL"]);
  });

  it("blocks a duplicate, an open site and a secret in a browser-visible name", () => {
    expect(planVercelEnv(full + "\nPRIVATE_SITE=true").blocks.join()).toContain("defined twice: PRIVATE_SITE");
    expect(planVercelEnv(full.replace("PRIVATE_SITE=true", "PRIVATE_SITE=false")).blocks).toContain("PRIVATE_SITE is not true");
    expect(planVercelEnv(full + "\nNEXT_PUBLIC_APP_NAME=bypassbypassbypassbypassbypass1234").blocks).toContain("NEXT_PUBLIC_APP_NAME holds a secret value");
    expect(planVercelEnv(full + "\nNEXT_PUBLIC_DATABASE_URL=x").blocks.join()).toContain("named like a secret");
  });

  it("parses quotes and export prefixes", () => {
    expect(parseEnv('export A="1"\nB=\'2\'\n# C=3').values).toEqual(new Map([["A", "1"], ["B", "2"]]));
  });
});

describe("hosted map (docs/116 option A, docs/121 N3)", () => {
  it("switches the map on together with its file, and only with the file", () => {
    expect(mapPlan({ size: 38_000_000, head: "PMTiles" })).toEqual({ pairs: [["MAP_ENABLED", "true"], ["MAP_STREET_FILE", MAP_FILE]], block: null });
    expect(mapPlan(null)).toEqual({ pairs: [], block: null });
  });

  it("refuses a file that is not a map or is too large to upload", () => {
    expect(mapPlan({ size: 500, head: "<html>" })).toMatchObject({ pairs: [], block: expect.stringContaining("not a .pmtiles") });
    expect(mapPlan({ size: MAP_MAX_BYTES + 1, head: "PMTiles" })).toMatchObject({ pairs: [], block: expect.stringContaining("100 MB") });
  });

  it("does not take map settings, or a map company's address, from the env file", () => {
    expect(planVercelEnv(full + "\nMAP_ENABLED=true").blocks.join()).toContain("MAP_ENABLED is set by the deploy kit");
    expect(planVercelEnv(full + "\nMAP_STREET_FILE=https://tiles.example.com/x.pmtiles").blocks.join()).toContain("MAP_STREET_FILE is set by the deploy kit");
    expect(planVercelEnv(full + "\nMAP_ENABLED=false").blocks).toEqual([]);
  });
});

describe("hosted Vercel guards", () => {
  it("refuses any login that can see a GameTimePicks project", () => {
    expect(forbiddenScope("  gametimepicks-web   https://x.vercel.app")).toBe(true);
    expect(forbiddenScope("Game-Time-Picks api")).toBe(true);
    expect(forbiddenScope("vfp-owner-test  https://vfp-owner-test.vercel.app")).toBe(false);
  });

  it("accepts only the dedicated login folder", () => {
    expect(dedicatedConfig("/Users/o/vfp-secrets/vercel-cli", "/Users/o")).toBe(true);
    expect(dedicatedConfig("~/vfp-secrets/vercel-cli/", "/Users/o")).toBe(true);
    expect(dedicatedConfig("/Users/o/Library/Application Support/com.vercel.cli", "/Users/o")).toBe(false);
    expect(dedicatedConfig("", "/Users/o")).toBe(false);
  });

  it("finds any env file in a deploy folder", () => {
    expect(envFilesIn([".env.local", ".env", ".env.example", "src", ".envrc"])).toEqual([".env.local", ".env"]);
  });
});

describe("the site address belongs to the deployment", () => {
  const inspect = "  Aliases\n    ╶ https://plate-postcard-two.vercel.app\n    ╶ https://plate-postcard-two-owner.vercel.app\n";
  it("accepts an address Vercel lists", () => {
    expect(addressBelongs(inspect, "https://plate-postcard-two.vercel.app")).toBe(true);
    expect(addressBelongs(inspect, "https://plate-postcard-two.vercel.app/")).toBe(true);
  });
  it("refuses a taken name, a look-alike, a non-Vercel address and an empty setting", () => {
    for (const url of ["https://plate-postcard.vercel.app", "https://postcard-two.vercel.app", "http://plate-postcard-two.vercel.app", "https://example.com", "", undefined])
      expect(addressBelongs(inspect, url), String(url)).toBe(false);
  });
});
