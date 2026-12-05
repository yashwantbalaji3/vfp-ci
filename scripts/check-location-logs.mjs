// MAP-1 privacy check (docs/14 T-MAP 10). LOCAL ONLY.
//   node scripts/check-location-logs.mjs [--since <time>] <log file>...
// Looks for the test positions used by the browser and database tests in the app server's log
// and in the local Supabase containers' logs (database, Data API, gateway, auth). Any hit fails.
//
// Logs are read line by line as a stream, so a very large container log (the gateway log can pass 256 MB
// on a long-lived local stack) no longer fails with ENOBUFS. --since is passed to `docker logs --since`
// (for example an RFC 3339 time or "45m") to check only the lines written during one test run.
import { execFileSync, spawn } from "node:child_process";
import { createReadStream, existsSync } from "node:fs";
import { createInterface } from "node:readline";

// Precise and rounded forms of every position the MAP-1 tests send.
const NEEDLES = ["42.365519", "71.104031", "42.3655", "42.366", "71.104", "42.36791", "71.10937", "42.35217", "71.06483", "34.05", "118.24"];
// A clock time such as 03:12:34.0512 contains "34.05" without being a position, so clock times are removed
// from a line before it is checked. Coordinates never contain a colon, so no real position is hidden by this.
const CLOCK = /\b\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?/g;

const args = process.argv.slice(2);
let since = null;
const files = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--since") {
    since = args[++i];
    if (!since) throw new Error("--since needs a value");
  } else files.push(args[i]);
}
for (const file of files) if (!existsSync(file)) throw new Error(`No such log: ${file}`);

let hits = 0;
const checked = [];

async function scan(where, input) {
  let lines = 0;
  for await (const line of createInterface({ input, crlfDelay: Infinity })) {
    lines++;
    // Seeded place positions (e.g. "-71.1040, 42.3655" in seed.sql) never appear in logs either; any match is reported.
    const text = line.replace(CLOCK, " ");
    if (NEEDLES.some((n) => text.includes(n))) {
      hits++;
      if (hits <= 20) console.log(`${where}:${lines}: ${line.slice(0, 300)}`);
    }
  }
  checked.push({ source: where, lines });
}

function dockerLogs(name) {
  const child = spawn("docker", ["logs", ...(since ? ["--since", since] : []), name], { stdio: ["ignore", "pipe", "pipe"] });
  const done = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`docker logs ${name} exited with ${code}`))));
  });
  // A container's own stdout and stderr arrive on the matching docker streams; both are checked.
  return { child, done };
}

for (const file of files) await scan(file, createReadStream(file, "utf8"));
const containers = execFileSync("docker", ["ps", "--format", "{{.Names}}"]).toString().split("\n").filter((n) => /^supabase_.*vegetarian-food-platform$/.test(n));
for (const name of containers) {
  const { child, done } = dockerLogs(name);
  await Promise.all([scan(`docker:${name}`, child.stdout), scan(`docker:${name}:stderr`, child.stderr), done]);
}

console.log(JSON.stringify({ since, checked, needles: NEEDLES.length, hits }));
if (hits > 0) process.exit(1);
