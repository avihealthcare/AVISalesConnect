-- Extend the scoped attendance read with active staff metadata and complete daily results.
-- Coordinates still use field_record_gps and its existing retention and permission checks.
do $migration$
declare
  source text:=pg_get_functiondef('private.field_workspace(uuid,text,jsonb)'::regprocedure);
  roster_anchor text:=$old$'rows',rows,$old$;
  limit_anchor text:=$old$order by (f.status='Open') desc,f.planned_at desc,f.id limit 400$old$;
  checkout_anchor text:=$old$evidence:=private.field_evidence(p_org,record_row.parent_id,p_body,p_kind='visit');$old$;
  overlap_anchor text:=$old$or (p_kind='attendance_session' and f.owner_id=actor$old$;
begin
  if position(roster_anchor in source)=0 or position(limit_anchor in source)=0 or position(overlap_anchor in source)=0 then
    raise exception 'Unexpected attendance workspace definition';
  end if;
  source:=replace(source,roster_anchor,roster_anchor||$new$
    'attendance_pending_corrections',case when p_kind='attendance_session' and private.workspace_is_admin(p_org,actor) then (
      select count(*) from private.field_attendance_corrections c
      where c.organization_id=p_org and c.member_id<>actor and c.status='Pending'
    ) end,
    'attendance_staff',case when p_kind='attendance_session' and private.workspace_is_admin(p_org,actor) then (
      select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',p.display_name,
        'territory',sp.territory_region,'designation',sp.designation) order by p.display_name,m.id),'[]'::jsonb)
      from public.memberships m join public.profiles p on p.id=m.user_id
      left join private.workspace_staff_profiles sp on (sp.organization_id,sp.membership_id)=(m.organization_id,m.id)
      where m.organization_id=p_org and m.status='Active'
    ) end,$new$);
  source:=replace(source,overlap_anchor,$new$or (p_kind='attendance_session' and f.planned_at<after_at and f.ended_at>=after_at)
        $new$||overlap_anchor);
  execute replace(source,limit_anchor,$new$order by (f.status='Open') desc,f.planned_at desc,f.id
      limit case when p_kind='attendance_session' and last_day-first_day<31
        and private.workspace_is_admin(p_org,actor) then null else 400 end$new$);

  source:=pg_get_functiondef('private.field_command(uuid,text,text,uuid,jsonb)'::regprocedure);
  limit_anchor:=$old$if p_kind='visit' then info:=info||jsonb_build_object('duration_minutes',round(extract(epoch from now()-record_row.planned_at)/60,2)); end if;$old$;
  if position(limit_anchor in source)=0 or position(checkout_anchor in source)=0 then
    raise exception 'Unexpected field finish command';
  end if;
  source:=replace(source,checkout_anchor,$new$
      evidence:=private.field_evidence(p_org,record_row.parent_id,p_body,p_kind='visit',record_row.account_id);
  $new$);
  execute replace(source,limit_anchor,$new$info:=info||jsonb_build_object('duration_minutes',round(extract(epoch from now()-record_row.planned_at)/60,2));$new$);
end $migration$;
