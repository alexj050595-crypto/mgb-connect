-- MGB Connect: configurable web push notifications.
-- Apply this migration in the Supabase SQL editor before deploying push-dispatch.

create table if not exists public.member_notification_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  push_enabled boolean not null default false,
  event_preferences jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.member_notification_preferences enable row level security;
drop policy if exists "members manage own notification preferences" on public.member_notification_preferences;
create policy "members manage own notification preferences"
  on public.member_notification_preferences for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.member_notification_preferences to authenticated;

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions(user_id);
alter table public.push_subscriptions enable row level security;
drop policy if exists "members manage own push subscriptions" on public.push_subscriptions;
create policy "members manage own push subscriptions"
  on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.push_subscriptions to authenticated;

-- Re-claim a browser endpoint for the currently authenticated account.
-- A browser can keep its local service-worker subscription when users switch accounts.
create or replace function public.register_push_subscription(
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_user_agent text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  subscription_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Anmeldung erforderlich.';
  end if;
  if nullif(trim(p_endpoint), '') is null
     or nullif(trim(p_p256dh), '') is null
     or nullif(trim(p_auth), '') is null then
    raise exception 'Ungültige Push-Abonnementdaten.';
  end if;

  delete from public.push_subscriptions where endpoint = p_endpoint;
  insert into public.push_subscriptions(user_id, endpoint, p256dh, auth, user_agent, updated_at)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, p_user_agent, now())
  returning id into subscription_id;
  return subscription_id;
end;
$$;
revoke all on function public.register_push_subscription(text, text, text, text) from public;
grant execute on function public.register_push_subscription(text, text, text, text) to authenticated;

create table if not exists public.notification_queue (
  id uuid primary key default gen_random_uuid(),
  event_key text not null,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  related_entity_id uuid,
  payload jsonb not null default '{}'::jsonb,
  dedupe_key text not null unique,
  status text not null default 'pending' check (status in ('pending', 'sent', 'skipped', 'failed')),
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists notification_queue_pending_idx
  on public.notification_queue(status, created_at) where status = 'pending';
alter table public.notification_queue enable row level security;
-- Only the server-side service role may process the queue; authenticated clients receive no access.
grant select, insert, update, delete on public.notification_queue to service_role;

drop policy if exists "authenticated can read public push notification config" on public.system_settings;
create policy "authenticated can read public push notification config"
  on public.system_settings for select to authenticated using (key = 'push_notifications');

insert into public.system_settings(key, value)
values (
  'push_notifications',
  '{
    "enabled": true,
    "events": [
      {"id":"service_assigned","label":"Neuer Dienst zugeteilt","description":"Wenn dir ein neuer Dienst zugeordnet wird.","enabled":true,"title":"Neuer Dienst für dich","body":"{{service_title}} · {{date}} um {{time}} Uhr","icon":"/mgb-logo.png","badge":"/mgb-logo.png","image":"","clickUrl":"/services","tag":"service-assigned","requireInteraction":false},
      {"id":"service_released","label":"Neuer freigegebener Dienst","description":"Wenn ein Dienst in der Tauschbörse zur Übernahme freigegeben wird.","enabled":true,"title":"Neuer Dienst verfügbar","body":"{{service_title}} am {{date}} um {{time}} Uhr wurde freigegeben.","icon":"/mgb-logo.png","badge":"/mgb-logo.png","image":"","clickUrl":"/exchange","tag":"service-released","requireInteraction":false},
      {"id":"service_taken_over","label":"Übernahme deines Dienstes","description":"Wenn jemand einen von dir freigegebenen Dienst übernimmt.","enabled":true,"title":"Dein Dienst wurde übernommen","body":"{{person}} hat {{service_title}} am {{date}} um {{time}} Uhr übernommen.","icon":"/mgb-logo.png","badge":"/mgb-logo.png","image":"","clickUrl":"/services","tag":"service-taken-over","requireInteraction":false},
      {"id":"service_changed","label":"Änderung an deinem Dienst","description":"Wenn Termin, Uhrzeit, Ort oder Titel deines Dienstes geändert werden.","enabled":true,"title":"Dein Dienst wurde geändert","body":"{{service_title}} am {{date}} um {{time}} Uhr wurde aktualisiert.","icon":"/mgb-logo.png","badge":"/mgb-logo.png","image":"","clickUrl":"/services","tag":"service-changed","requireInteraction":false},
      {"id":"announcement_published","label":"Neue Ankündigung","description":"Wenn eine neue Ankündigung veröffentlicht wird.","enabled":true,"title":"Neue MGB-Ankündigung","body":"{{announcement_title}}","icon":"/mgb-logo.png","badge":"/mgb-logo.png","image":"","clickUrl":"/news","tag":"announcement","requireInteraction":false},
      {"id":"important_announcement","label":"Wichtige Ankündigung","description":"Wenn eine als wichtig markierte Ankündigung veröffentlicht wird.","enabled":true,"title":"Wichtige Mitteilung","body":"{{announcement_title}}","icon":"/mgb-logo.png","badge":"/mgb-logo.png","image":"","clickUrl":"/news","tag":"important-announcement","requireInteraction":true},
      {"id":"service_reminder","label":"Erinnerung an bevorstehende Dienste","description":"Erinnerung vor dem Beginn eines dir zugeteilten Dienstes.","enabled":true,"title":"Dein Dienst beginnt bald","body":"Du dienst bald: {{service_title}} am {{date}} um {{time}} Uhr.","icon":"/mgb-logo.png","badge":"/mgb-logo.png","image":"","clickUrl":"/services","tag":"service-reminder","requireInteraction":false,"reminderMinutesBefore":60}
    ]
  }'::jsonb
) on conflict (key) do nothing;

create or replace function public.enqueue_service_push_notifications()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  recipient uuid;
  person_name text;
  service_payload jsonb;
begin
  service_payload := jsonb_build_object(
    'service_id', new.id, 'service_title', new.title,
    'date', to_char(new.date_iso, 'DD.MM.YYYY'), 'time', new.time, 'location', new.location
  );

  if tg_op = 'INSERT' then
    if new.assigned_to is not null then
      insert into public.notification_queue(event_key, recipient_id, related_entity_id, payload, dedupe_key)
      values ('service_assigned', new.assigned_to, new.id, service_payload,
        'service-assigned:' || new.id::text || ':' || new.assigned_to::text)
      on conflict (dedupe_key) do nothing;
    end if;
    return new;
  end if;

  if old.status is distinct from new.status and new.status = 'exchange_requested' then
    for recipient in select p.id from public.profiles p
      where p.active = true and p.id is distinct from new.assigned_to
    loop
      insert into public.notification_queue(event_key, recipient_id, related_entity_id, payload, dedupe_key)
      values ('service_released', recipient, new.id, service_payload,
        'service-released:' || new.id::text || ':' || recipient::text || ':' || new.updated_at::text)
      on conflict (dedupe_key) do nothing;
    end loop;
    return new;
  end if;

  if old.status is distinct from new.status and new.status = 'taken_over' then
    recipient := old.assigned_to;
    if recipient is not null and recipient is distinct from new.assigned_to then
      select display_name into person_name from public.profiles where id = new.assigned_to;
      insert into public.notification_queue(event_key, recipient_id, related_entity_id, payload, dedupe_key)
      values ('service_taken_over', recipient, new.id,
        service_payload || jsonb_build_object('person', coalesce(person_name, 'Ein anderer Messdiener')),
        'service-taken-over:' || new.id::text || ':' || recipient::text || ':' || new.updated_at::text)
      on conflict (dedupe_key) do nothing;
    end if;
    return new;
  end if;

  if old.assigned_to is distinct from new.assigned_to and new.assigned_to is not null then
    insert into public.notification_queue(event_key, recipient_id, related_entity_id, payload, dedupe_key)
    values ('service_assigned', new.assigned_to, new.id, service_payload,
      'service-assigned:' || new.id::text || ':' || new.assigned_to::text || ':' || new.updated_at::text)
    on conflict (dedupe_key) do nothing;
    return new;
  end if;

  if old.title is distinct from new.title or old.date_iso is distinct from new.date_iso
     or old.time is distinct from new.time or old.location is distinct from new.location then
    if new.assigned_to is not null then
      insert into public.notification_queue(event_key, recipient_id, related_entity_id, payload, dedupe_key)
      values ('service_changed', new.assigned_to, new.id, service_payload,
        'service-changed:' || new.id::text || ':' || new.updated_at::text)
      on conflict (dedupe_key) do nothing;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists services_enqueue_push_notifications on public.services;
create trigger services_enqueue_push_notifications
  after insert or update on public.services
  for each row execute function public.enqueue_service_push_notifications();

create or replace function public.enqueue_announcement_push_notifications()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  recipient record;
  announcement_payload jsonb;
begin
  if not new.published then return new; end if;
  if new.starts_at is not null and new.starts_at > now() then return new; end if;
  if new.expires_at is not null and new.expires_at <= now() then return new; end if;
  if tg_op = 'UPDATE' and old.published = true then
    if old.starts_at is not distinct from new.starts_at
       or (new.starts_at is not null and new.starts_at > now()) then
      return new;
    end if;
  end if;

  announcement_payload := jsonb_build_object(
    'announcement_id', new.id, 'announcement_title', new.title
  );

  for recipient in
    select p.id, p.role from public.profiles p
    where p.active = true and (
      coalesce(new.audience, 'all') = 'all'
      or (new.audience = 'messdiener' and p.role = 'messdiener')
      or (new.audience = 'leitung' and p.role in ('leiter', 'om', 'planschreiber', 'admin'))
    )
  loop
    if new.priority in ('important', 'urgent') then
      insert into public.notification_queue(event_key, recipient_id, related_entity_id, payload, dedupe_key)
      values ('important_announcement', recipient.id, new.id, announcement_payload,
        'important-announcement:' || new.id::text || ':' || recipient.id::text)
      on conflict (dedupe_key) do nothing;
    else
      insert into public.notification_queue(event_key, recipient_id, related_entity_id, payload, dedupe_key)
      values ('announcement_published', recipient.id, new.id, announcement_payload,
        'announcement:' || new.id::text || ':' || recipient.id::text)
      on conflict (dedupe_key) do nothing;
    end if;
  end loop;
  return new;
end;
$$;

drop trigger if exists announcements_enqueue_push_notifications on public.announcements;
create trigger announcements_enqueue_push_notifications
  after insert or update on public.announcements
  for each row execute function public.enqueue_announcement_push_notifications();

revoke all on function public.enqueue_service_push_notifications() from public;
revoke all on function public.enqueue_announcement_push_notifications() from public;
