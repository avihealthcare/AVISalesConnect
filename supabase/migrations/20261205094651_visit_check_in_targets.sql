create function private.visit_check_in_targets(p_org uuid,p_mode text,p_search text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare
  actor uuid:=private.field_actor(p_org,'visit.read');
  needle text:=lower(left(btrim(coalesce(p_search,'')),120));
  digits text:=regexp_replace(needle,'[^0-9]','','g');
  phone_search boolean:=needle ~ '^[+0-9(). -]+$' and length(digits)>=3;
begin
  if actor is null or not private.intake_actor_can(p_org,actor,'visit.create') then
    raise exception 'Visit check-in access denied' using errcode='42501';
  end if;
  if p_mode='lead' then
    return coalesce((select jsonb_agg(to_jsonb(target) order by target.received_at desc,target.id)
      from (
        select l.id,l.prospect_name name,l.city,l.state,l.account_id,
          private.lead_number(l.display_number,l.ingested_at) number,l.received_at
        from public.leads l
        join private.lead_catalog(p_org) stage on stage.kind='stage' and stage.code=l.sales_stage
        where l.organization_id=p_org and l.merged_into is null
          and l.lifecycle not in ('Disqualified','Converted') and stage.behavior not in ('won','lost','closed')
          and private.field_link_allowed(p_org,actor,l.id)
          and (l.account_id is null or private.customer_visible(p_org,actor,l.account_id))
          and (needle='' or strpos(lower(concat_ws(' ',l.prospect_name,l.city,l.state,l.contact_person,
              private.lead_number(l.display_number,l.ingested_at))),needle)>0
            or phone_search and (strpos(regexp_replace(coalesce(l.mobile,''),'[^0-9]','','g'),digits)>0
              or strpos(regexp_replace(coalesce(l.alternate_mobile,''),'[^0-9]','','g'),digits)>0))
        order by l.received_at desc,l.id limit 30
      ) target),'[]'::jsonb);
  elsif p_mode='account' then
    return coalesce((select jsonb_agg(to_jsonb(target) order by target.last_visit desc nulls last,target.name,target.id)
      from (
        select choices.id,choices.name,choices.city,choices.state,choices.last_visit,
          nullif(coalesce(location.latitude,choices.account_latitude),'')::numeric lat,
          nullif(coalesce(location.longitude,choices.account_longitude),'')::numeric lon
        from (
          select a.id,a.name,m.details->>'city' city,m.details->>'state' state,recent.last_visit,
            nullif(m.details->>'latitude','') account_latitude,nullif(m.details->>'longitude','') account_longitude
          from public.accounts a left join private.customer_master m
            on (m.organization_id,m.account_id)=(a.organization_id,a.id)
          left join (
            select v.account_id,max(v.planned_at) last_visit from private.sales_field_records v
            join public.resources r using(organization_id,id)
            where (v.organization_id,v.owner_id)=(p_org,actor) and v.kind='visit' and r.archived_at is null
            group by v.account_id
          ) recent on recent.account_id=a.id
          where a.organization_id=p_org and private.customer_visible(p_org,actor,a.id)
            and (needle='' or strpos(lower(concat_ws(' ',a.name,m.details->>'city',m.details->>'state')),needle)>0
              or phone_search and strpos(regexp_replace(coalesce(m.details->>'phone',''),'[^0-9]','','g'),digits)>0)
          order by recent.last_visit desc nulls last,a.name,a.id limit 75
        ) choices
        left join lateral (
          select f.details->>'latitude' latitude,f.details->>'longitude' longitude
          from private.sales_field_records f join public.resources r using(organization_id,id)
          where (f.organization_id,f.parent_id)=(p_org,choices.id) and f.kind='site' and r.archived_at is null
            and private.intake_actor_can(p_org,actor,'site.read')
            and nullif(f.details->>'latitude','') is not null and nullif(f.details->>'longitude','') is not null
          order by (f.details->>'is_primary'='true') desc nulls last,f.id limit 1
        ) location on true
      ) target),'[]'::jsonb);
  end if;
  raise exception 'Choose a visit target type' using errcode='22023';
end
$$;

create function public.visit_check_in_targets(p_org uuid,p_mode text,p_search text default '')
returns jsonb language sql stable security invoker set search_path=pg_catalog as $$
  select private.visit_check_in_targets(p_org,p_mode,p_search)
$$;
revoke all on function private.visit_check_in_targets(uuid,text,text),public.visit_check_in_targets(uuid,text,text)
  from public,anon,authenticated;
grant execute on function private.visit_check_in_targets(uuid,text,text),public.visit_check_in_targets(uuid,text,text)
  to authenticated;

do $migration$
declare
  definition text:=pg_get_functiondef('private.field_reference_data_pre_catalogue(uuid,text,uuid,text)'::regprocedure);
  anchor text:=$anchor$'contacts',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'name',f.title) order by f.title)$anchor$;
begin
  if position(anchor in definition)=0 then raise exception 'Unexpected visit contact projection'; end if;
  execute replace(definition,anchor,$patch$'contacts',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'name',f.title,
    'role',f.details->>'designation') order by f.title)$patch$);
end
$migration$;


-- Account coordinates are a fallback only for a check-in without a selected branch.
create function private.field_evidence(p_org uuid,p_site uuid,p_body jsonb,p_visit boolean,p_account uuid) returns jsonb
language plpgsql stable set search_path=pg_catalog as $$
declare
  point jsonb:=p_body->'gps';
  reason text:=nullif(btrim(p_body->>'exception'),'');
  captured timestamptz;
  site jsonb;
  distance double precision;
  accuracy numeric;
  radius integer:=private.field_radius(p_org);
  verdict text;
begin
  if reason is not null and length(reason) not between 3 and 500 then
    raise exception 'Enter a location exception reason of 3 to 500 characters' using errcode='22023';
  end if;
  if point is not null and point<>'null'::jsonb then
    if jsonb_typeof(point) is distinct from 'object' or jsonb_typeof(point->'lat') is distinct from 'number'
      or jsonb_typeof(point->'lon') is distinct from 'number' or jsonb_typeof(point->'accuracy') is distinct from 'number'
      or (point->>'lat')::numeric not between -90 and 90 or (point->>'lon')::numeric not between -180 and 180
      or (point->>'accuracy')::numeric not between 0.01 and 100000 then
      raise exception 'Invalid location reading' using errcode='22023';
    end if;
    captured:=nullif(point->>'captured_at','')::timestamptz;
    accuracy:=(point->>'accuracy')::numeric;
    select f.details into site from private.sales_field_records f where (f.organization_id,f.id)=(p_org,p_site) and f.kind='site';
    if p_site is null and p_account is not null then
      select m.details into site from private.customer_master m
        where (m.organization_id,m.account_id)=(p_org,p_account);
    end if;
    if nullif(site->>'latitude','') is not null and nullif(site->>'longitude','') is not null then
      distance:=12742000 * asin(least(1,sqrt(power(sin(radians(((point->>'lat')::float8-(site->>'latitude')::float8)/2)),2)
        +cos(radians((site->>'latitude')::float8))*cos(radians((point->>'lat')::float8))
          *power(sin(radians(((point->>'lon')::float8-(site->>'longitude')::float8)/2)),2))));
    end if;
  end if;
  verdict:=case when accuracy is null then 'GPS unavailable'
    when captured is null or not isfinite(captured) or captured not between now()-interval '3 minutes' and now()+interval '15 seconds' then 'Stale GPS'
    when accuracy>100 then 'Poor GPS accuracy'
    when p_visit and distance is null then 'Site coordinates unavailable'
    when p_visit and distance>radius then 'Outside check-in radius'
    when p_visit then 'Verified On-Site' else 'GPS captured' end;
  if verdict not in ('Verified On-Site','GPS captured') and reason is null then
    raise exception '% — enter a location exception reason',verdict using errcode='22023';
  end if;
  return jsonb_build_object('verdict',case when reason is not null then 'Location Exception' else verdict end,
    'condition',verdict,'accuracy_meters',accuracy,'distance_meters',round(distance::numeric,1),'radius_meters',radius,
    'permission',case when accuracy is not null then 'granted' when p_body->>'permission' in ('denied','unavailable','skipped') then p_body->>'permission' else 'unavailable' end,
    'received_at',now(),'captured_at',captured,'exception',reason,'raw',case when accuracy is not null then point end);
end
$$;

revoke all on function private.field_evidence(uuid,uuid,jsonb,boolean,uuid) from public,anon,authenticated;

create or replace function private.field_evidence(p_org uuid,p_site uuid,p_body jsonb,p_visit boolean)
returns jsonb language sql stable set search_path=pg_catalog as $$
  select private.field_evidence(p_org,p_site,p_body,p_visit,null)
$$;

do $migration$
declare
  command_definition text:=pg_get_functiondef('private.field_command(uuid,text,text,uuid,jsonb)'::regprocedure);
  refs_definition text:=pg_get_functiondef('private.field_reference_data_pre_catalogue(uuid,text,uuid,text)'::regprocedure);
  command_anchor text:='evidence:=private.field_evidence(p_org,site,p_body,true);';
  refs_anchor text:=$anchor$select a.id,a.name,m.details->>'city' city from public.accounts a$anchor$;
begin
  if position(command_anchor in command_definition)=0 or position(refs_anchor in refs_definition)=0 then
    raise exception 'Unexpected account location evidence projection';
  end if;
  execute replace(command_definition,command_anchor,'evidence:=private.field_evidence(p_org,site,p_body,true,account);');
  execute replace(refs_definition,refs_anchor,$patch$select a.id,a.name,m.details->>'city' city,
      nullif(m.details->>'latitude','')::numeric lat,nullif(m.details->>'longitude','')::numeric lon from public.accounts a$patch$);
end
$migration$;
