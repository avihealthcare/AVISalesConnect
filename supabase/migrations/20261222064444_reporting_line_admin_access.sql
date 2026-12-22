-- Forward recovery: end the operator-managed reporting role grant.
-- Preserve reporting lines and use the audited command for any correction.
insert into public.permissions (code, description, requires_mfa)
values ('staff.reporting.manage', 'Manage reporting lines for same-organization staff', false);

create function private.staff_scope_actor(p_org uuid, p_action text)
returns uuid language sql stable security invoker set search_path=pg_catalog as $$
  select coalesce(
    private.staff_admin_actor(p_org, 'staff.scope.manage'),
    case when p_action = 'set_manager' then (
      select actor.id
      from private.staff_admin_actor(p_org, 'staff.reporting.manage') actor(id)
      join auth.sessions session on session.id = nullif(auth.jwt()->>'session_id', '')::uuid
        and session.user_id = auth.uid() and (session.not_after is null or session.not_after > now())
      where private.workspace_is_admin(p_org, actor.id)
    ) end
  )
$$;
revoke all on function private.staff_scope_actor(uuid,text) from public, anon, authenticated, service_role;

create or replace function private.change_staff_scope(
  p_org uuid, p_action text, p_subject uuid, p_target uuid, p_key uuid
) returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare
  actor uuid;
  payload_hash text;
  previous_target uuid;
  record_kind text;
  record_owner uuid;
  prior private.operation_receipts%rowtype;
begin
  if p_org is null or p_subject is null or p_key is null or p_action is null
     or p_action not in ('set_manager','grant_territory','revoke_territory','set_record_territory')
     or (p_action in ('grant_territory','revoke_territory') and p_target is null) then
    raise exception 'Invalid staff scope request' using errcode='22023';
  end if;

  actor := private.staff_scope_actor(p_org, p_action);
  if actor is null or (p_action = 'grant_territory' and p_subject = actor)
     or (p_action = 'set_manager' and (p_target = actor
       or (p_subject = actor and private.staff_admin_actor(p_org, 'staff.scope.manage') is null))) then
    raise exception 'Staff scope access denied' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('avi-staff-scope'), hashtext(p_org::text));
  if private.staff_scope_actor(p_org, p_action) is distinct from actor then
    raise exception 'Staff scope access denied' using errcode='42501';
  end if;
  perform 1 from public.memberships where organization_id = p_org and id = actor and status = 'Active' for share;
  if not found then raise exception 'Staff scope access denied' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(actor::text || ':' || p_key::text,0));
  payload_hash := encode(sha256(convert_to(jsonb_build_array(p_action,p_subject,p_target)::text,'UTF8')),'hex');
  select * into prior from private.operation_receipts
  where organization_id = p_org and actor_membership_id = actor and operation_key = p_key;
  if found then
    if prior.command_type <> 'staff.scope' or prior.request_hash <> payload_hash then
      raise sqlstate 'PT409' using message = 'Operation key is already in use';
    end if;
    return p_subject;
  end if;

  if p_action <> 'set_record_territory' then
    perform 1 from public.memberships
    where organization_id = p_org and id = p_subject
      and (status = 'Active' or p_action = 'revoke_territory' or (p_action = 'set_manager' and p_target is null))
    for share;
    if not found then raise exception 'Staff scope access denied' using errcode='42501'; end if;
  end if;
  if p_action <> 'set_manager' and p_target is not null then
    perform 1 from private.territories where organization_id = p_org and id = p_target for share;
    if not found then raise exception 'Territory unavailable' using errcode='42501'; end if;
  end if;

  case p_action
    when 'set_manager' then
      select manager_id into previous_target from private.reporting_lines
      where organization_id = p_org and member_id = p_subject;
      if p_target is null then
        delete from private.reporting_lines where organization_id = p_org and member_id = p_subject;
      else
        perform 1 from public.memberships where organization_id = p_org and id = p_target and status = 'Active' for share;
        if not found then raise exception 'Staff scope access denied' using errcode='42501'; end if;
        if not private.workspace_is_manager(p_org, p_target)
           and private.staff_admin_actor(p_org, 'staff.scope.manage') is null then
          raise exception 'Choose an active Manager' using errcode='22023';
        end if;
        if exists (
          with recursive ancestors(id) as (
            select p_target
            union
            select rl.manager_id from ancestors
            join private.reporting_lines rl on rl.organization_id = p_org and rl.member_id = ancestors.id
          )
          select 1 from ancestors where id = p_subject
        ) then raise sqlstate 'PT409' using message = 'Reporting line would create a cycle'; end if;
        insert into private.reporting_lines (organization_id,member_id,manager_id) values (p_org,p_subject,p_target)
        on conflict (organization_id,member_id) do update set manager_id = excluded.manager_id;
      end if;
    when 'grant_territory' then
      insert into private.territory_memberships (organization_id,membership_id,territory_id)
      values (p_org,p_subject,p_target) on conflict do nothing;
    when 'revoke_territory' then
      delete from private.territory_memberships
      where organization_id = p_org and membership_id = p_subject and territory_id = p_target;
    when 'set_record_territory' then
      select territory_id, resource_type, owner_membership_id into previous_target, record_kind, record_owner
      from public.resources
      where organization_id = p_org and id = p_subject and resource_type in ('account','lead')
        and archived_at is null for update;
      if not found or private.staff_admin_actor(p_org, record_kind || '.read') is null
         or (record_owner is distinct from actor
             and private.staff_admin_actor(p_org, record_kind || '.read.organization') is null) then
        raise exception 'CRM record unavailable' using errcode='42501';
      end if;
      update public.resources set territory_id = p_target where organization_id = p_org and id = p_subject;
  end case;

  insert into private.audit_events (organization_id,actor_membership_id,resource_id,action,request_id,redacted_details)
  values (p_org,actor,case when p_action = 'set_record_territory' then p_subject end,
    'staff.scope.' || p_action,p_key,
    jsonb_build_object('subject_id',p_subject,'target_id',p_target,'previous_target_id',previous_target));
  insert into private.operation_receipts (organization_id,actor_membership_id,operation_key,command_type,request_hash,response_snapshot)
  values (p_org,actor,p_key,'staff.scope',payload_hash,jsonb_build_object('id',p_subject));
  return p_subject;
end
$$;
create or replace function private.workspace_user_directory(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare can_manage boolean := private.staff_scope_actor(p_org, 'set_manager') is not null;
begin
  return (
    select coalesce(jsonb_agg(x || jsonb_build_object(
      'role', case when x->>'admin' = 'true' then 'admin'
        when private.workspace_is_manager(p_org, (x->>'id')::uuid) then 'manager' else 'user' end,
      'reporting_manager', (
        select r.manager_id from private.reporting_lines r
        where (r.organization_id, r.member_id) = (p_org, (x->>'id')::uuid)
      )
    ) || case when x->>'self' = 'true'
      then jsonb_build_object('can_manage_reporting_lines', can_manage) else '{}'::jsonb end order by n), '[]')
    from jsonb_array_elements(private.workspace_user_directory_before_qa(p_org)) with ordinality d(x,n)
  );
end
$$;
