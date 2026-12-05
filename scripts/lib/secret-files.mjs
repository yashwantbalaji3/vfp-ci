// Secret-file guard for rehearsals (owner decision 28 Nov 2026 17:22 UTC, item 7).
// A rehearsal of `pnpm local:update` may run from a temporary copy of the code (a second git worktree). That copy must
// never hold the owner's local settings or any credential: during the 28 Nov rehearsal a copy of .env.local was put
// into such a worktree by hand. This module finds those files by NAME only. It never opens or prints them.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";

/** File names that may hold secrets. Templates with names only (.env.example and friends) are allowed. */
export const SECRET_NAME = /^(\.env(\..+)?|.*\.(pem|key|p12|pfx)|credentials.*|.*token.*\.(json|txt)|\.npmrc|\.netrc|id_(rsa|ed25519|ecdsa).*)$/i;
export const ALLOWED_NAME = /^\.env(\.[a-z]+)?\.example$/i;
const SKIP_DIRS = new Set(["node_modules", ".git", ".next", "test-results", "playwright-report"]);

/** Names (relative paths) of secret-looking files under dir, to the given depth. Contents are never read. */
export function secretFilesIn(dir, depth = 3) {
  const root = resolve(dir);
  const found = [];
  const walk = (d, left) => {
    let entries;
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = join(d, e.name);
      if (e.isDirectory()) {
        if (left > 0 && !SKIP_DIRS.has(e.name)) walk(p, left - 1);
      } else if (SECRET_NAME.test(e.name) && !ALLOWED_NAME.test(e.name)) found.push(relative(root, p));
    }
  };
  walk(root, depth);
  return found.sort();
}

/** True when dir is the repository's primary checkout, false for a second worktree; null outside git. */
export function isPrimaryCheckout(dir) {
  const git = (a) => spawnSync("git", ["-C", dir, "rev-parse", "--path-format=absolute", a], { encoding: "utf8" });
  const own = git("--git-dir");
  const common = git("--git-common-dir");
  if (own.status !== 0 || common.status !== 0) return null;
  return resolve(own.stdout.trim()) === resolve(common.stdout.trim());
}

/** Why a rehearsal must not run from dir, or null when it may. */
export function rehearsalSecretProblem(dir) {
  if (isPrimaryCheckout(dir) !== false) return null;
  const files = secretFilesIn(dir);
  if (!files.length) return null;
  return `this rehearsal copy of the code holds ${files.length} file(s) that may contain secrets (${files.join(", ")}). A rehearsal copy never needs them: delete them from this copy (never from the main checkout), then run again.`;
}
