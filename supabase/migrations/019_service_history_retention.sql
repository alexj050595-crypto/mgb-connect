-- Shared retention window for management service views.
-- Personal retention remains independently stored in member_preferences (migration 015).

insert into public.system_settings (key, value)
values ('service_history', '{"managementRetentionDays":30}'::jsonb)
on conflict (key) do nothing;

drop policy if exists "authenticated can read service history settings" on public.system_settings;
create policy "authenticated can read service history settings"
  on public.system_settings
  for select
  to authenticated
  using (key = 'service_history');

grant select on public.system_settings to authenticated;
