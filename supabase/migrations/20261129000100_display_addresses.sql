-- Display addresses for directory listings (owner decision 29 Nov 2026 02:42 UTC, APPROVALS A-1129-0242, item 3.4).
--
-- Some restaurants show customers a different street address from the one on their City licence: NAYA Fenway prints
-- 1375 Boylston St while its licence is at 144 Brookline Ave, in the same building. The catalog candidate keeps the
-- address its source records give (the licence stays as evidence, unchanged); a founder-approved display address,
-- with the page it comes from, is what the listing shows. Append-only: the latest row for a candidate wins, earlier
-- rows stay as history. Only a person with the publisher role (the founder) records one.

create table catalog_import.display_addresses (
  id                 bigint generated always as identity primary key,
  candidate_id       uuid not null references catalog_import.place_candidates (id),
  street             text not null check (length(street) between 1 and 200),
  postcode           text not null check (postcode ~ '^[0-9]{5}$'),
  source_url         text not null check (source_url ~ '^https://'),
  source_retrieved_at timestamptz not null,
  basis              text not null check (length(basis) between 1 and 1000),
  decided_by         uuid not null references auth.users (id),
  decided_at         timestamptz not null default now()
);
create index display_addresses_candidate on catalog_import.display_addresses (candidate_id, decided_at desc);

create function catalog_import.guard_display_address()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then raise exception 'Display addresses are permanent; record a newer one instead' using errcode = 'PT403'; end if;
  if not exists (select 1 from public.role_assignments r where r.user_id = new.decided_by and r.role = 'publisher') then
    raise exception 'Only the founder (publisher role) sets a display address' using errcode = 'PT403';
  end if;
  return new;
end $$;
create trigger display_addresses_guard before insert or update or delete on catalog_import.display_addresses
  for each row execute function catalog_import.guard_display_address();

alter table catalog_import.display_addresses enable row level security;
revoke all on catalog_import.display_addresses from anon, authenticated;
revoke all on function catalog_import.guard_display_address() from public, anon, authenticated;
