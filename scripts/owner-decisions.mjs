// Applies a file of decisions the owner has already made in writing (docs/103), under the owner's own founder
// account: identity decisions and display addresses (then the private preview is rebuilt), and the automatic
// source-matching policy with its validation samples (migration 20261129000200).
//
//   node scripts/owner-decisions.mjs show  <file>                       read-only: what each decision would record
//   node scripts/owner-decisions.mjs apply <file> --as <founder email> [--confirm]
//
// Without --confirm, apply is a dry run (rolled back). Each decision names its candidate by a source record
// (source key + external id), which is the same on every machine. A decision that is already the latest one for
// that candidate is not recorded again, so a repeat run adds nothing. Nothing is deleted, merged or rewritten:
// identity decisions and display addresses are append-only, and the licence records stay as evidence.
// Only the owner's own written decisions belong in these files; the note on every row names the approval.
import { readFileSync } from "node:fs";
import pg from "pg";
import { assess, build } from "./catalog-preview.mjs";

const args = process.argv.slice(2);
const flag = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const url = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

/** @param {string} file */
export function readDecisions(file) {
  const d = JSON.parse(readFileSync(file, "utf8"));
  if (!/^A-\d{4}-\d{4}$/.test(d.approval ?? "")) throw new Error("The file must name the owner's approval (A-MMDD-HHMM).");
  d.decisions ??= [];
  for (const x of d.decisions ?? []) {
    if (!x.candidate?.source_key || !x.candidate?.external_id) throw new Error(`${x.place}: no source record named.`);
    // An address-only decision (identity: null) records a display address and leaves the identity decisions as they are.
    if (x.identity === null ? !x.display : !["verify_identity", "reject", "needs_more_evidence"].includes(x.identity)) throw new Error(`${x.place}: unknown decision ${x.identity}.`);
    if (!String(x.note ?? "").includes(d.approval)) throw new Error(`${x.place}: the note must cite ${d.approval}.`);
    if (x.display && (!/^https:\/\//.test(x.display.source_url) || !/^\d{5}$/.test(x.display.postcode) || !x.display.street)) throw new Error(`${x.place}: incomplete display address.`);
  }
  if (d.policy && (!["active", "paused"].includes(d.policy.state) || !d.policy.rule_version || !String(d.policy.note ?? "").includes(d.approval))) throw new Error("Incomplete policy record.");
  for (const x of d.samples ?? []) {
    if (!x.seed || !x.rule_version || !x.places?.length || !x.fingerprints?.length || !(x.meals > 0) || !(x.facts > 0) || !["pass", "fail"].includes(x.result)) throw new Error(`Sample ${x.seed}: incomplete.`);
    if (!x.fingerprints.every((f) => /^[0-9a-f]{16}$/.test(f))) throw new Error(`Sample ${x.seed}: a fingerprint is malformed.`);
    if (x.result === "pass" && x.material_defects !== 0) throw new Error(`Sample ${x.seed}: a sample with a material defect cannot pass.`);
  }
  return d;
}

/**
 * @param {import("pg").ClientBase} client
 * @param {ReturnType<typeof readDecisions>} d
 * @param {{ who: string | null, confirm: boolean }} opts
 */
export async function applyDecisions(client, d, { who, confirm }) {
  const out = [];
  await client.query("begin");
  try {
    for (const x of d.decisions) {
      const c = (await client.query(
        `select c.id, c.name, c.street, c.postcode from catalog_import.place_candidates c
           join catalog_import.candidate_links l on l.candidate_id = c.id
           join catalog_import.source_records r on r.id = l.record_id
          where r.source_key = $1 and r.external_id = $2`, [x.candidate.source_key, x.candidate.external_id])).rows;
      if (c.length !== 1) { out.push({ place: x.place, result: c.length ? "ambiguous: several candidates hold this record, nothing recorded" : "not in this catalog, nothing recorded" }); continue; }
      const cand = c[0];
      const latest = (await client.query(
        `select decision from (select decision, decided_at from catalog_import.identity_decisions where candidate_id = $1
          union all select decision, decided_at from public.identity_reviews where candidate_id = $1) x order by decided_at desc limit 1`, [cand.id])).rows[0]?.decision ?? null;
      const row = { place: x.place, candidate: `${cand.name}, ${cand.street} ${cand.postcode}`, identity: x.identity === null ? `unchanged (${latest ?? "none"})` : latest === x.identity ? "already recorded" : `record ${x.identity}` };
      if (x.identity !== null && latest !== x.identity && who) {
        await client.query("insert into catalog_import.identity_decisions (candidate_id, decision, note, decided_by) values ($1, $2, $3, $4)", [cand.id, x.identity, x.note, who]);
      }
      if (x.display) {
        const cur = (await client.query("select street, postcode, source_url from catalog_import.display_addresses where candidate_id = $1 order by decided_at desc, id desc limit 1", [cand.id])).rows[0];
        const same = cur && cur.street === x.display.street && cur.postcode === x.display.postcode && cur.source_url === x.display.source_url;
        row.display = same ? "already recorded" : `show ${x.display.street} ${x.display.postcode} (licence ${cand.street} kept as evidence)`;
        if (!same && who) {
          await client.query(
            "insert into catalog_import.display_addresses (candidate_id, street, postcode, source_url, source_retrieved_at, basis, decided_by) values ($1, $2, $3, $4, $5, $6, $7)",
            [cand.id, x.display.street, x.display.postcode, x.display.source_url, x.display.source_retrieved_at, x.display.basis, who]);
        }
      }
      out.push(row);
    }
    if (d.policy) {
      const cur = (await client.query("select state, rule_version from staging.source_matching_policy order by decided_at desc, id desc limit 1")).rows[0];
      const same = cur && cur.state === d.policy.state && cur.rule_version === d.policy.rule_version;
      out.push({ place: "Automatic source matching", identity: same ? `already ${d.policy.state} for rules ${d.policy.rule_version}` : `record ${d.policy.state} for rules ${d.policy.rule_version}` });
      if (!same && who) {
        await client.query("insert into staging.source_matching_policy (state, rule_version, approval, note, decided_by) values ($1, $2, $3, $4, $5)", [d.policy.state, d.policy.rule_version, d.approval, d.policy.note, who]);
      }
    }
    for (const x of d.samples ?? []) {
      const have = (await client.query("select 1 from staging.source_matching_samples where seed = $1 and rule_version = $2", [x.seed, x.rule_version])).rowCount;
      out.push({ place: `Validation sample ${x.seed}`, identity: have ? "already recorded" : `record ${x.result} (${x.meals} meals, ${x.facts} facts checked; population ${x.fingerprints.length} meals at ${x.places.length} restaurants)` });
      if (!have && who) {
        await client.query(
          `insert into staging.source_matching_samples (seed, rule_version, places, meal_fingerprints, meals, facts, material_defects, minor_mismatches, result, report, recorded_by)
           values ($1, $2, $3::text[], $4::text[], $5, $6, $7, $8, $9, $10, $11)`,
          [x.seed, x.rule_version, x.places, x.fingerprints, x.meals, x.facts, x.material_defects, x.minor_mismatches, x.result, x.report, who]);
      }
    }
    let preview = null;
    if (who && d.decisions.length) {
      await assess(client, { ownTransaction: false });
      preview = await build(client, { ownTransaction: false });
    }
    await client.query(confirm && who ? "commit" : "rollback");
    return { rows: out, preview, applied: Boolean(confirm && who) };
  } catch (e) {
    await client.query("rollback");
    throw e;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, file] = args;
  if (!["show", "apply"].includes(cmd) || !file) {
    console.error("Use: owner-decisions.mjs show <file> | apply <file> --as <founder email> [--confirm]");
    process.exit(2);
  }
  const d = readDecisions(file);
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    let who = null;
    let whoRole = "";
    if (cmd === "apply") {
      const email = flag("--as");
      if (!email) throw new Error("--as <founder email> is required: these are the owner's decisions, recorded under the owner's account.");
      const roles = (await client.query("select u.id, r.role from auth.users u join public.role_assignments r on r.user_id = u.id where u.email = $1", [email])).rows;
      const founder = roles.find((r) => r.role === "publisher");
      // A batch-sample file (samples only) may be recorded by the research account that did the reading.
      const samplesOnly = !d.decisions.length && !d.policy && (d.samples ?? []).length > 0;
      const curator = samplesOnly ? roles.find((r) => r.role === "curator") : undefined;
      if (!founder && !curator) throw new Error(samplesOnly ? "That local account is neither the founder nor the research account. Nothing was recorded." : "That local account is not the founder (publisher role). Nothing was recorded.");
      who = (founder ?? curator).id;
      whoRole = founder ? "the founder's account" : "the research account";
    }
    console.log(`Owner approval ${d.approval} (${d.approvedAt}): ${d.summary}`);
    const r = await applyDecisions(client, d, { who, confirm: args.includes("--confirm") });
    for (const x of r.rows) console.log(`- ${x.place}: ${[x.candidate, x.candidate ? x.identity && `identity: ${x.identity}` : x.identity, x.display && `display: ${x.display}`, x.result].filter(Boolean).join("; ")}`);
    if (r.preview) console.log(`Preview rebuilt: ${JSON.stringify(r.preview)}`);
    console.log(r.applied ? `Recorded under ${whoRole}. Nothing was published.` : "Dry run: nothing was recorded (add --confirm).");
  } finally {
    await client.end();
  }
}
