-- Retire module grants from the workspace directory while preserving historical records.
create or replace function private.workspace_module_map() returns table(slug text,prefix text)
language sql immutable set search_path=pg_catalog as $$
 values ('dashboard',''),('leads','lead'),('customers','account'),('customers','site'),('customers','contact'),
 ('attendance','attendance_session'),('field_visits','visit'),('visit_planner','visit_plan'),
 ('follow_ups','task'),('products','product'),('demonstrations','demo'),('tenders','tender'),('expenses','expense')
$$;
update private.workspace_staff_profiles
set allowed_modules=array_remove(array_remove(allowed_modules,'opportunities'),'reports')
where allowed_modules && array['opportunities','reports'];

do $retire_customer_deals$
declare
  source text:=pg_get_functiondef('private.enterprise_customer_directory(uuid,jsonb)'::regprocedure);
  obsolete text:=$fragment$        +(select count(*) from public.opportunities o join public.resources r using(organization_id,id)
          where (o.organization_id,o.account_id)=(p_org,v.id) and r.owner_membership_id=actor and r.archived_at is null
            and o.stage not in ('Closed Won','Closed Lost') and private.intake_actor_can(p_org,actor,'opportunity.read'))$fragment$;
begin
  if strpos(source,obsolete)=0 then raise exception 'Unexpected customer directory definition'; end if;
  execute replace(source,obsolete,'');
end $retire_customer_deals$;

create or replace function private.read_customer_master(p_org uuid,p_query jsonb,p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare
  result jsonb:=private.read_customer_master_base(p_org,p_query,p_id);
  actor uuid:=private.staff_admin_actor(p_org,'account.read');
  sites jsonb;
begin
  if p_id is null or p_query->>'kind'='contacts' or p_query->>'kind'='contact_choices' then return result; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'title',f.title,'type',f.details->>'site_type',
    'city',f.details->>'city','pin',f.details->>'pin','primary',f.details->>'is_primary'='true') order by f.title,f.id),'[]'::jsonb)
    into sites from private.sales_field_records f join public.resources r using(organization_id,id)
    where (f.organization_id,f.parent_id)=(p_org,p_id) and f.kind='site' and r.archived_at is null
      and private.intake_actor_can(p_org,actor,'site.read');
  return result||jsonb_build_object('sites',sites);
end
$$;

create or replace function private.product_catalogue(p_org uuid,p_query jsonb,p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid:=private.product_actor(p_org); flags jsonb; title text:=left(btrim(coalesce(p_query->>'search','')),120);
 lists jsonb; filtered uuid:=nullif(p_query->>'price_list','')::uuid; page_offset int:=greatest(0,coalesce((p_query->>'offset')::int,0));
 sort_key text:=p_query->>'sort'; descending boolean:=coalesce(p_query->>'direction'='desc',false);
 effective_day date; record private.products;
begin
 if actor is null then raise exception 'Product Catalogue access denied' using errcode='42501'; end if;
 flags:=private.product_flags(p_org,actor);
 select coalesce(jsonb_agg(to_jsonb(l)-'organization_id' order by l.name),'[]') into lists
 from private.product_price_lists l where l.organization_id=p_org and (l.active or (flags->>'admin')::boolean)
 and (l.kind<>'Distributor' or (flags->>'can_view_distributor_prices')::boolean);
 if filtered is not null and not exists(select 1 from jsonb_array_elements(lists) x where x->>'id'=filtered::text) then raise exception 'Price list unavailable' using errcode='42501';end if;
 if p_id is not null then
   select * into record from private.products p where (p.organization_id,p.id)=(p_org,p_id);
   if not found then raise exception 'Product unavailable' using errcode='42501';end if;
   return jsonb_build_object('product',private.product_projection(record,flags),'flags',flags,'price_lists',lists,
    'activity',coalesce((select jsonb_agg(to_jsonb(x) order by x.occurred_at desc) from (
      select a.redacted_details->>'channel' channel,a.occurred_at from private.audit_events a
      where (a.organization_id,a.resource_id,a.action)=(p_org,p_id,'product.share')
      and (a.actor_membership_id=actor or (flags->>'admin')::boolean) order by a.occurred_at desc limit 50) x),'[]'),
    'tiers',coalesce((select jsonb_agg(to_jsonb(t)-'organization_id' order by t.effective_from desc,t.min_quantity,t.id)
      from private.product_price_tiers t where (t.organization_id,t.product_id)=(p_org,p_id)
      and exists(select 1 from jsonb_array_elements(lists) x where x->>'id'=t.price_list_id::text)),'[]'));
 end if;
 select (now() at time zone timezone)::date into effective_day from public.organizations where id=p_org;
 return (with matched as (
   select p as product,p.product_name,p.product_code,
     case sort_key when 'sku' then p.product_code when 'category' then p.product_category
       when 'status' then p.status when 'price' then coalesce(list_price.currency,p.currency) else p.product_name end as text_key,
     case sort_key when 'gst' then p.gst_rate when 'price' then
       case when filtered is null then p.standard_selling_price else list_price.amount end end as number_key,
     list_price.amount,list_price.currency
   from private.products p
   left join lateral (
     select min(t.unit_price) amount,l.currency
     from private.product_price_tiers t join private.product_price_lists l
       on (l.organization_id,l.id)=(t.organization_id,t.price_list_id)
     where (t.organization_id,t.product_id,t.price_list_id)=(p_org,p.id,filtered)
       and daterange(t.effective_from,t.effective_to,'[]') @> effective_day
     group by l.currency
   ) list_price on filtered is not null
   where p.organization_id=p_org
     and (title='' or position(lower(title) in lower(concat_ws(' ',p.product_name,p.product_code,p.model_number,p.product_category)))>0)
     and (nullif(p_query->>'category','') is null or p.product_category=p_query->>'category')
     and (nullif(p_query->>'status','') is null or p.status=p_query->>'status')
     and (nullif(p_query->>'gst','') is null or p.gst_rate::text=p_query->>'gst')
     and (filtered is null or list_price.amount is not null)
 ), ranked as (
   select m.*,row_number() over(order by
     case when sort_key='price' then text_key end,
     case when descending then number_key end desc nulls last,
     case when not descending then number_key end asc nulls last,
     case when descending then text_key end desc,
     case when not descending then text_key end asc,
     product_name,product_code) as position
   from matched m
 )
 select jsonb_build_object('flags',flags,'price_lists',lists,'total',(select count(*) from matched),
   'categories',(select coalesce(jsonb_agg(c order by c),'[]') from (select distinct product_category c from private.products where organization_id=p_org) q),
   'rows',coalesce((select jsonb_agg(private.product_projection(m.product,flags) ||
     case when filtered is not null then jsonb_build_object('starting_price',m.amount,'starting_currency',m.currency) else '{}'::jsonb end
     order by m.position) from ranked m where m.position>page_offset and m.position<=page_offset::bigint+30),'[]')));
end $$;

-- The optional submission uses both existing domain commands in one transaction.
-- A stable child key preserves replay behavior after the request advances.
create or replace function public.demo_command(p_org uuid,p_action text,p_key uuid,p_input jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare created jsonb;
begin
  created:=private.demo_command(p_org,p_action,p_key,p_input);
  if p_action='request' and p_input->'submit_for_approval'='true'::jsonb then
    return private.demo_command(p_org,'submit',md5(p_key::text||':demo-submit')::uuid,
      jsonb_build_object('id',created->'id','version',created->'version'));
  end if;
  return created;
end $$;
