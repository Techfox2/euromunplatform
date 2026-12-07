-- Phase 2: country matrix, chairs, manual allocation and announcements.
--
-- How accounts get linked to seats:
--   * A school registers its delegates by name and email. They don't have an
--     account yet. When a delegate signs in with that email (or already has an
--     account), their allocation is linked to them (allocations.user_id).
--   * Chairs are added by the secretariat by name and email and linked the
--     same way (committee_chairs.user_id).
--   * Linking grants the "delegate" / "chair" role in the edition; removing the
--     last seat removes the role again (private.sync_member_roles).
--
-- Delegates and advisors only see allocations once the edition reaches the
-- "preparation" phase (the secretariat publishes allocations by moving there).

-- ---------------------------------------------------------------------------
-- Country matrix: the countries available in each committee
-- ---------------------------------------------------------------------------

create table public.committee_countries (
  id           uuid primary key default gen_random_uuid(),
  committee_id uuid not null references public.committees (id) on delete cascade,
  name         text not null check (length(trim(name)) between 2 and 120),
  sort_order   int not null default 0,
  created_at   timestamptz not null default now(),
  -- Target for the composite foreign key on allocations.
  unique (id, committee_id)
);

create unique index committee_countries_name_key on public.committee_countries (committee_id, lower(name));
create index committee_countries_committee_idx on public.committee_countries (committee_id, sort_order, name);

-- ---------------------------------------------------------------------------
-- Chairs (dais) per committee
-- ---------------------------------------------------------------------------

create table public.committee_chairs (
  id           uuid primary key default gen_random_uuid(),
  committee_id uuid not null references public.committees (id) on delete cascade,
  full_name    text not null check (length(trim(full_name)) between 2 and 120),
  email        text not null check (email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' and email = lower(email)),
  user_id      uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  unique (committee_id, email)
);

create index committee_chairs_user_idx on public.committee_chairs (user_id);
create index committee_chairs_email_idx on public.committee_chairs (email) where user_id is null;

-- ---------------------------------------------------------------------------
-- Allocations: one seat (committee + country) per accepted delegate
-- ---------------------------------------------------------------------------

create table public.allocations (
  id                      uuid primary key default gen_random_uuid(),
  edition_id              uuid not null references public.editions (id) on delete cascade,
  application_delegate_id uuid not null unique references public.application_delegates (id) on delete cascade,
  committee_id            uuid not null references public.committees (id) on delete cascade,
  country_id              uuid not null unique,
  user_id                 uuid references public.profiles (id) on delete set null,
  -- Copied from the application so committee members can see who sits where
  -- without access to the application itself (emails, notes, phone numbers).
  delegate_name           text not null,
  school_name             text,
  assigned_by             uuid references public.profiles (id) on delete set null,
  assigned_at             timestamptz not null default now(),
  foreign key (country_id, committee_id)
    references public.committee_countries (id, committee_id) on delete cascade
);

create index allocations_edition_idx on public.allocations (edition_id);
create index allocations_committee_idx on public.allocations (committee_id);
create index allocations_user_idx on public.allocations (user_id);

-- ---------------------------------------------------------------------------
-- Announcements
-- ---------------------------------------------------------------------------

create table public.announcements (
  id           uuid primary key default gen_random_uuid(),
  edition_id   uuid not null references public.editions (id) on delete cascade,
  -- null: for the whole conference; set: only for that committee.
  committee_id uuid references public.committees (id) on delete cascade,
  -- Whole-conference announcements can also be shown on the public site.
  is_public    boolean not null default false,
  title        text not null check (length(trim(title)) between 2 and 160),
  body         text not null check (length(trim(body)) between 1 and 5000),
  created_by   uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint announcements_public_is_conference_wide check (committee_id is null or not is_public)
);

create index announcements_edition_idx on public.announcements (edition_id, created_at desc);
create index announcements_committee_idx on public.announcements (committee_id, created_at desc);

create trigger announcements_set_updated_at
  before update on public.announcements
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- Helpers (SECURITY DEFINER so RLS policies can use them without recursion)
-- ---------------------------------------------------------------------------

-- Delegates and advisors see allocations from the preparation phase on.
create function private.allocations_published(p_edition_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.editions e
    where e.id = p_edition_id
      and e.phase in ('preparation', 'conference', 'wrap_up', 'archived')
  );
$$;

-- Anyone with a role in the edition.
create function private.is_edition_member(p_edition_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_superadmin() or exists (
    select 1 from public.edition_roles r
    where r.edition_id = p_edition_id and r.user_id = (select auth.uid())
  );
$$;

create function private.is_committee_chair(p_committee_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.committee_chairs cc
    where cc.committee_id = p_committee_id and cc.user_id = (select auth.uid())
  );
$$;

-- Edition admins, the committee's chairs, and (once allocations are published)
-- its delegates and the advisors of those delegates.
create function private.is_committee_member(p_committee_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.committees c
    where c.id = p_committee_id
      and (
        private.is_edition_admin(c.edition_id)
        or private.is_committee_chair(c.id)
        or (
          private.allocations_published(c.edition_id)
          and exists (
            select 1
            from public.allocations a
            join public.application_delegates d on d.id = a.application_delegate_id
            join public.applications ap on ap.id = d.application_id
            where a.committee_id = c.id
              and (a.user_id = (select auth.uid()) or ap.applicant_id = (select auth.uid()))
          )
        )
      )
  );
$$;

-- The advisor (applicant) of the application a delegate belongs to.
create function private.is_delegate_advisor(p_application_delegate_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.application_delegates d
    join public.applications ap on ap.id = d.application_id
    where d.id = p_application_delegate_id and ap.applicant_id = (select auth.uid())
  );
$$;

-- Keep the delegate and chair roles in line with seats.
create function private.sync_member_roles(p_edition_id uuid, p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_edition_id is null or p_user_id is null then
    return;
  end if;

  if exists (select 1 from public.allocations a where a.edition_id = p_edition_id and a.user_id = p_user_id)
     or exists (
       select 1 from public.applications ap
       where ap.edition_id = p_edition_id and ap.applicant_id = p_user_id
         and ap.kind = 'individual' and ap.status = 'accepted'
     ) then
    insert into public.edition_roles (edition_id, user_id, role)
    values (p_edition_id, p_user_id, 'delegate')
    on conflict do nothing;
  else
    delete from public.edition_roles
    where edition_id = p_edition_id and user_id = p_user_id and role = 'delegate';
  end if;

  if exists (
    select 1 from public.committee_chairs cc
    join public.committees c on c.id = cc.committee_id
    where c.edition_id = p_edition_id and cc.user_id = p_user_id
  ) then
    insert into public.edition_roles (edition_id, user_id, role)
    values (p_edition_id, p_user_id, 'chair')
    on conflict do nothing;
  else
    delete from public.edition_roles
    where edition_id = p_edition_id and user_id = p_user_id and role = 'chair';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------

-- Fill in and validate an allocation before it is written.
create function private.prepare_allocation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_delegate public.application_delegates;
  v_app public.applications;
  v_committee_edition uuid;
begin
  select * into v_delegate from public.application_delegates where id = new.application_delegate_id;
  select * into v_app from public.applications where id = v_delegate.application_id;
  select c.edition_id into v_committee_edition from public.committees c where c.id = new.committee_id;

  if v_app.id is null or v_committee_edition is distinct from v_app.edition_id then
    raise exception 'delegate and committee belong to different conferences';
  end if;

  if tg_op = 'INSERT' or new.application_delegate_id is distinct from old.application_delegate_id then
    if v_app.status <> 'accepted' then
      raise exception 'only delegates of accepted applications can get a seat';
    end if;
  end if;

  new.edition_id := v_app.edition_id;
  new.delegate_name := v_delegate.full_name;
  new.school_name := case when v_app.kind = 'school' then v_app.school_name end;
  new.user_id := case
    when v_app.kind = 'individual' then v_app.applicant_id
    else (select p.id from public.profiles p where lower(p.email) = lower(v_delegate.email) limit 1)
  end;

  if tg_op = 'INSERT'
     or new.country_id is distinct from old.country_id
     or new.application_delegate_id is distinct from old.application_delegate_id then
    new.assigned_by := (select auth.uid());
    new.assigned_at := now();
  else
    new.assigned_by := old.assigned_by;
    new.assigned_at := old.assigned_at;
  end if;

  return new;
end;
$$;

create trigger allocations_prepare
  before insert or update on public.allocations
  for each row execute function private.prepare_allocation();

create function private.allocation_roles()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform private.sync_member_roles(old.edition_id, old.user_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform private.sync_member_roles(new.edition_id, new.user_id);
  end if;
  return null;
end;
$$;

create trigger allocations_sync_roles
  after insert or update or delete on public.allocations
  for each row execute function private.allocation_roles();

create function private.prepare_committee_chair()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.email := lower(trim(new.email));
  new.full_name := trim(new.full_name);
  new.user_id := (select p.id from public.profiles p where lower(p.email) = new.email limit 1);
  return new;
end;
$$;

create trigger committee_chairs_prepare
  before insert or update on public.committee_chairs
  for each row execute function private.prepare_committee_chair();

create function private.committee_chair_roles()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform private.sync_member_roles((select c.edition_id from public.committees c where c.id = old.committee_id), old.user_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform private.sync_member_roles((select c.edition_id from public.committees c where c.id = new.committee_id), new.user_id);
  end if;
  return null;
end;
$$;

create trigger committee_chairs_sync_roles
  after insert or update or delete on public.committee_chairs
  for each row execute function private.committee_chair_roles();

-- When someone signs up, link the seats that were waiting for their email.
create function private.link_new_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.allocations a
  set user_id = new.id
  from public.application_delegates d
  join public.applications ap on ap.id = d.application_id
  where d.id = a.application_delegate_id
    and ap.kind = 'school'
    and a.user_id is null
    and lower(d.email) = lower(new.email);

  update public.committee_chairs
  set user_id = new.id
  where user_id is null and email = lower(new.email);

  return null;
end;
$$;

create trigger profiles_link_seats
  after insert on public.profiles
  for each row execute function private.link_new_profile();

-- Announcements: committee announcements belong to the committee's edition,
-- and the author can't be changed.
create function private.prepare_announcement()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.committee_id is not null
     and not exists (select 1 from public.committees c where c.id = new.committee_id and c.edition_id = new.edition_id) then
    raise exception 'committee belongs to a different conference';
  end if;
  if tg_op = 'INSERT' then
    new.created_by := (select auth.uid());
  else
    new.created_by := old.created_by;
    new.edition_id := old.edition_id;
  end if;
  return new;
end;
$$;

create trigger announcements_prepare
  before insert or update on public.announcements
  for each row execute function private.prepare_announcement();

-- Withdrawing an accepted application also frees its seats.
create or replace function private.revoke_role_on_withdraw()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'withdrawn' and old.status = 'accepted' then
    delete from public.allocations a
    using public.application_delegates d
    where d.id = a.application_delegate_id and d.application_id = new.id;

    delete from public.edition_roles
    where edition_id = new.edition_id
      and user_id = new.applicant_id
      and role = case new.kind when 'school' then 'advisor'::public.app_role else 'delegate'::public.app_role end;
  end if;
  return new;
end;
$$;

-- Trigger-only functions: nobody needs to call them directly.
revoke execute on function private.sync_member_roles(uuid, uuid) from public, anon, authenticated;
revoke execute on function private.prepare_allocation() from public, anon, authenticated;
revoke execute on function private.allocation_roles() from public, anon, authenticated;
revoke execute on function private.prepare_committee_chair() from public, anon, authenticated;
revoke execute on function private.committee_chair_roles() from public, anon, authenticated;
revoke execute on function private.link_new_profile() from public, anon, authenticated;
revoke execute on function private.prepare_announcement() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

alter table public.committee_countries enable row level security;
alter table public.committee_chairs    enable row level security;
alter table public.allocations         enable row level security;
alter table public.announcements       enable row level security;

-- committee_countries: public like the committees; admins manage.
create policy "countries are public with their committee"
  on public.committee_countries for select
  to anon, authenticated
  using (
    exists (
      select 1 from public.committees c
      join public.editions e on e.id = c.edition_id
      where c.id = committee_id
        and (e.phase <> 'setup' or private.is_edition_admin(e.id))
    )
  );

create policy "edition admins manage countries"
  on public.committee_countries for all
  to authenticated
  using (exists (select 1 from public.committees c where c.id = committee_id and private.is_edition_admin(c.edition_id)))
  with check (exists (select 1 from public.committees c where c.id = committee_id and private.is_edition_admin(c.edition_id)));

-- committee_chairs: visible to the committee; admins manage.
create policy "committee members see their chairs"
  on public.committee_chairs for select
  to authenticated
  using (user_id = (select auth.uid()) or private.is_committee_member(committee_id));

create policy "edition admins manage chairs"
  on public.committee_chairs for all
  to authenticated
  using (exists (select 1 from public.committees c where c.id = committee_id and private.is_edition_admin(c.edition_id)))
  with check (exists (select 1 from public.committees c where c.id = committee_id and private.is_edition_admin(c.edition_id)));

-- allocations: admins and chairs always; delegates and advisors once published.
create policy "allocations are visible to the committee"
  on public.allocations for select
  to authenticated
  using (
    private.is_edition_admin(edition_id)
    or private.is_committee_chair(committee_id)
    or (
      private.allocations_published(edition_id)
      and (
        user_id = (select auth.uid())
        or private.is_delegate_advisor(application_delegate_id)
        or private.is_committee_member(committee_id)
      )
    )
  );

create policy "edition admins manage allocations"
  on public.allocations for all
  to authenticated
  using (private.is_edition_admin(edition_id))
  with check (private.is_edition_admin(edition_id));

-- announcements
create policy "announcements are visible to their audience"
  on public.announcements for select
  to anon, authenticated
  using (
    (is_public and exists (select 1 from public.editions e where e.id = edition_id and e.phase <> 'setup'))
    or private.is_edition_admin(edition_id)
    or (committee_id is null and private.is_edition_member(edition_id))
    or (committee_id is not null and private.is_committee_member(committee_id))
  );

create policy "admins and chairs post announcements"
  on public.announcements for insert
  to authenticated
  with check (
    private.is_edition_admin(edition_id)
    or (committee_id is not null and not is_public and private.is_committee_chair(committee_id))
  );

create policy "admins and authors edit announcements"
  on public.announcements for update
  to authenticated
  using (
    private.is_edition_admin(edition_id)
    or (committee_id is not null and created_by = (select auth.uid()) and private.is_committee_chair(committee_id))
  )
  with check (
    private.is_edition_admin(edition_id)
    or (committee_id is not null and not is_public and private.is_committee_chair(committee_id))
  );

create policy "admins and authors delete announcements"
  on public.announcements for delete
  to authenticated
  using (
    private.is_edition_admin(edition_id)
    or (committee_id is not null and created_by = (select auth.uid()) and private.is_committee_chair(committee_id))
  );

-- ---------------------------------------------------------------------------
-- RPCs (SECURITY INVOKER: RLS applies)
-- ---------------------------------------------------------------------------

-- Add several countries to a committee at once; names already there are skipped.
-- Returns how many were added.
create function public.add_committee_countries(p_committee_id uuid, p_names text[])
returns int
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_start int;
  v_added int;
begin
  select coalesce(max(sort_order), 0) into v_start
  from public.committee_countries where committee_id = p_committee_id;

  insert into public.committee_countries (committee_id, name, sort_order)
  select p_committee_id, n.name, v_start + n.ord::int * 10
  from (
    select distinct on (lower(trim(x.name))) trim(x.name) as name, x.ord
    from unnest(p_names) with ordinality as x(name, ord)
    where length(trim(x.name)) >= 2
    order by lower(trim(x.name)), x.ord
  ) n
  order by n.ord
  on conflict do nothing;

  get diagnostics v_added = row_count;
  return v_added;
end;
$$;

-- Give a delegate a seat (committee follows from the country), move them to
-- another seat, or remove their seat (p_country_id null).
create function public.assign_seat(p_application_delegate_id uuid, p_country_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_committee_id uuid;
  v_edition_id uuid;
begin
  if p_country_id is null then
    delete from public.allocations where application_delegate_id = p_application_delegate_id;
    return;
  end if;

  select cc.committee_id, c.edition_id into v_committee_id, v_edition_id
  from public.committee_countries cc
  join public.committees c on c.id = cc.committee_id
  where cc.id = p_country_id;
  if v_committee_id is null or not private.is_edition_admin(v_edition_id) then
    raise exception 'country not found';
  end if;

  insert into public.allocations (edition_id, application_delegate_id, committee_id, country_id, delegate_name)
  values (v_edition_id, p_application_delegate_id, v_committee_id, p_country_id, '')
  on conflict (application_delegate_id) do update
    set committee_id = excluded.committee_id, country_id = excluded.country_id;
end;
$$;

-- Secretariat decision on an application (see the registration migration).
-- Moving away from "accepted" now also frees the delegation's seats.
create or replace function public.review_application(
  p_application_id uuid,
  p_status         public.application_status,
  p_message        text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_app public.applications;
  v_role public.app_role;
begin
  select * into v_app from public.applications where id = p_application_id;
  if not found or not private.is_edition_admin(v_app.edition_id) then
    raise exception 'application not found';
  end if;
  if p_status = 'withdrawn' then
    raise exception 'only the applicant can withdraw';
  end if;

  if v_app.status = 'accepted' and p_status <> 'accepted' then
    delete from public.allocations a
    using public.application_delegates d
    where d.id = a.application_delegate_id and d.application_id = p_application_id;
  end if;

  update public.applications
  set status = p_status, decision_message = nullif(trim(p_message), '')
  where id = p_application_id;

  v_role := case v_app.kind when 'school' then 'advisor'::public.app_role else 'delegate'::public.app_role end;

  if p_status = 'accepted' then
    insert into public.edition_roles (edition_id, user_id, role)
    values (v_app.edition_id, v_app.applicant_id, v_role)
    on conflict do nothing;
  elsif v_app.status = 'accepted' then
    delete from public.edition_roles
    where edition_id = v_app.edition_id and user_id = v_app.applicant_id and role = v_role;
  end if;
end;
$$;

revoke execute on function public.add_committee_countries(uuid, text[]) from public, anon;
revoke execute on function public.assign_seat(uuid, uuid) from public, anon;
grant execute on function public.add_committee_countries(uuid, text[]) to authenticated;
grant execute on function public.assign_seat(uuid, uuid) to authenticated;
