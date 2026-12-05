-- Automatic source matching, transcription only (owner decision 29 Nov 2026 02:42 UTC, APPROVALS A-1129-0242,
-- Phase 1; validation docs/101). Three append-only records. The policy and holds are the founder's (publisher role);
-- a batch sample is checked by hand against the saved pages and may be recorded by the research account (curator
-- role) that did the reading, or by the founder. A failing sample is recorded the same way, and a hold follows it.
--
--   source_matching_policy   the policy's state (active or paused) and the rule version it applies to;
--   source_matching_samples  each validation sample: the meals whose evidence it covers, by fingerprint;
--   source_matching_holds    a restaurant or evidence class stopped after a material false positive.
--
-- A meal counts as "matched automatically" only while the latest policy row is active for the code's rule version,
-- its evidence fingerprint (its facts, their saved pages and their automatic results) is in a passing sample's
-- population, and no hold covers it (src/contracts/source-matching.ts). Any change to a fact, its page or its
-- result changes the fingerprint, so that meal waits for the next batch sample. It never confirms a diet, includes a meal for members,
-- makes anything visible or publishes anything, and it writes nothing on any fact: founder decisions stay as they are.

create table staging.source_matching_policy (
  id            bigint generated always as identity primary key,
  state         text not null check (state in ('active', 'paused')),
  rule_version  text not null check (length(rule_version) between 1 and 40),
  approval      text not null check (approval ~ '^A-[0-9]{4}-[0-9]{4}$'),
  note          text not null check (length(note) between 1 and 1000),
  decided_by    uuid not null references auth.users (id),
  decided_at    timestamptz not null default now()
);

create table staging.source_matching_samples (
  id               bigint generated always as identity primary key,
  seed             text not null check (length(seed) between 1 and 100),
  rule_version     text not null check (length(rule_version) between 1 and 40),
  places           text[] not null check (cardinality(places) > 0),
  meal_fingerprints text[] not null check (cardinality(meal_fingerprints) > 0),
  meals            integer not null check (meals > 0),
  facts            integer not null check (facts > 0),
  material_defects integer not null check (material_defects >= 0),
  minor_mismatches integer not null check (minor_mismatches >= 0),
  result           text not null check (result in ('pass', 'fail')),
  report           text not null check (length(report) between 1 and 300),
  recorded_by      uuid not null references auth.users (id),
  recorded_at      timestamptz not null default now(),
  check (result = 'fail' or material_defects = 0)
);

create table staging.source_matching_holds (
  id          bigint generated always as identity primary key,
  scope       text not null check (scope in ('place', 'evidence_class')),
  key         text not null check (length(key) between 1 and 200),
  state       text not null check (state in ('held', 'lifted')),
  reason      text not null check (length(reason) between 1 and 1000),
  decided_by  uuid not null references auth.users (id),
  decided_at  timestamptz not null default now()
);

create function staging.guard_source_matching()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then raise exception 'These records are permanent; add a newer one instead' using errcode = 'PT403'; end if;
  if tg_table_name = 'source_matching_samples' then
    if not exists (select 1 from public.role_assignments r where r.user_id = new.recorded_by and r.role in ('publisher', 'curator')) then
      raise exception 'Only the founder or the research account records a sample' using errcode = 'PT403';
    end if;
    return new;
  end if;
  if not exists (select 1 from public.role_assignments r where r.user_id = new.decided_by and r.role = 'publisher') then
    raise exception 'Only the founder (publisher role) records this' using errcode = 'PT403';
  end if;
  return new;
end $$;
create trigger source_matching_policy_guard before insert or update or delete on staging.source_matching_policy
  for each row execute function staging.guard_source_matching();
create trigger source_matching_samples_guard before insert or update or delete on staging.source_matching_samples
  for each row execute function staging.guard_source_matching();
create trigger source_matching_holds_guard before insert or update or delete on staging.source_matching_holds
  for each row execute function staging.guard_source_matching();

alter table staging.source_matching_policy enable row level security;
alter table staging.source_matching_samples enable row level security;
alter table staging.source_matching_holds enable row level security;
alter table staging.source_matching_policy force row level security;
alter table staging.source_matching_samples force row level security;
alter table staging.source_matching_holds force row level security;
revoke all on function staging.guard_source_matching() from public, anon, authenticated;
revoke all on staging.source_matching_policy, staging.source_matching_samples, staging.source_matching_holds from anon, authenticated;

-- What the founder's screens read: the latest policy row, every sample (newest first) and the holds now in force.
create function public.source_matching_state()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app.require_founder();
  return jsonb_build_object(
    'policy', (select jsonb_build_object('state', p.state, 'ruleVersion', p.rule_version, 'approval', p.approval, 'note', p.note, 'at', p.decided_at)
                 from staging.source_matching_policy p order by p.decided_at desc, p.id desc limit 1),
    'samples', coalesce((select jsonb_agg(jsonb_build_object('seed', s.seed, 'ruleVersion', s.rule_version, 'places', to_jsonb(s.places),
                 'fingerprints', to_jsonb(s.meal_fingerprints), 'meals', s.meals, 'facts', s.facts, 'materialDefects', s.material_defects,
                 'minorMismatches', s.minor_mismatches, 'result', s.result, 'report', s.report, 'at', s.recorded_at) order by s.recorded_at desc, s.id desc)
                 from staging.source_matching_samples s), '[]'::jsonb),
    'holds', coalesce((select jsonb_agg(jsonb_build_object('scope', h.scope, 'key', h.key, 'reason', h.reason, 'at', h.decided_at))
                 from (select distinct on (scope, key) * from staging.source_matching_holds order by scope, key, decided_at desc, id desc) h
                where h.state = 'held'), '[]'::jsonb));
end;
$$;
revoke all on function public.source_matching_state() from public, anon;
grant execute on function public.source_matching_state() to authenticated;
