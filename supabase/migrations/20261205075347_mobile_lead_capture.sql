insert into private.lead_defaults (kind,code,label,sort_order,behavior) values
  ('source','qr_code_scan','QR Code Scan',180,null),
  ('source','phone_contacts','Phone Contacts',190,null);

-- Extend scoped list rows without changing existing search, export or lead visibility.
do $migration$
declare
  definition text := pg_get_functiondef('private.lead_list(uuid,uuid,jsonb,integer,integer)'::regprocedure);
  anchor text := $anchor$'city',p.display_city,'state',p.state$anchor$;
begin
  if position(anchor in definition)=0 then raise exception 'Unexpected lead list projection'; end if;
  execute replace(definition,anchor,$projection$
      'account_id',p.account_id,'alternate_mobile',p.alternate_mobile,
      'equipment',coalesce((select jsonb_agg(jsonb_build_object('model',lp.model,'quantity',lp.quantity) order by lp.line_no)
        from private.lead_products lp
        where (lp.organization_id,lp.lead_id,lp.revision)=(p.organization_id,p.id,p.product_revision)
          and lp.line_no<=3),'[]'::jsonb),
      'city',p.display_city,'state',p.state$projection$);
end $migration$;

-- An unlinked lead can use the existing provisional-hospital visit path, in the same transaction.
do $migration$
declare
  definition text := pg_get_functiondef('private.field_command(uuid,text,text,uuid,jsonb)'::regprocedure);
  start_anchor text := $anchor$if p_kind='visit' and p_action='start' and account is null and title is not null and p_body->>'provisional'='true' then$anchor$;
  link_anchor text := $anchor$where (l.organization_id,l.id,l.account_id)=(p_org,related,account)$anchor$;
  audit_anchor text := $anchor$values(p_org,actor,account,'customer.provisional',p_key);$anchor$;
  insert_anchor text := $anchor$insert into public.resources(organization_id,resource_type,owner_membership_id) values(p_org,'account',actor) returning id into account;$anchor$;
begin
  if position(start_anchor in definition)=0 or position(link_anchor in definition)=0 or position(insert_anchor in definition)=0 or position(audit_anchor in definition)=0 then
    raise exception 'Unexpected visit check-in command';
  end if;
  definition := replace(definition,start_anchor,$branch$if p_kind='visit' and p_action='start' and account is null
      and plan is null and (title is not null or related is not null) and p_body->>'provisional'='true' then
        if related is not null then
          if not private.field_link_allowed(p_org,actor,related) then
            raise exception 'Choose a lead for this customer' using errcode='22023';
          end if;
          select l.prospect_name into title from public.leads l
            where (l.organization_id,l.id)=(p_org,related) and l.account_id is null and l.merged_into is null
            for share;
          if title is null then raise exception 'Choose a lead for this customer' using errcode='22023'; end if;
        end if;$branch$);
  definition := replace(definition,insert_anchor,$branch$if related is not null then
          select v.account_id into account from private.field_visit_leads link
          join private.sales_field_records v on (v.organization_id,v.id)=(link.organization_id,link.visit_id)
          join public.resources r on (r.organization_id,r.id)=(v.organization_id,v.id)
          join private.customer_master c on (c.organization_id,c.account_id)=(v.organization_id,v.account_id)
          join public.resources a on (a.organization_id,a.id)=(c.organization_id,c.account_id)
          where (link.organization_id,link.lead_id)=(p_org,related) and r.owner_membership_id=actor
            and a.owner_membership_id=actor and a.archived_at is null and c.details->>'is_provisional'='true'
          order by v.planned_at desc,v.id limit 1;
        end if;
        if account is null then
        insert into public.resources(organization_id,resource_type,owner_membership_id) values(p_org,'account',actor) returning id into account;$branch$);
  definition := replace(definition,audit_anchor,
    $branch$values(p_org,actor,account,'customer.provisional',p_key);
        end if;$branch$);
  definition := replace(definition,link_anchor,$link$where (l.organization_id,l.id)=(p_org,related)
          and (l.account_id=account or (l.account_id is null and p_kind='visit' and p_action='start' and plan is null
            and nullif(p_body->>'account','') is null and p_body->>'provisional'='true'))$link$);
  execute definition;
end $migration$;
