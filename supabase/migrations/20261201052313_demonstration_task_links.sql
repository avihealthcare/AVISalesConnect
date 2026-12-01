-- Keep task-to-demo links scoped to the managed booking, including the assigned engineer.
-- Legacy links and their original permissions are preserved.
create or replace function private.field_link_allowed(p_org uuid,p_actor uuid,p_parent uuid) returns boolean
language sql stable set search_path=pg_catalog as $$
  select exists(select 1 from public.resources r where (r.organization_id,r.id)=(p_org,p_parent) and r.archived_at is null
    and case r.resource_type when 'account' then private.customer_visible(p_org,p_actor,p_parent)
      when 'lead' then private.intake_actor_can(p_org,p_actor,'lead.read') and private.lead_visible(p_org,p_actor,p_parent)
      when 'tender' then private.tender_actor(p_org)=p_actor and private.tender_can_view(p_org,p_parent,p_actor)
      when 'demo' then case when exists(select 1 from private.demonstrations d where (d.organization_id,d.id)=(p_org,p_parent))
        then exists(select 1 from private.demonstrations d where (d.organization_id,d.id)=(p_org,p_parent)
          and private.demo_visible(p_org,p_actor,d))
        else private.intake_actor_can(p_org,p_actor,'demo.read')
          and private.field_team(p_org,p_actor,r.owner_membership_id) end
      else r.resource_type in ('opportunity','visit','quotation','financial_reference')
        and private.intake_actor_can(p_org,p_actor,r.resource_type||'.read')
        and (r.owner_membership_id=p_actor or private.field_team(p_org,p_actor,r.owner_membership_id)) end)
$$;
