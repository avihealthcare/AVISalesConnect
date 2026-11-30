-- Preserve historical scan decisions; record format validation as a separate outcome.
alter table private.file_upload_objects add column format_validated_at timestamptz,
  add constraint file_format_validation_state check (
    format_validated_at is null or (
      stored_at is not null and format_validated_at >= stored_at and verdict is null and scan_lease is null
    )
  );

alter table private.file_upload_stages drop constraint file_upload_stages_declared_mime_check,
  add constraint file_upload_stages_declared_mime_check check (
    declared_mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/apng', 'image/webp', 'image/gif', 'image/bmp', 'image/tiff', 'image/vnd.microsoft.icon', 'image/avif', 'image/heic', 'image/heif', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    or (purpose = 'tender_document' and declared_mime = 'application/zip')
  );

update storage.buckets set allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png', 'image/apng', 'image/webp', 'image/gif', 'image/bmp', 'image/tiff', 'image/vnd.microsoft.icon', 'image/avif', 'image/heic', 'image/heif', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'] where id = 'avi-file-quarantine';

create function private.attachment_format_allowed(file_name text, mime text)
returns boolean language sql immutable set search_path = pg_catalog as $$
  select exists (select 1 from (values
    ('pdf', 'application/pdf'),
    ('jpg', 'image/jpeg'),
    ('jpeg', 'image/jpeg'),
    ('jfif', 'image/jpeg'),
    ('png', 'image/png'),
    ('apng', 'image/apng'),
    ('webp', 'image/webp'),
    ('gif', 'image/gif'),
    ('bmp', 'image/bmp'),
    ('tif', 'image/tiff'),
    ('tiff', 'image/tiff'),
    ('ico', 'image/vnd.microsoft.icon'),
    ('avif', 'image/avif'),
    ('heic', 'image/heic'),
    ('heif', 'image/heif'),
    ('docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
    ('xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  ) as format(extension, media_type)
  where lower(substring(file_name from '[.]([a-zA-Z0-9]+)$')) = format.extension and mime = format.media_type)
$$;
revoke all on function private.attachment_format_allowed(text,text) from public, anon, authenticated, service_role;

create or replace function private.file_worker_lookup(p_user uuid, p_session uuid, p_stage uuid, p_download boolean)
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  stage private.file_upload_stages%rowtype := private.file_worker_stage(p_user, p_session, p_stage, p_download);
  object private.file_upload_objects%rowtype;
begin
  select * into object from private.file_upload_objects where stage_id = stage.id;
  if p_download and object.verdict is distinct from 'clean' and object.format_validated_at is null then
    raise exception 'File unavailable' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'path', stage.organization_id::text || '/' || stage.object_token::text,
    'name', stage.original_name, 'purpose', stage.purpose, 'mime', stage.declared_mime,
    'size', stage.declared_size_bytes, 'sha256', object.sha256
  );
end
$$;

create or replace function private.file_worker_transition(
  p_user uuid, p_session uuid, p_stage uuid, p_hash text, p_action text,
  p_lease uuid, p_verdict text, p_scanner text
) returns text language plpgsql security definer set search_path = pg_catalog as $$
declare
  stage private.file_upload_stages%rowtype := private.file_worker_stage(p_user, p_session, p_stage, false);
  object private.file_upload_objects%rowtype;
begin
  if p_hash is null or p_hash !~ '^[a-f0-9]{64}$'
     or p_action is null or p_action not in ('claim', 'stored', 'scan', 'verdict', 'validate') then
    raise exception 'Invalid file operation' using errcode = '22023';
  end if;
  select * into object from private.file_upload_objects where stage_id = stage.id;
  if not found then
    if p_action <> 'claim' then raise sqlstate 'PT409' using message = 'File is not reserved for these bytes'; end if;
    insert into private.file_upload_objects(stage_id, sha256) values (stage.id, p_hash);
    return 'claimed';
  end if;
  if object.sha256 <> p_hash then raise sqlstate 'PT409' using message = 'File is not reserved for these bytes'; end if;
  if object.verdict is not null then return object.verdict; end if;
  if object.format_validated_at is not null then return 'format_validated'; end if;

  case p_action
    when 'claim' then
      return case when object.stored_at is null then 'claimed' else 'stored' end;
    when 'stored' then
      if object.stored_at is null then
        if not exists (select 1 from storage.objects where bucket_id = 'avi-file-quarantine'
            and name = stage.organization_id::text || '/' || stage.object_token::text) then
          raise sqlstate 'PT409' using message = 'Quarantine object is unavailable';
        end if;
        update private.file_upload_objects set stored_at = now() where stage_id = stage.id;
        insert into private.audit_events (organization_id, actor_membership_id, resource_id, action, request_id)
        values (stage.organization_id, stage.uploader_membership_id, stage.parent_resource_id, 'file.stored', stage.id);
      end if;
      return 'stored';
    when 'validate' then
      if object.stored_at is null or not private.attachment_format_allowed(stage.original_name, stage.declared_mime) then
        raise sqlstate 'PT409' using message = 'File is not ready for format validation';
      end if;
      update private.file_upload_objects
      set format_validated_at = now(), scan_lease = null, scan_lease_until = null where stage_id = stage.id;
      insert into private.audit_events (organization_id, actor_membership_id, resource_id, action, request_id)
      values (stage.organization_id, stage.uploader_membership_id, stage.parent_resource_id, 'file.format.validated', stage.id);
      return 'format_validated';
    when 'scan' then
      if object.stored_at is null or p_lease is null then raise sqlstate 'PT409' using message = 'File is not ready to scan'; end if;
      if object.scan_lease_until > now() then return 'scanning'; end if;
      update private.file_upload_objects set scan_lease = p_lease, scan_lease_until = now() + interval '90 seconds'
      where stage_id = stage.id;
      return 'scan_acquired';
    when 'verdict' then
      if p_lease is null or object.scan_lease is distinct from p_lease or object.scan_lease_until <= now()
         or p_verdict is null or p_verdict not in ('clean', 'rejected')
         or coalesce(char_length(p_scanner), 0) not between 1 and 80 or p_scanner ~ '[[:cntrl:]]' then
        raise sqlstate 'PT409' using message = 'Scan verdict is unavailable';
      end if;
      update private.file_upload_objects
      set verdict = p_verdict, scanner_version = p_scanner, scanned_at = now(),
          scan_lease = null, scan_lease_until = null
      where stage_id = stage.id;
      insert into private.audit_events (organization_id, actor_membership_id, resource_id, action, request_id)
      values (stage.organization_id, stage.uploader_membership_id, stage.parent_resource_id, 'file.scan.' || p_verdict, stage.id);
      return p_verdict;
  end case;
end
$$;

create or replace function private.reserve_file_stage(
  p_org uuid, p_parent uuid, p_key uuid, p_name text,
  p_purpose text, p_mime text, p_size bigint
) returns uuid language plpgsql security definer set search_path = pg_catalog as $$
declare
  actor uuid;
  parent_type text;
  parent_owner uuid;
  display_name text := trim(p_name);
  request_hash text;
  prior private.operation_receipts%rowtype;
  stage_id uuid;
begin
  if p_org is null or p_parent is null or p_key is null
    or display_name is null or char_length(display_name) not between 1 and 255
    or display_name in ('.', '..') or display_name ~ '[[:cntrl:]/]'
    or strpos(display_name, chr(92)) > 0
    or p_purpose is null or p_purpose not in ('receipt', 'business_document')
    or not private.attachment_format_allowed(display_name, p_mime)
    or p_size is null or p_size not between 1 and
      (case when p_purpose = 'receipt' then 10485760 else 26214400 end)
  then
    raise exception 'Invalid file reservation' using errcode = '22023';
  end if;

  select id into actor from public.memberships
  where organization_id = p_org and user_id = auth.uid() and status = 'Active'
  for share;

  select r.resource_type,r.owner_membership_id into parent_type,parent_owner from public.resources r
  where r.organization_id=p_org and r.id=p_parent and r.archived_at is null
  for share;

  if not private.file_parent_allowed(p_org,p_parent,parent_type,parent_owner,actor,p_purpose,false)
    or (parent_type in ('tender','travel_request','expense_claim','contact') and not exists (
      select 1 from auth.sessions s
      where s.user_id=auth.uid() and s.id=nullif(auth.jwt()->>'session_id','')::uuid
        and (s.not_after is null or s.not_after>now())
    )) then
    raise exception 'File reservation access denied' using errcode='42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(actor::text || ':' || p_key::text, 0));
  request_hash := encode(sha256(convert_to(
    jsonb_build_array(p_parent, display_name, p_purpose, p_mime, p_size)::text, 'UTF8'
  )), 'hex');

  select r.* into prior from private.operation_receipts r
  where r.organization_id = p_org and r.actor_membership_id = actor and r.operation_key = p_key;
  if found then
    if prior.command_type <> 'file.stage' or prior.request_hash <> request_hash then
      raise sqlstate 'PT409' using message = 'Operation key is already in use';
    end if;
    return (prior.response_snapshot->>'id')::uuid;
  end if;

  -- Serialize distinct operation keys for the same membership before checking its quota.
  perform pg_advisory_xact_lock(hashtext('avi-file-stage-quota'), hashtext(actor::text));
  if (select count(*) from private.file_upload_stages
      where organization_id = p_org and uploader_membership_id = actor
        and created_at > now() - interval '1 hour') >= 20 then
    raise sqlstate 'PT429' using message = 'File reservation limit reached';
  end if;

  insert into private.file_upload_stages (
    organization_id, parent_resource_id, uploader_membership_id,
    original_name, purpose, declared_mime, declared_size_bytes, expires_at
  ) values (
    p_org, p_parent, actor, display_name, p_purpose, p_mime, p_size, now() + interval '1 hour'
  ) returning id into stage_id;

  insert into private.audit_events (organization_id, actor_membership_id, resource_id, action, request_id)
  values (p_org, actor, p_parent, 'file.stage', p_key);
  insert into private.operation_receipts (
    organization_id, actor_membership_id, operation_key, command_type, request_hash, response_snapshot
  ) values (p_org, actor, p_key, 'file.stage', request_hash, jsonb_build_object('id', stage_id));

  return stage_id;
end
$$;

create or replace function private.reserve_tender_document(p_org uuid,p_tender uuid,p_key uuid,p_name text,p_mime text,p_size bigint,p_metadata jsonb)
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
   or not private.attachment_format_allowed(file_name, p_mime)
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

create or replace function private.crm_record_files(p_org uuid,p_resource uuid,p_offset integer)
returns table (id uuid, file_name text, created_at timestamptz, status text)
language plpgsql stable security definer set search_path=pg_catalog as $$
declare
 stage_actor uuid := private.staff_admin_actor(p_org,'file.stage');
 download_actor uuid := private.staff_admin_actor(p_org,'file.download');
 actor uuid := coalesce(stage_actor,download_actor);
 kind text;
begin
 if actor is null or p_offset is null or p_offset < 0 or not exists (
    select 1 from auth.sessions s where s.id = nullif(auth.jwt()->>'session_id','')::uuid
     and s.user_id = auth.uid() and (s.not_after is null or s.not_after > now())
 ) then raise exception 'File list unavailable' using errcode='42501'; end if;
 select r.resource_type into kind from public.resources r
 where r.organization_id = p_org and r.id = p_resource and r.owner_membership_id = actor
   and r.archived_at is null and r.resource_type in ('account','lead','contact','visit');
 if kind is null or private.staff_admin_actor(p_org,kind || '.read') is distinct from actor
    or (kind='contact' and not private.contact_visible(p_org,actor,p_resource)) then
  raise exception 'File list unavailable' using errcode='42501';
 end if;

 return query
 select stage.id, stage.original_name, stage.created_at, case
  when (uploaded.verdict = 'clean' or uploaded.format_validated_at is not null) then 'Available'
  when uploaded.verdict = 'rejected' then 'Rejected'
  when stage.expires_at <= now() then 'Expired'
  when uploaded.stored_at is not null then 'Upload incomplete'
  else 'Pending upload'
 end
 from private.file_upload_stages stage
 left join private.file_upload_objects uploaded on uploaded.stage_id = stage.id
 where stage.organization_id = p_org and stage.parent_resource_id = p_resource and stage.purpose = 'business_document'
 and (((uploaded.verdict = 'clean' or uploaded.format_validated_at is not null) and download_actor is not null)
      or (not (coalesce(uploaded.verdict = 'clean', false) or uploaded.format_validated_at is not null) and stage_actor = stage.uploader_membership_id))
 order by stage.created_at desc, stage.id desc limit 26 offset p_offset;
end
$$;

create or replace function private.expense_document(p_org uuid,p_record uuid,p_stage uuid) returns text
language sql stable set search_path=pg_catalog as $$
  select f.sha256 from private.file_upload_stages s join private.file_upload_objects f on f.stage_id=s.id
  where s.organization_id=p_org and s.parent_resource_id=p_record and s.id=p_stage
    and s.purpose in ('receipt','business_document') and (f.verdict='clean' or f.format_validated_at is not null)
$$;

create or replace function private.read_expense_workspace(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare actor uuid := private.expense_actor(p_org);
begin
  if actor is null then raise exception 'Expense workspace access denied' using errcode='42501'; end if;
  return (
    select jsonb_build_object(
      'today',(now() at time zone o.timezone)::date,'currency',o.base_currency,
      'grade_directory',case when private.policy_settings_actor(p_org)=actor then coalesce((
        select jsonb_agg(jsonb_build_object('id',m.id,'name',p.display_name,'grade',g.grade) order by p.display_name,m.id)
          from public.memberships m join public.profiles p on p.id=m.user_id
          left join private.expense_staff_grades g on (g.organization_id,g.membership_id)=(m.organization_id,m.id)
          where m.organization_id=p_org and m.status='Active'
      ),'[]'::jsonb) end,
      'records',coalesce((select jsonb_agg(to_jsonb(record) order by record.updated_at desc,record.id)
        from (
          select r.id,r.kind,r.status,r.revision,r.version,r.owner_id,r.approver_id,r.manager_id,r.finance_id,
            r.routing_stage,r.draft,r.claimed,r.allowed,r.updated_at,p.display_name as owner_name,
            (select unused from private.expense_advance_totals(r.organization_id,case when r.kind='travel' then r.id
              else (r.draft->>'travel_id')::uuid end)) as unused_advance,
            paid.total as paid,case when r.status in ('Approved for Payment','Partly Reimbursed','Reimbursed') then
              r.allowed-paid.total else 0 end as outstanding,
            coalesce((select jsonb_agg(to_jsonb(s)-'organization_id' order by s.version desc)
              from private.expense_versions s where (s.organization_id,s.record_id)=(r.organization_id,r.id)), '[]'::jsonb) as versions,
            coalesce((select jsonb_agg(jsonb_build_object('id',l.line_id,'amount',l.amount) order by l.line_id)
              from private.expense_finance_lines l
              where (l.organization_id,l.record_id,l.version)=(r.organization_id,r.id,r.version)), '[]'::jsonb) as final_allowances,
            coalesce((select jsonb_agg(jsonb_build_object('action',a.action,'at',a.occurred_at,'version',a.redacted_details->'version',
                'reason',a.redacted_details->'reason') order by a.occurred_at desc)
              from private.audit_events a where (a.organization_id,a.resource_id)=(r.organization_id,r.id)
                and a.action in ('expense.approve','expense.return','expense.reject','expense.finance_approve',
                  'expense.submit','expense.reroute','expense.cancel','expense.advance','expense.reimburse','expense.reverse')), '[]'::jsonb) as decisions,
            coalesce((select jsonb_agg(to_jsonb(m)-'organization_id' order by m.created_at desc,m.id)
              from private.expense_movements m where (m.organization_id,m.record_id)=(r.organization_id,r.id)), '[]'::jsonb) as movements,
            coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'name',f.original_name,'purpose',f.purpose,
              'status',case when (obj.verdict='clean' or obj.format_validated_at is not null) then 'Available' when obj.verdict='rejected' then 'Rejected'
                when obj.stored_at is not null then 'Upload incomplete' else 'Pending upload' end) order by f.created_at desc)
               from private.file_upload_stages f left join private.file_upload_objects obj on obj.stage_id=f.id
               where (f.organization_id,f.parent_resource_id)=(r.organization_id,r.id)), '[]'::jsonb) as files
          from private.expense_records r join public.memberships m on (m.organization_id,m.id)=(r.organization_id,r.owner_id)
          left join public.profiles p on p.id=m.user_id
          cross join lateral (select private.expense_paid(r.organization_id,r.id) as total) paid
          where r.organization_id=p_org and actor in (r.owner_id,r.approver_id,r.manager_id,r.finance_id)
          order by r.updated_at desc,r.id limit 100
        ) record),'[]'::jsonb)
    ) from public.organizations o where o.id=p_org
  );
end
$$;

create or replace function private.tender_evidence(p_org uuid,p_id uuid,p_stage uuid) returns jsonb
language plpgsql stable set search_path=pg_catalog as $$
declare evidence jsonb;
begin
 select jsonb_build_object('id',s.id,'sha256',f.sha256,'file_name',s.original_name) into evidence
 from private.file_upload_stages s join private.file_upload_objects f on f.stage_id=s.id
 where s.id=p_stage and (s.organization_id,s.parent_resource_id)=(p_org,p_id)
   and s.purpose in ('business_document','tender_document') and (f.verdict='clean' or f.format_validated_at is not null)
   and (s.purpose='business_document' or private.tender_document_allowed(p_stage,p_org,p_id,private.tender_actor(p_org)));
 if evidence is null then raise exception 'Choose an authorized attachment from this tender' using errcode='22023'; end if;
 return evidence;
end $$;

create or replace function private.tender_readiness(p_org uuid,p_id uuid,p_day date) returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$
  select coalesce(jsonb_agg(to_jsonb(blockers) order by blockers.reason),'[]'::jsonb)
  from (
    select null::uuid as id,'Record a Go decision and reapprove it after any corrigendum' as reason
    from private.tenders t where t.organization_id=p_org and t.id=p_id and t.bid_decision<>'Go'
    union all
    select null,'Add at least one lot' where not exists (
      select 1 from private.tender_lots l where l.organization_id=p_org and l.tender_id=p_id
    )
    union all
    select l.id,'Enter an offered model, quantity and reviewed compliance for lot '||l.lot_number
    from private.tender_lots l
    where l.organization_id=p_org and l.tender_id=p_id
      and (l.offered_model is null or l.offered_quantity is null or not exists (
        select 1 from private.tender_checklist c where c.organization_id=p_org and c.tender_id=p_id and c.lot_id=l.id and c.kind='compliance'
      ))
    union all
    select c.id,case when c.valid_until<p_day then 'Evidence expired for ' else 'Review required for ' end||c.title
    from private.tender_checklist c
    left join private.file_upload_objects f on f.stage_id=c.evidence_id
    where c.organization_id=p_org and c.tender_id=p_id and c.mandatory
      and (c.reviewed_by is null or (c.waiver_policy is null and (
        not (coalesce(f.verdict = 'clean', false) or f.format_validated_at is not null) or c.valid_until<p_day
      )))
  ) blockers
$$;

create or replace function private.tender_command_legacy(
  p_organization_id uuid,p_action text,p_payload jsonb,p_request_key uuid,p_tender_id uuid,p_expected_version integer
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
  org uuid := p_organization_id;
  actor uuid := private.tender_actor(org);
  target uuid := p_tender_id;
  tender private.tenders%rowtype;
  lot private.tender_lots%rowtype;
  item private.tender_checklist%rowtype;
  receipt private.operation_receipts%rowtype;
  owner uuid;
  input_hash text;
  output jsonb;
  event_payload jsonb;
  policy uuid;
  stage uuid;
  selected_lot uuid;
  term_zone text;
  deadline_at timestamptz;
  actual_at timestamptz;
  reason text;
  decision text;
  amount numeric;
  quantity numeric;
  rank integer;
  local_day date;
  config_timezone text;
  milestone_kind text;
  evidence jsonb;
  can_edit boolean;
  allowed_keys text[];
begin
  if actor is null then raise exception 'Tender access denied' using errcode='42501'; end if;
  -- Serialize against session removal and membership deactivation as well as concurrent tender commands.
  perform 1 from auth.sessions s where s.id=nullif(auth.jwt()->>'session_id','')::uuid and s.user_id=auth.uid()
    and (s.not_after is null or s.not_after>now()) for share;
  if not found then raise exception 'Tender access denied' using errcode='42501'; end if;
  perform 1 from public.memberships m where m.organization_id=org and m.id=actor and m.status='Active' for share;
  if not found then raise exception 'Tender access denied' using errcode='42501'; end if;

  allowed_keys := case p_action
    when 'register' then array['authority','portal','reference','portal_url','estimate','fees','geography','procurement_sites','deadline','timezone','published_at','owner']
    when 'add_lot' then array['number','description']
    when 'offer_lot' then array['lot','model','quantity']
    when 'add_checklist' then array['lot','title','kind','mandatory','nonwaivable']
    when 'attach_checklist' then array['item','file','valid_until','deviation']
    when 'review_checklist' then array['item','reason']
    when 'waive_checklist' then array['item','reason']
    when 'bid_decision' then array['decision','reason']
    when 'corrigendum' then array['deadline','timezone','reason','file']
    when 'milestone' then array['kind','instant','reason','file']
    when 'record_submission' then array['submitted_at','submitted_by','acknowledgement','file','late_reason']
    when 'submission_addendum' then array['reason','file']
    when 'evaluate_lot' then array['lot','state','rank','reason']
    when 'award_lot' then array['lot','contract','customer','quantity','value','awarded_at','file']
    when 'cancel' then array['reason','file']
    when 'security_add' then array['kind','lot','instrument','amount','issuer','reference','issued_on','expires_on','follow_up','file']
    when 'security_step' then array['security','state','occurred_on','reference','reason','file','follow_up']
    when 'security_extend' then array['security','expires_on','reason','file']
    when 'execution_entry' then array['lot','kind','quantity','happened_at','reference','file']
    when 'invoice_add' then array['lot','reference','due_on','amount','follow_up','file']
    when 'invoice_follow_up' then array['invoice','received','happened_at','reference','reason','follow_up','file']
    when 'prebid_add' then array['issue','change','responsible']
    when 'prebid_submit' then array['query','happened_at','reference','file']
    when 'prebid_reply' then array['query','happened_at','response','file']
    when 'observe_competitor' then array['competitor','observation','source','observed_on','confidence']
    when 'close' then array['reason']
    when 'reopen' then array['reason']
  end;
  if allowed_keys is null or p_request_key is null or jsonb_typeof(p_payload) is distinct from 'object'
    or octet_length(p_payload::text)>32000 or p_payload-allowed_keys<>'{}'::jsonb then
    raise exception 'Invalid tender command or inputs' using errcode='22023';
  end if;

  if p_action='register' then
    if p_tender_id is not null or p_expected_version is not null or not private.tender_has_access(org,actor,'tender.edit') then
      raise exception 'Tender registration access denied' using errcode='42501';
    end if;
  else
    if p_expected_version is null or not private.tender_can_view(org,target,actor) then
      raise exception 'Tender access denied' using errcode='42501';
    end if;
    select * into tender from private.tenders t where t.organization_id=org and t.id=target for update;
    select r.owner_membership_id into owner from public.resources r where r.organization_id=org and r.id=target and r.archived_at is null;
    if owner is null or not private.tender_can_view(org,target,actor) then raise exception 'Tender access denied' using errcode='42501'; end if;
    can_edit := owner=actor and private.tender_has_access(org,actor,'tender.edit');
    if p_action in ('bid_decision','review_checklist','waive_checklist','record_submission','reopen') then
      policy := private.tender_policy(org,owner,actor,case p_action when 'waive_checklist' then 'waiver'
        when 'record_submission' then 'submission' else 'bid' end,tender.estimate);
      if policy is null then
        raise exception 'An independent reviewer with a current tender approval route and sufficient authority is required' using errcode='42501';
      end if;
    elsif not can_edit then
      raise exception 'Only the tender owner with editing access may perform this action' using errcode='42501';
    end if;
  end if;

  input_hash := encode(sha256(convert_to(jsonb_build_array(p_action,p_tender_id,p_expected_version,p_payload)::text,'UTF8')),'hex');
  perform pg_advisory_xact_lock(hashtextextended('tender-operation:'||org::text||':'||actor::text||':'||p_request_key::text,0));
  select * into receipt from private.operation_receipts r where r.organization_id=org
    and r.actor_membership_id=actor and r.operation_key=p_request_key;
  if found then
    if receipt.command_type<>'tender.'||p_action or receipt.request_hash<>input_hash then
      raise sqlstate 'PT409' using message='Request key was already used for a different operation';
    end if;
    return receipt.response_snapshot;
  end if;
  if p_action<>'register' and tender.version<>p_expected_version then
    raise sqlstate 'PT409' using message='Tender changed. Reload it and review your action.';
  end if;

  select o.timezone into config_timezone from public.organizations o where o.id=org;
  if p_action in ('register','corrigendum') then
    term_zone := private.tender_text(p_payload->>'timezone',100);
    if not exists (select 1 from pg_timezone_names where name=term_zone) then
      raise exception 'Choose a valid named timezone' using errcode='22023';
    end if;
    deadline_at := private.tender_time(p_payload->>'deadline');
    if left(p_payload->>'deadline',16) <> to_char(deadline_at at time zone term_zone,'YYYY-MM-DD"T"HH24:MI') then
      raise exception 'Deadline offset does not match the named timezone' using errcode='22023';
    end if;
  end if;
  if p_action in ('add_lot','offer_lot','add_checklist','attach_checklist','review_checklist','waive_checklist','corrigendum','milestone','bid_decision')
    and tender.lifecycle not in ('Identified','Preparing') then
    raise exception 'The tender preparation record is locked in its current stage' using errcode='22023';
  end if;
  if p_action in ('offer_lot','attach_checklist','review_checklist','waive_checklist')
    and tender.lifecycle is distinct from 'Preparing' then
    raise exception 'Record a Go decision before preparing the bid' using errcode='22023';
  end if;

  case p_action
  when 'register' then
    target := gen_random_uuid();
    owner := coalesce(nullif(p_payload->>'owner','')::uuid,actor);
    if owner<>actor and not private.tender_has_access(org,actor,'tender.read_all') then
      raise exception 'Tender owner assignment denied' using errcode='42501';
    end if;
    if not exists (select 1 from public.memberships m where m.organization_id=org and m.id=owner
      and m.status='Active' and private.tender_has_access(org,owner,'tender.edit') and private.tender_has_access(org,owner,'tender.read')) then
      raise exception 'Choose an active owner with tender access' using errcode='22023';
    end if;
    if p_payload->>'published_at' is not null then
      actual_at := private.tender_time(p_payload->>'published_at');
      if actual_at>deadline_at then raise exception 'Publication must precede the tender deadline' using errcode='22023'; end if;
    end if;
    insert into public.resources(id,organization_id,resource_type,owner_membership_id) values(target,org,'tender',owner);
    insert into private.tenders(id,organization_id,authority,portal,reference,portal_url,currency,estimate,fees,geography,procurement_sites,deadline,source_timezone)
    select target,org,private.tender_text(p_payload->>'authority',250),private.tender_text(p_payload->>'portal',120),
      private.tender_text(p_payload->>'reference',160),private.tender_text(p_payload->>'portal_url',2000,false),
      o.base_currency,private.tender_amount(p_payload->>'estimate',2),private.tender_amount(p_payload->>'fees',2),
      private.tender_text(p_payload->>'geography',150,false),private.tender_text(p_payload->>'procurement_sites',1000,false),deadline_at,term_zone
    from public.organizations o where o.id=org returning * into tender;
    perform private.tender_reschedule(org,target,tender.bid_term_revision,deadline_at);
    event_payload := jsonb_build_object('deadline',deadline_at,'timezone',term_zone,'published_at',actual_at,'owner',owner);
  when 'add_lot' then
    if tender.lifecycle='Preparing' then raise exception 'Record the lot before the Go decision, or request an authorized reopening' using errcode='22023'; end if;
    insert into private.tender_lots(organization_id,tender_id,lot_number,description)
    values (org,target,private.tender_text(p_payload->>'number',80),private.tender_text(p_payload->>'description',500))
    returning * into lot;
    event_payload := to_jsonb(lot) - array['organization_id','tender_id'];
  when 'offer_lot' then
    selected_lot := (p_payload->>'lot')::uuid;
    quantity := private.tender_amount(p_payload->>'quantity',3);
    if quantity is null or quantity<=0 then raise exception 'Enter a positive offered quantity' using errcode='22023'; end if;
    update private.tender_lots set offered_model=private.tender_text(p_payload->>'model',160),offered_quantity=quantity
    where organization_id=org and tender_id=target and id=selected_lot returning * into lot;
    if not found then raise exception 'Lot unavailable' using errcode='22023'; end if;
    update private.tender_checklist set reviewed_by=null,reviewed_at=null,waiver_policy=null,waiver_reason=null
    where organization_id=org and tender_id=target and lot_id=selected_lot;
    event_payload := to_jsonb(lot) - array['organization_id','tender_id'];
  when 'add_checklist' then
    selected_lot := nullif(p_payload->>'lot','')::uuid;
    if jsonb_typeof(p_payload->'mandatory') is distinct from 'boolean'
      or jsonb_typeof(p_payload->'nonwaivable') is distinct from 'boolean' then
      raise exception 'Mark whether this checklist item is mandatory and waivable' using errcode='22023';
    end if;
    insert into private.tender_checklist(organization_id,tender_id,lot_id,title,kind,mandatory,nonwaivable)
    values(org,target,selected_lot,private.tender_text(p_payload->>'title',300),p_payload->>'kind',
      (p_payload->>'mandatory')::boolean,(p_payload->>'nonwaivable')::boolean) returning * into item;
    event_payload := to_jsonb(item) - array['organization_id','tender_id'];
  when 'attach_checklist' then
    stage := (p_payload->>'file')::uuid;
    evidence := private.tender_evidence(org,target,stage);
    if p_payload->>'valid_until' is not null and p_payload->>'valid_until' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'Enter a valid expiry date' using errcode='22023';
    end if;
    update private.tender_checklist set evidence_id=stage,valid_until=(p_payload->>'valid_until')::date,
      deviation=private.tender_text(p_payload->>'deviation',2000,false),prepared_by=actor,
      reviewed_by=null,reviewed_at=null,waiver_policy=null,waiver_reason=null
    where organization_id=org and tender_id=target and id=(p_payload->>'item')::uuid returning * into item;
    if not found then raise exception 'Checklist item unavailable' using errcode='22023'; end if;
    event_payload := (to_jsonb(item) - array['organization_id','tender_id']) || jsonb_build_object('evidence',evidence);
  when 'review_checklist','waive_checklist' then
    select * into item from private.tender_checklist where organization_id=org and tender_id=target and id=(p_payload->>'item')::uuid;
    if not found or item.prepared_by=actor then raise exception 'Checklist item unavailable for independent review' using errcode='42501'; end if;
    reason := private.tender_text(p_payload->>'reason',1000,p_action='waive_checklist' or item.deviation is not null);
    if p_action='review_checklist' then
      evidence := private.tender_evidence(org,target,item.evidence_id);
      if item.valid_until < (now() at time zone tender.source_timezone)::date then
        raise exception 'Replace the expired evidence before review' using errcode='22023';
      end if;
      if item.kind='compliance' and not exists (select 1 from private.tender_lots l where l.id=item.lot_id and l.offered_model is not null) then
        raise exception 'Record the offered model before reviewing compliance' using errcode='22023';
      end if;
    elsif item.nonwaivable then
      raise exception 'This requirement is non-waivable' using errcode='22023';
    end if;
    update private.tender_checklist set reviewed_by=actor,reviewed_at=now(),
      waiver_policy=case when p_action='waive_checklist' then policy end,
      waiver_reason=case when p_action='waive_checklist' then reason end
    where id=item.id;
    event_payload := jsonb_build_object('item',item.id,'policy',policy,'reason',reason,'evidence',evidence);
  when 'bid_decision' then
    decision := p_payload->>'decision';
    reason := private.tender_text(p_payload->>'reason',1000);
    if decision is null or decision not in ('Go','No Go') then raise exception 'Choose Go or No Go' using errcode='22023'; end if;
    if tender.bid_decision <> 'Pending' then raise exception 'Reopen the decision before reviewing it again' using errcode='22023'; end if;
    if decision='Go' and not exists(select 1 from private.tender_lots l where l.organization_id=org and l.tender_id=target) then
      raise exception 'Record the bidding lots before the Go decision' using errcode='22023';
    end if;
    update private.tenders set bid_decision=decision,bid_approval_version=policy,lifecycle=case when decision='Go' then 'Preparing' else 'Identified' end
    where id=target;
    if decision='No Go' then perform private.tender_reschedule(org,target,tender.bid_term_revision,null); end if;
    event_payload := jsonb_build_object('decision',decision,'reason',reason,'policy',policy,'term_revision',tender.bid_term_revision,
      'reviewed_plan_sha256',encode(sha256(convert_to(jsonb_build_array(tender.authority,tender.portal,tender.reference,tender.estimate,tender.deadline,
        (select jsonb_agg(jsonb_build_array(l.lot_number,l.description) order by l.id) from private.tender_lots l where l.tender_id=target))::text,'UTF8')),'hex'));
  when 'corrigendum' then
    reason := private.tender_text(p_payload->>'reason',1000);
    evidence := private.tender_evidence(org,target,(p_payload->>'file')::uuid);
    update private.tenders set deadline=deadline_at,source_timezone=term_zone,bid_decision='Pending',
      lifecycle='Identified',bid_approval_version=null,bid_term_revision=bid_term_revision+1 where id=target;
    update private.tender_checklist set reviewed_by=null,reviewed_at=null,waiver_policy=null,waiver_reason=null
    where organization_id=org and tender_id=target;
    perform private.tender_reschedule(org,target,tender.bid_term_revision+1,deadline_at);
    event_payload := jsonb_build_object('from_deadline',tender.deadline,'from_timezone',tender.source_timezone,'deadline',deadline_at,
      'timezone',term_zone,'reason',reason,'evidence',evidence,'term_revision',tender.bid_term_revision+1);
  when 'milestone' then
    milestone_kind := p_payload->>'kind';
    if milestone_kind is null or milestone_kind not in ('Publication','Pre-bid','Clarification','Opening') then
      raise exception 'Choose a tender milestone' using errcode='22023';
    end if;
    actual_at := private.tender_time(p_payload->>'instant');
    reason := private.tender_text(p_payload->>'reason',1000,true);
    if exists(select 1 from private.tender_events e where e.organization_id=org and e.tender_id=target
      and (e.kind='milestone' and e.payload->>'kind'=milestone_kind
        or e.kind='register' and milestone_kind='Publication' and e.payload->>'published_at' is not null))
      or p_payload->>'file' is not null then
      evidence := private.tender_evidence(org,target,(p_payload->>'file')::uuid);
      update private.tenders set bid_decision='Pending',lifecycle='Identified',bid_approval_version=null,
        bid_term_revision=bid_term_revision+1 where id=target;
      update private.tender_checklist set reviewed_by=null,reviewed_at=null,waiver_policy=null,waiver_reason=null
      where organization_id=org and tender_id=target;
      perform private.tender_reschedule(org,target,tender.bid_term_revision+1,tender.deadline);
    end if;
    if milestone_kind='Opening' and actual_at<tender.deadline or milestone_kind<>'Opening' and actual_at>tender.deadline then
      raise exception 'Milestone date is incompatible with the deadline' using errcode='22023';
    end if;
    event_payload := jsonb_build_object('kind',milestone_kind,'instant',actual_at,'timezone',tender.source_timezone,'reason',reason,'evidence',evidence);
  when 'record_submission' then
    actual_at := private.tender_time(p_payload->>'submitted_at');
    local_day := (greatest(now(),actual_at) at time zone tender.source_timezone)::date;
    if tender.lifecycle <> 'Preparing' or tender.bid_decision <> 'Go'
      or actual_at>now() or actual_at<tender.created_at
      or private.tender_readiness(org,target,local_day)<>'[]'::jsonb then
      raise exception 'Submission requires Go, current reviewed evidence and a valid actual submission time' using errcode='22023';
    end if;
    reason := private.tender_text(p_payload->>'late_reason',1000,actual_at>tender.deadline);
    decision := private.tender_text(p_payload->>'acknowledgement',250,p_payload->>'file' is null);
    if actual_at>tender.deadline or p_payload->>'file' is not null then
      evidence := private.tender_evidence(org,target,(p_payload->>'file')::uuid);
    end if;
    event_payload := jsonb_build_object('submitted_at',actual_at,'submitted_by',private.tender_text(p_payload->>'submitted_by',250),'recorded_by',actor,
      'policy',policy,'bid_policy',tender.bid_approval_version,'deadline',tender.deadline,'timezone',tender.source_timezone,
      'term_revision',tender.bid_term_revision,'acknowledgement',decision,'evidence',evidence,'late',actual_at>tender.deadline,'late_reason',reason,
      'lots',(select jsonb_agg(to_jsonb(l)-array['organization_id','tender_id'] order by l.id)
        from private.tender_lots l where l.organization_id=org and l.tender_id=target),
      'checklist',(select coalesce(jsonb_agg((to_jsonb(c)-array['organization_id','tender_id'])||jsonb_build_object('sha256',f.sha256)
        order by c.id),'[]'::jsonb) from private.tender_checklist c
        left join private.file_upload_objects f on f.stage_id=c.evidence_id and (f.verdict='clean' or f.format_validated_at is not null)
        where c.organization_id=org and c.tender_id=target));
    event_payload := event_payload||jsonb_build_object('snapshot_sha256',encode(sha256(convert_to(event_payload::text,'UTF8')),'hex'));
    update private.tenders set lifecycle='Submitted' where id=target;
    perform private.tender_reschedule(org,target,tender.bid_term_revision,null);
  when 'submission_addendum' then
    if not exists(select 1 from private.tender_events e where e.tender_id=target and e.kind='record_submission') then
      raise exception 'A recorded submission is required before an addendum' using errcode='22023';
    end if;
    evidence := private.tender_evidence(org,target,(p_payload->>'file')::uuid);
    event_payload := jsonb_build_object('reason',private.tender_text(p_payload->>'reason',1000),'evidence',evidence);
  when 'evaluate_lot','award_lot' then
    if tender.lifecycle not in ('Submitted','Under Evaluation') then
      raise exception 'Record the submission before assessing lots' using errcode='22023';
    end if;
    select * into lot from private.tender_lots l where l.organization_id=org and l.tender_id=target and l.id=(p_payload->>'lot')::uuid;
    if not found or lot.evaluation in ('Awarded','Lost','Technical Rejected') then
      raise exception 'This lot has no open evaluation' using errcode='22023';
    end if;
    if p_action='evaluate_lot' then
      decision := p_payload->>'state';
      rank := (p_payload->>'rank')::integer;
      if decision is null or decision not in ('Technical Pending','Technical Qualified','Technical Rejected','Financial Opened','Lost')
        or (decision='Financial Opened' and lot.evaluation not in ('Technical Qualified','Financial Opened'))
        or (lot.evaluation='Financial Opened' and decision not in ('Financial Opened','Lost'))
        or (lot.evaluation='Technical Qualified' and decision='Technical Pending')
        or (rank is not null and decision<>'Financial Opened') then
        raise exception 'Choose a valid lot evaluation transition' using errcode='22023';
      end if;
      event_payload := jsonb_build_object('lot',lot.id,'from',lot.evaluation,'state',decision,'rank',rank,
        'reason',private.tender_text(p_payload->>'reason',1000,true));
      update private.tender_lots set evaluation=decision,observed_rank=coalesce(rank,observed_rank) where id=lot.id;
    else
      quantity := private.tender_amount(p_payload->>'quantity',3);
      amount := private.tender_amount(p_payload->>'value',2);
      actual_at := private.tender_time(p_payload->>'awarded_at');
      if lot.evaluation<>'Financial Opened' or quantity is null or quantity<=0 or quantity>lot.offered_quantity
        or amount is null or actual_at>now() or actual_at<(select (e.payload->>'submitted_at')::timestamptz
          from private.tender_events e where e.tender_id=target and e.kind='record_submission') then
        raise exception 'Open financial evaluation and enter an evidenced award within the offered quantity' using errcode='22023';
      end if;
      evidence := private.tender_evidence(org,target,(p_payload->>'file')::uuid);
      event_payload := jsonb_build_object('lot',lot.id,'customer',private.tender_text(p_payload->>'customer',250),
        'contract',private.tender_text(p_payload->>'contract',250),'quantity',quantity::text,'value',amount::text,
        'currency',tender.currency,'awarded_at',actual_at,'evidence',evidence);
      update private.tender_lots set evaluation='Awarded' where id=lot.id;
    end if;
    update private.tenders set lifecycle='Under Evaluation' where id=target;
  when 'cancel','close','reopen' then
    reason := private.tender_text(p_payload->>'reason',1000);
    if p_action='cancel' and tender.lifecycle in ('Identified','Preparing') then
      if p_payload->>'file' is not null then evidence := private.tender_evidence(org,target,(p_payload->>'file')::uuid); end if;
      decision := 'Cancelled';
    elsif p_action='close' and tender.lifecycle in ('Submitted','Under Evaluation') and not exists (
      select 1 from private.tender_lots l where l.tender_id=target and l.evaluation not in ('Awarded','Lost','Technical Rejected')
    ) then
      decision := 'Closed';
    elsif p_action='reopen' and (tender.lifecycle='Cancelled' or tender.lifecycle='Preparing'
      or (tender.lifecycle='Identified' and tender.bid_decision='No Go')) then
      decision := 'Identified';
      update private.tenders set bid_decision='Pending',bid_approval_version=null,bid_term_revision=bid_term_revision+1 where id=target;
      update private.tender_checklist set reviewed_by=null,reviewed_at=null,waiver_policy=null,waiver_reason=null
      where organization_id=org and tender_id=target;
    else
      raise exception 'Choose an available lifecycle action. Resolve every lot before closure.' using errcode='22023';
    end if;
    update private.tenders set lifecycle=decision where id=target;
    perform private.tender_reschedule(org,target,tender.bid_term_revision+case when p_action='reopen' then 1 else 0 end,
      case when p_action='reopen' then tender.deadline end);
    event_payload := jsonb_build_object('from',tender.lifecycle,'state',decision,'reason',reason,'policy',policy,'evidence',evidence);
  else
    event_payload := private.tender_execution_command(org,target,p_action,p_payload);
  end case;

  if p_action<>'register' then update private.tenders set version=version+1 where id=target returning * into tender; end if;
  insert into private.tender_events(organization_id,tender_id,tender_version,kind,actor,payload)
  values(org,target,tender.version,p_action,actor,event_payload);
  output := jsonb_build_object('id',target,'version',tender.version);
  insert into private.audit_events(organization_id,actor_membership_id,resource_id,action,request_id,redacted_details)
  values(org,actor,target,'tender.'||p_action,p_request_key,jsonb_build_object('version',tender.version,'policy_id',policy));
  insert into private.operation_receipts(organization_id,actor_membership_id,operation_key,command_type,request_hash,response_snapshot)
  values(org,actor,p_request_key,'tender.'||p_action,input_hash,output);
  return output;
end
$$;

create or replace function private.tender_workspace(p_organization_id uuid,p_tender_id uuid)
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
     when (f.verdict='clean' or f.format_validated_at is not null) then 'Available' when f.verdict='rejected' then 'Rejected'
     when s.expires_at<=now() then 'Expired' when f.stored_at is not null then 'Upload incomplete' else 'Pending upload' end)
   order by s.created_at desc),'[]') into visible_files
 from private.file_upload_stages s left join private.file_upload_objects f on f.stage_id=s.id
 left join private.tender_document_metadata d on (d.organization_id,d.tender_id,d.file_id)=(org,target,s.id)
 where (s.organization_id,s.parent_resource_id)=(org,target)
   and s.purpose in ('business_document','tender_document') and ((f.verdict='clean' or f.format_validated_at is not null) or s.uploader_membership_id=actor)
   and (private.tender_document_allowed(s.id,org,target,actor) or d.file_id is null and s.uploader_membership_id=actor and not (coalesce(f.verdict = 'clean', false) or f.format_validated_at is not null));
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
   where (a.organization_id,a.resource_id)=(org,target) and a.action in ('file.stored','file.format.validated','file.scan.clean','file.scan.rejected')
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

create or replace function private.tender_workspace_legacy(p_organization_id uuid,p_tender_id uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare
  org uuid := p_organization_id;
  actor uuid := private.tender_actor(org);
  target uuid := p_tender_id;
  tender private.tenders%rowtype;
  owner uuid;
  can_register boolean;
  can_assign boolean;
begin
  if actor is null then raise exception 'Tender access denied' using errcode='42501'; end if;
  can_register := private.tender_has_access(org,actor,'tender.edit');
  can_assign := can_register and private.tender_has_access(org,actor,'tender.read_all');
  if target is null then
    return jsonb_build_object(
      'can_register',can_register,
      'owners',case when can_assign then (select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',p.display_name) order by p.display_name,m.id),'[]'::jsonb)
        from public.memberships m join public.profiles p on p.id=m.user_id
        where m.organization_id=org and m.status='Active' and private.tender_has_access(org,m.id,'tender.edit') and private.tender_has_access(org,m.id,'tender.read'))
        else '[]'::jsonb end,
      'records', (select coalesce(jsonb_agg(to_jsonb(registry) order by registry.deadline,registry.id),'[]'::jsonb)
        from (select t.id,t.authority,t.portal,t.reference,t.lifecycle,t.bid_decision,t.deadline,t.source_timezone,t.geography,
          t.estimate::text,t.currency,profile.display_name as owner_name,
          (select count(*) from private.tender_checklist c where c.organization_id=org and c.tender_id=t.id and c.mandatory) as required_items,
          (select count(*) from private.tender_checklist c where c.organization_id=org and c.tender_id=t.id and c.mandatory
            and c.reviewed_by is not null and (c.valid_until is null or c.valid_until>=(now() at time zone t.source_timezone)::date or c.waiver_policy is not null)) as reviewed_items
          from private.tenders t join public.resources r on (r.organization_id,r.id)=(t.organization_id,t.id)
          join public.memberships m on (m.organization_id,m.id)=(r.organization_id,r.owner_membership_id)
          join public.profiles profile on profile.id=m.user_id
          where t.organization_id=org and private.tender_can_view(org,t.id,actor)) registry)
    );
  end if;
  if not private.tender_can_view(org,target,actor) then raise exception 'Tender access denied' using errcode='42501'; end if;
  select * into tender from private.tenders t where t.organization_id=org and t.id=target;
  select r.owner_membership_id into owner from public.resources r where r.organization_id=org and r.id=target;
  return jsonb_build_object(
    'record', (to_jsonb(tender)-array['organization_id','bid_approval_version'])||jsonb_build_object(
      'estimate',tender.estimate::text,'fees',tender.fees::text,'owner',owner,
      'owner_name',(select p.display_name from public.memberships m join public.profiles p on p.id=m.user_id where m.id=owner and m.organization_id=org)),
    'can_edit',owner=actor and can_register,
    'can_review',private.tender_policy(org,owner,actor,'bid',tender.estimate) is not null,
    'can_waive',private.tender_policy(org,owner,actor,'waiver',tender.estimate) is not null,
    'can_submit',private.tender_policy(org,owner,actor,'submission',tender.estimate) is not null,
    'lots',(select coalesce(jsonb_agg((to_jsonb(l)-array['organization_id','tender_id'])||jsonb_build_object('offered_quantity',l.offered_quantity::text)
      order by l.lot_number),'[]'::jsonb) from private.tender_lots l where l.organization_id=org and l.tender_id=target),
    'checklist',(select coalesce(jsonb_agg(to_jsonb(c)-array['organization_id','tender_id'] order by c.title,c.id),'[]'::jsonb)
      from private.tender_checklist c where c.organization_id=org and c.tender_id=target),
    'events',(select coalesce(jsonb_agg(history.item order by history.version desc),'[]'::jsonb)
      from (select (to_jsonb(e)-array['organization_id','tender_id','actor'])||jsonb_build_object('actor_name',p.display_name) as item,
        e.tender_version as version from private.tender_events e join public.memberships m on (m.organization_id,m.id)=(e.organization_id,e.actor)
        join public.profiles p on p.id=m.user_id where e.organization_id=org and e.tender_id=target
        order by e.tender_version desc) history),
    'reminders',(select coalesce(jsonb_agg(jsonb_build_object('days_before',r.days_before,'due_at',r.due_at) order by r.due_at),'[]'::jsonb)
      from private.tender_reminders r where r.organization_id=org and r.tender_id=target and r.cancelled_at is null),
    'readiness',private.tender_readiness(org,target,(now() at time zone tender.source_timezone)::date),
    'tracking',private.tender_execution_workspace(org,target,(now() at time zone tender.source_timezone)::date),
    'files',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.original_name,'status',case
      when (f.verdict='clean' or f.format_validated_at is not null) then 'Available' when f.verdict='rejected' then 'Rejected'
      when s.expires_at<=now() then 'Expired' when f.stored_at is not null then 'Upload incomplete' else 'Pending upload' end)
      order by s.created_at desc,s.id),'[]'::jsonb)
      from private.file_upload_stages s left join private.file_upload_objects f on f.stage_id=s.id
      where s.organization_id=org and s.parent_resource_id=target and s.purpose='business_document'
        and ((f.verdict='clean' or f.format_validated_at is not null) or s.uploader_membership_id=actor))
  );
end
$$;
