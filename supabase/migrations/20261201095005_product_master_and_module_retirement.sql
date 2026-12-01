-- Keep historical records and their foreign keys. Stop serving retired workspaces.
create or replace function private.workspace_module_map() returns table(slug text,prefix text)
language sql immutable set search_path=pg_catalog as $$
 values ('dashboard',''),('leads','lead'),('customers','account'),('customers','site'),('customers','contact'),
 ('opportunities','opportunity'),('attendance','attendance_session'),('field_visits','visit'),('visit_planner','visit_plan'),
 ('follow_ups','task'),('products','product'),('demonstrations','demo'),('tenders','tender'),('expenses','expense'),('reports','')
$$;
update private.workspace_staff_profiles set allowed_modules=array(
 select x.slug from unnest(allowed_modules) with ordinality x(slug,n)
 where x.slug not in ('equipment','quotations','orders','targets') order by x.n)
where allowed_modules && array['equipment','quotations','orders','targets'];

create table private.products (
 organization_id uuid not null, id uuid not null,
 product_code text not null check(length(product_code) between 1 and 100),
 product_category text not null check(length(product_category) between 1 and 150),
 product_name text not null check(length(product_name) between 1 and 200),
 model_number text not null check(length(model_number) between 1 and 150),
 description text not null default '' check(length(description)<=8000),
 technical_specifications jsonb not null default '[]' check(jsonb_typeof(technical_specifications)='array'),
 specifications_summary text not null default '' check(length(specifications_summary)<=16000),
 hsn_code text check(hsn_code ~ '^[0-9]{8}$'),
 gst_rate smallint check(gst_rate in (0,5,12,18)),
 standard_selling_price numeric(18,2) check(standard_selling_price>=0 and standard_selling_price<>'NaN'::numeric),
 min_authorised_selling_price numeric(18,2) check(min_authorised_selling_price>=0 and min_authorised_selling_price<>'NaN'::numeric),
 currency text not null default 'INR' check(currency in ('INR','USD')),
 warranty_months integer check(warranty_months between 0 and 600),
 warranty_terms text not null default '' check(length(warranty_terms)<=4000),
 photographs jsonb not null default '[]' check(jsonb_typeof(photographs)='array'),
 documents jsonb not null default '[]' check(jsonb_typeof(documents)='array'),
 demo_video_url text,
 status text not null default 'Active' check(status in ('Active','Discontinued')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 version integer not null default 1 check(version>0),
 primary key(organization_id,id),
 foreign key(organization_id,id) references private.sales_field_records(organization_id,id),
 check(min_authorised_selling_price is null or standard_selling_price is null or min_authorised_selling_price<=standard_selling_price)
);
create unique index products_sku_unique on private.products(organization_id,lower(product_code));
create index products_category_status on private.products(organization_id,status,product_category,product_name);
insert into private.products(organization_id,id,product_code,product_category,product_name,model_number,description,specifications_summary,status,created_at)
select f.organization_id,f.id,coalesce(nullif(btrim(f.details->>'code'),''),'LEGACY-'||f.id),left(coalesce(nullif(btrim(f.details->>'category'),''),'Uncategorised'),150),
 f.title,left(coalesce(nullif(btrim(f.details->>'model'),''),f.title),150),'',
 left(coalesce(f.details->>'specifications',''),16000),
 case when r.archived_at is not null or f.status in ('Archived','Discontinued','Inactive') then 'Discontinued' else 'Active' end,f.created_at
from private.sales_field_records f join public.resources r using(organization_id,id) where f.kind='product';

create table private.product_price_lists(
 organization_id uuid not null references public.organizations(id), id uuid not null default gen_random_uuid(),
 name text not null check(length(name) between 1 and 150),
 kind text not null check(kind in ('Hospital','Distributor','Government','Export','Other')),
 currency text not null check(currency in ('INR','USD')),
 active boolean not null default true, version integer not null default 1,
 primary key(organization_id,id)
);
create unique index product_price_list_name on private.product_price_lists(organization_id,lower(name));
create table private.product_price_tiers(
 organization_id uuid not null,id uuid not null default gen_random_uuid(),product_id uuid not null,price_list_id uuid not null,
 min_quantity integer not null check(min_quantity between 1 and 1000000),
 max_quantity integer check(max_quantity between min_quantity and 1000000),
 unit_price numeric(18,2) not null check(unit_price>=0 and unit_price<>'NaN'::numeric),
 discount_percentage numeric(5,2) not null default 0 check(discount_percentage between 0 and 100),
 effective_from date not null check(isfinite(effective_from)),
 effective_to date check(isfinite(effective_to) and effective_to>=effective_from),
 version integer not null default 1,
 primary key(organization_id,id),
 foreign key(organization_id,product_id) references private.products(organization_id,id),
 foreign key(organization_id,price_list_id) references private.product_price_lists(organization_id,id),
 exclude using gist (organization_id extensions.gist_uuid_ops with =,product_id extensions.gist_uuid_ops with =,
 price_list_id extensions.gist_uuid_ops with =,int4range(min_quantity,max_quantity,'[]') with &&,daterange(effective_from,effective_to,'[]') with &&)
);
create table private.product_access_grants(
 organization_id uuid not null,membership_id uuid not null,
 can_view_min_selling_price boolean not null,can_view_distributor_prices boolean not null,
 can_share_product_docs boolean not null,
 primary key(organization_id,membership_id),
 foreign key(organization_id,membership_id) references public.memberships(organization_id,id)
);
create table private.product_literature_shares(
 token_hash text primary key, organization_id uuid not null, product_id uuid not null,
 document_id uuid not null, document_url text not null, expires_at timestamptz not null,
 foreign key(organization_id,product_id) references private.products(organization_id,id)
);
create index product_share_by_product on private.product_literature_shares(organization_id,product_id);
do $$declare t text; begin
 foreach t in array array['products','product_price_lists','product_price_tiers','product_access_grants','product_literature_shares'] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('revoke all on table private.%I from public,anon,authenticated',t);
 end loop;
end $$;

create function private.product_actor(p_org uuid) returns uuid language sql stable set search_path=pg_catalog as $$
 select a from (select private.field_actor(p_org,'product.read') a) x where 'products'=any(private.workspace_modules(p_org,a))
$$;
create function private.product_flags(p_org uuid,p_member uuid) returns jsonb language sql stable set search_path=pg_catalog as $$
 select jsonb_build_object(
   'can_view_min_selling_price',adm or coalesce(g.can_view_min_selling_price,false),
   'can_view_distributor_prices',adm or coalesce(g.can_view_distributor_prices,false),
   'can_share_product_docs',adm or coalesce(g.can_share_product_docs,false) or
      (g.membership_id is null and private.intake_actor_can(p_org,p_member,'lead.create')),
   'admin',adm)
 from (select private.workspace_is_admin(p_org,p_member) adm) x left join private.product_access_grants g
 on (g.organization_id,g.membership_id)=(p_org,p_member)
$$;
create function private.product_selectable(p_org uuid,p_id uuid) returns boolean language sql stable set search_path=pg_catalog as $$
 select exists(select 1 from private.sales_field_records f join public.resources r using(organization_id,id)
 left join private.products p using(organization_id,id)
 where (f.organization_id,f.id,f.kind)=(p_org,p_id,'product') and r.archived_at is null
 and coalesce(p.status,case when f.status in ('Archived','Inactive','Discontinued') then 'Discontinued' else 'Active' end)='Active')
$$;
create function private.product_text(p_value text,p_max int,p_required boolean default false) returns text
language plpgsql immutable set search_path=pg_catalog as $$
declare v text:=btrim(coalesce(p_value,''));
begin
 if length(v)>p_max or p_required and v='' then raise exception 'Check required catalogue fields and field lengths' using errcode='22023';end if;
 return v;
end $$;
create function private.product_url(p_value text) returns text language plpgsql immutable set search_path=pg_catalog as $$
declare v text:=nullif(btrim(p_value),'');
begin
 if v is not null and (length(v)>2000 or v !~ '^https://[A-Za-z0-9][A-Za-z0-9.-]*(:443)?([/?#][^[:space:]\x00-\x1f]*)?$'
   or position(chr(92) in v)>0) then raise exception 'Enter a valid HTTPS link' using errcode='22023';end if;
 return v;
end $$;
create function private.product_projection(p private.products,flags jsonb) returns jsonb
language sql stable set search_path=pg_catalog as $$
 select (to_jsonb(p)-array['organization_id','min_authorised_selling_price','documents'])
   ||case when (flags->>'can_view_min_selling_price')::boolean then jsonb_build_object('min_authorised_selling_price',p.min_authorised_selling_price) else '{}' end
   ||jsonb_build_object('documents',coalesce((select jsonb_agg(d) from jsonb_array_elements(p.documents) d
     where (flags->>'admin')::boolean or p.status='Active' and d->>'is_approved_for_sharing'='true'),'[]'::jsonb),
     'brochure_url',(select d->>'url' from jsonb_array_elements(p.documents) d where d->>'kind'='Brochure'
       and ((flags->>'admin')::boolean or p.status='Active' and d->>'is_approved_for_sharing'='true') limit 1))
$$;

create function private.product_catalogue(p_org uuid,p_query jsonb,p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid:=private.product_actor(p_org); flags jsonb; title text:=left(btrim(coalesce(p_query->>'search','')),120);
 lists jsonb; filtered uuid:=nullif(p_query->>'price_list','')::uuid; page_offset int:=greatest(0,coalesce((p_query->>'offset')::int,0));
 record private.products;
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
 return (with matched as (
   select p as product,p.product_name,p.product_code from private.products p where p.organization_id=p_org
   and (title='' or position(lower(title) in lower(concat_ws(' ',p.product_name,p.product_code,p.model_number,p.product_category)))>0)
   and (nullif(p_query->>'category','') is null or p.product_category=p_query->>'category')
   and (nullif(p_query->>'status','') is null or p.status=p_query->>'status')
   and (nullif(p_query->>'gst','') is null or p.gst_rate::text=p_query->>'gst')
   and (filtered is null or exists(select 1 from private.product_price_tiers t where (t.organization_id,t.product_id,t.price_list_id)=(p_org,p.id,filtered)
    and daterange(t.effective_from,t.effective_to,'[]') @> (select (now() at time zone timezone)::date from public.organizations where id=p_org)))
 )
 select jsonb_build_object('flags',flags,'price_lists',lists,'total',(select count(*) from matched),
   'categories',(select coalesce(jsonb_agg(c order by c),'[]') from (select distinct product_category c from private.products where organization_id=p_org) q),
   'rows',coalesce((select jsonb_agg(private.product_projection(m.product,flags) order by m.product_name,m.product_code)
        from (select * from matched order by product_name,product_code offset page_offset limit 30) m),'[]')));
end $$;

create function private.product_save(p_org uuid,p_actor uuid,p_id uuid,p_version integer,data jsonb) returns uuid
language plpgsql set search_path=pg_catalog as $$
declare sku text:=private.product_text(data->>'product_code',100,true);
 item private.products; doc jsonb; photo jsonb; spec jsonb; docs jsonb:='[]'; photos jsonb:='[]'; specs jsonb:='[]';
 seen text[]:='{}'; d_id uuid; link text; title text;
begin
 if jsonb_typeof(data) is distinct from 'object' then raise exception 'Invalid product' using errcode='22023'; end if;
 if p_id is not null then
   select * into item from private.products where (organization_id,id)=(p_org,p_id) for update;
   if not found or p_version is distinct from item.version then raise sqlstate 'PT409' using message='Product changed. Refresh and retry.';end if;
 end if;
 item.product_code:=sku;
 item.product_name:=private.product_text(data->>'product_name',200,true);
 item.product_category:=private.product_text(data->>'product_category',150,true);
 item.model_number:=private.product_text(data->>'model_number',150,true);
 item.description:=private.product_text(data->>'description',8000);
 item.specifications_summary:=private.product_text(data->>'specifications_summary',16000);
 item.hsn_code:=nullif(btrim(data->>'hsn_code'),'');
 item.gst_rate:=nullif(data->>'gst_rate','')::smallint;
 item.standard_selling_price:=nullif(data->>'standard_selling_price','')::numeric;
 item.min_authorised_selling_price:=nullif(data->>'min_authorised_selling_price','')::numeric;
 item.currency:=coalesce(nullif(data->>'currency',''),'INR');
 item.warranty_months:=nullif(data->>'warranty_months','')::integer;
 item.warranty_terms:=private.product_text(data->>'warranty_terms',4000);
 item.demo_video_url:=private.product_url(data->>'demo_video_url');
 item.status:=coalesce(nullif(data->>'status',''),'Active');
 if data ? 'technical_specifications' then
   if jsonb_typeof(data->'technical_specifications') is distinct from 'array' or jsonb_array_length(data->'technical_specifications')>100 then
     raise exception 'Enter up to 100 specifications per product' using errcode='22023';end if;
   for spec in select value from jsonb_array_elements(data->'technical_specifications') loop
     title:=private.product_text(spec->>'name',150,true);
     if lower(title)=any(seen) then raise exception 'Specification names must be unique' using errcode='22023';end if;
     seen:=array_append(seen,lower(title));
     specs:=specs||jsonb_build_array(jsonb_build_object('name',title,'value',private.product_text(spec->>'value',1500,true)));
   end loop;
   item.technical_specifications:=specs;
 end if;
 if data ? 'photographs' then
   if jsonb_typeof(data->'photographs') is distinct from 'array' or jsonb_array_length(data->'photographs')>15 then
      raise exception 'Enter up to 15 photographs' using errcode='22023';end if;
   for photo in select value from jsonb_array_elements(data->'photographs') loop
     link:=private.product_url(photo->>'url');
     if link is null then raise exception 'Photographs require an HTTPS image URL' using errcode='22023';end if;
     photos:=photos||jsonb_build_array(jsonb_build_object('url',link,'alt',private.product_text(photo->>'alt',150),'primary',coalesce((photo->>'primary')::boolean,false)));
   end loop;
   if (select count(*) from jsonb_array_elements(photos) x where x->>'primary'='true')>1 then raise exception 'Choose a single primary photo' using errcode='22023';end if;
   item.photographs:=photos;
 end if;
 if data ? 'documents' then
   if jsonb_typeof(data->'documents') is distinct from 'array' or jsonb_array_length(data->'documents')>30 then
      raise exception 'Enter up to 30 documents' using errcode='22023';end if;
   seen:='{}';
   for doc in select value from jsonb_array_elements(data->'documents') loop
     d_id:=coalesce(nullif(doc->>'id','')::uuid,gen_random_uuid());
     link:=private.product_url(doc->>'url');
     if link is null or d_id::text=any(seen) or coalesce(doc->>'kind','') not in ('Brochure','Datasheet','Manual','Other') then
       raise exception 'Check document type and URL' using errcode='22023';end if;
     seen:=array_append(seen,d_id::text);
     docs:=docs||jsonb_build_array(jsonb_build_object('id',d_id,'name',private.product_text(doc->>'name',150,true),
       'url',link,'kind',doc->>'kind','is_approved_for_sharing',coalesce((doc->>'is_approved_for_sharing')::boolean,false)));
   end loop;
   item.documents:=docs;
 end if;
 if p_id is not null and exists(select 1 from private.product_price_tiers t join private.product_price_lists l
   on (l.organization_id,l.id)=(t.organization_id,t.price_list_id)
   where (t.organization_id,t.product_id,l.currency)=(p_org,p_id,item.currency) and l.active
     and coalesce(t.effective_to,'infinity'::date)>=current_date and
     round(t.unit_price*(1-t.discount_percentage/100),2)<item.min_authorised_selling_price) then
   raise exception 'Adjust current and future slabs before raising the floor price' using errcode='22023';end if;
 if p_id is null then
   p_id:=private.field_insert(p_org,p_actor,'product',p_actor,null,null,null,item.product_name,
     item.status,null,null,jsonb_build_object('code',sku,'category',item.product_category,'model',item.model_number));
   item.organization_id:=p_org; item.id:=p_id; item.version:=1; item.created_at:=now();item.updated_at:=now();
   item.technical_specifications:=coalesce(item.technical_specifications,'[]');item.photographs:=coalesce(item.photographs,'[]');item.documents:=coalesce(item.documents,'[]');
   insert into private.products select (item).*;
 else
   update private.products p set product_code=sku,product_name=item.product_name,product_category=item.product_category,
     model_number=item.model_number,description=item.description,technical_specifications=item.technical_specifications,
     specifications_summary=item.specifications_summary,hsn_code=item.hsn_code,gst_rate=item.gst_rate,
     standard_selling_price=item.standard_selling_price,min_authorised_selling_price=item.min_authorised_selling_price,
     currency=item.currency,warranty_months=item.warranty_months,warranty_terms=item.warranty_terms,
     photographs=item.photographs,documents=item.documents,demo_video_url=item.demo_video_url,status=item.status,
     updated_at=clock_timestamp(),version=p.version+1 where (p.organization_id,p.id)=(p_org,p_id);
   update private.sales_field_records f set title=item.product_name,status=item.status,version=f.version+1,
     details=f.details||jsonb_build_object('code',sku,'category',item.product_category,'model',item.model_number)
     where (f.organization_id,f.id)=(p_org,p_id);
 end if;
 return p_id;
end $$;

create function private.product_command(p_org uuid,p_action text,p_key uuid,data jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=private.product_actor(p_org); flags jsonb; prior private.operation_receipts%rowtype; req text; result jsonb;
 product uuid:=nullif(data->>'product_id','')::uuid; item private.products; list_id uuid:=nullif(data->>'price_list_id','')::uuid;
 pv private.product_price_lists; tier private.product_price_tiers; ref uuid:=nullif(data->>'id','')::uuid;
 target uuid; doc jsonb; row_data jsonb; n int:=0; access_member uuid; contact_id uuid; account_id uuid;
 token text; chosen_currency text; expired_at timestamptz; amount numeric; discount numeric;
begin
 if actor is null or p_key is null then raise exception 'Product Catalogue access denied' using errcode='42501';end if;
 if jsonb_typeof(data) is distinct from 'object' or octet_length(data::text)>1000000 then raise exception 'Invalid catalogue request' using errcode='22023';end if;
 flags:=private.product_flags(p_org,actor);
 if (p_action='share' and not (flags->>'can_share_product_docs')::boolean)
   or (p_action<>'share' and not (flags->>'admin')::boolean) then raise exception 'Catalogue permission required' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text||':'||p_key::text,0));
 req:=encode(sha256(convert_to(jsonb_build_array(p_action,data)::text,'UTF8')),'hex');
 select * into prior from private.operation_receipts where (organization_id,actor_membership_id,operation_key)=(p_org,actor,p_key);
 if found then
   if prior.command_type<>'product.command' or prior.request_hash<>req then raise sqlstate 'PT409' using message='Request key already used';end if;
   if p_action='export' then return (select coalesce(jsonb_agg(private.product_projection(q,flags) order by q.product_code),'[]') from private.products q where q.organization_id=p_org);end if;
   return prior.response_snapshot;
 end if;
 if p_action in ('save_product','save_list','save_tier','import') then
   perform pg_advisory_xact_lock(hashtextextended('product-pricing:'||p_org::text,0));
 end if;
 case p_action
 when 'save_product' then
   target:=private.product_save(p_org,actor,ref,(data->>'version')::int,data);
   result:=jsonb_build_object('id',target);
 when 'import' then
   if jsonb_typeof(data->'rows') is distinct from 'array' or jsonb_array_length(data->'rows') not between 1 and 250 then
    raise exception 'Import 1–250 products per file' using errcode='22023';end if;
   if exists(select 1 from jsonb_array_elements(data->'rows') r group by lower(btrim(r->>'product_code')) having count(*)>1) then
    raise exception 'A product code is duplicated in the file' using errcode='22023';end if;
   for row_data in select value from jsonb_array_elements(data->'rows') loop
     n:=n+1;
     select * into item from private.products where organization_id=p_org and lower(product_code)=lower(btrim(row_data->>'product_code')) for update;
     begin
       perform private.product_save(p_org,actor,item.id,item.version,
          coalesce(case when item.id is not null then to_jsonb(item) end,'{}')||row_data);
     exception when data_exception or integrity_constraint_violation then
       raise exception 'Catalogue row %: %',n+1,sqlerrm using errcode='22023';
     end;
   end loop;
   result:=jsonb_build_object('imported',n);
 when 'export' then
   result:=(select coalesce(jsonb_agg(private.product_projection(q,flags) order by q.product_code),'[]') from private.products q where q.organization_id=p_org);
 when 'save_list' then
   chosen_currency:=data->>'currency';
   if ref is not null then
     select * into pv from private.product_price_lists where (organization_id,id)=(p_org,ref) for update;
     if not found or pv.version is distinct from (data->>'version')::int then raise sqlstate 'PT409' using message='Price list changed. Refresh and retry.';end if;
     if (pv.currency,pv.kind) is distinct from (chosen_currency,data->>'kind') and exists(select 1 from private.product_price_tiers where (organization_id,price_list_id)=(p_org,ref))
       then raise exception 'Create a new price list to change the currency or audience of existing slabs' using errcode='22023';end if;
     if coalesce((data->>'active')::boolean,true) and exists(select 1 from private.product_price_tiers t join private.products p
       on (p.organization_id,p.id)=(t.organization_id,t.product_id) where (t.organization_id,t.price_list_id)=(p_org,ref)
       and p.currency=chosen_currency and coalesce(t.effective_to,'infinity'::date)>=current_date and
         round(t.unit_price*(1-t.discount_percentage/100),2)<p.min_authorised_selling_price)
       then raise exception 'Adjust slabs below the floor before activating this list' using errcode='22023';end if;
     update private.product_price_lists set name=private.product_text(data->>'name',150,true),kind=data->>'kind',currency=chosen_currency,
       active=coalesce((data->>'active')::boolean,true),version=version+1 where (organization_id,id)=(p_org,ref);
   else
     insert into private.product_price_lists(organization_id,name,kind,currency,active) values(p_org,private.product_text(data->>'name',150,true),data->>'kind',
       chosen_currency,coalesce((data->>'active')::boolean,true)) returning id into ref;
   end if;
   result:=jsonb_build_object('id',ref);
 when 'save_tier' then
   select * into pv from private.product_price_lists where (organization_id,id)=(p_org,list_id) for update;
   if not found then raise exception 'Price list unavailable' using errcode='42501';end if;
   select * into item from private.products where (organization_id,id)=(p_org,product) for update;
   if not found then raise exception 'Product unavailable' using errcode='42501';end if;
   amount:=(data->>'unit_price')::numeric;discount:=coalesce(nullif(data->>'discount_percentage','')::numeric,0);
   if pv.currency=item.currency and round(amount*(1-discount/100),2)<item.min_authorised_selling_price
     then raise exception 'This slab falls below the authorised floor' using errcode='22023';end if;
   if ref is not null then
     update private.product_price_tiers set price_list_id=list_id,min_quantity=(data->>'min_quantity')::int,
       max_quantity=nullif(data->>'max_quantity','')::int,unit_price=amount,discount_percentage=discount,
       effective_from=(data->>'effective_from')::date,effective_to=nullif(data->>'effective_to','')::date,version=version+1
     where (organization_id,id,product_id,version)=(p_org,ref,product,(data->>'version')::int);
     if not found then raise sqlstate 'PT409' using message='Price slab changed. Refresh and retry.';end if;
   else
     insert into private.product_price_tiers(organization_id,product_id,price_list_id,min_quantity,max_quantity,unit_price,discount_percentage,effective_from,effective_to)
     values(p_org,product,list_id,(data->>'min_quantity')::int,nullif(data->>'max_quantity','')::int,amount,discount,
       (data->>'effective_from')::date,nullif(data->>'effective_to','')::date) returning id into ref;
   end if;
   target:=product; result:=jsonb_build_object('id',ref);
 when 'access' then
   access_member:=nullif(data->>'membership_id','')::uuid;
   if not exists(select 1 from public.memberships m where (m.organization_id,m.id)=(p_org,access_member) and m.status='Active')
      or not 'products'=any(private.workspace_modules(p_org,access_member)) or private.workspace_is_admin(p_org,access_member)
      then raise exception 'Choose an active standard user with catalogue access' using errcode='22023';end if;
   insert into private.product_access_grants values(p_org,access_member,coalesce((data->>'can_view_min_selling_price')::boolean,false),
     coalesce((data->>'can_view_distributor_prices')::boolean,false),coalesce((data->>'can_share_product_docs')::boolean,false))
   on conflict(organization_id,membership_id) do update set can_view_min_selling_price=excluded.can_view_min_selling_price,
     can_view_distributor_prices=excluded.can_view_distributor_prices,can_share_product_docs=excluded.can_share_product_docs;
   result:=jsonb_build_object('membership_id',access_member);
 when 'share' then
   if data->>'channel' is null or data->>'channel' not in ('Email','WhatsApp') then raise exception 'Choose Email or WhatsApp' using errcode='22023';end if;
   select * into item from private.products where (organization_id,id)=(p_org,product) and status='Active' for share;
   select x into doc from jsonb_array_elements(item.documents) x where x->>'id'=data->>'document_id' and x->>'is_approved_for_sharing'='true';
   if doc is null then raise exception 'Only approved literature from active products can be shared' using errcode='42501';end if;
   contact_id:=nullif(data->>'contact_id','')::uuid;
   if contact_id is not null then
     if not private.contact_visible(p_org,actor,contact_id) then raise exception 'Contact unavailable' using errcode='42501';end if;
     select f.account_id into account_id from private.sales_field_records f where (f.organization_id,f.id)=(p_org,contact_id)
       and private.customer_visible(p_org,actor,f.account_id);
   end if;
   expired_at:=now()+interval '48 hours';
   token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
   insert into private.product_literature_shares values(encode(sha256(convert_to(token,'UTF8')),'hex'),p_org,product,
     (doc->>'id')::uuid,doc->>'url',expired_at);
   target:=product; result:=jsonb_build_object('token',token,'expires_at',expired_at);
   if account_id is not null then
     insert into private.customer_activity(organization_id,account_id,actor_id,id,kind,summary)
       values(p_org,account_id,actor,gen_random_uuid(),'Note','Prepared product literature: '||(data->>'channel')||' share for '||item.product_name);
   end if;
 else raise exception 'Unknown catalogue command' using errcode='22023';
 end case;
 insert into private.audit_events(organization_id,actor_membership_id,resource_id,action,request_id,redacted_details)
 values(p_org,actor,target,'product.'||p_action,p_key,jsonb_strip_nulls(jsonb_build_object(
   'channel',data->>'channel','document',data->>'document_id','contact',contact_id,'member',access_member,
   'can_view_min_selling_price',data->'can_view_min_selling_price','can_view_distributor_prices',data->'can_view_distributor_prices',
   'can_share_product_docs',data->'can_share_product_docs')));
 insert into private.operation_receipts(organization_id,actor_membership_id,operation_key,command_type,request_hash,response_snapshot)
 values(p_org,actor,p_key,'product.command',req,case when p_action='export' then '{}'::jsonb else result end);
 return result;
exception when exclusion_violation then raise sqlstate 'PT409' using message='A price slab already covers those quantities and dates.';
when unique_violation then raise sqlstate 'PT409' using message='A product code or price list name already exists.';
end $$;

create function private.redeem_product_literature(p_token text) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
 select jsonb_build_object('product_name',p.product_name,'document_name',d->>'name','url',s.document_url,'expires_at',s.expires_at)
 from private.product_literature_shares s join private.products p on (p.organization_id,p.id)=(s.organization_id,s.product_id)
 cross join lateral jsonb_array_elements(p.documents) d
 where p_token ~ '^[0-9a-f]{64}$' and s.token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex')
 and s.expires_at>now() and p.status='Active' and d->>'id'=s.document_id::text
 and d->>'is_approved_for_sharing'='true' and d->>'url'=s.document_url
$$;
create function private.product_spec_sheet(p_org uuid,p_product uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if private.product_actor(p_org) is null and not private.tender_has_access(p_org,private.tender_actor(p_org),'tender.read') then
   raise exception 'Product specifications unavailable' using errcode='42501';end if;
 return (select jsonb_build_object('specifications',p.technical_specifications,'summary',p.specifications_summary)
   from private.products p where (p.organization_id,p.id)=(p_org,p_product));
end $$;
create function private.product_share_contacts(p_org uuid,p_search text) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid:=private.product_actor(p_org); term text:=left(lower(btrim(coalesce(p_search,''))),100);
begin
 if actor is null or not (private.product_flags(p_org,actor)->>'can_share_product_docs')::boolean then
  raise exception 'Share access denied' using errcode='42501';end if;
 return (select coalesce(jsonb_agg(to_jsonb(q) order by q.name),'[]') from (
  select f.id,f.title name,a.name customer,
    coalesce(f.details->>'whatsapp',f.details->>'whatsapp_phone',f.details->>'phone') phone,f.details->>'email' email
  from private.sales_field_records f left join public.accounts a on (a.organization_id,a.id)=(f.organization_id,f.account_id)
  where f.organization_id=p_org and f.kind='contact' and private.contact_visible(p_org,actor,f.id)
   and (term='' or position(term in lower(concat_ws(' ',f.title,a.name)))>0) order by f.title,f.id limit 50
 ) q);
end $$;
create function public.product_catalogue(p_org uuid,p_query jsonb default '{}'::jsonb,p_id uuid default null) returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$ select private.product_catalogue(p_org,p_query,p_id) $$;
create function public.product_command(p_org uuid,p_action text,p_key uuid,p_input jsonb) returns jsonb
language sql security invoker set search_path=pg_catalog as $$ select private.product_command(p_org,p_action,p_key,p_input) $$;
create function public.redeem_product_literature(p_token text) returns jsonb
language sql stable security invoker set search_path=pg_catalog
return private.redeem_product_literature(p_token);
create function public.product_spec_sheet(p_org uuid,p_product uuid) returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$ select private.product_spec_sheet(p_org,p_product) $$;
create function public.product_share_contacts(p_org uuid,p_search text default '') returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$ select private.product_share_contacts(p_org,p_search) $$;

alter function private.workspace_user_directory(uuid) rename to workspace_user_directory_pre_catalogue;
create function private.workspace_user_directory(p_org uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(x||jsonb_build_object('product_access',private.product_flags(p_org,(x->>'id')::uuid)) order by n),'[]')
 from jsonb_array_elements(private.workspace_user_directory_pre_catalogue(p_org)) with ordinality d(x,n)
$$;
revoke all on function private.workspace_user_directory_pre_catalogue(uuid),private.workspace_user_directory(uuid) from public,anon,authenticated,service_role;
grant execute on function private.workspace_user_directory(uuid) to authenticated;
do $$declare f record; begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname in ('private','public') and (p.proname like 'product\_%' escape '\' or p.proname='redeem_product_literature')
 loop execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);end loop;
end $$;
grant execute on function private.product_catalogue(uuid,jsonb,uuid),public.product_catalogue(uuid,jsonb,uuid),
 private.product_command(uuid,text,uuid,jsonb),public.product_command(uuid,text,uuid,jsonb),
 private.product_share_contacts(uuid,text),public.product_share_contacts(uuid,text),
 private.product_spec_sheet(uuid,uuid),public.product_spec_sheet(uuid,uuid) to authenticated;
grant execute on function private.redeem_product_literature(text),public.redeem_product_literature(text) to anon,authenticated;

alter function private.read_sales_field(uuid,text,integer) rename to read_sales_field_pre_catalogue;
alter function private.run_sales_field(uuid,text,text,uuid,jsonb) rename to run_sales_field_pre_catalogue;
create function private.read_sales_field(p_org uuid,p_kind text,p_offset integer) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if p_kind in ('equipment','quotation','financial_reference','target') then raise exception 'Workspace retired' using errcode='42501';end if;
 return private.read_sales_field_pre_catalogue(p_org,p_kind,p_offset);
end $$;
create function private.run_sales_field(p_org uuid,p_kind text,p_action text,p_key uuid,p_data jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
begin
 if p_kind in ('equipment','quotation','financial_reference','target','product') then
   raise exception 'Use the active workspace for this record' using errcode='42501';end if;
 return private.run_sales_field_pre_catalogue(p_org,p_kind,p_action,p_key,p_data);
end $$;
revoke all on function private.read_sales_field_pre_catalogue(uuid,text,integer),private.run_sales_field_pre_catalogue(uuid,text,text,uuid,jsonb),
 private.read_sales_field(uuid,text,integer),private.run_sales_field(uuid,text,text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.read_sales_field(uuid,text,integer),private.run_sales_field(uuid,text,text,uuid,jsonb) to authenticated;

create function private.active_related(p_items jsonb) returns jsonb
language sql immutable set search_path=pg_catalog as $$
 select coalesce(jsonb_agg(e order by n),'[]') from jsonb_array_elements(coalesce(p_items,'[]')) with ordinality x(e,n)
 where coalesce(e->>'kind','') not in ('equipment','quotation','financial_reference','target')
$$;
revoke all on function private.active_related(jsonb) from public,anon,authenticated,service_role;
alter function private.read_customer_master(uuid,jsonb,uuid) rename to read_customer_master_pre_catalogue;
alter function private.read_lead_management(uuid,jsonb,uuid) rename to read_lead_management_pre_catalogue;
create function private.read_customer_master(p_org uuid,p_query jsonb,p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare j jsonb:=private.read_customer_master_pre_catalogue(p_org,p_query,p_id);
begin
 if j?'related' then j:=jsonb_set(j,'{related}',private.active_related(j->'related'));end if;
 return j;
end $$;
create function private.read_lead_management(p_org uuid,p_query jsonb,p_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare j jsonb:=private.read_lead_management_pre_catalogue(p_org,p_query,p_id);
begin
 if j?'related' then j:=jsonb_set(j,'{related}',private.active_related(j->'related'));end if;
 return j;
end $$;
revoke all on function private.read_customer_master_pre_catalogue(uuid,jsonb,uuid),private.read_lead_management_pre_catalogue(uuid,jsonb,uuid),
 private.read_customer_master(uuid,jsonb,uuid),private.read_lead_management(uuid,jsonb,uuid) from public,anon,authenticated,service_role;
grant execute on function private.read_customer_master(uuid,jsonb,uuid),private.read_lead_management(uuid,jsonb,uuid) to authenticated;

alter function private.field_link_allowed(uuid,uuid,uuid) rename to field_link_allowed_pre_catalogue;
create function private.field_link_allowed(p_org uuid,p_actor uuid,p_parent uuid) returns boolean
language sql stable set search_path=pg_catalog as $$
 select not exists(select 1 from public.resources r where (r.organization_id,r.id)=(p_org,p_parent)
   and r.resource_type in ('equipment','quotation','financial_reference','target'))
 and private.field_link_allowed_pre_catalogue(p_org,p_actor,p_parent)
$$;
revoke all on function private.field_link_allowed(uuid,uuid,uuid),private.field_link_allowed_pre_catalogue(uuid,uuid,uuid)
 from public,anon,authenticated,service_role;

-- The old attachment/award records remain linked for audit purposes.
update private.tenders t set execution_terms=t.execution_terms
 ||jsonb_strip_nulls(jsonb_build_object('po',nullif(f.details->>'number',''),'po_date',nullif(f.details->>'document_on','')))
from private.sales_field_records f where (f.organization_id,f.id)=(t.organization_id,t.linked_sales_order_id)
and nullif(t.execution_terms->>'po','') is null;

-- Change only the retired-order dependencies in the current tender command.
do $$declare source text; updated text; begin
 source:=pg_get_functiondef('private.execute_tender_command(uuid,text,jsonb,uuid,uuid,integer)'::regprocedure);
 updated:=replace(source,'status_value=''Awarded'' or t.linked_sales_order_id is not null',
  'status_value=''Awarded'' or nullif(t.execution_terms->>''po'','''') is not null');
 updated:=replace(updated,'stage_value not in (''Awarded'',''Order Execution'',''Completed'') or t.linked_sales_order_id is null',
 'stage_value not in (''Awarded'',''Order Execution'',''Completed'') or nullif(t.execution_terms->>''po'','''') is null');
 updated:=replace(updated,'Link a sales order before adding billing milestones','Record the PO / NOA reference before adding billing milestones');
 updated:=regexp_replace(updated,$p$ when 'link_order','convert_order' then.*? when 'execution_terms' then$p$,
  $r$ when 'link_order','convert_order' then
   raise exception 'Record the purchase order or NOA directly in the tender' using errcode='22023';
 when 'execution_terms' then$r$,'s');
 if source=updated or position('update private.tenders set linked_sales_order_id' in updated)>0 then
   raise exception 'Unexpected tender command version';end if;
 execute updated;
end $$;

alter function private.tender_workspace(uuid,uuid) rename to tender_workspace_pre_catalogue;
create function private.tender_workspace(p_organization_id uuid,p_tender_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare j jsonb:=private.tender_workspace_pre_catalogue(p_organization_id,p_tender_id);
 terms jsonb;
begin
 if p_tender_id is not null and j ? 'record' then
   select t.execution_terms-array['ld_amount','ld_risk'] into terms from private.tenders t
     where (t.organization_id,t.id)=(p_organization_id,p_tender_id);
   j:=jsonb_set(j,'{record}',((j->'record')-'linked_sales_order_id')||jsonb_build_object('execution_terms',
      coalesce(j->'record'->'execution_terms',terms,'{}')));
 end if;
 if jsonb_typeof(j#>'{choices,products}')='array' then
   j:=jsonb_set(j,'{choices,products}',(select coalesce(jsonb_agg(x order by n),'[]')
    from jsonb_array_elements(j#>'{choices,products}') with ordinality v(x,n)
    where private.product_selectable(p_organization_id,(x->>'id')::uuid)));
 end if;
 return j-'orders';
end $$;
revoke all on function private.tender_workspace_pre_catalogue(uuid,uuid),private.tender_workspace(uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function private.tender_workspace(uuid,uuid) to authenticated;

-- Exclude discontinued models from new opportunities to select a product.
do $$declare source text; changed text; begin
 source:=pg_get_functiondef('private.demo_workspace(uuid,uuid,uuid,uuid)'::regprocedure);
 changed:=replace(source,'p.kind=''product'' and r.archived_at is null','p.kind=''product'' and private.product_selectable(p_org,p.id)');
 if source=changed then raise exception 'Unexpected demo catalogue query';end if;execute changed;
 source:=pg_get_functiondef('private.demo_command(uuid,text,uuid,jsonb)'::regprocedure);
 changed:=replace(source,'(p_org,product,''product'') and r.archived_at is null',
 '(p_org,product,''product'') and private.product_selectable(p_org,product)');
 changed:=replace(changed,'(p_org,product) and p.kind=''product'' and r.archived_at is null',
 '(p_org,product) and p.kind=''product'' and private.product_selectable(p_org,product)');
 if source=changed then raise exception 'Unexpected demo product validation';end if;execute changed;
end $$;

alter function private.field_reference_data(uuid,text,uuid,text) rename to field_reference_data_pre_catalogue;
create function private.field_reference_data(p_org uuid,p_mode text,p_account uuid,p_search text) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare j jsonb:=private.field_reference_data_pre_catalogue(p_org,p_mode,p_account,p_search);
begin
 j:=j-'commercial';
 if j?'related' then j:=jsonb_set(j,'{related}',private.active_related(j->'related'));end if;
 if j?'products' then
   j:=jsonb_set(j,'{products}',(select coalesce(jsonb_agg(x order by n),'[]')
    from jsonb_array_elements(j->'products') with ordinality v(x,n) where private.product_selectable(p_org,(x->>'id')::uuid)));
 end if;
 return j;
end $$;
alter function private.field_report(uuid,uuid,date) rename to field_report_pre_catalogue;
create function private.field_report(p_org uuid,p_member uuid,p_day date) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
 select private.field_report_pre_catalogue(p_org,p_member,p_day)-array['quotations','orders']
$$;
revoke all on function private.field_reference_data_pre_catalogue(uuid,text,uuid,text),private.field_reference_data(uuid,text,uuid,text),
 private.field_report_pre_catalogue(uuid,uuid,date),private.field_report(uuid,uuid,date) from public,anon,authenticated,service_role;
grant execute on function private.field_reference_data(uuid,text,uuid,text),private.field_report(uuid,uuid,date) to authenticated;
