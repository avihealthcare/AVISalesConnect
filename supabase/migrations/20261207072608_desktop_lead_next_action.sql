-- Extend the existing permission-filtered list projection. Earlier frontends ignore the additional field.
do $migration$
declare
  source text:=pg_get_functiondef('private.lead_list(uuid,uuid,jsonb,integer,integer)'::regprocedure);
  anchor text:=$old$'follow_up',p.next_action_due_at$old$;
  overdue text:=$old$when 'overdue' then l.next_action_due_at<now()$old$;
begin
  if position(anchor in source)=0 or position(overdue in source)=0 then
    raise exception 'Unexpected lead list projection';
  end if;
  source:=replace(source,anchor,anchor||$new$,'next_action',p.next_action$new$);
  execute replace(source,overdue,$new$when 'needs_follow_up' then l.next_action_due_at<
          (((now() at time zone 'Asia/Kolkata')::date+1)::timestamp at time zone 'Asia/Kolkata')
          and coalesce(c.behavior,'new') not in ('won','lost','closed')
        $new$||overdue);
end $migration$;
