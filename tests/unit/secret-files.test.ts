import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { isPrimaryCheckout, rehearsalSecretProblem, secretFilesIn } from "../../scripts/lib/secret-files.mjs";

// Owner decision 28 Nov 2026 17:22 UTC, item 7: a rehearsal copy of the code must never hold the local settings file
// or any credential, and the guard finds them by name without reading them.
const root = mkdtempSync(join(tmpdir(), "vfp-secret-guard-"));
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, stdio: "pipe", encoding: "utf8" });
const main = join(root, "main");
const second = join(root, "second");
mkdirSync(main);
git(main, "init", "-q");
git(main, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "init");
git(main, "worktree", "add", "-q", "--detach", second);
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("secret-file guard for rehearsals", () => {
  it("tells the primary checkout from a second worktree", () => {
    expect(isPrimaryCheckout(main)).toBe(true);
    expect(isPrimaryCheckout(second)).toBe(false);
    expect(isPrimaryCheckout(tmpdir())).toBeNull();
  });

  it("finds secret-looking files by name and never opens them", () => {
    writeFileSync(join(second, ".env.local"), "NOT_A_REAL_VALUE=1\n");
    writeFileSync(join(second, ".env.example"), "NAME=\n");
    mkdirSync(join(second, "config"));
    writeFileSync(join(second, "config", "credentials.json"), "{}");
    writeFileSync(join(second, "config", "server.pem"), "");
    writeFileSync(join(second, "config", "github-token.txt"), "");
    mkdirSync(join(second, "node_modules", "x"), { recursive: true });
    writeFileSync(join(second, "node_modules", "x", ".env"), "");
    expect(secretFilesIn(second)).toEqual([".env.local", "config/credentials.json", "config/github-token.txt", "config/server.pem"]);
  });

  it("refuses a rehearsal from a second worktree that holds them, without showing any value", () => {
    const why = rehearsalSecretProblem(second);
    expect(why).toContain(".env.local");
    expect(why).not.toContain("NOT_A_REAL_VALUE");
  });

  it("allows the primary checkout, where the settings file belongs, and a clean second worktree", () => {
    writeFileSync(join(main, ".env.local"), "NOT_A_REAL_VALUE=1\n");
    expect(rehearsalSecretProblem(main)).toBeNull();
    for (const f of [".env.local", "config/credentials.json", "config/server.pem", "config/github-token.txt"]) rmSync(join(second, f));
    expect(rehearsalSecretProblem(second)).toBeNull();
  });

  it("is wired into the rehearsal path of the local update before anything else connects", () => {
    const src = readFileSync(join(__dirname, "../../scripts/local-update.mjs"), "utf8");
    const guard = src.indexOf("rehearsalSecretProblem(process.cwd())");
    expect(guard).toBeGreaterThan(0);
    expect(guard).toBeLessThan(src.indexOf("new pg.Client"));
  });
});
