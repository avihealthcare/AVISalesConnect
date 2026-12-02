import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../../packages/domain/database.types';

import { AviIcon } from './AviIcon';
import { addDays, indiaDay, timeOnly, type FieldSnapshot } from './fieldModel';

const stages = ['Qualified', 'Requirement Confirmed', 'Proposal', 'Negotiation', 'Won', 'Lost'];
const windows = ['Weekly','Monthly','Yearly'] as const;
const monthDay=(today:string,offset:number)=>new Date(Date.UTC(Number(today.slice(0,4)),Number(today.slice(5,7))-1+offset,1)).toISOString().slice(0,10);
const midnight=(day:string)=>day+'T00:00:00+05:30';

export function Dashboard({ db, organization, permissions, openLeads, openActiveLeads, openOverdueLeads, openAccounts, openOpportunities, openPlan }: {
  db: SupabaseClient<Database>; organization: string; permissions?: Set<string>; openLeads: () => void;
  openActiveLeads: () => void; openOverdueLeads: () => void; openAccounts: () => void; openOpportunities: () => void; openPlan:(id:string)=>void;
}) {
  const [summary, setSummary] = useState<{
    metrics: number[]; stages: number[]; trends:(number|null)[];
    recent: { id: string; prospect_name: string; lifecycle: string; source: string }[];
  }>();
  const [error, setError] = useState(false);
  const [revision, refresh] = useState(0);
  const [windowName,setWindow]=useState<typeof windows[number]>('Monthly');
  const [visits,setVisits]=useState<FieldSnapshot>();
  const today=indiaDay();
  const month=monthDay(today,0);
  const lastMonth=monthDay(today,-1);
  useEffect(()=>{
    if(!permissions?.has('visit_plan.read'))return;
    let active=true;
    void db.rpc('field_workspace',{p_org:organization,p_kind:'visit_plan',p_query:{from:today,through:addDays(today,60)}}).then(result=>{
      if(active&&!result.error)setVisits(result.data as unknown as FieldSnapshot);
    });
    return ()=>{active=false;};
  },[db,organization,permissions,today,revision]);
  const todayPlans=visits?.rows.filter(row=>row.planned_at&&indiaDay(row.planned_at)===today&&row.status!=='Cancelled')??[];
  const completedPlans=todayPlans.filter(row=>row.status==='Completed').length;
  const upcoming=visits?.rows.filter(row=>row.planned_at&&Date.parse(row.planned_at)>=Date.now()&&!['Cancelled','Completed'].includes(row.status))
    .sort((a,b)=>Date.parse(a.planned_at!)-Date.parse(b.planned_at!)).slice(0,5)??[];

  useEffect(() => {
    let current = true;
    const since=windowName==='Weekly'?addDays(today,-6):windowName==='Monthly'?month:today.slice(0,4)+'-01-01';
    const exact = { count: 'exact' as const, head: true };
    void Promise.all([
      db.rpc('read_lead_management',{p_org:organization,p_query:{summary:'dashboard'}}),
      db.from('accounts').select('id', exact).eq('organization_id', organization),
      db.from('opportunities').select('id', exact).eq('organization_id', organization).not('stage', 'in', '(Won,Lost)'),
      Promise.all(stages.map(stage => db.from('opportunities').select('id', exact).eq('organization_id', organization).eq('stage', stage).gte('created_at',midnight(since)))),
      db.from('leads').select('id,prospect_name,lifecycle,source').eq('organization_id', organization)
        .order('received_at', { ascending: false }).limit(6),
      Promise.all([lastMonth,month].map((start,index)=>{
        const end=midnight(index?monthDay(today,1):month);
        return Promise.all([
          db.from('leads').select('id',exact).eq('organization_id',organization).gte('received_at',midnight(start)).lt('received_at',end),
          db.from('accounts').select('id',exact).eq('organization_id',organization).gte('created_at',midnight(start)).lt('created_at',end),
          db.from('opportunities').select('id',exact).eq('organization_id',organization).gte('created_at',midnight(start)).lt('created_at',end),
        ]);
      })),
    ]).then(([leads, accounts, open, pipeline, recent, trends]) => {
      if (!current) return;
      if ([accounts, open, ...pipeline, recent].some(result => result.error)
        || (permissions?.has('lead.read') && (leads.error || recent.error))) {
        setError(true);
        return;
      }
      const activity = leads.data as {active:number;overdue:number} | null;
      setSummary({ metrics: [activity?.active ?? 0,accounts.count ?? 0,open.count ?? 0,activity?.overdue ?? 0],
        stages: pipeline.map(result => result.count ?? 0), recent: recent.data ?? [],
        trends: trends[0].map(({count:prior,error},i)=>!error&&prior&&trends[1][i].count!=null
          ? Math.round(((trends[1][i].count??0)-prior)*100/prior) : null) });
    }).catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [db, organization, revision, permissions, windowName, today, lastMonth, month]);

  const peak = Math.max(1, ...(summary?.stages ?? []));
  const cards = [
    ['Active leads', openActiveLeads, 'lead.read','users'], ['Hospitals and customers', openAccounts, 'account.read','building'],
    ['Open opportunities', openOpportunities, 'opportunity.read','chart'], ['Overdue lead follow-ups', openOverdueLeads, 'lead.read','clock'],
  ] as const;
  return <>
    <div className="page-heading">
      <div><h1>Executive Sales &amp; Field Operations Overview</h1>
        <p className="muted">Customer activity and sales pipeline for your organization</p></div>
      {permissions?.has('lead.read') && <button onClick={openLeads}>New hospital lead</button>}
    </div>
    {error ? <p className="panel" role="alert">Unable to load the dashboard. <button className="link"
      onClick={() => { setError(false); refresh(value => value + 1); }}>Retry</button></p>
      : !summary ? <p role="status">Loading dashboard…</p> : <>
        <div className="metric-grid">{cards.map(([title, go, permission, icon], index) => permissions?.has(permission) && <button key={title} className="panel metric" onClick={go}>
          <span className="avi-kpi-icon"><AviIcon name={icon} size={20}/></span>
          <span>{title}</span><strong>{summary.metrics[index].toLocaleString('en-IN')}</strong>
          {summary.trends[index]!=null&&<small className="lead-badge" data-tone={summary.trends[index]!>=0?'won':'warm'}
            title="Change in records created compared with the prior calendar month">
            {summary.trends[index]!>0?'+':''}{summary.trends[index]}% new vs last month</small>}
        </button>)}</div>
        <div className="dashboard-grid">
          {permissions?.has('lead.read') && <section className="panel">
            <div className="card-heading"><h2>Recent hospital and institutional leads</h2>
              <button className="link" onClick={openLeads}>View leads</button></div>
            {summary.recent.length ? <div className="table-scroll"><table>
              <thead><tr><th scope="col">Customer or contact</th><th scope="col">Source</th><th scope="col">Status</th></tr></thead>
              <tbody>{summary.recent.map(lead => <tr key={lead.id}>
                <td>{lead.prospect_name}</td><td>{lead.source}</td><td><span className="status-pill">{lead.lifecycle}</span></td>
              </tr>)}</tbody>
            </table></div> : <p className="muted">No leads yet.</p>}
          </section>}
          {permissions?.has('opportunity.read') && <section className="panel">
            <div className="card-heading"><h2>Sales pipeline by stage</h2><div className="lead-actions" aria-label="Pipeline timeframe">
              {windows.map(item=><button type="button" className="secondary" aria-pressed={windowName===item} key={item}
                onClick={()=>setWindow(item)}>{item}</button>)}</div></div>
            <ul className="pipeline-stages">{stages.map((stage, i) => <li key={stage} data-stage={i}>
              <span>{stage}</span><strong>{summary.stages[i].toLocaleString('en-IN')}</strong>
              <meter min={0} max={peak} value={summary.stages[i]} aria-label={stage} />
            </li>)}</ul>
          </section>}
        </div>
        {visits&&<div className="dashboard-grid">
          <section className="panel"><h2>Upcoming Field Visits</h2>
            {!upcoming.length?<p className="muted">No upcoming visits.</p>:<ul className="records">{upcoming.map(row=><li key={row.id} className="card-heading">
              <div><strong>{row.account_name??row.title}</strong><p>{indiaDay(row.planned_at!)} · {timeOnly(row.planned_at)}</p></div>
              {visits.can_start_visit&&row.owner_id===visits.actor&&indiaDay(row.planned_at!)===today&&row.status==='Planned'&&
                <button type="button" className="secondary" onClick={()=>openPlan(row.id)}>Check In</button>}</li>)}</ul>}
          </section>
          <section className="panel"><h2>Hospital Visits Scheduled</h2><p>{completedPlans} of {todayPlans.length} completed today</p>
            <progress value={completedPlans} max={Math.max(1,todayPlans.length)} aria-label="Scheduled visits completed today"/></section>
        </div>}
      </>}
  </>;
}
