alter table private.expense_records drop constraint expense_records_routing_stage_check,
  add check (routing_stage in ('travel','manager','senior','finance')),
  add column senior_id uuid,
  add foreign key (organization_id,senior_id) references public.memberships(organization_id,id),
  add check (senior_id is null or (senior_id<>owner_id and senior_id is distinct from manager_id and senior_id is distinct from finance_id));
alter table private.expense_finance_lines add column adjustment_reason text check(length(adjustment_reason)<=500);
alter table private.expense_movements add column payment_mode text
  check(payment_mode in ('NEFT','RTGS','UPI','Payroll'));
create table private.expense_entry_groups (
  organization_id uuid not null,
  entry_id uuid not null,
  claim_id uuid not null,
  source_line_id uuid not null,
  receipt_id uuid references private.file_upload_stages(id),
  primary key (organization_id,entry_id,claim_id),
  foreign key (organization_id,entry_id) references private.expense_records(organization_id,id),
  foreign key (organization_id,claim_id) references private.expense_records(organization_id,id),
  check (entry_id<>claim_id)
);
create index expense_entry_groups_claim on private.expense_entry_groups(organization_id,claim_id);
create trigger expense_entry_groups_append_only before update or delete or truncate on private.expense_entry_groups
  for each statement execute function private.reject_mutation();
create table private.expense_finance_grants (
  organization_id uuid not null,
  membership_id uuid not null,
  primary key (organization_id,membership_id),
  foreign key (organization_id,membership_id) references public.memberships(organization_id,id)
);
alter table private.expense_entry_groups enable row level security;
alter table private.expense_finance_grants enable row level security;
revoke all on private.expense_entry_groups,private.expense_finance_grants from public,anon,authenticated,service_role;

create function private.expense_finance_access(p_org uuid,p_actor uuid) returns boolean
language sql stable set search_path=pg_catalog as $$
  select p_actor is not null and (private.workspace_is_admin(p_org,p_actor) or exists (
    select 1 from private.expense_finance_grants where (organization_id,membership_id)=(p_org,p_actor)
  ))
$$;
revoke all on function private.expense_finance_access(uuid,uuid) from public,anon,authenticated,service_role;

create function private.expense_categories(p_rules jsonb) returns jsonb
language sql immutable set search_path=pg_catalog as $$
  select coalesce(jsonb_agg(item order by item->>'label'),'[]') from (
    select distinct on (item->>'code') item from (
      select jsonb_build_object('code',code,'label',label,'active',true,'route',route,'calculation',calculation) item,1 rank
      from (values
        ('LOCAL_CONVEYANCE','Local Conveyance',true,'actual'),('FUEL','Petrol or Diesel',true,'actual'),
        ('MILEAGE','Kilometre-Based Travel',true,'mileage'),('TAXI','Taxi',true,'actual'),
        ('AUTO','Auto Rickshaw',true,'actual'),('TRAIN','Train',true,'actual'),('BUS','Bus',true,'actual'),
        ('AIRFARE','Airfare',true,'actual'),('HOTEL','Hotel',false,'actual'),('FOOD','Food',false,'actual'),
        ('DAILY_ALLOWANCE','Daily Allowance',false,'daily'),('PARKING','Parking',false,'actual'),
        ('TOLL','Toll',true,'actual'),('CUSTOMER_MEETING','Customer Meeting Expense',false,'actual'),
        ('EXHIBITION','Exhibition Expense',false,'actual'),('OTHER','Other',false,'actual')
      ) defaults(code,label,route,calculation)
      union all select value,2 from jsonb_array_elements(coalesce(p_rules,'[]'))
    ) x order by item->>'code',rank desc
  ) y
$$;
revoke all on function private.expense_categories(jsonb) from public,anon,authenticated,service_role;

create function private.expense_link_ids(p_org uuid,p_actor uuid,p_ids jsonb,p_types text[]) returns jsonb
language plpgsql stable set search_path=pg_catalog as $$
declare refs jsonb := coalesce(p_ids,'[]'); item text;
begin
  if jsonb_typeof(refs)<>'array' or jsonb_array_length(refs)>30 then
    raise exception 'Choose up to 30 related CRM records' using errcode='22023';
  end if;
  for item in select jsonb_array_elements_text(refs) loop
    if not exists(select 1 from public.resources where (organization_id,id)=(p_org,item::uuid)
      and resource_type=any(p_types) and private.field_link_allowed(p_org,p_actor,id)) then
      raise exception 'Related CRM record is outside your access' using errcode='42501';
    end if;
  end loop;
  return refs;
end
$$;
revoke all on function private.expense_link_ids(uuid,uuid,jsonb,text[]) from public,anon,authenticated,service_role;

create function private.expense_receipt_source(p_org uuid,p_claim uuid,p_file uuid,p_parent uuid) returns boolean
language sql stable set search_path=pg_catalog as $$
  select p_claim=p_parent or exists (
    select 1 from private.expense_entry_groups g
    where (g.organization_id,g.claim_id,g.entry_id,g.receipt_id)=(p_org,p_claim,p_parent,p_file)
  )
$$;
revoke all on function private.expense_receipt_source(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;

create or replace function private.expense_document(p_org uuid,p_record uuid,p_stage uuid) returns text
language sql stable set search_path=pg_catalog as $$
  select f.sha256 from private.file_upload_stages s join private.file_upload_objects f on f.stage_id=s.id
  where s.organization_id=p_org and s.id=p_stage
    and private.expense_receipt_source(p_org,p_record,p_stage,s.parent_resource_id)
    and s.purpose in ('receipt','business_document')
    and (f.verdict='clean' or f.format_validated_at is not null)
$$;


create or replace function private.validate_operating_policy(p_org uuid,p_section text,p_settings jsonb) returns void
language plpgsql security invoker set search_path=pg_catalog as $$
declare
  item jsonb;
  field text;
  value text;
  primary_member uuid;
  alternate_member uuid;
  subject_member uuid;
  decimal_pattern constant text := '^(0|[1-9][0-9]{0,15})([.][0-9]{1,2})?$';
  scope_pattern constant text := '^([A-Z][A-Z0-9_-]{0,30}|[*])$';
begin
  if jsonb_typeof(p_settings) is distinct from 'object' or octet_length(p_settings::text)>65536
     or p_settings - array['rules','routes','categories','approval_threshold'] <> '{}'::jsonb
     or jsonb_typeof(p_settings->'routes') is distinct from 'array'
     or jsonb_typeof(p_settings->'rules') is distinct from 'array' then
    raise exception 'Invalid policy settings' using errcode='22023';
  end if;
  if jsonb_array_length(p_settings->'routes')>100 or jsonb_array_length(p_settings->'rules')>200
     or (p_section='tender' and jsonb_array_length(p_settings->'rules')<>0) then
    raise exception 'Invalid number of policy rows' using errcode='22023';
  end if;

  if p_section='tender' and (p_settings ? 'categories' or p_settings ? 'approval_threshold') then
    raise exception 'Travel and expense settings require an expense policy' using errcode='22023';
  end if;
  if p_settings->>'approval_threshold' is not null then
    perform private.expense_money(p_settings->>'approval_threshold','senior approval threshold');
  end if;
  if p_settings ? 'categories' then
    if jsonb_typeof(p_settings->'categories')<>'array' or jsonb_array_length(p_settings->'categories')>100 then
      raise exception 'Invalid expense categories' using errcode='22023';
    end if;
    for item in select value from jsonb_array_elements(p_settings->'categories') loop
      if coalesce(item->>'code','') !~ '^[A-Z][A-Z0-9_-]{0,30}$' or coalesce(length(btrim(item->>'label')),0) not between 1 and 100
        or coalesce(item->>'calculation','') not in ('actual','mileage','daily')
        or (item->>'cap_scope' is not null and item->>'cap_scope' not in ('Day','Claim'))
        or jsonb_typeof(item->'active') is distinct from 'boolean' or jsonb_typeof(item->'route') is distinct from 'boolean' then
        raise exception 'Enter a valid category code, name, and calculation' using errcode='22023';
      end if;
      if item->>'receipt_threshold' is not null then perform private.expense_money(item->>'receipt_threshold','receipt threshold'); end if;
      if item->>'cap' is not null then perform private.expense_money(item->>'cap','category limit'); end if;
    end loop;
    if exists(select 1 from jsonb_array_elements(p_settings->'categories') group by value->>'code' having count(*)>1) then
      raise exception 'Duplicate expense category' using errcode='22023';
    end if;
  end if;

  for item in select elem from jsonb_array_elements(p_settings->'rules') as rules(elem) loop
    if jsonb_typeof(item) is distinct from 'object' or item - array[
      'category','grade','geography','travel_type','calculation','rate','cap','receipt_threshold',
      'tax_included','prepayment_allowed','exception_allowed','travel_approval_required','partial_day','effective_to'
    ] <> '{}'::jsonb then
      raise exception 'Invalid expense policy row' using errcode='22023';
    end if;
    foreach field in array array['category','grade','geography','travel_type'] loop
      value := item->>field;
      if jsonb_typeof(item->field) is distinct from 'string' or value !~ scope_pattern
         or (field='category' and value='*') then
        raise exception 'Use a valid expense category and scope' using errcode='22023';
      end if;
    end loop;
    if coalesce(item->>'calculation','') not in ('actual','mileage','daily')
       or coalesce(item->>'partial_day','') not in ('none','half') then
      raise exception 'Invalid expense calculation' using errcode='22023';
    end if;
    if nullif(item->>'effective_to','') is not null and not isfinite((item->>'effective_to')::date) then
      raise exception 'Enter a valid rate end date' using errcode='22023';
    end if;
    foreach field in array array['rate','cap','receipt_threshold'] loop
      if item->>field is not null and (jsonb_typeof(item->field) <> 'string' or item->>field !~ decimal_pattern) then
        raise exception 'Enter a nonnegative amount with up to two decimal places' using errcode='22023';
      end if;
    end loop;
    if (item->>'calculation'='actual') <> (item->>'rate' is null)
       or (item->>'calculation'<>'daily' and item->>'partial_day'<>'none') then
      raise exception 'Rate and partial-day rule must match the calculation' using errcode='22023';
    end if;
    foreach field in array array['tax_included','prepayment_allowed','exception_allowed','travel_approval_required'] loop
      if jsonb_typeof(item->field) is distinct from 'boolean' then
        raise exception 'Invalid expense policy option' using errcode='22023';
      end if;
    end loop;
  end loop;

  if exists (
    select 1 from jsonb_array_elements(p_settings->'rules') as rules(elem)
    group by elem->>'category',elem->>'grade',elem->>'geography',elem->>'travel_type' having count(*)>1
  ) then raise exception 'Duplicate expense policy scope' using errcode='22023'; end if;

  if exists (
    with candidates as (
      select position, elem->>'category' as category, elem->>'grade' as grade,
        elem->>'geography' as geography, elem->>'travel_type' as travel,
        ((elem->>'grade'<>'*')::int + (elem->>'geography'<>'*')::int + (elem->>'travel_type'<>'*')::int) as specificity
      from jsonb_array_elements(p_settings->'rules') with ordinality as rules(elem,position)
    )
    select 1 from candidates a join candidates b on a.position < b.position
      and a.category=b.category and a.specificity=b.specificity
      and (a.grade=b.grade or '*' in (a.grade,b.grade))
      and (a.geography=b.geography or '*' in (a.geography,b.geography))
      and (a.travel=b.travel or '*' in (a.travel,b.travel))
  ) then raise exception 'Expense rules overlap at the same scope priority' using errcode='22023'; end if;

  for item in select elem from jsonb_array_elements(p_settings->'routes') as routes(elem) loop
    if jsonb_typeof(item) is distinct from 'object'
       or item - array['process','subject','primary','alternate','limit'] <> '{}'::jsonb
       or (p_section='tender' and coalesce(item->>'process','') not in ('bid','submission','waiver'))
       or (p_section='expense' and coalesce(item->>'process','') not in ('travel','manager','senior','finance')) then
      raise exception 'Invalid approval route' using errcode='22023';
    end if;
    primary_member := nullif(item->>'primary','')::uuid;
    alternate_member := nullif(item->>'alternate','')::uuid;
    subject_member := nullif(item->>'subject','')::uuid;
    if primary_member is null or primary_member=alternate_member
       or subject_member=primary_member or subject_member=alternate_member
       or not exists (select 1 from public.memberships m where m.organization_id=p_org and m.id=primary_member and m.status='Active')
       or (alternate_member is not null and not exists (
         select 1 from public.memberships m where m.organization_id=p_org and m.id=alternate_member and m.status='Active'))
       or (subject_member is not null and not exists (
         select 1 from public.memberships m where m.organization_id=p_org and m.id=subject_member and m.status='Active')) then
      raise exception 'Choose distinct active staff from this organization' using errcode='22023';
    end if;
    if item->>'limit' is not null and (jsonb_typeof(item->'limit') <> 'string' or item->>'limit' !~ decimal_pattern) then
      raise exception 'Invalid approval amount limit' using errcode='22023';
    end if;
  end loop;
  if exists (
    select 1 from jsonb_array_elements(p_settings->'routes') as routes(elem)
    group by elem->>'process',nullif(elem->>'subject','')::uuid having count(*)>1
  ) then raise exception 'Duplicate approval route' using errcode='22023'; end if;
end
$$;

create or replace function private.publish_operating_policy_settings(
  p_org uuid,p_section text,p_expected uuid,p_effective_on date,p_settings jsonb,p_key uuid
) returns uuid
language plpgsql security definer set search_path=pg_catalog as $$
declare
  actor uuid := case when p_section='expense' and private.expense_finance_access(p_org,private.expense_actor(p_org)) then private.expense_actor(p_org) else private.policy_settings_actor(p_org) end;
  previous private.operating_policy_versions%rowtype;
  receipt private.operation_receipts%rowtype;
  payload_hash text;
  saved_id uuid;
  business_date date;
begin
  if actor is null then raise exception 'Policy settings access denied' using errcode='42501'; end if;
  if p_key is null or p_section is null or p_section not in ('expense','tender')
     or p_effective_on is null or not isfinite(p_effective_on) then
    raise exception 'Invalid policy revision' using errcode='22023';
  end if;
  perform 1 from public.memberships where organization_id=p_org and id=actor and status='Active' for share;
  if not found then raise exception 'Policy settings access denied' using errcode='42501'; end if;

  perform pg_advisory_xact_lock(hashtextextended(actor::text || ':' || p_key::text,0));
  payload_hash := encode(sha256(convert_to(jsonb_build_array(
    p_section,p_expected,p_effective_on - date '2000-01-01',p_settings
  )::text,'UTF8')),'hex');
  select * into receipt from private.operation_receipts
  where organization_id=p_org and actor_membership_id=actor and operation_key=p_key;
  if found then
    if receipt.command_type<>'admin.policy.publish' or receipt.request_hash<>payload_hash then
      raise sqlstate 'PT409' using message='Operation key is already in use';
    end if;
    return (receipt.response_snapshot->>'id')::uuid;
  end if;
  perform pg_advisory_xact_lock(hashtext('avi-operating-policy:' || p_section),hashtext(p_org::text));
  if (case when p_section='expense' and private.expense_finance_access(p_org,private.expense_actor(p_org)) then private.expense_actor(p_org) else private.policy_settings_actor(p_org) end) is distinct from actor then
    raise exception 'Policy settings access denied' using errcode='42501';
  end if;
  select * into previous from private.operating_policy_versions
  where organization_id=p_org and section=p_section order by revision desc limit 1;
  if previous.id is distinct from p_expected then
    raise sqlstate 'PT409' using message='Policy changed. Reload and review the latest revision.';
  end if;
  select (now() at time zone timezone)::date into business_date from public.organizations where id=p_org;
  if p_effective_on<business_date then
    raise exception 'The effective date cannot be in the past' using errcode='22023';
  end if;
  if p_section='expense' and exists(select 1 from jsonb_array_elements(p_settings->'rules')
    where nullif(value->>'effective_to','')::date<p_effective_on) then
    raise exception 'A mileage rate cannot end before its effective date' using errcode='22023';
  end if;
  perform private.validate_operating_policy(p_org,p_section,p_settings);
  insert into private.operating_policy_versions(organization_id,section,revision,effective_on,settings,published_by)
  values(p_org,p_section,coalesce(previous.revision,0)+1,p_effective_on,p_settings,actor)
  returning id into saved_id;
  insert into private.audit_events(organization_id,actor_membership_id,action,request_id,redacted_details)
  values(p_org,actor,'admin.policy.publish',p_key,jsonb_build_object('section',p_section,'version_id',saved_id,'previous_version_id',previous.id));
  insert into private.operation_receipts(organization_id,actor_membership_id,operation_key,command_type,request_hash,response_snapshot)
  values(p_org,actor,p_key,'admin.policy.publish',payload_hash,jsonb_build_object('id',saved_id));
  return saved_id;
end
$$;

create or replace function private.expense_travel_draft(p_data jsonb) returns jsonb
language plpgsql immutable set search_path=pg_catalog as $$
declare
  starts date := (p_data->>'starts')::date;
  ends date := (p_data->>'ends')::date;
  title text := btrim(p_data->>'title');
  geography text := upper(btrim(p_data->>'geography'));
  travel_type text := upper(btrim(p_data->>'travel_type'));
  purpose text := btrim(p_data->>'purpose');
  budget jsonb := p_data->'budget';
  estimated numeric := case when budget is null then private.expense_money(p_data->>'estimated','travel estimate') else
    private.expense_money(budget->>'travel','travel budget')+
    private.expense_money(budget->>'hotel','hotel budget')+
    private.expense_money(budget->>'allowance','daily allowance budget') end;
  requested_advance numeric := private.expense_money(coalesce(nullif(p_data->>'requested_advance',''),'0'),'requested advance');
begin
  if starts is null or ends is null or not isfinite(starts) or not isfinite(ends) or ends<starts
    or coalesce(length(title),0) not between 1 and 120 or coalesce(length(purpose),0) not between 1 and 500
    or coalesce(geography,'') !~ '^[A-Z][A-Z0-9_-]{0,30}$'
    or coalesce(travel_type,'') !~ '^[A-Z][A-Z0-9_-]{0,30}$'
    or length(coalesce(p_data->>'retrospective_reason',''))>500 or requested_advance>estimated then
    raise exception 'Enter travel dates, purpose, geography and travel type' using errcode='22023';
  end if;
  if nullif(p_data->>'departure','') is not null or nullif(p_data->>'return_at','') is not null then
    if coalesce(p_data->>'departure','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$'
      or coalesce(p_data->>'return_at','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$'
      or (p_data->>'return_at')::timestamp<(p_data->>'departure')::timestamp
      or (p_data->>'departure')::timestamp::date<>starts or (p_data->>'return_at')::timestamp::date<>ends then
      raise exception 'Enter departure and return times in the travel date range' using errcode='22023';
    end if;
  end if;
  if length(coalesce(p_data->>'destination',''))>150 or length(coalesce(p_data->>'itinerary',''))>1500 then
    raise exception 'Keep the destination and itinerary within the displayed limits' using errcode='22023';
  end if;
  return jsonb_build_object('destination',nullif(btrim(p_data->>'destination'),''),
    'departure',nullif(p_data->>'departure',''),'return_at',nullif(p_data->>'return_at',''),'budget',budget,
    'related',coalesce(p_data->'related','[]'),'itinerary',nullif(btrim(p_data->>'itinerary'),''),
    'title',title,'starts',starts,'ends',ends,'purpose',purpose,
    'geography',geography,'travel_type',travel_type,'estimated',estimated,'requested_advance',requested_advance,
    'retrospective_reason',nullif(btrim(p_data->>'retrospective_reason'),''));
end
$$;

create or replace function private.expense_claim_draft(p_data jsonb,p_previous jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare
  line jsonb;
  lines jsonb := '[]'::jsonb;
  title text := btrim(p_data->>'title');
  line_id uuid;
begin
  if coalesce(length(title),0) not between 1 and 120 or jsonb_typeof(p_data->'lines') is distinct from 'array'
     or jsonb_array_length(p_data->'lines')>100 then
    raise exception 'Enter a claim title and up to 100 expense lines' using errcode='22023';
  end if;
  for line in select value from jsonb_array_elements(p_data->'lines') loop
    if jsonb_typeof(line) <> 'object' then raise exception 'Invalid expense line' using errcode='22023'; end if;
    line_id := nullif(line->>'id','')::uuid;
    if line_id is null then
      line_id := gen_random_uuid();
    elsif not exists (select 1 from jsonb_array_elements(p_previous->'lines') where value->>'id'=line_id::text) then
      raise exception 'Invalid expense line identity' using errcode='22023';
    end if;
    if exists (select 1 from jsonb_array_elements(lines) where value->>'id'=line_id::text) then
      raise exception 'Expense lines must be distinct' using errcode='22023';
    end if;
    lines := lines || jsonb_build_array(jsonb_build_object(
      'route_from',nullif(btrim(line->>'route_from'),''),'route_to',nullif(btrim(line->>'route_to'),''),
      'vehicle',nullif(line->>'vehicle',''),'currency',coalesce(nullif(line->>'currency',''),'INR'),
      'fx_rate',nullif(line->>'fx_rate',''),'remarks',nullif(btrim(line->>'remarks'),''),
      'related',coalesce(line->'related','[]'),
      'id',line_id,'category',upper(btrim(line->>'category')),'service_on',line->>'service_on','vendor',btrim(line->>'vendor'),
      'purpose',btrim(line->>'purpose'),'reference',btrim(line->>'reference'),'cost_center',upper(btrim(line->>'cost_center')),
      'amount',line->>'amount','mileage',nullif(line->>'mileage',''),'days',nullif(line->>'days',''),
      'geography',upper(btrim(line->>'geography')),'travel_type',upper(btrim(line->>'travel_type')),
      'receipt_id',nullif(line->>'receipt_id','')::uuid,'exception_reason',nullif(btrim(line->>'exception_reason'),'')
    ));
  end loop;
  return jsonb_build_object('title',title,'source_line_ids',coalesce(p_previous->'source_line_ids','[]'),
    'entry_only',coalesce((p_previous->>'entry_only')::boolean,false),
    'frequency',coalesce(p_previous->>'frequency',p_data->>'frequency'),'period',coalesce(p_previous->>'period',p_data->>'period'),
    'travel_id',nullif(p_data->>'travel_id','')::uuid,'lines',lines);
end
$$;

create or replace function private.expense_calculate(p_record private.expense_records,p_today date) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare
  v_grade text;
  v_category jsonb;
  v_rate numeric;
  v_prior_allowances numeric;
  v_line jsonb;
  v_line_no int := 0;
  v_policy private.operating_policy_versions;
  v_travel private.expense_records;
  v_rule jsonb;
  v_day date;
  v_claimed numeric;
  v_allowed numeric;
  v_units numeric;
  v_receipt_hash text;
  v_dupe bool;
  v_total_claimed numeric := 0;
  v_total_allowed numeric := 0;
  v_result jsonb := '[]'::jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_record.organization_id::text||':expense-owner:'||p_record.owner_id::text,0));
  select grade into v_grade from private.expense_staff_grades
    where organization_id=p_record.organization_id and membership_id=p_record.owner_id;
  if p_record.draft->>'travel_id' is not null then
    select * into v_travel from private.expense_records
    where organization_id=p_record.organization_id and id=(p_record.draft->>'travel_id')::uuid
      and owner_id=p_record.owner_id and kind='travel' and status in ('Approved','Closed')
    for share;
    if not found then raise exception 'Choose approved travel for this claim' using errcode='22023'; end if;
  end if;
  if jsonb_array_length(p_record.draft->'lines')=0 then
    raise exception 'Add at least one expense line' using errcode='22023';
  end if;
  for v_line in select value from jsonb_array_elements(p_record.draft->'lines') loop
    v_line_no := v_line_no+1;
    v_day := (v_line->>'service_on')::date;
    if v_day is null or not isfinite(v_day)
       or coalesce(v_line->>'category','') !~ '^[A-Z][A-Z0-9_-]{0,30}$'
       or coalesce(v_line->>'geography','') !~ '^[A-Z][A-Z0-9_-]{0,30}$'
       or coalesce(v_line->>'travel_type','') !~ '^[A-Z][A-Z0-9_-]{0,30}$'
       or coalesce(length(v_line->>'vendor'),0)>120 or coalesce(length(v_line->>'exception_reason'),0)>500
       or coalesce(length(v_line->>'purpose'),0)>300 or coalesce(length(v_line->>'reference'),0)>120
       or coalesce(length(v_line->>'cost_center'),0)>60 then
      raise exception 'Line % needs a service date, category, geography and travel type',v_line_no using errcode='22023';
    end if;
    if v_travel.id is not null and (
      v_day not between (v_travel.draft->>'starts')::date and (v_travel.draft->>'ends')::date
      or v_line->>'geography'<>v_travel.draft->>'geography'
      or v_line->>'travel_type'<>v_travel.draft->>'travel_type') then
      raise exception 'Line % falls outside the approved travel dates or scope',v_line_no using errcode='22023';
    end if;
    v_policy := private.expense_policy(p_record.organization_id,v_day);
    select item into v_category from jsonb_array_elements(private.expense_categories(v_policy.settings->'categories')) item
      where item->>'code'=v_line->>'category';
    if v_category->>'active'='false' then raise exception 'Expense line % uses an inactive category',v_line_no using errcode='22023'; end if;
    if v_line->>'currency' is distinct from null and v_line->>'currency' !~ '^[A-Z]{3}$' then
      raise exception 'Choose a valid currency for line %',v_line_no using errcode='22023';
    end if;
    if (v_line->>'vehicle' is not null and v_line->>'vehicle' not in ('TWO_WHEELER','FOUR_WHEELER'))
       or length(coalesce(v_line->>'remarks',''))>500
       or greatest(length(coalesce(v_line->>'route_from','')),length(coalesce(v_line->>'route_to','')))>150 then
      raise exception 'Check mileage vehicle, route and remarks for line %',v_line_no using errcode='22023';
    end if;
    if v_policy.settings ? 'categories' and v_category->>'route'='true' and (v_line->>'route_from' is null or v_line->>'route_to' is null) then
      raise exception 'Enter travel from and to for line %',v_line_no using errcode='22023';
    end if;
    select elem into v_rule from jsonb_array_elements(v_policy.settings->'rules') as rules(elem)
    where elem->>'category'=v_line->>'category'
      and (elem->>'grade'='*' or elem->>'grade'=v_grade)
      and (elem->>'geography'='*' or elem->>'geography'=v_line->>'geography')
      and (elem->>'travel_type'='*' or elem->>'travel_type'=coalesce(v_line->>'vehicle',v_line->>'travel_type'))
      and (nullif(elem->>'effective_to','') is null or (elem->>'effective_to')::date>=v_day)
    order by ((elem->>'grade'<>'*')::int+(elem->>'geography'<>'*')::int+(elem->>'travel_type'<>'*')::int) desc
    limit 1;
    if v_rule is null then raise exception 'No effective policy matches expense line %',v_line_no using errcode='22023'; end if;
    if v_category is not null then
      v_rule := v_rule || jsonb_strip_nulls(jsonb_build_object('receipt_threshold',coalesce(v_rule->>'receipt_threshold',v_category->>'receipt_threshold')));
    end if;
    if v_day>p_today and not (v_rule->>'prepayment_allowed')::bool then
      raise exception 'Policy does not allow prepayment for line %',v_line_no using errcode='22023';
    end if;
    if v_travel.id is null and (v_rule->>'travel_approval_required')::bool then
      raise exception 'Policy requires approved travel for line %',v_line_no using errcode='22023';
    end if;
    if v_rule->>'calculation'='actual' then
      v_claimed := private.expense_money(v_line->>'amount','actual amount');
      if coalesce(v_line->>'currency','INR')<>'INR' then
        if coalesce(v_line->>'fx_rate','') !~ '^(0|[1-9][0-9]{0,5})([.][0-9]{1,6})?$' then
          raise exception 'Enter the INR conversion rate for line %',v_line_no using errcode='22023';
        end if;
        v_rate := (v_line->>'fx_rate')::numeric;
        if v_rate<=0 then raise exception 'The currency conversion rate must be positive' using errcode='22023'; end if;
        v_claimed := round(v_claimed*v_rate,2);
      end if;
    elsif v_rule->>'calculation'='mileage' then
      if coalesce(v_line->>'currency','INR')<>'INR' then
        raise exception 'Mileage is calculated in INR' using errcode='22023';
      end if;
      if coalesce(v_line->>'mileage','') !~ '^(0|[1-9][0-9]{0,8})([.][0-9]{1,3})?$'
        or (v_line->>'mileage')::numeric<=0 then
        raise exception 'Enter positive kilometres with up to three decimal places for line %',v_line_no using errcode='22023';
      end if;
      v_units := (v_line->>'mileage')::numeric;
      v_claimed := round(v_units*(v_rule->>'rate')::numeric,2);
    else
      if coalesce(v_line->>'currency','INR')<>'INR' then
        raise exception 'Daily allowances are calculated in INR' using errcode='22023';
      end if;
      v_units := private.expense_money(v_line->>'days','day fraction');
      if v_units<>1 and not (v_units=0.5 and v_rule->>'partial_day'='half') then
        raise exception 'Enter a day fraction covered by the policy for line %',v_line_no using errcode='22023';
      end if;
      v_claimed := round(v_units*(v_rule->>'rate')::numeric,2);
    end if;
    if v_claimed>=100000000000000 then raise exception 'Line % exceeds the supported amount',v_line_no using errcode='22023'; end if;
    v_allowed := least(v_claimed,(v_rule->>'cap')::numeric);
    if v_category->>'cap' is not null then
      select coalesce(sum((value->>'allowed')::numeric),0) into v_prior_allowances from jsonb_array_elements(v_result)
        where value->>'category'=v_line->>'category' and (v_category->>'cap_scope' is distinct from 'Day' or value->>'service_on'=v_line->>'service_on');
      if v_category->>'cap_scope'='Day' then
        v_prior_allowances := v_prior_allowances + (select coalesce(sum(l.allowance),0) from private.expense_records r
          join private.expense_submitted_lines l on (l.organization_id,l.record_id,l.version)=(r.organization_id,r.id,r.version)
          where r.organization_id=p_record.organization_id and r.owner_id=p_record.owner_id and r.id<>p_record.id
            and r.status not in ('Draft','Returned','Rejected','Cancelled') and l.category=v_line->>'category' and l.service_on=v_day);
      end if;
      v_allowed := least(v_allowed,greatest(0,(v_category->>'cap')::numeric-v_prior_allowances));
    end if;
    v_receipt_hash := private.expense_document(p_record.organization_id,p_record.id,(v_line->>'receipt_id')::uuid);
    if v_line->>'receipt_id' is not null and v_receipt_hash is null then
      raise exception 'Line % needs an available receipt from this claim',v_line_no using errcode='22023';
    end if;
    if v_receipt_hash is null and v_claimed>=(v_rule->>'receipt_threshold')::numeric
      and not ((v_rule->>'exception_allowed')::bool and v_line->>'exception_reason' is not null) then
      raise exception 'Policy requires a receipt for line %',v_line_no using errcode='22023';
    end if;
    select exists (
      select 1 from (
        select previous.value as prior from jsonb_array_elements(v_result) previous(value)
        union all
        select previous.value from private.expense_records r
          join private.expense_versions s on (s.organization_id,s.record_id,s.version)=(r.organization_id,r.id,r.version)
          cross join lateral jsonb_array_elements(s.snapshot->'lines') previous(value)
        where r.organization_id=p_record.organization_id and r.owner_id=p_record.owner_id and r.id<>p_record.id
          and r.kind='claim' and r.status not in ('Rejected','Cancelled')
      ) visible
      where (prior->>'service_on'=v_line->>'service_on' and prior->>'category'=v_line->>'category'
          and (prior->>'claimed')::numeric=v_claimed)
        or prior->>'receipt_hash'=v_receipt_hash
        or (coalesce(v_line->>'reference','')<>'' and lower(prior->>'reference')=lower(v_line->>'reference')
            and lower(prior->>'vendor')=lower(v_line->>'vendor'))
        or (coalesce(v_line->>'vendor','')<>'' and lower(prior->>'vendor')=lower(v_line->>'vendor')
        and prior->>'service_on'=v_line->>'service_on' and (prior->>'claimed')::numeric=v_claimed)
    ) into v_dupe;
    v_total_claimed := v_total_claimed+v_claimed;
    v_total_allowed := v_total_allowed+v_allowed;
    v_result := v_result || jsonb_build_array(v_line || jsonb_build_object(
      'number',v_line_no,'policy_id',v_policy.id,'rule',v_rule,'claimed',v_claimed,'allowed',v_allowed,
      'over_policy_limit',v_claimed>v_allowed,'receipt_hash',v_receipt_hash,'possible_duplicate',v_dupe,'exception_requested',v_receipt_hash is null
        and coalesce(v_claimed>=(v_rule->>'receipt_threshold')::numeric,false)));
  end loop;
  return (p_record.draft - 'lines') || jsonb_build_object(
    'lines',v_result,'claimed',v_total_claimed,'allowed',v_total_allowed,'grade',v_grade,
    'travel_version',v_travel.version);
end
$$;

create or replace function private.expense_attachment_allowed(p_org uuid,p_record uuid,p_actor uuid,p_write boolean) returns boolean
language sql stable set search_path=pg_catalog as $$
  select exists (
    select 1 from private.expense_records r
    where r.organization_id=p_org and r.id=p_record and (
      case when p_write then
        (r.owner_id=p_actor and r.status in ('Draft','Returned') and not exists (
          select 1 from private.expense_entry_groups g join private.expense_records host
            on (host.organization_id,host.id)=(g.organization_id,g.claim_id)
          where (g.organization_id,g.entry_id)=(p_org,p_record) and host.status<>'Cancelled'))
        or (r.finance_id=p_actor and (
          (r.kind='claim' and r.status in ('Approved for Payment','Partly Reimbursed','Reimbursed'))
          or (r.kind='travel' and r.status in ('Approved','Closed'))
        ))
      else p_actor in (r.owner_id,r.approver_id,r.manager_id,r.senior_id,r.finance_id)
      end
    )
  )
$$;

create or replace function private.file_worker_stage_base(p_user uuid, p_session uuid, p_stage uuid, p_download boolean)
returns private.file_upload_stages
language plpgsql security invoker set search_path = pg_catalog as $$
declare
  stage private.file_upload_stages%rowtype;
  actor uuid;
  parent_type text;
  parent_owner uuid;
begin
  if p_user is null or p_session is null or p_stage is null or p_download is null then
    raise exception 'File unavailable' using errcode = '42501';
  end if;
  select * into stage from private.file_upload_stages where id = p_stage for update;
  if not found or (not p_download and stage.expires_at <= now()) then
    raise exception 'File unavailable' using errcode = '42501';
  end if;

  perform 1 from auth.sessions
  where id = p_session and user_id = p_user
    and (not_after is null or not_after > now())
  for share;
  if not found then raise exception 'File unavailable' using errcode = '42501'; end if;

  select m.id into actor from public.memberships m
  where m.organization_id = stage.organization_id and m.user_id = p_user and m.status = 'Active'
  for share;
  if actor is null or (not p_download and actor <> stage.uploader_membership_id) then
    raise exception 'File unavailable' using errcode = '42501';
  end if;

  select r.resource_type,r.owner_membership_id into parent_type,parent_owner from public.resources r
  where r.id=stage.parent_resource_id and r.organization_id=stage.organization_id and r.archived_at is null
  for share;
  if not private.file_parent_allowed(stage.organization_id,stage.parent_resource_id,parent_type,parent_owner,actor,stage.purpose,p_download)
    and not (p_download and parent_type='expense_claim' and stage.purpose='receipt' and exists (
      select 1 from private.expense_entry_groups g where (g.organization_id,g.entry_id)=(stage.organization_id,stage.parent_resource_id)
        and private.expense_receipt_source(stage.organization_id,g.claim_id,stage.id,stage.parent_resource_id)
        and private.expense_attachment_allowed(stage.organization_id,g.claim_id,actor,false)
    ))
  then raise exception 'File unavailable' using errcode='42501'; end if;
  return stage;
end
$$;

create function private.expense_route_selected(p_org uuid,p_policy uuid,p_process text,p_owner uuid,p_exclude uuid,p_extra uuid,p_amount numeric)
returns uuid language sql stable set search_path=pg_catalog as $$
  with chosen as (
    select rule from private.operating_policy_versions v cross join lateral jsonb_array_elements(v.settings->'routes') rule
    where (v.organization_id,v.id)=(p_org,p_policy) and v.section='expense'
      and rule->>'process'=p_process and (rule->>'subject' is null or (rule->>'subject')::uuid=p_owner)
    order by (rule->>'subject' is not null) desc limit 1
  ), candidates as (
    select candidate.id,candidate.priority from chosen
    cross join lateral (values(1,(rule->>'primary')::uuid),(2,(rule->>'alternate')::uuid)) candidate(priority,id)
    where rule->>'limit' is null or p_amount<=(rule->>'limit')::numeric
    union all select r.manager_id,3 from private.reporting_lines r
    where (r.organization_id,r.member_id)=(p_org,p_owner) and p_process in ('travel','manager')
      and not exists(select 1 from chosen)
  ) select m.id from candidates c join public.memberships m on (m.organization_id,m.id)=(p_org,c.id)
  where m.status='Active' and 'expenses'=any(private.workspace_modules(p_org,m.id))
    and m.id<>p_owner and m.id is distinct from p_exclude and m.id is distinct from p_extra
    and (p_process<>'finance' or not exists(select 1 from private.operating_policy_versions v
      where (v.organization_id,v.id)=(p_org,p_policy) and v.settings ? 'categories')
      or private.expense_finance_access(p_org,m.id))
    and (p_process not in ('travel','manager') or private.field_team(p_org,m.id,p_owner)
      or exists(select 1 from chosen))
  order by c.priority limit 1
$$;
revoke all on function private.expense_route_selected(uuid,uuid,text,uuid,uuid,uuid,numeric) from public,anon,authenticated,service_role;

create or replace function private.run_expense_command(p_org uuid,p_action text,p_key uuid,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
  actor uuid := private.expense_actor(p_org);
  record private.expense_records;
  travel private.expense_records;
  original private.expense_movements;
  prior private.operation_receipts;
  policy private.operating_policy_versions;
  frozen jsonb;
  review_line jsonb;
  settlements jsonb;
  amount numeric;
  paid numeric;
  previously_issued numeric;
  available_advance numeric;
  movement_travel_id uuid;
  stage_id uuid;
  payment_date date;
  reference text;
  action_reason text;
  payload_hash text;
  result jsonb;
  resource_id_out uuid;
  day_today date;
  v_grade text;
  subject_id uuid;
  line_no integer;
  line_amount numeric;
  entry_ids uuid[];
  entry_row private.expense_records;
  group_lines jsonb;
  period_from date;
  period_to date;
  reference_code text;
  frequency text;
  owner_id_out uuid;
  prior_status text;
  payment_mode text;
  needs_senior boolean;
begin
  if actor is null then raise exception 'Expense command access denied' using errcode='42501'; end if;
  if p_key is null or jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>65536
    or p_action is null or p_action not in (
      'export_csv','create_travel','create_claim','log_expense','group_claim','set_grade','edit','revise_travel','submit','reroute','approve','return','reject','cancel','close','start_finance',
      'finance_approve','issue_advance','return_advance','advance','reimburse','reverse') then
    raise exception 'Invalid expense command' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text || actor::text || p_key::text,0));
  payload_hash := encode(sha256(convert_to(jsonb_build_array(p_action,p_payload)::text,'UTF8')),'hex');
  select * into prior from private.operation_receipts
    where organization_id=p_org and actor_membership_id=actor and operation_key=p_key;
  if found then
    if prior.command_type<>'expense.' || p_action or prior.request_hash<>payload_hash then
      raise exception 'This request key is already in use' using errcode='23505';
    end if;
    if p_action<>'export_csv' then return prior.response_snapshot; end if;
  end if;
  select (now() at time zone timezone)::date into day_today from public.organizations where id=p_org;
  action_reason := nullif(btrim(p_payload->>'reason'),'');
  if char_length(action_reason)>500 then raise exception 'Keep the reason within 500 characters' using errcode='22023'; end if;

  if p_action='export_csv' then
    if not private.expense_finance_access(p_org,actor) and not exists (select 1 from private.expense_records where organization_id=p_org and finance_id=actor and kind='claim') then
      raise exception 'Finance export access denied' using errcode='42501';
    end if;
    select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(export) order by export.claim,export.line_number),'[]'::jsonb)) into result
    from (
      select r.id as claim,r.version,l.line_id,l.line_number,l.category,l.cost_center,l.reference as line_reference,
        l.service_on,o.base_currency as currency,l.claimed,fl.amount as allowed,
        r.status,p.display_name as employee,r.draft->>'title' as title,ledger.advance_applied,ledger.reimbursed,
        r.allowed-ledger.advance_applied-ledger.reimbursed as outstanding,ledger.payment_references
      from private.expense_records r
      join private.expense_submitted_lines l on (l.organization_id,l.record_id,l.version)=(r.organization_id,r.id,r.version)
      join private.expense_finance_lines fl on (fl.organization_id,fl.record_id,fl.version,fl.line_id)=(l.organization_id,l.record_id,l.version,l.line_id)
      join public.organizations o on o.id=r.organization_id
      join public.memberships m on (m.organization_id,m.id)=(r.organization_id,r.owner_id)
      left join public.profiles p on p.id=m.user_id
      cross join lateral (
        select coalesce(sum(mv.amount) filter(where mv.kind='advance'),0) as advance_applied,
          coalesce(sum(mv.amount) filter(where mv.kind='reimbursement'),0) as reimbursed,
          coalesce(string_agg(mv.reference,', ' order by mv.created_at),'') as payment_references
        from private.expense_movements mv
        where (mv.organization_id,mv.record_id)=(r.organization_id,r.id) and mv.kind in ('advance','reimbursement')
          and not exists (select 1 from private.expense_movements rev where rev.organization_id=p_org and rev.reverses_id=mv.id)
      ) ledger
      where r.organization_id=p_org and (r.finance_id=actor or private.expense_finance_access(p_org,actor)) and r.kind='claim'
        and (p_payload->>'batch' is distinct from 'true' or (r.status in ('Approved for Payment','Partly Reimbursed')
          and r.allowed>ledger.advance_applied+ledger.reimbursed))
      order by r.id,l.line_number limit 10000
    ) export;
    if prior.id is null then
      insert into private.audit_events(organization_id,actor_membership_id,action,request_id,redacted_details)
        values(p_org,actor,'expense.export_csv',p_key,jsonb_build_object('line_count',jsonb_array_length(result->'rows')));
      insert into private.operation_receipts(organization_id,actor_membership_id,operation_key,command_type,request_hash,response_snapshot)
        values(p_org,actor,p_key,'expense.export_csv',payload_hash,'{}'::jsonb);
    end if;
    return result;
  elsif p_action='set_grade' then
    if not private.expense_finance_access(p_org,actor) then
      raise exception 'Grade administration access denied' using errcode='42501';
    end if;
    subject_id := (p_payload->>'membership')::uuid;
    v_grade := nullif(upper(btrim(p_payload->>'grade')),'');
    if not exists (select 1 from public.memberships where organization_id=p_org and id=subject_id and status='Active')
       or (v_grade is not null and v_grade !~ '^[A-Z][A-Z0-9_-]{0,30}$') then
      raise exception 'Choose an active staff member and a valid grade' using errcode='22023';
    end if;
    if v_grade is null then
      delete from private.expense_staff_grades where organization_id=p_org and membership_id=subject_id;
    else
      insert into private.expense_staff_grades values(p_org,subject_id,v_grade)
      on conflict (organization_id,membership_id) do update set grade=excluded.grade;
    end if;
    result := jsonb_build_object('membership',subject_id,'grade',v_grade);
  elsif p_action='group_claim' then
    frequency := p_payload->>'frequency';
    period_from := (p_payload->>'period')::date;
    if period_from is null or not isfinite(period_from) or coalesce(frequency,'') not in ('Weekly','Monthly')
      or jsonb_typeof(p_payload->'entries') is distinct from 'array' or jsonb_array_length(p_payload->'entries') not between 1 and 100 then
      raise exception 'Choose a week or month and up to 100 draft expenses' using errcode='22023';
    end if;
    if frequency='Weekly' then
      period_from := date_trunc('week',period_from)::date;
      period_to := period_from+6;
      reference_code := 'EXP-'||to_char(period_from,'IYYY-"W"IW');
    else
      period_from := date_trunc('month',period_from)::date;
      period_to := (period_from+interval '1 month')::date-1;
      reference_code := 'EXP-'||to_char(period_from,'YYYY-MON');
    end if;
    select array_agg(distinct value::uuid order by value::uuid) into entry_ids from jsonb_array_elements_text(p_payload->'entries');
    if cardinality(entry_ids)<>jsonb_array_length(p_payload->'entries') then
      raise exception 'Select each draft expense only once' using errcode='22023';
    end if;
    perform 1 from private.expense_records e where (e.organization_id,e.owner_id)=(p_org,actor) and e.id=any(entry_ids) order by e.id for update;
    if (select count(*) from private.expense_records e where (e.organization_id,e.owner_id)=(p_org,actor) and e.id=any(entry_ids)
      and e.status='Draft' and e.draft->>'entry_only'='true' and jsonb_array_length(e.draft->'lines')=1
      and (e.draft->'lines'->0->>'service_on')::date between period_from and period_to
      and not exists (select 1 from private.expense_entry_groups g join private.expense_records host
        on (host.organization_id,host.id)=(g.organization_id,g.claim_id)
        where (g.organization_id,g.entry_id)=(p_org,e.id) and host.status<>'Cancelled')
      and (e.draft->'lines'->0->>'receipt_id' is null or exists(select 1 from private.file_upload_stages f
        where (f.organization_id,f.parent_resource_id,f.id)=(p_org,e.id,(e.draft->'lines'->0->>'receipt_id')::uuid) and f.purpose='receipt'))
      and nullif(e.draft->>'travel_id','') is not distinct from nullif(p_payload->>'travel_id',''))<>cardinality(entry_ids) then
      raise exception 'Choose unused drafts in the same period and related trip' using errcode='22023';
    end if;
    select jsonb_agg(e.draft->'lines'->0 order by e.draft->'lines'->0->>'service_on',e.id) into group_lines
      from private.expense_records e where e.organization_id=p_org and e.id=any(entry_ids);
    insert into public.resources(organization_id,resource_type,owner_membership_id)
      values(p_org,'expense_claim',actor) returning id into resource_id_out;
    insert into private.expense_records(organization_id,id,owner_id,kind,draft)
      values(p_org,resource_id_out,actor,'claim',private.expense_claim_draft(jsonb_build_object(
        'title',reference_code||'-'||upper(left(resource_id_out::text,8)), 'frequency',frequency, 'period',period_from,
        'travel_id',p_payload->>'travel_id','lines',group_lines),jsonb_build_object('lines',group_lines,
          'source_line_ids',(select jsonb_agg(value->'id') from jsonb_array_elements(group_lines)))))
      returning * into record;
    insert into private.expense_entry_groups(organization_id,entry_id,claim_id,source_line_id,receipt_id)
      select p_org,e.id,record.id,(e.draft->'lines'->0->>'id')::uuid,(e.draft->'lines'->0->>'receipt_id')::uuid
      from private.expense_records e where e.organization_id=p_org and e.id=any(entry_ids);
  elsif p_action in ('create_travel','create_claim','log_expense') then
    owner_id_out := coalesce(nullif(p_payload->>'employee','')::uuid,actor);
    if owner_id_out<>actor and (not private.workspace_is_admin(p_org,actor) or p_action<>'log_expense'
       or not exists(select 1 from public.memberships m where (m.organization_id,m.id)=(p_org,owner_id_out) and m.status='Active')) then
      raise exception 'Only an administrator can log for active employees' using errcode='42501';
    end if;
    if p_action='create_travel' then
      perform private.expense_link_ids(p_org,actor,p_payload->'related',array['account','lead','tender']);
    else
      for review_line in select value from jsonb_array_elements(p_payload->'lines') loop
        perform private.expense_link_ids(p_org,actor,review_line->'related',array['account','lead','visit','tender']);
      end loop;
    end if;
    if p_action='log_expense' and (jsonb_array_length(p_payload->'lines')<>1
      or length(btrim(coalesce(p_payload->'lines'->0->>'purpose',''))) not between 1 and 300) then
      raise exception 'Enter a business purpose and one expense line' using errcode='22023';
    end if;
    insert into public.resources(organization_id,resource_type,owner_membership_id)
      values(p_org,case when p_action='create_travel' then 'travel_request' else 'expense_claim' end,owner_id_out)
      returning id into resource_id_out;
    insert into private.expense_records(organization_id,id,owner_id,kind,draft)
      values(p_org,resource_id_out,owner_id_out,case when p_action='create_travel' then 'travel' else 'claim' end,
      case when p_action='create_travel' then private.expense_travel_draft(p_payload) else private.expense_claim_draft(p_payload,jsonb_build_object('entry_only',p_action='log_expense')) end)
      returning * into record;
  else
    select * into record from private.expense_records
      where organization_id=p_org and id=(p_payload->>'record')::uuid
        and actor in (owner_id,approver_id,manager_id,senior_id,finance_id) for update;
    if not found then raise exception 'Expense record unavailable' using errcode='42501'; end if;
    if (p_payload->>'revision')::int is distinct from record.revision then
      raise exception 'This expense record changed. Reload and try again.' using errcode='40001';
    end if;
    if exists(select 1 from private.expense_entry_groups g join private.expense_records host
      on (host.organization_id,host.id)=(g.organization_id,g.claim_id)
      where (g.organization_id,g.entry_id)=(p_org,record.id) and host.status<>'Cancelled') then
      raise exception 'This expense is already in a claim' using errcode='22023';
    end if;
    prior_status := record.status;
    resource_id_out := record.id;
    policy := private.expense_policy(p_org,day_today);
    if p_action in ('start_finance','finance_approve','reimburse','advance','reverse','return_advance','issue_advance')
      and exists(select 1 from private.operating_policy_versions v where (v.organization_id,v.id)=(p_org,record.route_policy_id)
        and v.settings ? 'categories') and not private.expense_finance_access(p_org,actor) then
      raise exception 'Expense finance access is required' using errcode='42501';
    end if;
    if p_action in ('edit','revise_travel','submit','reroute','cancel','close') and record.owner_id<>actor then
      raise exception 'Only the requester can take this action' using errcode='42501';
    end if;

    case p_action
    when 'edit','revise_travel' then
      if (p_action='edit' and (record.status not in ('Draft','Returned','Pending Routing') or
        (record.status='Pending Routing' and record.routing_stage in ('senior','finance'))))
        or (p_action='revise_travel' and (record.kind<>'travel' or record.status<>'Approved' or action_reason is null)) then
        raise exception 'Only a draft or returned record can be edited' using errcode='22023';
      end if;
      record.status := 'Draft';
      record.approver_id := null;
      record.manager_id := null;
      record.finance_id := null;
      record.senior_id := null;
      record.route_policy_id := null;
      record.routing_stage := null;
      record.claimed := 0;
      record.allowed := 0;
      if record.kind='travel' then
        perform private.expense_link_ids(p_org,actor,p_payload->'related',array['account','lead','tender']);
      else
        for review_line in select value from jsonb_array_elements(p_payload->'lines') loop
          perform private.expense_link_ids(p_org,actor,review_line->'related',array['account','lead','visit','tender']);
        end loop;
        if record.draft->>'entry_only'='true' and (jsonb_array_length(p_payload->'lines')<>1
          or length(btrim(coalesce(p_payload->'lines'->0->>'purpose',''))) not between 1 and 300) then
          raise exception 'Enter one expense and its business purpose' using errcode='22023';
        end if;
        if exists (select 1 from private.expense_entry_groups g where (g.organization_id,g.claim_id)=(p_org,record.id)
          and not exists(select 1 from jsonb_array_elements(p_payload->'lines') line where (line->>'id')::uuid=g.source_line_id)) then
          raise exception 'Cancel the grouped draft to return its source expenses to the inbox' using errcode='22023';
        end if;
        if record.draft->>'frequency' is not null and exists(select 1 from jsonb_array_elements(p_payload->'lines') lr
          where (lr->>'service_on')::date not between (record.draft->>'period')::date and
            case when record.draft->>'frequency'='Weekly' then (record.draft->>'period')::date+6
             else ((record.draft->>'period')::date+interval '1 month')::date-1 end) then
          raise exception 'Expense date is outside this claim period' using errcode='22023';
        end if;
      end if;
      record.draft := case when record.kind='travel' then private.expense_travel_draft(p_payload) else private.expense_claim_draft(p_payload,record.draft) end;
      if record.kind='travel' and (select issued from private.expense_advance_totals(p_org,record.id))>(record.draft->>'requested_advance')::numeric then
        raise exception 'Return unused travel funds before lowering the approved advance ceiling' using errcode='22023';
      end if;
    when 'submit' then
      if record.draft->>'entry_only'='true' then
        raise exception 'Add this expense to a weekly or monthly claim first' using errcode='22023';
      end if;
      if record.status not in ('Draft','Returned') then
        raise exception 'Only a draft or returned record can be submitted' using errcode='22023';
      end if;
      if record.kind='travel' then
        if (record.draft->>'starts')::date<day_today and record.draft->>'retrospective_reason' is null then
          raise exception 'Enter an emergency reason for travel that already started' using errcode='22023';
        end if;
        amount := (record.draft->>'estimated')::numeric;
        frozen := record.draft || jsonb_build_object('claimed',amount,'allowed',amount);
        record.routing_stage := 'travel';
      else
        frozen := private.expense_calculate(record,day_today);
        record.routing_stage := 'manager';
      end if;
      record.claimed := (frozen->>'claimed')::numeric;
      record.allowed := (frozen->>'allowed')::numeric;
      record.version := record.version+1;
      record.manager_id := null;
      record.senior_id := null;
      record.finance_id := null;
      record.route_policy_id := policy.id;
      record.approver_id := private.expense_route_selected(p_org,policy.id,record.routing_stage,record.owner_id,null,null,record.claimed);
      record.status := case when record.approver_id is null then 'Pending Routing' else 'Submitted' end;
      insert into private.expense_versions(organization_id,record_id,version,route_policy_id,snapshot,snapshot_hash)
        values(p_org,record.id,record.version,policy.id,frozen,encode(sha256(convert_to(frozen::text,'UTF8')),'hex'));
      if record.kind='claim' then
        insert into private.expense_submitted_lines(organization_id,record_id,version,line_id,line_number,policy_id,
          category,service_on,purpose,vendor,reference,cost_center,mileage,rate,claimed,allowance,receipt_id,possible_duplicate)
        select p_org,record.id,record.version,(line->>'id')::uuid,(line->>'number')::int,(line->>'policy_id')::uuid,
          line->>'category',(line->>'service_on')::date,line->>'purpose',line->>'vendor',line->>'reference',line->>'cost_center',
          case when line->'rule'->>'calculation'='mileage' then (line->>'mileage')::numeric else null end,
          (line->'rule'->>'rate')::numeric,(line->>'claimed')::numeric,(line->>'allowed')::numeric,
          (line->>'receipt_id')::uuid,(line->>'possible_duplicate')::bool
        from jsonb_array_elements(frozen->'lines') as lines(line);
      end if;
    when 'reroute' then
      if record.kind='travel' and record.status in ('Approved','Closed') and not exists (
        select 1 from public.memberships where organization_id=p_org and id=record.finance_id and status='Active'
      ) then
        record.finance_id := private.expense_route_selected(p_org,policy.id,'finance',record.owner_id,record.approver_id,null,
          (record.draft->>'requested_advance')::numeric);
        record.route_policy_id := policy.id;
      else
      if record.status not in ('Pending Routing','Submitted','Manager Approved','Finance Review')
        or (record.status<>'Pending Routing' and exists(
          select 1 from public.memberships where organization_id=p_org and id=record.approver_id and status='Active'
            and 'expenses'=any(private.workspace_modules(p_org,id))
        )) then raise exception 'Rerouting is available when an approver is missing or inactive' using errcode='22023'; end if;
      record.route_policy_id := policy.id;
      record.approver_id := private.expense_route_selected(p_org,policy.id,record.routing_stage,record.owner_id,record.manager_id,record.senior_id,
        case when record.routing_stage='finance' then record.allowed else record.claimed end);
      if record.routing_stage='finance' then record.finance_id := record.approver_id; end if;
      record.status := case when record.approver_id is null then 'Pending Routing'
        when record.routing_stage='finance' then 'Manager Approved' else 'Submitted' end;
      end if;
    when 'approve' then
      if record.status<>'Submitted' or record.approver_id is distinct from actor or actor=record.owner_id then
        raise exception 'Only the assigned independent approver can approve this request' using errcode='42501';
      end if;
      if record.kind='travel' then
        record.status := 'Approved';
        record.approver_id := actor;
        record.finance_id := private.expense_route_selected(p_org,policy.id,'finance',record.owner_id,actor,null,
          (record.draft->>'requested_advance')::numeric);
      else
        select snapshot into frozen from private.expense_versions
          where organization_id=p_org and record_id=record.id and version=record.version;
        if exists (select 1 from jsonb_array_elements(frozen->'lines') l(value) where (value->>'exception_requested')::bool)
          and (p_payload->>'confirm_exceptions') is distinct from 'true' then
          raise exception 'Review and explicitly confirm receipt exceptions before approval' using errcode='22023';
        end if;
        if record.routing_stage='senior' then
          if actor=record.manager_id then raise exception 'Senior approval must be independent' using errcode='42501'; end if;
          record.senior_id := actor;
          needs_senior := false;
        else
          record.manager_id := actor;
          select * into policy from private.operating_policy_versions where organization_id=p_org and id=record.route_policy_id;
          needs_senior := coalesce(record.claimed>(policy.settings->>'approval_threshold')::numeric,false)
            or ((policy.settings ? 'categories' or exists(select 1 from jsonb_array_elements(policy.settings->'routes') where value->>'process'='senior'))
              and exists(select 1 from jsonb_array_elements(frozen->'lines')
                where value->>'over_policy_limit'='true' or value->>'exception_requested'='true'));
        end if;
        if needs_senior then
          record.routing_stage := 'senior';
          record.approver_id := private.expense_route_selected(p_org,policy.id,'senior',record.owner_id,record.manager_id,null,record.claimed);
          record.status := case when record.approver_id is null then 'Pending Routing' else 'Submitted' end;
        else
          record.routing_stage := 'finance';
          record.route_policy_id := policy.id;
          record.finance_id := private.expense_route_selected(p_org,policy.id,'finance',record.owner_id,record.manager_id,record.senior_id,record.allowed);
          record.approver_id := record.finance_id;
          record.status := case when record.finance_id is null then 'Pending Routing' else 'Manager Approved' end;
        end if;
      end if;
    when 'start_finance' then
      if record.status<>'Manager Approved' or record.finance_id is distinct from actor
        or actor in (record.owner_id,record.manager_id,record.senior_id) then
        raise exception 'Only the assigned independent finance reviewer can begin review' using errcode='42501';
      end if;
      record.status := 'Finance Review';
    when 'finance_approve' then
      if record.status<>'Finance Review' or record.finance_id is distinct from actor
        or actor in (record.owner_id,record.manager_id,record.senior_id) then
        raise exception 'Only the assigned independent finance reviewer can approve payment' using errcode='42501';
      end if;
      select snapshot into frozen from private.expense_versions
        where organization_id=p_org and record_id=record.id and version=record.version;
      settlements := p_payload->'allowances';
      if jsonb_typeof(settlements) is distinct from 'array' or jsonb_array_length(settlements)<>jsonb_array_length(frozen->'lines') then
        raise exception 'Review the allowed amount for each expense line' using errcode='22023';
      end if;
      amount := 0;
      line_no := 0;
      for review_line in select value from jsonb_array_elements(frozen->'lines') loop
        line_amount := private.expense_money(settlements->>line_no,'line allowance');
        if line_amount>(review_line->>'allowed')::numeric then
          raise exception 'Line allowances cannot exceed the reviewed policy amount' using errcode='22023';
        end if;
        insert into private.expense_finance_lines(organization_id,record_id,version,line_id,amount,actor_id,adjustment_reason)
          values(p_org,record.id,record.version,(review_line->>'id')::uuid,line_amount,actor,
            case when line_amount<(review_line->>'allowed')::numeric then action_reason end);
        amount := amount+line_amount;
        line_no := line_no+1;
      end loop;
      if amount<record.allowed and action_reason is null then
        raise exception 'Enter a reason for reducing the approved allowance' using errcode='22023';
      end if;
      record.allowed := amount;
      record.status := case when amount>0 then 'Approved for Payment' else 'Closed' end;
    when 'return','reject' then
      if record.status not in ('Submitted','Manager Approved','Finance Review') or record.approver_id is distinct from actor
        or actor=record.owner_id or (record.routing_stage='finance' and actor=record.manager_id) then
        raise exception 'Only the assigned independent reviewer can take this action' using errcode='42501';
      end if;
      if action_reason is null then raise exception 'Enter a reason for returning or rejecting this record' using errcode='22023'; end if;
      record.status := case when p_action='return' then 'Returned' else 'Rejected' end;
    when 'cancel' then
      if record.status not in ('Draft','Returned','Submitted','Pending Routing','Approved') or action_reason is null
        or (record.kind='travel' and (select issued from private.expense_advance_totals(p_org,record.id))>0)
        or (record.kind='travel' and exists (select 1 from private.expense_records c
          where c.organization_id=p_org and c.kind='claim' and c.draft->>'travel_id'=record.id::text
            and c.status not in ('Draft','Returned','Rejected','Cancelled'))) then
        raise exception 'This record cannot be cancelled. A cancellation reason is required.' using errcode='22023';
      end if;
      record.status := 'Cancelled';
    when 'close' then
      if record.kind<>'travel' or record.status<>'Approved' or (record.draft->>'ends')::date>day_today then
        raise exception 'Only completed approved travel can be closed' using errcode='22023';
      end if;
      record.status := 'Closed';
    when 'issue_advance','return_advance' then
      if record.kind<>'travel' or (record.status<>'Approved' and (record.status<>'Closed' or p_action='issue_advance'))
        or record.finance_id is distinct from actor or actor in (record.owner_id,record.approver_id) then
        raise exception 'Only assigned independent finance can manage this travel advance' using errcode='42501';
      end if;
      stage_id := (p_payload->>'evidence')::uuid;
      payment_date := (p_payload->>'payment_date')::date;
      reference := btrim(p_payload->>'reference');
      amount := private.expense_money(p_payload->>'amount','advance amount');
      if payment_date is null or not isfinite(payment_date) or payment_date>day_today
        or coalesce(length(reference),0) not between 1 and 120 or amount<=0
        or private.expense_document(p_org,record.id,stage_id) is null then
        raise exception 'Enter an advance amount, date, reference and clean scanned evidence from this trip' using errcode='22023';
      end if;
      select issued,unused into previously_issued,available_advance from private.expense_advance_totals(p_org,record.id);
      if (p_action='issue_advance' and (
        amount+previously_issued>(record.draft->>'requested_advance')::numeric or payment_date>(record.draft->>'ends')::date))
        or (p_action='return_advance' and amount>available_advance) then
        raise exception 'Advance is outside the permitted travel dates or remaining balance' using errcode='22023';
      end if;
      insert into private.expense_movements(organization_id,record_id,version,actor_id,kind,amount,payment_date,reference,evidence_id,reason,travel_id)
        values(p_org,record.id,record.version,actor,case when p_action='issue_advance' then 'advance_issue' else 'advance_return' end,
          amount,payment_date,reference,stage_id,action_reason,record.id);
    when 'advance','reimburse','reverse' then
      if record.kind<>'claim' or record.status not in ('Approved for Payment','Partly Reimbursed','Reimbursed')
        or record.finance_id is distinct from actor or actor in (record.owner_id,record.manager_id,record.senior_id) then
        raise exception 'Only the assigned independent finance reviewer can post a payment' using errcode='42501';
      end if;
      stage_id := (p_payload->>'evidence')::uuid;
      payment_date := (p_payload->>'payment_date')::date;
      reference := btrim(p_payload->>'reference');
      if payment_date is null or not isfinite(payment_date) or payment_date>day_today or coalesce(length(reference),0) not between 1 and 120
        or private.expense_document(p_org,record.id,stage_id) is null then
        raise exception 'Enter a payment date, reference and available proof from this claim' using errcode='22023';
      end if;
      payment_mode := nullif(p_payload->>'payment_mode','');
      if p_action='reimburse' and coalesce(payment_mode,'') not in ('NEFT','RTGS','UPI','Payroll') then
        raise exception 'Choose a reimbursement payment mode' using errcode='22023';
      end if;
      paid := private.expense_paid(p_org,record.id);
      if p_action='reverse' then
        select * into original from private.expense_movements
          where organization_id=p_org and record_id=record.id and id=(p_payload->>'movement')::uuid and kind<>'reversal';
        if not found or payment_date<original.payment_date or action_reason is null or exists (
          select 1 from private.expense_movements where organization_id=p_org and reverses_id=original.id) then
          raise exception 'Choose an unreversed payment and enter a reversal reason' using errcode='22023';
        end if;
        amount := original.amount;
        paid := paid-amount;
        if original.travel_id is not null then
          perform 1 from private.expense_records where organization_id=p_org and id=original.travel_id for update;
          movement_travel_id := original.travel_id;
        end if;
      else
        amount := private.expense_money(p_payload->>'amount','payment amount');
        if amount<=0 or amount>record.allowed-paid then
          raise exception 'Payment must be positive and no more than the outstanding balance' using errcode='22023';
        end if;
        if p_action='advance' then
          select * into travel from private.expense_records
            where organization_id=p_org and id=(record.draft->>'travel_id')::uuid
              and owner_id=record.owner_id and kind='travel' and status in ('Approved','Closed') for update;
          if not found then raise exception 'Apply an advance from the approved trip' using errcode='22023'; end if;
          select unused into available_advance from private.expense_advance_totals(p_org,travel.id);
          if amount>available_advance then
            raise exception 'Applied advance exceeds the unused trip advance balance' using errcode='22023';
          end if;
          movement_travel_id := travel.id;
        end if;
        paid := paid+amount;
      end if;
      insert into private.expense_movements(organization_id,record_id,version,actor_id,kind,amount,payment_date,reference,evidence_id,reason,reverses_id,travel_id,payment_mode)
        values(p_org,record.id,record.version,actor,case when p_action='reverse' then 'reversal' when p_action='advance' then 'advance' else 'reimbursement' end,
          amount,payment_date,reference,stage_id,action_reason,original.id,movement_travel_id,payment_mode);
      record.status := case when paid=0 then 'Approved for Payment' when paid<record.allowed then 'Partly Reimbursed' else 'Reimbursed' end;
    end case;

    update private.expense_records r set status=record.status,revision=record.revision+1,version=record.version,draft=record.draft,
      approver_id=record.approver_id,manager_id=record.manager_id,senior_id=record.senior_id,finance_id=record.finance_id,route_policy_id=record.route_policy_id,
      routing_stage=record.routing_stage,claimed=record.claimed,allowed=record.allowed,updated_at=now()
      where r.organization_id=p_org and r.id=record.id returning r.* into record;
  end if;
  result := coalesce(result,jsonb_build_object('id',record.id,'status',record.status,'revision',record.revision,'version',record.version));
  insert into private.audit_events(organization_id,actor_membership_id,resource_id,action,request_id,redacted_details)
    values(p_org,actor,resource_id_out,'expense.' || p_action,p_key,jsonb_strip_nulls(jsonb_build_object(
      'status',record.status,'from_status',prior_status,'routing_stage',record.routing_stage,'version',record.version,'subject_id',subject_id,'grade',v_grade,
      'snapshot_hash',(select snapshot_hash from private.expense_versions s where
        (s.organization_id,s.record_id,s.version)=(p_org,record.id,record.version)),
      'route_policy_id',record.route_policy_id,'approver_id',record.approver_id,
      'line_allowances',case when p_action='finance_approve' then settlements else null end,
      'confirmed_exceptions',case when p_action='approve' then (p_payload->>'confirm_exceptions')::boolean else null end,
      'reason',action_reason)));
  insert into private.operation_receipts(organization_id,actor_membership_id,operation_key,command_type,request_hash,response_snapshot)
    values(p_org,actor,p_key,'expense.' || p_action,payload_hash,result);
  return result;
end
$$;


create or replace function private.read_expense_workspace(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid := private.expense_actor(p_org);
  can_configure boolean := private.expense_finance_access(p_org,actor); today date; policy private.operating_policy_versions;

begin
  if actor is null then raise exception 'Expense workspace access denied' using errcode='42501'; end if;
  select (now() at time zone timezone)::date into today from public.organizations where id=p_org;
  policy := private.expense_policy(p_org,today);
  return (
    select jsonb_build_object(
      'today',(now() at time zone o.timezone)::date,'currency',o.base_currency,
      'admin',private.workspace_is_admin(p_org,actor),'can_finance',can_configure,
      'categories',private.expense_categories(policy.settings->'categories'),
      'policy',case when can_configure then (select to_jsonb(v)-array['organization_id','published_by','section']
        from private.operating_policy_versions v where v.organization_id=p_org and v.section='expense'
        order by v.revision desc limit 1) end,
      'grade_directory',case when can_configure then coalesce((
        select jsonb_agg(jsonb_build_object('id',m.id,'name',p.display_name,'grade',g.grade) order by p.display_name,m.id)
          from public.memberships m join public.profiles p on p.id=m.user_id
          left join private.expense_staff_grades g on (g.organization_id,g.membership_id)=(m.organization_id,m.id)
          where m.organization_id=p_org and m.status='Active'
      ),'[]'::jsonb) end,
      'records',coalesce((select jsonb_agg(to_jsonb(record) order by record.updated_at desc,record.id)
        from (
          select r.id,r.kind,r.status,r.revision,r.version,r.owner_id,r.approver_id,r.manager_id,r.senior_id,r.finance_id,
            r.routing_stage,r.draft,r.claimed,r.allowed,r.updated_at,p.display_name as owner_name,
            (select unused from private.expense_advance_totals(r.organization_id,case when r.kind='travel' then r.id
              else (r.draft->>'travel_id')::uuid end)) as unused_advance,
            paid.total as paid,case when r.status in ('Approved for Payment','Partly Reimbursed','Reimbursed') then
              r.allowed-paid.total else 0 end as outstanding,
            coalesce((select jsonb_agg(to_jsonb(s)-'organization_id' order by s.version desc)
              from private.expense_versions s where (s.organization_id,s.record_id)=(r.organization_id,r.id)), '[]'::jsonb) as versions,
            coalesce((select jsonb_agg(jsonb_build_object('id',l.line_id,'amount',l.amount,'adjustment_reason',l.adjustment_reason) order by l.line_id)
              from private.expense_finance_lines l
              where (l.organization_id,l.record_id,l.version)=(r.organization_id,r.id,r.version)), '[]'::jsonb) as final_allowances,
            coalesce((select jsonb_agg(jsonb_build_object('action',a.action,'at',a.occurred_at,'version',a.redacted_details->'version',
                'reason',a.redacted_details->'reason','from_status',a.redacted_details->'from_status',
                'to_status',a.redacted_details->'status','actor',a.actor_membership_id) order by a.occurred_at desc)
              from private.audit_events a where (a.organization_id,a.resource_id)=(r.organization_id,r.id)
                and a.action like 'expense.%'), '[]'::jsonb) as decisions,
            coalesce((select jsonb_agg(to_jsonb(m)-'organization_id' order by m.created_at desc,m.id)
              from private.expense_movements m where (m.organization_id,m.record_id)=(r.organization_id,r.id)), '[]'::jsonb) as movements,
            coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'name',f.original_name,'purpose',f.purpose,
              'status',case when (obj.verdict='clean' or obj.format_validated_at is not null) then 'Available' when obj.verdict='rejected' then 'Rejected'
                when obj.stored_at is not null then 'Upload incomplete' else 'Pending upload' end) order by f.created_at desc)
               from private.file_upload_stages f left join private.file_upload_objects obj on obj.stage_id=f.id
               where f.organization_id=r.organization_id and private.expense_receipt_source(r.organization_id,r.id,f.id,f.parent_resource_id)), '[]'::jsonb) as files
          from private.expense_records r join public.memberships m on (m.organization_id,m.id)=(r.organization_id,r.owner_id)
          left join public.profiles p on p.id=m.user_id
          cross join lateral (select private.expense_paid(r.organization_id,r.id) as total) paid
          where r.organization_id=p_org and actor in (r.owner_id,r.approver_id,r.manager_id,r.senior_id,r.finance_id)
          and not exists(select 1 from private.expense_entry_groups g join private.expense_records host
            on (host.organization_id,host.id)=(g.organization_id,g.claim_id)
            where (g.organization_id,g.entry_id)=(p_org,r.id) and host.status<>'Cancelled')
          order by r.updated_at desc,r.id limit 500
        ) record),'[]'::jsonb)
    ) from public.organizations o where o.id=p_org
  );
end
$$;

create or replace function private.workspace_user_directory(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid:=private.staff_admin_actor(p_org,'staff.directory.read');
begin
  if actor is null or not private.workspace_is_admin(p_org,actor) then raise exception 'Administrator access required' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',p.display_name,'email',to_jsonb(u)->>'email',
    'designation',x.designation,'region',x.territory_region,'admin',private.workspace_is_admin(p_org,m.id),
    'expense_finance',private.expense_finance_access(p_org,m.id),'tender_financials',private.tender_has_access(p_org,m.id,'tender.financial'),'modules',private.workspace_modules(p_org,m.id),'active',m.status='Active',
    'password_pending',coalesce(x.password_state<>'ready',false),'self',m.id=actor,
    'last_login',to_jsonb(u)->>'last_sign_in_at') order by p.display_name,m.id)
    from public.memberships m join public.profiles p on p.id=m.user_id join auth.users u on u.id=m.user_id
    left join private.workspace_staff_profiles x on (x.organization_id,x.membership_id)=(m.organization_id,m.id)
    where m.organization_id=p_org),'[]'::jsonb);
end
$$;

create function private.set_expense_finance_access(p_org uuid,p_member uuid,p_enabled boolean) returns void
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=private.expense_actor(p_org); affected integer;
begin
  if actor is null or not private.workspace_is_admin(p_org,actor) then
    raise exception 'Administrator access required' using errcode='42501';
  end if;
  if p_enabled is null or not exists(select 1 from public.memberships m
    where (m.organization_id,m.id)=(p_org,p_member) and m.status='Active')
    or (p_enabled and not ('expenses'=any(private.workspace_modules(p_org,p_member)))) then
    raise exception 'Choose an active employee with Travel & Expenses access' using errcode='22023';
  end if;
  if p_enabled then
    insert into private.expense_finance_grants values(p_org,p_member) on conflict do nothing;
  else
    delete from private.expense_finance_grants where (organization_id,membership_id)=(p_org,p_member);
  end if;
  get diagnostics affected=row_count;
  if affected>0 then
    insert into private.audit_events(organization_id,actor_membership_id,action,request_id,redacted_details)
      values(p_org,actor,'expense.finance.access',gen_random_uuid(),jsonb_build_object('membership',p_member,'enabled',p_enabled));
  end if;
end
$$;
create function public.set_expense_finance_access(p_org uuid,p_member uuid,p_enabled boolean) returns void
language sql set search_path=pg_catalog as $$
  select private.set_expense_finance_access(p_org,p_member,p_enabled)
$$;

create function private.expense_entry_options(p_org uuid,p_kind text,p_search text,p_date date,p_category text,p_geography text,p_vehicle text,p_employee uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid:=private.expense_actor(p_org); grade text; policy private.operating_policy_versions;
begin
  if actor is null then raise exception 'Expense access denied' using errcode='42501'; end if;
  if p_employee is distinct from null and p_employee<>actor and not private.workspace_is_admin(p_org,actor) then
    raise exception 'Expense access denied' using errcode='42501';
  end if;
  if p_kind='rate' then
    if p_date is null or not isfinite(p_date) then return null; end if;
    select g.grade into grade from private.expense_staff_grades g where (organization_id,membership_id)=(p_org,coalesce(p_employee,actor));
    policy:=private.expense_policy(p_org,p_date);
    return (select jsonb_build_object('rate',value->'rate','calculation',value->>'calculation')
      from jsonb_array_elements(policy.settings->'rules')
      where value->>'category'=upper(p_category) and (value->>'grade'='*' or value->>'grade'=grade)
        and (value->>'geography'='*' or value->>'geography'=upper(p_geography))
        and (value->>'travel_type'='*' or value->>'travel_type'=upper(p_vehicle))
        and (nullif(value->>'effective_to','') is null or (value->>'effective_to')::date>=p_date)
      order by ((value->>'grade'<>'*')::int+(value->>'geography'<>'*')::int+(value->>'travel_type'<>'*')::int) desc limit 1);
  end if;
  if p_kind not in ('account','lead','tender','visit') then
    raise exception 'Invalid lookup type' using errcode='22023';
  end if;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.name,x.id),'[]') from (
    select r.id,coalesce(a.name,l.prospect_name,t.reference||' · '||coalesce(t.title,t.authority),v.title) as name
    from public.resources r
    left join public.accounts a on (r.organization_id,r.id)=(a.organization_id,a.id)
    left join public.leads l on (r.organization_id,r.id)=(l.organization_id,l.id)
    left join private.tenders t on (r.organization_id,r.id)=(t.organization_id,t.id)
    left join private.sales_field_records v on (r.organization_id,r.id)=(v.organization_id,v.id)
    where r.organization_id=p_org and r.resource_type=p_kind and private.field_link_allowed(p_org,actor,r.id)
      and (p_kind<>'visit' or v.owner_id=actor)
      and (coalesce(p_search,'')='' or strpos(lower(coalesce(a.name,l.prospect_name,t.reference||' '||coalesce(t.title,t.authority),v.title)),lower(left(p_search,150)))>0
        or r.id::text=p_search)
    order by r.id limit 100
  ) x);
end
$$;
create function public.expense_entry_options(p_org uuid,p_kind text,p_search text,p_date date,p_category text,p_geography text,p_vehicle text,p_employee uuid)
returns jsonb language sql stable set search_path=pg_catalog as $$
  select private.expense_entry_options(p_org,p_kind,p_search,p_date,p_category,p_geography,p_vehicle,p_employee)
$$;

revoke all on function private.set_expense_finance_access(uuid,uuid,boolean), public.set_expense_finance_access(uuid,uuid,boolean),
 private.expense_entry_options(uuid,text,text,date,text,text,text,uuid),public.expense_entry_options(uuid,text,text,date,text,text,text,uuid)
 from public,anon,authenticated,service_role;
grant execute on function private.set_expense_finance_access(uuid,uuid,boolean), public.set_expense_finance_access(uuid,uuid,boolean),
 private.expense_entry_options(uuid,text,text,date,text,text,text,uuid),public.expense_entry_options(uuid,text,text,date,text,text,text,uuid) to authenticated;

create function private.expense_report(p_org uuid,p_from date,p_to date,p_employee uuid,p_region text,p_category text,p_export text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=private.expense_actor(p_org); finance boolean; data jsonb; zone text;
begin
  if actor is null then raise exception 'Expense report access denied' using errcode='42501'; end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_to-p_from not between 0 and 370
    or (p_export is not null and p_export not in ('employee','register','audit')) then
    raise exception 'Choose a valid reporting period' using errcode='22023';
  end if;
  finance := private.expense_finance_access(p_org,actor);
  select timezone into zone from public.organizations where id=p_org;
  with scoped_members as (
    select m.id,p.display_name as employee,coalesce(nullif(x.territory_region,''),'Unassigned') as region
    from public.memberships m join public.profiles p on p.id=m.user_id
    left join private.workspace_staff_profiles x on (x.organization_id,x.membership_id)=(m.organization_id,m.id)
    where m.organization_id=p_org and (finance or private.field_team(p_org,actor,m.id) or exists(
      select 1 from private.expense_records r where (r.organization_id,r.owner_id)=(p_org,m.id)
      and actor in (r.approver_id,r.manager_id,r.senior_id,r.finance_id)))
  ), lines as (
    select r.id as claim,r.owner_id as employee_id,s.employee,s.region,l.service_on as day,l.category,
      r.draft->>'title' as title, r.status,l.claimed,r.version,l.line_id,l.policy_id,l.receipt_id is not null as has_receipt,
      case when r.status in ('Approved for Payment','Partly Reimbursed','Reimbursed','Closed')
        then coalesce(fl.amount,0) else 0 end as approved,
      case when r.status in ('Approved for Payment','Partly Reimbursed','Reimbursed','Closed')
        then coalesce(sum(fl.amount) over (partition by r.id order by l.line_number),0) else 0 end as approved_run,
      case when r.status in ('Approved for Payment','Partly Reimbursed','Reimbursed','Closed')
        then r.allowed else 0 end as approved_total,
      pay.reimbursed,pay.applied
    from private.expense_records r join scoped_members s on s.id=r.owner_id
    join private.expense_submitted_lines l on (l.organization_id,l.record_id,l.version)=(r.organization_id,r.id,r.version)
    left join private.expense_finance_lines fl on (fl.organization_id,fl.record_id,fl.version,fl.line_id)=(l.organization_id,l.record_id,l.version,l.line_id)
    cross join lateral (
      select coalesce(sum(m.amount) filter(where m.kind='reimbursement'),0) reimbursed,
        coalesce(sum(m.amount) filter(where m.kind='advance'),0) applied
      from private.expense_movements m where (m.organization_id,m.record_id)=(r.organization_id,r.id)
        and m.kind in ('advance','reimbursement') and not exists(
          select 1 from private.expense_movements rev where rev.organization_id=p_org and rev.reverses_id=m.id)
    ) pay
    where r.organization_id=p_org and r.kind='claim' and r.status not in ('Draft','Cancelled')
      and (finance or private.field_team(p_org,actor,r.owner_id) or actor in (r.approver_id,r.manager_id,r.senior_id,r.finance_id))
      and (p_employee is null or r.owner_id=p_employee) and (p_region is null or s.region=p_region)
  ), allocated as (
    select claim,employee_id,employee,region,day,category,title,status,claimed,approved,version,line_id,policy_id,has_receipt,
      coalesce(round(reimbursed*approved_run/nullif(approved_total,0),2)
        -round(reimbursed*(approved_run-approved)/nullif(approved_total,0),2),0) as paid,
      coalesce(round(applied*approved_run/nullif(approved_total,0),2)
        -round(applied*(approved_run-approved)/nullif(approved_total,0),2),0) as advanced
    from lines where day between p_from and p_to and (p_category is null or category=p_category)
  ), crm_members as (
    select s.id from scoped_members s where (finance or private.field_team(p_org,actor,s.id))
      and (p_employee is null or s.id=p_employee) and (p_region is null or s.region=p_region)
  ), metrics as (
    select to_char((o.details->>'document_on')::date,'YYYY-MM') as month_key,
      sum((o.details->>'amount')::numeric) as orders,0 as visits,0 as leads from private.sales_field_records o
    where o.organization_id=p_org and o.kind='financial_reference' and o.details->>'type'='Order'
      and (finance or private.intake_actor_can(p_org,actor,'financial_reference.read'))
      and o.status not in ('Cancelled','Rejected') and o.owner_id in (select id from crm_members)
      and (o.details->>'document_on')::date between p_from and p_to group by 1
    union all select to_char((v.ended_at at time zone zone)::date,'YYYY-MM'),0,count(*),0
    from private.sales_field_records v where v.organization_id=p_org and v.kind='visit' and v.status='Completed'
      and (finance or private.intake_actor_can(p_org,actor,'visit.read'))
      and v.owner_id in (select id from crm_members) and (v.ended_at at time zone zone)::date between p_from and p_to group by 1
    union all select to_char((l.received_at at time zone zone)::date,'YYYY-MM'),0,0,count(*)
    from public.leads l join public.resources r on (r.organization_id,r.id)=(l.organization_id,l.id)
    where l.organization_id=p_org and (finance or private.intake_actor_can(p_org,actor,'lead.read'))
      and r.owner_membership_id in (select id from crm_members)
      and (l.received_at at time zone zone)::date between p_from and p_to group by 1
  )
  select jsonb_build_object('members',coalesce((select jsonb_agg(to_jsonb(s) order by s.employee) from scoped_members s),'[]'),
    'pipeline',case when finance or private.intake_actor_can(p_org,actor,'opportunity.read') then
      (select coalesce(sum(o.estimated_net_inr),0) from public.opportunities o
        join public.resources a on (a.organization_id,a.id)=(o.organization_id,o.id)
        where o.organization_id=p_org and a.owner_membership_id in (select id from crm_members)
          and a.archived_at is null and o.stage not in ('Won','Lost')) else null end,
    'rows',coalesce((select jsonb_agg(to_jsonb(a) order by a.day,a.claim,a.category) from (
      select * from allocated order by day,claim,category limit 10001) a),'[]'),
    'metrics',coalesce((select jsonb_agg(jsonb_build_object('month',m.month_key,'orders',m.orders,'visits',m.visits,'leads',m.leads) order by m.month_key) from (
      select month_key,sum(orders) orders,sum(visits) visits,sum(leads) leads from metrics group by month_key) m),'[]'))
  into data;
  if jsonb_array_length(data->'rows')>10000 then raise exception 'Narrow the reporting period, employee or category' using errcode='22023'; end if;
  if p_export is not null then
    insert into private.audit_events(organization_id,actor_membership_id,action,request_id,redacted_details)
      values(p_org,actor,'expense.report.export',gen_random_uuid(),jsonb_build_object('report',p_export,'from',p_from,'to',p_to,'rows',jsonb_array_length(data->'rows')));
  end if;
  return data;
end
$$;
create function public.expense_report(p_org uuid,p_from date,p_to date,p_employee uuid,p_region text,p_category text,p_export text)
returns jsonb language sql set search_path=pg_catalog as $$
  select private.expense_report(p_org,p_from,p_to,p_employee,p_region,p_category,p_export)
$$;
revoke all on function private.expense_report(uuid,date,date,uuid,text,text,text),
 public.expense_report(uuid,date,date,uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function private.expense_report(uuid,date,date,uuid,text,text,text),
 public.expense_report(uuid,date,date,uuid,text,text,text) to authenticated;

create function private.expense_reimbursement_export(p_org uuid,p_from date,p_to date)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=private.expense_actor(p_org); result jsonb;
begin
  if actor is null or not private.expense_finance_access(p_org,actor) then
    raise exception 'Expense finance access required' using errcode='42501';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_to-p_from not between 0 and 370 then
    raise exception 'Choose dates within one year' using errcode='22023';
  end if;
  select coalesce(jsonb_agg(to_jsonb(e) order by e.payment_date,e.reference),'[]') into result from (
    select m.id,m.payment_date,m.reference,m.amount,m.payment_mode,
      coalesce(r.draft->>'title',r.id::text) as claim,p.display_name as employee
    from private.expense_movements m join private.expense_records r on (m.organization_id,m.record_id)=(r.organization_id,r.id)
    join public.memberships u on (r.organization_id,r.owner_id)=(u.organization_id,u.id)
    join public.profiles p on p.id=u.user_id
    where m.organization_id=p_org and m.kind='reimbursement' and m.payment_date between p_from and p_to
      and not exists(select 1 from private.expense_movements reversal where reversal.organization_id=p_org and reversal.reverses_id=m.id)
    order by m.payment_date,m.reference limit 10001
  ) e;
  if jsonb_array_length(result)>10000 then raise exception 'Narrow the payment date range' using errcode='22023'; end if;
  insert into private.audit_events(organization_id,actor_membership_id,action,request_id,redacted_details)
    values(p_org,actor,'expense.tally.export',gen_random_uuid(),jsonb_build_object('from',p_from,'to',p_to,'rows',jsonb_array_length(result)));
  return result;
end
$$;
create function public.expense_reimbursement_export(p_org uuid,p_from date,p_to date) returns jsonb
language sql set search_path=pg_catalog as $$
  select private.expense_reimbursement_export(p_org,p_from,p_to)
$$;
revoke all on function private.expense_reimbursement_export(uuid,date,date),public.expense_reimbursement_export(uuid,date,date)
  from public,anon,authenticated,service_role;
grant execute on function private.expense_reimbursement_export(uuid,date,date),public.expense_reimbursement_export(uuid,date,date) to authenticated;
