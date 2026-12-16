-- Full service exchange audit trail and consistent assignment after takeover.
alter table public.services
  add column if not exists previous_assigned_to uuid references public.profiles(id) on delete set null;
alter table public.demo_services
  add column if not exists previous_assigned_to uuid references public.profiles(id) on delete set null;

create table if not exists public.service_event_log (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null,
  is_demo boolean not null default false,
  event_type text not null,
  actor_id uuid references public.profiles(id) on delete set null,
  from_profile_id uuid references public.profiles(id) on delete set null,
  to_profile_id uuid references public.profiles(id) on delete set null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists service_event_log_created_idx
  on public.service_event_log (is_demo, created_at desc);
create index if not exists service_event_log_service_idx
  on public.service_event_log (is_demo, service_id, created_at desc);

alter table public.service_event_log enable row level security;
drop policy if exists "planners can read service event log" on public.service_event_log;
create policy "planners can read service event log"
  on public.service_event_log for select
  to authenticated
  using (public.is_admin_or_planner());

create or replace function public.log_service_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  event_kind text;
  event_actor uuid;
  from_person uuid;
  to_person uuid;
  event_details jsonb := '{}'::jsonb;
  demo_table boolean := (tg_table_name = 'demo_services');
begin
  if tg_op = 'INSERT' then
    if new.assigned_to is not null then
      insert into public.service_event_log(service_id,is_demo,event_type,actor_id,to_profile_id,details)
      values(new.id,demo_table,'service_created',auth.uid(),new.assigned_to,jsonb_build_object('status',new.status));
    end if;
    return new;
  end if;

  if old.status is distinct from new.status then
    event_kind := case
      when new.status = 'exchange_requested' then 'service_released'
      when new.status = 'taken_over' then 'service_taken_over'
      when old.status = 'taken_over' and new.status = 'exchange_requested' then 'takeover_reverted'
      when new.status = 'excused' then 'service_excused'
      when old.status = 'excused' and new.status = 'scheduled' then 'service_restored'
      else 'status_changed'
    end;
  elsif old.assigned_to is distinct from new.assigned_to then
    event_kind := 'assignment_changed';
  end if;

  if event_kind is not null then
    from_person := old.assigned_to;
    to_person := new.assigned_to;
    if event_kind = 'service_taken_over' then
      from_person := old.assigned_to;
      to_person := new.assigned_to;
    end if;
    event_actor := auth.uid();
    event_details := jsonb_build_object(
      'old_status',old.status,
      'new_status',new.status,
      'excuse_reason',new.excuse_reason
    );
    insert into public.service_event_log(service_id,is_demo,event_type,actor_id,from_profile_id,to_profile_id,details)
    values(new.id,demo_table,event_kind,event_actor,from_person,to_person,event_details);
  end if;

  if old.attendance_status is distinct from new.attendance_status
     or old.attendance_reason is distinct from new.attendance_reason then
    insert into public.service_event_log(
      service_id,is_demo,event_type,actor_id,from_profile_id,to_profile_id,details
    )
    values(
      new.id,demo_table,
      case when new.attendance_status is null then 'attendance_reset' else 'attendance_marked' end,
      coalesce(new.attendance_marked_by,auth.uid()),
      new.assigned_to,new.assigned_to,
      jsonb_build_object(
        'attendance_status',new.attendance_status,
        'attendance_reason',new.attendance_reason
      )
    );
  end if;
  return new;
end;
$$;

drop trigger if exists services_audit_events on public.services;
create trigger services_audit_events
  after insert or update on public.services
  for each row execute function public.log_service_event();
drop trigger if exists demo_services_audit_events on public.demo_services;
create trigger demo_services_audit_events
  after insert or update on public.demo_services
  for each row execute function public.log_service_event();

-- Replace the transition RPCs so assigned_to is always the current person.
create or replace function public.request_service_exchange(p_service_id uuid)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  update public.services set status='exchange_requested', taken_by=null,
    excuse_reason=null, updated_at=now()
  where id=p_service_id and assigned_to=auth.uid() and status='scheduled';
  return found;
end; $$;

create or replace function public.take_service(p_service_id uuid)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  update public.services
  set previous_assigned_to=assigned_to, assigned_to=auth.uid(),
      status='taken_over', taken_by=auth.uid(), excuse_reason=null, updated_at=now()
  where id=p_service_id and status='exchange_requested'
    and assigned_to is distinct from auth.uid();
  return found;
end; $$;

create or replace function public.reject_service_takeover(p_service_id uuid)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if not public.is_admin_or_planner() then return false; end if;
  update public.services
  set assigned_to=coalesce(previous_assigned_to,assigned_to),
      previous_assigned_to=null, status='exchange_requested',
      taken_by=null, updated_at=now()
  where id=p_service_id and status='taken_over';
  return found;
end; $$;

create or replace function public.restore_service(p_service_id uuid)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if not public.is_admin_or_planner() then return false; end if;
  update public.services
  set status='scheduled', excuse_reason=null, taken_by=null,
      previous_assigned_to=null, updated_at=now()
  where id=p_service_id;
  return found;
end; $$;

create or replace function public.demo_request_service_exchange(p_service_id uuid)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if not public.is_demo_mode() then return false; end if;
  update public.demo_services set status='exchange_requested',taken_by=null,
    excuse_reason=null,updated_at=now()
  where id=p_service_id and assigned_to=auth.uid() and status='scheduled';
  return found;
end; $$;

create or replace function public.demo_take_service(p_service_id uuid)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if not public.is_demo_mode() then return false; end if;
  update public.demo_services
  set previous_assigned_to=assigned_to,assigned_to=auth.uid(),
      status='taken_over',taken_by=auth.uid(),excuse_reason=null,updated_at=now()
  where id=p_service_id and status='exchange_requested'
    and assigned_to is distinct from auth.uid();
  return found;
end; $$;

create or replace function public.demo_reject_service_takeover(p_service_id uuid)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if not public.is_demo_mode() or not public.is_admin_or_planner() then return false; end if;
  update public.demo_services
  set assigned_to=coalesce(previous_assigned_to,assigned_to),
      previous_assigned_to=null,status='exchange_requested',taken_by=null,updated_at=now()
  where id=p_service_id and status='taken_over';
  return found;
end; $$;

create or replace function public.demo_restore_service(p_service_id uuid)
returns boolean language plpgsql security definer set search_path=public as $$
begin
  if not public.is_demo_mode() or not public.is_admin_or_planner() then return false; end if;
  update public.demo_services
  set status='scheduled',excuse_reason=null,taken_by=null,
      previous_assigned_to=null,updated_at=now()
  where id=p_service_id;
  return found;
end; $$;

create or replace function public.get_service_event_history(p_demo boolean default false)
returns table(
  event_id uuid,
  service_id uuid,
  service_title text,
  service_date date,
  service_time text,
  event_type text,
  actor_name text,
  from_name text,
  to_name text,
  details jsonb,
  occurred_at timestamptz
)
language plpgsql stable security definer set search_path=public as $$
begin
  if auth.uid() is null or not public.is_admin_or_planner() then
    raise exception 'Keine Berechtigung für den Tauschverlauf.';
  end if;
  if p_demo is distinct from public.is_demo_mode() then
    raise exception 'Der Demo-Modus hat sich geändert. Bitte erneut laden.';
  end if;

  return query
  select e.id,e.service_id,coalesce(s.title,ds.title),coalesce(s.date_iso,ds.date_iso),coalesce(s.time,ds.time),e.event_type,
    coalesce(actor.display_name,'Gelöschter Benutzer'),
    coalesce(src.display_name,'–'),coalesce(dst.display_name,'–'),
    e.details,e.created_at
  from public.service_event_log e
  left join public.services s on not p_demo and not e.is_demo and s.id=e.service_id
  left join public.demo_services ds on p_demo and e.is_demo and ds.id=e.service_id
  left join public.profiles actor on actor.id=e.actor_id
  left join public.profiles src on src.id=e.from_profile_id
  left join public.profiles dst on dst.id=e.to_profile_id
  where e.is_demo=p_demo
  order by e.created_at desc
  limit 1000;
end; $$;

revoke all on function public.get_service_event_history(boolean) from public;
grant execute on function public.get_service_event_history(boolean) to authenticated;
grant execute on function public.request_service_exchange(uuid) to authenticated;
grant execute on function public.take_service(uuid) to authenticated;
grant execute on function public.reject_service_takeover(uuid) to authenticated;
grant execute on function public.restore_service(uuid) to authenticated;
grant execute on function public.demo_request_service_exchange(uuid) to authenticated;
grant execute on function public.demo_take_service(uuid) to authenticated;
grant execute on function public.demo_reject_service_takeover(uuid) to authenticated;
grant execute on function public.demo_restore_service(uuid) to authenticated;
