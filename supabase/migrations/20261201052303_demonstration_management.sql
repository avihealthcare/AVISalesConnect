-- Preserve legacy demonstration resources and events. Fleet commands add typed records and
-- reuse the current CRM registry, scoped file worker and central tasks. Recover forward.
create table private.demo_settings (
  organization_id uuid primary key references public.organizations(id),
  buffer_days integer not null default 2 check(buffer_days between 0 and 30),
  reminder_days integer[] not null default array[3,1] check(cardinality(reminder_days) between 1 and 5 and 0 < all(reminder_days) and 30 >= all(reminder_days))
);

create table private.demo_equipment (
  organization_id uuid not null references public.organizations(id),
  id uuid not null default gen_random_uuid(),
  equipment_id text not null check(length(equipment_id) between 2 and 80),
  product_id uuid not null,
  serial_number text not null check(length(serial_number) between 1 and 120),
  base_location text not null check(length(base_location) between 1 and 200),
  current_location text not null check(length(current_location) between 1 and 300),
  availability_status text not null default 'Available' check(availability_status in ('Available','In Transit','At Customer Site','Under Maintenance','Retired')),
  equipment_condition text not null default 'Excellent / Ready' check(equipment_condition in ('Excellent / Ready','Good / Minor Wear','Needs Calibration','Damaged / Repair Required')),
  responsible_employee_id uuid,
  accessories_checklist text check(length(accessories_checklist)<=3000),
  last_calibration_date date check(isfinite(last_calibration_date)),
  version integer not null default 1,
  primary key(organization_id,id),
  unique(organization_id,id,product_id),
  foreign key(organization_id,product_id) references private.sales_field_records(organization_id,id),
  foreign key(organization_id,responsible_employee_id) references public.memberships(organization_id,id)
);
create unique index demo_unique_asset on private.demo_equipment(organization_id,lower(equipment_id));
create unique index demo_unique_serial on private.demo_equipment(organization_id,lower(serial_number));
create index demo_product_units on private.demo_equipment(organization_id,product_id);

create table private.demo_sequences (
  organization_id uuid not null references public.organizations(id),
  demo_year integer not null,
  last_number integer not null check(last_number>0),
  primary key(organization_id,demo_year)
);

create table private.demo_service_grants (
  organization_id uuid not null,
  membership_id uuid not null,
  primary key(organization_id,membership_id),
  foreign key(organization_id,membership_id) references public.memberships(organization_id,id)
);

create table private.demonstrations (
  organization_id uuid not null,
  id uuid not null,
  demo_code text not null,
  customer_id uuid not null,
  site_id uuid,
  related_lead_id uuid,
  product_id uuid not null,
  equipment_id uuid,
  responsible_salesperson_id uuid not null,
  responsible_service_engineer_id uuid,
  created_by uuid not null,
  purpose text not null check(length(purpose) between 3 and 500),
  status text not null default 'Requested' check(status in ('Requested','Approval Pending','Approved','Scheduled','Dispatched','Demonstration In Progress','Completed','Return Pending','Returned','Cancelled','Rejected')),
  requested_start_date date not null check(isfinite(requested_start_date)),
  expected_duration_days integer not null check(expected_duration_days between 1 and 365),
  expected_return_date date not null check(isfinite(expected_return_date)),
  buffer_days integer not null default 2 check(buffer_days between 0 and 30),
  dispatch_date date,
  courier_or_vehicle_details text check(length(courier_or_vehicle_details)<=500),
  actual_start_date date,
  actual_return_date date,
  customer_feedback text check(length(customer_feedback)<=3000),
  ease_of_use_rating smallint check(ease_of_use_rating between 1 and 5),
  technical_feedback text check(length(technical_feedback)<=3000),
  site_compatibility text check(length(site_compatibility)<=1000),
  accessories_used text check(length(accessories_used)<=1000),
  expected_order_probability smallint check(expected_order_probability between 0 and 100),
  estimated_order_quantity integer check(estimated_order_quantity between 1 and 1000000),
  estimated_order_date date check(isfinite(estimated_order_date)),
  return_condition text check(return_condition in ('Excellent / Ready','Good / Minor Wear','Needs Calibration','Damaged / Repair Required')),
  missing_or_damaged_accessories text check(length(missing_or_damaged_accessories)<=3000),
  reason text check(length(reason)<=500),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  reservation_span daterange generated always as
    (daterange(least(dispatch_date,coalesce(actual_start_date,requested_start_date)),expected_return_date+buffer_days,'[]')) stored,
  primary key(organization_id,id),
  unique(organization_id,demo_code),
  foreign key(organization_id,id) references public.resources(organization_id,id),
  foreign key(organization_id,customer_id) references public.accounts(organization_id,id),
  foreign key(organization_id,site_id) references private.sales_field_records(organization_id,id),
  foreign key(organization_id,related_lead_id) references public.leads(organization_id,id),
  foreign key(organization_id,product_id) references private.sales_field_records(organization_id,id),
  foreign key(organization_id,equipment_id,product_id) references private.demo_equipment(organization_id,id,product_id),
  foreign key(organization_id,responsible_salesperson_id) references public.memberships(organization_id,id),
  foreign key(organization_id,responsible_service_engineer_id) references public.memberships(organization_id,id),
  foreign key(organization_id,created_by) references public.memberships(organization_id,id),
  check(expected_return_date>=coalesce(actual_start_date,requested_start_date)),
  check(status in ('Requested','Approval Pending','Cancelled','Rejected') or equipment_id is not null),
  check(status not in ('Cancelled','Rejected') or (reason is not null and length(reason)>=3)),
  exclude using gist (organization_id extensions.gist_uuid_ops with =,equipment_id extensions.gist_uuid_ops with =,reservation_span with &&)
    where (status in ('Approved','Scheduled','Dispatched','Demonstration In Progress','Completed','Return Pending'))
);
create index demo_by_customer on private.demonstrations(organization_id,customer_id,created_at desc);
create index demo_by_lead on private.demonstrations(organization_id,related_lead_id,created_at desc) where related_lead_id is not null;
create unique index demo_active_custody on private.demonstrations(organization_id,equipment_id)
  where status in ('Dispatched','Demonstration In Progress','Completed','Return Pending');

create table private.demo_extension_requests (
  organization_id uuid not null,
  id uuid not null default gen_random_uuid(),
  demo_id uuid not null,
  previous_return_date date not null,
  requested_return_date date not null check(isfinite(requested_return_date)),
  justification text not null check(length(justification) between 3 and 1000),
  requested_by uuid not null,
  requested_at timestamptz not null default now(),
  status text not null default 'Pending' check(status in ('Pending','Approved','Rejected','Cancelled')),
  decided_by uuid,
  decided_at timestamptz,
  decision_reason text check(length(decision_reason)<=500),
  primary key(organization_id,id),
  check(requested_return_date>previous_return_date),
  foreign key(organization_id,demo_id) references private.demonstrations(organization_id,id),
  foreign key(organization_id,requested_by) references public.memberships(organization_id,id),
  foreign key(organization_id,decided_by) references public.memberships(organization_id,id)
);
create unique index demo_one_pending_extension on private.demo_extension_requests(organization_id,demo_id) where status='Pending';
create index demo_extensions_history on private.demo_extension_requests(organization_id,demo_id,requested_at desc);

create table private.demo_events (
  organization_id uuid not null,
  demo_id uuid not null,
  version integer not null,
  actor_id uuid not null,
  event_type text not null,
  from_status text,
  to_status text not null,
  details jsonb not null default '{}',
  occurred_at timestamptz not null default now(),
  primary key(organization_id,demo_id,version),
  foreign key(organization_id,demo_id) references private.demonstrations(organization_id,id),
  foreign key(organization_id,actor_id) references public.memberships(organization_id,id)
);
create trigger demo_events_immutable before update or delete or truncate on private.demo_events
  for each statement execute function private.reject_mutation();

alter table private.demo_settings enable row level security;
alter table private.demo_equipment enable row level security;
alter table private.demo_sequences enable row level security;
alter table private.demo_service_grants enable row level security;
alter table private.demonstrations enable row level security;
alter table private.demo_extension_requests enable row level security;
alter table private.demo_events enable row level security;
revoke all on private.demo_settings,private.demo_equipment,private.demo_sequences,private.demonstrations,
  private.demo_extension_requests,private.demo_events,private.demo_service_grants from public,anon,authenticated;

create function private.demo_day(p_org uuid) returns date
language sql stable set search_path=pg_catalog as $$
  select (statement_timestamp() at time zone timezone)::date from public.organizations where id=p_org
$$;

create function private.demo_member_enabled(p_org uuid,p_member uuid) returns boolean
language sql stable set search_path=pg_catalog as $$
  select exists(select 1 from public.memberships m where (m.organization_id,m.id)=(p_org,p_member) and m.status='Active')
    and 'demonstrations'=any(private.workspace_modules(p_org,p_member))
    and private.intake_actor_can(p_org,p_member,'demo.read')
$$;

create function private.demo_actor(p_org uuid) returns uuid
language sql stable set search_path=pg_catalog as $$
  select a from (select private.field_actor(p_org,'demo.read') as a) scoped where private.demo_member_enabled(p_org,a)
$$;

create function private.demo_service_enabled(p_org uuid,p_member uuid) returns boolean
language sql stable set search_path=pg_catalog as $$
  select private.demo_member_enabled(p_org,p_member) and (private.workspace_is_admin(p_org,p_member) or exists(
    select 1 from private.demo_service_grants g where (g.organization_id,g.membership_id)=(p_org,p_member)))
$$;

create function private.demo_manager(p_org uuid,p_actor uuid,p_salesperson uuid default null) returns boolean
language sql stable set search_path=pg_catalog as $$
  select private.workspace_is_admin(p_org,p_actor) or exists(
    select 1 from private.reporting_lines r join public.memberships m on (m.organization_id,m.id)=(r.organization_id,r.member_id)
    where r.organization_id=p_org and r.manager_id=p_actor and m.status='Active'
      and (p_salesperson is null or r.member_id=p_salesperson))
$$;

create function private.demo_visible(p_org uuid,p_actor uuid,d private.demonstrations) returns boolean
language sql stable set search_path=pg_catalog as $$
  select d.organization_id=p_org and private.demo_member_enabled(p_org,p_actor) and (
    p_actor in (d.responsible_salesperson_id,d.created_by)
    or (p_actor=d.responsible_service_engineer_id and private.demo_service_enabled(p_org,p_actor))
    or private.demo_manager(p_org,p_actor,d.responsible_salesperson_id))
$$;

create function private.demo_ready(condition text) returns boolean
language sql immutable set search_path=pg_catalog as $$
  select condition in ('Excellent / Ready','Good / Minor Wear')
$$;

create function private.demo_text(value text,max_length integer,required boolean default true) returns text
language plpgsql immutable set search_path=pg_catalog as $$
declare cleaned text:=nullif(btrim(value),'');
begin
  if (required and cleaned is null) or length(cleaned)>max_length then
    raise exception 'Enter the required details within the field length limit' using errcode='22023';
  end if;
  return cleaned;
end $$;

create function private.demo_conflict(p_org uuid,p_unit uuid,p_from date,p_to date,p_buffer integer,p_exclude uuid,p_actor uuid,p_dispatch boolean default false)
returns jsonb language sql stable set search_path=pg_catalog as $$
  select jsonb_build_object(
    'customer',case when visible then (select a.name from public.accounts a where (a.organization_id,a.id)=(p_org,d.customer_id)) end,
    'rep',case when visible then private.lead_member_name(p_org,d.responsible_salesperson_id) end,
    'from',coalesce(d.actual_start_date,d.requested_start_date),'through',d.expected_return_date,
    'occupied',d.status in ('Dispatched','Demonstration In Progress','Completed','Return Pending'))
  from private.demonstrations d
  cross join lateral (select private.demo_visible(p_org,p_actor,d) as visible) access
  where (d.organization_id,d.equipment_id)=(p_org,p_unit) and d.id is distinct from p_exclude
    and d.status in ('Approved','Scheduled','Dispatched','Demonstration In Progress','Completed','Return Pending')
    and (d.reservation_span && daterange(p_from,p_to+p_buffer,'[]')
      or d.status in ('Dispatched','Demonstration In Progress','Completed','Return Pending')
        and (p_dispatch or d.expected_return_date<private.demo_day(p_org)))
  order by d.expected_return_date,d.id limit 1
$$;

create function private.demo_options(p_org uuid,p_actor uuid,p_product uuid,p_from date,p_to date,p_buffer integer,p_exclude uuid)
returns jsonb language sql stable set search_path=pg_catalog as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',u.id,'equipment_id',u.equipment_id,'serial_number',u.serial_number,'conflict',conflict.info)
    order by u.equipment_id),'[]') from private.demo_equipment u
  cross join lateral (select private.demo_conflict(p_org,u.id,p_from,p_to,p_buffer,p_exclude,p_actor) info) conflict
  where (u.organization_id,u.product_id)=(p_org,p_product) and u.availability_status not in ('Under Maintenance','Retired')
$$;

create function private.demo_assert_slot(p_org uuid,p_actor uuid,p_product uuid,p_unit uuid,p_from date,p_to date,p_buffer integer,p_exclude uuid,p_dispatch boolean default false)
returns void language plpgsql set search_path=pg_catalog as $$
declare u private.demo_equipment; collision jsonb; nearby text; message text;
begin
  select * into u from private.demo_equipment where (organization_id,id,product_id)=(p_org,p_unit,p_product) for update;
  if not found or u.availability_status in ('Under Maintenance','Retired') then
    raise exception 'Choose a usable serial-numbered unit for this product' using errcode='22023';
  end if;
  collision:=private.demo_conflict(p_org,p_unit,p_from,p_to,p_buffer,p_exclude,p_actor,p_dispatch);
  if collision is null then return; end if;
  select string_agg(value->>'serial_number',', ' order by value->>'serial_number') into nearby
    from jsonb_array_elements(private.demo_options(p_org,p_actor,p_product,p_from,p_to,p_buffer,p_exclude))
    where value->'conflict'='null'::jsonb and value->>'id'<>p_unit::text;
  message:=case when collision->>'customer' is not null then
      'Unit is booked at '||(collision->>'customer')||' ('||(collision->>'from')||' to '||(collision->>'through')||') by '||coalesce(collision->>'rep','the assigned rep')
    else 'Unit is already booked ('||(collision->>'from')||' to '||(collision->>'through')||')' end;
  if coalesce((collision->>'occupied')::boolean,false) then message:=message||' and may still be in use'; end if;
  raise sqlstate 'PT409' using message=message||'. '||coalesce('Try serial numbers '||nearby||'.','No alternate serial is currently available.');
end $$;

create function private.demo_record_json(p_org uuid,p_actor uuid,d private.demonstrations) returns jsonb
language sql stable set search_path=pg_catalog as $$
  select (to_jsonb(d)-array['organization_id','reservation_span'])||jsonb_build_object(
    'customer_name',a.name,'site_name',s.title,'product_model',p.title,'serial_number',u.serial_number,
    'salesperson',private.lead_member_name(p_org,d.responsible_salesperson_id),
    'engineer',private.lead_member_name(p_org,d.responsible_service_engineer_id),
    'can_approve',private.intake_actor_can(p_org,p_actor,'demo.update') and p_actor not in (d.created_by,d.responsible_salesperson_id)
      and private.demo_manager(p_org,p_actor,d.responsible_salesperson_id),
    'can_sell',private.intake_actor_can(p_org,p_actor,'demo.update') and
      (p_actor in (d.created_by,d.responsible_salesperson_id) or private.demo_manager(p_org,p_actor,d.responsible_salesperson_id)),
    'can_service',private.intake_actor_can(p_org,p_actor,'demo.update') and
      (coalesce(p_actor=d.responsible_service_engineer_id,false) and private.demo_service_enabled(p_org,p_actor)
        or private.demo_manager(p_org,p_actor,d.responsible_salesperson_id)),
    'overdue_days',case when d.status in ('Approved','Scheduled','Dispatched','Demonstration In Progress','Completed','Return Pending')
        then greatest(private.demo_day(p_org)-d.expected_return_date,0) else 0 end,
    'approval_status',case when d.status='Rejected' then 'Rejected'
      when d.status in ('Requested','Approval Pending') or d.status='Cancelled' and not exists(
        select 1 from private.demo_events e where (e.organization_id,e.demo_id)=(p_org,d.id) and e.to_status='Approved')
      then 'Pending Approval' else 'Approved' end)
  from public.accounts a join private.sales_field_records p on (p.organization_id,p.id)=(p_org,d.product_id)
  left join private.sales_field_records s on (s.organization_id,s.id)=(p_org,d.site_id)
  left join private.demo_equipment u on (u.organization_id,u.id)=(p_org,d.equipment_id)
  where (a.organization_id,a.id)=(p_org,d.customer_id)
$$;

create function private.demo_notice_owners(p_org uuid,p_owner uuid) returns setof uuid
language sql stable set search_path=pg_catalog as $$
  select m.id from public.memberships m where m.organization_id=p_org and m.status='Active' and m.id<>p_owner
    and (private.workspace_is_admin(p_org,m.id) or exists(
      select 1 from private.reporting_lines r where (r.organization_id,r.member_id,r.manager_id)=(p_org,p_owner,m.id)))
$$;

create function private.demo_reconcile_tasks(p_org uuid,p_id uuid) returns void
language plpgsql set search_path=pg_catalog as $$
declare
  d private.demonstrations;
  today date:=private.demo_day(p_org);
  tz text;
  offsets integer[];
  task record;
  desired text[]:='{}';
  fingerprint text;
  revived record;
begin
  perform pg_advisory_xact_lock(hashtextextended('demo-tasks:'||p_id::text,0));
  select * into d from private.demonstrations where (organization_id,id)=(p_org,p_id);
  if not found then return; end if;
  select timezone into tz from public.organizations where id=p_org;
  select coalesce((select reminder_days from private.demo_settings where organization_id=p_org),array[3,1]) into offsets;
  for task in
    with choices as (
      select recipients.owner,'return-'||days::text as purpose,d.expected_return_date-days as due_on,
        'Return '||d.demo_code||' in '||days||' day(s)' as title,'Medium' as priority
      from unnest(array[d.responsible_salesperson_id,d.responsible_service_engineer_id]) recipients(owner)
      cross join unnest(offsets) days
      where d.status in ('Approved','Scheduled','Dispatched','Demonstration In Progress','Completed','Return Pending')
        and private.field_enabled(p_org,'demo') and today<=d.expected_return_date
        and (recipients.owner=d.responsible_salesperson_id or private.demo_service_enabled(p_org,recipients.owner))
      union all
      select manager,'overdue',d.expected_return_date+1,'Overdue demo return · '||d.demo_code,'High'
      from private.demo_notice_owners(p_org,d.responsible_salesperson_id) manager
      where d.status in ('Approved','Scheduled','Dispatched','Demonstration In Progress','Completed','Return Pending')
        and private.field_enabled(p_org,'demo') and today>d.expected_return_date
      union all
      select manager,'approval-'||d.version,today,'Review demo request · '||d.demo_code,'Medium'
      from private.demo_notice_owners(p_org,d.responsible_salesperson_id) manager
      where d.status='Approval Pending' and manager<>d.created_by
      union all
      select manager,'extension-'||e.id,today,'Review demo extension · '||d.demo_code,'High'
      from private.demo_extension_requests e
      cross join private.demo_notice_owners(p_org,d.responsible_salesperson_id) manager
      where (e.organization_id,e.demo_id)=(p_org,p_id) and e.status='Pending' and manager<>e.requested_by
    )
    select distinct c.* from choices c join public.memberships m on (m.organization_id,m.id)=(p_org,c.owner)
    where m.status='Active'
  loop
    fingerprint:='demo-fleet:'||p_id||':'||task.purpose||':'||task.owner
      ||case when task.purpose like 'return-%' or task.purpose='overdue' then ':'||task.due_on::text else '' end;
    desired:=array_append(desired,fingerprint);
    perform private.field_insert(p_org,task.owner,'task',task.owner,p_id,d.customer_id,null,task.title,'Pending',
      (task.due_on+time '09:00') at time zone tz,null,
      jsonb_build_object('task_type','Product Demonstration','priority',task.priority,'automation','demo_fleet','demo_code',d.demo_code),fingerprint);
    update private.sales_field_records r set status='Pending',ended_at=null,version=r.version+1,details=r.details-'demo_superseded'
      where r.organization_id=p_org and r.automation_key=fingerprint and r.status='Cancelled' and r.details ? 'demo_superseded'
      returning r.id,r.owner_id,r.version into revived;
    if found then
      insert into private.sales_field_events(organization_id,record_id,version,actor_id,event_type,details)
      values(p_org,revived.id,revived.version,revived.owner_id,'demo_task_reopened','{}');
    end if;
  end loop;
  with cancelled as (
    update private.sales_field_records r set status='Cancelled',ended_at=now(),version=r.version+1,
      details=r.details||'{"demo_superseded":true}'::jsonb
    where r.organization_id=p_org and r.parent_id=p_id and r.kind='task' and r.details->>'automation'='demo_fleet'
      and r.status not in ('Completed','Cancelled') and not (r.automation_key=any(desired))
    returning r.id,r.owner_id,r.version
  )
  insert into private.sales_field_events(organization_id,record_id,version,actor_id,event_type,details)
  select p_org,r.id,r.version,r.owner_id,'demo_task_superseded','{}' from cancelled r;
end $$;

create function private.demo_reconcile_all() returns void
language plpgsql set search_path=pg_catalog as $$
declare d record;
begin
  for d in select organization_id,id from private.demonstrations
    where status in ('Approval Pending','Approved','Scheduled','Dispatched','Demonstration In Progress','Completed','Return Pending')
  loop
    perform private.demo_reconcile_tasks(d.organization_id,d.id);
  end loop;
end $$;

create function private.demo_workspace(p_org uuid,p_demo uuid default null,p_customer uuid default null,p_lead uuid default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare
  actor uuid:=private.demo_actor(p_org);
  today date:=private.demo_day(p_org);
  d private.demonstrations;
  manager boolean;
  result jsonb;
begin
  if actor is null then raise exception 'Demonstration access denied' using errcode='42501'; end if;
  if (p_customer is not null and not private.customer_visible(p_org,actor,p_customer))
    or (p_lead is not null and not private.lead_visible(p_org,actor,p_lead)) then
    raise exception 'Linked record unavailable' using errcode='42501';
  end if;
  if p_customer is not null or p_lead is not null then
    return (select coalesce(jsonb_agg(private.demo_record_json(p_org,actor,x.demo) order by x.created_at desc),'[]')
      from (select a as demo,a.created_at from private.demonstrations a where a.organization_id=p_org
        and (p_customer is null or a.customer_id=p_customer) and (p_lead is null or a.related_lead_id=p_lead)
        and private.demo_visible(p_org,actor,a) order by a.created_at desc limit 100) x);
  end if;
  if p_demo is not null then
    select * into d from private.demonstrations a where (a.organization_id,a.id)=(p_org,p_demo) and private.demo_visible(p_org,actor,a);
    if not found then raise exception 'Demonstration unavailable' using errcode='42501'; end if;
    return jsonb_build_object('today',today,'record',private.demo_record_json(p_org,actor,d),
      'extensions',(select coalesce(jsonb_agg((to_jsonb(e)-array['organization_id','demo_id'])||jsonb_build_object(
        'extension_days',e.requested_return_date-e.previous_return_date,'requester',private.lead_member_name(p_org,e.requested_by),
        'approver',private.lead_member_name(p_org,e.decided_by)) order by e.requested_at desc),'[]')
        from private.demo_extension_requests e where (e.organization_id,e.demo_id)=(p_org,d.id)),
      'events',(select coalesce(jsonb_agg((to_jsonb(e)-array['organization_id','demo_id'])||jsonb_build_object(
        'actor',private.lead_member_name(p_org,e.actor_id)) order by e.version desc),'[]')
        from private.demo_events e where (e.organization_id,e.demo_id)=(p_org,d.id)));
  end if;
  manager:=private.demo_manager(p_org,actor);
  with scoped as (
    select a.*,private.demo_record_json(p_org,actor,a) as view from private.demonstrations a
    where a.organization_id=p_org and private.demo_visible(p_org,actor,a)
  ), fleet as (
    select u.*,p.title as product_model,private.lead_member_name(p_org,u.responsible_employee_id) as custodian,
      case when u.availability_status='Available' and exists(select 1 from private.demonstrations a
        where (a.organization_id,a.equipment_id)=(p_org,u.id) and a.status in ('Approved','Scheduled')
          and a.reservation_span @> today) then 'Reserved' else u.availability_status end as status
    from private.demo_equipment u join private.sales_field_records p on (p.organization_id,p.id)=(u.organization_id,u.product_id)
    where u.organization_id=p_org
  )
  select jsonb_build_object('today',today,'actor',actor,'manage',manager,
    'can_request',private.intake_actor_can(p_org,actor,'demo.create'),
    'admin',private.workspace_is_admin(p_org,actor),
    'settings',coalesce((select to_jsonb(s)-'organization_id' from private.demo_settings s where s.organization_id=p_org),
      '{"buffer_days":2,"reminder_days":[3,1]}'::jsonb),
    'kpis',jsonb_build_object(
      'at_hospitals',(select count(*) from scoped a where a.status in ('Demonstration In Progress','Completed','Return Pending')),
      'pending',(select count(*) from scoped a where a.status='Approval Pending'),
      'available',(select count(*) from fleet u where u.status='Available'),
      'overdue',(select count(*) from scoped a where (a.view->>'overdue_days')::integer>0)),
    'rows',(select coalesce(jsonb_agg(a.view order by (a.view->>'overdue_days')::integer desc,a.created_at desc),'[]')
      from (select * from scoped s order by (s.view->>'overdue_days')::integer desc,s.created_at desc limit 250) a),
    'units',(select coalesce(jsonb_agg((to_jsonb(u)-array['organization_id','status'])||jsonb_build_object(
      'availability_status',u.status,'current_location',case when masked.custody then u.availability_status else u.current_location end,
      'custodian',case when not masked.custody then u.custodian end,
      'responsible_employee_id',case when not masked.custody then u.responsible_employee_id end) order by u.equipment_id),'[]')
      from fleet u cross join lateral (select u.availability_status in ('In Transit','At Customer Site') and not exists(
        select 1 from scoped a where a.equipment_id=u.id and a.status in ('Dispatched','Demonstration In Progress','Completed','Return Pending')) as custody) masked),
    'bookings',(select coalesce(jsonb_agg(jsonb_build_object('id',case when private.demo_visible(p_org,actor,a) then a.id end,
      'equipment_id',a.equipment_id,'from',lower(a.reservation_span),'through',upper(a.reservation_span)-1,
      'expected_return_date',a.expected_return_date,
      'label',case when private.demo_visible(p_org,actor,a) then a.demo_code else 'Reserved' end,
      'occupied',a.status in ('Dispatched','Demonstration In Progress','Completed','Return Pending')) order by lower(a.reservation_span)),'[]')
      from private.demonstrations a where a.organization_id=p_org and a.status in ('Approved','Scheduled','Dispatched','Demonstration In Progress','Completed','Return Pending')),
    'products',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'title',p.title) order by p.title),'[]')
      from private.sales_field_records p join public.resources r using(organization_id,id)
      where p.organization_id=p_org and p.kind='product' and r.archived_at is null),
    'customers',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'title',a.name) order by a.name),'[]') from
      (select * from public.accounts a where a.organization_id=p_org and private.customer_visible(p_org,actor,a.id) order by a.name limit 500) a),
    'sites',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'customer_id',s.account_id) order by s.title),'[]')
      from private.sales_field_records s join public.resources r using(organization_id,id)
      where s.organization_id=p_org and s.kind='site' and r.archived_at is null and private.customer_visible(p_org,actor,s.account_id)),
    'leads',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'title',l.prospect_name,'customer_id',l.account_id) order by l.prospect_name),'[]')
      from (select * from public.leads l where l.organization_id=p_org and private.lead_visible(p_org,actor,l.id) order by l.received_at desc limit 500) l),
    'staff',(select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'title',p.display_name,
        'can_assign_sales',private.demo_manager(p_org,actor,m.id) or m.id=actor,
        'can_create',private.intake_actor_can(p_org,m.id,'demo.create'),
        'can_service',private.intake_actor_can(p_org,m.id,'demo.update') and private.demo_service_enabled(p_org,m.id)) order by p.display_name),'[]')
      from public.memberships m join public.profiles p on p.id=m.user_id
      where m.organization_id=p_org and private.demo_member_enabled(p_org,m.id)),
    'legacy',(select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'title',r.title,'status',r.status,'details',r.details,
        'created_at',r.created_at) order by r.created_at desc),'[]')
      from (select s.* from private.sales_field_records s where s.organization_id=p_org and s.kind='demo'
        and (s.owner_id=actor or private.demo_manager(p_org,actor,s.owner_id)) order by s.created_at desc limit 100) r))
  into result;
  return result;
end $$;

create function private.demo_availability(p_org uuid,p_product uuid,p_from date,p_through date,p_demo uuid default null)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid:=private.demo_actor(p_org); buffer integer;
begin
  if actor is null then raise exception 'Demonstration access denied' using errcode='42501'; end if;
  if p_from is null or p_through is null or not isfinite(p_from) or not isfinite(p_through) or p_through<p_from or p_through-p_from>730
  then raise exception 'Choose a valid date range' using errcode='22023'; end if;
  if p_demo is not null then
    select case when d.status not in ('Requested','Approval Pending') then d.buffer_days end into buffer
      from private.demonstrations d where (d.organization_id,d.id,d.product_id)=(p_org,p_demo,p_product)
      and private.demo_visible(p_org,actor,d);
    if not found then raise exception 'Demonstration unavailable' using errcode='42501'; end if;
  end if;
  return private.demo_options(p_org,actor,p_product,p_from,p_through,coalesce(buffer,
    (select buffer_days from private.demo_settings where organization_id=p_org),2),p_demo);
end $$;

alter table public.leads add column demo_estimated_quantity integer check(demo_estimated_quantity between 1 and 1000000);

create function private.demo_update_lead(p_org uuid,p_actor uuid,d private.demonstrations) returns void
language plpgsql set search_path=pg_catalog as $$
begin
  if d.related_lead_id is null or not private.lead_visible(p_org,p_actor,d.related_lead_id) or not (
    private.intake_actor_can(p_org,p_actor,'lead.contact') or private.intake_actor_can(p_org,p_actor,'lead.manage')) then
    return;
  end if;
  if d.expected_order_probability is null and d.estimated_order_date is null and d.estimated_order_quantity is null then return; end if;
  update public.leads l set probability=coalesce(d.expected_order_probability,l.probability),
    expected_purchase_on=coalesce(d.estimated_order_date,l.expected_purchase_on),
    demo_estimated_quantity=coalesce(d.estimated_order_quantity,l.demo_estimated_quantity),
    updated_by=p_actor,row_version=l.row_version+1
  where (l.organization_id,l.id)=(p_org,d.related_lead_id) and l.merged_into is null;
  if found then
    perform private.lead_event(p_org,d.related_lead_id,p_actor,'Demo evaluation',
      jsonb_build_object('demo',d.id,'code',d.demo_code,'summary','Order outlook updated from '||d.demo_code,'probability',d.expected_order_probability,
        'quantity',d.estimated_order_quantity,'expected_purchase_on',d.estimated_order_date));
  end if;
end $$;

create function private.demo_command(p_org uuid,p_action text,p_key uuid,p_input jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
  actor uuid:=private.demo_actor(p_org);
  today date:=private.demo_day(p_org);
  manager boolean;
  seller boolean;
  engineer boolean;
  update_grant boolean;
  target uuid;
  requested_unit uuid;
  product uuid;
  customer uuid;
  site uuid;
  lead uuid;
  sales uuid;
  service uuid;
  custodian uuid;
  starts date;
  returns_on date;
  duration integer;
  reserve_buffer integer;
  d private.demonstrations;
  u private.demo_equipment;
  extension private.demo_extension_requests;
  prior private.operation_receipts%rowtype;
  request_hash text;
  result jsonb;
  old_status text;
  next_status text;
  notes text;
  condition text;
  location text;
  fleet_status text;
  seq integer;
  offsets integer[];
  rid uuid;
  event_details jsonb:='{}';
begin
  if actor is null then raise exception 'Demonstration access denied' using errcode='42501'; end if;
  if p_key is null or p_action is null or jsonb_typeof(p_input) is distinct from 'object' or octet_length(p_input::text)>18000 then
    raise exception 'Invalid demonstration command' using errcode='22023';
  end if;
  update_grant:=private.intake_actor_can(p_org,actor,'demo.update');
  if not update_grant and p_action<>'request' then raise exception 'Demo update access required' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text||':'||p_key::text,0));
  request_hash:=encode(sha256(convert_to(jsonb_build_array(p_action,p_input)::text,'UTF8')),'hex');
  select * into prior from private.operation_receipts where (organization_id,actor_membership_id,operation_key)=(p_org,actor,p_key);
  if found then
    if prior.command_type<>'demo.command' or prior.request_hash<>request_hash then
      raise sqlstate 'PT409' using message='Request key already used';
    end if;
    return prior.response_snapshot;
  end if;
  select coalesce((select buffer_days from private.demo_settings where organization_id=p_org),2) into reserve_buffer;
  target:=nullif(p_input->>'id','')::uuid;
  requested_unit:=nullif(p_input->>'equipment_id','')::uuid;
  product:=nullif(p_input->>'product_id','')::uuid;

  if p_action='settings' then
    if not private.workspace_is_admin(p_org,actor) then raise exception 'Administrator access required' using errcode='42501'; end if;
    select array_agg(distinct value::integer order by value::integer desc) into offsets
      from jsonb_array_elements_text(p_input->'reminder_days');
    insert into private.demo_settings(organization_id,buffer_days,reminder_days)
    values(p_org,(p_input->>'buffer_days')::integer,offsets)
    on conflict (organization_id) do update set buffer_days=excluded.buffer_days,reminder_days=excluded.reminder_days;
    for rid in select a.id from private.demonstrations a where a.organization_id=p_org and a.status not in ('Returned','Cancelled','Rejected')
    loop
      perform private.demo_reconcile_tasks(p_org,rid);
    end loop;
    result:=jsonb_build_object('saved',true);
  elsif p_action='save_unit' then
    if not private.demo_manager(p_org,actor) then raise exception 'Fleet management access required' using errcode='42501'; end if;
    if not exists(select 1 from private.sales_field_records p join public.resources r using(organization_id,id)
      where (p.organization_id,p.id)=(p_org,product) and p.kind='product' and r.archived_at is null) then
      raise exception 'Choose an active product model' using errcode='22023';
    end if;
    condition:=p_input->>'equipment_condition';
    location:=private.demo_text(p_input->>'base_location',200);
    fleet_status:=coalesce(p_input->>'availability_status','Available');
    custodian:=nullif(p_input->>'responsible_employee_id','')::uuid;
    if condition is null or fleet_status not in ('Available','Under Maintenance','Retired')
      or (fleet_status='Available' and not private.demo_ready(condition)) then
      raise exception 'Choose a valid fleet status and equipment condition' using errcode='22023';
    end if;
    if custodian is not null and not private.demo_member_enabled(p_org,custodian) then
      raise exception 'Choose an active team member with demonstration access' using errcode='22023';
    end if;
    if target is null then
      insert into private.demo_equipment(organization_id,equipment_id,product_id,serial_number,base_location,current_location,availability_status,
        equipment_condition,responsible_employee_id,accessories_checklist,last_calibration_date)
      values(p_org,private.demo_text(p_input->>'asset_code',80),product,private.demo_text(p_input->>'serial_number',120),location,location,
        fleet_status,condition,custodian,private.demo_text(p_input->>'accessories_checklist',3000,false),nullif(p_input->>'last_calibration_date','')::date) returning * into u;
    else
      select * into u from private.demo_equipment where (organization_id,id)=(p_org,target) for update;
      if not found then raise exception 'Fleet unit unavailable' using errcode='42501'; end if;
      if u.version is distinct from (p_input->>'version')::integer then raise sqlstate 'PT409' using message='Fleet unit changed. Refresh and retry.'; end if;
      if u.availability_status in ('In Transit','At Customer Site') then
        raise sqlstate 'PT409' using message='Complete the open return inspection before editing fleet custody.';
      end if;
      if fleet_status<>'Available' and exists(select 1 from private.demonstrations a where (a.organization_id,a.equipment_id)=(p_org,target)
        and a.status in ('Approved','Scheduled','Dispatched','Demonstration In Progress','Completed','Return Pending')) then
        raise sqlstate 'PT409' using message='Resolve bookings on this unit before retiring it or placing it under maintenance.';
      end if;
      update private.demo_equipment set equipment_id=private.demo_text(p_input->>'asset_code',80),product_id=product,
        serial_number=private.demo_text(p_input->>'serial_number',120),base_location=location,current_location=location,
        availability_status=fleet_status,equipment_condition=condition,responsible_employee_id=custodian,
        accessories_checklist=private.demo_text(p_input->>'accessories_checklist',3000,false),
        last_calibration_date=nullif(p_input->>'last_calibration_date','')::date,version=version+1
      where (organization_id,id)=(p_org,target) returning * into u;
    end if;
    result:=jsonb_build_object('id',u.id,'version',u.version);
    event_details:=jsonb_build_object('unit',u.id,'version',u.version);
    target:=null;
  elsif p_action='request' then
    if not private.intake_actor_can(p_org,actor,'demo.create') then raise exception 'Demo request access required' using errcode='42501'; end if;
    customer:=nullif(p_input->>'customer_id','')::uuid;
    site:=nullif(p_input->>'site_id','')::uuid;
    lead:=nullif(p_input->>'related_lead_id','')::uuid;
    sales:=coalesce(nullif(p_input->>'responsible_salesperson_id','')::uuid,actor);
    service:=nullif(p_input->>'responsible_service_engineer_id','')::uuid;
    starts:=nullif(p_input->>'requested_start_date','')::date;
    duration:=(p_input->>'expected_duration_days')::integer;
    notes:=private.demo_text(p_input->>'purpose',500);
    if length(notes)<3 or starts is null or not isfinite(starts) or duration is null or duration not between 1 and 365
      or starts<today-365 or starts>today+730 then raise exception 'Choose a valid start date, duration and purpose' using errcode='22023'; end if;
    if customer is null or not private.customer_visible(p_org,actor,customer)
      or site is not null and not exists(select 1 from private.sales_field_records s join public.resources r using(organization_id,id)
        where (s.organization_id,s.id,s.kind,s.account_id)=(p_org,site,'site',customer) and r.archived_at is null)
      or lead is not null and (not private.lead_visible(p_org,actor,lead) or not exists(
        select 1 from public.leads l where (l.organization_id,l.id)=(p_org,lead) and (l.account_id=customer or l.account_id is null)))
    then raise exception 'Customer, site or lead unavailable' using errcode='42501'; end if;
    if not private.demo_member_enabled(p_org,sales) or (sales<>actor and not private.demo_manager(p_org,actor,sales))
      or service is not null and (not private.demo_service_enabled(p_org,service) or not private.intake_actor_can(p_org,service,'demo.update'))
    then raise exception 'Choose authorized active team members' using errcode='42501'; end if;
    if not exists(select 1 from private.sales_field_records p join public.resources r using(organization_id,id)
      where (p.organization_id,p.id,p.kind)=(p_org,product,'product') and r.archived_at is null)
    then raise exception 'Choose an active product model' using errcode='22023'; end if;
    if requested_unit is not null then
      perform private.demo_assert_slot(p_org,actor,product,requested_unit,starts,starts+duration,reserve_buffer,null);
    end if;
    insert into private.demo_sequences(organization_id,demo_year,last_number) values(p_org,extract(year from today)::int,1)
    on conflict (organization_id,demo_year) do update set last_number=private.demo_sequences.last_number+1
    returning last_number into seq;
    insert into public.resources(organization_id,resource_type,owner_membership_id) values(p_org,'demo',sales) returning id into target;
    insert into private.demonstrations(organization_id,id,demo_code,customer_id,site_id,related_lead_id,product_id,equipment_id,
      responsible_salesperson_id,responsible_service_engineer_id,created_by,purpose,requested_start_date,expected_duration_days,expected_return_date,buffer_days)
    values(p_org,target,'DEMO-'||extract(year from today)::text||'-'||lpad(seq::text,greatest(length(seq::text),3),'0'),
      customer,site,lead,product,requested_unit,sales,service,actor,notes,starts,duration,starts+duration,reserve_buffer) returning * into d;
    next_status:='Requested';
  else
    select * into d from private.demonstrations a where (a.organization_id,a.id)=(p_org,target) and private.demo_visible(p_org,actor,a) for update;
    if not found then raise exception 'Demonstration unavailable' using errcode='42501'; end if;
    if d.version is distinct from (p_input->>'version')::integer then raise sqlstate 'PT409' using message='Demonstration changed. Refresh and retry.'; end if;
    old_status:=d.status;
    next_status:=d.status;
    manager:=private.demo_manager(p_org,actor,d.responsible_salesperson_id);
    seller:=actor in (d.created_by,d.responsible_salesperson_id) or manager;
    engineer:=coalesce(actor=d.responsible_service_engineer_id,false) and private.demo_service_enabled(p_org,actor) or manager;
    if p_action='submit' and d.status='Requested' and seller then
      if d.equipment_id is not null then
        perform private.demo_assert_slot(p_org,actor,d.product_id,d.equipment_id,d.requested_start_date,d.expected_return_date,reserve_buffer,d.id);
      end if;
      next_status:='Approval Pending';
    elsif p_action in ('approve','reject') and d.status='Approval Pending' and manager
        and actor not in (d.created_by,d.responsible_salesperson_id) then
      if p_action='approve' then
        requested_unit:=coalesce(requested_unit,d.equipment_id);
        perform private.demo_assert_slot(p_org,actor,d.product_id,requested_unit,d.requested_start_date,d.expected_return_date,reserve_buffer,d.id);
        d.equipment_id:=requested_unit;
        d.buffer_days:=reserve_buffer;
        next_status:='Approved';
      else
        d.reason:=private.demo_text(p_input->>'reason',500);
        next_status:='Rejected';
      end if;
    elsif p_action='reassign_unit' and d.status in ('Approved','Scheduled') and manager then
      perform private.demo_assert_slot(p_org,actor,d.product_id,requested_unit,d.requested_start_date,d.expected_return_date,d.buffer_days,d.id);
      d.equipment_id:=requested_unit;
    elsif p_action='schedule' and d.status='Approved' and (seller or engineer) then
      perform private.demo_assert_slot(p_org,actor,d.product_id,d.equipment_id,d.requested_start_date,d.expected_return_date,d.buffer_days,d.id);
      next_status:='Scheduled';
    elsif p_action='dispatch' and d.status='Scheduled' and (seller or engineer) then
      starts:=nullif(p_input->>'dispatch_date','')::date;
      if starts is null or not isfinite(starts) or starts>today or starts>d.expected_return_date then
        raise exception 'Enter a valid dispatch date on or before the return deadline' using errcode='22023';
      end if;
      perform private.demo_assert_slot(p_org,actor,d.product_id,d.equipment_id,least(starts,d.requested_start_date),
        d.expected_return_date,d.buffer_days,d.id,true);
      d.dispatch_date:=starts;
      d.courier_or_vehicle_details:=private.demo_text(p_input->>'courier_or_vehicle_details',500);
      update private.demo_equipment set availability_status='In Transit',current_location='In transit',
        responsible_employee_id=coalesce(d.responsible_service_engineer_id,d.responsible_salesperson_id),version=version+1
      where (organization_id,id)=(p_org,d.equipment_id);
      next_status:='Dispatched';
    elsif p_action='start' and d.status='Dispatched' and engineer then
      starts:=nullif(p_input->>'actual_start_date','')::date;
      if starts is null or not isfinite(starts) or starts<d.dispatch_date or starts>today then
        raise exception 'Enter an actual start date between dispatch and today' using errcode='22023';
      end if;
      returns_on:=starts+d.expected_duration_days;
      perform private.demo_assert_slot(p_org,actor,d.product_id,d.equipment_id,starts,returns_on,d.buffer_days,d.id,true);
      d.actual_start_date:=starts;
      d.expected_return_date:=returns_on;
      d.technical_feedback:=private.demo_text(p_input->>'technical_feedback',3000,false);
      select a.name into location from public.accounts a where (a.organization_id,a.id)=(p_org,d.customer_id);
      update private.demo_equipment set availability_status='At Customer Site',current_location=left('At Hospital: '||location,300),version=version+1
      where (organization_id,id)=(p_org,d.equipment_id);
      next_status:='Demonstration In Progress';
    elsif p_action='customer_feedback' and d.status in ('Demonstration In Progress','Completed','Return Pending') and seller then
      d.customer_feedback:=private.demo_text(p_input->>'customer_feedback',3000);
      d.ease_of_use_rating:=nullif(p_input->>'ease_of_use_rating','')::smallint;
      d.expected_order_probability:=nullif(p_input->>'expected_order_probability','')::smallint;
      d.estimated_order_quantity:=nullif(p_input->>'estimated_order_quantity','')::integer;
      d.estimated_order_date:=nullif(p_input->>'estimated_order_date','')::date;
      perform private.demo_update_lead(p_org,actor,d);
    elsif p_action='technical_feedback' and d.status in ('Dispatched','Demonstration In Progress','Completed','Return Pending') and engineer then
      d.technical_feedback:=private.demo_text(p_input->>'technical_feedback',3000);
      d.site_compatibility:=private.demo_text(p_input->>'site_compatibility',1000,false);
      d.accessories_used:=private.demo_text(p_input->>'accessories_used',1000,false);
    elsif p_action='complete' and d.status='Demonstration In Progress' and (seller or engineer) then
      next_status:='Completed';
    elsif p_action='queue_return' and d.status='Completed' and (seller or engineer) then
      next_status:='Return Pending';
    elsif p_action='return' and d.status='Return Pending' and engineer then
      starts:=nullif(p_input->>'actual_return_date','')::date;
      condition:=p_input->>'return_condition';
      if starts is null or not isfinite(starts) or starts<coalesce(d.actual_start_date,d.dispatch_date) or starts>today
        or condition is null or condition not in ('Excellent / Ready','Good / Minor Wear','Needs Calibration','Damaged / Repair Required') then
        raise exception 'Enter the inspection condition and a valid return date' using errcode='22023';
      end if;
      d.actual_return_date:=starts;
      d.return_condition:=condition;
      d.missing_or_damaged_accessories:=private.demo_text(p_input->>'missing_or_damaged_accessories',3000,false);
      update private.demo_equipment set availability_status=case when private.demo_ready(condition) then 'Available' else 'Under Maintenance' end,
        current_location=base_location,equipment_condition=condition,responsible_employee_id=null,version=version+1
      where (organization_id,id)=(p_org,d.equipment_id);
      update private.demo_extension_requests set status='Cancelled',decided_at=now(),decided_by=actor,decision_reason='Unit returned'
        where (organization_id,demo_id)=(p_org,d.id) and status='Pending';
      next_status:='Returned';
    elsif p_action='cancel' and d.status in ('Requested','Approval Pending','Approved','Scheduled') and seller then
      d.reason:=private.demo_text(p_input->>'reason',500);
      next_status:='Cancelled';
    elsif p_action='request_extension' and d.status in ('Demonstration In Progress','Return Pending') and seller then
      returns_on:=nullif(p_input->>'requested_return_date','')::date;
      notes:=private.demo_text(p_input->>'justification',1000);
      if returns_on is null or not isfinite(returns_on) or returns_on<=d.expected_return_date or returns_on-d.expected_return_date>365
        or length(notes)<3 then raise exception 'Enter a later return date and a justification' using errcode='22023'; end if;
      perform private.demo_assert_slot(p_org,actor,d.product_id,d.equipment_id,coalesce(d.actual_start_date,d.requested_start_date),
        returns_on,d.buffer_days,d.id);
      insert into private.demo_extension_requests(organization_id,demo_id,previous_return_date,requested_return_date,justification,requested_by)
      values(p_org,d.id,d.expected_return_date,returns_on,notes,actor) returning * into extension;
      event_details:=jsonb_build_object('extension',extension.id,'proposed_return',returns_on);
    elsif p_action in ('approve_extension','reject_extension') and d.status in ('Demonstration In Progress','Return Pending') and manager then
      select * into extension from private.demo_extension_requests e where (e.organization_id,e.demo_id,e.id)=(p_org,d.id,
        nullif(p_input->>'extension_id','')::uuid) and e.status='Pending' for update;
      if not found or actor in (extension.requested_by,d.responsible_salesperson_id) then
        raise exception 'An independent manager must decide the pending extension' using errcode='42501';
      end if;
      if p_action='approve_extension' then
        returns_on:=extension.requested_return_date;
        perform private.demo_assert_slot(p_org,actor,d.product_id,d.equipment_id,coalesce(d.actual_start_date,d.requested_start_date),
          returns_on,d.buffer_days,d.id);
        d.expected_return_date:=returns_on;
      else
        notes:=private.demo_text(p_input->>'reason',500);
        if length(notes)<3 then raise exception 'Enter an extension rejection reason' using errcode='22023'; end if;
      end if;
      update private.demo_extension_requests set status=case when p_action='approve_extension' then 'Approved' else 'Rejected' end,
        decided_by=actor,decided_at=now(),decision_reason=notes where (organization_id,id)=(p_org,extension.id);
      event_details:=jsonb_build_object('extension',extension.id,'previous_return',extension.previous_return_date,
        'proposed_return',extension.requested_return_date,'reason',notes);
    else
      raise exception 'This action is unavailable for your role or the current demonstration status' using errcode='42501';
    end if;

    if next_status in ('Cancelled','Rejected') and length(d.reason)<3 then
      raise exception 'Enter a reason for closing the request' using errcode='22023';
    end if;
    update private.demonstrations set status=next_status,equipment_id=d.equipment_id,buffer_days=d.buffer_days,
      expected_return_date=d.expected_return_date,dispatch_date=d.dispatch_date,courier_or_vehicle_details=d.courier_or_vehicle_details,
      actual_start_date=d.actual_start_date,actual_return_date=d.actual_return_date,customer_feedback=d.customer_feedback,
      ease_of_use_rating=d.ease_of_use_rating,technical_feedback=d.technical_feedback,site_compatibility=d.site_compatibility,
      accessories_used=d.accessories_used,expected_order_probability=d.expected_order_probability,estimated_order_quantity=d.estimated_order_quantity,
      estimated_order_date=d.estimated_order_date,return_condition=d.return_condition,
      missing_or_damaged_accessories=d.missing_or_damaged_accessories,reason=d.reason,version=version+1
    where (organization_id,id)=(p_org,d.id) returning * into d;
  end if;

  if d.id is not null then
    insert into private.demo_events(organization_id,demo_id,version,actor_id,event_type,from_status,to_status,details)
    values(p_org,d.id,d.version,actor,p_action,old_status,next_status,
      event_details||jsonb_strip_nulls(jsonb_build_object('reason',d.reason,'equipment_id',d.equipment_id,'return_due',d.expected_return_date)));
    perform private.demo_reconcile_tasks(p_org,d.id);
    result:=private.demo_record_json(p_org,actor,d);
    event_details:=jsonb_build_object('version',d.version,'from_status',old_status,'to_status',next_status);
  end if;
  insert into private.audit_events(organization_id,actor_membership_id,resource_id,action,request_id,redacted_details)
    values(p_org,actor,target,'demo.'||p_action,p_key,event_details);
  insert into private.operation_receipts(organization_id,actor_membership_id,operation_key,command_type,request_hash,response_snapshot)
    values(p_org,actor,p_key,'demo.command',request_hash,result);
  return result;
exception
  when exclusion_violation then
    raise sqlstate 'PT409' using message='The unit was booked simultaneously. Refresh availability and choose another serial.';
  when unique_violation then
    raise sqlstate 'PT409' using message=case when p_action='save_unit' then 'An asset code or serial number already exists.'
      when p_action='request_extension' then 'An extension is already pending.' else 'A conflicting update was saved. Refresh and retry.' end;
  when foreign_key_violation then
    raise sqlstate 'PT409' using message='The selected unit already has booking history or a linked record has changed. Refresh and retry.';
end $$;


-- Keep permissions for every other file parent unchanged.
alter function private.file_parent_allowed(uuid,uuid,text,uuid,uuid,text,boolean) rename to file_parent_allowed_before_demo;
create function private.file_parent_allowed(p_org uuid,p_parent uuid,p_type text,p_owner uuid,p_actor uuid,p_purpose text,p_download boolean)
returns boolean language sql stable set search_path=pg_catalog as $$
  select case when p_type='demo' then p_purpose='business_document'
    and (auth.jwt()->>'role'='service_role' or private.demo_actor(p_org)=p_actor)
    and exists(select 1 from private.demonstrations d where (d.organization_id,d.id)=(p_org,p_parent)
      and private.demo_visible(p_org,p_actor,d)
      and (p_download or private.intake_actor_can(p_org,p_actor,'demo.update') and d.status not in ('Cancelled','Rejected')))
  else private.file_parent_allowed_before_demo(p_org,p_parent,p_type,p_owner,p_actor,p_purpose,p_download) end
$$;

create function private.demo_record_files(p_org uuid,p_resource uuid,p_offset integer)
returns table(id uuid,file_name text,created_at timestamptz,status text)
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid:=private.demo_actor(p_org);
begin
  if actor is null or p_offset is null or p_offset<0 or not exists(
    select 1 from private.demonstrations d where (d.organization_id,d.id)=(p_org,p_resource) and private.demo_visible(p_org,actor,d)
  ) then raise exception 'Attachments unavailable' using errcode='42501'; end if;
  return query select s.id,s.original_name,s.created_at,case
      when o.format_validated_at is not null or o.verdict='clean' then 'Available'
      when o.verdict='rejected' then 'Rejected'
      when s.expires_at<=now() then 'Expired'
      when o.stored_at is not null then 'Upload incomplete'
      else 'Pending upload' end
  from private.file_upload_stages s left join private.file_upload_objects o on o.stage_id=s.id
  where (s.organization_id,s.parent_resource_id)=(p_org,p_resource) and s.purpose='business_document'
    and (o.format_validated_at is not null or o.verdict='clean' or s.uploader_membership_id=actor)
  order by s.created_at desc,s.id offset p_offset limit 25;
end $$;

create function public.demo_workspace(p_org uuid,p_demo uuid default null,p_customer uuid default null,p_lead uuid default null)
returns jsonb language sql stable security invoker set search_path=pg_catalog as $$
  select private.demo_workspace(p_org,p_demo,p_customer,p_lead)
$$;
create function public.demo_availability(p_org uuid,p_product uuid,p_from date,p_through date,p_demo uuid default null)
returns jsonb language sql stable security invoker set search_path=pg_catalog as $$
  select private.demo_availability(p_org,p_product,p_from,p_through,p_demo)
$$;
create function public.demo_command(p_org uuid,p_action text,p_key uuid,p_input jsonb)
returns jsonb language sql security invoker set search_path=pg_catalog as $$
  select private.demo_command(p_org,p_action,p_key,p_input)
$$;
create function public.demo_record_files(p_org uuid,p_resource uuid,p_offset integer)
returns table(id uuid,file_name text,created_at timestamptz,status text)
language sql stable security invoker set search_path=pg_catalog as $$
  select * from private.demo_record_files(p_org,p_resource,p_offset)
$$;

create function private.demo_set_service_access(p_org uuid,p_member uuid,p_enabled boolean) returns void
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=private.staff_admin_actor(p_org,'staff.directory.read'); changed integer;
begin
  if actor is null or not private.workspace_is_admin(p_org,actor) or not exists(
    select 1 from auth.sessions s where s.id=nullif(auth.jwt()->>'session_id','')::uuid and s.user_id=auth.uid()
      and (s.not_after is null or s.not_after>now())) then
    raise exception 'Administrator access required' using errcode='42501';
  end if;
  if p_enabled is null or not exists(select 1 from public.memberships m
      where (m.organization_id,m.id)=(p_org,p_member)) or private.workspace_is_admin(p_org,p_member)
    or p_enabled and not (private.demo_member_enabled(p_org,p_member) and private.intake_actor_can(p_org,p_member,'demo.update')) then
    raise exception 'Choose a standard user with active Demonstrations access' using errcode='22023';
  end if;
  if p_enabled then
    insert into private.demo_service_grants(organization_id,membership_id) values(p_org,p_member) on conflict do nothing;
  else
    delete from private.demo_service_grants where (organization_id,membership_id)=(p_org,p_member);
  end if;
  get diagnostics changed=row_count;
  if changed>0 then
    insert into private.audit_events(organization_id,actor_membership_id,action,request_id,redacted_details)
      values(p_org,actor,'demo.service.access',gen_random_uuid(),jsonb_build_object('membership',p_member,'enabled',p_enabled));
  end if;
end $$;
create function public.demo_set_service_access(p_org uuid,p_member uuid,p_enabled boolean)
returns void language sql security invoker set search_path=pg_catalog as $$
  select private.demo_set_service_access(p_org,p_member,p_enabled)
$$;

alter function private.workspace_user_directory(uuid) rename to workspace_user_directory_before_demo;
create function private.workspace_user_directory(p_org uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
  select coalesce(jsonb_agg(user_row||jsonb_build_object('demo_service',private.demo_service_enabled(p_org,(user_row->>'id')::uuid))
    order by position),'[]') from jsonb_array_elements(private.workspace_user_directory_before_demo(p_org)) with ordinality d(user_row,position)
$$;
revoke all on function private.workspace_user_directory(uuid),private.workspace_user_directory_before_demo(uuid) from public,anon,authenticated,service_role;
grant execute on function private.workspace_user_directory(uuid) to authenticated;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('private','public') and p.proname like 'demo\_%' escape '\'
  loop execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature); end loop;
end $$;
revoke all on function private.file_parent_allowed(uuid,uuid,text,uuid,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function
  private.demo_workspace(uuid,uuid,uuid,uuid),public.demo_workspace(uuid,uuid,uuid,uuid),
  private.demo_availability(uuid,uuid,date,date,uuid),public.demo_availability(uuid,uuid,date,date,uuid),
  private.demo_command(uuid,text,uuid,jsonb),public.demo_command(uuid,text,uuid,jsonb),
  private.demo_record_files(uuid,uuid,integer),public.demo_record_files(uuid,uuid,integer),
  private.demo_set_service_access(uuid,uuid,boolean),public.demo_set_service_access(uuid,uuid,boolean) to authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('avi-demo-returns','*/15 * * * *','select private.demo_reconcile_all();');
  end if;
end $$;
