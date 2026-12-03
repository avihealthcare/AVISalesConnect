create or replace function private.workspace_access(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid;
declare administrator boolean;
begin
  select m.id into actor from public.memberships m
  join auth.sessions s on s.user_id=m.user_id and s.id=nullif(auth.jwt()->>'session_id','')::uuid
  where m.organization_id=p_org and m.user_id=auth.uid() and m.status='Active'
    and (s.not_after is null or s.not_after>now());
  if actor is null then raise exception 'Access denied' using errcode='42501'; end if;
  administrator:=private.workspace_is_admin(p_org,actor);
  return jsonb_build_object('admin',administrator,'is_active',true,
    'role',case when administrator then 'admin' when private.workspace_is_manager(p_org,actor) then 'manager' else 'user' end,
    'can_view_tender_financials',private.tender_has_access(p_org,actor,'tender.financial'),
    'modules',private.workspace_modules(p_org,actor),
    'permissions',array(select distinct rp.permission_code from public.member_roles mr join public.role_permissions rp using(organization_id,role_id)
      where (mr.organization_id,mr.membership_id)=(p_org,actor)
        and mr.effective_from<=now() and (mr.effective_to is null or mr.effective_to>now()) order by rp.permission_code));
end $$;

create function private.field_record_gps(p_org uuid,p_record uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(jsonb_build_object('event',g.event_kind,'latitude',g.latitude,'longitude',g.longitude,
   'gps_accuracy_meters',case g.event_kind when 'start' then f.details#>'{start_evidence,accuracy_meters}'
     else f.details#>'{end_evidence,accuracy_meters}' end) order by g.event_kind desc),'[]'::jsonb)
 from private.employee_gps_evidence g
 join private.sales_field_records f on (f.organization_id,f.id)=(g.organization_id,g.record_id)
 join public.resources r on (r.organization_id,r.id)=(f.organization_id,f.id)
 cross join lateral (select private.field_actor(p_org,f.kind||'.read') as id) actor
 where (g.organization_id,g.record_id)=(p_org,p_record)
   and f.kind in ('attendance_session','visit') and r.archived_at is null and g.expires_at>now()
   and (f.owner_id=actor.id or (
     (private.workspace_is_admin(p_org,actor.id) or private.workspace_is_manager(p_org,actor.id))
     and private.field_team(p_org,actor.id,f.owner_id)
     and (f.account_id is null or private.customer_visible(p_org,actor.id,f.account_id))
   ))
$$;
create function public.field_record_gps(p_org uuid,p_record uuid) returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$
 select private.field_record_gps(p_org,p_record)
$$;
revoke all on function private.field_record_gps(uuid,uuid),public.field_record_gps(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function private.field_record_gps(uuid,uuid),public.field_record_gps(uuid,uuid) to authenticated;

alter table public.leads
 add column department text check (char_length(department)<=120),
 add column website text check (char_length(website)<=200),
 add column hospital_address text check (char_length(hospital_address)<=500),
 add column pincode text check (char_length(pincode)<=20);

do $migration$
declare source text:=pg_get_functiondef('private.run_lead_command(uuid,text,uuid,jsonb)'::regprocedure);
 anchor text:=$anchor$prospect_name=btrim(subject->>'customer'),customer_type=nullif(btrim(subject->>'customer_type'),''),$anchor$;
begin
 if position(anchor in source)=0 then raise exception 'Unexpected lead capture command';end if;
 execute replace(source,anchor,anchor||$fields$
          department=case when subject ? 'department' then nullif(btrim(subject->>'department'),'') else department end,
          website=case when subject ? 'website' then nullif(btrim(subject->>'website'),'') else website end,
          hospital_address=case when subject ? 'hospital_address' then nullif(btrim(subject->>'hospital_address'),'') else hospital_address end,
          pincode=case when subject ? 'pincode' then nullif(btrim(subject->>'pincode'),'') else pincode end,$fields$);
end $migration$;
