-- AVI Manager access follows saved module choices and active direct reports.
-- Forward recovery restores prior function definitions without rewriting role grants or data.
create function private.team_manager_module_read(p_org uuid,p_member uuid,p_permission text)
returns boolean language sql stable set search_path=pg_catalog as $$
  select coalesce((case p_permission
    when 'lead.read' then 'leads'
    when 'account.read' then 'customers'
    when 'site.read' then 'customers'
    when 'contact.read' then 'customers'
    when 'attendance_session.read' then 'attendance'
    when 'visit.read' then 'field_visits'
    when 'task.read' then 'follow_ups'
  end) = any(private.workspace_modules(p_org,p_member)), false)
$$;
revoke all on function private.team_manager_module_read(uuid,uuid,text) from public,anon,authenticated,service_role;

create or replace function private.field_team(p_org uuid,p_actor uuid,p_member uuid) returns boolean
language sql stable set search_path=pg_catalog as $$
  select p_actor is not null and p_member is not null and case
    when p_member=p_actor or private.workspace_is_admin(p_org,p_actor) then true
    when private.admin_expense_workflow(p_org) then private.team_crm_manager(p_org,p_actor)
      and private.team_crm_direct_report(p_org,p_actor,p_member)
    else exists(select 1 from private.lead_team(p_org,p_actor) t where t.member_id=p_member)
  end
$$;

do $migration$
declare
  fn regprocedure;
  source text;
  anchor text;
  replacement text;
begin
  for fn,anchor,replacement in select * from (values
    ('private.workspace_modules(uuid,uuid)'::regprocedure,
     $old$when private.team_crm_manager(p_org,p_member) then array['leads','customers','expenses']$old$,
     $new$when private.team_crm_manager(p_org,p_member) then array(
       select allowed.slug
       from unnest(array['leads','customers','expenses','attendance','field_visits','follow_ups'])
         with ordinality allowed(slug,position)
       where allowed.slug=any(coalesce(
         (select sp.allowed_modules from private.workspace_staff_profiles sp
          where (sp.organization_id,sp.membership_id)=(p_org,p_member)),
         array['leads','customers','expenses']))
       order by allowed.position)$new$),
    ('private.staff_admin_actor(uuid,text)'::regprocedure,
     $old$or p_permission in
    ('lead.read','account.read','site.read','contact.read','file.stage','file.download'))$old$,
     $new$or p_permission in ('file.stage','file.download')
    or private.team_manager_module_read(p_org,m.id,p_permission))$new$),
    ('private.intake_actor_can(uuid,uuid,text)'::regprocedure,
     $old$or p_code in
      ('lead.read','account.read','site.read','contact.read','file.stage','file.download'))$old$,
     $new$or p_code in ('file.stage','file.download')
      or private.team_manager_module_read(p_org,p_actor,p_code))$new$),
    ('private.workspace_access(uuid)'::regprocedure,
     $old$or rp.permission_code in ('lead.read','account.read','site.read','contact.read'))$old$,
     $new$or private.team_manager_module_read(p_org,actor,rp.permission_code))$new$),
    ('private.workspace_access(uuid)'::regprocedure,
     $old$'modules',private.workspace_modules(p_org,actor),$old$,
     $new$'manager_team_policy',private.team_crm_manager(p_org,actor),
    'modules',private.workspace_modules(p_org,actor),$new$),
    ('private.field_command(uuid,text,text,uuid,jsonb)'::regprocedure,
     $old$if actor is null then raise exception 'Field access denied' using errcode='42501'; end if;$old$,
     $new$if actor is null or private.team_crm_manager(p_org,actor) then
    raise exception 'Field action denied' using errcode='42501';
  end if;$new$),
    ('private.field_report_pre_catalogue(uuid,uuid,date)'::regprocedure,
     $old$'can_review',subject<>actor$old$,
     $new$'can_review',subject<>actor and not private.team_crm_manager(p_org,actor)$new$),
    ('private.workspace_user_directory(uuid)'::regprocedure,
     $old$jsonb_build_object('can_manage_reporting_lines', can_manage)$old$,
     $new$jsonb_build_object('can_manage_reporting_lines', can_manage,
        'manager_team_policy', private.admin_expense_workflow(p_org))$new$)
  ) as edits(fn,anchor,replacement) loop
    source:=pg_get_functiondef(fn);
    if position(anchor in source)=0 then raise exception 'Unexpected definition for %',fn; end if;
    execute replace(source,anchor,replacement);
  end loop;
end
$migration$;
