-- Per-member preferences for the personal service list.
create table if not exists public.member_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  service_hide_after_minutes integer not null default 60
    check (service_hide_after_minutes in (0, 30, 60, 120, 240, 1440)),
  updated_at timestamptz not null default now()
);

alter table public.member_preferences enable row level security;

drop policy if exists "members can read own preferences" on public.member_preferences;
create policy "members can read own preferences"
on public.member_preferences for select
using (user_id = auth.uid());

drop policy if exists "members can insert own preferences" on public.member_preferences;
create policy "members can insert own preferences"
on public.member_preferences for insert
with check (user_id = auth.uid());

drop policy if exists "members can update own preferences" on public.member_preferences;
create policy "members can update own preferences"
on public.member_preferences for update
using (user_id = auth.uid())
with check (user_id = auth.uid());

grant select, insert, update on public.member_preferences to authenticated;
