insert into public.permissions(code,description,requires_mfa) values
 ('tender.financial','View and manage confidential tender pricing',false),
 ('tender.export','Export technical compliance and pre-bid documents',false);

create sequence private.tender_internal_number;
alter table private.tenders
 add column internal_number bigint not null default nextval('private.tender_internal_number'),
 add column title text,
 add column procurement_agency text,
 add column customer_id uuid,
 add column distributor_id uuid,
 add column salesperson_id uuid,
 add column priority text not null default 'Medium' check(priority in ('Critical','High','Medium','Low')),
 add column detailed_stage text,
 add column publication_at timestamptz,
 add column prebid_at timestamptz,
 add column clarification_at timestamptz,
 add column technical_open_at timestamptz,
 add column financial_open_at timestamptz,
 add column validity_days integer check(validity_days between 1 and 3650),
 add column delivery_days integer check(delivery_days between 1 and 3650),
 add column emd_amount numeric(18,2) check(emd_amount>=0),
 add column pbg_requirement text,
 add column payment_terms text,
 add column warranty_requirement text,
 add column notes text,
 add column linked_sales_order_id uuid,
 add foreign key (organization_id,customer_id) references public.accounts(organization_id,id),
 add foreign key (organization_id,distributor_id) references public.accounts(organization_id,id),
 add foreign key (organization_id,salesperson_id) references public.memberships(organization_id,id),
 add foreign key (organization_id,linked_sales_order_id) references private.sales_field_records(organization_id,id);
create unique index tender_unique_sales_order on private.tenders(organization_id,linked_sales_order_id)
 where linked_sales_order_id is not null;
create unique index tender_internal_id_idx on private.tenders(organization_id,internal_number);

create table private.tender_product_lines (
 organization_id uuid not null,
 tender_id uuid not null,
 id uuid not null default gen_random_uuid(),
 product_id uuid not null,
 category text not null check(length(category) between 1 and 120),
 model text not null check(length(model) between 1 and 200),
 quantity integer not null check(quantity>0),
 unit_price numeric(18,2) check(unit_price>=0),
 specifications text,
 primary key(organization_id,tender_id,id),
 foreign key(organization_id,tender_id) references private.tenders(organization_id,id),
 foreign key(organization_id,product_id) references private.sales_field_records(organization_id,id)
);
create table private.tender_compliance_rows (
 organization_id uuid not null,
 tender_id uuid not null,
 id uuid not null default gen_random_uuid(),
 line_id uuid not null,
 serial text not null,
 specification text not null,
 parameter text,
 offered text,
 status text not null check(status in ('Complied','Partially Complied','Not Complied','Clarification Required','Not Applicable')),
 deviation text,
 evidence_id uuid references private.file_upload_stages(id),
 remarks text,
 primary key(organization_id,tender_id,id),
 unique(organization_id,tender_id,line_id,serial),
 foreign key(organization_id,tender_id,line_id) references private.tender_product_lines(organization_id,tender_id,id)
);
create table private.tender_deadline_history (
 organization_id uuid not null,
 tender_id uuid not null,
 id uuid primary key default gen_random_uuid(),
 field_name text not null check(field_name in ('deadline','prebid_at','clarification_at')),
 previous_date timestamptz,
 new_date timestamptz not null,
 corrigendum_ref text not null,
 issue_on date not null,
 summary text not null,
 file_id uuid not null references private.file_upload_stages(id),
 changed_at timestamptz not null default now(),
 foreign key(organization_id,tender_id) references private.tenders(organization_id,id)
);
create trigger tender_deadline_history_append_only before update or delete or truncate on private.tender_deadline_history
 for each statement execute function private.reject_mutation();

create table private.tender_bids (
 organization_id uuid not null,
 tender_id uuid not null,
 base_price numeric(18,2) not null,
 gst numeric(18,2) not null,
 freight numeric(18,2) not null,
 warranty numeric(18,2) not null,
 margin numeric(18,2) not null,
 final_value numeric(18,2) generated always as (base_price+gst+freight+warranty+margin) stored,
 primary key(organization_id,tender_id),
 foreign key(organization_id,tender_id) references private.tenders(organization_id,id)
);
create table private.tender_competitors (
 organization_id uuid not null,
 tender_id uuid not null,
 id uuid not null default gen_random_uuid(),
 company text not null,
 brand text,
 model text,
 qualification text not null check(qualification in ('Qualified','Disqualified','Pending')),
 rank text check(rank in ('L1','L2','L3','Other')),
 price numeric(18,2),
 remarks text,
 primary key(organization_id,tender_id,id),
 foreign key(organization_id,tender_id) references private.tenders(organization_id,id)
);
create table private.tender_document_metadata (
 organization_id uuid not null,
 tender_id uuid not null,
 file_id uuid primary key references private.file_upload_stages(id),
 title text not null,
 category text not null,
 tag text,
 review_notes text,
 replaces uuid references private.tender_document_metadata(file_id),
 foreign key(organization_id,tender_id) references private.tenders(organization_id,id)
);
create table private.tender_internal_approvals (
 organization_id uuid not null,
 tender_id uuid not null,
 id uuid not null default gen_random_uuid(),
 kind text not null check(kind in ('Participation Approval','Special Pricing / Discount Approval','EMD / PBG Issuance Approval')),
 status text not null default 'Pending' check(status in ('Pending','Approved','Changes Requested','Rejected')),
 requested_by uuid not null,
 requested_at timestamptz not null default now(),
 reviewed_by uuid,
 reviewed_at timestamptz,
 comments text,
 request_comments text,
 subject_digest text not null,
 primary key(organization_id,tender_id,id),
 foreign key(organization_id,tender_id) references private.tenders(organization_id,id),
 foreign key(organization_id,requested_by) references public.memberships(organization_id,id),
 foreign key(organization_id,reviewed_by) references public.memberships(organization_id,id),
 check(reviewed_by is null or reviewed_by<>requested_by)
);
create unique index tender_pending_approval on private.tender_internal_approvals(organization_id,tender_id,kind) where status='Pending';

create unique index tender_invoice_parent_key on private.tender_invoices(organization_id,tender_id,id);
create table private.tender_payment_milestones (
 organization_id uuid not null,
 tender_id uuid not null,
 id uuid not null default gen_random_uuid(),
 title text not null,
 due_on date not null,
 invoice_id uuid,
 primary key(organization_id,tender_id,id),
 unique(organization_id,tender_id,invoice_id),
 foreign key(organization_id,tender_id) references private.tenders(organization_id,id),
 foreign key(organization_id,tender_id,invoice_id) references private.tender_invoices(organization_id,tender_id,id)
);
alter table private.tender_payment_milestones enable row level security;
revoke all on private.tender_payment_milestones from public,anon,authenticated,service_role;

alter table private.tender_prebid add column justification text, add column revised_specification text,
 add column corrigendum_reference text, add column response_status text
 check(response_status in ('Pending','Accepted','Partially Accepted','Rejected'));
alter table private.tender_checklist add column document_status text check(document_status in ('Required','Available','Pending','Verified','Expired','Not Applicable'));
alter table private.tender_securities add column refunded_on date, add column refund_due date;
alter table private.tender_invoices add column invoice_on date, add column milestone text;
alter table private.tenders add column execution_terms jsonb not null default '{}';
create table private.tender_alert_settings (
 organization_id uuid primary key references public.organizations(id),
 lead_days smallint[] not null
);

do $$ declare relation text;
begin
 foreach relation in array array['tender_product_lines','tender_compliance_rows','tender_deadline_history','tender_bids',
  'tender_competitors','tender_document_metadata','tender_internal_approvals','tender_alert_settings'] loop
  execute format('alter table private.%I enable row level security',relation);
  execute format('revoke all on private.%I from public,anon,authenticated,service_role',relation);
 end loop;
end $$;

create function private.tender_stage_list() returns text[]
language sql immutable set search_path=pg_catalog as $$
 select array['Identified','Under Evaluation','Participation Approval Pending','Participating','Pre-Bid Representation Submitted',
  'Awaiting Corrigendum','Documentation In Progress','Bid Submitted','Technical Evaluation','Technical Qualified','Technical Rejected',
  'Financial Bid Opened','L1','L2','Other Ranking','Negotiation','Awarded','Lost','Cancelled','Not Participating','Order Execution','Completed']
$$;
alter table private.tenders add check(detailed_stage is null or detailed_stage=any(private.tender_stage_list()));

create function private.institutional_tender_stage(t private.tenders) returns text
language sql stable set search_path=pg_catalog as $$
 select coalesce(t.detailed_stage,case
   when t.lifecycle='Cancelled' then 'Cancelled'
   when t.lifecycle in ('Under Evaluation','Closed') and exists(select 1 from private.tender_lots l
      where (l.organization_id,l.tender_id)=(t.organization_id,t.id) and l.evaluation='Awarded') then 'Awarded'
   when t.lifecycle='Closed' then 'Lost'
   when t.lifecycle='Under Evaluation' and exists(select 1 from private.tender_lots l
      where (l.organization_id,l.tender_id)=(t.organization_id,t.id) and l.evaluation='Financial Opened') then 'Financial Bid Opened'
   when t.lifecycle='Under Evaluation' then 'Technical Evaluation'
   when t.lifecycle='Submitted' then 'Bid Submitted'
   when t.lifecycle='Preparing' then 'Documentation In Progress'
   when t.bid_decision='No Go' then 'Not Participating' else 'Identified' end)
$$;

create function private.tender_number(t private.tenders) returns text
language sql stable set search_path=pg_catalog as $$
 select 'AVI-TND-'||to_char(t.created_at at time zone 'Asia/Kolkata','YYYY')||'-'||lpad(t.internal_number::text,greatest(3,length(t.internal_number::text)),'0')
$$;

-- Financial access is a separate explicit grant with no module or record expansion.
create table private.tender_finance_grants (
 organization_id uuid not null, membership_id uuid not null,
 primary key(organization_id,membership_id),
 foreign key(organization_id,membership_id) references public.memberships(organization_id,id)
);
alter table private.tender_finance_grants enable row level security;
revoke all on private.tender_finance_grants from public,anon,authenticated,service_role;

create or replace function private.tender_has_access(p_org uuid,p_actor uuid,p_permission text) returns boolean
language sql stable set search_path=pg_catalog as $$
 select exists(select 1 from public.member_roles mr join public.roles r on (r.organization_id,r.id)=(mr.organization_id,mr.role_id)
    left join public.role_permissions rp on (rp.organization_id,rp.role_id)=(mr.organization_id,mr.role_id)
    where (mr.organization_id,mr.membership_id)=(p_org,p_actor)
      and mr.effective_from<=now() and (mr.effective_to is null or mr.effective_to>now())
      and (rp.permission_code=p_permission or r.code='super_admin'))
   or p_permission='tender.financial' and 'tenders'=any(private.workspace_modules(p_org,p_actor)) and exists(
     select 1 from private.tender_finance_grants where (organization_id,membership_id)=(p_org,p_actor))
$$;
create function private.set_tender_financial_access(p_org uuid,p_member uuid,p_enabled boolean) returns void
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=private.tender_actor(p_org);
begin
 if actor is null or not private.workspace_is_admin(p_org,actor) or p_enabled is null then
   raise exception 'Administrator access required' using errcode='42501';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('workspace-staff:'||p_org::text,0));
 if not exists(select 1 from public.memberships where (organization_id,id)=(p_org,p_member))
   or private.workspace_is_admin(p_org,p_member)
   or p_enabled and not 'tenders'=any(private.workspace_modules(p_org,p_member)) then
   raise exception 'Select a staff member with the Tenders module' using errcode='22023';
 end if;
 if p_enabled then insert into private.tender_finance_grants values(p_org,p_member) on conflict do nothing;
 else delete from private.tender_finance_grants where (organization_id,membership_id)=(p_org,p_member);
 end if;
 insert into private.audit_events(organization_id,actor_membership_id,action,request_id,redacted_details)
  values(p_org,actor,'tender.financial_access',gen_random_uuid(),jsonb_build_object('member',p_member,'enabled',p_enabled));
end $$;
create function public.set_tender_financial_access(p_org uuid,p_member uuid,p_enabled boolean) returns void
language sql set search_path=pg_catalog as $$select private.set_tender_financial_access(p_org,p_member,p_enabled)$$;
revoke all on function public.set_tender_financial_access(uuid,uuid,boolean),private.set_tender_financial_access(uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.set_tender_financial_access(uuid,uuid,boolean),private.set_tender_financial_access(uuid,uuid,boolean) to authenticated;

create or replace function private.tender_can_view(p_org uuid,p_id uuid,p_actor uuid) returns boolean
language sql stable set search_path=pg_catalog as $$
 select exists(select 1 from private.tenders t join public.resources r using(organization_id,id)
    where (t.organization_id,t.id)=(p_org,p_id) and r.archived_at is null and (
      (p_actor in (r.owner_membership_id,t.salesperson_id) and private.tender_has_access(p_org,p_actor,'tender.read'))
      or private.tender_has_access(p_org,p_actor,'tender.read_all')
      or private.tender_policy(p_org,r.owner_membership_id,p_actor,'bid',t.estimate) is not null
      or private.tender_policy(p_org,r.owner_membership_id,p_actor,'submission',t.estimate) is not null
      or private.tender_policy(p_org,r.owner_membership_id,p_actor,'waiver',t.estimate) is not null))
$$;

create function private.tender_master_fields(p_org uuid,p_id uuid,p_actor uuid,p jsonb) returns void
language plpgsql set search_path=pg_catalog as $$
declare t private.tenders%rowtype; customer uuid:=(p->>'customer_id')::uuid; partner uuid:=(p->>'distributor_id')::uuid;
 rep uuid:=(p->>'salesperson_id')::uuid; notice timestamptz; clarification timestamptz; prebid timestamptz;
 technical timestamptz; financial timestamptz;
begin
 select * into strict t from private.tenders where (organization_id,id)=(p_org,p_id);
 if customer is not null and not private.customer_visible(p_org,p_actor,customer) then
   raise exception 'Customer unavailable' using errcode='42501';
 end if;
 if partner is not null and (not private.customer_visible(p_org,p_actor,partner) or not exists(
    select 1 from public.accounts a left join private.customer_master m on (m.organization_id,m.account_id)=(a.organization_id,a.id)
    where (a.organization_id,a.id)=(p_org,partner) and (a.account_type='Distributor' or m.details->>'segment'='Dealer / Distributor'))) then
   raise exception 'Select an accessible dealer or distributor' using errcode='22023';
 end if;
 if rep is not null and (not exists(select 1 from public.memberships m where (m.organization_id,m.id)=(p_org,rep) and m.status='Active')
    or not private.workspace_is_admin(p_org,p_actor) and rep<>p_actor and rep is distinct from t.salesperson_id
    or not 'tenders'=any(private.workspace_modules(p_org,rep)) or not private.tender_has_access(p_org,rep,'tender.read')) then
   raise exception 'Select an active salesperson authorized for tenders' using errcode='42501';
 end if;
 notice:=case when p->>'published_at' is not null then private.tender_time(p->>'published_at') end;
 prebid:=case when p->>'prebid_at' is not null then private.tender_time(p->>'prebid_at') end;
 clarification:=case when p->>'clarification_at' is not null then private.tender_time(p->>'clarification_at') end;
 technical:=case when p->>'technical_open_at' is not null then private.tender_time(p->>'technical_open_at') end;
 financial:=case when p->>'financial_open_at' is not null then private.tender_time(p->>'financial_open_at') end;
 if greatest(notice,prebid,clarification)>t.deadline or least(technical,financial)<t.deadline
     or notice>least(prebid,clarification) or technical>financial then
   raise exception 'Review the milestone dates against the submission deadline' using errcode='22023';
 end if;
 if t.title is not null and (prebid,clarification) is distinct from (t.prebid_at,t.clarification_at) then
   raise exception 'Use a corrigendum to amend pre-bid or clarification deadlines' using errcode='22023';
 end if;
 if (p->>'emd_amount' is not null or p->>'pbg_requirement' is not null)
   and not private.tender_has_access(p_org,p_actor,'tender.financial') then
   raise exception 'Tender commercial access required' using errcode='42501';
 end if;
 update private.tenders set title=private.tender_text(p->>'title',250),procurement_agency=private.tender_text(p->>'procurement_agency',250,false),
  customer_id=customer,distributor_id=partner,salesperson_id=rep,priority=coalesce(p->>'priority','Medium'),
  publication_at=notice,prebid_at=prebid,clarification_at=clarification,technical_open_at=technical,financial_open_at=financial,
  validity_days=(p->>'validity_days')::int,delivery_days=(p->>'delivery_days')::int,
  emd_amount=case when p ? 'emd_amount' and private.tender_has_access(p_org,p_actor,'tender.financial') then private.tender_amount(p->>'emd_amount',2) else emd_amount end,
  pbg_requirement=case when p ? 'pbg_requirement' and private.tender_has_access(p_org,p_actor,'tender.financial') then private.tender_text(p->>'pbg_requirement',250,false) else pbg_requirement end,payment_terms=private.tender_text(p->>'payment_terms',1000,false),
  warranty_requirement=private.tender_text(p->>'warranty_requirement',250,false),notes=private.tender_text(p->>'notes',2000,false)
 where (organization_id,id)=(p_org,p_id);
end $$;

create table private.tender_submission_details (
 organization_id uuid not null,tender_id uuid not null,
 snapshot jsonb not null,digest text not null check(digest ~ '^[a-f0-9]{64}$'),
 primary key(organization_id,tender_id),
 foreign key(organization_id,tender_id) references private.tenders(organization_id,id)
);
alter table private.tender_submission_details enable row level security;
revoke all on private.tender_submission_details from public,anon,authenticated,service_role;
create trigger tender_submission_details_append_only before update or delete or truncate on private.tender_submission_details
 for each statement execute function private.reject_mutation();

create function private.tender_review_authorized(p_org uuid,p_owner uuid,p_actor uuid,p_estimate numeric) returns boolean
language sql stable set search_path=pg_catalog as $$
 select p_actor is not null and p_owner<>p_actor and (private.workspace_is_admin(p_org,p_actor)
   or private.tender_policy(p_org,p_owner,p_actor,'bid',p_estimate) is not null)
$$;
create function private.tender_approval_digest(p_org uuid,p_id uuid,p_kind text) returns text
language sql stable set search_path=pg_catalog as $$
 select encode(sha256(convert_to(jsonb_build_array(p_kind,t.bid_term_revision,t.deadline,
   case p_kind when 'Special Pricing / Discount Approval' then jsonb_build_object('bid',
     (select to_jsonb(b) from private.tender_bids b where (b.organization_id,b.tender_id)=(p_org,p_id)),
     'products',(select jsonb_agg(to_jsonb(l) order by l.id) from private.tender_product_lines l
        where (l.organization_id,l.tender_id)=(p_org,p_id)))
   when 'EMD / PBG Issuance Approval' then jsonb_build_array(t.emd_amount,t.pbg_requirement)
   else jsonb_build_array(t.estimate,t.fees,t.payment_terms,t.warranty_requirement,t.delivery_days) end)::text,'UTF8')),'hex')
 from private.tenders t where (t.organization_id,t.id)=(p_org,p_id)
$$;
revoke all on function private.tender_review_authorized(uuid,uuid,uuid,numeric),private.tender_approval_digest(uuid,uuid,text)
 from public,anon,authenticated,service_role;

alter function private.execute_tender_command(uuid,text,jsonb,uuid,uuid,integer) rename to tender_command_legacy;
revoke all on function private.tender_command_legacy(uuid,text,jsonb,uuid,uuid,integer) from public,anon,authenticated,service_role;
create function private.execute_tender_command(
 p_organization_id uuid,p_action text,p_payload jsonb,p_request_key uuid,p_tender_id uuid,p_expected_version integer
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
 org uuid:=p_organization_id; actor uuid:=private.tender_actor(org); target uuid:=p_tender_id;
 can_price boolean:=private.tender_has_access(org,actor,'tender.financial');
 t private.tenders%rowtype; owner uuid; request_hash text; receipt private.operation_receipts%rowtype;
 outcome jsonb; audit jsonb:='{}'; row_item jsonb; payload_id uuid; item record; status_value text;
 product uuid; file uuid; replacement uuid; stage_value text; milestone_field text; old_value timestamptz; new_value timestamptz;
 evidence jsonb; document_category text; reference text; issue date; amount numeric; line private.tender_product_lines%rowtype;
 clean_input jsonb; new_version int; extended boolean;
begin
 if actor is null then raise exception 'Tender access denied' using errcode='42501'; end if;
 if p_request_key is null or jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>80000 then
   raise exception 'Invalid tender request' using errcode='22023';
 end if;
 if not can_price and (p_action in ('financial_bid','award_lot','security_add','security_step','security_extend','invoice_add','invoice_follow_up',
     'security_dates','invoice_terms','payment_milestone','link_order','convert_order') or
     (p_action in ('register','register_details') and (p_payload->>'estimate' is not null or p_payload->>'fees' is not null))
     or (p_action='evaluate_lot' and (p_payload->>'rank' is not null or p_payload->>'state'='Financial Opened'))
     or (p_action='competitor' and (p_payload->>'price' is not null or p_payload->>'rank' is not null))) then
   raise exception 'Tender commercial access required' using errcode='42501';
 end if;
 extended:=p_action in ('register_details','master','product_line','compliance','stage','deadline_change','financial_bid','competitor',
   'document_metadata','approval_request','approval_review','checklist_status','prebid_details','link_order','convert_order',
   'execution_terms','security_dates','invoice_terms','payment_milestone');
 if not extended then
   if p_action='milestone' and private.tender_can_view(org,target,actor) then
     select * into t from private.tenders where (organization_id,id)=(org,target) for update;
   end if;
   if p_action='record_submission' and private.tender_can_view(org,target,actor) then
     perform 1 from private.tenders where (organization_id,id)=(org,target) for update;
     if not exists(select 1 from private.operation_receipts where (organization_id,actor_membership_id,operation_key)=(org,actor,p_request_key))
       and exists(select 1 from (select distinct on (a.kind) a.kind,a.status,a.subject_digest
         from private.tender_internal_approvals a where (a.organization_id,a.tender_id)=(org,target)
           order by a.kind,a.requested_at desc,a.id desc) last_request
         where last_request.status<>'Approved' or last_request.subject_digest is distinct from private.tender_approval_digest(org,target,last_request.kind)) then
       raise exception 'Resolve requested management approvals for the current terms before submitting' using errcode='22023';
     end if;
   end if;
   outcome:=private.tender_command_legacy(org,p_action,p_payload,p_request_key,target,p_expected_version);
   if p_action='record_submission' and not exists(select 1 from private.tender_submission_details where (organization_id,tender_id)=(org,target)) then
     select jsonb_build_object(
       'bid',(select to_jsonb(b)-array['organization_id','tender_id'] from private.tender_bids b where (b.organization_id,b.tender_id)=(org,target)),
       'products',coalesce((select jsonb_agg(to_jsonb(p)-array['organization_id','tender_id'] order by p.id) from private.tender_product_lines p
           where (p.organization_id,p.tender_id)=(org,target)),'[]'),
       'compliance',coalesce((select jsonb_agg(to_jsonb(c)-array['organization_id','tender_id'] order by c.id) from private.tender_compliance_rows c
           where (c.organization_id,c.tender_id)=(org,target)),'[]')) into clean_input;
     insert into private.tender_submission_details values(org,target,clean_input,encode(sha256(convert_to(clean_input::text,'UTF8')),'hex'));
   end if;
   if p_action='milestone' and t.version=p_expected_version then
     select e.payload into clean_input from private.tender_events e
       where (e.organization_id,e.tender_id,e.tender_version)=(org,target,(outcome->>'version')::int);
     new_value:=(clean_input->>'instant')::timestamptz;
     case clean_input->>'kind'
     when 'Publication' then
       update private.tenders set publication_at=new_value where (organization_id,id)=(org,target);
     when 'Opening' then
       update private.tenders set technical_open_at=new_value where (organization_id,id)=(org,target);
     else
       if clean_input->>'kind'='Pre-bid' then
         old_value:=t.prebid_at; milestone_field:='prebid_at';
         update private.tenders set prebid_at=new_value where (organization_id,id)=(org,target);
       else
         old_value:=t.clarification_at; milestone_field:='clarification_at';
         update private.tenders set clarification_at=new_value where (organization_id,id)=(org,target);
       end if;
       file:=(clean_input#>>'{evidence,id}')::uuid;
       if file is not null and old_value is distinct from new_value then
         insert into private.tender_deadline_history(organization_id,tender_id,field_name,previous_date,new_date,corrigendum_ref,issue_on,summary,file_id)
         values(org,target,milestone_field,old_value,new_value,'Tender milestone '||(outcome->>'version'),
           (now() at time zone 'Asia/Kolkata')::date,clean_input->>'reason',file);
       end if;
     end case;
   end if;
   if p_action='corrigendum' then
     select e.payload into clean_input from private.tender_events e where (e.organization_id,e.tender_id,e.tender_version)=(org,target,(outcome->>'version')::int);
     file:=(clean_input#>>'{evidence,id}')::uuid;
     reference:='Tender revision '||(clean_input->>'term_revision');
     if file is not null and not exists (select 1 from private.tender_deadline_history d
       where (d.organization_id,d.tender_id,d.field_name,d.corrigendum_ref)=(org,target,'deadline',reference)) then
       insert into private.tender_deadline_history(organization_id,tender_id,field_name,previous_date,new_date,corrigendum_ref,issue_on,summary,file_id)
       values(org,target,'deadline',(clean_input->>'from_deadline')::timestamptz,(clean_input->>'deadline')::timestamptz,
         reference,(now() at time zone 'Asia/Kolkata')::date,clean_input->>'reason',file);
     end if;
   end if;
   if p_action in ('bid_decision','corrigendum','record_submission','evaluate_lot','award_lot','cancel','close','reopen')
     and (outcome->>'version')::int=p_expected_version+1 then
     update private.tenders set detailed_stage=null where (organization_id,id,version)=(org,target,p_expected_version+1)
       and detailed_stage is not null and (p_action<>'close' or detailed_stage not in ('Order Execution','Completed'));
   end if;
   return outcome;
 end if;
 perform 1 from auth.sessions s where s.id=nullif(auth.jwt()->>'session_id','')::uuid and s.user_id=auth.uid()
   and (s.not_after is null or s.not_after>now()) for share;
 if not found then raise exception 'Tender access denied' using errcode='42501'; end if;
 perform 1 from public.memberships where (organization_id,id)=(org,actor) and status='Active' for share;
 if not found then raise exception 'Tender access denied' using errcode='42501'; end if;
 if p_action<>'register_details' then
   if not private.tender_can_view(org,target,actor) then raise exception 'Tender access denied' using errcode='42501'; end if;
   select * into strict t from private.tenders where (organization_id,id)=(org,target) for update;
   select owner_membership_id into owner from public.resources where (organization_id,id)=(org,target) and archived_at is null;
   if owner is null or (case when p_action='approval_review' then not private.tender_review_authorized(org,owner,actor,t.estimate)
       else not (owner=actor or private.workspace_is_admin(org,actor)) or not private.tender_has_access(org,actor,'tender.edit') end) then
     raise exception 'Tender editing access required' using errcode='42501';
   end if;
 end if;
 request_hash:=encode(sha256(convert_to(jsonb_build_array(p_action,target,p_expected_version,p_payload)::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended('tender-operation:'||org::text||':'||actor::text||':'||p_request_key::text,0));
 select * into receipt from private.operation_receipts where (organization_id,actor_membership_id,operation_key)=(org,actor,p_request_key);
 if found then
   if receipt.command_type<>'tender.'||p_action or receipt.request_hash<>request_hash then
     raise sqlstate 'PT409' using message='Request key was already used for a different operation';
   end if;
   return receipt.response_snapshot;
 end if;
 if p_action<>'register_details' and t.version is distinct from p_expected_version then
   raise sqlstate 'PT409' using message='Tender changed. Reload it and review your action.';
 end if;
 stage_value:=private.institutional_tender_stage(t);
 case p_action
 when 'register_details' then
   select jsonb_object_agg(key,value) into clean_input from jsonb_each(p_payload)
    where key=any(array['authority','portal','reference','portal_url','estimate','fees','geography','procurement_sites','deadline','timezone','published_at','owner']);
   outcome:=private.tender_command_legacy(org,'register',clean_input,md5(p_request_key::text||':register')::uuid,null,null);
   target:=(outcome->>'id')::uuid;
   perform private.tender_master_fields(org,target,actor,p_payload);
   insert into private.tender_checklist(organization_id,tender_id,title,kind,mandatory,nonwaivable,document_status)
   select org,target,title,'document',false,false,'Pending' from unnest(array[
     'Manufacturing Licence (CDSCO MD-5/MD-9)','ISO 13485 / ISO 9001 Certification','CE Certification','BIS Certification',
     'ICMED Certification','Product Brochure','Manufacturer Authorisation Form (MAF)','Technical Compliance Statement',
     'Self-Declaration / Non-Blacklisting','Turnover Certificate','CA Certificate','Past Performance Statement',
     'Purchase Orders','Installation Certificates','EMD Proof','Bank Guarantee','Financial Documents','Other Documents']) title;
 when 'master' then
   if t.lifecycle not in ('Identified','Preparing') or t.bid_decision='Go' then
     raise exception 'Reopen the bid decision before changing tender terms' using errcode='22023';
   end if;
   perform private.tender_master_fields(org,target,actor,p_payload);
 when 'product_line' then
   if t.lifecycle not in ('Identified','Preparing') then raise exception 'Submitted product lines are locked' using errcode='22023'; end if;
   product:=(p_payload->>'product_id')::uuid;
   select f.title,coalesce(nullif(f.details->>'category',''),'Other') as category into item from private.sales_field_records f
    join public.resources r using(organization_id,id) where (f.organization_id,f.id)=(org,product) and f.kind='product' and r.archived_at is null;
   if not found or not private.intake_actor_can(org,actor,'product.read') then raise exception 'Select an approved product' using errcode='42501'; end if;
   if p_payload->>'unit_price' is not null and not can_price then raise exception 'Tender commercial access required' using errcode='42501'; end if;
   payload_id:=coalesce((p_payload->>'id')::uuid,gen_random_uuid());
   if p_payload->>'id' is not null and not exists(select 1 from private.tender_product_lines where (organization_id,tender_id,id)=(org,target,payload_id)) then
     raise exception 'Product line unavailable' using errcode='22023';
   end if;
   insert into private.tender_product_lines(organization_id,tender_id,id,product_id,category,model,quantity,unit_price,specifications)
   values(org,target,payload_id,product,item.category,item.title,(p_payload->>'quantity')::int,private.tender_amount(p_payload->>'unit_price',2),
     private.tender_text(p_payload->>'specifications',2000,false))
   on conflict(organization_id,tender_id,id) do update set product_id=excluded.product_id,category=excluded.category,model=excluded.model,
     quantity=excluded.quantity,unit_price=case when can_price then excluded.unit_price else private.tender_product_lines.unit_price end,
     specifications=excluded.specifications;
   audit:=jsonb_build_object('line',payload_id,'model',item.title);
 when 'compliance' then
   if t.lifecycle not in ('Identified','Preparing') or jsonb_typeof(p_payload->'rows') is distinct from 'array' or
       jsonb_array_length(p_payload->'rows') not between 1 and 100 then raise exception 'Provide up to 100 draft compliance rows' using errcode='22023'; end if;
   select * into line from private.tender_product_lines where (organization_id,tender_id,id)=(org,target,(p_payload->>'line_id')::uuid);
   if not found then raise exception 'Choose a tender product line' using errcode='22023'; end if;
   for row_item in select value from jsonb_array_elements(p_payload->'rows') loop
     file:=(row_item->>'file')::uuid;
     if file is not null then perform private.tender_evidence(org,target,file); end if;
     insert into private.tender_compliance_rows(organization_id,tender_id,line_id,serial,specification,parameter,offered,status,deviation,evidence_id,remarks)
     values(org,target,line.id,private.tender_text(row_item->>'serial',60),private.tender_text(row_item->>'specification',2000),
      private.tender_text(row_item->>'parameter',1000,false),private.tender_text(row_item->>'offered',1500,false),row_item->>'status',
      private.tender_text(row_item->>'deviation',1000,false),file,private.tender_text(row_item->>'remarks',1000,false))
     on conflict(organization_id,tender_id,line_id,serial) do update set specification=excluded.specification,parameter=excluded.parameter,
      offered=excluded.offered,status=excluded.status,deviation=excluded.deviation,evidence_id=excluded.evidence_id,remarks=excluded.remarks;
   end loop;
   audit:=jsonb_build_object('line',line.id,'rows',jsonb_array_length(p_payload->'rows'));
 when 'stage' then
   status_value:=p_payload->>'status';
   if status_value is null or not status_value=any(private.tender_stage_list())
     or not (case t.lifecycle
      when 'Identified' then status_value in ('Identified','Under Evaluation','Participation Approval Pending','Awaiting Corrigendum')
        or status_value='Not Participating' and t.bid_decision='No Go'
      when 'Preparing' then status_value in ('Participating','Pre-Bid Representation Submitted','Awaiting Corrigendum','Documentation In Progress')
      when 'Submitted' then status_value in ('Bid Submitted','Technical Evaluation')
      when 'Under Evaluation' then status_value='Technical Evaluation'
        or status_value='Technical Qualified' and exists(select 1 from private.tender_lots where tender_id=target and evaluation='Technical Qualified')
        or status_value='Technical Rejected' and not exists(select 1 from private.tender_lots where tender_id=target and evaluation<>'Technical Rejected')
        or status_value in ('Financial Bid Opened','L1','L2','Other Ranking','Negotiation') and can_price and exists(
          select 1 from private.tender_lots where tender_id=target and evaluation='Financial Opened' and
           (status_value in ('Financial Bid Opened','Negotiation') or status_value='L1' and observed_rank=1
             or status_value='L2' and observed_rank=2 or status_value='Other Ranking' and observed_rank>2))
        or status_value in ('Awarded','Order Execution','Completed') and exists(select 1 from private.tender_lots where tender_id=target and evaluation='Awarded')
          and (status_value='Awarded' or t.linked_sales_order_id is not null) and (status_value<>'Completed' or t.execution_terms->>'crac'='Accepted')
      when 'Closed' then status_value=stage_value or (
        status_value in ('Awarded','Order Execution','Completed') and exists(
          select 1 from private.tender_lots where tender_id=target and evaluation='Awarded')
          and (status_value='Awarded' or t.linked_sales_order_id is not null)
          and (status_value<>'Completed' or t.execution_terms->>'crac'='Accepted'))
      when 'Cancelled' then status_value='Cancelled' else false end) then
     raise exception 'Record the required decision, submission, evaluation or award before changing the stage' using errcode='22023';
   end if;
   update private.tenders set detailed_stage=status_value where (organization_id,id)=(org,target);
   audit:=jsonb_build_object('from',stage_value,'state',status_value,'reason',private.tender_text(p_payload->>'reason',1000));
 when 'deadline_change' then
   if t.lifecycle not in ('Identified','Preparing') then raise exception 'Submitted tender deadlines are locked' using errcode='22023'; end if;
   file:=(p_payload->>'file')::uuid;
   evidence:=private.tender_evidence(org,target,file);
   reference:=private.tender_text(p_payload->>'corrigendum_ref',100);
   issue:=private.tender_date(p_payload->>'issue_on');
   clean_input:=jsonb_build_object('summary',private.tender_text(p_payload->>'summary',2000));
   for item in select * from (values ('deadline',t.deadline),('prebid_at',t.prebid_at),('clarification_at',t.clarification_at)) dates(field,old_date)
   loop
     if p_payload->>item.field is null then continue; end if;
     new_value:=private.tender_time(p_payload->>item.field); old_value:=item.old_date;
     if new_value is not distinct from old_value then continue; end if;
     insert into private.tender_deadline_history(organization_id,tender_id,field_name,previous_date,new_date,corrigendum_ref,issue_on,summary,file_id)
     values(org,target,item.field,old_value,new_value,reference,issue,clean_input->>'summary',file);
     case item.field
      when 'deadline' then t.deadline:=new_value;
      when 'prebid_at' then t.prebid_at:=new_value;
      when 'clarification_at' then t.clarification_at:=new_value;
     end case;
   end loop;
   if greatest(t.prebid_at,t.clarification_at,t.publication_at)>t.deadline or least(t.technical_open_at,t.financial_open_at)<t.deadline then
     raise exception 'Review the revised deadlines against the tender dates' using errcode='22023';
   end if;
   if not exists(select 1 from private.tender_deadline_history where (organization_id,tender_id,corrigendum_ref,changed_at)=(org,target,reference,now())) then
     raise exception 'Enter a new deadline' using errcode='22023';
   end if;
   update private.tenders set deadline=t.deadline,prebid_at=t.prebid_at,clarification_at=t.clarification_at,
     lifecycle='Identified',detailed_stage='Under Evaluation',bid_decision='Pending',bid_approval_version=null,bid_term_revision=bid_term_revision+1
    where (organization_id,id)=(org,target);
   update private.tender_checklist set reviewed_by=null,reviewed_at=null,waiver_policy=null,waiver_reason=null where (organization_id,tender_id)=(org,target);
   perform private.tender_reschedule(org,target,t.bid_term_revision+1,t.deadline);
   audit:=clean_input||jsonb_build_object('corrigendum_ref',reference,'evidence',evidence);
 when 'financial_bid' then
   if t.lifecycle not in ('Identified','Preparing') then raise exception 'Submitted bid prices are locked' using errcode='22023'; end if;
   insert into private.tender_bids(organization_id,tender_id,base_price,gst,freight,warranty,margin)
   values(org,target,private.tender_amount(p_payload->>'base_price',2),coalesce(private.tender_amount(p_payload->>'gst',2),0),
    coalesce(private.tender_amount(p_payload->>'freight',2),0),coalesce(private.tender_amount(p_payload->>'warranty',2),0),
    coalesce(private.tender_amount(p_payload->>'margin',2),0))
   on conflict(organization_id,tender_id) do update set base_price=excluded.base_price,gst=excluded.gst,
    freight=excluded.freight,warranty=excluded.warranty,margin=excluded.margin;
 when 'competitor' then
   payload_id:=coalesce((p_payload->>'id')::uuid,gen_random_uuid());
   if p_payload->>'id' is not null and not exists(select 1 from private.tender_competitors where (organization_id,tender_id,id)=(org,target,payload_id)) then
     raise exception 'Competitor record unavailable' using errcode='22023';
   end if;
   insert into private.tender_competitors values(org,target,payload_id,private.tender_text(p_payload->>'company',200),
     private.tender_text(p_payload->>'brand',150,false),private.tender_text(p_payload->>'model',150,false),p_payload->>'qualification',
     p_payload->>'rank',private.tender_amount(p_payload->>'price',2),private.tender_text(p_payload->>'remarks',1500,false))
   on conflict(organization_id,tender_id,id) do update set company=excluded.company,brand=excluded.brand,model=excluded.model,
     qualification=excluded.qualification,rank=case when can_price then excluded.rank else private.tender_competitors.rank end,
     price=case when can_price then excluded.price else private.tender_competitors.price end,remarks=excluded.remarks;
 when 'document_metadata' then
   file:=(p_payload->>'file')::uuid; replacement:=(p_payload->>'replaces')::uuid;
   document_category:=p_payload->>'category';
   if document_category is null or document_category not in ('Tender NIT / Bid Document','Technical Specifications','BoQ / Price Schedule','Corrigendum',
      'Pre-Bid Representation','Submitted Bid Packet','Authorization / Certificates','Other') then raise exception 'Select a document category' using errcode='22023'; end if;
   if not exists(select 1 from private.file_upload_stages where (organization_id,parent_resource_id,id,uploader_membership_id)=(org,target,file,actor)) then
     raise exception 'Attachment unavailable' using errcode='42501';
   end if;
   if document_category in ('BoQ / Price Schedule','Submitted Bid Packet') and not can_price then raise exception 'Tender commercial access required' using errcode='42501'; end if;
   if replacement is not null and not exists(select 1 from private.tender_document_metadata
       where (organization_id,tender_id,file_id)=(org,target,replacement) and tender_document_metadata.category=document_category) then
     raise exception 'Choose a prior document with the same category' using errcode='22023';
   end if;
   insert into private.tender_document_metadata values(org,target,file,private.tender_text(p_payload->>'title',200),document_category,
    private.tender_text(p_payload->>'tag',80,false),private.tender_text(p_payload->>'review_notes',1000,false),replacement);
   audit:=jsonb_build_object('category',document_category);
 when 'approval_request' then
   if (p_payload->>'kind') is distinct from 'Participation Approval' and not can_price then raise exception 'Tender commercial access required' using errcode='42501'; end if;
   if t.lifecycle not in ('Identified','Preparing') and p_payload->>'kind'<>'EMD / PBG Issuance Approval' then
     raise exception 'Request participation and pricing approval before submission' using errcode='22023';
   end if;
   insert into private.tender_internal_approvals(organization_id,tender_id,kind,requested_by,request_comments,subject_digest)
   values(org,target,p_payload->>'kind',actor,private.tender_text(p_payload->>'comments',1000,false),
     private.tender_approval_digest(org,target,p_payload->>'kind')) returning id into payload_id;
   audit:=jsonb_build_object('approval',payload_id);
 when 'approval_review' then
   status_value:=p_payload->>'status';
   if status_value is null or status_value not in ('Approved','Changes Requested','Rejected') then
     raise exception 'Choose a review decision' using errcode='22023';
   end if;
   update private.tender_internal_approvals set status=status_value,reviewed_by=actor,reviewed_at=now(),
     comments=private.tender_text(p_payload->>'comments',1000)
   where (organization_id,tender_id,id)=(org,target,(p_payload->>'id')::uuid) and requested_by<>actor and owner<>actor and status='Pending'
     and (kind='Participation Approval' or can_price)
     and (status_value<>'Approved' or subject_digest=private.tender_approval_digest(org,target,kind));
   if not found then raise exception 'An independent reviewer and current approval terms are required' using errcode='42501'; end if;
   audit:=jsonb_build_object('state',status_value);
 when 'checklist_status' then
   file:=(p_payload->>'file')::uuid; status_value:=p_payload->>'status';
   if status_value not in ('Required','Available','Pending','Expired','Not Applicable') or t.lifecycle not in ('Identified','Preparing') then
     raise exception 'Review a draft checklist item or use independent verification' using errcode='22023';
   end if;
   if file is not null then perform private.tender_evidence(org,target,file); end if;
   update private.tender_checklist set document_status=status_value,mandatory=case when status_value='Required' then true
      when status_value='Not Applicable' then false else mandatory end,valid_until=private.tender_date(p_payload->>'valid_until',false),
      evidence_id=file,prepared_by=actor,reviewed_by=null,reviewed_at=null,waiver_policy=null,waiver_reason=null
   where (organization_id,tender_id,id)=(org,target,(p_payload->>'id')::uuid) and not (nonwaivable and status_value='Not Applicable');
   if not found then raise exception 'Checklist item unavailable' using errcode='22023'; end if;
 when 'prebid_details' then
   update private.tender_prebid set justification=private.tender_text(p_payload->>'justification',2000,false),
     revised_specification=private.tender_text(p_payload->>'revised_specification',2000,false),
     corrigendum_reference=private.tender_text(p_payload->>'corrigendum_ref',120,false),response_status=p_payload->>'status'
   where (organization_id,tender_id,id)=(org,target,(p_payload->>'id')::uuid);
   if not found then raise exception 'Pre-bid item unavailable' using errcode='22023'; end if;
 when 'link_order','convert_order' then
   if stage_value not in ('Awarded','Order Execution','Completed') or t.linked_sales_order_id is not null or t.customer_id is null then
     raise exception 'Link one sales order to an awarded tender with a customer' using errcode='22023';
   end if;
   if p_action='link_order' then
     payload_id:=(p_payload->>'order')::uuid;
     if not exists(select 1 from private.sales_field_records f join public.opportunities o on (o.organization_id,o.id)=(f.organization_id,f.parent_id)
         where (f.organization_id,f.id,o.account_id)=(org,payload_id,t.customer_id) and f.kind='financial_reference' and f.details->>'type'='Order'
          and private.sales_field_visible_parent(org,f.id,actor,array['financial_reference'])) then raise exception 'Choose an accessible order for this customer' using errcode='42501'; end if;
   else
     select sum((payload->>'value')::numeric) into amount from private.tender_events
       where (organization_id,tender_id,kind)=(org,target,'award_lot');
     if amount is null then raise exception 'Record a priced award first' using errcode='22023'; end if;
     if not private.intake_actor_can(org,actor,'financial_reference.create') or not private.customer_visible(org,actor,t.customer_id) then
       raise exception 'Sales order creation access required' using errcode='42501';
     end if;
     payload_id:=private.field_insert(org,actor,'financial_reference',actor,target,t.customer_id,null,left(coalesce(t.title,t.reference),200),
       'Recorded',null,null,jsonb_build_object('type','Order','number',private.tender_text(p_payload->>'number',120),
         'source','Tender award','document_on',private.tender_date(p_payload->>'order_date'),'amount',amount::text));
   end if;
   update private.tenders set linked_sales_order_id=payload_id where (organization_id,id)=(org,target);
   audit:=jsonb_build_object('order',payload_id);
 when 'execution_terms' then
   if stage_value not in ('Awarded','Order Execution','Completed') then raise exception 'Record an award before execution' using errcode='22023'; end if;
   if coalesce(p_payload->>'site_status','') not in ('Not Ready','In Progress','Ready') or coalesce(p_payload->>'crac','') not in ('Pending','Submitted','Accepted') then
      raise exception 'Review execution status' using errcode='22023';
   end if;
   if p_payload->>'ld_amount' is not null and not can_price then raise exception 'Tender commercial access required' using errcode='42501'; end if;
   update private.tenders set execution_terms=jsonb_build_object('po',private.tender_text(p_payload->>'po',120),
     'po_date',private.tender_date(p_payload->>'po_date'),'delivery_on',private.tender_date(p_payload->>'delivery_on'),
     'site_status',p_payload->>'site_status','crac',p_payload->>'crac','ld_risk',private.tender_text(p_payload->>'ld_risk',500,false),
     'ld_amount',case when can_price then to_jsonb(private.tender_amount(p_payload->>'ld_amount',2)) else execution_terms->'ld_amount' end)
   where (organization_id,id)=(org,target);
 when 'security_dates' then
   update private.tender_securities set refund_due=private.tender_date(p_payload->>'refund_due',false),
     refunded_on=private.tender_date(p_payload->>'refunded_on',false)
   where (organization_id,tender_id,id)=(org,target,(p_payload->>'id')::uuid)
     and (p_payload->>'refunded_on' is null or state='Released');
   if not found then raise exception 'Release the security before recording a refund' using errcode='22023'; end if;
 when 'payment_milestone' then
   if stage_value not in ('Awarded','Order Execution','Completed') or t.linked_sales_order_id is null then
     raise exception 'Link a sales order before adding billing milestones' using errcode='22023';
   end if;
   payload_id:=coalesce((p_payload->>'id')::uuid,gen_random_uuid());
   if p_payload->>'id' is not null and not exists(select 1 from private.tender_payment_milestones where (organization_id,tender_id,id)=(org,target,payload_id)) then
     raise exception 'Billing milestone unavailable' using errcode='22023';
   end if;
   insert into private.tender_payment_milestones values(org,target,payload_id,private.tender_text(p_payload->>'title',250),
     private.tender_date(p_payload->>'due_on'),(p_payload->>'invoice')::uuid)
   on conflict(organization_id,tender_id,id) do update set title=excluded.title,due_on=excluded.due_on,invoice_id=excluded.invoice_id;
   audit:=jsonb_build_object('milestone',payload_id);
 when 'invoice_terms' then
   update private.tender_invoices set invoice_on=private.tender_date(p_payload->>'invoice_on',false),
     milestone=private.tender_text(p_payload->>'milestone',250)
   where (organization_id,tender_id,id)=(org,target,(p_payload->>'id')::uuid);
   if not found then raise exception 'Invoice unavailable' using errcode='22023'; end if;
 end case;
 update private.tenders set version=version+1 where (organization_id,id)=(org,target) returning version into new_version;
 insert into private.tender_events(organization_id,tender_id,tender_version,kind,actor,payload)
 values(org,target,new_version,p_action,actor,audit);
 insert into private.audit_events(organization_id,actor_membership_id,resource_id,action,request_id)
 values(org,actor,target,'tender.'||p_action,p_request_key);
 outcome:=jsonb_build_object('id',target,'version',new_version);
 insert into private.operation_receipts(organization_id,actor_membership_id,operation_key,command_type,request_hash,response_snapshot)
 values(org,actor,p_request_key,'tender.'||p_action,request_hash,outcome);
 return outcome;
end $$;

create function private.tender_document_allowed(p_file uuid,p_org uuid,p_tender uuid,p_actor uuid) returns boolean
language sql stable set search_path=pg_catalog as $$
 select private.tender_has_access(p_org,p_actor,'tender.financial') or exists(
   select 1 from private.tender_document_metadata d where (d.organization_id,d.tender_id,d.file_id)=(p_org,p_tender,p_file)
    and d.category not in ('BoQ / Price Schedule','Submitted Bid Packet'))
$$;

-- Enforce classification at the actual private-file download, not only in the view.
alter function private.file_worker_stage(uuid,uuid,uuid,boolean) rename to file_worker_stage_base;
create function private.file_worker_stage(p_user uuid,p_session uuid,p_stage uuid,p_download boolean)
returns private.file_upload_stages language plpgsql set search_path=pg_catalog as $$
declare s private.file_upload_stages:=private.file_worker_stage_base(p_user,p_session,p_stage,p_download); actor uuid;
begin
 if p_download and exists(select 1 from private.tenders where (organization_id,id)=(s.organization_id,s.parent_resource_id)) then
   select m.id into actor from public.memberships m where (m.organization_id,m.user_id)=(s.organization_id,p_user) and m.status='Active';
   if not private.tender_document_allowed(p_stage,s.organization_id,s.parent_resource_id,actor) then
     raise exception 'File unavailable' using errcode='42501';
   end if;
 end if;
 return s;
end $$;
revoke all on function private.file_worker_stage(uuid,uuid,uuid,boolean) from public,anon,authenticated,service_role;

alter function private.tender_workspace(uuid,uuid) rename to tender_workspace_legacy;
revoke all on function private.tender_workspace_legacy(uuid,uuid) from public,anon,authenticated,service_role;
create function private.tender_workspace(p_organization_id uuid,p_tender_id uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare
 org uuid:=p_organization_id; actor uuid:=private.tender_actor(org); base jsonb; target uuid:=p_tender_id;
 finance boolean:=private.tender_has_access(org,actor,'tender.financial');
 t private.tenders%rowtype; records jsonb; metrics jsonb; visible_files jsonb; tracking jsonb; catalog jsonb;
begin
 if actor is null then raise exception 'Tender access denied' using errcode='42501'; end if;
 base:=private.tender_workspace_legacy(org,target);
 catalog:=jsonb_build_object(
  'customers',coalesce((select jsonb_agg(to_jsonb(c) order by c.name) from (
     select a.id,a.name,(a.account_type='Distributor' or coalesce(m.details->>'segment'='Dealer / Distributor',false)) distributor
     from public.accounts a left join private.customer_master m on (m.organization_id,m.account_id)=(a.organization_id,a.id)
      where a.organization_id=org and private.customer_visible(org,actor,a.id) order by a.name,a.id limit 500) c),'[]'),
  'products',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'name',f.title) order by f.title)
     from private.sales_field_records f join public.resources r using(organization_id,id)
     where f.organization_id=org and f.kind='product' and r.archived_at is null and private.intake_actor_can(org,actor,'product.read')),'[]'),
  'salespeople',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',p.display_name) order by p.display_name)
     from public.memberships m join public.profiles p on p.id=m.user_id where m.organization_id=org and m.status='Active'
      and (m.id=actor or private.workspace_is_admin(org,actor)) and 'tenders'=any(private.workspace_modules(org,m.id))
      and private.tender_has_access(org,m.id,'tender.read')),'[]'));
 if target is null then
   with visible as materialized (
    select x.*,b.final_value quoted_value,private.tender_number(x) internal_id,private.institutional_tender_stage(x) stage,
      private.lead_member_name(org,r.owner_membership_id) owner_name,private.lead_member_name(org,x.salesperson_id) salesperson_name
    from private.tenders x join public.resources r using(organization_id,id)
    left join private.tender_bids b on (b.organization_id,b.tender_id)=(x.organization_id,x.id)
    where x.organization_id=org and private.tender_can_view(org,x.id,actor)
   )
   select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'authority',x.authority,'portal',x.portal,'reference',x.reference,
     'title',coalesce(x.title,x.reference),'internal_id',x.internal_id,'lifecycle',x.lifecycle,'stage',x.stage,'bid_decision',x.bid_decision,
     'deadline',x.deadline,'source_timezone',x.source_timezone,'geography',x.geography,'priority',x.priority,
     'owner_name',x.owner_name,'salesperson_name',x.salesperson_name,'currency',x.currency,
     'estimate',case when finance then x.estimate::text end,
     'products',coalesce((select jsonb_agg(jsonb_build_object('model',p.model,'quantity',p.quantity) order by p.model)
        from private.tender_product_lines p where (p.organization_id,p.tender_id)=(org,x.id)),'[]')) order by x.deadline,x.id),'[]'),
     jsonb_build_object('active',count(*) filter(where stage in ('Participating','Documentation In Progress','Bid Submitted','Pre-Bid Representation Submitted')),
      'pipeline',case when finance then coalesce(sum(coalesce(quoted_value,estimate)) filter(where stage not in ('Cancelled','Not Participating','Technical Rejected','Lost','Completed','Awarded','Order Execution')),0)::text end,
      'l1',count(*) filter(where stage='L1'),'awarded',count(*) filter(where stage in ('Awarded','Completed','Order Execution')),
      'decided',count(*) filter(where stage in ('Awarded','Completed','Order Execution','Lost','Technical Rejected')),
      'deadlines',count(*) filter(where deadline between now() and now()+interval '7 days' and stage not in
         ('Cancelled','Not Participating','Lost','Technical Rejected','Completed','Awarded','Order Execution','Bid Submitted','Technical Evaluation','Financial Bid Opened','L1','L2','Other Ranking','Negotiation','Technical Qualified')),
      'exposure',case when finance then (select coalesce(sum(s.amount),0)::text from private.tender_securities s join visible a on a.id=s.tender_id
       where s.organization_id=org and s.state in ('Submitted','Active','Release Requested')) end)
   into records,metrics from visible x;
   return base||jsonb_build_object('records',records,'metrics',metrics,'choices',catalog,'can_view_tender_financials',finance,
     'securities',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'tender_id',r.id,'reference',r.reference,'kind',s.kind,
        'instrument',s.instrument,'state',s.state,'expires_on',s.expires_on,'refund_due',s.refund_due,'refunded_on',s.refunded_on,
        'amount',case when finance then s.amount::text end) order by s.expires_on nulls last)
       from private.tender_securities s join private.tenders r on (r.organization_id,r.id)=(s.organization_id,s.tender_id)
       where s.organization_id=org and private.tender_can_view(org,s.tender_id,actor)),'[]'));
 end if;
 select * into strict t from private.tenders where (organization_id,id)=(org,target);
 select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.original_name,'title',d.title,'category',d.category,'tag',d.tag,
   'review_notes',d.review_notes,'replaces',d.replaces,'uploaded_at',s.created_at,'mime',s.declared_mime,
   'uploaded_by',private.lead_member_name(org,s.uploader_membership_id),'status',case
     when f.verdict='clean' then 'Available' when f.verdict='rejected' then 'Rejected'
     when s.expires_at<=now() then 'Expired' when f.stored_at is not null then 'Awaiting scan' else 'Pending upload' end)
   order by s.created_at desc),'[]') into visible_files
 from private.file_upload_stages s left join private.file_upload_objects f on f.stage_id=s.id
 left join private.tender_document_metadata d on (d.organization_id,d.tender_id,d.file_id)=(org,target,s.id)
 where (s.organization_id,s.parent_resource_id)=(org,target)
   and s.purpose in ('business_document','tender_document') and (f.verdict='clean' or s.uploader_membership_id=actor)
   and (private.tender_document_allowed(s.id,org,target,actor) or d.file_id is null and s.uploader_membership_id=actor and f.verdict is distinct from 'clean');
 tracking:=base->'tracking';
 tracking:=tracking||jsonb_build_object('invoices',coalesce((select jsonb_agg(v||jsonb_build_object('payment_status',case
   when (v->>'paid')::numeric=(v->>'amount')::numeric then 'Paid' when (v->>'overdue')::boolean then 'Overdue'
   when (v->>'paid')::numeric>0 then 'Partially Paid' else 'Invoiced' end)) from jsonb_array_elements(tracking->'invoices') v),'[]'));
 if not finance then
   tracking:=tracking||jsonb_build_object('securities',coalesce((select jsonb_agg(v-'amount'-'issuer'-'reference') from jsonb_array_elements(tracking->'securities') v),'[]'),
     'invoices',coalesce((select jsonb_agg(v-'amount'-'paid'-'outstanding') from jsonb_array_elements(tracking->'invoices') v),'[]'));
   base:=base||jsonb_build_object(
     'record',(base->'record')-array['estimate','fees','emd_amount','pbg_requirement','linked_sales_order_id','execution_terms'],
     'lots',coalesce((select jsonb_agg(v-'observed_rank') from jsonb_array_elements(base->'lots') v),'[]'),
     'events',coalesce((select jsonb_agg(v||jsonb_build_object('payload',case v->>'kind'
       when 'record_submission' then (v->'payload')||jsonb_build_object('evidence',null)
       when 'award_lot' then (v->'payload')-array['value','evidence']
       when 'evaluate_lot' then (v->'payload')-'rank'
       when 'observe_competitor' then '{}'::jsonb
       when 'document_metadata' then '{}'::jsonb
       else case when v->>'kind' like 'security_%' or v->>'kind' like 'invoice_%' or v->>'kind' in ('link_order','convert_order','financial_bid')
          then '{}'::jsonb else (v->'payload')-'evidence' end end) order by (v->>'recorded_at')::timestamptz desc)
      from jsonb_array_elements(base->'events') v),'[]'));
 end if;
 if t.lifecycle in ('Identified','Preparing') and exists(
   select 1 from (select distinct on (kind) kind,status,subject_digest from private.tender_internal_approvals
     where (organization_id,tender_id)=(org,target) order by kind,requested_at desc,id desc) approval
   where approval.status<>'Approved' or approval.subject_digest is distinct from private.tender_approval_digest(org,target,approval.kind)
 ) then
   base:=base||jsonb_build_object('readiness',(base->'readiness')||
     jsonb_build_array(jsonb_build_object('reason','Resolve requested management approvals for the current tender terms')));
 end if;
 base:=base||jsonb_build_object('events',(select coalesce(jsonb_agg(event order by event->>'recorded_at' desc),'[]') from (
   select value event from jsonb_array_elements(base->'events')
   union all
   select jsonb_build_object('id',a.id,'kind',a.action,'actor_name',private.lead_member_name(org,a.actor_membership_id),
      'recorded_at',a.occurred_at,'payload',jsonb_build_object('reason',coalesce(d.title,s.original_name)))
   from private.audit_events a join private.file_upload_stages s on (s.organization_id,s.id)=(a.organization_id,a.request_id)
   left join private.tender_document_metadata d on d.file_id=s.id
   where (a.organization_id,a.resource_id)=(org,target) and a.action in ('file.stored','file.scan.clean','file.scan.rejected')
     and private.tender_document_allowed(s.id,org,target,actor)
 ) history));
 return base||jsonb_build_object('record',(base->'record')||jsonb_build_object(
      'title',coalesce(t.title,t.reference),'internal_id',private.tender_number(t),'stage',private.institutional_tender_stage(t),
      'salesperson_name',private.lead_member_name(org,t.salesperson_id),
      'customer_name',(select a.name from public.accounts a where (a.organization_id,a.id)=(org,t.customer_id) and private.customer_visible(org,actor,a.id)),
      'distributor_name',(select a.name from public.accounts a where (a.organization_id,a.id)=(org,t.distributor_id) and private.customer_visible(org,actor,a.id)),
      'execution_terms',case when finance then t.execution_terms else t.execution_terms-'ld_amount' end),
    'files',visible_files,'tracking',tracking,'choices',catalog,
    'orders',case when finance then coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'name',f.title||' · '||(f.details->>'number')) order by f.title)
      from private.sales_field_records f join public.opportunities o on (o.organization_id,o.id)=(f.organization_id,f.parent_id)
      where (o.organization_id,o.account_id)=(org,t.customer_id) and f.kind='financial_reference' and f.details->>'type'='Order'
       and private.sales_field_visible_parent(org,f.id,actor,array['financial_reference'])),'[]') else '[]' end,
    'opportunities',case when finance then coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'name',o.requirement_text) order by o.created_at desc)
      from public.opportunities o where (o.organization_id,o.account_id)=(org,t.customer_id)
       and private.sales_field_visible_parent(org,o.id,actor,array['opportunity'])),'[]') else '[]' end,
    'submission_details_digest',(select digest from private.tender_submission_details where (organization_id,tender_id)=(org,target)),
    'can_view_tender_financials',finance,'can_export',private.tender_has_access(org,actor,'tender.export'),
    'can_approve',private.tender_review_authorized(org,(base#>>'{record,owner}')::uuid,actor,t.estimate),
    'can_edit',(base->>'can_edit')::boolean,
    'product_lines',coalesce((select jsonb_agg((to_jsonb(l)-array['organization_id','tender_id','unit_price'])
       ||case when finance then jsonb_build_object('unit_price',l.unit_price::text,'line_total',(l.unit_price*l.quantity)::text) else '{}'::jsonb end order by l.model)
      from private.tender_product_lines l where (l.organization_id,l.tender_id)=(org,target)),'[]'),
    'compliance',coalesce((select jsonb_agg((to_jsonb(c)-array['organization_id','tender_id','evidence_id'])
       ||jsonb_build_object('evidence_id',case when private.tender_document_allowed(c.evidence_id,org,target,actor) then c.evidence_id end)
       order by c.serial) from private.tender_compliance_rows c where (c.organization_id,c.tender_id)=(org,target)),'[]'),
    'deadline_history',coalesce((select jsonb_agg(to_jsonb(h)-array['organization_id','tender_id'] order by changed_at desc)
      from private.tender_deadline_history h where (h.organization_id,h.tender_id)=(org,target)),'[]'),
    'bid',case when finance then (select to_jsonb(b)-array['organization_id','tender_id'] from private.tender_bids b
      where (b.organization_id,b.tender_id)=(org,target)) end,
    'competitors',coalesce((select jsonb_agg(case when finance then to_jsonb(c)-array['organization_id','tender_id']
      else to_jsonb(c)-array['organization_id','tender_id','rank','price'] end order by c.company)
      from private.tender_competitors c where (c.organization_id,c.tender_id)=(org,target)),'[]'),
    'approvals',coalesce((select jsonb_agg((to_jsonb(a)-array['organization_id','tender_id','requested_by','reviewed_by','subject_digest'])||
       jsonb_build_object('requester',private.lead_member_name(org,a.requested_by),'reviewer',private.lead_member_name(org,a.reviewed_by))
       order by a.requested_at desc) from private.tender_internal_approvals a where (a.organization_id,a.tender_id)=(org,target)
        and (finance or a.kind='Participation Approval')),'[]'),
    'billing_milestones',coalesce((select jsonb_agg(to_jsonb(m)-array['organization_id','tender_id'] order by m.due_on,m.id)
       from private.tender_payment_milestones m where (m.organization_id,m.tender_id)=(org,target)),'[]'),
    'activities',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'title',f.title,'kind',f.kind,'status',f.status,'planned_at',f.planned_at)
        order by f.planned_at desc nulls last) from private.sales_field_records f join public.resources r using(organization_id,id)
        where f.organization_id=org and r.archived_at is null and
         (f.kind='task' and f.parent_id=target or f.kind='visit' and t.customer_id is not null and f.account_id=t.customer_id)
         and private.intake_actor_can(org,actor,f.kind||'.read') and private.field_team(org,actor,f.owner_id)),'[]'));
end $$;

revoke all on function private.execute_tender_command(uuid,text,jsonb,uuid,uuid,integer),private.tender_workspace(uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function private.execute_tender_command(uuid,text,jsonb,uuid,uuid,integer),private.tender_workspace(uuid,uuid) to authenticated;
revoke all on function private.tender_document_allowed(uuid,uuid,uuid,uuid),private.tender_stage_list(),
 private.institutional_tender_stage(private.tenders),private.tender_number(private.tenders),private.tender_master_fields(uuid,uuid,uuid,jsonb)
 from public,anon,authenticated,service_role;

create function private.tender_sync_tasks(p_org uuid,p_tender uuid) returns void
language plpgsql set search_path=pg_catalog as $$
declare t private.tenders%rowtype; owner uuid; offsets smallint[]; next_task record;
 keys text[]:='{}'; fingerprint text; status_value text; changed record;
begin
 select * into t from private.tenders where (organization_id,id)=(p_org,p_tender) for update;
 if not found then return; end if;
 select owner_membership_id into owner from public.resources where (organization_id,id)=(p_org,p_tender) and archived_at is null;
 offsets:=coalesce((select lead_days from private.tender_alert_settings where organization_id=p_org),array[3,1]::smallint[]);
 status_value:=private.institutional_tender_stage(t);
 if owner is not null and private.field_enabled(p_org,'tender') and private.intake_actor_can(p_org,owner,'task.read')
  and exists(select 1 from public.memberships where (organization_id,id)=(p_org,owner) and status='Active') then
  for next_task in
   with milestones as (
     select v.item,v.label,v.instant from (values
       ('bid','Bid submission',t.deadline),('prebid','Pre-bid meeting',t.prebid_at),('clarification','Clarification deadline',t.clarification_at)
     ) v(item,label,instant) where t.lifecycle in ('Identified','Preparing') and t.bid_decision<>'No Go'
     union all
     select 'check:'||id,'Checklist document expiry',(valid_until+time '09:00') at time zone t.source_timezone
       from private.tender_checklist where (organization_id,tender_id)=(p_org,p_tender) and coalesce(document_status,'')<>'Not Applicable'
       and t.lifecycle in ('Identified','Preparing') and t.bid_decision<>'No Go'
     union all
     select 'security-expiry:'||id,kind||' validity expiry',(expires_on+time '09:00') at time zone t.source_timezone
       from private.tender_securities where (organization_id,tender_id)=(p_org,p_tender)
       and state not in ('Released','Forfeited','Cancelled')
     union all
     select 'security-refund:'||id,kind||' refund due',(refund_due+time '09:00') at time zone t.source_timezone
       from private.tender_securities where (organization_id,tender_id)=(p_org,p_tender)
       and refunded_on is null and state not in ('Forfeited','Cancelled')
     union all
     select 'delivery','Delivery deadline',((t.execution_terms->>'delivery_on')::date+time '09:00') at time zone t.source_timezone
       where status_value in ('Awarded','Order Execution')
     union all
     select 'invoice:'||id,'Payment due',(due_on+time '09:00') at time zone t.source_timezone
       from private.tender_invoices where (organization_id,tender_id)=(p_org,p_tender) and paid<amount
     union all
     select 'payment:'||id,'Billing milestone due',(due_on+time '09:00') at time zone t.source_timezone
       from private.tender_payment_milestones where (organization_id,tender_id)=(p_org,p_tender) and invoice_id is null
   ) select m.item,m.label,m.instant-make_interval(days=>days.n) due
     from milestones m cross join unnest(offsets) days(n) where isfinite(m.instant)
  loop
    fingerprint:='auto:tender-milestone:'||p_tender||':'||owner||':'||next_task.item||':'||extract(epoch from next_task.due);
    keys:=array_append(keys,fingerprint);
    if next_task.due>now() then
      perform private.field_insert(p_org,owner,'task',owner,p_tender,t.customer_id,null,
        left(next_task.label||' · '||t.reference,200),'Pending',next_task.due,null,
        jsonb_build_object('task_type',case when next_task.item like 'invoice:%' or next_task.item like 'payment:%' then 'Payment Follow-up'
          when next_task.item like 'bid%' then 'Tender Submission' else 'Other' end,'priority','High','automation','tender_milestone'),fingerprint);
    end if;
  end loop;
 end if;
 for changed in update private.sales_field_records f
    set status='Cancelled',version=version+1,ended_at=now(),
      details=details||jsonb_build_object('automation_cancelled',true)
    where (f.organization_id,f.parent_id,f.kind)=(p_org,p_tender,'task') and f.status not in ('Cancelled','Completed')
      and (f.details->>'automation'='tender' or f.details->>'automation'='tender_milestone' and not f.automation_key=any(keys))
    returning f.id,f.version,f.owner_id
 loop
    insert into private.sales_field_events(organization_id,record_id,version,actor_id,event_type,details)
      values(p_org,changed.id,changed.version,changed.owner_id,'cancel',jsonb_build_object('reason','Tender milestone changed'));
 end loop;
 for changed in update private.sales_field_records f
    set status='Pending',version=version+1,ended_at=null,details=details-'automation_cancelled'
    where (f.organization_id,f.parent_id,f.kind)=(p_org,p_tender,'task') and f.status='Cancelled'
      and f.details->>'automation_cancelled'='true' and f.automation_key=any(keys) and f.planned_at>now()
    returning f.id,f.version,f.owner_id
 loop
    insert into private.sales_field_events(organization_id,record_id,version,actor_id,event_type,details)
      values(p_org,changed.id,changed.version,changed.owner_id,'reopen',jsonb_build_object('reason','Tender milestone restored'));
 end loop;
end $$;

create function private.tender_sync_task_trigger() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
 if tg_table_name='tenders' then perform private.tender_sync_tasks(new.organization_id,new.id);
 elsif tg_op='DELETE' then perform private.tender_sync_tasks(old.organization_id,old.tender_id);
 else perform private.tender_sync_tasks(new.organization_id,new.tender_id);
 end if;
 return null;
end $$;
drop trigger field_tender_deadline_task on private.tenders;
create trigger institutional_tender_task_dates after insert or update of deadline,prebid_at,clarification_at,execution_terms,lifecycle,bid_decision,detailed_stage
 on private.tenders for each row execute function private.tender_sync_task_trigger();
create trigger institutional_checklist_task_dates after insert or update of valid_until,document_status or delete
 on private.tender_checklist for each row execute function private.tender_sync_task_trigger();
create trigger institutional_security_task_dates after insert or update of expires_on,refund_due,refunded_on,state or delete
 on private.tender_securities for each row execute function private.tender_sync_task_trigger();
create trigger institutional_invoice_task_dates after insert or update of due_on,paid or delete
 on private.tender_invoices for each row execute function private.tender_sync_task_trigger();

create trigger institutional_payment_milestone_task_dates after insert or update of due_on,invoice_id or delete
 on private.tender_payment_milestones for each row execute function private.tender_sync_task_trigger();

create function private.tender_alert_policy(p_org uuid,p_days smallint[]) returns smallint[]
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=private.tender_actor(p_org); normalized smallint[]; tender_id_value uuid;
begin
 if actor is null or not private.workspace_is_admin(p_org,actor) then raise exception 'Administrator access required' using errcode='42501'; end if;
 if p_days is null then return coalesce((select lead_days from private.tender_alert_settings where organization_id=p_org),array[3,1]::smallint[]); end if;
 if cardinality(p_days)>6 or exists(select from unnest(p_days) d where d is null or d not between 1 and 60) then
    raise exception 'Choose up to six reminder lead times from 1 to 60 days' using errcode='22023';
 end if;
 normalized:=array(select distinct d from unnest(p_days) d order by d desc);
 perform pg_advisory_xact_lock(hashtextextended('tender-alert-policy:'||p_org,0));
 insert into private.tender_alert_settings values(p_org,normalized) on conflict(organization_id) do update set lead_days=excluded.lead_days;
 for tender_id_value in select id from private.tenders where organization_id=p_org order by id loop
   perform private.tender_sync_tasks(p_org,tender_id_value);
 end loop;
 insert into private.audit_events(organization_id,actor_membership_id,action,request_id,redacted_details)
  values(p_org,actor,'tender.alert_policy',gen_random_uuid(),jsonb_build_object('lead_days',normalized));
 return normalized;
end $$;
create function public.tender_alert_policy(p_org uuid,p_days smallint[] default null) returns smallint[]
language sql set search_path=pg_catalog as $$select private.tender_alert_policy(p_org,p_days)$$;
revoke all on function private.tender_sync_tasks(uuid,uuid),private.tender_sync_task_trigger(),private.tender_alert_policy(uuid,smallint[]),
 public.tender_alert_policy(uuid,smallint[]) from public,anon,authenticated,service_role;
grant execute on function private.tender_alert_policy(uuid,smallint[]), public.tender_alert_policy(uuid,smallint[]) to authenticated;
with dates as (
 select distinct on (e.organization_id,e.tender_id,case when e.kind='register' then 'Publication' else e.payload->>'kind' end) e.organization_id,e.tender_id,
  case when e.kind='register' then 'Publication' else e.payload->>'kind' end kind,
  coalesce(e.payload->>'published_at',e.payload->>'instant')::timestamptz instant
 from private.tender_events e
 where e.kind in ('register','milestone') and coalesce(e.payload->>'published_at',e.payload->>'instant') is not null
 order by e.organization_id,e.tender_id,case when e.kind='register' then 'Publication' else e.payload->>'kind' end,e.tender_version desc
), date_columns as (
 select organization_id,tender_id,max(instant) filter(where kind='Publication') publication,
  max(instant) filter(where kind='Pre-bid') prebid,max(instant) filter(where kind='Clarification') clarification,
  max(instant) filter(where kind='Opening') opening
 from dates group by organization_id,tender_id
)
update private.tenders t set publication_at=d.publication,prebid_at=d.prebid,clarification_at=d.clarification,technical_open_at=d.opening
from date_columns d where (t.organization_id,t.id)=(d.organization_id,d.tender_id);
select private.tender_sync_tasks(organization_id,id) from private.tenders;

-- Expanded size and format limits apply only to tender documents reserved by
-- this command. Other CRM attachments and receipts keep their original limits.
do $$ declare constraint_name text;
begin
 select conname into strict constraint_name from pg_constraint
  where conrelid='private.file_upload_stages'::regclass and contype='c' and pg_get_constraintdef(oid) like '%declared_size_bytes%';
 execute format('alter table private.file_upload_stages drop constraint %I',constraint_name);
end $$;
alter table private.file_upload_stages drop constraint file_upload_stages_purpose_check,
 drop constraint file_upload_stages_declared_mime_check,
 add check(purpose in ('receipt','business_document','tender_document')),
 add check(declared_mime in ('application/pdf','image/jpeg','image/png') or purpose='tender_document' and declared_mime in
  ('application/zip','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
   'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')),
 add check(declared_size_bytes between 1 and case purpose when 'receipt' then 10485760 when 'tender_document' then 52428800 else 26214400 end);
update storage.buckets set file_size_limit=52428800,allowed_mime_types=array['application/pdf','image/jpeg','image/png',
 'application/zip','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'] where id='avi-file-quarantine';

alter function private.file_parent_allowed(uuid,uuid,text,uuid,uuid,text,boolean) rename to file_parent_allowed_base;
create function private.file_parent_allowed(p_org uuid,p_parent uuid,p_type text,p_owner uuid,p_actor uuid,p_purpose text,p_download boolean)
returns boolean language sql stable set search_path=pg_catalog as $$
 select private.file_parent_allowed_base(p_org,p_parent,p_type,p_owner,p_actor,
  case when p_type='tender' and p_purpose='tender_document' then 'business_document' else p_purpose end,p_download)
$$;
revoke all on function private.file_parent_allowed(uuid,uuid,text,uuid,uuid,text,boolean) from public,anon,authenticated,service_role;

create or replace function private.tender_evidence(p_org uuid,p_id uuid,p_stage uuid) returns jsonb
language plpgsql stable set search_path=pg_catalog as $$
declare evidence jsonb;
begin
 select jsonb_build_object('id',s.id,'sha256',f.sha256,'file_name',s.original_name) into evidence
 from private.file_upload_stages s join private.file_upload_objects f on f.stage_id=s.id
 where s.id=p_stage and (s.organization_id,s.parent_resource_id)=(p_org,p_id)
   and s.purpose in ('business_document','tender_document') and f.verdict='clean'
   and (s.purpose='business_document' or private.tender_document_allowed(p_stage,p_org,p_id,private.tender_actor(p_org)));
 if evidence is null then raise exception 'Choose an authorized scanned attachment from this tender' using errcode='22023'; end if;
 return evidence;
end $$;

create function private.reserve_tender_document(p_org uuid,p_tender uuid,p_key uuid,p_name text,p_mime text,p_size bigint,p_metadata jsonb)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare
 actor uuid:=private.tender_actor(p_org); ticket uuid; previous private.operation_receipts%rowtype; version_value integer;
 requested_category text:=p_metadata->>'category'; replacement uuid:=nullif(p_metadata->>'replaces','')::uuid;
 file_name text:=btrim(p_name); request_hash text;
begin
 if actor is null or not private.tender_has_access(p_org,actor,'tender.edit') or not private.tender_can_view(p_org,p_tender,actor)
   or not exists(select 1 from public.resources where (organization_id,id,owner_membership_id)=(p_org,p_tender,actor) and archived_at is null) then
   raise exception 'Tender upload access denied' using errcode='42501';
 end if;
 if p_key is null or file_name is null or length(file_name) not between 1 and 255 or file_name in ('.','..')
   or file_name ~ '[[:cntrl:]/]' or strpos(file_name,chr(92))>0 or p_size is null or p_size not between 1 and 52428800
   or p_mime is null or p_mime not in ('application/pdf','image/jpeg','image/png','application/zip',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
   or jsonb_typeof(p_metadata) is distinct from 'object' or octet_length(p_metadata::text)>4000 or requested_category is null
   or requested_category not in ('Tender NIT / Bid Document','Technical Specifications','BoQ / Price Schedule','Corrigendum',
    'Pre-Bid Representation','Submitted Bid Packet','Authorization / Certificates','Other') then
    raise exception 'Invalid tender attachment details' using errcode='22023';
 end if;
 if requested_category in ('BoQ / Price Schedule','Submitted Bid Packet') and not private.tender_has_access(p_org,actor,'tender.financial') then
   raise exception 'Tender commercial access required' using errcode='42501';
 end if;
 if replacement is not null and not exists(select 1 from private.tender_document_metadata
     where (organization_id,tender_id,file_id,category)=(p_org,p_tender,replacement,requested_category)) then
   raise exception 'Choose a document in the same category and tender' using errcode='22023';
 end if;
 perform 1 from private.tenders where (organization_id,id)=(p_org,p_tender) for update;
 perform pg_advisory_xact_lock(hashtextextended(actor::text||':'||p_key::text,0));
 request_hash:=encode(sha256(convert_to(jsonb_build_array(p_tender,file_name,p_mime,p_size,p_metadata)::text,'UTF8')),'hex');
 select * into previous from private.operation_receipts where (organization_id,actor_membership_id,operation_key)=(p_org,actor,p_key);
 if found then
  if previous.command_type<>'tender.document' or previous.request_hash<>request_hash then
    raise sqlstate 'PT409' using message='Request key already used';
  end if;
  return (previous.response_snapshot->>'id')::uuid;
 end if;
 perform pg_advisory_xact_lock(hashtext('avi-file-stage-quota'),hashtext(actor::text));
 if (select count(*) from private.file_upload_stages where (organization_id,uploader_membership_id)=(p_org,actor)
     and created_at>now()-interval '1 hour')>=20 then raise sqlstate 'PT429' using message='Attachment reservation limit reached'; end if;
 insert into private.file_upload_stages(organization_id,parent_resource_id,uploader_membership_id,original_name,purpose,declared_mime,declared_size_bytes,expires_at)
 values(p_org,p_tender,actor,file_name,'tender_document',p_mime,p_size,now()+interval '1 hour') returning id into ticket;
 insert into private.tender_document_metadata values(p_org,p_tender,ticket,private.tender_text(p_metadata->>'title',200),requested_category,
   private.tender_text(p_metadata->>'tag',80,false),private.tender_text(p_metadata->>'review_notes',1000,false),replacement);
 update private.tenders set version=version+1 where (organization_id,id)=(p_org,p_tender) returning version into version_value;
 insert into private.tender_events(organization_id,tender_id,tender_version,kind,actor,payload)
 values(p_org,p_tender,version_value,'document_metadata',actor,jsonb_build_object('category',requested_category,'file',ticket));
 insert into private.operation_receipts(organization_id,actor_membership_id,operation_key,command_type,request_hash,response_snapshot)
 values(p_org,actor,p_key,'tender.document',request_hash,jsonb_build_object('id',ticket));
 return ticket;
end $$;
create function public.reserve_tender_document(p_org uuid,p_tender uuid,p_key uuid,p_name text,p_mime text,p_size bigint,p_metadata jsonb)
returns uuid language sql set search_path=pg_catalog as $$select private.reserve_tender_document(p_org,p_tender,p_key,p_name,p_mime,p_size,p_metadata)$$;
revoke all on function private.reserve_tender_document(uuid,uuid,uuid,text,text,bigint,jsonb),
 public.reserve_tender_document(uuid,uuid,uuid,text,text,bigint,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.reserve_tender_document(uuid,uuid,uuid,text,text,bigint,jsonb),
 public.reserve_tender_document(uuid,uuid,uuid,text,text,bigint,jsonb) to authenticated;

create or replace function private.workspace_user_directory(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid:=private.staff_admin_actor(p_org,'staff.directory.read');
begin
  if actor is null or not private.workspace_is_admin(p_org,actor) then raise exception 'Administrator access required' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'name',p.display_name,'email',to_jsonb(u)->>'email',
    'designation',x.designation,'region',x.territory_region,'admin',private.workspace_is_admin(p_org,m.id),
    'tender_financials',private.tender_has_access(p_org,m.id,'tender.financial'),'modules',private.workspace_modules(p_org,m.id),'active',m.status='Active',
    'password_pending',coalesce(x.password_state<>'ready',false),'self',m.id=actor,
    'last_login',to_jsonb(u)->>'last_sign_in_at') order by p.display_name,m.id)
    from public.memberships m join public.profiles p on p.id=m.user_id join auth.users u on u.id=m.user_id
    left join private.workspace_staff_profiles x on (x.organization_id,x.membership_id)=(m.organization_id,m.id)
    where m.organization_id=p_org),'[]'::jsonb);
end
$$;

create or replace function private.read_sales_field_legacy(p_org uuid,p_kind text,p_offset int) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare
  actor uuid := private.staff_admin_actor(p_org,p_kind || '.read');
  allowed_parents text[];
begin
  if actor is null or p_kind not in ('site','contact','product','task','visit_plan','attendance_session','visit','equipment','quotation','financial_reference','demo','target')
    or coalesce(p_offset,-1) not between 0 and 100000 then
    raise exception 'Sales workspace access denied' using errcode='42501';
  end if;
  allowed_parents := case p_kind when 'site' then array['account']
    when 'contact' then array['account']
    when 'equipment' then array['site']
    when 'quotation' then array['opportunity']
    when 'financial_reference' then array['opportunity']
    when 'demo' then array['opportunity','account']
    when 'task' then array['lead','account','opportunity']
    when 'visit' then array['site']
    when 'visit_plan' then array['site'] else array[]::text[] end;
  return jsonb_build_object(
    'can_create', private.staff_admin_actor(p_org,p_kind || '.create')=actor,
    'can_update', private.staff_admin_actor(p_org,p_kind || '.update')=actor,
    'rows', coalesce((select jsonb_agg(row_data) from (
      select jsonb_build_object('id',f.id,'title',f.title,'status',f.status,'details',f.details,
        'planned_at',f.planned_at,'ended_at',f.ended_at,'parent_id',f.parent_id,'version',f.version,'created_at',f.created_at,'owned',f.owner_id=actor) row_data
      from private.sales_field_records f join public.resources r
        on (r.organization_id,r.id)=(f.organization_id,f.id)
      where f.organization_id=p_org and f.kind=p_kind and r.archived_at is null
        and (p_kind='product' or f.owner_id=actor or
          (p_kind in ('site','contact') and private.sales_field_visible_parent(p_org,f.parent_id,actor,allowed_parents)))
        and (f.parent_id is null or (p_kind='financial_reference'
           and exists(select 1 from private.tenders t where (t.organization_id,t.id)=(p_org,f.parent_id)
             and private.tender_can_view(p_org,t.id,actor) and private.tender_has_access(p_org,actor,'tender.financial')))
           or private.sales_field_visible_parent(p_org,f.parent_id,actor,allowed_parents))
      order by (f.status='Open') desc, f.created_at desc, f.id offset p_offset limit 26
    ) page),'[]'::jsonb),
    'parents', coalesce((select jsonb_agg(to_jsonb(parent)) from (
      select r.id, r.resource_type kind, coalesce(a.name,l.prospect_name,f.title,o.requirement_text, 'Opportunity ' || left(o.id::text,8)) title
      from public.resources r
      left join public.accounts a on (a.organization_id,a.id)=(r.organization_id,r.id)
      left join public.leads l on (l.organization_id,l.id)=(r.organization_id,r.id)
      left join public.opportunities o on (o.organization_id,o.id)=(r.organization_id,r.id)
      left join private.sales_field_records f on (f.organization_id,f.id)=(r.organization_id,r.id)
      where r.organization_id=p_org and r.resource_type=any(allowed_parents)
        and private.sales_field_visible_parent(p_org,r.id,actor,allowed_parents)
      order by 3, r.id limit 250
    ) parent),'[]'::jsonb)
  );
end
$$;
