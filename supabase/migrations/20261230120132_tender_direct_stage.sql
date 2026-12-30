do $migration$
declare
  definition text := pg_get_functiondef('private.execute_tender_command(uuid,text,jsonb,uuid,uuid,integer)'::regprocedure);
  first_pos integer := strpos(definition,' when ''stage'' then');
  next_pos integer := strpos(definition,' when ''deadline_change'' then');
  award_check text := 'not exists(select 1 from private.tender_lots where (organization_id,tender_id)=(org,target) and evaluation=''Awarded'')';
begin
  if first_pos=0 or next_pos<=first_pos or strpos(substr(definition,first_pos,next_pos-first_pos),'Record the required decision')=0 then
    raise exception 'Unexpected tender stage command definition';
  end if;
  definition:=overlay(definition placing $stage$ when 'stage' then
   status_value:=p_payload->>'status';
   if status_value is null or not status_value=any(private.tender_stage_list()) then
     raise exception 'Choose a listed tender stage' using errcode='22023';
   end if;
   update private.tenders set detailed_stage=status_value where (organization_id,id)=(org,target);
   audit:=jsonb_build_object('from',stage_value,'state',status_value,'reason',private.tender_text(p_payload->>'reason',1000,false));
$stage$ from first_pos for next_pos-first_pos);
  -- Execution and billing require an actual awarded lot.
  definition:=replace(definition,'stage_value not in (''Awarded'',''Order Execution'',''Completed'')',award_check || ' or stage_value not in (''Awarded'',''Order Execution'',''Completed'')');
  execute definition;
end $migration$;
