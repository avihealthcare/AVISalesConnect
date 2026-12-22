import { useState } from 'react';
import { AviIcon } from './AviIcon';
import { Avatar } from './FieldControls';
import { FieldCoordinates } from './FieldCoordinates';
import type { FieldEdit } from './FieldEntryEditor';
import { RecordFiles } from './RecordFiles';
import { taskTypeLabel } from './TaskCreate';
import { addDays, dateTime, indiaDay, interval, istTimestamp, timeOnly, weekStart, type Entry, type Evidence, type FieldDb, type FieldSnapshot } from './fieldModel';

const compactINR=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',notation:'compact',maximumFractionDigits:1});
const dayLabel=new Intl.DateTimeFormat('en-IN',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'});
const daysFor=(day:string)=>Array.from({length:7},(_,index)=>addDays(weekStart(day),index));
const dateLabel=(day:string)=>dayLabel.format(new Date(day+'T00:00:00Z'));
export const taskOpen=(entry:Entry)=>!['Completed','Cancelled'].includes(entry.status);
export const taskOverdue=(entry:Entry,now:number)=>Boolean(entry.planned_at&&Date.parse(entry.planned_at)<now&&taskOpen(entry));
export const matchesField=(query:string,...parts:(string|null|undefined)[])=>{
  const words=query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const content=parts.filter(Boolean).join(' ').toLowerCase();
  return words.every(word=>content.includes(word));
};

function Status({value,tone}:{value:string;tone?:string}) {
  const color=tone??(['Completed','Verified On-Site'].includes(value)?'green':
    ['Overdue','Rejected','Cancelled'].includes(value)?'rose':
    ['Location Exception','Pending Review','Pending','Rescheduled'].includes(value)?'amber':'sky');
  return <span className="field-status" data-tone={color}><span aria-hidden="true"/>{value}</span>;
}

function TaskHistory({entry}:{entry:Entry}) {
  if(!entry.history?.length&&!entry.details.completion_notes)return null;
  return <details className="field-history"><summary>Task history</summary>
    {entry.details.completion_notes&&<p>{entry.details.completion_notes}</p>}
    {entry.history?.map((event,index)=><p key={index}>
      {dateTime(event.details.previous_due_date)} → {dateTime(event.details.new_due_date)} · {event.details.reason}
      <small className="muted"> · {event.actor??'Team member'} · {dateTime(event.when)} IST</small>
    </p>)}
  </details>;
}

export function TaskCards({rows,workspace,now,edit,start,starting}:{rows:Entry[];workspace:FieldSnapshot;now:number;
  edit:(edit:FieldEdit)=>void;start:(entry:Entry)=>void;starting:string}) {
  if(!rows.length)return <p className="field-empty">No tasks match this view.</p>;
  return <ul className="field-task-list">{rows.map(entry=>{
    const overdue=taskOverdue(entry,now);
    const open=taskOpen(entry);
    const actionable=open&&workspace.can_update&&(!workspace.team_read_only||entry.owner_id===workspace.actor);
    const priority=entry.details.priority??'Medium';
    const related=entry.related_name??entry.account_name;
    const pending=starting===entry.id;
    return <li key={entry.id} className="field-task" data-accent={overdue?'High':priority}>
      {actionable?<button className="secondary field-task-check" type="button" aria-label={'Complete '+entry.title} disabled={pending}
        onClick={()=>edit({action:'complete',entry})}/>:<span className="field-task-check" aria-hidden="true">
        {entry.status==='Completed'&&<AviIcon name="check" size={15}/>}</span>}
      <div className="field-task-content">
        <div className="field-task-line"><strong>{entry.title}</strong>
          {entry.details.task_type&&<span className="field-tag">{taskTypeLabel(entry.details.task_type)}</span>}
          {related&&<span className="field-tag field-related"><AviIcon size={14} name={entry.related_kind==='tender'?'gavel':entry.related_kind==='lead'?'tasks':'building'}/>{related}</span>}
        </div>
        <div className="field-task-meta">
          {entry.planned_at&&<time dateTime={entry.planned_at}><AviIcon name="clock" size={14}/>{istTimestamp(entry.planned_at)}</time>}
          <Status value={overdue?'Overdue':entry.status==='Open'?'Pending':entry.status}/>
          <span className="field-priority-label" data-priority={priority}>{priority} priority</span>
          {entry.owner_name&&<span className="field-assignee"><Avatar name={entry.owner_name}/>{entry.owner_name}</span>}
        </div>
        {entry.details.description&&<p>{entry.details.description}</p>}
        {entry.details.automation==='demo_fleet'&&entry.parent_id&&<a className="link" href={'/demonstrations/'+entry.parent_id}>Open demonstration</a>}
        <TaskHistory entry={entry}/>
      </div>
      {actionable&&<div className="field-card-actions">
        {entry.status!=='In Progress'&&<button className="secondary field-outline-action" type="button" disabled={Boolean(starting)}
          onClick={()=>start(entry)}><span aria-hidden="true">▷</span>{pending?'Starting…':'Start'}</button>}
        <button className="secondary" type="button" disabled={pending} onClick={()=>edit({action:'reschedule',entry})}>
          <AviIcon name="calendar" size={14}/>Reschedule</button>
        <button className="secondary field-quiet-action" type="button" disabled={pending} onClick={()=>edit({action:'cancel',entry})}>
          <span aria-hidden="true">×</span>Cancel task</button>
      </div>}
    </li>;
  })}</ul>;
}

function EvidenceBadge({evidence}:{evidence:Evidence}) {
  const verified=evidence.verdict==='Verified On-Site'||evidence.verdict==='GPS captured';
  return <Status tone={verified?'green':'amber'} value={verified
    ? 'GPS Verified'+(evidence.accuracy_meters!=null?' (±'+Math.round(evidence.accuracy_meters)+'m)':'')
    : evidence.verdict}/>;
}

function VisitDetails({entry,workspace,db,org,close}:{entry:Entry;workspace:FieldSnapshot;db:FieldDb;org:string;close:()=>void}) {
  return <div className="field-visit-details">
    <div className="field-visit-detail-head"><strong>Visit Details</strong>
      <button className="secondary" type="button" onClick={close}>Close details</button></div>
    <dl className="lead-facts">
      {[
        ['Meeting outcome',entry.details.outcome],['Duration',entry.details.duration_minutes==null?null:entry.details.duration_minutes+' min'],
        ['Contacts met',entry.details.completion?.meeting_contacts??entry.details.contacts?.length],['Products discussed',entry.details.products?.map(product=>product.model).join(', ')],
        ['Requirements',entry.details.requirements],['Competitor information',entry.details.competition],['Next action',entry.details.next_action],
        ['Follow-up',entry.details.follow_up?dateTime(entry.details.follow_up)+' IST':null],['Preparation notes',entry.details.notes],
        ['GPS exception',entry.details.start_evidence?.exception],['Check-out GPS exception',entry.details.end_evidence?.exception],
        ['Checkout notes',entry.details.checkout_notes],['Location review',entry.details.location_review&&Object.values(entry.details.location_review).join(' · ')],
      ].filter(([,value])=>value!=null&&value!=='').map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    {entry.details.end_evidence&&<p>Check-out <EvidenceBadge evidence={entry.details.end_evidence}/></p>}
    {(entry.details.start_evidence?.accuracy_meters!=null||entry.details.end_evidence?.accuracy_meters!=null)&&
      <FieldCoordinates db={db} org={org} record={entry.id} revision={entry.version} visit/>}
    {entry.owner_id===workspace.actor&&(workspace.can_attach||workspace.can_download)&&
      <RecordFiles db={db} organization={org} record={entry.id} canUpload={workspace.can_attach}/>}
  </div>;
}

export function VisitRecords({rows,workspace,db,org,now,edit}:{rows:Entry[];workspace:FieldSnapshot;db:FieldDb;org:string;
  now:number;edit:(edit:FieldEdit)=>void}) {
  const [details,setDetails]=useState('');
  if(!rows.length)return <p className="field-empty">No visits match this view.</p>;
  return <div className="field-visit-list" role="table" aria-label="Field visits">
    <div role="row" className="field-visit-table-head">
      {['Hospital / Lead','Site & Contact','Purpose & GPS Status','Status','Time / Duration','Actions'].map(label=>
        <span role="columnheader" key={label}>{label}</span>)}
    </div>
    {rows.map(entry=>{
      const active=entry.status==='Open';
      const own=entry.owner_id===workspace.actor;
      const contact=entry.contact_name??entry.details.provisional_contact??entry.details.completion?.meeting_contacts;
      const leadValue=Number(entry.visit_lead_value??0);
      const visitSubtitle=entry.visit_lead_title&&leadValue>0?compactINR.format(leadValue):
        [entry.account_city??entry.details.provisional_city,entry.account_state].filter(Boolean).join(', ');
      const minutes=Math.max(0,Math.floor((now-Date.parse(entry.planned_at??entry.created_at))/60_000));
      const relative=minutes<1?'Just now':minutes<60?minutes+(minutes===1?' min ago':' mins ago'):
        minutes<1440?Math.floor(minutes/60)+' hr ago':dateTime(entry.planned_at);
      return <div className="field-visit-group" role="rowgroup" key={entry.id}>
        <div className="field-visit-row" role="row" data-active={active}>
          <div role="cell" className="phone-only visit-meta">
            <span>{entry.details.purpose??entry.title}</span> •
            {entry.details.start_evidence?<EvidenceBadge evidence={entry.details.start_evidence}/>:<span>No GPS evidence</span>} •
            <time dateTime={entry.planned_at??entry.created_at}>{relative}</time>
            {active&&<small aria-label="Elapsed visit time">{interval(entry.planned_at,now)}</small>}
          </div>
          <div className="visit-row-identity" role="cell"><span className="visit-row-mark"><AviIcon name={entry.visit_lead_title?'tasks':'building'} size={17}/></span>
            <div><strong>{entry.visit_lead_title??entry.account_name??entry.title}</strong>
              {visitSubtitle&&<small>{visitSubtitle}</small>}
              {!own&&entry.owner_name&&<small>{entry.owner_name}</small>}
            </div></div>
          <div role="cell" className="field-visit-cell">
            {entry.site_name&&<span className="field-tag">{entry.site_name}</span>}
            {contact&&<small>{[contact,entry.contact_role].filter(Boolean).join(' · ')}</small>}
            {!contact&&!entry.site_name&&<small>—</small>}
          </div>
          <div role="cell" className="field-visit-cell">
            <span className="field-tag">{entry.details.purpose??entry.title}</span>
            {entry.details.start_evidence&&<EvidenceBadge evidence={entry.details.start_evidence}/>}
          </div>
          <div role="cell"><Status value={active?'Active':entry.status}/></div>
          <div role="cell" className="field-visit-cell">
            <time dateTime={entry.planned_at??entry.created_at} title={dateTime(entry.planned_at)+' IST'}>{relative}</time>
            {active?<small className="visit-elapsed" aria-label="Elapsed visit time">{interval(entry.planned_at,now)}</small>:
              entry.details.duration_minutes!=null&&<small>{entry.details.duration_minutes} min</small>}
          </div>
          <div role="cell" className="field-card-actions">
            {active&&own&&workspace.can_update?<button type="button" className="secondary field-outline-action"
              onClick={()=>edit({action:'finish',entry})}>Check Out</button>:
              <button type="button" className="secondary" aria-expanded={details===entry.id}
                onClick={()=>setDetails(details===entry.id?'':entry.id)}>View Details</button>}
            {!own&&entry.status==='Pending Review'&&workspace.can_update&&!workspace.team_read_only&&
              <button type="button" className="secondary" onClick={()=>edit({action:'review_location',entry})}>Review Location Exception</button>}
          </div>
        </div>
        {details===entry.id&&<div role="row"><div role="cell" aria-colspan={6}><VisitDetails {...{entry,workspace,db,org}}
          close={()=>setDetails('')}/></div></div>}
      </div>;
    })}
  </div>;
}

export function Planner({rows,workspace,day,today,view,setDay,edit,checkIn,desktop}:{desktop:boolean;rows:Entry[];workspace:FieldSnapshot;day:string;today:string;
  view:string;setDay:(day:string)=>void;edit:(edit:FieldEdit)=>void;checkIn:(id:string)=>void}) {
  const days=daysFor(day);
  const ordered=[...rows].sort((a,b)=>Date.parse(a.planned_at??'')-Date.parse(b.planned_at??''));
  const scheduled=rows.filter(row=>row.status==='Planned');
  const counts=[
    ['Scheduled',scheduled.length,'calendar'],['Today’s Visits',rows.filter(row=>row.planned_at&&indiaDay(row.planned_at)===today).length,'pin'],
    ['Demos Planned',scheduled.filter(row=>row.details.purpose==='Product Demonstration').length,'presentation'],
    ['Pending Follow-ups',scheduled.filter(row=>row.details.purpose==='Lead Follow-up').length,'tasks'],
  ] as const;
  const renderDay=(date:string,button:boolean)=>{
    const visits=ordered.filter(entry=>entry.planned_at&&indiaDay(entry.planned_at)===date);
    return <section className="planner-day" data-today={date===today} key={date}>
      {desktop&&button&&workspace.can_create?<button type="button" className="secondary planner-day-heading"
        aria-label={'Plan visit on '+dateLabel(date)} onClick={()=>edit({action:'create',day:date})}>
        {dateLabel(date)}<AviIcon name="add" size={14}/></button>:<h3 className="planner-day-heading">{dateLabel(date)}</h3>}
      {visits.map(entry=><article className="planner-visit" key={entry.id}>
        <time dateTime={entry.planned_at??undefined}><AviIcon name="clock" size={13}/> {timeOnly(entry.planned_at).toUpperCase()} – {timeOnly(entry.ended_at).toUpperCase()} IST</time>
        <strong>{entry.account_name??entry.title}</strong>
        <p>{entry.details.purpose??entry.title}</p>
        {(entry.site_name||entry.contact_name||entry.details.provisional_contact)&&<small>
          {[entry.site_name,entry.contact_name??entry.details.provisional_contact].filter(Boolean).join(' · ')}</small>}
        <div className="planner-meta"><Status value={entry.status}/>{entry.details.priority&&<small>{entry.details.priority}</small>}</div>
        {entry.status==='Planned'&&entry.owner_id===workspace.actor&&<div className="field-card-actions">
          {date===today&&workspace.can_start_visit&&<button type="button" className="secondary field-outline-action" onClick={()=>checkIn(entry.id)}>Check In →</button>}
          {workspace.can_update&&<button type="button" className="secondary" onClick={()=>edit({action:'reschedule',entry})}>Reschedule</button>}
        </div>}
      </article>)}
      {!visits.length&&<p className="planner-empty">{desktop?'No visits':'No visits scheduled for this day.'}</p>}
    </section>;
  };
  return <>
    <dl className="planner-kpis">{counts.map(([label,count,icon],index)=><div key={label}><AviIcon name={icon}/><dt><span className="wide-label">{label}</span><span className="phone-only">{['Planned','Today','Demos','Follow-ups'][index]}</span></dt><dd>{count}</dd></div>)}</dl>
    <div className="planner-strip" role="group" aria-label="Week dates">{days.map((date,index)=>
      <button key={date} type="button" className="secondary" aria-pressed={day===date} aria-label={dateLabel(date)} onClick={()=>setDay(date)}><span className="wide-label">{dateLabel(date)}</span>
        <span className="phone-only">{'MTWTFSS'[index]}<b>{Number(date.slice(-2))}</b></span></button>)}</div>
    {view==='Week'?<>
      <div className="planner-grid">{days.map(date=>renderDay(date,true))}</div>
      <div className="planner-mobile-agenda">{renderDay(day,true)}</div>
    </>:view==='Day'?<div className="planner-agenda">{renderDay(day,true)}</div>:<>
      <div className="planner-agenda planner-week-agenda">
        {days.filter(date=>ordered.some(entry=>entry.planned_at&&indiaDay(entry.planned_at)===date)).map(date=>renderDay(date,true))}
        {!ordered.length&&<p className="field-empty">No visits are scheduled for this week.</p>}
      </div>
      <div className="planner-mobile-agenda">{renderDay(day,true)}</div>
    </>}
  </>;
}
