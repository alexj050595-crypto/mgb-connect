-- Make plan-import duplicate errors actionable without changing the all-or-nothing import behavior.
create or replace function public.import_plan_services(
  p_services jsonb,
  p_demo boolean default false,
  p_source_plan jsonb default '{}'::jsonb,
  p_source_file_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  item jsonb;
  imported_count integer := 0;
  assigned_id uuid;
  leader_id_value uuid;
  title_value text;
  date_value date;
  time_value text;
  location_value text;
  meeting_value text;
  points_value integer;
  batch_id_value uuid;
  duplicate_person text;
  duplicate_kind text;
begin
  if auth.uid() is null or not public.is_admin_or_planner() then
    raise exception 'Keine Berechtigung zum Importieren.';
  end if;
  perform pg_advisory_xact_lock(hashtext('mgb_connect_plan_import')::bigint);
  if p_demo is distinct from public.is_demo_mode() then
    raise exception 'Der Demo-Modus hat sich geändert. Bitte erneut laden.';
  end if;
  if p_services is null or jsonb_typeof(p_services) is distinct from 'array'
     or jsonb_array_length(p_services) < 1 or jsonb_array_length(p_services) > 500 then
    raise exception 'Der Import muss zwischen 1 und 500 Diensteinträge enthalten.';
  end if;

  insert into public.plan_import_batches (created_by, source_file_name, source_plan, is_demo)
  values (auth.uid(), left(coalesce(p_source_file_name, 'Messdienerplan'), 240),
          coalesce(p_source_plan, '{}'::jsonb), p_demo)
  returning id into batch_id_value;

  for item in select value from jsonb_array_elements(p_services) loop
    if jsonb_typeof(item) <> 'object' then raise exception 'Ungültiger Diensteintrag.'; end if;
    title_value := nullif(trim(item ->> 'title'), '');
    if coalesce(item ->> 'dateISO', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Ungültiges Datum im Import.'; end if;
    date_value := (item ->> 'dateISO')::date;
    time_value := trim(coalesce(item ->> 'time', ''));
    location_value := trim(coalesce(item ->> 'location', ''));
    meeting_value := trim(coalesce(item ->> 'meeting', ''));
    points_value := coalesce((item ->> 'points')::integer, 0);
    assigned_id := nullif(item ->> 'assignedTo', '')::uuid;
    leader_id_value := nullif(item ->> 'leaderId', '')::uuid;
    if title_value is null or char_length(title_value) > 240 then raise exception 'Ungültiger Titel.'; end if;
    if time_value !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Ungültige Uhrzeit im Import.'; end if;
    if points_value < 0 or points_value > 1000 then raise exception 'Ungültige Punktezahl.'; end if;
    if assigned_id is not null and not exists (select 1 from public.profiles where id=assigned_id and active=true) then raise exception 'Zugewiesenes Profil fehlt oder ist inaktiv.'; end if;
    if leader_id_value is not null and not exists (select 1 from public.profiles where id=leader_id_value and active=true) then raise exception 'Leiterprofil fehlt oder ist inaktiv.'; end if;

    if p_demo then
      select coalesce(p.display_name, 'Offener Dienst'),
             case when ds.import_batch_id = batch_id_value then 'innerhalb dieser Importdatei doppelt' else 'bereits in der Datenbank vorhanden' end
        into duplicate_person, duplicate_kind
      from public.demo_services ds
      left join public.profiles p on p.id = ds.assigned_to
      where ds.date_iso=date_value and ds.time=time_value and ds.title=title_value
        and ds.location=location_value and ds.assigned_to is not distinct from assigned_id
      limit 1;
    else
      select coalesce(p.display_name, 'Offener Dienst'),
             case when s.import_batch_id = batch_id_value then 'innerhalb dieser Importdatei doppelt' else 'bereits in der Datenbank vorhanden' end
        into duplicate_person, duplicate_kind
      from public.services s
      left join public.profiles p on p.id = s.assigned_to
      where s.date_iso=date_value and s.time=time_value and s.title=title_value
        and s.location=location_value and s.assigned_to is not distinct from assigned_id
      limit 1;
    end if;

    if duplicate_kind is not null then
      raise exception 'DUPLICATE_SERVICE: % | % | % | % | %',
        title_value,
        to_char(date_value, 'DD.MM.YYYY'),
        time_value,
        duplicate_person,
        duplicate_kind;
    end if;

    if p_demo then
      insert into public.demo_services (title,date_iso,time,location,leader_id,meeting,points,assigned_to,status,import_batch_id)
      values (title_value,date_value,time_value,location_value,leader_id_value,meeting_value,points_value,assigned_id,'scheduled',batch_id_value);
    else
      insert into public.services (title,date_iso,time,location,leader_id,meeting,points,assigned_to,status,import_batch_id)
      values (title_value,date_value,time_value,location_value,leader_id_value,meeting_value,points_value,assigned_id,'scheduled',batch_id_value);
    end if;
    imported_count := imported_count + 1;
    duplicate_person := null;
    duplicate_kind := null;
  end loop;

  update public.plan_import_batches set service_count=imported_count where id=batch_id_value;
  return jsonb_build_object('batch_id',batch_id_value,'service_count',imported_count);
end;
$$;

revoke all on function public.import_plan_services(jsonb,boolean,jsonb,text) from public;
grant execute on function public.import_plan_services(jsonb,boolean,jsonb,text) to authenticated;
