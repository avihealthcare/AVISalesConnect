-- Preserve legacy reservations and route new expense receipts through the same authenticated worker.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
select 'expense-receipts','expense-receipts',false,10485760,
  array(select mime from unnest(allowed_mime_types) mime where mime='application/pdf' or mime like 'image/%')
from storage.buckets where id='avi-file-quarantine';

create policy expense_receipts_block_application_roles
on storage.objects as restrictive for all to anon, authenticated
using (bucket_id <> 'expense-receipts') with check (bucket_id <> 'expense-receipts');

alter table private.file_upload_stages add column expense_receipt_path text,
  add constraint file_expense_receipt_path_check check (expense_receipt_path is null or purpose='receipt');
create unique index file_expense_receipt_path_unique on private.file_upload_stages(expense_receipt_path)
where expense_receipt_path is not null;

do $migration$
declare
  source text:=pg_get_functiondef('private.reserve_file_stage(uuid,uuid,uuid,text,text,text,bigint)'::regprocedure);
  anchor text:=$old$original_name, purpose, declared_mime, declared_size_bytes, expires_at
  ) values (
    p_org, p_parent, actor, display_name, p_purpose, p_mime, p_size, now() + interval '1 hour'$old$;
begin
  if position(anchor in source)=0 then raise exception 'Unexpected expense receipt reservation'; end if;
  execute replace(source,anchor,$new$original_name, purpose, declared_mime, declared_size_bytes, expires_at, expense_receipt_path
  ) values (
    p_org, p_parent, actor, display_name, p_purpose, p_mime, p_size, now() + interval '1 hour',
    case when p_purpose='receipt' and parent_type='expense_claim' then
      (select m.user_id::text from public.memberships m where (m.organization_id,m.id)=(p_org,actor))
      || '/' || to_char(now() at time zone 'UTC','YYYY-MM') || '/'
      || to_char(clock_timestamp() at time zone 'UTC','YYYYMMDDHH24MISSUS') || '-' || p_key::text || '-'
      || regexp_replace(display_name,'[^A-Za-z0-9._-]','_','g')
    end$new$);
end $migration$;

do $migration$
declare
  lookup_source text:=pg_get_functiondef('private.file_worker_lookup(uuid,uuid,uuid,boolean)'::regprocedure);
  transition_source text:=pg_get_functiondef('private.file_worker_transition(uuid,uuid,uuid,text,text,uuid,text,text)'::regprocedure);
  path_anchor text:=$old$'path', stage.organization_id::text || '/' || stage.object_token::text,$old$;
  object_anchor text:=$old$bucket_id = 'avi-file-quarantine'
            and name = stage.organization_id::text || '/' || stage.object_token::text$old$;
begin
  if position(path_anchor in lookup_source)=0 or position(object_anchor in transition_source)=0 then
    raise exception 'Unexpected file worker storage lookup';
  end if;
  execute replace(lookup_source,path_anchor,$new$
    'bucket', case when stage.expense_receipt_path is null then 'avi-file-quarantine' else 'expense-receipts' end,
    'path', coalesce(stage.expense_receipt_path,stage.organization_id::text || '/' || stage.object_token::text),$new$);
  execute replace(transition_source,object_anchor,$new$bucket_id = case when stage.expense_receipt_path is null then 'avi-file-quarantine' else 'expense-receipts' end
            and name = coalesce(stage.expense_receipt_path,stage.organization_id::text || '/' || stage.object_token::text)$new$);
end $migration$;

-- Approval and payment remain distinct. Reuse the versioned commands for bulk submission.
create function private.submit_daily_expenses(p_org uuid,p_actor uuid,p_key uuid,p_payload jsonb)
returns jsonb language plpgsql set search_path=pg_catalog as $$
declare
  ids uuid[];
  batch record;
  grouped jsonb;
  results jsonb:='[]';
begin
  if jsonb_typeof(p_payload->'entries') is distinct from 'array'
    or jsonb_array_length(p_payload->'entries') not between 1 and 500 then
    raise exception 'Choose between 1 and 500 draft expenses' using errcode='22023';
  end if;
  select array_agg(distinct value::uuid order by value::uuid) into ids from jsonb_array_elements_text(p_payload->'entries');
  perform 1 from private.expense_records r
    where (r.organization_id,r.owner_id)=(p_org,p_actor) and r.id=any(ids) order by r.id for update;
  if cardinality(ids)<>jsonb_array_length(p_payload->'entries') or
    (select count(*) from private.expense_records r where (r.organization_id,r.owner_id)=(p_org,p_actor)
      and r.id=any(ids) and r.status='Draft' and r.draft->>'entry_only'='true')<>cardinality(ids) then
    raise exception 'Choose your unused draft expenses' using errcode='22023';
  end if;
  for batch in
    with selected as (
      select r.id,date_trunc('month',(r.draft#>>'{lines,0,service_on}')::date::timestamp)::date service_month,
        r.draft->>'travel_id' travel from private.expense_records r where r.organization_id=p_org and r.id=any(ids)
    ), splits as (
      select *, (row_number() over(partition by service_month,travel order by id)-1)/100 chunk from selected
    )
    select service_month,travel,chunk,jsonb_agg(id order by id) entries
    from splits group by service_month,travel,chunk order by service_month,travel,chunk
  loop
    grouped:=private.run_expense_command(p_org,'group_claim',
      md5(p_key::text||':group:'||(batch.entries->>0))::uuid,
      jsonb_build_object('frequency','Monthly','period',batch.service_month,'travel_id',batch.travel,'entries',batch.entries));
    results:=results||jsonb_build_array(private.run_expense_command(p_org,'submit',
      md5(p_key::text||':submit:'||(batch.entries->>0))::uuid,
      jsonb_build_object('record',grouped->>'id','revision',grouped->>'revision')));
  end loop;
  return jsonb_build_object('id',results->0->'id','status',results->0->'status','submitted_count',jsonb_array_length(results));
end
$$;
revoke all on function private.submit_daily_expenses(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;

do $migration$
declare
  source text:=pg_get_functiondef('private.run_expense_command(uuid,text,uuid,jsonb)'::regprocedure);
  action_anchor text:=$old$'export_csv','create_travel','create_claim','log_expense','group_claim'$old$;
  branch_anchor text:=$old$  if p_action='export_csv' then
    if not private.expense_finance_access$old$;
  export_anchor text:=$old$l.service_on,o.base_currency as currency,l.claimed,fl.amount as allowed,$old$;
  export_filter text:=$old$and (p_payload->>'batch' is distinct from 'true' or (r.status in ('Approved for Payment','Partly Reimbursed')$old$;
begin
  if position(action_anchor in source)=0 or position(branch_anchor in source)=0
    or position(export_anchor in source)=0 or position(export_filter in source)=0 then
    raise exception 'Unexpected expense command or export definition';
  end if;
  source:=replace(source,action_anchor,$new$'export_csv','create_travel','create_claim','log_expense','group_claim','submit_entries'$new$);
  source:=replace(source,branch_anchor,$new$  if p_action='submit_entries' then
    result:=private.submit_daily_expenses(p_org,actor,p_key,p_payload);
  elsif p_action='export_csv' then
    if not private.expense_finance_access$new$);
  source:=replace(source,export_anchor,$new$l.service_on,o.base_currency as currency,l.claimed,fl.amount as allowed,
        l.mileage,case when l.mileage is not null then l.rate end mileage_rate,
        s.snapshot->'lines'->(l.line_number-1)->>'route_from' route_from,
        s.snapshot->'lines'->(l.line_number-1)->>'route_to' route_to,
        s.snapshot->'lines'->(l.line_number-1)->>'vehicle' vehicle,$new$);
  source:=replace(source,$old$join private.expense_finance_lines fl on (fl.organization_id,fl.record_id,fl.version,fl.line_id)=(l.organization_id,l.record_id,l.version,l.line_id)$old$,
    $new$join private.expense_finance_lines fl on (fl.organization_id,fl.record_id,fl.version,fl.line_id)=(l.organization_id,l.record_id,l.version,l.line_id)
      join private.expense_versions s on (s.organization_id,s.record_id,s.version)=(r.organization_id,r.id,r.version)$new$);
  execute replace(source,export_filter,$new$and (p_payload->>'month' is null or exists(
          select 1 from private.audit_events a
          where (a.organization_id,a.resource_id)=(r.organization_id,r.id)
            and a.action='expense.finance_approve' and a.redacted_details->>'version'=r.version::text
            and to_char(a.occurred_at at time zone o.timezone,'YYYY-MM')=p_payload->>'month'))
        and (p_payload->>'batch' is distinct from 'true' or (r.status in ('Approved for Payment','Partly Reimbursed')$new$);
end $migration$;

do $migration$
declare
  source text:=pg_get_functiondef('private.publish_operating_policy_settings(uuid,text,uuid,date,jsonb,uuid)'::regprocedure);
  anchor text:='perform private.validate_operating_policy(p_org,p_section,p_settings);';
begin
  if position(anchor in source)=0 then raise exception 'Unexpected expense policy publication'; end if;
  execute replace(source,anchor,anchor||$new$
  if p_section='expense' and not private.workspace_is_admin(p_org,actor) and
     (select coalesce(jsonb_agg(rule.item order by rule.item),'[]') from jsonb_array_elements(p_settings->'rules') as rule(item)
       where rule.item->>'calculation'='mileage') is distinct from
     (select coalesce(jsonb_agg(rule.item order by rule.item),'[]') from jsonb_array_elements(previous.settings->'rules') as rule(item)
       where rule.item->>'calculation'='mileage') then
    raise exception 'Only administrators can change mileage policy' using errcode='42501';
  end if;$new$);
end $migration$;

do $migration$
declare
  source text:=pg_get_functiondef('private.read_expense_workspace(uuid)'::regprocedure);
  scope_anchor text:=$old$and actor in (r.owner_id,r.approver_id,r.manager_id,r.senior_id,r.finance_id)$old$;
  metadata_anchor text:=$old$r.updated_at,p.display_name as owner_name,$old$;
  file_anchor text:=$old$where f.organization_id=r.organization_id and private.expense_receipt_source(r.organization_id,r.id,f.id,f.parent_resource_id)$old$;
begin
  if position(scope_anchor in source)=0 or position(metadata_anchor in source)=0 or position(file_anchor in source)=0 then
    raise exception 'Unexpected scoped expense workspace';
  end if;
  source:=replace(source,scope_anchor,$new$and (private.workspace_is_admin(p_org,actor)
            or actor in (r.owner_id,r.approver_id,r.manager_id,r.senior_id,r.finance_id))$new$);
  source:=replace(source,metadata_anchor,$new$r.updated_at,p.display_name as owner_name,
            (select sp.territory_region from private.workspace_staff_profiles sp
              where (sp.organization_id,sp.membership_id)=(r.organization_id,r.owner_id)) owner_territory,
            case when r.owner_id=actor and r.draft->>'entry_only'='true' and r.draft#>>'{lines,0,vehicle}' is not null
              and r.draft#>>'{lines,0,mileage}' is not null then
              round((r.draft#>>'{lines,0,mileage}')::numeric *
                (private.expense_entry_options(p_org,'rate',null,(r.draft#>>'{lines,0,service_on}')::date,
                  r.draft#>>'{lines,0,category}',r.draft#>>'{lines,0,geography}',r.draft#>>'{lines,0,vehicle}',null)->>'rate')::numeric,2)
            end draft_mileage_amount,
            coalesce((select jsonb_object_agg(ref.id,coalesce(a.name,
                concat_ws(' · ',va.name,v.title),ref.resource_type)) filter(where ref.id is not null)
              from jsonb_array_elements(coalesce(r.draft->'lines','[]')) line
              cross join lateral jsonb_array_elements_text(coalesce(line.value->'related','[]')) item
              join public.resources ref on (ref.organization_id,ref.id)=(r.organization_id,item.value::uuid)
                and ref.resource_type in ('account','visit') and private.field_link_allowed(p_org,actor,ref.id)
              left join public.accounts a on (a.organization_id,a.id)=(ref.organization_id,ref.id)
              left join private.sales_field_records v on (v.organization_id,v.id)=(ref.organization_id,ref.id) and ref.resource_type='visit'
              left join public.accounts va on (va.organization_id,va.id)=(v.organization_id,v.account_id)
                and private.customer_visible(p_org,actor,va.id)), '{}'::jsonb) related_labels,$new$);
  source:=replace(source,file_anchor,file_anchor||$new$
                 and private.expense_attachment_allowed(r.organization_id,r.id,actor,false)$new$);
  execute replace(source,$old$select to_jsonb(v)-array['organization_id','published_by','section']$old$,$new$
      select (to_jsonb(v)-array['organization_id','published_by','section'])
        || jsonb_build_object('published_by_name',private.lead_member_name(p_org,v.published_by))$new$);
end $migration$;

do $migration$
declare
  source text:=pg_get_functiondef('private.expense_entry_options(uuid,text,text,date,text,text,text,uuid)'::regprocedure);
  name_anchor text:=$old$t.reference||' · '||coalesce(t.title,t.authority),v.title) as name$old$;
  order_anchor text:=$old$order by r.id limit 100$old$;
begin
  if position(name_anchor in source)=0 or position(order_anchor in source)=0 then raise exception 'Unexpected expense record search'; end if;
  source:=replace(source,name_anchor,$new$t.reference||' · '||coalesce(t.title,t.authority),
      concat_ws(' · ',visited.name,v.title,(v.planned_at at time zone 'Asia/Kolkata')::date)) as name,
      v.planned_at visited_at$new$);
  source:=replace(source,$old$left join private.sales_field_records v on (r.organization_id,r.id)=(v.organization_id,v.id)$old$,
    $new$left join private.sales_field_records v on (r.organization_id,r.id)=(v.organization_id,v.id)
    left join public.accounts visited on (visited.organization_id,visited.id)=(v.organization_id,v.account_id)
      and private.customer_visible(p_org,actor,visited.id)$new$);
  source:=replace(source,$old$coalesce(a.name,l.prospect_name,t.reference||' '||coalesce(t.title,t.authority),v.title)$old$,
    $new$coalesce(a.name,l.prospect_name,t.reference||' '||coalesce(t.title,t.authority),concat_ws(' ',visited.name,v.title))$new$);
  source:=replace(source,$old$order by x.name,x.id$old$,$new$order by x.visited_at desc nulls last,x.name,x.id$new$);
  execute replace(source,order_anchor,$new$order by v.planned_at desc nulls last,r.id limit 100$new$);
end $migration$;

-- Every frozen line must identify the published policy revision that authorized it.
do $migration$
declare
  source text:=pg_get_functiondef('private.expense_calculate(private.expense_records,date)'::regprocedure);
  anchor text:='v_policy := private.expense_policy(p_record.organization_id,v_day);';
begin
  if position(anchor in source)=0 then raise exception 'Unexpected expense calculation definition'; end if;
  execute replace(source,anchor,anchor||$new$
    if v_policy.id is null then
      raise exception 'No published expense policy covers the service date on line %',v_line_no using errcode='22023';
    end if;$new$);
end $migration$;

do $migration$
declare
  source text:=pg_get_functiondef('private.validate_operating_policy(uuid,text,jsonb)'::regprocedure);
  loop_anchor text:=$old$select value from jsonb_array_elements(p_settings->'categories')$old$;
  group_anchor text:=$old$from jsonb_array_elements(p_settings->'categories') group by value->>'code'$old$;
begin
  if position(loop_anchor in source)=0 or position(group_anchor in source)=0 then
    raise exception 'Unexpected expense policy category validator';
  end if;
  source:=replace(source,loop_anchor,$new$select category.item from jsonb_array_elements(p_settings->'categories') as category(item)$new$);
  execute replace(source,group_anchor,$new$from jsonb_array_elements(p_settings->'categories') as category(item) group by category.item->>'code'$new$);
end $migration$;
