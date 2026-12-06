-- Extend existing commands and projections without replacing the authorization boundary.
do $migration$
declare
  source text:=pg_get_functiondef('private.field_command(uuid,text,text,uuid,jsonb)'::regprocedure);
  creation text:=$old$if p_kind='visit' and p_action='start' and account is null
      and plan is null and (title is not null or related is not null) and p_body->>'provisional'='true' then$old$;
  prospect text:=$old$jsonb_build_object('status','Prospect','lifecycle','Prospect','is_provisional','true')$old$;
  context text:=$old$'notes',p_body->>'notes','priority',coalesce(p_body->>'priority','Medium')) end;$old$;
  linked text:=$old$and (l.account_id=account or (l.account_id is null and p_kind='visit' and p_action='start' and plan is null
            and nullif(p_body->>'account','') is null and p_body->>'provisional'='true'))$old$;
begin
  if position(creation in source)=0 or position(prospect in source)=0 or position(context in source)=0 or position(linked in source)=0 then
    raise exception 'Unexpected task and visit command definition';
  end if;
  source:=replace(source,creation,$new$if ((p_kind='visit' and p_action='start') or (p_kind='visit_plan' and p_action='create'))
      and account is null and plan is null and (title is not null or related is not null) and p_body->>'provisional'='true' then
        if length(coalesce(p_body->>'provisional_city',''))>120 or length(coalesce(p_body->>'provisional_contact',''))>150 then
          raise exception 'Review the provisional hospital details' using errcode='22023';
        end if;
        if related is not null then
          perform pg_advisory_xact_lock(hashtextextended(p_org::text||':'||actor::text||':provisional:'||related::text,0));
        end if;$new$);
  source:=replace(source,prospect,$new$jsonb_strip_nulls(jsonb_build_object('status','Prospect','lifecycle','Prospect','is_provisional','true',
              'city',nullif(btrim(p_body->>'provisional_city'),''),'provisional_contact',nullif(btrim(p_body->>'provisional_contact'),'')))$new$);
  source:=replace(source,context,$new$'notes',p_body->>'notes','priority',coalesce(p_body->>'priority','Medium')) end;
      if plan is null and nullif(p_body->>'account','') is null and p_body->>'provisional'='true' then
        info:=info || jsonb_strip_nulls(jsonb_build_object('provisional_city',nullif(btrim(p_body->>'provisional_city'),''),
          'provisional_contact',nullif(btrim(p_body->>'provisional_contact'),''),'provisional_lead',related));
      end if;$new$);
  source:=replace(source,linked,$new$and (l.account_id=account or (l.account_id is null and (
            (plan is null and nullif(p_body->>'account','') is null and p_body->>'provisional'='true')
            or (plan is not null and record_row.details->>'provisional_lead'=l.id::text))))$new$);
  source:=replace(source,$old$if account is null then
        insert into public.resources(organization_id,resource_type,owner_membership_id)$old$,
    $new$if account is null and related is not null then
          select f.account_id into account
          from private.sales_field_records f join public.resources r using(organization_id,id)
          join private.customer_master c on (c.organization_id,c.account_id)=(f.organization_id,f.account_id)
          join public.resources a on (a.organization_id,a.id)=(c.organization_id,c.account_id)
          where (f.organization_id,f.owner_id)=(p_org,actor) and f.kind='visit_plan'
            and f.details->>'provisional_lead'=related::text and r.archived_at is null
            and a.owner_membership_id=actor and a.archived_at is null and c.details->>'is_provisional'='true'
          order by f.created_at desc,f.id limit 1;
        end if;
        if account is null then
        insert into public.resources(organization_id,resource_type,owner_membership_id)$new$);
  execute source;
end $migration$;

do $migration$
declare
  source text:=pg_get_functiondef('private.visit_check_in_targets(uuid,text,text)'::regprocedure);
  actor_anchor text:=$old$actor uuid:=private.field_actor(p_org,'visit.read');$old$;
  permission_anchor text:=$old$if actor is null or not private.intake_actor_can(p_org,actor,'visit.create') then$old$;
begin
  if position(actor_anchor in source)=0 or position(permission_anchor in source)=0 then raise exception 'Unexpected visit target search'; end if;
  source:=replace(source,actor_anchor,$new$module text:=case when p_mode in ('plan_account','plan_lead') then 'visit_plan' else 'visit' end;
  actor uuid:=private.field_actor(p_org,module||'.read');$new$);
  source:=replace(source,permission_anchor,$new$if actor is null or not private.intake_actor_can(p_org,actor,module||'.create') then$new$);
  source:=replace(source,$old$if p_mode='lead' then$old$,$new$if p_mode in ('lead','plan_lead') then$new$);
  execute replace(source,$old$elsif p_mode='account' then$old$,$new$elsif p_mode in ('account','plan_account') then$new$);
end $migration$;

do $migration$
declare
  source text:=pg_get_functiondef('private.field_reference_data_pre_catalogue(uuid,text,uuid,text)'::regprocedure);
  anchor text:=$old$where r.organization_id=p_org and p_mode='task' and private.field_link_allowed(p_org,actor,r.id)$old$;
begin
  if position(anchor in source)=0 then raise exception 'Unexpected task reference search'; end if;
  execute replace(source,anchor,$new$where r.organization_id=p_org and p_mode='task' and private.field_link_allowed(p_org,actor,r.id)
        and (l.id is null or (l.merged_into is null and l.lifecycle not in ('Disqualified','Converted')
          and exists(select 1 from private.lead_catalog(p_org) stage where stage.kind='stage'
            and stage.code=l.sales_stage and stage.behavior not in ('won','lost','closed'))))
        and (coalesce(p_search,'')='' or strpos(lower(concat_ws(' ',f.title,a.name,t.reference,l.prospect_name,
          case when l.id is not null then private.lead_number(l.display_number,l.ingested_at) end)),lower(left(p_search,120)))>0)$new$);
end $migration$;

do $migration$
declare
  source text:=pg_get_functiondef('private.field_workspace(uuid,text,jsonb)'::regprocedure);
  projection text:=$old$a.id account_id,a.name account_name,$old$;
  join_anchor text:=$old$where f.organization_id=p_org and f.kind=p_kind and r.archived_at is null$old$;
begin
  if position(projection in source)=0 or position(join_anchor in source)=0 then raise exception 'Unexpected field record projection'; end if;
  source:=replace(source,projection,$new$a.id account_id,a.name account_name,
      customer.details->>'city' account_city,customer.details->>'state' account_state,
      linked.resource_type related_kind,
      case when linked.id is not null then coalesce(linked_account.name,
        case when linked_lead.id is not null then private.lead_number(linked_lead.display_number,linked_lead.ingested_at)||' · '||linked_lead.prospect_name end,
        linked_tender.reference,linked_record.title) end related_name,
      contact.title contact_name,contact.details->>'designation' contact_role,
      visit_lead.prospect_name visit_lead_title,visit_lead.expected_value::text visit_lead_value,$new$);
  execute replace(source,join_anchor,$new$left join private.customer_master customer on (customer.organization_id,customer.account_id)=(a.organization_id,a.id)
    left join public.resources linked on p_kind='task' and (linked.organization_id,linked.id)=(p_org,f.parent_id)
      and private.field_link_allowed(p_org,actor,linked.id)
    left join public.accounts linked_account on (linked_account.organization_id,linked_account.id)=(linked.organization_id,linked.id)
    left join public.leads linked_lead on (linked_lead.organization_id,linked_lead.id)=(linked.organization_id,linked.id)
    left join private.tenders linked_tender on (linked_tender.organization_id,linked_tender.id)=(linked.organization_id,linked.id)
    left join private.sales_field_records linked_record on (linked_record.organization_id,linked_record.id)=(linked.organization_id,linked.id)
    left join lateral (
      select c.title,c.details from private.sales_field_records c
      where p_kind in ('visit_plan','visit') and (c.organization_id,c.id)=(p_org,
        substring(coalesce(nullif(f.details->>'contact',''),f.details->'contacts'->>0)
          from '^[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$')::uuid)
        and c.kind='contact' and private.contact_visible(p_org,actor,c.id)
    ) contact on true
    left join lateral (
      select l.prospect_name,l.expected_value
      from private.field_visit_leads v join public.leads l on (l.organization_id,l.id)=(v.organization_id,v.lead_id)
      where p_kind='visit' and (v.organization_id,v.visit_id)=(p_org,f.id)
        and (a.id is null or customer.details->>'is_provisional'='true')
        and private.field_link_allowed(p_org,actor,l.id)
      order by (l.id::text=f.details->>'lead') desc nulls last,l.id
      limit 1
    ) visit_lead on true
    where f.organization_id=p_org and f.kind=p_kind and r.archived_at is null$new$);
end $migration$;
