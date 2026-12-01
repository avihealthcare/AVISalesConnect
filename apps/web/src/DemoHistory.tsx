import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../../packages/domain/database.types';
import { demoDate, demoProbability, type Demonstration } from './demoModel';

type Props = { db: SupabaseClient<Database>; organization: string; id: string; relatedBy: 'customer' | 'lead' };

export function DemoHistory({ db, organization, id, relatedBy }: Props) {
  const [rows, setRows] = useState<Demonstration[]>();
  useEffect(() => {
    let active = true;
    setRows(undefined);
    void db.rpc('demo_workspace', { p_org: organization, p_customer: relatedBy === 'customer' ? id : undefined,
      p_lead: relatedBy === 'lead' ? id : undefined }).then(result => {
      if (active && !result.error) setRows(result.data as unknown as Demonstration[]);
    });
    return () => { active = false; };
  }, [db, organization, id, relatedBy]);

  if (!rows) return null;
  return <section className="demo-history" aria-label="Demo history">
    {rows.length ? <ul className="records">{rows.map(demo => <li key={demo.id}>
      <a href={'/demonstrations/'+demo.id}><strong>{demo.demo_code}</strong></a> · {demo.product_model}
      <p>{demo.status} · Return due {demoDate(demo.expected_return_date)}{demo.overdue_days > 0 ? ' · Overdue by '+demo.overdue_days+' days' : ''}</p>
      {(demo.estimated_order_quantity !== null || demo.expected_order_probability !== null) && <small>
        {[demoProbability(demo.expected_order_probability), demo.estimated_order_quantity !== null ? demo.estimated_order_quantity+' estimated units' : null,
          demo.estimated_order_date ? 'Expected '+demoDate(demo.estimated_order_date) : null].filter(Boolean).join(' · ')}
      </small>}
    </li>)}</ul> : <p className="muted">No managed demonstrations linked.</p>}
  </section>;
}
