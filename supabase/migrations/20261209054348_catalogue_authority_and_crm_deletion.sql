-- Guard the established lead archive command where the mutation is executed.
do $$
declare
  source text := pg_get_functiondef('private.field_lead_command_base(uuid,text,uuid,jsonb)'::regprocedure);
  old text := $old$if not private.intake_actor_can(p_org,actor,'lead.manage') then$old$;
begin
  if strpos(source, old) = 0 then raise exception 'Lead archive authorization changed'; end if;
  execute replace(source, old, $new$if not private.workspace_is_admin(p_org,actor) then$new$);
end $$;

-- Retain the account identity required by historical leads, visits and the audit log.
alter function private.command_customer_master(uuid,text,uuid,jsonb) rename to command_customer_master_before_deletion;
revoke all on function private.command_customer_master_before_deletion(uuid,text,uuid,jsonb) from public,anon,authenticated,service_role;
create function private.command_customer_master(p_org uuid,p_action text,p_key uuid,p_input jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  actor uuid;
  target uuid;
  digest text;
  receipt private.operation_receipts%rowtype;
  result jsonb;
begin
  if p_action is distinct from 'delete' then
    return private.command_customer_master_before_deletion(p_org,p_action,p_key,p_input);
  end if;
  actor:=private.staff_admin_actor(p_org,'account.read');
  if actor is null or not private.workspace_is_admin(p_org,actor) then
    raise exception 'Only an Admin may delete customers' using errcode='42501';
  end if;
  if p_key is null or jsonb_typeof(p_input) is distinct from 'object' or octet_length(p_input::text)>1000 then
    raise exception 'Invalid customer deletion' using errcode='22023';
  end if;
  target:=nullif(p_input->>'id','')::uuid;
  if target is null then raise exception 'Choose a customer' using errcode='22023'; end if;
  perform 1 from public.memberships where (organization_id,id)=(p_org,actor) and status='Active' for share;
  if not found then raise exception 'Customer access denied' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text||':'||p_key::text,0));
  digest:=encode(sha256(convert_to(p_input::text,'UTF8')),'hex');
  select * into receipt from private.operation_receipts
    where (organization_id,actor_membership_id,operation_key)=(p_org,actor,p_key);
  if found then
    if receipt.command_type<>'customer.delete' or receipt.request_hash<>digest then
      raise sqlstate 'PT409' using message='Request key already used';
    end if;
    return receipt.response_snapshot;
  end if;
  update public.resources set archived_at=now()
    where (organization_id,id,resource_type)=(p_org,target,'account') and archived_at is null;
  if not found then raise sqlstate 'PT404' using message='Customer unavailable'; end if;
  delete from private.customer_master where (organization_id,account_id)=(p_org,target);
  result:=jsonb_build_object('id',target,'visible',false);
  insert into private.audit_events(organization_id,actor_membership_id,resource_id,action,request_id)
    values(p_org,actor,target,'customer.delete',p_key);
  insert into private.operation_receipts(organization_id,actor_membership_id,operation_key,command_type,request_hash,response_snapshot)
    values(p_org,actor,p_key,'customer.delete',digest,result);
  return result;
end $$;
revoke all on function private.command_customer_master(uuid,text,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.command_customer_master(uuid,text,uuid,jsonb) to authenticated;

-- Product files use the existing private broker and product visibility.
alter function private.file_parent_allowed(uuid,uuid,text,uuid,uuid,text,boolean) rename to file_parent_allowed_before_products;
create function private.file_parent_allowed(p_org uuid,p_parent uuid,p_type text,p_owner uuid,p_actor uuid,p_purpose text,p_download boolean)
returns boolean language sql stable set search_path=pg_catalog as $$
  select case when p_type='product' then
    p_purpose='business_document' and p_actor is not null
    and 'products'=any(private.workspace_modules(p_org,p_actor))
    and private.intake_actor_can(p_org,p_actor,'product.read')
    and exists(select 1 from private.products p where (p.organization_id,p.id)=(p_org,p_parent)
      and (private.workspace_is_admin(p_org,p_actor) or (p_download and p.status='Active')))
  else private.file_parent_allowed_before_products(p_org,p_parent,p_type,p_owner,p_actor,p_purpose,p_download) end
$$;
revoke all on function private.file_parent_allowed(uuid,uuid,text,uuid,uuid,text,boolean) from public,anon,authenticated,service_role;

do $$
declare
  src text:=pg_get_functiondef('private.reserve_file_stage(uuid,uuid,uuid,text,text,text,bigint)'::regprocedure);
  anchor text:=$old$and created_at > now() - interval '1 hour') >= 20 then$old$;
begin
  if strpos(src,anchor)=0 then raise exception 'Unexpected upload quota'; end if;
  execute replace(src,anchor,$new$and created_at > now() - interval '1 hour') >= (case when parent_type='product' then 60 else 20 end) then$new$);
end $$;

alter function private.file_worker_stage(uuid,uuid,uuid,boolean) rename to file_worker_stage_before_products;
create function private.file_worker_stage(p_user uuid,p_session uuid,p_stage uuid,p_download boolean)
returns private.file_upload_stages language plpgsql set search_path=pg_catalog as $$
declare
  s private.file_upload_stages:=private.file_worker_stage_before_products(p_user,p_session,p_stage,p_download);
  product private.products;
  actor uuid;
begin
  select * into product from private.products where (organization_id,id)=(s.organization_id,s.parent_resource_id);
  if not found then return s; end if;
  if s.declared_mime not in ('application/pdf','image/jpeg','image/png','image/tiff') then
    raise exception 'Unsupported catalogue format' using errcode='22023';
  end if;
  if p_download then
    select m.id into actor from public.memberships m
      where (m.organization_id,m.user_id)=(s.organization_id,p_user) and m.status='Active';
    if not exists(select 1 from jsonb_array_elements(product.photographs) photo where photo->>'file_id'=s.id::text)
      and not exists(select 1 from jsonb_array_elements(product.documents) doc where doc->>'file_id'=s.id::text
        and (private.workspace_is_admin(s.organization_id,actor) or doc->>'is_approved_for_sharing'='true')) then
      raise exception 'File unavailable' using errcode='42501';
    end if;
  end if;
  return s;
end $$;
revoke all on function private.file_worker_stage(uuid,uuid,uuid,boolean) from public,anon,authenticated,service_role;

create function private.product_attachment(p_org uuid,p_product uuid,p_file uuid,p_photo boolean)
returns jsonb language plpgsql stable set search_path=pg_catalog as $$
declare
  attachment jsonb;
begin
  select jsonb_build_object('file_id',s.id,'file_name',s.original_name,'mime',s.declared_mime) into attachment
  from private.file_upload_stages s join private.file_upload_objects o on o.stage_id=s.id
  where (s.organization_id,s.parent_resource_id,s.id)=(p_org,p_product,p_file)
    and s.purpose='business_document' and (o.verdict='clean' or o.format_validated_at is not null)
    and case when p_photo then s.declared_mime in ('image/jpeg','image/png','image/tiff') else s.declared_mime='application/pdf' end;
  if attachment is null then raise exception 'Choose a validated attachment on this product' using errcode='22023'; end if;
  return attachment;
end $$;
revoke all on function private.product_attachment(uuid,uuid,uuid,boolean) from public,anon,authenticated,service_role;

do $$
declare
  src text := pg_get_functiondef('private.product_save(uuid,uuid,uuid,integer,jsonb)'::regprocedure);
  updated text;
begin
  updated:=replace(src,$old$     link:=private.product_url(photo->>'url');
     if link is null then raise exception 'Photographs require an HTTPS image URL' using errcode='22023';end if;
     photos:=photos||jsonb_build_array(jsonb_build_object('url',link,'alt',private.product_text(photo->>'alt',150),'primary',coalesce((photo->>'primary')::boolean,false)));$old$,
$new$     link:=private.product_url(photo->>'url');
     if link is null and photo->>'file_id' is null then raise exception 'Choose a photograph' using errcode='22023';end if;
     photos:=photos||jsonb_build_array(jsonb_build_object('url',link,'alt',private.product_text(photo->>'alt',150),'primary',coalesce((photo->>'primary')::boolean,false))
       ||case when photo->>'file_id' is null then '{}'::jsonb else private.product_attachment(p_org,p_id,(photo->>'file_id')::uuid,true) end);$new$);
  if updated=src then raise exception 'Unexpected photograph validation';end if;
  src:=updated;
  updated:=replace(src,$old$     if link is null or d_id::text=any(seen) or coalesce(doc->>'kind','') not in ('Brochure','Datasheet','Manual','Other') then$old$,
$new$     if (link is null and doc->>'file_id' is null) or d_id::text=any(seen) or coalesce(doc->>'kind','') not in ('Brochure','Datasheet','Manual','Other','Technical Specifications','Certification') then$new$);
  if updated=src then raise exception 'Unexpected document validation';end if;
  src:=updated;
  updated:=replace(src,$old$'url',link,'kind',doc->>'kind','is_approved_for_sharing',coalesce((doc->>'is_approved_for_sharing')::boolean,false)));$old$,
$new$'url',link,'kind',doc->>'kind','is_approved_for_sharing',coalesce((doc->>'is_approved_for_sharing')::boolean,false))
       ||case when doc->>'file_id' is null then '{}'::jsonb else private.product_attachment(p_org,p_id,(doc->>'file_id')::uuid,false) end);$new$);
  if updated=src then raise exception 'Unexpected document persistence';end if;
  execute updated;
end $$;

do $$
declare
  src text:=pg_get_functiondef('private.product_command(uuid,text,uuid,jsonb)'::regprocedure);
  anchor text:=$old$if doc is null then raise exception 'Only approved literature$old$;
begin
  if strpos(src,anchor)=0 then raise exception 'Unexpected product literature guard'; end if;
  execute replace(src,anchor,$new$if doc is null or doc->>'url' is null or doc->>'file_id' is not null then raise exception 'Only approved literature$new$);
end $$;

-- A dealer letter is recorded against the tender, never against a publicly readable file.
alter table private.tenders
  add column participation_mode text not null default 'Direct' check(participation_mode in ('Direct','Authorized Dealer')),
  add column authorized_dealer_id uuid,
  add column authorized_dealer_name text,
  add column authority_letter_ref text,
  add column authority_letter_date date,
  add column authority_letter_pdf uuid,
  add column authority_scope text,
  add foreign key (organization_id,authorized_dealer_id) references public.accounts(organization_id,id),
  add foreign key (organization_id,id,authority_letter_pdf) references private.tender_document_metadata(organization_id,tender_id,file_id),
  add check (participation_mode='Direct' and num_nonnulls(authorized_dealer_id,authorized_dealer_name,authority_letter_ref,authority_letter_date,authority_letter_pdf,authority_scope)=0
    or participation_mode='Authorized Dealer' and nullif(btrim(authorized_dealer_name),'') is not null);

do $$
declare
  src text:=pg_get_functiondef('private.execute_tender_command(uuid,text,jsonb,uuid,uuid,integer)'::regprocedure);
  patch text;
begin
  patch:=replace(src,$old$extended:=p_action in ('product_requirement',$old$,$new$extended:=p_action in ('authority_letter','authority_letter_delete','product_requirement',$new$);
  if patch=src then raise exception 'Unexpected tender command list'; end if;
  src:=patch;
  patch:=replace(src,$old$ when 'product_requirement','product_requirement_delete' then$old$,
$new$ when 'authority_letter','authority_letter_delete' then
   if p_action='authority_letter_delete' or p_payload->>'participation_mode'='Direct' then
     update private.tenders set participation_mode='Direct',authorized_dealer_id=null,authorized_dealer_name=null,
       authority_letter_ref=null,authority_letter_date=null,authority_letter_pdf=null,authority_scope=null
       where (organization_id,id)=(org,target);
     audit:=jsonb_build_object('participation_mode','Direct','previous_letter',t.authority_letter_pdf);
   elsif p_payload->>'participation_mode'='Authorized Dealer' then
     file:=private.tender_form_pdf(org,target,(p_payload->>'authority_letter_pdf')::uuid,'Authorization / Certificates');
     if p_payload->>'authorized_dealer_id' is not null and not exists(
       select 1 from public.accounts a left join private.customer_master m on (m.organization_id,m.account_id)=(a.organization_id,a.id)
       where (a.organization_id,a.id)=(org,(p_payload->>'authorized_dealer_id')::uuid)
         and private.customer_visible(org,actor,a.id)
         and (a.account_type='Distributor' or m.details->>'segment'='Dealer / Distributor')) then
       raise exception 'Choose an accessible distributor or enter the dealer name' using errcode='22023';
     end if;
     update private.tenders set participation_mode='Authorized Dealer',authorized_dealer_id=(p_payload->>'authorized_dealer_id')::uuid,
       authorized_dealer_name=private.tender_text(coalesce(
          (select name from public.accounts where (organization_id,id)=(org,(p_payload->>'authorized_dealer_id')::uuid)),
          p_payload->>'authorized_dealer_name'),200),
       authority_letter_ref=nullif(btrim(p_payload->>'authority_letter_ref'),''),
       authority_letter_date=(p_payload->>'authority_letter_date')::date,authority_letter_pdf=file,
       authority_scope=nullif(btrim(p_payload->>'authority_scope'),'')
       where (organization_id,id)=(org,target) and length(coalesce(p_payload->>'authority_letter_ref',''))<=150
         and length(coalesce(p_payload->>'authority_scope',''))<=3000;
     if not found then raise exception 'Check authority reference and remarks lengths' using errcode='22023';end if;
     audit:=jsonb_build_object('participation_mode','Authorized Dealer','letter',file,'previous_letter',t.authority_letter_pdf);
   else
     raise exception 'Choose a participation mode' using errcode='22023';
   end if;
 when 'product_requirement','product_requirement_delete' then$new$);
  if patch=src then raise exception 'Unexpected tender action branch'; end if;
  execute patch;
end $$;

create function private.tender_authority_projection(t private.tenders) returns jsonb
language sql stable set search_path=pg_catalog as $$
  select jsonb_build_object('participation_mode',t.participation_mode,'authorized_dealer_id',t.authorized_dealer_id,
    'authorized_dealer_name',t.authorized_dealer_name,'authority_letter_ref',t.authority_letter_ref,
    'authority_letter_date',t.authority_letter_date,'authority_letter_pdf',t.authority_letter_pdf,'authority_scope',t.authority_scope)
$$;
revoke all on function private.tender_authority_projection(private.tenders) from public,anon,authenticated,service_role;

alter function private.tender_workspace(uuid,uuid) rename to tender_workspace_before_authority;
revoke all on function private.tender_workspace_before_authority(uuid,uuid) from public,anon,authenticated,service_role;
create function private.tender_workspace(p_organization_id uuid,p_tender_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare result jsonb:=private.tender_workspace_before_authority(p_organization_id,p_tender_id);
begin
  if result ? 'record' then
    return jsonb_set(result,'{record}',(result->'record')||coalesce(
      (select private.tender_authority_projection(t) from private.tenders t
       where (t.organization_id,t.id)=(p_organization_id,p_tender_id)),'{}'::jsonb));
  end if;
  if result ? 'records' then
    return jsonb_set(result,'{records}',(select coalesce(jsonb_agg(x||coalesce(private.tender_authority_projection(t),'{}') order by position),'[]')
      from jsonb_array_elements(result->'records') with ordinality rows(x,position)
      left join private.tenders t on (t.organization_id,t.id)=(p_organization_id,(x->>'id')::uuid)));
  end if;
  return result;
end $$;
revoke all on function private.tender_workspace(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function private.tender_workspace(uuid,uuid) to authenticated;
