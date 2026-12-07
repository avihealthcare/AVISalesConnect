import type { QuickLaunch } from './MobileNavigation';
import {FieldCoordinates} from './FieldCoordinates';
import {useEffect,useRef,useState} from 'react';
import {AviIcon} from './AviIcon';
import {VisitCheckIn} from './VisitCheckIn';
import {FieldEntryEditor,type FieldEdit} from './FieldEntryEditor';
import {TaskCreate} from './TaskCreate';
import {matchesField, Planner, TaskCards, taskOpen, taskOverdue, VisitRecords} from './FieldWorkspaceViews';
import {VisitMap} from './VisitMap';
import {addDays,dateTime,fieldTitles,indiaDay,interval,saveField,timeOnly,weekStart,
  type Entry,type FieldDb,type FieldKind,type FieldSnapshot,type Option} from './fieldModel';

const taskViews=["Today's Tasks",'Upcoming','Overdue Tasks','Completed','Team Tasks','Calendar View'];
const moduleDefault:Record<FieldKind,string>={attendance_session:'Calendar',visit_plan:'Week',visit:'All Visits',task:taskViews[0]};
const monthLabel=new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric',timeZone:'UTC'});
const weekday=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];

function useClock(active:boolean) {
  const [now,setNow]=useState(Date.now());
  useEffect(()=>{
    if(!active)return;
    setNow(Date.now());
    const timer=window.setInterval(()=>setNow(Date.now()),1000);
    return ()=>window.clearInterval(timer);
  },[active]);
  return now;
}
function TeamPicker({team,value,change,all=true}:{team:Option[];value:string;change:(value:string)=>void;all?:boolean}) {
  const [open,setOpen]=useState(false);
  const [query,setQuery]=useState('');
  const current=value==='me'?'Me':team.find(person=>person.id===value)?.name??'All Team';
  const people=[...(all?[{id:'',name:'All Team'}]:[]),{id:'me',name:'Me'},...team];
  const select=(id:string)=>{change(id);setOpen(false);setQuery('');};
  return <div className="field-team-picker">
    <button className="secondary" type="button" aria-expanded={open} onClick={()=>setOpen(value=>!value)}>
      <AviIcon name="users" size={14}/>{current}<AviIcon name="chevron" size={13}/>
    </button>
    {open&&<div className="field-team-options" role="group" aria-label="Team member"
      onKeyDown={event=>{if(event.key==='Escape'){setOpen(false);setQuery('');}}}>
      <input aria-label="Search team members" placeholder="Search team members…" type="search" value={query}
        onChange={event=>setQuery(event.target.value)}/>
      {people.filter(person=>matchesField(query,person.name)).map(person=><button className="secondary" type="button" key={person.id}
        aria-pressed={person.id===value} onClick={()=>select(person.id)}>{person.name}</button>)}
    </div>}
  </div>;
}
function Tone({value}:{value:string}) {
  const tone=['Completed','Present','Verified On-Site','Approved','GPS captured'].includes(value)?'won':
    ['Overdue','Rejected','Absent'].includes(value)?'lost':
      ['Location Exception','Pending','Pending Review','Rescheduled'].includes(value)?'warm':'active';
  return <span className="lead-badge" data-tone={tone}>{value}</span>;
}
function TaskCalendar({day,rows,workspace,onEdit,start,starting,now}:{day:string;rows:Entry[];workspace:FieldSnapshot;
  onEdit:(edit:FieldEdit)=>void;start:(entry:Entry)=>void;starting:string;now:number}) {
  const monday=weekStart(day);
  return <div className="field-task-calendar">
    {Array.from({length:7},(_,index)=>addDays(monday,index)).map(date=>{
      const scheduled=rows.filter(row=>row.planned_at&&indiaDay(row.planned_at)===date)
        .sort((a,b)=>Date.parse(a.planned_at!)-Date.parse(b.planned_at!));
      return <section key={date} className="field-task-calendar-day" data-today={date===indiaDay()}>
        <h3>{weekday[(new Date(date+'T00:00:00Z').getUTCDay()+6)%7]} {Number(date.slice(8))}</h3>
        {scheduled.length>0?<TaskCards rows={scheduled} workspace={workspace} edit={onEdit} {...{start,starting,now}}/>:
          <p className="planner-empty">No tasks</p>}
      </section>;
    })}
  </div>;
}

function Attendance({db,org,data,view,day,today,onEdit,now}:{db:FieldDb;org:string;data:FieldSnapshot;view:string;day:string;today:string;onEdit:(edit:FieldEdit)=>void;now:number}) {
  const month=day.slice(0,7);
  const first=month+'-01';
  const year=Number(month.slice(0,4));
  const last=new Date(Date.UTC(year,Number(month.slice(5)),0)).getUTCDate();
  const active=data.rows.find(row=>row.owner_id===data.actor&&row.status==='Open');
  const todayRow=data.rows.find(row=>row.owner_id===data.actor&&row.planned_at&&indiaDay(row.planned_at)===today);
  const myCorrections=data.corrections.filter(item=>item.member_id===data.actor);
  const approved=new Map<string,{requested_status:string|null;start_at:string|null;end_at:string|null}>();
  const correctionsByDecision=myCorrections.filter(item=>item.status==='Approved')
    .sort((a,b)=>(b.decided_at??'').localeCompare(a.decided_at??''));
  for(const item of correctionsByDecision){
    const prior=approved.get(item.day);
    approved.set(item.day,{requested_status:prior?.requested_status??item.requested_status,
      start_at:prior?.start_at??item.start_at,end_at:prior?.end_at??item.end_at});
  }
  const days=Array.from({length:last},(_,index)=>{
    const date=addDays(first,index);
    const punch=data.rows.find(row=>row.owner_id===data.actor&&row.planned_at&&indiaDay(row.planned_at)===date);
    const amendment=approved.get(date);
    const mode=punch?.details.work_mode;
    const status=amendment?.requested_status??(punch ? mode==='Work From Home'||mode==='On Tour'?mode:'Present':
      date<today&&Boolean(data.attendance_since&&date>=data.attendance_since)&&![0,6].includes(new Date(date+'T00:00:00Z').getUTCDay())?'Absent':'—');
    return {date,punch,amendment,mode,status};
  });
  const pending=myCorrections.filter(item=>item.status==='Pending').length;
  const team=data.corrections.filter(item=>item.member_id!==data.actor);
  const accuracy=active?.details.start_evidence?.accuracy_meters??todayRow?.details.start_evidence?.accuracy_meters;
  const stats=[
    ['Present Days',days.filter(item=>['Present','Half Day'].includes(item.status)).length],
    ['Field / On-Tour Days',days.filter(item=>item.mode==='Field Work'&&['Present','Half Day'].includes(item.status)||item.status==='On Tour').length],
    ['WFH / Leaves',days.filter(item=>['Work From Home','Leave'].includes(item.status)).length],['Pending Corrections',pending],
  ] as const;
  return <>
    <section className="panel field-punch" aria-label="Today’s attendance">
      <div><h2>Today’s attendance</h2><Tone value={active?'Working day in progress':todayRow?'Workday ended':'Ready to begin'}/>
        {accuracy!=null&&<p className="muted">Location captured (±{Math.round(accuracy)} m)</p>}</div>
      <div className="field-clock" aria-label="Elapsed working time">{interval(active?.planned_at??todayRow?.planned_at??null,
        todayRow?.ended_at?Date.parse(todayRow.ended_at):now)}</div>
      <div className="lead-actions">
        {active&&data.can_update&&<button onClick={()=>onEdit({action:'finish',entry:active})}>End Working Day</button>}
        {!active&&!todayRow&&data.can_create&&<button onClick={()=>onEdit({action:'start'})}>Start Working Day</button>}
        {data.can_create&&<button className="secondary" onClick={()=>onEdit({action:'correction',day:day<=today?day:today})}>Request Correction</button>}
      </div>
    </section>
    <div className="avi-kpis" aria-label="Attendance summary">{stats.map(([title,value])=><div key={title} className="panel avi-kpi">
      <span>{title}</span><strong>{value}</strong></div>)}</div>
    {view==='Calendar'&&<section className="avi-data-card field-month" aria-label="Monthly attendance calendar">
      <h2>{monthLabel.format(new Date(first+'T00:00:00Z'))}</h2>
      <div className="field-month-grid">{weekday.map(label=><strong className="muted" key={label}>{label}</strong>)}
        {Array.from({length:(new Date(first+'T00:00:00Z').getUTCDay()+6)%7},(_,i)=><span key={i}/>)}
        {days.map(item=><div className="field-month-day" key={item.date} data-today={item.date===today}>
          <strong>{Number(item.date.slice(-2))}</strong>{item.status!=='—'&&<Tone value={item.status}/>}
        </div>)}</div>
    </section>}
    {view==='Attendance Log'&&<section className="avi-data-card avi-data-table table-scroll"><table className="lead-table">
      <thead><tr><th>Date</th><th>Status</th><th>Mode</th><th>Punch in</th><th>Punch out</th><th>Evidence</th></tr></thead>
      <tbody>{days.filter(item=>item.date<=today||item.amendment).map(item=><tr key={item.date}><td>{item.date}</td>
        <td><Tone value={item.status}/></td><td>{item.mode??'—'}</td>
        <td>{timeOnly(item.amendment?.start_at??item.punch?.planned_at)}</td>
        <td>{timeOnly(item.amendment?.end_at??item.punch?.ended_at)}</td>
        <td>{item.amendment?'Approved correction':item.punch?.details.start_evidence?.verdict??'—'}{item.punch?.details.overnight&&' · Overnight'}
          {item.punch&&['Pending Review','Rejected'].includes(item.punch.status)&&<> · <Tone value={item.punch.status}/></>}
          {item.punch&&(item.punch.details.start_evidence?.accuracy_meters!=null||item.punch.details.end_evidence?.accuracy_meters!=null) &&
            <FieldCoordinates db={db} org={org} record={item.punch.id} revision={item.punch.version}/>}</td></tr>)}</tbody>
    </table></section>}
    {['My Corrections','Team Corrections'].includes(view)&&<section className="avi-data-card" aria-label={view}>
      {!(view==='My Corrections'?myCorrections:team).length&&<p className="field-empty">No corrections for this month.</p>}
      <ul className="field-records">{(view==='My Corrections'?myCorrections:team).map(item=>
        <li className="field-record" key={item.id}><div><strong>{item.member_name} · {item.day}</strong>
          <p>{item.requested_status??'Punch time correction'} · {timeOnly(item.start_at)} → {timeOnly(item.end_at)}</p><p>{item.justification}</p>{item.review&&<p>{item.review}</p>}</div>
          <div><Tone value={item.status}/>{view==='Team Corrections'&&item.status==='Pending'&&
            <button className="secondary" onClick={()=>onEdit({action:'review',correction:item})}>Review</button>}</div></li>)}</ul>
    </section>}
    {view==='Team Corrections'&&data.can_update&&<section className="avi-data-card field-dsr" aria-label="Attendance location exceptions">
      <h2>Attendance location exceptions</h2>
      <ul className="field-records">{data.rows.filter(row=>row.owner_id!==data.actor&&row.status==='Pending Review').map(entry=>
        <li key={entry.id} className="field-record"><strong>{entry.owner_name} · {dateTime(entry.planned_at)}</strong>
          <button className="secondary" onClick={()=>onEdit({action:'review_location',entry})}>Review Location Exception</button>
        </li>)}</ul>
    </section>}
  </>;
}

type DailyReport={attendance:{starts:string|null;ends:string|null;minutes:number|null}|null;visits:number;completed:number;verified:number;
  exceptions:number;planned:number;plans_completed:number;visit_minutes:number;contacts:number;customers:string[];leads:number;followups:number;
  can_read_expenses:boolean;tomorrow:{title:string;starts:string}[];can_review:boolean;review:{feedback:string;at:string;reviewer:string}|null};
function Report({db,org,day,owner,data,revision,onEdit}:{db:FieldDb;org:string;day:string;owner:string;data:FieldSnapshot;revision:number;
  onEdit:(edit:FieldEdit)=>void}) {
  const [report,setReport]=useState<DailyReport>();
  const [error,setError]=useState('');
  const member=owner&&owner!=='me'?owner:data.actor;
  useEffect(()=>{
    let current=true;
    setReport(undefined);setError('');
    const load=()=>void db.rpc('field_report',{p_org:org,p_member:member,p_day:day}).then(result=>{
      if(!current)return;
      if(result.error)setError('The daily report could not be loaded.');
      else {setError('');setReport(result.data as unknown as DailyReport);}
    });
    load();
    const refresh=window.setInterval(()=>{if(!document.hidden)load();},15000);
    return ()=>{current=false;window.clearInterval(refresh);};
  },[db,org,member,day,revision]);
  if(error)return <p role="alert" className="error">{error}</p>;
  if(!report)return <p role="status">Compiling daily report…</p>;
  return <section className="avi-data-card field-dsr" aria-label="Daily Sales Report">
    <div className="card-heading"><h2>{day} · Daily Sales Report</h2>
      {report.can_review&&!report.review&&day<=indiaDay()&&<button type="button" onClick={()=>onEdit({action:'acknowledge',owner:member,day})}>Acknowledge Report</button>}</div>
    {report.review&&<p><Tone value="Acknowledged"/> {report.review.reviewer} · {dateTime(report.review.at)} {report.review.feedback}</p>}
    <dl className="lead-facts">
      {([
        ['Punch-in / punch-out',`${timeOnly(report.attendance?.starts)} → ${timeOnly(report.attendance?.ends)}`],
        ['Hours recorded',report.attendance?.minutes==null?'—':(report.attendance.minutes/60).toFixed(2)],
        ['Planned visits completed',`${report.plans_completed} of ${report.planned}`],['Total visits completed',`${report.completed} of ${report.visits}`],
        ['Verified check-ins',report.verified],['Visits with location exceptions',report.exceptions],['Contacts met',report.contacts],
        ['Total visit time (minutes)',report.visit_minutes],['New leads generated',report.leads],['Follow-ups completed',report.followups],
      ] as const).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <h3>Customers visited</h3><p>{report.customers.length?report.customers.join(', '):'No customer names available.'}</p>
    {report.can_read_expenses&&<><h3>Expenses</h3><p><a href="/expenses">View recorded expenses</a></p></>}
    <h3>Tomorrow’s planned visits</h3>{report.tomorrow.length?<ul>{report.tomorrow.map((item,index)=><li key={index}>{item.title} · {timeOnly(item.starts)}</li>)}</ul>:
      <p className="muted">No visits planned.</p>}
  </section>;
}

export function FieldOperations({db,org,kind,initialPlan,onPlan,openLead,canLogExpense,quick,onChanged}:{db:FieldDb;org:string;kind:FieldKind;
  initialPlan?:string;quick?:QuickLaunch;canLogExpense?:boolean;onPlan:(id:string)=>void;openLead:(id:string)=>void;onChanged:()=>void}) {
  const [snapshot,setSnapshot]=useState<FieldSnapshot>();
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [checkedOutVisit,setCheckedOutVisit]=useState<string>();
  const [createdLead,setCreatedLead]=useState<{id:string;number:string}>();
  const [edit,setEdit]=useState<FieldEdit>();
  const [revision,refresh]=useState(0);
  const [view,setView]=useState(moduleDefault[kind]);
  const [day,setDay]=useState(indiaDay());
  const [owner,setOwner]=useState('me');
  const [search,setSearch]=useState('');
  const [dateFilter,setDateFilter]=useState('');
  const [starting,setStarting]=useState('');
  const [actionError,setActionError]=useState('');
  const liveStart=useRef(false);
  const startRetry=useRef<{record:string;version:number;key:string}|undefined>(undefined);
  const [pendingPlan,setPendingPlan]=useState(initialPlan);
  const [selectedPlan,setSelectedPlan]=useState<Entry>();
  const today=indiaDay();
  const planStart=weekStart(day);
  const isReport=kind==='visit'&&view==='Daily Sales Reports (DSR)';
  const monthFrom=day.slice(0,7)+'-01';
  const monthThrough=addDays(new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7)),1)).toISOString().slice(0,10),-1);
  const from=kind==='attendance_session'?monthFrom:kind==='visit_plan'?planStart:addDays(day,-30);
  const through=kind==='attendance_session'?monthThrough:kind==='visit_plan'?addDays(planStart,6):addDays(day,60);

  useEffect(()=>{
    let current=true;
    setLoading(true);setError('');
    const query={from,through,...(owner&&owner!=='me'?{owner}:{})};
    void db.rpc('field_workspace',{p_org:org,p_kind:kind,p_query:query}).then(result=>{
      if(!current)return;
      setLoading(false);
      if(result.error){setError('This field workspace could not be loaded.');return;}
      setSnapshot(result.data as unknown as FieldSnapshot);
    },()=>{if(current){setLoading(false);setError('This field workspace could not be loaded.');}});
    return ()=>{current=false;};
  },[db,org,kind,from,through,owner,revision]);
  useEffect(()=>{
    if(!pendingPlan||kind!=='visit')return;
    let active=true;
    void db.rpc('field_workspace',{p_org:org,p_kind:'visit_plan',p_query:{from:today,through:today}}).then(result=>{
      if(!active)return;
      const plan=(result.data as unknown as FieldSnapshot|null)?.rows.find(row=>row.id===pendingPlan);
      if(plan)setSelectedPlan(plan);
      else {setMessage('Today’s plan is unavailable. You can start a standalone visit.');setPendingPlan(undefined);}
    });
    return ()=>{active=false;};
  },[db,org,pendingPlan,kind,today]);
  useEffect(()=>{
    if(selectedPlan&&snapshot?.can_create){
      setEdit({action:'start',plan:selectedPlan});setPendingPlan(undefined);setSelectedPlan(undefined);
    }
  },[selectedPlan,snapshot]);

  const ownRows=snapshot?.rows.filter(row=>row.owner_id===snapshot.actor)??[];
  const active=ownRows.find(row=>row.status==='Open');
  const openedQuick=useRef<number>(0);
  useEffect(()=>{
    if(!quick||!snapshot||loading||openedQuick.current===quick.id)return;
    if(kind==='task'&&quick.action==='follow-up'&&snapshot.can_create) {
      setEdit({action:'create',day:today});
    } else if(kind==='visit_plan'&&quick.action==='plan-visit'&&snapshot.can_create) {
      setEdit({action:'create',day:today,lead:quick.lead});
    } else if(kind==='visit'&&quick.action==='record-visit') {
      if(active&&snapshot.can_update)setEdit({action:'finish',entry:active});
      else setMessage('Check in to a hospital before recording the visit.');
    } else if(kind==='visit'&&quick.action==='check-in'&&snapshot.can_create) {
      if(active)setMessage('A visit is already open. Record that visit before checking in again.');
      else setEdit({action:'start',day:today,lead:quick.lead});
    } else return;
    openedQuick.current=quick.id;
  },[quick,snapshot,loading,kind,active,today]);
  const now=useClock(Boolean(active)||kind==='task'||kind==='visit');
  const overdue=ownRows.filter(row=>taskOverdue(row,now));
  let rows=(owner==='me'?ownRows:snapshot?.rows)??[];
  if(kind==='task'){
    if(view===taskViews[0])rows=rows.filter(row=>row.planned_at&&indiaDay(row.planned_at)===day&&taskOpen(row));
    if(view==='Upcoming')rows=rows.filter(row=>row.planned_at&&indiaDay(row.planned_at)>day&&taskOpen(row));
    if(view==='Overdue Tasks')rows=overdue.filter(row=>!dateFilter||indiaDay(row.planned_at!)===dateFilter);
    if(view==='Completed')rows=rows.filter(row=>row.status==='Completed'&&(!dateFilter||row.ended_at&&indiaDay(row.ended_at)===dateFilter));
    if(view==='Team Tasks'&&dateFilter)rows=rows.filter(row=>row.planned_at&&indiaDay(row.planned_at)===dateFilter);
    rows=rows.filter(row=>matchesField(search,row.title,row.account_name,row.related_name,row.details.task_type,row.details.description,row.owner_name));
  }
  if(kind==='visit'&&!isReport&&view!=='Map View'){
    if(view==='Active Check-Ins')rows=rows.filter(row=>row.status==='Open');
    if(view==='Completed')rows=rows.filter(row=>row.ended_at!=null&&row.status!=='Open');
    rows=rows.filter(row=>(!dateFilter||row.planned_at&&indiaDay(row.planned_at)===dateFilter)&&
      matchesField(search,row.title,row.account_name,row.account_city,row.account_state,row.visit_lead_title,row.site_name,row.contact_name,row.details.provisional_contact,row.details.completion?.meeting_contacts));
  }
  const views=kind==='attendance_session'?['Calendar','Attendance Log','My Corrections',...(snapshot?.team.length?['Team Corrections']:[])]:
    kind==='visit_plan'?['Day','Week','Agenda']:kind==='visit'?['All Visits','Active Check-Ins','Completed','Daily Sales Reports (DSR)',...(snapshot?.can_map?['Map View']:[])]:
      taskViews.filter(name=>name!=='Team Tasks'||Boolean(snapshot?.team.length));
  const modern=kind!=='attendance_session';
  const visitList=kind==='visit'&&!isReport&&view!=='Map View';
  const optionalDate=visitList||kind==='task'&&['Overdue Tasks','Completed','Team Tasks'].includes(view);
  const refreshRows=()=>refresh(value=>value+1);

  async function startTask(entry:Entry) {
    if(liveStart.current)return;
    liveStart.current=true;setStarting(entry.id);setActionError('');
    if(startRetry.current?.record!==entry.id||startRetry.current.version!==entry.version){
      startRetry.current={record:entry.id,version:entry.version,key:crypto.randomUUID()};
    }
    try {
      const result=await saveField(db,org,'task','begin',startRetry.current.key,{id:entry.id,version:entry.version});
      if(result.error){setActionError(result.error.message);if(result.error.code==='PT409')refreshRows();}
      else {startRetry.current=undefined;refreshRows();onChanged();}
    } catch {setActionError('The task update could not be confirmed. Try again.');}
    finally {liveStart.current=false;setStarting('');}
  }

  return <div className={`lead-workspace avi-lead-console field-console${modern?' field-redesign':''}`}>
    <div className="page-heading avi-lead-hero">
      <h1>{kind==='visit'&&<AviIcon name="calendar" size={23}/>} {fieldTitles[kind]}</h1>
      <div className="field-heading-actions">
        {kind==='visit'&&<button className="secondary avi-with-icon" type="button" onClick={refreshRows}><AviIcon name="refresh"/>Refresh</button>}
        {snapshot?.can_create&&modern&&(!active||kind!=='visit')&&!isReport&&
          <button className="avi-primary avi-with-icon" type="button" onClick={()=>setEdit({action:kind==='visit'?'start':'create',day})}>
            <AviIcon name="add"/>{kind==='visit'?'Check In to Visit':kind==='visit_plan'?'Plan Visit':'Create Task'}</button>}
      </div>
    </div>
    {message&&<p className="lead-feedback" role="status">{message} {createdLead&&<button className="link" onClick={()=>openLead(createdLead.id)}>View {createdLead.number} →</button>} {canLogExpense&&checkedOutVisit&&<a className="link" href={`/expenses?visit=${checkedOutVisit}`}>+ Log Expense</a>}</p>}
    {actionError&&<p className="error" role="alert">{actionError}</p>}
    <section className={modern?'avi-data-card field-filter-bar':'avi-data-card field-toolbar'} aria-label="Field views">
      <div className={modern?'field-view-tabs':'avi-data-toolbar'}><div className={modern?'field-pills':'avi-view-tabs'}>
        {views.map(name=><button className="secondary" type="button" key={name} aria-current={view===name?'page':undefined}
          onClick={()=>{setView(name);if(name==='Team Tasks')setOwner('');else if(kind==='task')setOwner('me');}}>
          {name}{name==='Overdue Tasks'&&overdue.length>0&&<span className="field-overdue-count">{overdue.length}</span>}</button>)}
      </div>{!modern&&<button className="secondary avi-icon-button" type="button" aria-label="Refresh fields" onClick={refreshRows}><AviIcon name="refresh"/></button>}</div>
      <div className={modern?'field-filter-tools':'avi-data-filters'}>
        {kind==='attendance_session'?<><label>Month<input type="month" value={day.slice(0,7)} onChange={event=>{if(event.target.value)setDay(event.target.value+'-01');}}/></label>
          <button className="secondary" onClick={()=>setDay(today)}>Today</button></>:
          kind==='visit_plan'||kind==='task'&&view==='Calendar View'?<div className="field-date-nav" role="group" aria-label="Calendar date">
            <button className="secondary" type="button" aria-label="Previous period" onClick={()=>setDay(addDays(day,view==='Day'?-1:-7))}>‹</button>
            <button className="secondary" type="button" onClick={()=>setDay(today)}>Today</button>
            <button className="secondary" type="button" aria-label="Next period" onClick={()=>setDay(addDays(day,view==='Day'?1:7))}>›</button>
          </div>:<button className="secondary" type="button" aria-pressed={optionalDate?dateFilter===today:day===today}
            onClick={()=>{setDay(today);if(optionalDate)setDateFilter(dateFilter===today?'':today);}}>Today</button>}
        {modern&&kind!=='visit_plan'&&<label className="field-date-filter">
          <span className="avi-sr-only">{isReport?'Report date':'Date filter'}</span>
          <input type="date" value={optionalDate?dateFilter:day} onChange={event=>{
            if(optionalDate)setDateFilter(event.target.value);
            if(event.target.value)setDay(event.target.value);
          }}/></label>}
        {(kind==='task'||visitList)&&<label className="field-search-input">
          <span className="avi-sr-only">{kind==='task'?'Search tasks':'Search visits'}</span><AviIcon name="search" size={16}/>
          <input type="search" value={search} placeholder={kind==='task'?'Search tasks, hospitals, or tenders...':'Search hospital, city, or contact...'}
            onChange={event=>setSearch(event.target.value)}/></label>}
        {kind==='task'&&<button className="secondary avi-icon-button" type="button" aria-label="Refresh tasks" onClick={refreshRows}><AviIcon name="refresh"/></button>}
        {snapshot&&snapshot.team.length>0&&(kind==='visit_plan'||kind==='visit'||view==='Team Tasks')&&
          <TeamPicker team={snapshot.team} value={isReport&&owner===''?'me':owner} change={setOwner} all={!isReport}/>}
      </div>
    </section>
    {error?<p role="alert" className="error">{error}</p>:!snapshot?<p role="status">Loading field records…</p>:<>
      {loading&&<p className="avi-sr-only" role="status">Refreshing…</p>}
      {kind==='attendance_session'?<Attendance db={db} org={org} data={snapshot} {...{view,day,today,now}} onEdit={setEdit}/>:
        isReport?<Report {...{db,org,day,owner,revision}} data={snapshot} onEdit={setEdit}/>:
        kind==='visit_plan'?<Planner {...{rows,day,today,view,setDay}} workspace={snapshot} edit={setEdit} checkIn={id=>{
          if(snapshot.can_start_visit)onPlan(id);
        }}/>:<section className="field-record-section" aria-label="Field records">
          {kind==='visit'&&view==='Map View'&&snapshot.can_map?<VisitMap db={db} org={org} day={day}
            member={owner==='me'?snapshot.actor:owner||undefined}/>:kind==='visit'?
            <VisitRecords {...{rows,db,org,now}} workspace={snapshot} edit={setEdit}/>:
            view==='Calendar View'?<TaskCalendar {...{day,rows,starting,now}} workspace={snapshot} onEdit={setEdit} start={startTask}/>:
            <TaskCards {...{rows,starting,now}} workspace={snapshot} edit={setEdit} start={startTask}/>}
        </section>}
      {edit&&(()=>{
        const props={db,org,edit,workspace:snapshot,close:()=>setEdit(undefined),onSaved:(result:{id:string|null;lead?:{id:string;number:string}|null}={id:null})=>{
          setEdit(undefined);setMessage(kind==='visit'&&edit.action==='finish'?'Visit report saved.':kind==='visit_plan'&&edit.action==='create'?'Visit scheduled.':kind==='task'&&edit.action==='create'?'Task created.':'Saved.');
          setCheckedOutVisit(edit.action==='finish'&&kind==='visit'?edit.entry?.id:undefined);
          setCreatedLead(result.lead??undefined);refreshRows();onChanged();
        }};
        const editorKey=edit.action+(edit.entry?.id??edit.plan?.id??edit.lead?.id??edit.day??'');
        if(kind==='task'&&edit.action==='create')return <TaskCreate key={editorKey} {...props} day={edit.day}/>;
        if(kind==='visit'&&edit.action==='start'||kind==='visit_plan'&&edit.action==='create')
          return <VisitCheckIn key={editorKey} {...props} planning={kind==='visit_plan'}/>;
        return <FieldEntryEditor key={editorKey} {...props} kind={kind}/>;
      })()}
    </>}
  </div>;
}
