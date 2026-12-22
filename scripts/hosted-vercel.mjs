// Owner-only Vercel deploy kit (docs/110, A-1202-1915). Run on the owner's Mac after the separate Hobby login (F1):
//   npx vercel@65.15.0 login --global-config ~/vfp-secrets/vercel-cli
//
//   node scripts/hosted-vercel.mjs check                     the login is the dedicated one and sees no GameTimePicks project
//   node scripts/hosted-vercel.mjs tree <commit>             clean deploy folder ~/vfp-deploy/<commit> (no .env files), plus
//                                                            the street-map file when local-maps/boston.pmtiles exists
//   node scripts/hosted-vercel.mjs link plate-postcard <commit>  create the project if needed and link the deploy folder (no deploy)
//   node scripts/hosted-vercel.mjs env <commit> [--confirm]  send the allowed names to Production; dry run lists names only
//   node scripts/hosted-vercel.mjs deploy <commit> --confirm owner-test preflight, then one production deploy
//
// Never prints a value from ~/vfp-secrets/hosted.env. Never deploys without --confirm. Protection (Vercel
// Authentication on all deployments, the bypass secret) is set in the dashboard BEFORE deploy (docs/110 step 6);
// the deploy step refuses unless the owner-test preflight passes, and the hosted suite then proves all three locks.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { addressBelongs, dedicatedConfig, envFilesIn, forbiddenScope, KIT_NAMES, MAP_FILE, mapPlan, parseEnv, planVercelEnv } from "./lib/hosted-vercel.mjs";

const HOME = homedir();
const CONFIG = join(HOME, "vfp-secrets", "vercel-cli");
const ENV_FILE = join(HOME, "vfp-secrets", "hosted.env");
const DEPLOY_ROOT = join(HOME, "vfp-deploy");
const VERCEL = ["--yes", "vercel@65.15.0"];
const [cmd, a1, a2] = process.argv.slice(2);
const confirm = process.argv.includes("--confirm");
const repo = resolve(".");

const die = (msg) => { console.log(`STOP: ${msg}`); process.exit(1); };
const vercel = (args, opts = {}) => {
  if (!dedicatedConfig(CONFIG, HOME) || !existsSync(CONFIG)) die(`no dedicated Vercel login at ${CONFIG}; run the login command first (F1)`);
  return spawnSync("npx", [...VERCEL, ...args, "--global-config", CONFIG], { encoding: "utf8", ...opts });
};
const treeOf = (commit) => {
  if (!/^[0-9a-f]{7,40}$/.test(commit ?? "")) die("give a commit id");
  return join(DEPLOY_ROOT, commit);
};

/** The deploy folder's street-map file, checked (docs/116 option A). Stops on a file that cannot be used. */
function mapOf(dir) {
  const path = join(dir, MAP_FILE);
  let file = null;
  if (existsSync(path)) {
    const head = Buffer.alloc(7);
    const fd = openSync(path, "r");
    readSync(fd, head, 0, 7, 0);
    closeSync(fd);
    file = { size: statSync(path).size, head: head.toString("latin1") };
  }
  const plan = mapPlan(file);
  if (plan.block) die(plan.block);
  return plan.pairs;
}

function check() {
  const who = vercel(["whoami"]);
  if (who.status !== 0) die("the dedicated Vercel login is not signed in");
  const list = vercel(["project", "ls"]);
  if (list.status !== 0) die("could not list projects");
  if (forbiddenScope(list.stdout + list.stderr)) die("this login can see a GameTimePicks project; nothing was changed");
  console.log(`OK: signed in as ${who.stdout.trim().split("\n").pop()} with the dedicated login; no GameTimePicks project visible.`);
  console.log("Check the plan in the dashboard once: it must say Hobby. Stop at any card or upgrade prompt.");
}

function tree(commit) {
  const dir = treeOf(commit);
  if (existsSync(dir)) die(`${dir} already exists; remove it with "git worktree remove ${dir}" first`);
  mkdirSync(DEPLOY_ROOT, { recursive: true });
  execFileSync("git", ["worktree", "add", "--detach", dir, commit], { stdio: "inherit" });
  const stray = envFilesIn(readdirSync(dir));
  if (stray.length) die(`env files in the deploy folder: ${stray.join(", ")}`);
  const map = join(repo, "local-maps", "boston.pmtiles");
  if (existsSync(map)) {
    mkdirSync(join(dir, "local-maps"), { recursive: true });
    copyFileSync(map, join(dir, "local-maps", "boston.pmtiles"));
    const sum = createHash("sha256").update(readFileSync(join(dir, "local-maps", "boston.pmtiles"))).digest("hex");
    console.log(`Street map copied: ${(statSync(map).size / 1e6).toFixed(1)} MB, SHA-256 ${sum.slice(0, 16)}...`);
  } else console.log("No local-maps/boston.pmtiles: the hosted map stays off and Discover shows its list.");
  console.log(`Clean deploy folder: ${dir} (no .env files).`);
}

function link(project, commit) {
  if (!/^[a-z0-9-]{3,50}$/.test(project ?? "")) die("give a project name (lower-case letters, digits, dashes)");
  const dir = treeOf(commit);
  if (!existsSync(dir)) die("run the tree step first");
  check();
  const add = vercel(["project", "add", project]);
  console.log(add.status === 0 ? `Project ${project} created (nothing deployed).` : `Project ${project}: not created (it may exist already).`);
  const l = vercel(["link", "--yes", "--project", project, "--cwd", dir]);
  if (l.status !== 0) die("link failed");
  console.log(`Linked ${dir} to ${project}. Next: dashboard protection (docs/110 step 6), then the env step.`);
}

function env(commit) {
  const dir = treeOf(commit);
  if (!existsSync(join(dir, ".vercel"))) die("run the link step first");
  if (!existsSync(ENV_FILE)) die(`${ENV_FILE} not found`);
  const plan = planVercelEnv(readFileSync(ENV_FILE, "utf8"));
  if (plan.blocks.length) die(plan.blocks.join("; "));
  console.log(`To Vercel (Production): ${plan.send.join(", ") || "none"}`);
  if (plan.missing.length) console.log(`Missing in the env file: ${plan.missing.join(", ")}`);
  console.log(`Kept on the Mac only: ${plan.kept.join(", ") || "none"}`);
  const map = mapOf(dir);
  console.log(map.length ? `Also, not secret: ${map.map(([n, v]) => `${n}=${v}`).join(", ")}` : "No street-map file: the map stays off.");
  if (!confirm) return console.log("Dry run: nothing sent. Add --confirm to send.");
  if (plan.missing.length) die("fill the missing names first");
  const { values } = parseEnv(readFileSync(ENV_FILE, "utf8"));
  const pairs = [...plan.send.map((n) => [n, values.get(n)]), ...map];
  // A map setting left from an earlier run must not outlive the file.
  if (!map.length) for (const n of KIT_NAMES) vercel(["env", "rm", n, "production", "--yes", "--cwd", dir]);
  for (const [name, value] of pairs) {
    vercel(["env", "rm", name, "production", "--yes", "--cwd", dir]);
    const r = vercel(["env", "add", name, "production", "--cwd", dir], { input: value });
    console.log(`${name}: ${r.status === 0 ? "set" : "FAILED"}`);
    if (r.status !== 0) die(`could not set ${name}`);
  }
}

function deploy(commit) {
  if (!confirm) die("deploy needs --confirm");
  const dir = treeOf(commit);
  if (!existsSync(join(dir, ".vercel"))) die("run the link step first");
  const stray = envFilesIn(readdirSync(dir));
  if (stray.length) die(`env files in the deploy folder: ${stray.join(", ")}`);
  check();
  const map = mapOf(dir).length ? ["--map-file", join(dir, MAP_FILE)] : [];
  const pre = spawnSync("node", ["scripts/release-preflight.mjs", "--stage", "owner-test", "--env-file", ENV_FILE, ...map], { cwd: repo, encoding: "utf8" });
  console.log(pre.stdout.split("\n").filter((l) => /FAIL|PASS:|passed|failed/i.test(l)).slice(-5).join("\n"));
  if (pre.status !== 0) die("the owner-test preflight did not pass; nothing deployed");
  const d = vercel(["deploy", "--prod", "--yes", "--cwd", dir], { stdio: ["ignore", "pipe", "pipe"] });
  if (d.status !== 0) die("deploy failed (see the Vercel dashboard)");
  const url = d.stdout.trim().split("\n").pop();
  // Sign-in emails link to NEXT_PUBLIC_APP_URL, so it must be an address of this very deployment.
  const seen = vercel(["inspect", url]);
  const { values } = parseEnv(readFileSync(ENV_FILE, "utf8"));
  if (seen.status !== 0 || !addressBelongs(`${seen.stdout}\n${seen.stderr}`, values.get("NEXT_PUBLIC_APP_URL")))
    die(`deployed at ${url}, but NEXT_PUBLIC_APP_URL could not be confirmed as one of its addresses. Do not sign in: compare it with the dashboard's Domains page, correct it here and in Supabase, then deploy again`);
  console.log(`Deployed: ${url}. Next: the hosted suite (docs/110 section 4).`);
}

if (cmd === "check") check();
else if (cmd === "tree") tree(a1);
else if (cmd === "link") link(a1, a2);
else if (cmd === "env") env(a1);
else if (cmd === "deploy") deploy(a1);
else { console.log("usage: check | tree <commit> | link <project> <commit> | env <commit> [--confirm] | deploy <commit> --confirm"); process.exit(2); }
