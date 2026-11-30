-- Receipts use the existing private reservation and scan pipeline. Other file purposes keep their rules.
do $$
declare mime_constraint text;
begin
  select conname into strict mime_constraint
    from pg_constraint
    where conrelid = 'private.file_upload_stages'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) like '%declared_mime%';
  execute format('alter table private.file_upload_stages drop constraint %I', mime_constraint);
end
$$;

alter table private.file_upload_stages
  add constraint file_upload_stages_declared_mime_check check (
    declared_mime in ('application/pdf', 'image/jpeg', 'image/png')
    or (purpose = 'receipt' and declared_mime = 'image/webp')
    or (purpose = 'tender_document' and declared_mime in (
      'application/zip',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    ))
  );

update storage.buckets
set allowed_mime_types = array_append(allowed_mime_types, 'image/webp')
where id = 'avi-file-quarantine' and not ('image/webp' = any(allowed_mime_types));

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
    or p_mime is null or not (
      p_mime in ('application/pdf', 'image/jpeg', 'image/png') or (p_mime = 'image/webp' and p_purpose = 'receipt')
    )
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
