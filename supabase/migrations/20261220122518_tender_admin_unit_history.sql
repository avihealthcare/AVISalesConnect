alter table private.demo_equipment add column placement_history jsonb not null default '[]'
  check (jsonb_typeof(placement_history)='array');

-- Patch only known predicates and abort on drift. Keep existing signatures and grants.
do $migration$
declare fn text; before_text text; after_text text; definition text;
begin
 for fn,before_text,after_text in values
 ('tender_command_legacy','can_edit := owner=actor and','can_edit := (owner=actor or private.workspace_is_admin(org,actor)) and'),
 ('tender_workspace_legacy','owner=actor and can_register','(owner=actor or private.workspace_is_admin(org,actor)) and can_register'),
 ('file_parent_allowed_base', $a$p_owner=p_actor and private.tender_has_access(p_org,p_actor,'tender.edit')$a$,
  $a$(p_owner=p_actor or private.workspace_is_admin(p_org,p_actor)) and private.tender_has_access(p_org,p_actor,'tender.edit')$a$),
 ('reserve_tender_document','(organization_id,id,owner_membership_id)=(p_org,p_tender,actor)',
  '(organization_id,id)=(p_org,p_tender) and (owner_membership_id=actor or private.workspace_is_admin(p_org,actor))'),
 ('demo_workspace',$a$to_jsonb(u)-array['organization_id','status']$a$,
  $a$to_jsonb(u)-array['organization_id','status','placement_history']||case when manager then jsonb_build_object('placement_history',u.placement_history) else '{}'::jsonb end$a$),
 ('demo_command',$a$if p_action='settings' then$a$,$a$
 if p_action='add_history' then
   if not private.demo_manager(p_org,actor) then raise exception 'Equipment management access required' using errcode='42501'; end if;
   starts:=(p_input->>'started')::date;
   if starts is null or not isfinite(starts) or (p_input->>'returned') is null
     or (p_input->>'returned')::date not between starts and today then
     raise exception 'Enter ordered dates through today' using errcode='22023';
   end if;
   update private.demo_equipment set version=version+1,placement_history=placement_history||jsonb_build_array(
     jsonb_build_object('started',starts,'returned',(p_input->>'returned')::date,
       'site',private.demo_text(p_input->>'site',200),'outcome',private.demo_text(p_input->>'outcome',1000),
       'actor',actor,'recorded_at',now()))
     where (organization_id,id,version)=(p_org,target,(p_input->>'version')::integer) returning * into u;
   if not found then raise sqlstate 'PT409' using message='Refresh the equipment register and retry'; end if;
   result:=jsonb_build_object('id',u.id,'version',u.version);
   event_details:=result;
   target:=null;
 elsif p_action='settings' then$a$)
 loop
   select pg_get_functiondef(oid) into strict definition from pg_proc where pronamespace='private'::regnamespace and proname=fn;
   if strpos(definition,before_text)=0 then raise exception 'Unexpected definition of %',fn; end if;
   execute replace(definition,before_text,after_text);
 end loop;
end $migration$;

-- A plan is a valid line link for its own rep, never a new general CRM grant.
create function private.expense_plan_visible(org uuid,actor uuid,plan uuid) returns boolean
language sql stable set search_path=pg_catalog as $$
  select private.intake_actor_can(org,actor,'visit_plan.read') and exists(
    select 1 from private.sales_field_records f join public.resources r using(organization_id,id)
    where (f.organization_id,f.owner_id,f.id)=(org,actor,plan)
      and r.archived_at is null and f.kind='visit_plan' and r.resource_type='visit_plan')
$$;
revoke all on function private.expense_plan_visible(uuid,uuid,uuid) from public,anon,authenticated,service_role;

do $migration$
declare fn text; anchor text; replacement text; definition text;
begin
 for fn,anchor,replacement in values
 ('run_expense_command',$a$if actor is null then raise exception 'Expense command access denied'$a$,
  $a$if actor is null or (p_payload ? 'expected_member' and (p_payload->>'expected_member')::uuid is distinct from actor)
    then raise exception 'Expense command access denied'$a$),
 ('expense_link_ids','and resource_type=any(p_types) and private.field_link_allowed(p_org,p_actor,id)',
  $a$and ((resource_type=any(p_types) and private.field_link_allowed(p_org,p_actor,id))
      or ('visit'=any(p_types) and private.expense_plan_visible(p_org,p_actor,id)))$a$),
 ('read_expense_workspace',$a$and ref.resource_type in ('account','visit') and private.field_link_allowed(p_org,actor,ref.id)$a$,
  $a$and ((ref.resource_type in ('account','visit','lead') and private.field_link_allowed(p_org,actor,ref.id))
        or private.expense_plan_visible(p_org,actor,ref.id))
      left join public.leads linked_lead on (linked_lead.organization_id,linked_lead.id)=(ref.organization_id,ref.id)$a$),
 ('read_expense_workspace',$a$jsonb_object_agg(ref.id,coalesce(a.name,$a$,
  $a$jsonb_object_agg(ref.id,coalesce(a.name,linked_lead.prospect_name,$a$),
 ('read_expense_workspace',$a$and ref.resource_type='visit'$a$,$a$and ref.resource_type in ('visit','visit_plan')$a$)
 loop
   select pg_get_functiondef(oid) into strict definition from pg_proc where pronamespace='private'::regnamespace and proname=fn;
   if strpos(definition,anchor)=0 then raise exception 'Unexpected definition of %',fn; end if;
   execute replace(definition,anchor,replacement);
 end loop;
end $migration$;
