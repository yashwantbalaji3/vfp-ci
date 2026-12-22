// First member-inclusion batch (owner direction 30 Nov 2026 20:58 UTC, A-1130-2058 part 3; docs/111 section 3).
// PREPARED ONLY: it records nothing until the owner has approved the named batch in writing and that approval is
// written into the batch file. Then, in ONE transaction under the owner's own founder account on his own computer,
// for each meal it (1) confirms the transcription of the facts the inclusion check needs (menu item, price, the
// restaurant's diet words), which automatic source matching already compared with the saved page, and (2) includes
// the meal for invited members through the same founder function the review page uses (public.tester_meal_decide).
// Any meal whose evidence differs from the file, or that fails a check: nothing at all is recorded.
//
//   node scripts/inclusion-batch.mjs show  <file>                         read-only: what would happen, meal by meal
//   node scripts/inclusion-batch.mjs apply <file> --as <founder email>    dry run (rolled back)
//   node scripts/inclusion-batch.mjs apply <file> --as <founder email> --confirm
//
// Inclusion is not visibility: members see included meals only while the member beta switch is on, which stays off.
// It is never publication. LOCAL ONLY (a hosted database is refused; the owner-only hosted test has no restaurant data).
// Undo: the founder chooses "leave out" for a meal (public.tester_meal_decide), which is appended, never deleted.
import { readFileSync } from "node:fs";
import pg from "pg";
import { assertTarget } from "./lib/db-target.mjs";

const args = process.argv.slice(2);
const flag = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const [cmd, file] = args;
if (!["show", "apply"].includes(cmd ?? "") || !file) {
  console.error("Use: inclusion-batch.mjs show <file> | apply <file> --as <founder email> [--confirm]");
  process.exit(2);
}
const url = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
assertTarget(url, cmd, []); // local only
const batch = JSON.parse(readFileSync(file, "utf8"));
const confirm = args.includes("--confirm");

const client = new pg.Client({ connectionString: url });
await client.connect();
let failed = false;
try {
  await client.query("begin");
  let founder = null;
  if (cmd === "apply") {
    if (confirm && !(batch.approval && batch.approvedAt && batch.ownerWords)) {
      throw new Error("The batch file has no recorded owner approval (approval, approvedAt, ownerWords). Nothing was recorded.");
    }
    const email = flag("--as");
    if (!email) throw new Error("--as <founder email> is required: inclusion is the founder's decision, under his own account.");
    founder = (await client.query("select u.id from auth.users u join public.role_assignments r on r.user_id = u.id and r.role = 'publisher' where u.email = $1", [email])).rows[0]?.id;
    if (!founder) throw new Error("That local account is not the founder (publisher role). Nothing was recorded.");
    await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: founder, role: "authenticated" })]);
  }
  console.log(`Batch ${batch.id}: ${batch.meals.length} meals. ${batch.approval ? `Owner approval ${batch.approval} (${batch.approvedAt}).` : "NOT approved yet: show and dry run only."}`);
  for (const m of batch.meals) {
    // Read as the database owner so `show` works without signing in; the writes below run as the founder.
    const rows = (
      await client.query(
        `select d.id, (select f.value->>'usd' from staging.facts f where f.dish_id = d.id and f.kind = 'price' and f.status in ('submitted','verified') and not f.is_unknown limit 1) price,
                staging.tester_meal_checks(d.id) checks
           from staging.dishes d join staging.places p on p.id = d.place_id
          where p.label = $1 and d.label = $2 and not d.is_demo`,
        [m.place, m.dish],
      )
    ).rows;
    const say = (s) => console.log(`- ${m.place} | ${m.dish}: ${s}`);
    if (rows.length !== 1) { say(`${rows.length} matching meals (need exactly 1). STOP`); failed = true; continue; }
    const r = rows[0];
    if (r.price !== m.price) { say(`price on file ${r.price ?? "none"}, batch says ${m.price}: evidence differs. STOP`); failed = true; continue; }
    if (r.checks.checkedOn !== m.checkedOn) { say(`checked on ${r.checks.checkedOn}, batch says ${m.checkedOn}: evidence differs. STOP`); failed = true; continue; }
    const open = ["meal", "rights", "stated", "place", "fresh", "price", "open"].filter((k) => !r.checks[k]);
    if (open.length) { say(`checks not passing: ${open.join(", ")}. STOP`); failed = true; continue; }
    const need = (
      await client.query(
        `select f.id from staging.facts f
          where f.dish_id = $1 and f.status = 'submitted' and not f.is_unknown and staging.fact_found_ok(f)
            and (f.kind in ('menu_item', 'price') or (f.kind = 'dietary_status' and f.subject in ('vegetarian', 'vegan') and f.value->>'status' = 'yes'))
            and not staging.fact_reviewed(f)`,
        [r.id],
      )
    ).rows.map((x) => x.id);
    if (cmd === "show") { say(`ready; ${need.length} facts to confirm (transcription), then include`); continue; }
    const note = `Batch ${batch.id}: matched automatically against the saved page; owner approval ${batch.approval ?? "pending"}`.slice(0, 300);
    // The writes go through the founder functions exactly as the review page calls them, as the signed-in founder.
    await client.query("set local role authenticated");
    if (need.length) await client.query("select public.menu_review_decide($1::jsonb)", [JSON.stringify(need.map((id) => ({ factId: id, decision: "confirm_transcription", note })))]);
    const res = (await client.query("select public.tester_meal_decide($1, 'include', $2) r", [r.id, note.slice(0, 300)])).rows[0].r;
    await client.query("reset role");
    say(`${need.length} facts confirmed; included: ${res.included}`);
    if (!res.included) failed = true;
  }
  if (failed) {
    await client.query("rollback");
    console.log("STOP: at least one meal did not pass. Nothing was recorded.");
    process.exitCode = 1;
  } else if (cmd === "apply" && confirm) {
    await client.query("commit");
    console.log("Recorded under the founder's account. Members see nothing while the member beta switch is off. Nothing was published.");
  } else {
    await client.query("rollback");
    console.log(cmd === "apply" ? "Dry run: everything above was rolled back (add --confirm after the owner's approval)." : "Read-only: nothing was recorded.");
  }
} catch (e) {
  await client.query("rollback").catch(() => {});
  throw e;
} finally {
  await client.end();
}
