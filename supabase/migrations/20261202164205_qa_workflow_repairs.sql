-- Additive workflow repairs. Recover with a forward migration; preserve existing records and audit history.
create function private.workspace_is_manager(p_org uuid,p_member uuid) returns boolean
language sql stable set search_path=pg_catalog as $$
 select exists(select 1 from public.member_roles mr join public.roles r on (r.organization_id,r.id)=(mr.organization_id,mr.role_id)
 where (mr.organization_id,mr.membership_id)=(p_org,p_member) and starts_with(r.code,'workspace_manager_')
 and mr.effective_from<=now() and (mr.effective_to is null or mr.effective_to>now()))
$$;
revoke all on function private.workspace_is_manager(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function private.lead_visible(p_org uuid,p_actor uuid,p_id uuid) returns boolean
language sql stable security invoker set search_path=pg_catalog as $$
 select p_actor is not null and exists(select 1 from public.resources r
 left join public.leads l on (l.organization_id,l.id)=(r.organization_id,r.id)
 where (r.organization_id,r.id)=(p_org,p_id) and r.resource_type='lead' and r.archived_at is null
 and (p_actor in (r.owner_membership_id,l.created_by) or private.intake_actor_can(p_org,p_actor,'lead.manage')
 or (private.workspace_is_manager(p_org,p_actor) and exists(select 1 from private.lead_team(p_org,p_actor) t
 where t.member_id in (r.owner_membership_id,l.created_by)))))
$$;

alter function private.workspace_user_directory(uuid) rename to workspace_user_directory_before_qa;
create function private.workspace_user_directory(p_org uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(x||jsonb_build_object('role',case when x->>'admin'='true' then 'admin'
   when private.workspace_is_manager(p_org,(x->>'id')::uuid) then 'manager' else 'user' end,
   'reporting_manager',(select r.manager_id from private.reporting_lines r
      where (r.organization_id,r.member_id)=(p_org,(x->>'id')::uuid))) order by n),'[]')
 from jsonb_array_elements(private.workspace_user_directory_before_qa(p_org)) with ordinality d(x,n)
$$;
revoke all on function private.workspace_user_directory(uuid),private.workspace_user_directory_before_qa(uuid) from public,anon,authenticated,service_role;
grant execute on function private.workspace_user_directory(uuid) to authenticated;

do $migration$
declare source text:=pg_get_functiondef('private.admin_workspace_staff(uuid,uuid,text,uuid,uuid,jsonb)'::regprocedure);
  anchor text:=$anchor$'workspace_'||request_id::text,'User module access'$anchor$;
begin
  if position(anchor in source)=0 then raise exception 'Unexpected staff command';end if;
  execute replace(source,anchor,$fix$case when p_input->>'role'='manager' then 'workspace_manager_' else 'workspace_' end||request_id::text,
    case when p_input->>'role'='manager' then 'Manager module access' else 'User module access' end$fix$);
end $migration$;

create function private.default_customer_departments() returns table(name text)
language sql immutable set search_path=pg_catalog as $$
 values ('NICU'),('PICU'),('ICU'),('Pediatrics'),('Biomedical Engineering'),('Procurement'),('Administration'),('Sales & Distribution'),('Management')
$$;
revoke all on function private.default_customer_departments() from public,anon,authenticated,service_role;
create or replace function private.customer_contact_choices(p_org uuid,p_actor uuid,p_search text) returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'departments',(
   select jsonb_agg(jsonb_build_object('key',key,'name',name) order by name) from (
     select lower(name) key,name from private.default_customer_departments()
     where not exists(select 1 from private.customer_departments d
       where (d.organization_id,d.account_id,d.normalized_name)=(p_org,a.id,lower(name)))
     union all select d.normalized_name,d.name from private.customer_departments d
     where (d.organization_id,d.account_id)=(p_org,a.id)
   ) departments
 )) order by a.name,a.id),'[]'::jsonb)
 from (
   select a.id,a.name from public.accounts a left join private.customer_master m on (m.organization_id,m.account_id)=(a.organization_id,a.id)
   where a.organization_id=p_org and private.customer_visible(p_org,p_actor,a.id)
    and coalesce(m.details->>'status','Active')<>'Inactive'
    and (p_search='' or strpos(lower(concat_ws(' ',a.name,m.details->>'city',m.details->>'state')),p_search)>0)
   order by a.name,a.id
 ) a
$$;

do $migration$
declare source text:=pg_get_functiondef('private.command_customer_master(uuid,text,uuid,jsonb)'::regprocedure);
 anchor text:='if selected_department is not null and not exists';
begin
 if position(anchor in source)=0 then raise exception 'Unexpected contact command';end if;
 execute replace(source,anchor,$fix$
     if selected_department is not null then
       insert into private.customer_departments(organization_id,account_id,name)
       select p_org,selected_account,name from private.default_customer_departments() where lower(name)=selected_department
       on conflict do nothing;
     end if;
     if selected_department is not null and not exists$fix$);
end $migration$;

-- Keep both date-only boundaries and actual chronological punch validation.
do $migration$
declare source text:=pg_get_functiondef('private.field_command(uuid,text,text,uuid,jsonb)'::regprocedure);
 anchor text:='selected_day>day_today or selected_day<day_today-366 or reason is null';
begin
 if position(anchor in source)=0 then raise exception 'Unexpected field correction command';end if;
 execute replace(source,anchor,$fix$not isfinite(selected_day) or selected_day>day_today
      or length(coalesce(reason,'')) not between 3 and 1000 or (start_time is not null and end_time is not null and end_time<=start_time)$fix$);
end $migration$;

create function private.default_expense_rules() returns jsonb
language sql immutable set search_path=pg_catalog as $$
 select jsonb_agg(jsonb_build_object('category',category,'grade','*','geography','*','travel_type',vehicle,
  'calculation',calculation,'rate',rate,'cap',null,'receipt_threshold',case when category in ('HOTEL','AIRFARE') then '0.00'
    when category in ('AUTO','FOOD') then '200.00' else null end,
  'partial_day','none','tax_included',false,'prepayment_allowed',false,'travel_approval_required',false,'exception_allowed',false))
 from (
  select item->>'code' category,'*' vehicle,'actual' calculation,null::text rate
  from jsonb_array_elements(private.expense_categories(null)) item where item->>'code'<>'MILEAGE'
  union all values ('MILEAGE','TWO_WHEELER','mileage','4.50'),('MILEAGE','FOUR_WHEELER','mileage','10.00')
 ) r
$$;
revoke all on function private.default_expense_rules() from public,anon,authenticated,service_role;

insert into private.operating_policy_versions(organization_id,section,revision,effective_on,settings,published_by)
select o.id,'expense',coalesce((select max(v.revision) from private.operating_policy_versions v
 where v.organization_id=o.id and v.section='expense'),0)+1,date '2026-01-01',
 jsonb_build_object('rules',private.default_expense_rules(),'categories',(
  select jsonb_agg(case when item->>'code'='DAILY_ALLOWANCE' then item||'{"calculation":"actual"}' else item end)
  from jsonb_array_elements(private.expense_categories(null)) item),'routes','[]'::jsonb),a.id
from public.organizations o cross join lateral (
 select m.id from public.memberships m where m.organization_id=o.id and m.status='Active' and private.workspace_is_admin(o.id,m.id)
 order by m.id limit 1) a
where not exists(select 1 from private.operating_policy_versions v where v.organization_id=o.id and v.section='expense');

do $migration$
declare source text; anchor text:=$anchor$    if v_rule is null then raise exception 'No effective policy matches expense line %'$anchor$;
begin
 select pg_get_functiondef(p.oid) into strict source from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='private' and p.prosrc like '%No effective policy matches expense line %'
 and p.proname not like '%qa%';
 if position(anchor in source)=0 then raise exception 'Unexpected expense policy evaluator';end if;
 execute replace(source,anchor,$fix$    if v_rule is null and v_day>=date '2026-01-01' then
      select value into v_rule from jsonb_array_elements(private.default_expense_rules())
      where value->>'category'=v_line->>'category'
        and (value->>'travel_type'='*' or value->>'travel_type'=v_line->>'vehicle');
    end if;
    if v_rule is null then raise exception 'No effective policy matches expense line %'$fix$);
end $migration$;

-- Read choices through the same authorization predicates as the write commands.
create or replace function private.read_sales_field(p_org uuid,p_kind text,p_offset integer) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare result jsonb; actor uuid;
begin
 if p_kind in ('equipment','quotation','financial_reference','target') then
  raise exception 'This workspace has been retired or replaced' using errcode='42501';
 end if;
 result:=private.read_sales_field_pre_catalogue(p_org,p_kind,p_offset);
 if p_kind='site' then
  actor:=private.staff_admin_actor(p_org,'site.read');
  result:=jsonb_set(result,'{parents}',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'title',a.name,'kind','account') order by a.name,a.id),'[]')
  from public.accounts a left join private.customer_master m on (m.organization_id,m.account_id)=(a.organization_id,a.id)
  where a.organization_id=p_org and private.customer_visible(p_org,actor,a.id)
   and coalesce(m.details->>'status','Active')<>'Inactive'));
 end if;
 return result;
end $$;

do $migration$
declare source text:=pg_get_functiondef('private.field_reference_data_pre_catalogue(uuid,text,uuid,text)'::regprocedure);
 anchor text:='and (coalesce(p_search';
begin
 if position(anchor in source)=0 then raise exception 'Unexpected field lookup';end if;
 execute replace(source,anchor,$fix$and (a.id=p_account or coalesce(m.details->>'status','Active')<>'Inactive')
        and (coalesce(p_search$fix$);
end $migration$;

do $migration$
declare source text:=pg_get_functiondef('private.expense_entry_options(uuid,text,text,date,text,text,text,uuid)'::regprocedure);
 anchor text:=$anchor$return (select jsonb_build_object('rate',value->'rate','calculation',value->>'calculation')$anchor$;
 fallback text:=$anchor$desc limit 1);$anchor$;
begin
 if position(anchor in source)=0 or position(fallback in source)=0 then raise exception 'Unexpected expense rate lookup';end if;
 source:=replace(source,anchor,$fix$return coalesce((select jsonb_build_object('rate',value->'rate','calculation',value->>'calculation')$fix$);
 execute replace(source,fallback,$fix$desc limit 1),
     (select jsonb_build_object('rate',value->'rate','calculation',value->>'calculation')
      from jsonb_array_elements(private.default_expense_rules())
      where p_date>=date '2026-01-01' and value->>'category'=upper(p_category)
        and value->>'travel_type'=upper(p_vehicle) and value->>'calculation'='mileage'
        and not exists(select 1 from jsonb_array_elements(policy.settings->'categories') c
          where c->>'code'=upper(p_category) and c->>'active'='false')));$fix$);
end $migration$;

-- Reserved units keep their exclusion constraint. A rep may start an unstaffed demo.
do $migration$
declare source text:=pg_get_functiondef('private.demo_command(uuid,text,uuid,jsonb)'::regprocedure);
 anchor text:=$anchor$p_action='start' and d.status='Dispatched' and engineer$anchor$;
begin
 if position(anchor in source)=0 then raise exception 'Unexpected demo command';end if;
 execute replace(source,anchor,$fix$p_action='start' and d.status='Dispatched' and
       (engineer or (seller and d.responsible_service_engineer_id is null))$fix$);
end $migration$;

create function private.field_review_map(p_org uuid,p_day date,p_member uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid:=private.field_actor(p_org,'visit.read');
begin
 if actor is null or not (private.workspace_is_admin(p_org,actor) or private.workspace_is_manager(p_org,actor))
  or p_day is null or not isfinite(p_day) or p_member is not null and not private.field_team(p_org,actor,p_member) then
   raise exception 'Visit map access denied' using errcode='42501';
 end if;
 return (select coalesce(jsonb_agg(to_jsonb(x) order by x.planned_at),'[]') from (
   select r.id,a.name,r.planned_at,g.latitude lat,g.longitude lon,
     coalesce(nullif(s.details->>'latitude',''),m.details->>'latitude') hospital_lat,
     coalesce(nullif(s.details->>'longitude',''),m.details->>'longitude') hospital_lon
   from private.employee_gps_evidence g join private.sales_field_records r
     on (r.organization_id,r.id)=(g.organization_id,g.record_id)
   join public.resources e on (e.organization_id,e.id)=(r.organization_id,r.id) and e.archived_at is null
   left join private.sales_field_records s on (s.organization_id,s.id)=(r.organization_id,r.parent_id) and s.kind='site'
   join public.accounts a on (a.organization_id,a.id)=(r.organization_id,coalesce(r.account_id,s.parent_id))
   left join private.customer_master m on (m.organization_id,m.account_id)=(a.organization_id,a.id)
   where r.organization_id=p_org and r.kind='visit' and g.event_kind='start' and g.expires_at>now()
     and r.planned_at>=p_day::timestamp at time zone 'Asia/Kolkata'
     and r.planned_at<(p_day+1)::timestamp at time zone 'Asia/Kolkata'
     and (p_member is null or r.owner_id=p_member) and private.field_team(p_org,actor,r.owner_id)
     and private.customer_visible(p_org,actor,a.id)
   order by r.planned_at limit 200
 ) x);
end $$;
create function public.field_review_map(p_org uuid,p_day date,p_member uuid default null) returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$ select private.field_review_map(p_org,p_day,p_member) $$;
revoke all on function private.field_review_map(uuid,date,uuid),public.field_review_map(uuid,date,uuid) from public,anon,authenticated,service_role;
grant execute on function private.field_review_map(uuid,date,uuid),public.field_review_map(uuid,date,uuid) to authenticated;

create function private.workspace_queue_counts(p_org uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
 with scopes as (select private.field_actor(p_org,'task.read') tasks,private.field_actor(p_org,'attendance_session.read') attendance,
  private.expense_actor(p_org) expenses,private.demo_actor(p_org) demo,private.tender_actor(p_org) tender)
 select jsonb_build_object(
 'task',(select count(*) from private.sales_field_records f join public.resources r using(organization_id,id)
  where f.organization_id=p_org and f.owner_id=scopes.tasks and f.kind='task' and r.archived_at is null
  and f.status not in ('Completed','Cancelled')),
 'attendance_session',(select count(*) from private.field_attendance_corrections c where c.organization_id=p_org and c.status='Pending'
  and c.member_id<>scopes.attendance and private.field_team(p_org,scopes.attendance,c.member_id)),
 'expenses',(select count(*) from private.expense_records r where r.organization_id=p_org and r.approver_id=scopes.expenses
  and r.owner_id<>scopes.expenses and r.status in ('Submitted','Manager Approved','Finance Review')),
 'demo',(select count(*) from private.demonstrations d where d.organization_id=p_org
  and scopes.demo<>d.responsible_salesperson_id and private.intake_actor_can(p_org,scopes.demo,'demo.update')
  and private.demo_manager(p_org,scopes.demo,d.responsible_salesperson_id)
  and (d.status='Approval Pending' and scopes.demo<>d.created_by
    or d.status in ('Demonstration In Progress','Return Pending') and exists(
      select 1 from private.demo_extension_requests e where (e.organization_id,e.demo_id)=(p_org,d.id)
        and e.status='Pending' and e.requested_by<>scopes.demo))),
 'tenders',(select count(*) from private.tender_internal_approvals a join private.tenders t
  on (t.organization_id,t.id)=(a.organization_id,a.tender_id)
  join public.resources r on (r.organization_id,r.id)=(t.organization_id,t.id) and r.archived_at is null
  where a.organization_id=p_org and a.status='Pending' and a.requested_by<>scopes.tender
    and private.tender_can_view(p_org,t.id,scopes.tender)
    and private.tender_review_authorized(p_org,r.owner_membership_id,scopes.tender,t.estimate)
    and (a.kind='Participation Approval' or private.tender_has_access(p_org,scopes.tender,'tender.financial'))))
 from scopes
$$;
create function public.workspace_queue_counts(p_org uuid) returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$ select private.workspace_queue_counts(p_org) $$;
revoke all on function private.workspace_queue_counts(uuid),public.workspace_queue_counts(uuid) from public,anon,authenticated,service_role;
grant execute on function private.workspace_queue_counts(uuid),public.workspace_queue_counts(uuid) to authenticated;

do $migration$
declare source text:=pg_get_functiondef('private.field_workspace(uuid,text,jsonb)'::regprocedure);
 anchor text:=$anchor$'rows',rows,$anchor$;
begin
 if position(anchor in source)=0 then raise exception 'Unexpected field dashboard';end if;
 execute replace(source,anchor,$fix$'rows',rows,
    'can_map',p_kind='visit' and (private.workspace_is_admin(p_org,actor) or private.workspace_is_manager(p_org,actor)),$fix$);
end $migration$;

do $migration$
declare source text:=pg_get_functiondef('private.demo_command(uuid,text,uuid,jsonb)'::regprocedure);
 action_anchor text:=$anchor$elsif p_action='reassign_unit'$anchor$;
 dates_anchor text:='expected_return_date=d.expected_return_date,dispatch_date';
begin
 if position(action_anchor in source)=0 or position(dates_anchor in source)=0 then raise exception 'Unexpected demo booking command';end if;
 source:=replace(source,action_anchor,$fix$elsif p_action='edit_booking'
      and (d.status in ('Requested','Approval Pending') and seller or d.status in ('Approved','Scheduled') and manager) then
      starts:=nullif(p_input->>'requested_start_date','')::date;
      duration:=nullif(p_input->>'expected_duration_days','')::integer;
      if starts is null or not isfinite(starts) or starts<today or duration is null or duration not between 1 and 365 then
        raise exception 'Choose a current or future start and a duration up to 365 days' using errcode='22023';
      end if;
      returns_on:=starts+duration;
      if d.equipment_id is not null then
        perform private.demo_assert_slot(p_org,actor,d.product_id,d.equipment_id,starts,returns_on,d.buffer_days,d.id);
      end if;
      event_details:=jsonb_build_object('previous_start',d.requested_start_date,'previous_return',d.expected_return_date,'new_start',starts);
      d.requested_start_date:=starts;
      d.expected_duration_days:=duration;
      d.expected_return_date:=returns_on;
    elsif p_action='reassign_unit'$fix$);
 execute replace(source,dates_anchor,'requested_start_date=d.requested_start_date,expected_duration_days=d.expected_duration_days,
      expected_return_date=d.expected_return_date,dispatch_date');
end $migration$;

-- Keep distributor options available independently of the institution list.
do $migration$
declare source text:=pg_get_functiondef('private.tender_workspace_pre_catalogue(uuid,uuid)'::regprocedure);
 anchor text:='private.customer_visible(org,actor,a.id) order by a.name,a.id limit 500';
begin
 if position(anchor in source)=0 then raise exception 'Unexpected tender customer lookup';end if;
 execute replace(source,anchor,$fix$private.customer_visible(org,actor,a.id)
       and coalesce(m.details->>'status','Active')<>'Inactive' order by a.name,a.id$fix$);
end $migration$;

-- A PO can cover fewer units than the award, but it cannot rewrite the award or existing dispatch.
do $migration$
declare source text:=pg_get_functiondef('private.execute_tender_command(uuid,text,jsonb,uuid,uuid,integer)'::regprocedure);
 anchor text:=$anchor$   update private.tenders set execution_terms=jsonb_build_object('po'$anchor$;
 quantity_anchor text:=$anchor$'site_status',p_payload->>'site_status','crac'$anchor$;
begin
 if position(anchor in source)=0 or position(quantity_anchor in source)=0 then raise exception 'Unexpected tender fulfilment command';end if;
 source:=replace(source,anchor,$fix$   amount:=private.tender_amount(p_payload->>'order_quantity',3);
   if amount is not null and (amount<=0 or amount>(select coalesce(sum((e.payload->>'quantity')::numeric),0)
       from private.tender_events e where (e.organization_id,e.tender_id)=(org,target) and e.kind='award_lot')
     or amount<(select coalesce(sum(e.quantity),0) from private.tender_execution_entries e
       where (e.organization_id,e.tender_id)=(org,target) and e.kind='Dispatched')) then
     raise exception 'Order quantity must cover dispatches and stay within the award' using errcode='22023';
   end if;
   update private.tenders set execution_terms=jsonb_build_object('po'$fix$);
 execute replace(source,quantity_anchor,$fix$'order_quantity',coalesce(to_jsonb(amount),execution_terms->'order_quantity'),
     'site_status',p_payload->>'site_status','crac'$fix$);
end $migration$;

do $migration$
declare source text:=pg_get_functiondef('private.tender_execution_command(uuid,uuid,text,jsonb)'::regprocedure);
 anchor text:=$anchor$    proof := private.tender_evidence(p_org,p_id,stage);
    insert into private.tender_execution_entries$anchor$;
begin
 if position(anchor in source)=0 then raise exception 'Unexpected tender dispatch command';end if;
 execute replace(source,anchor,$fix$    if movement='Dispatched' and t.execution_terms->>'order_quantity' is not null
      and quantity+(select coalesce(sum(ent.quantity),0) from private.tender_execution_entries ent
        where (ent.organization_id,ent.tender_id)=(p_org,p_id) and ent.kind='Dispatched')>(t.execution_terms->>'order_quantity')::numeric then
      raise exception 'Quantity exceeds the recorded purchase order balance' using errcode='22023';
    end if;
    proof := private.tender_evidence(p_org,p_id,stage);
    insert into private.tender_execution_entries$fix$);
end $migration$;
