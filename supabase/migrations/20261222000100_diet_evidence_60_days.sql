-- One expiry rule for a restaurant's dietary evidence: 60 days (docs/08; docs/121 N1; owner directive 22 Dec 2026).
--
-- docs/08 has always said that a restaurant's dietary claim leaves strict matches at 60 days, and the public catalogue
-- already works that way (app.freshness_rules 'dish'). The researched-menu checks used 120 days instead. This migration
-- makes them use the same setting. It only ever takes eligibility away:
--   * app.diet_evidence_days / diet_evidence_expired / diet_evidence_expires_at: the one rule. The clock starts on the day
--     the evidence was checked at its source. Day 60 still counts; day 61 does not (calendar days in Boston).
--   * staging.tester_meal_checks: 'fresh' now needs BOTH the menu item and a stated diet label inside 60 days (before:
--     the menu item alone, inside 120). Where the founder has reviewed a fact, the reviewed fact's own check date
--     counts, so a newer reading nobody has reviewed never renews an older review. Everything else is unchanged.
--   * staging.diet_confirmation_state and public.diet_confirmation_record: a documented staff answer lapses after 60
--     days too. The stored records keep the dates they were written with; only what they support changes.
--   * staging.prepare_publication: a positive claim more than 60 days old is left out of a draft (reason
--     'evidence_out_of_date'), and every claim it writes expires 60 days after it was CHECKED, not after the draft was
--     made. The publication lock itself is untouched and stays off.
-- No fact, review, inclusion decision or switch is changed, and nothing is deleted.
--
-- Rollback: re-create staging.tester_meal_checks from 20261125000300, staging.diet_confirmation_state,
-- app.diet_confirmation_json and public.diet_confirmation_record from 20261124000900 and staging.prepare_publication from
-- 20261116000200 (create or replace); restore the check `expires_on = obtained_on + 120` (records written meanwhile
-- have + 60 and would have to be kept out of it); then drop the three app functions.

create function app.diet_evidence_days()
returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((select f.expire_days from app.freshness_rules f where f.subject = 'dish'), 60);
$$;
create function app.diet_evidence_expired(p_checked date, p_now timestamptz default now())
returns boolean language sql stable security definer set search_path = '' as $$
  select p_checked is null or p_checked < (p_now at time zone 'America/New_York')::date - app.diet_evidence_days();
$$;
-- The first moment the evidence no longer counts: the start of the day after its last day, in Boston.
create function app.diet_evidence_expires_at(p_checked date)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select (p_checked + app.diet_evidence_days() + 1)::timestamp at time zone 'America/New_York';
$$;
revoke all on function app.diet_evidence_days() from public, anon, authenticated;
revoke all on function app.diet_evidence_expired(date, timestamptz) from public, anon, authenticated;
revoke all on function app.diet_evidence_expires_at(date) from public, anon, authenticated;

create or replace function staging.tester_meal_checks(p_dish uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with d as (select * from staging.dishes where id = p_dish),
  ok as (
    select f.*, staging.fact_reviewed(f) as reviewed
      from staging.facts f where f.dish_id = p_dish and f.status in ('submitted', 'verified') and staging.fact_found_ok(f)
  ),
  -- The reviewed reading's own date where there is one, otherwise the latest reading.
  item as (select coalesce(max(checked_on) filter (where reviewed), max(checked_on)) as checked_on from ok where kind = 'menu_item'),
  diets as (
    select subject,
           bool_or(value ->> 'status' = 'yes') filter (where id in (select id from ok)) as yes,
           bool_or(value ->> 'status' = 'yes') filter (where id in (select id from ok where reviewed)) as yes_reviewed,
           bool_or(value ->> 'status' = 'no') as no,
           coalesce(max(checked_on) filter (where value ->> 'status' = 'yes' and id in (select id from ok where reviewed)),
                    max(checked_on) filter (where value ->> 'status' = 'yes' and id in (select id from ok))) as yes_on
      from staging.facts
     where dish_id = p_dish and kind = 'dietary_status' and status in ('submitted', 'verified') and not is_unknown
       and subject in ('vegetarian', 'vegan')
     group by subject
  )
  select jsonb_build_object(
    'meal', coalesce((select st.dish_type = 'complete_meal' from staging.current_structure(p_dish) st), false),
    'rights', exists (select 1 from ok where kind = 'menu_item'),
    'stated', exists (select 1 from diets where yes and not coalesce(no, false)),
    'statedDiets', coalesce((select jsonb_agg(subject order by subject) from diets where yes and not coalesce(no, false)), '[]'::jsonb),
    'place', exists (
      select 1 from d
        join staging.member_beta_places b on b.place_id = d.place_id
        join staging.live_catalog_links l on l.staging_place = d.place_id
        join public.place_listings pl on pl.candidate_id = l.candidate_id and pl.visibility = 'preview'),
    'fresh', not app.diet_evidence_expired((select checked_on from item))
         and exists (select 1 from diets where yes and not coalesce(no, false) and not app.diet_evidence_expired(yes_on)),
    'price', exists (select 1 from ok where kind = 'price'),
    'open', not exists (
      select 1 from staging.facts f, d
       where f.place_id = d.place_id and f.dish_id is null and f.kind = 'operating_status'
         and f.status in ('submitted', 'verified') and not f.is_unknown
         and f.value ->> 'status' in ('closed', 'permanently_closed', 'temporarily_closed')),
    'reviewed', exists (select 1 from ok where kind = 'menu_item' and reviewed)
            and exists (select 1 from ok where kind = 'price' and reviewed)
            and exists (select 1 from diets where yes_reviewed and not coalesce(no, false)),
    'reviewedDiets', coalesce((select jsonb_agg(subject order by subject) from diets where yes_reviewed and not coalesce(no, false)), '[]'::jsonb),
    'checkedOn', (select checked_on from item),
    -- The last day this meal's evidence counts: the older of the menu item and its most recent stated label.
    'countsUntil', (select least((select checked_on from item), max(yes_on)) + app.diet_evidence_days() from diets where yes and not coalesce(no, false)));
$$;
revoke all on function staging.tester_meal_checks(uuid) from public, anon, authenticated;

-- Documented staff answers.
alter table staging.diet_confirmations drop constraint diet_confirmations_check;
alter table staging.diet_confirmations add constraint diet_confirmations_check check (expires_on in (obtained_on + 60, obtained_on + 120));

create or replace function staging.diet_confirmation_state(c staging.diet_confirmations)
returns text language sql stable set search_path = '' as $$
  select case
    when c.withdrawn_at is not null then 'withdrawn'
    when app.diet_evidence_expired(c.obtained_on) or c.expires_on < current_date then 'expired'
    when c.menu_fingerprint <> staging.dish_menu_fingerprint(c.dish_id) then 'menu_changed'
    else 'current' end;
$$;
revoke all on function staging.diet_confirmation_state(staging.diet_confirmations) from public, anon, authenticated;

-- Three functions are changed in place, so this file cannot drift from their definitions. Each step stops with an error
-- if the expected text is not there exactly the expected number of times (the pattern of 20261115000100, step 7).
do $$
declare
  v text;
  procedure_text text;
  step record;
  n integer;
begin
  for step in
    select * from (values
      (1, 'app.diet_confirmation_json(staging.diet_confirmations)', 1,
       $q$'expiresOn', c.expires_on$q$,
       $q$'expiresOn', least(c.expires_on, c.obtained_on + app.diet_evidence_days())$q$),
      (2, 'public.diet_confirmation_record(uuid,text,text,text[],text,text,text,text,text,text,text,date)', 1,
       $q$if p_obtained_on < current_date - 120 then$q$,
       $q$if app.diet_evidence_expired(p_obtained_on) then$q$),
      (3, 'public.diet_confirmation_record(uuid,text,text,text[],text,text,text,text,text,text,text,date)', 1,
       $q$p_obtained_on + 120, auth.uid()$q$,
       $q$p_obtained_on + 60, auth.uid()$q$),
      (4, 'staging.prepare_publication(uuid,uuid)', 2,
       $q$f2.checked_on, v_expires$q$,
       $q$f2.checked_on, least(v_expires, app.diet_evidence_expires_at(f2.checked_on))$q$),
      (5, 'staging.prepare_publication(uuid,uuid)', 1,
       $q$      if f2.subject in ('vegetarian', 'vegan') then$q$,
       $q$      -- A positive claim more than 60 days old supports nothing. A "no" is always kept: it only ever leaves a dish out.
      if f2.value ->> 'status' = 'yes' and app.diet_evidence_expired(f2.checked_on) then
        v_left := v_left || jsonb_build_object('factId', f2.id, 'reason', 'evidence_out_of_date'); continue;
      end if;
      if f2.subject in ('vegetarian', 'vegan') then$q$)
    ) as t(ord, fn, times, was, now_is) order by ord
  loop
    procedure_text := pg_get_functiondef(step.fn::regprocedure);
    n := (length(procedure_text) - length(replace(procedure_text, step.was, ''))) / length(step.was);
    if n <> step.times then raise exception 'step % on %: expected text found % time(s), not %', step.ord, step.fn, n, step.times; end if;
    v := replace(procedure_text, step.was, step.now_is);
    execute v;
  end loop;
end;
$$;
