create or replace function private.expense_reimbursement_export(p_org uuid,p_from date,p_to date)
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
    select m.id,m.payment_date,m.reference,m.amount,m.payment_mode,o.base_currency as currency,
      coalesce(r.draft->>'title',r.id::text) as claim,p.display_name as employee
    from private.expense_movements m join private.expense_records r on (m.organization_id,m.record_id)=(r.organization_id,r.id)
    join public.organizations o on o.id=m.organization_id
    join public.memberships u on (r.organization_id,r.owner_id)=(u.organization_id,u.id)
    join public.profiles p on p.id=u.user_id
    where m.organization_id=p_org and m.kind='reimbursement' and m.payment_date between p_from and p_to
      and not exists(select 1 from private.expense_movements reversal where reversal.organization_id=p_org and reversal.reverses_id=m.id)
    order by m.payment_date,m.reference limit 10001
  ) e;
  if jsonb_array_length(result)>10000 then raise exception 'Narrow the payment date range' using errcode='22023'; end if;
  insert into private.audit_events(organization_id,actor_membership_id,action,request_id,redacted_details)
    values(p_org,actor,'expense.zoho.export',gen_random_uuid(),jsonb_build_object('from',p_from,'to',p_to,'rows',jsonb_array_length(result)));
  return result;
end
$$;
