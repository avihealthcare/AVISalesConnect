-- Keep legacy tender records and audit history. These fields extend the draft commands.
alter table private.tender_document_metadata add unique(organization_id,tender_id,file_id);

alter table private.tender_product_lines
  alter column product_id drop not null,
  add column product_name text check(length(product_name) between 1 and 200),
  add column quoted_model text check(length(quoted_model) between 1 and 200),
  add column specifications_pdf uuid,
  add column compliance_pdf uuid,
  add column removed_at timestamptz,
  add foreign key(organization_id,tender_id,specifications_pdf)
    references private.tender_document_metadata(organization_id,tender_id,file_id),
  add foreign key(organization_id,tender_id,compliance_pdf)
    references private.tender_document_metadata(organization_id,tender_id,file_id);

alter table private.tender_prebid add column letter_pdf uuid,
  add foreign key(organization_id,tender_id,letter_pdf)
    references private.tender_document_metadata(organization_id,tender_id,file_id);

alter table private.tender_bids
  add column submitted_on date check(isfinite(submitted_on)),
  add column rank_status text check(rank_status in ('L1','L2','L3','Other')),
  add column remarks text check(length(remarks)<=2000),
  add column bid_pdf uuid,
  add foreign key(organization_id,tender_id,bid_pdf)
    references private.tender_document_metadata(organization_id,tender_id,file_id);

create function private.tender_form_pdf(p_org uuid,p_tender uuid,p_file uuid,p_category text) returns uuid
language plpgsql stable set search_path=pg_catalog as $$
begin
  if p_file is null then return null; end if;
  if not exists(select 1 from private.file_upload_stages s join private.tender_document_metadata d
      on (d.organization_id,d.tender_id,d.file_id)=(s.organization_id,s.parent_resource_id,s.id)
    where (d.organization_id,d.tender_id,d.file_id)=(p_org,p_tender,p_file)
      and d.category=p_category and s.declared_mime='application/pdf') then
    raise exception 'Choose a PDF in the correct category from this tender' using errcode='22023';
  end if;
  perform private.tender_evidence(p_org,p_tender,p_file);
  return p_file;
end $$;
revoke all on function private.tender_form_pdf(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;

do $migration$
declare src text; old text;
begin
  src:=pg_get_functiondef('private.execute_tender_command(uuid,text,jsonb,uuid,uuid,integer)'::regprocedure);
  src:=replace(src,$old$p_action in ('financial_bid','award_lot'$old$,$new$p_action in ('financial_bid','financial_bid_delete','product_requirement','award_lot'$new$);
  src:=replace(src,$old$extended:=p_action in ('register_details','master','product_line'$old$,
    $new$extended:=p_action in ('product_requirement','product_requirement_delete','prebid_entry','financial_bid_delete','register_details','master','product_line'$new$);
  src:=replace(src,$old$where (p.organization_id,p.tender_id)=(org,target)),'[]'),$old$,
    $new$where (p.organization_id,p.tender_id)=(org,target) and p.removed_at is null),'[]'),$new$);
  src:=replace(src,$old$where (c.organization_id,c.tender_id)=(org,target)),'[]')) into clean_input;$old$,
    $new$where (c.organization_id,c.tender_id)=(org,target) and exists(select 1 from private.tender_product_lines p
             where (p.organization_id,p.tender_id,p.id)=(c.organization_id,c.tender_id,c.line_id) and p.removed_at is null)),'[]')) into clean_input;$new$);
  old:=$old$ when 'product_line' then$old$;
  if strpos(src,old)=0 then raise exception 'Unexpected tender command definition'; end if;
  src:=replace(src,old,$new$ when 'product_requirement','product_requirement_delete' then
   if t.lifecycle not in ('Identified','Preparing') then raise exception 'Submitted product requirements are locked' using errcode='22023'; end if;
   payload_id:=coalesce((p_payload->>'id')::uuid,gen_random_uuid());
   if p_payload->>'id' is not null then
     select * into line from private.tender_product_lines where (organization_id,tender_id,id)=(org,target,payload_id) and removed_at is null;
     if not found then raise exception 'Product requirement unavailable' using errcode='22023'; end if;
   end if;
   if p_action='product_requirement_delete' then
     if not can_price then raise exception 'Tender commercial access required' using errcode='42501'; end if;
     if p_payload->>'id' is null then raise exception 'Choose a product requirement' using errcode='22023'; end if;
     update private.tender_product_lines set removed_at=now() where (organization_id,tender_id,id)=(org,target,payload_id);
   else
     amount:=private.tender_amount(p_payload->>'unit_price',2);
     if amount is null or (p_payload->>'quantity')::int is null then
       raise exception 'Quantity and quoted price are required' using errcode='22023';
     end if;
     reference:=private.tender_text(p_payload->>'product_name',200);
     file:=private.tender_form_pdf(org,target,(p_payload->>'specifications_pdf')::uuid,'Technical Specifications');
     replacement:=private.tender_form_pdf(org,target,(p_payload->>'compliance_pdf')::uuid,'Technical Specifications');
     insert into private.tender_product_lines(organization_id,tender_id,id,product_id,category,model,product_name,quoted_model,quantity,unit_price,specifications,specifications_pdf,compliance_pdf)
     values(org,target,payload_id,line.product_id,coalesce(line.category,'Other'),
       coalesce(private.tender_text(p_payload->>'model',200,false),reference),reference,private.tender_text(p_payload->>'model',200,false),(p_payload->>'quantity')::int,amount,
       private.tender_text(p_payload->>'specifications',2000,false),file,replacement)
     on conflict(organization_id,tender_id,id) do update set product_name=excluded.product_name,model=excluded.model,quoted_model=excluded.quoted_model,
       quantity=excluded.quantity,unit_price=excluded.unit_price,specifications=excluded.specifications,
       specifications_pdf=excluded.specifications_pdf,compliance_pdf=excluded.compliance_pdf;
   end if;
   audit:=jsonb_build_object('line',payload_id);
 when 'product_line' then$new$);
  src:=replace(src,$old$where (organization_id,tender_id,id)=(org,target,payload_id)) then
     raise exception 'Product line unavailable'$old$,$new$where (organization_id,tender_id,id)=(org,target,payload_id) and removed_at is null) then
     raise exception 'Product line unavailable'$new$);
  src:=replace(src,$old$where (organization_id,tender_id,id)=(org,target,(p_payload->>'line_id')::uuid);$old$,
    $new$where (organization_id,tender_id,id)=(org,target,(p_payload->>'line_id')::uuid) and removed_at is null;$new$);
  old:=$old$ when 'prebid_details' then$old$;
  if strpos(src,old)=0 then raise exception 'Unexpected pre-bid command definition'; end if;
  src:=replace(src,old,$new$ when 'prebid_entry' then
   payload_id:=coalesce((p_payload->>'id')::uuid,gen_random_uuid());
   file:=private.tender_form_pdf(org,target,(p_payload->>'letter_pdf')::uuid,'Pre-Bid Representation');
   if p_payload->>'id' is null then
     if t.lifecycle not in ('Identified','Preparing') then raise exception 'New pre-bid clarifications require an open tender' using errcode='22023'; end if;
     insert into private.tender_prebid(organization_id,tender_id,id,issue,change_requested,responsible_person,justification,
       revised_specification,corrigendum_reference,response_status,letter_pdf)
     values(org,target,payload_id,private.tender_text(p_payload->>'issue',1000),private.tender_text(p_payload->>'change',1000),
       private.tender_text(p_payload->>'responsible',250),private.tender_text(p_payload->>'justification',2000,false),
       private.tender_text(p_payload->>'revised_specification',2000,false),private.tender_text(p_payload->>'corrigendum_ref',120,false),
       coalesce(p_payload->>'status','Pending'),file);
   else
     update private.tender_prebid q set
       issue=case when q.submitted_at is null then private.tender_text(coalesce(p_payload->>'issue',q.issue),1000) else q.issue end,
       change_requested=case when q.submitted_at is null then private.tender_text(coalesce(p_payload->>'change',q.change_requested),1000) else q.change_requested end,
       responsible_person=case when q.submitted_at is null then private.tender_text(coalesce(p_payload->>'responsible',q.responsible_person),250) else q.responsible_person end,
       justification=private.tender_text(p_payload->>'justification',2000,false),
       revised_specification=private.tender_text(p_payload->>'revised_specification',2000,false),
       corrigendum_reference=private.tender_text(p_payload->>'corrigendum_ref',120,false),
       response_status=coalesce(p_payload->>'status','Pending'),letter_pdf=file
     where (organization_id,tender_id,id)=(org,target,payload_id);
     if not found then raise exception 'Pre-bid item unavailable' using errcode='22023'; end if;
   end if;
   audit:=jsonb_build_object('clarification',payload_id);
 when 'prebid_details' then$new$);
  old:=$old$ when 'financial_bid' then$old$;
  if strpos(src,old)=0 then raise exception 'Unexpected financial bid command definition'; end if;
  src:=replace(src,old,$new$ when 'financial_bid_delete' then
   if t.lifecycle not in ('Identified','Preparing') then raise exception 'Submitted bid prices are locked' using errcode='22023'; end if;
   select to_jsonb(b)-array['organization_id','tender_id'] into audit from private.tender_bids b where (b.organization_id,b.tender_id)=(org,target);
   delete from private.tender_bids where (organization_id,tender_id)=(org,target);
   if not found then raise exception 'Financial bid unavailable' using errcode='22023'; end if;
 when 'financial_bid' then$new$);
  src:=replace(src,$old$    freight=excluded.freight,warranty=excluded.warranty,margin=excluded.margin;
 when 'competitor' then$old$,
    $new$    freight=excluded.freight,warranty=excluded.warranty,margin=excluded.margin;
   if p_payload ? 'submitted_on' then
     file:=private.tender_form_pdf(org,target,(p_payload->>'bid_pdf')::uuid,'BoQ / Price Schedule');
     update private.tender_bids set submitted_on=private.tender_date(p_payload->>'submitted_on',false),
       rank_status=p_payload->>'rank_status',remarks=private.tender_text(p_payload->>'remarks',2000,false),bid_pdf=file
     where (organization_id,tender_id)=(org,target);
   end if;
 when 'competitor' then$new$);
  execute src;

  src:=pg_get_functiondef('private.tender_workspace_pre_catalogue(uuid,uuid)'::regprocedure);
  src:=replace(src,$old$where (p.organization_id,p.tender_id)=(org,x.id))$old$,
    $new$where (p.organization_id,p.tender_id)=(org,x.id) and p.removed_at is null)$new$);
  src:=replace(src,$old$where (l.organization_id,l.tender_id)=(org,target)),'[]'),$old$,
    $new$where (l.organization_id,l.tender_id)=(org,target) and l.removed_at is null),'[]'),$new$);
  src:=replace(src,$old$'link_order','convert_order','financial_bid')$old$,$new$'link_order','convert_order','financial_bid','financial_bid_delete')$new$);
  execute src;
end $migration$;

-- Preserve legacy approvals when the new fields are empty, and bind new evidence to the decision.
create or replace function private.tender_approval_digest(p_org uuid,p_id uuid,p_kind text) returns text
language sql stable set search_path=pg_catalog as $$
 select encode(sha256(convert_to(jsonb_build_array(p_kind,t.bid_term_revision,t.deadline,
   case p_kind when 'Special Pricing / Discount Approval' then jsonb_build_object('bid',
     (select (to_jsonb(b)-array['submitted_on','rank_status','remarks','bid_pdf'])
         ||jsonb_strip_nulls(jsonb_build_object('submitted_on',b.submitted_on,'rank_status',b.rank_status,'remarks',b.remarks,'bid_pdf',b.bid_pdf))
       from private.tender_bids b where (b.organization_id,b.tender_id)=(p_org,p_id)),
     'products',(select jsonb_agg(
        (to_jsonb(l)-array['product_name','quoted_model','specifications_pdf','compliance_pdf','removed_at'])
        ||jsonb_strip_nulls(jsonb_build_object('product_name',l.product_name,'quoted_model',l.quoted_model,
          'specifications_pdf',l.specifications_pdf,'compliance_pdf',l.compliance_pdf)) order by l.id)
       from private.tender_product_lines l where (l.organization_id,l.tender_id)=(p_org,p_id) and l.removed_at is null))
   when 'EMD / PBG Issuance Approval' then jsonb_build_array(t.emd_amount,t.pbg_requirement)
   else jsonb_build_array(t.estimate,t.fees,t.payment_terms,t.warranty_requirement,t.delivery_days) end)::text,'UTF8')),'hex')
 from private.tenders t where (t.organization_id,t.id)=(p_org,p_id)
$$;
