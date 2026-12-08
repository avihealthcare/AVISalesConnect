create table private.customer_owners (
  organization_id uuid not null,
  account_id uuid not null,
  membership_id uuid not null,
  primary key (organization_id,account_id,membership_id),
  foreign key (organization_id,account_id) references public.accounts(organization_id,id) on delete cascade,
  foreign key (organization_id,membership_id) references public.memberships(organization_id,id)
);
create index customer_owners_membership on private.customer_owners(organization_id,membership_id,account_id);
alter table private.customer_owners enable row level security;
revoke all on private.customer_owners from public,anon,authenticated,service_role;

insert into private.customer_owners
select a.organization_id,a.id,r.owner_membership_id
from public.accounts a join public.resources r using(organization_id,id)
where r.owner_membership_id is not null;

create function private.sync_primary_customer_owner() returns trigger
language plpgsql set search_path=pg_catalog as $$
declare current_owner uuid;
begin
  if tg_table_name='resources' then
    if not exists(select 1 from public.accounts a where (a.organization_id,a.id)=(new.organization_id,new.id)) then return new; end if;
    if old.owner_membership_id is distinct from new.owner_membership_id then
      delete from private.customer_owners where (organization_id,account_id,membership_id)=(old.organization_id,old.id,old.owner_membership_id);
    end if;
    current_owner:=new.owner_membership_id;
  else
    select r.owner_membership_id into current_owner from public.resources r where (r.organization_id,r.id)=(new.organization_id,new.id);
  end if;
  if current_owner is not null then
    insert into private.customer_owners values(new.organization_id,new.id,current_owner) on conflict do nothing;
  end if;
  return new;
end $$;
revoke all on function private.sync_primary_customer_owner() from public,anon,authenticated,service_role;
create trigger seed_customer_owner after insert on public.accounts
  for each row execute function private.sync_primary_customer_owner();
create trigger sync_customer_owner after update of owner_membership_id on public.resources
  for each row when (new.resource_type='account' and old.owner_membership_id is distinct from new.owner_membership_id)
  execute function private.sync_primary_customer_owner();

create or replace function private.customer_visible(p_org uuid,p_actor uuid,p_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select private.intake_actor_can(p_org,p_actor,'account.read') and exists (
   select 1 from public.resources r where (r.organization_id,r.id)=(p_org,p_id)
     and r.resource_type='account' and r.archived_at is null
     and (private.workspace_is_admin(p_org,p_actor) or exists(
       select 1 from private.customer_owners o where (o.organization_id,o.account_id)=(p_org,p_id)
         and (case when private.team_crm_manager(p_org,p_actor)
           then private.team_crm_direct_report(p_org,p_actor,o.membership_id) else o.membership_id=p_actor end)))
 )
$$;
create function private.session_customer_visible(p_org uuid,p_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
  select private.customer_visible(p_org,private.field_actor(p_org,'account.read'),p_id)
$$;
revoke all on function private.customer_visible(uuid,uuid,uuid),private.session_customer_visible(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function private.session_customer_visible(uuid,uuid) to authenticated;

drop policy manager_account_read on public.resources;
drop policy manager_account_scope on public.resources;
create policy assigned_customer_read on public.resources for select to authenticated using (
  resource_type='account' and private.session_customer_visible(organization_id,id));
create policy assigned_customer_scope on public.resources as restrictive for select to authenticated using (
  resource_type<>'account' or private.session_customer_visible(organization_id,id));

alter table private.customer_master drop constraint customer_master_category_check;
alter table private.customer_master add constraint customer_master_category_check check(category in (
  'Doctors','Hospital','Private Hospital','Government Hospital','Medical College','Nursing Home','Children''s Hospital',
  'Neonatal Centre','Maternity Hospital','Clinic','Distributor','Government Department','Procurement Agency','Other'));

create function private.assign_customer_owners(p_org uuid,p_actor uuid,p_key uuid,p_input jsonb) returns jsonb
language plpgsql set search_path=pg_catalog as $$
declare
  accounts uuid[];
  owners uuid[];
  account uuid;
  primary_owner uuid;
  mode text:=p_input->>'mode';
  count_changed integer:=0;
begin
  if private.field_actor(p_org,'account.read') is distinct from p_actor or not private.workspace_is_admin(p_org,p_actor) then
    raise exception 'Administrator required' using errcode='42501';
  end if;
  if mode is null or mode not in ('add','replace') or jsonb_typeof(p_input->'accounts') is distinct from 'array'
    or jsonb_typeof(p_input->'owners') is distinct from 'array'
    or jsonb_array_length(p_input->'accounts') not between 1 and 25
    or jsonb_array_length(p_input->'owners')>50 or (mode='add' and jsonb_array_length(p_input->'owners')=0) then
    raise exception 'Select customers and an ownership mode' using errcode='22023';
  end if;
  select array_agg(distinct value::uuid order by value::uuid) into accounts from jsonb_array_elements_text(p_input->'accounts');
  select coalesce(array_agg(distinct value::uuid order by value::uuid),'{}'::uuid[]) into owners from jsonb_array_elements_text(p_input->'owners');
  if array_position(accounts,null) is not null or array_position(owners,null) is not null then
    raise exception 'Invalid customer or owner' using errcode='22023';
  end if;
  perform 1 from public.memberships m where m.organization_id=p_org and m.id=any(owners) order by m.id for share;
  if exists(select 1 from unnest(owners) as input(id) where not exists(
    select 1 from public.memberships m where (m.organization_id,m.id)=(p_org,input.id) and m.status='Active'
      and private.intake_actor_can(p_org,m.id,'account.read') and not private.workspace_is_admin(p_org,m.id)
      and not private.workspace_is_manager(p_org,m.id))
    and (mode<>'replace' or exists(select 1 from unnest(accounts) a(id) where not exists(
      select 1 from private.customer_owners retained where (retained.organization_id,retained.account_id,retained.membership_id)=(p_org,a.id,input.id))))) then
    raise exception 'Choose active salespeople with customer access' using errcode='22023';
  end if;
  foreach account in array accounts loop
    select r.owner_membership_id into primary_owner from public.resources r join public.accounts a using(organization_id,id)
      where (r.organization_id,r.id)=(p_org,account) and r.archived_at is null for update of a,r;
    if not found then raise sqlstate 'PT404' using message='A selected customer is unavailable'; end if;
    if mode='replace' then
      delete from private.customer_owners where organization_id=p_org and account_id=account and not membership_id=any(owners);
      if primary_owner is null or not primary_owner=any(owners) then primary_owner:=owners[1]; end if;
    elsif primary_owner is null then primary_owner:=owners[1];
    end if;
    insert into private.customer_owners select p_org,account,member from unnest(owners) u(member) on conflict do nothing;
    update public.resources r set owner_membership_id=primary_owner where (r.organization_id,r.id)=(p_org,account)
      and r.owner_membership_id is distinct from primary_owner;
    update public.accounts a set master_version=master_version+1 where (a.organization_id,a.id)=(p_org,account);
    insert into private.audit_events(organization_id,actor_membership_id,resource_id,action,request_id,redacted_details)
      values(p_org,p_actor,account,'customer.assign_owners',p_key,jsonb_build_object('mode',mode,'owner_ids',to_jsonb(owners)));
    count_changed:=count_changed+1;
  end loop;
  return jsonb_build_object('updated',count_changed);
end $$;
revoke all on function private.assign_customer_owners(uuid,uuid,uuid,jsonb) from public,anon,authenticated,service_role;

do $migration$
declare src text;
  old text;
begin
  src:=pg_get_functiondef('private.command_customer_master(uuid,text,uuid,jsonb)'::regprocedure);
  old:=$old$perform pg_advisory_xact_lock(hashtextextended('customer-master:'||p_org::text,0));$old$;
  if strpos(src,old)=0 then raise exception 'Unexpected customer command'; end if;
  src:=replace(src,$old$'department','contact_create','contact_edit')$old$,$new$'department','contact_create','contact_edit','assign_owners')$new$);
  src:=replace(src,$old$fields jsonb:=p_input->'fields';$old$,$new$fields jsonb:=case when p_action='assign_owners' then '{}'::jsonb else p_input->'fields' end;$new$);
  src:=replace(src,old,old||$new$
 if p_action='assign_owners' then
   result:=private.assign_customer_owners(p_org,actor,p_key,p_input);
   insert into private.operation_receipts(organization_id,actor_membership_id,operation_key,command_type,request_hash,response_snapshot)
     values(p_org,actor,p_key,task,digest,result);
   return result;
 end if;$new$);
  src:=replace(src,$old$when 'Other' then 'Other' else 'Hospital' end$old$,$new$when 'Doctors' then 'Other' when 'Other' then 'Other' else 'Hospital' end$new$);
  src:=replace(src,$old$if can_manage and fields ? 'owner'$old$,$new$if private.workspace_is_admin(p_org,actor) and fields ? 'owner'$new$);
  execute src;

  src:=pg_get_functiondef('private.read_lead_management_pre_catalogue(uuid,jsonb,uuid)'::regprocedure);
  old:='where a.organization_id=p_org and r.owner_membership_id=actor and r.archived_at is null';
  if strpos(src,old)=0 then raise exception 'Unexpected lead customer picker'; end if;
  execute replace(src,old,'where a.organization_id=p_org and private.customer_visible(p_org,actor,a.id)');

  src:=pg_get_functiondef('private.run_lead_command(uuid,text,uuid,jsonb)'::regprocedure);
  old:=$old$where a.organization_id=p_org and a.id=(subject->>'account')::uuid and r.owner_membership_id=actor and r.archived_at is null$old$;
  if strpos(src,old)=0 then raise exception 'Unexpected lead customer validation'; end if;
  execute replace(src,old,$new$where a.organization_id=p_org and a.id=(subject->>'account')::uuid
       and private.customer_visible(p_org,actor,a.id)$new$);

  src:=pg_get_functiondef('private.create_intake_record(uuid,uuid,text,jsonb)'::regprocedure);
  old:='a.id=account_link and ar.owner_membership_id=actor and ar.archived_at is null';
  if strpos(src,old)=0 then raise exception 'Unexpected legacy intake customer validation'; end if;
  execute replace(src,old,'a.id=account_link and private.customer_visible(p_org,actor,a.id)');

  src:=pg_get_functiondef('private.customer_row(uuid,uuid)'::regprocedure);
  old:=$old$'owner',r.owner_membership_id,$old$;
  if strpos(src,old)=0 then raise exception 'Unexpected customer row'; end if;
  execute replace(src,old,$new$'owners',coalesce((select jsonb_agg(jsonb_build_object('id',o.membership_id,
    'name',private.lead_member_name(p_org,o.membership_id),'primary',o.membership_id=r.owner_membership_id)
    order by (o.membership_id=r.owner_membership_id) desc nulls last,o.membership_id)
    from private.customer_owners o join public.memberships mem on (mem.organization_id,mem.id)=(o.organization_id,o.membership_id)
    where (o.organization_id,o.account_id)=(p_org,p_id) and mem.status='Active'),'[]'::jsonb),
  $new$||old);

  src:=pg_get_functiondef('private.enterprise_customer_directory(uuid,jsonb)'::regprocedure);
  old:=$old$and (coalesce(p_query->>'owner','')='' or v.owner_membership_id::text=p_query->>'owner')$old$;
  if strpos(src,old)=0 then raise exception 'Unexpected customer directory'; end if;
  src:=replace(src,old,$new$and (coalesce(p_query->>'owner','')='' or exists(select 1 from private.customer_owners co
    where (co.organization_id,co.account_id)=(p_org,v.id) and co.membership_id::text=p_query->>'owner'))
    and (coalesce(p_query->>'category','')='' or v.category=p_query->>'category')$new$);
  src:=replace(src,$old$'summary',(select jsonb_build_object('total',count(*),$old$,$new$
    'owner_staff',case when private.workspace_is_admin(p_org,actor) then coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',p.display_name) order by p.display_name,m.id)
      from public.memberships m join public.profiles p on p.id=m.user_id where m.organization_id=p_org and m.status='Active'
        and private.intake_actor_can(p_org,m.id,'account.read') and not private.workspace_is_admin(p_org,m.id)
        and not private.workspace_is_manager(p_org,m.id)),'[]'::jsonb) end,
    'summary',(select jsonb_build_object('total',count(*),'hospitals',count(*) filter(where category in
      ('Hospital','Private Hospital','Government Hospital','Children''s Hospital','Maternity Hospital') or category is null and legacy_type='Hospital'),
      'doctors',count(*) filter(where category='Doctors'),$new$);
  execute replace(src,'a.display_number,m.category,r.owner_membership_id','a.display_number,m.category,a.account_type legacy_type,r.owner_membership_id');

  src:=pg_get_functiondef('private.field_evidence(uuid,uuid,jsonb,boolean,uuid)'::regprocedure);
  old:=$old$    when p_visit and distance is null then 'Site coordinates unavailable'
    when p_visit and distance>radius then 'Outside check-in radius'
    when p_visit then 'Verified On-Site' else 'GPS captured' end;$old$;
  if strpos(src,old)=0 then raise exception 'Unexpected visit evidence'; end if;
  src:=replace(src,old,$new$    else 'GPS captured' end;
  if p_visit and verdict<>'GPS captured' and reason is null then reason:=verdict; end if;$new$);
  src:=replace(src,'length(reason) not between 3 and 500','(length(reason)>500 or not p_visit and length(reason)<3)');
  src:=replace(src,'if nullif(site->>''latitude'','''') is not null','if not p_visit and nullif(site->>''latitude'','''') is not null');
  execute src;

  src:=pg_get_functiondef('private.field_command(uuid,text,text,uuid,jsonb)'::regprocedure);
  old:=$old$or ((nullif(btrim(p_body->>'next_action'),'') is null)<>(follow_time is null)) or (follow_time is not null and (not isfinite(follow_time) or follow_time<now()))$old$;
  if strpos(src,old)=0 then raise exception 'Unexpected visit follow-up validation'; end if;
  src:=replace(src,old,$new$or (follow_time is not null and (not isfinite(follow_time) or follow_time<now()))$new$);
  src:=replace(src,$old$Select a meeting outcome and supply a future date for a next action$old$,$new$Select a meeting outcome and use a future follow-up date if supplied$new$);
  src:=replace(src,$old$perform private.field_task_auto(p_org,actor,target,'visit',follow_time,p_body->>'next_action','Customer Call',account);$old$,
    $new$if nullif(btrim(p_body->>'next_action'),'') is not null then
      perform private.field_task_auto(p_org,actor,target,'visit',follow_time,p_body->>'next_action','Customer Call',account);
    end if;$new$);
  src:=replace(src,$old$'competition',p_body->>'competition','next_action'$old$,
    $new$'competition',p_body->>'competition','checkout_notes',left(nullif(btrim(p_body->>'checkout_notes'),''),2500),'next_action'$new$);
  execute src;

  src:=pg_get_functiondef('private.field_report_pre_catalogue(uuid,uuid,date)'::regprocedure);
  src:=replace(src,$old$evidence#>>'{start_evidence,verdict}'='Verified On-Site'$old$,
    $new$evidence#>>'{start_evidence,verdict}' in ('Verified On-Site','GPS captured')$new$);
  execute replace(src,$old$evidence#>>'{start_evidence,verdict}' is distinct from 'Verified On-Site'$old$,
    $new$(evidence#>>'{start_evidence,verdict}' in ('Verified On-Site','GPS captured')) is not true$new$);
end $migration$;
