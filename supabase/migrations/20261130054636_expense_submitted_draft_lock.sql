-- A frozen claim remains locked even while it is waiting for an approver.
create function private.expense_guard_submitted_draft() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  if new.draft is distinct from old.draft
     and old.status not in ('Draft','Returned')
     and not (old.kind='travel' and old.status='Approved' and new.status='Draft') then
    raise exception 'Only a draft or returned record can be edited' using errcode='22023';
  end if;
  return new;
end
$$;
revoke all on function private.expense_guard_submitted_draft() from public,anon,authenticated,service_role;
create trigger expense_submitted_draft_lock before update of draft on private.expense_records
  for each row execute function private.expense_guard_submitted_draft();
