import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../../packages/domain/database.types';

import { taskOverdue } from './FieldWorkspaceViews';
import { AviIcon } from './AviIcon';
import { addDays, indiaDay, timeOnly, type FieldSnapshot } from './fieldModel';

const monthDay=(today:string,offset:number)=>new Date(Date.UTC(Number(today.slice(0,4)),Number(today.slice(5,7))-1+offset,1)).toISOString().slice(0,10);
const midnight=(day:string)=>day+'T00:00:00+05:30';

export function Dashboard({ shortcuts,attendance,tasks,planner,db, organization, permissions, openLeads, openActiveLeads, openOverdueLeads, openAccounts, openPlan }: {
  shortcuts:React.ReactNode; attendance?:()=>void; tasks?:()=>void; planner?:()=>void;
  db: SupabaseClient<Database>; organization: string; permissions?: Set<string>; openLeads: () => void;
  openActiveLeads: () => void; openOverdueLeads: () => void; openAccounts: () => void; openPlan:(id:string)=>void;
}) {
  const [summary, setSummary] = useState<{
    metrics: number[]; trends:(number|null)[];
    recent: { id: string; prospect_name: string; lifecycle: string; source: string }[];
  }>();
  const [error, setError] = useState(false);
  const [revision, refresh] = useState(0);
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
    const exact = { count: 'exact' as const, head: true };
    void Promise.all([
      db.rpc('read_lead_management',{p_org:organization,p_query:{summary:'dashboard'}}),
      db.from('accounts').select('id', exact).eq('organization_id', organization),
      db.from('leads').select('id,prospect_name,lifecycle,source').eq('organization_id', organization)
        .order('received_at', { ascending: false }).limit(6),
      Promise.all([lastMonth,month].map((start,index)=>{
        const end=midnight(index?monthDay(today,1):month);
        return Promise.all([
          db.from('leads').select('id',exact).eq('organization_id',organization).gte('received_at',midnight(start)).lt('received_at',end),
          db.from('accounts').select('id',exact).eq('organization_id',organization).gte('created_at',midnight(start)).lt('created_at',end),
        ]);
      })),
    ]).then(([leads, accounts, recent, trends]) => {
      if (!current) return;
      if ([accounts, recent].some(result => result.error)
        || (permissions?.has('lead.read') && (leads.error || recent.error))) {
        setError(true);
        return;
      }
      const activity = leads.data as {active:number;overdue:number} | null;
      setSummary({ metrics: [activity?.active ?? 0,accounts.count ?? 0,activity?.overdue ?? 0],
        recent: recent.data ?? [],
        trends: trends[0].map(({count:prior,error},i)=>!error&&prior&&trends[1][i].count!=null
          ? Math.round(((trends[1][i].count??0)-prior)*100/prior) : null) });
    }).catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [db, organization, revision, permissions, today, lastMonth, month]);

  const [work,setWork]=useState<FieldSnapshot>();
  const [due,setDue]=useState<number>();
  useEffect(()=>{
    const phone=window.matchMedia('(max-width:767px)');
    let active=true;
    function load(){
      if(!phone.matches)return;
      for(const kind of ['attendance_session','task'] as const){
        if(kind==='task'?!tasks:!attendance)continue;
        void db.rpc('field_workspace',{p_org:organization,p_kind:kind,p_query:{from:addDays(today,-30),through:addDays(today,60)}}).then(result=>{
          if(!active||result.error||!result.data)return;
          const snapshot=result.data as unknown as FieldSnapshot;
          if(kind==='attendance_session')setWork(snapshot);
          else setDue(snapshot.rows.filter(row=>row.owner_id===snapshot.actor&&taskOverdue(row,Date.now())).length);
        });
      }
    }
    load();
    phone.addEventListener('change',load);
    return ()=>{active=false;phone.removeEventListener('change',load);};
  },[db,organization,today,revision,Boolean(tasks),Boolean(attendance)]);
  const own=work?.rows.filter(row=>row.owner_id===work.actor);
  const working=own?.some(row=>row.status==='Open');
  const finished=own?.some(row=>row.planned_at&&indiaDay(row.planned_at)===today);
  const priority=todayPlans.filter(row=>row.owner_id===visits?.actor&&row.status==='Planned')
    .sort((a,b)=>Date.parse(a.planned_at!)-Date.parse(b.planned_at!))[0];
  const cards = [
    ['Active leads', openActiveLeads, 'lead.read','users'], ['Hospitals and customers', openAccounts, 'account.read','building'],
    ['Overdue lead follow-ups', openOverdueLeads, 'lead.read','clock'],
  ] as const;
  return <>
    <div className="phone-only phone-home">
      {attendance&&<div className="work-banner"><strong>{!work?'Workday Status':working?'Workday Started':finished?'Workday Ended':'Workday Not Started'}</strong>
        <button onClick={attendance}><AviIcon name="pin"/>{work?.can_create&&!working&&!finished?'Start Workday':'Attendance'}</button></div>}
      {shortcuts}
      <h2>Performance Overview</h2>
      <div className="phone-metrics">
        {permissions?.has('lead.read')&&<button onClick={openActiveLeads}><AviIcon name="users"/>Active Leads<strong>{summary?.metrics[0]??'—'}</strong></button>}
        {planner&&<button onClick={planner}><AviIcon name="pin"/>Today's Visits<strong>{visits?todayPlans.length:'—'}</strong></button>}
        {tasks&&<button onClick={tasks} data-alert={Boolean(due)}><AviIcon name="clock"/>Overdue Tasks<strong>{due??'—'}</strong></button>}
        {permissions?.has('account.read')&&<button onClick={openAccounts}><AviIcon name="building"/>Hospitals<strong>{summary?.metrics[1]??'—'}</strong></button>}
      </div>
      {planner&&<><h2>Today's Priority</h2><div className="phone-priority">
        {priority?<><div><strong>{priority.account_name??priority.title}</strong><small>{priority.details.purpose} · {timeOnly(priority.planned_at)}</small></div>
          {visits?.can_start_visit&&<button onClick={()=>openPlan(priority.id)}>▷ Start</button>}</>:visits?'No remaining visits today':'Visit schedule unavailable'}
      </div></>}
    </div>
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
