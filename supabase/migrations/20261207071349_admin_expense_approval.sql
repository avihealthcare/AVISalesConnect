-- Enable per organization after its Admin-only approval policy is authorized.
-- Disabling the flag restores legacy routing for open requests. Decisions and payments remain immutable.
create table private.admin_expense_workspaces (
  organization_id uuid primary key references public.organizations(id)
);
alter table private.admin_expense_workspaces enable row level security;
revoke all on private.admin_expense_workspaces from public, anon, authenticated, service_role;

create function private.admin_expense_workflow(p_org uuid) returns boolean
language sql stable set search_path=pg_catalog as $$
  select exists(select 1 from private.admin_expense_workspaces where organization_id=p_org)
$$;
create function private.team_crm_manager(p_org uuid,p_member uuid) returns boolean
language sql stable set search_path=pg_catalog as $$
  select private.admin_expense_workflow(p_org)
    and private.workspace_is_manager(p_org,p_member) and not private.workspace_is_admin(p_org,p_member)
$$;
revoke all on function private.admin_expense_workflow(uuid),private.team_crm_manager(uuid,uuid) from public,anon,authenticated,service_role;

do $migration$
declare
  source text:=pg_get_functiondef('private.run_expense_command(uuid,text,uuid,jsonb)'::regprocedure);
  locked_record text:=$old$and actor in (owner_id,approver_id,manager_id,senior_id,finance_id) for update;$old$;
  admin_gate text:=$old$    prior_status := record.status;$old$;
  route_gate text:=$old$      record.status := case when record.approver_id is null then 'Pending Routing' else 'Submitted' end;
      insert into private.expense_versions$old$;
  travel_gate text:=$old$      if record.status<>'Submitted' or record.approver_id is distinct from actor or actor=record.owner_id then$old$;
  finance_gate text:=$old$      if record.status<>'Finance Review' or record.finance_id is distinct from actor
        or actor in (record.owner_id,record.manager_id,record.senior_id) then
        raise exception 'Only the assigned independent finance reviewer can approve payment' using errcode='42501';
      end if;$old$;
  return_gate text:=$old$      if record.status not in ('Submitted','Manager Approved','Finance Review') or record.approver_id is distinct from actor
        or actor=record.owner_id or (record.routing_stage='finance' and actor=record.manager_id) then$old$;
  reroute_gate text:=$old$    when 'reroute' then
      if record.kind='travel'$old$;
  export_gate text:=$old$    if not private.expense_finance_access(p_org,actor) and not exists$old$;
begin
  if position(locked_record in source)=0 or position(admin_gate in source)=0 or position(route_gate in source)=0 or position(travel_gate in source)=0
    or position(finance_gate in source)=0 or position(return_gate in source)=0 or position(reroute_gate in source)=0
    or position(export_gate in source)=0 then raise exception 'Unexpected expense approval definition'; end if;
  source:=replace(source,'  needs_senior boolean;','  needs_senior boolean;'||chr(10)||
    '  admin_approval boolean := private.admin_expense_workflow(p_org);');
  source:=replace(source,$old$  perform pg_advisory_xact_lock(hashtextextended(p_org::text || actor::text || p_key::text,0));$old$,
$new$  if admin_approval and p_action in ('approve','start_finance','finance_approve','return','reject')
    and not private.workspace_is_admin(p_org,actor) then
    raise exception 'Only an independent administrator can decide this request' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text || actor::text || p_key::text,0));$new$);
  source:=replace(source,export_gate,$new$    if admin_approval and private.team_crm_manager(p_org,actor) then
      raise exception 'Finance export access denied' using errcode='42501';
    end if;
$new$||export_gate);
  source:=replace(source,locked_record,$new$and (actor in (owner_id,approver_id,manager_id,senior_id,finance_id)
          or admin_approval and private.workspace_is_admin(p_org,actor)
            and p_action in ('approve','finance_approve','return','reject')) for update;$new$);
  source:=replace(source,admin_gate,$new$    if admin_approval and p_action in ('approve','start_finance','finance_approve','return','reject')
      and record.owner_id=actor then
      raise exception 'Only an independent administrator can decide this request' using errcode='42501';
    end if;
    if admin_approval and private.team_crm_manager(p_org,actor) and record.owner_id<>actor then
      raise exception 'Managers can access only their own expenses' using errcode='42501';
    end if;
$new$||admin_gate);
  source:=replace(source,route_gate,$new$      if admin_approval then
        record.approver_id := null;
        record.status := case when exists(select 1 from public.memberships m
          where m.organization_id=p_org and m.status='Active' and m.id<>record.owner_id and private.workspace_is_admin(p_org,m.id))
          then 'Submitted' else 'Pending Routing' end;
      else
$new$||replace(route_gate,chr(10)||'      insert into private.expense_versions',
    chr(10)||'      end if;'||chr(10)||'      insert into private.expense_versions'));
  source:=replace(source,reroute_gate,$new$    when 'reroute' then
      if admin_approval and record.status in ('Pending Routing','Submitted','Manager Approved','Finance Review') then
        raise exception 'Submitted requests go directly to the Admin approval queue' using errcode='22023';
      end if;
      if record.kind='travel'$new$);
  source:=replace(source,travel_gate,$new$      if admin_approval and record.kind='claim' then
        raise exception 'Use Approve for payment to complete the Admin review' using errcode='22023';
      end if;
      if (admin_approval and record.status not in ('Submitted','Pending Routing'))
        or (not admin_approval and (record.status<>'Submitted' or record.approver_id is distinct from actor or actor=record.owner_id)) then$new$);
  source:=replace(source,finance_gate,$new$      if admin_approval then
        if record.kind<>'claim' or record.status not in ('Pending Routing','Submitted','Manager Approved','Finance Review')
          or record.version<1 then
          raise exception 'Only submitted claims can be approved for payment' using errcode='22023';
        end if;
        record.approver_id := actor;
        record.finance_id := coalesce(private.expense_route_selected(p_org,policy.id,'finance',record.owner_id,
          record.manager_id,record.senior_id,record.allowed),
          case when actor is distinct from record.manager_id and actor is distinct from record.senior_id then actor end);
      elsif record.status<>'Finance Review' or record.finance_id is distinct from actor
        or actor in (record.owner_id,record.manager_id,record.senior_id) then
        raise exception 'Only the assigned independent finance reviewer can approve payment' using errcode='42501';
      end if;$new$);
  source:=replace(source,$old$      settlements := p_payload->'allowances';$old$,$new$      if admin_approval and exists (select 1 from jsonb_array_elements(frozen->'lines') line
        where line->>'exception_requested'='true' or line->>'over_policy_limit'='true')
        and ((p_payload->>'confirm_exceptions') is distinct from 'true' or action_reason is null) then
        raise exception 'Confirm the exceptions and explain the approval' using errcode='22023';
      end if;
      settlements := p_payload->'allowances';$new$);
  source:=replace(source,return_gate,$new$      if (admin_approval and (record.status not in ('Pending Routing','Submitted','Manager Approved','Finance Review') or record.version<1))
        or (not admin_approval and (record.status not in ('Submitted','Manager Approved','Finance Review') or record.approver_id is distinct from actor
        or actor=record.owner_id or (record.routing_stage='finance' and actor=record.manager_id))) then$new$);
  source:=replace(source,$old$case when p_action='approve' then (p_payload->>'confirm_exceptions')::boolean end$old$,
    $new$case when p_action in ('approve','finance_approve') then (p_payload->>'confirm_exceptions')::boolean end$new$);
  source:=replace(source,$old$case when p_action='approve' then (p_payload->>'confirm_exceptions')::boolean else null end$old$,
    $new$case when p_action in ('approve','finance_approve') then (p_payload->>'confirm_exceptions')::boolean else null end$new$);
  execute source;
end $migration$;

do $migration$
declare
  source text:=pg_get_functiondef('private.read_expense_workspace(uuid)'::regprocedure);
  columns text:=$old$'admin',private.workspace_is_admin(p_org,actor),'can_finance',can_configure,$old$;
  scope text:=$old$or actor in (r.owner_id,r.approver_id,r.manager_id,r.senior_id,r.finance_id))$old$;
begin
  if position(columns in source)=0 or position(scope in source)=0 then raise exception 'Unexpected expense workspace projection'; end if;
  source:=replace(source,columns,columns||chr(10)||'      ''admin_approval'',private.admin_expense_workflow(p_org),');
  execute replace(source,scope,$new$or r.owner_id=actor
    or (not private.team_crm_manager(p_org,actor) and (actor=r.finance_id or
      not private.admin_expense_workflow(p_org) and actor in (r.approver_id,r.manager_id,r.senior_id))))$new$);
end $migration$;

do $migration$
declare
  source text:=pg_get_functiondef('private.expense_attachment_allowed(uuid,uuid,uuid,boolean)'::regprocedure);
  anchor text:=$old$else p_actor in (r.owner_id,r.approver_id,r.manager_id,r.senior_id,r.finance_id)$old$;
begin
  if position(anchor in source)=0 then raise exception 'Unexpected expense attachment permissions'; end if;
  execute replace(source,anchor,$new$else p_actor=r.owner_id or (not private.team_crm_manager(p_org,p_actor)
        and (p_actor=r.finance_id or (case when private.admin_expense_workflow(p_org) then
          r.version>0 and private.workspace_is_admin(p_org,p_actor)
          else p_actor in (r.approver_id,r.manager_id,r.senior_id) end)))$new$);
end $migration$;

do $migration$
declare
  source text:=pg_get_functiondef('private.expense_finance_access(uuid,uuid)'::regprocedure);
  anchor text:=$old$private.workspace_is_admin(p_org,p_actor) or exists ($old$;
begin
  if position(anchor in source)=0 then raise exception 'Unexpected expense finance permissions'; end if;
  execute replace(source,anchor,$new$private.workspace_is_admin(p_org,p_actor) or
    not private.team_crm_manager(p_org,p_actor) and exists ($new$);
end $migration$;

do $migration$
declare
  source text:=pg_get_functiondef('private.expense_report(uuid,date,date,uuid,text,text,text)'::regprocedure);
  anchor text:=$old$where m.organization_id=p_org and (finance or private.field_team(p_org,actor,m.id) or exists($old$;
begin
  if position(anchor in source)=0 then raise exception 'Unexpected expense report scope'; end if;
  execute replace(source,anchor,$new$where m.organization_id=p_org
    and (not private.team_crm_manager(p_org,actor) or m.id=actor)
    and (finance or private.field_team(p_org,actor,m.id) or exists($new$);
end $migration$;

do $migration$
declare
  source text:=pg_get_functiondef('private.workspace_modules(uuid,uuid)'::regprocedure);
  anchor text:=$old$    else coalesce((select sp.allowed_modules$old$;
begin
  if position(anchor in source)=0 then raise exception 'Unexpected workspace module permissions'; end if;
  execute replace(source,anchor,$new$    when private.team_crm_manager(p_org,p_member) then array['leads','customers','expenses']
    else coalesce((select sp.allowed_modules$new$);
end $migration$;

-- Managers read active direct reports' CRM records. They do not inherit organization or territory grants in this mode.
create function private.team_crm_direct_report(p_org uuid,p_manager uuid,p_owner uuid) returns boolean
language sql stable set search_path=pg_catalog as $$
  select exists(select 1 from private.reporting_lines r
    join public.memberships m on (m.organization_id,m.id)=(r.organization_id,r.member_id)
    where (r.organization_id,r.manager_id,r.member_id)=(p_org,p_manager,p_owner)
      and m.status='Active' and not private.workspace_is_admin(p_org,m.id) and not private.workspace_is_manager(p_org,m.id))
$$;
revoke all on function private.team_crm_direct_report(uuid,uuid,uuid) from public,anon,authenticated,service_role;

do $migration$
declare
  lead_source text:=pg_get_functiondef('private.lead_visible(uuid,uuid,uuid)'::regprocedure);
  account_source text:=pg_get_functiondef('private.customer_visible(uuid,uuid,uuid)'::regprocedure);
  lead_anchor text:=$old$and (p_actor in (r.owner_membership_id,l.created_by)$old$;
  account_anchor text:=$old$and (r.owner_membership_id=p_actor or private.intake_actor_can(p_org,p_actor,'account.manage')$old$;
begin
  if position(lead_anchor in lead_source)=0 or position(account_anchor in account_source)=0 then
    raise exception 'Unexpected CRM visibility definition';
  end if;
  lead_source:=replace(lead_source,lead_anchor,$new$and (case when private.team_crm_manager(p_org,p_actor)
      then private.team_crm_direct_report(p_org,p_actor,r.owner_membership_id)
      else p_actor in (r.owner_membership_id,l.created_by)$new$);
  execute replace(lead_source,$old$where t.member_id in (r.owner_membership_id,l.created_by)))))$old$,
    $new$where t.member_id in (r.owner_membership_id,l.created_by))) end))$new$);
  account_source:=replace(account_source,account_anchor,$new$and (case when private.team_crm_manager(p_org,p_actor)
      then private.team_crm_direct_report(p_org,p_actor,r.owner_membership_id)
      else r.owner_membership_id=p_actor or private.intake_actor_can(p_org,p_actor,'account.manage')$new$);
  execute replace(account_source,$old$or private.has_crm_record_share(p_org,r.id,r.owner_membership_id))$old$,
    $new$or private.has_crm_record_share(p_org,r.id,r.owner_membership_id) end)$new$);
end $migration$;

create function private.session_manager_account_scope(p_org uuid,p_owner uuid,p_restrict boolean) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
  select coalesce((select
    case when private.team_crm_manager(p_org,m.id) then private.team_crm_direct_report(p_org,m.id,p_owner)
      else p_restrict end
    from public.memberships m where m.organization_id=p_org and m.user_id=auth.uid() and m.status='Active'),p_restrict)
$$;
revoke all on function private.session_manager_account_scope(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function private.session_manager_account_scope(uuid,uuid,boolean) to authenticated;

create policy manager_account_read on public.resources for select to authenticated using (
  resource_type='account' and archived_at is null
  and private.has_permission(organization_id,'account.read')
  and private.session_manager_account_scope(organization_id,owner_membership_id,false)
);
create policy manager_account_scope on public.resources as restrictive for select to authenticated using (
  resource_type<>'account' or private.session_manager_account_scope(organization_id,owner_membership_id,true)
);

do $migration$
declare
  source text:=pg_get_functiondef('private.intake_actor_can(uuid,uuid,text)'::regprocedure);
  anchor text:=$old$where mr.organization_id=p_org and mr.membership_id=p_actor and p.code=p_code$old$;
  function_name regprocedure;
  gate text;
begin
  if position(anchor in source)=0 then raise exception 'Unexpected intake permissions'; end if;
  execute replace(source,anchor,anchor||$new$
    and (not private.team_crm_manager(p_org,p_actor) or p_code in
      ('lead.read','account.read','site.read','contact.read','file.stage','file.download'))$new$);

  foreach function_name in array array[
    'private.command_customer_master(uuid,text,uuid,jsonb)'::regprocedure,
    'private.command_lead_management(uuid,text,uuid,jsonb)'::regprocedure,
    'private.create_intake_record(uuid,uuid,text,jsonb)'::regprocedure
  ] loop
    source:=pg_get_functiondef(function_name);
    gate:=case when function_name='private.create_intake_record(uuid,uuid,text,jsonb)'::regprocedure
      then ' if actor is null or not exists (' else ' if actor is null then raise exception ' end;
    if position(gate in source)=0 then raise exception 'Unexpected CRM write permission'; end if;
    execute replace(source,gate,$new$ if private.team_crm_manager(p_org,actor) then
      raise exception 'Manager access to team CRM is read-only' using errcode='42501';
    end if;
$new$||gate);
  end loop;
end $migration$;

do $migration$
declare
  source text:=pg_get_functiondef('private.workspace_access(uuid)'::regprocedure);
  anchor text:=$old$where (mr.organization_id,mr.membership_id)=(p_org,actor)$old$;
begin
  if position(anchor in source)=0 then raise exception 'Unexpected workspace access projection'; end if;
  execute replace(source,anchor,anchor||$new$
    and (not private.team_crm_manager(p_org,actor)
      or rp.permission_code in ('lead.read','account.read','site.read','contact.read'))$new$);
end $migration$;

do $migration$
declare
  source text:=pg_get_functiondef('private.staff_admin_actor(uuid,text)'::regprocedure);
  anchor text:=$old$and m.user_id=auth.uid() and m.status='Active'$old$;
begin
  if position(anchor in source)=0 then raise exception 'Unexpected staff actor permissions'; end if;
  execute replace(source,anchor,anchor||$new$
  and (not private.team_crm_manager(p_org,m.id) or p_permission in
    ('lead.read','account.read','site.read','contact.read','file.stage','file.download'))$new$);
end $migration$;

do $migration$
declare
  source text:=pg_get_functiondef('private.workspace_queue_counts(uuid)'::regprocedure);
  anchor text:=$old$where r.organization_id=p_org and r.approver_id=scopes.expenses
  and r.owner_id<>scopes.expenses and r.status in ('Submitted','Manager Approved','Finance Review')$old$;
begin
  if position(anchor in source)=0 then raise exception 'Unexpected expense queue count'; end if;
  execute replace(source,anchor,$new$where r.organization_id=p_org and r.owner_id<>scopes.expenses
    and r.status in ('Submitted','Manager Approved','Finance Review','Pending Routing')
    and (case when private.admin_expense_workflow(p_org) then private.workspace_is_admin(p_org,scopes.expenses)
      else r.approver_id=scopes.expenses and r.status<>'Pending Routing' end)$new$);
end $migration$;
