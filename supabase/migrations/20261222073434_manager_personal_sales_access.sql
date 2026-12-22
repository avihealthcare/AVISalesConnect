-- Managers use the Standard User module registry for personal sales work.
-- Existing role grants, team relationships, expense decisions and audit rows are retained.
alter function private.team_manager_module_read(uuid,uuid,text) rename to team_manager_sales_permission;

create or replace function private.team_manager_sales_permission(p_org uuid,p_member uuid,p_permission text)
returns boolean language sql stable set search_path=pg_catalog as $$
  select exists (
    select 1 from private.workspace_module_map() module
    where module.prefix<>'' and module.prefix=split_part(p_permission,'.',1)
      and module.slug=any(private.workspace_modules(p_org,p_member))
      and ((split_part(p_permission,'.',2) in ('read','create','update','contact','qualify','disqualify','convert','edit_pipeline')
        and split_part(p_permission,'.',3)='') or p_permission='tender.edit')
  )
$$;

create function private.customer_activity_access(p_org uuid,p_actor uuid,p_id uuid)
returns boolean language sql stable set search_path=pg_catalog as $$
  select private.customer_visible(p_org,p_actor,p_id)
    and (not private.team_crm_manager(p_org,p_actor) or exists (
      select 1 from private.customer_owners o
      where (o.organization_id,o.account_id,o.membership_id)=(p_org,p_id,p_actor)))
$$;
revoke all on function private.customer_activity_access(uuid,uuid,uuid) from public,anon,authenticated,service_role;

do $migration$
declare
  fn regprocedure;
  source text;
  anchor text;
  replacement text;
begin
  for fn,anchor,replacement in select * from (values
    ('private.workspace_modules(uuid,uuid)'::regprocedure,
     $old$    when private.team_crm_manager(p_org,p_member) then array(
       select allowed.slug
       from unnest(array['leads','customers','expenses','attendance','field_visits','follow_ups'])
         with ordinality allowed(slug,position)
       where allowed.slug=any(coalesce(
         (select sp.allowed_modules from private.workspace_staff_profiles sp
          where (sp.organization_id,sp.membership_id)=(p_org,p_member)),
         array['leads','customers','expenses']))
       order by allowed.position)
$old$,
     ''),
    ('private.staff_admin_actor(uuid,text)'::regprocedure,'private.team_manager_module_read(','private.team_manager_sales_permission('),
    ('private.intake_actor_can(uuid,uuid,text)'::regprocedure,'private.team_manager_module_read(','private.team_manager_sales_permission('),
    ('private.workspace_access(uuid)'::regprocedure,'private.team_manager_module_read(','private.team_manager_sales_permission('),
    ('private.workspace_user_directory(uuid)'::regprocedure,
     $old$jsonb_build_object('can_manage_reporting_lines', can_manage,
        'manager_team_policy', private.admin_expense_workflow(p_org))$old$,
     $new$jsonb_build_object('can_manage_reporting_lines', can_manage)$new$),
    ('private.lead_visible(uuid,uuid,uuid)'::regprocedure,
     'then private.team_crm_direct_report(p_org,p_actor,r.owner_membership_id)',
     'then p_actor=r.owner_membership_id or private.team_crm_direct_report(p_org,p_actor,r.owner_membership_id)'),
    ('private.customer_visible(uuid,uuid,uuid)'::regprocedure,
     $old$(case when private.team_crm_manager(p_org,p_actor)
           then private.team_crm_direct_report(p_org,p_actor,o.membership_id) else o.membership_id=p_actor end)$old$,
     $new$(o.membership_id=p_actor or (private.team_crm_manager(p_org,p_actor)
           and private.team_crm_direct_report(p_org,p_actor,o.membership_id)))$new$),
    ('private.command_lead_management(uuid,text,uuid,jsonb)'::regprocedure,
     $old$ if private.team_crm_manager(p_org,actor) then
      raise exception 'Manager access to team CRM is read-only' using errcode='42501';
    end if;
$old$,''),
    ('private.command_customer_master_before_deletion(uuid,text,uuid,jsonb)'::regprocedure,
     $old$ if private.team_crm_manager(p_org,actor) then
      raise exception 'Manager access to team CRM is read-only' using errcode='42501';
    end if;
$old$,''),
    ('private.create_intake_record(uuid,uuid,text,jsonb)'::regprocedure,
     $old$ if private.team_crm_manager(p_org,actor) then
      raise exception 'Manager access to team CRM is read-only' using errcode='42501';
    end if;
$old$,
     $new$ if private.team_crm_manager(p_org,actor) and not private.team_manager_sales_permission(p_org,actor,p_kind||'.create') then
    raise exception 'Intake access denied' using errcode='42501';
 end if;
$new$),
    ('private.command_customer_master_before_deletion(uuid,text,uuid,jsonb)'::regprocedure,
     'private.customer_visible(p_org,actor,','private.customer_activity_access(p_org,actor,'),
    ('private.log_customer_activity(uuid,uuid,uuid,text,text)'::regprocedure,
     'private.customer_visible(p_org,actor,p_id)','private.customer_activity_access(p_org,actor,p_id)'),
    ('private.product_command(uuid,text,uuid,jsonb)'::regprocedure,
     'private.customer_visible(p_org,actor,f.account_id)','private.customer_activity_access(p_org,actor,f.account_id)'),
    ('private.field_command(uuid,text,text,uuid,jsonb)'::regprocedure,
     $old$if actor is null or private.team_crm_manager(p_org,actor) then$old$,
     $new$if actor is null or (private.team_crm_manager(p_org,actor)
    and p_action in ('review','acknowledge','verify_customer','review_location')) then$new$),
    ('private.field_command(uuid,text,text,uuid,jsonb)'::regprocedure,
     $old$(p_kind<>'task' and owner<>actor)$old$,
     $new$((p_kind<>'task' or private.team_crm_manager(p_org,actor)) and owner<>actor)$new$),
    ('private.field_command(uuid,text,text,uuid,jsonb)'::regprocedure,
     $old$record_row.owner_id<>actor and ((p_kind<>'task' and p_action<>'review_location')$old$,
     $new$record_row.owner_id<>actor and (private.team_crm_manager(p_org,actor)
      or (p_kind<>'task' and p_action<>'review_location')$new$),
    ('private.field_workspace(uuid,text,jsonb)'::regprocedure,
     $old$'can_update',private.intake_actor_can(p_org,actor,p_kind||'.update'),$old$,
     $new$'can_update',private.intake_actor_can(p_org,actor,p_kind||'.update'),
    'team_read_only',private.team_crm_manager(p_org,actor),$new$),
    ('private.field_workspace(uuid,text,jsonb)'::regprocedure,
     $old$'can_verify_customer',private.intake_actor_can(p_org,actor,'visit.update')$old$,
     $new$'can_verify_customer',not private.team_crm_manager(p_org,actor)
      and private.intake_actor_can(p_org,actor,'visit.update')$new$),
    ('private.field_preserve_provisional()'::regprocedure,
     $old$if actor is null or (not private.workspace_is_admin(old.organization_id,actor) and$old$,
     $new$if actor is null or private.team_crm_manager(old.organization_id,actor)
        or (not private.workspace_is_admin(old.organization_id,actor) and$new$)
  ) as edits(fn,anchor,replacement) loop
    source:=pg_get_functiondef(fn);
    if position(anchor in source)=0 then raise exception 'Unexpected definition for %',fn; end if;
    execute replace(source,anchor,replacement);
  end loop;
end
$migration$;
