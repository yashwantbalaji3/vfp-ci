// The hosted env file set-up is safe to rerun (owner, 1 Dec 2026, A-1201-1449): it never changes an
// existing value, never adds a second definition and never prints a value.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const run = (file: string, ...extra: string[]) => {
  try {
    return { code: 0, out: execFileSync("node", ["scripts/hosted-env-init.mjs", "--file", file, ...extra], { encoding: "utf8" }) };
  } catch (e) {
    const err = e as { status: number; stdout: string };
    return { code: err.status, out: err.stdout };
  }
};
const names = (file: string) => readFileSync(file, "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => l.slice(0, l.indexOf("=")));

describe("hosted env set-up", () => {
  it("creates a private file once and changes nothing on a second run", () => {
    const file = join(mkdtempSync(join(tmpdir(), "henv-")), "s", "hosted.env");
    expect(run(file).code).toBe(0);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const first = readFileSync(file, "utf8");
    expect(names(file).sort()).toEqual(["PRIVATE_SITE", "RATE_LIMIT_KEY", "RATE_LIMIT_SALT", "TRUSTED_ADDRESS_HEADER"]);
    const again = run(file);
    expect(readFileSync(file, "utf8")).toBe(first);
    expect(again.out).toContain("0 added now");
    for (const line of first.split("\n").filter((l) => l.includes("="))) expect(again.out).not.toContain(line.slice(line.indexOf("=") + 1));
  });

  it("keeps values the owner already has and adds only absent names", () => {
    const file = join(mkdtempSync(join(tmpdir(), "henv-")), "hosted.env");
    writeFileSync(file, "DATABASE_URL=postgresql://example\nRATE_LIMIT_KEY=keepthisvalue", { mode: 0o644 });
    run(file);
    const text = readFileSync(file, "utf8");
    expect(text.startsWith("DATABASE_URL=postgresql://example\nRATE_LIMIT_KEY=keepthisvalue\n")).toBe(true);
    expect(names(file).filter((n) => n === "RATE_LIMIT_KEY")).toHaveLength(1);
    expect(names(file)).toContain("RATE_LIMIT_SALT");
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it("refuses to add anything while a name is defined twice, and --check never writes", () => {
    const file = join(mkdtempSync(join(tmpdir(), "henv-")), "hosted.env");
    writeFileSync(file, "PRIVATE_SITE=true\nPRIVATE_SITE=false\n", { mode: 0o600 });
    const r = run(file);
    expect(r.code).toBe(1);
    expect(r.out).toContain("defined more than once: PRIVATE_SITE");
    expect(readFileSync(file, "utf8")).toBe("PRIVATE_SITE=true\nPRIVATE_SITE=false\n");
    const other = join(mkdtempSync(join(tmpdir(), "henv-")), "hosted.env");
    writeFileSync(other, "", { mode: 0o600 });
    run(other, "--check");
    expect(readFileSync(other, "utf8")).toBe("");
  });

  it("stops when a browser-visible name holds a secret", () => {
    const file = join(mkdtempSync(join(tmpdir(), "henv-")), "hosted.env");
    writeFileSync(file, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_secret_abc\n", { mode: 0o600 });
    const r = run(file);
    expect(r.code).toBe(1);
    expect(r.out).toContain("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: STOP");
    expect(r.out).not.toContain("sb_secret_abc");
  });
});
