import { FieldLinkedRecords } from './FieldLinkedRecords';
import { DemoHistory } from './DemoHistory';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '../../../packages/domain/database.types';
import { telephone, waLink } from './customerModel';
import { RecordFiles } from './RecordFiles';
import { cardExtras } from './visitingCardModel';
import { LeadDialog } from './LeadEditor';
import { AviIcon } from './AviIcon';
import { addDays, indiaDay, type Entry, type FieldSnapshot } from './fieldModel';
import type { Demonstration } from './demoModel';
import { activityTypes, commandError, dateTime, inputTime, label, money, options, readFields, readTime, type LeadDetail, type LeadEvent, type Product, type Workspace } from './leadModel';

const tabs = ['Overview','Products and Requirements','Contacts','Activity Timeline','Related','Follow-ups','Field Visits','Demonstrations','Documents','Status History'];
const desktopTabs = ['Overview','Equipment & Quotes','Activity & Visits','Documents & Duplicates'];
const tabAliases:Record<string,string> = {
  'Products and Requirements':'Equipment & Quotes', 'Activity Timeline':'Activity & Visits', 'Follow-ups':'Activity & Visits',
  'Field Visits':'Activity & Visits', Demonstrations:'Activity & Visits', 'Status History':'Activity & Visits',
  Documents:'Documents & Duplicates',
};
const milestones = [
  {title:'New Inquiry', stages:['new','contact_pending']},
  {title:'Contacted', stages:['contacted']},
  {title:'Requirement', stages:['understanding','qualified']},
  {title:'Demo', stages:['demo_requested','demo_completed']},
  {title:'Quotation', stages:['quote_submitted','quote_requested','negotiation','purchase_approval','order_confirmed']},
  {title:'Closed Won', stages:['won']},
] as const;

function milestoneIndex(code:string, behavior?:string|null) {
  const index=milestones.findIndex(({stages})=>stages.some(stage=>stage===code));
  return index>=0?index:behavior==='won'?5:behavior==='qualified'?2:behavior==='active'?1:behavior==='new'?0:-1;
}

function PopulatedFacts({rows}:{rows:[string,ReactNode][]}) {
  const values=rows.filter(([,value])=>value!==null&&value!==undefined&&value!==''&&value!=='—');
  return values.length?<dl className="lead-desktop-facts">{values.map(([key,value])=>
    <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>:null;
}
function websiteLink(value?:string|null) {
  if(!value)return null;
  try{
    const address=new URL(value.includes('://')?value:'https://'+value);
    return address.protocol==='https:'||address.protocol==='http:'?<a href={address.href} target="_blank" rel="noopener noreferrer">{value}</a>:value;
  }catch{return value;}
}
function DesktopPath({workspace,stage,select}:{workspace:Workspace;stage:string;select?:(code:string)=>void}) {
  const active=workspace.catalog.find(item=>item.kind==='stage'&&item.code===stage);
  const index=milestoneIndex(stage,active?.behavior);
  return <section className="lead-desktop-path" aria-label="Sales path"><ol>{milestones.map(({title,stages},step)=>{
    const code=stages.find(key=>workspace.catalog.some(item=>item.kind==='stage'&&item.code===key&&item.active));
    return <li key={title} data-complete={index>step}>
      {select&&code&&step!==index?<button className="secondary" type="button" onClick={()=>select(code)}>{title}</button>
        :<span aria-current={index===step?'step':undefined}>{index===step&&<AviIcon name="check-circle" size={14}/>} {title}</span>}
    </li>;
  })}</ol></section>;
}
const relatedTypes: Record<string,string> = {'Follow-ups':'task','Field Visits':'visit','Demonstrations':'demo'};
const recordLabels: Record<string,string> = { task:'Follow-up',visit:'Visit',demo:'Demonstration' };
const relatedEvents: Record<string,string[]> = {'Follow-ups':['Follow-up','Follow-up scheduled'],'Field Visits':['Visit'],
  'Demonstrations':['Demonstration','Demo scheduled','Demo evaluation']};

function Facts({ rows }: { rows: [string,string | number | null | undefined][] }) {
  return <dl className="lead-facts">{rows.map(([key,value]) => <div key={key}><dt>{key}</dt><dd>{value ?? '—'}</dd></div>)}</dl>;
}
function ProductRows({ rows }: { rows: Product[] }) {
  return rows.length ? <div className="table-scroll"><table className="lead-table"><thead><tr>
    <th scope="col">Category</th><th scope="col">Model</th><th scope="col">Quantity</th><th scope="col">Estimated unit price</th><th scope="col">Specifications</th>
  </tr></thead><tbody>{rows.map((product,index) => <tr key={index}>
    <td>{product.category}</td><td>{product.model}</td><td>{product.quantity}</td><td>{money(product.estimated_unit_price)}</td><td>{product.requirements || '—'}</td>
  </tr>)}</tbody></table></div> : <p className="muted">No itemized products.</p>;
}
function Timeline({ events, workspace }: { events: LeadEvent[]; workspace: Workspace }) {
  return events.length ? <ul className="lead-timeline">{events.map((entry,index) => {
    const details = entry.details;
    return <li key={index}><div><strong>{entry.kind}</strong><span>{dateTime(entry.occurred_at)}{entry.actor && ` · ${entry.actor}`}</span></div>
      {details.summary && <p>{details.demo_id ? <a href={'/demonstrations/'+details.demo_id}>{details.summary}</a> : details.summary}</p>}
      {details.notes && <p>{details.notes}</p>}
      {details.stage && <p>{details.previous_stage && `${label(workspace,'stage',String(details.previous_stage))} → `}{label(workspace,'stage',String(details.stage))}</p>}
      {['Assignment','Staff handover'].includes(entry.kind) && <p>{details.previous_owner ?? 'Unassigned'} → {details.new_owner ?? 'Unassigned'}</p>}
      {details.due_at && <p>Due {dateTime(String(details.due_at))}</p>}
      {details.inquiry && <p>Original inquiry {details.inquiry}</p>}
      {details.loss_reason && <p>{label(workspace,'loss',String(details.loss_reason))}</p>}
      {details.reason && <p>{details.reason}</p>}
    </li>;
  })}</ul> : <p className="muted">No activity recorded.</p>;
}

export function StageChange({ workspace, lead, initialStage, onClose, save, busy, error }: {
  workspace: Workspace; lead: LeadDetail; initialStage?:string; onClose: () => void; save: (action: string, input: Json) => Promise<void>; busy: boolean; error: string;
}) {
  const behavior = workspace.catalog.find(item => item.kind === 'stage' && item.code === lead.data.sales_stage)?.behavior;
  const reopen = ['won','lost','closed'].includes(behavior ?? '');
  const available = options(workspace,'stage').filter(item => item.code !== lead.data.sales_stage &&
    (!reopen || !['won','lost','closed'].includes(item.behavior ?? '')));
  const [stage, setStage] = useState(available.some(item=>item.code===initialStage)?initialStage??'':'');
  const lost = available.find(item => item.code === stage)?.behavior === 'lost';
  const closed = available.find(item => item.code === stage)?.behavior === 'closed';
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = readFields(event.currentTarget);
    void save(reopen ? 'reopen' : 'stage',{ ...values,follow_up:readTime(values.follow_up),id:lead.data.id,version:lead.data.row_version });
  }
  return <LeadDialog title={reopen ? 'Reopen Lead' : 'Change Sales Stage'} onClose={onClose}>
    <form className="lead-form" onSubmit={submit}>
      <label>Move to stage<select name="stage" value={stage} onChange={event => setStage(event.target.value)} required>
        <option value="">Select stage</option>{available.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
      </select></label>
      {lost && <label>Lost lead reason<select name="loss_reason" required defaultValue="">
        <option value="">Select reason</option>{options(workspace,'loss').map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
      </select></label>}
      {lost && <label>Competitor<input name="competitor" defaultValue={lead.data.competitor ?? ''} maxLength={200} /></label>}
      <label>{reopen ? 'Reopening reason' : 'Reason'}<textarea name="reason" maxLength={1000} required={reopen || closed} /></label>
      <label>Next action<input name="next_action" maxLength={500} defaultValue={lead.data.next_action ?? ''} /></label>
      <label>Next follow-up date (device time)<input name="follow_up" type="datetime-local" /></label>
      {lead.data.next_action_due_at&&<label>Reason if rescheduling<textarea name="reschedule_reason" maxLength={1000}/></label>}
      {error && <p role="alert" className="error">{error}</p>}
      <div className="lead-form-actions"><button className="secondary" type="button" onClick={onClose}>Cancel</button>
        <button disabled={busy}>{reopen ? 'Reopen Lead' : 'Update Stage'}</button></div>
    </form>
  </LeadDialog>;
}

function SalesPath({ workspace, stage, select }: {
  workspace:Workspace;stage:string;select?: (code:string)=>void;
}) {
  const track=useRef<HTMLOListElement>(null);
  const current=useRef<HTMLLIElement>(null);
  useEffect(()=>{
    const row=track.current, active=current.current;
    if(row&&active) row.scrollLeft=active.offsetLeft-row.offsetLeft-(row.clientWidth-active.clientWidth)/2;
  },[stage]);
  return <section className="avi-lead-path" aria-labelledby="avi-stage-label">
    <div><h2 id="avi-stage-label">Sales path</h2><span className="muted">Current stage · {label(workspace,'stage',stage)}</span></div>
    <ol ref={track}>{options(workspace,'stage',stage).map(item=><li key={item.code} ref={item.code===stage?current:undefined}>
      {select&&item.active&&item.code!==stage?<button type="button" className="secondary" onClick={()=>select(item.code)}>{item.label}</button>
        : <span aria-current={item.code===stage?'step':undefined}>{item.label}</span>}
    </li>)}</ol>
  </section>;
}

type SavedCard = {lead_id:string;details:Record<string,string|null>;has_back:boolean;contact:string|null;created_at:string};
function LeadCardDetails({ db, organization, lead, documents }: {
  db:SupabaseClient<Database>;organization:string;lead:string;documents?:boolean;
}) {
  const [cards,setCards] = useState<SavedCard[]>();
  const [failed,setFailed] = useState(false);
  useEffect(()=>{
    let current=true;
    void db.rpc('read_lead_cards',{p_org:organization,p_id:lead}).then(result=>{
      if(!current)return;
      if(result.error)setFailed(true);
      else setCards(result.data as unknown as SavedCard[]);
    });
    return ()=>{current=false;};
  },[db,organization,lead]);
  if(failed)return <p className="muted" role="status">Visiting card details are unavailable.</p>;
  if(!cards?.length)return null;
  return <section className="lead-section" aria-label="Visiting cards"><h3>Visiting cards</h3>
    {documents ? <ul className="records">{cards.map(card=><li key={card.lead_id}>
      <strong>{card.has_back?'Original front and back':'Original front side'}</strong>
      <p>{dateTime(card.created_at)} · Privately retained</p>
    </li>)}</ul> : cards.map(card=><Facts key={card.lead_id} rows={[
      ...cardExtras.flatMap(([name,title])=>card.details[name]?[[title,card.details[name]] as [string,string]]:[]),
      ...(card.contact ? [['Linked contact',card.contact] as [string,string]] : []),
    ]}/>)}
  </section>;
}

type ActivityFilter = 'All activity'|'Calls & notes'|'Follow-ups'|'Visits'|'Demonstrations'|'Status history';
const activityFilters:ActivityFilter[]=['All activity','Calls & notes','Follow-ups','Visits','Demonstrations','Status history'];
function activityGroup(kind:string):Exclude<ActivityFilter,'All activity'> {
  if(['Follow-up','Follow-up scheduled'].includes(kind))return 'Follow-ups';
  if(kind==='Visit')return 'Visits';
  if(['Demonstration','Demo scheduled','Demo evaluation'].includes(kind))return 'Demonstrations';
  if(['Call','Meeting','Note','Quotation','Order'].includes(kind))return 'Calls & notes';
  return 'Status history';
}
function useLeadTasks(db:SupabaseClient<Database>,organization:string,id:string,version:number,enabled:boolean) {
  const [tasks,setTasks]=useState<Entry[]>([]);
  useEffect(()=>{
    if(!enabled)return;
    const controller=new AbortController();
    void db.rpc('field_workspace',{p_org:organization,p_kind:'task',p_query:{lead:id}})
      .abortSignal(controller.signal).then(result=>{
        if(!controller.signal.aborted&&!result.error&&result.data)setTasks((result.data as unknown as FieldSnapshot).rows);
      },()=>{});
    return ()=>controller.abort();
  },[db,organization,id,version,enabled]);
  return tasks;
}
function LeadDesktopActivity({db,organization,lead,workspace,timeline,tasks}:{db:SupabaseClient<Database>;organization:string;
  lead:LeadDetail;workspace:Workspace;timeline:LeadEvent[];tasks:Entry[]}) {
  const [filter,setFilter]=useState<ActivityFilter>('All activity');
  const [history,setHistory]=useState<Entry[]>([]);
  const [period,setPeriod]=useState(0);
  const [demos,setDemos]=useState<Demonstration[]>([]);
  const [visitPaging,setVisitPaging]=useState(false);
  const [visitAvailable,setVisitAvailable]=useState(false);
  const id=lead.data.id, version=lead.data.row_version;

  useEffect(()=>{
    const controller=new AbortController();
    void db.rpc('demo_workspace',{p_org:organization,p_lead:id}).abortSignal(controller.signal).then(result=>{
      if(!controller.signal.aborted&&!result.error&&result.data)setDemos(result.data as unknown as Demonstration[]);
    },()=>{});
    return ()=>controller.abort();
  },[db,organization,id,version]);

  useEffect(()=>{
    const controller=new AbortController();
    const through=addDays(indiaDay(),-90*period);
    setVisitPaging(true);
    void db.rpc('field_workspace',{p_org:organization,p_kind:'visit',p_query:{lead:id,from:addDays(through,-89),through}})
      .abortSignal(controller.signal).then(result=>{
        if(controller.signal.aborted)return;
        setVisitPaging(false);
        setVisitAvailable(!result.error&&!!result.data);
        if(result.error||!result.data)return;
        const rows=(result.data as unknown as FieldSnapshot).rows;
        setHistory(previous=>period===0?rows:[...new Map([...previous,...rows].map(item=>[item.id,item])).values()]);
      },()=>{if(!controller.signal.aborted)setVisitPaging(false);});
    return ()=>controller.abort();
  },[db,organization,id,version,period]);

  const known=new Set([...tasks,...history,...demos].map(row=>row.id));
  const linkedEvents=(rows:Entry[],kind:string):LeadEvent[]=>rows.map(row=>({kind,
    occurred_at:row.ended_at??row.planned_at??row.created_at,actor:row.owner_name,
    details:{summary:row.title,notes:[row.status,row.details.outcome].filter(Boolean).join(' · ')}}));
  const activity:LeadEvent[]=[
    ...timeline,
    ...lead.related.filter(row=>row.kind!=='quotation'&&!known.has(row.id)).map(row=>({
      kind:recordLabels[row.kind]??row.kind,occurred_at:row.planned_at??row.created_at,actor:null,
      details:{summary:row.title,notes:[row.status,row.reference].filter(Boolean).join(' · ')},
    })),
    ...linkedEvents(tasks,'Follow-up'),...linkedEvents(history,'Visit'),
    ...demos.map(row=>({kind:'Demonstration',occurred_at:row.actual_start_date??row.requested_start_date??row.created_at,
      actor:row.salesperson,details:{summary:row.product_model,notes:`${row.demo_code} · ${row.status}`,demo_id:row.id}})),
  ].filter(item=>filter==='All activity'||activityGroup(item.kind)===filter)
    .sort((a,b)=>Date.parse(b.occurred_at)-Date.parse(a.occurred_at));

  return <section className="lead-desktop-card" aria-label="Lead activity stream">
    <div className="lead-activity-filters" aria-label="Activity filters">{activityFilters.map(choice=>
      <button type="button" className="secondary" key={choice} aria-pressed={filter===choice} onClick={()=>setFilter(choice)}>{choice}</button>)}</div>
    <Timeline events={activity} workspace={workspace}/>
    {visitAvailable&&(filter==='All activity'||filter==='Visits')&&<button type="button" className="secondary" disabled={visitPaging}
      onClick={()=>setPeriod(value=>value+1)}>{visitPaging?'Loading visits…':'Show older visits'}</button>}
  </section>;
}

export function LeadDetailView({ db, organization, lead, workspace, tab: activeTab, setTab, back, edit, changeStage, mutate, busy, error, startCall, canConvert,
  desktop, scheduleVisit, reassign, archive }: {
  db: SupabaseClient<Database>; organization: string; lead: LeadDetail; workspace: Workspace; tab: string; setTab: (tab: string) => void;
  back: () => void; edit: (addProduct?:boolean) => void; desktop:boolean; scheduleVisit?:()=>void; reassign?:()=>void; archive?:()=>void; changeStage: (code?:string) => void; mutate: (action: string,input: Json) => Promise<boolean>; busy: boolean; error: string; startCall:boolean; canConvert:boolean;
}) {
  const {data} = lead;
  const tasks=useLeadTasks(db,organization,data.id,data.row_version,desktop);
  const stage = workspace.catalog.find(item => item.kind === 'stage' && item.code === data.sales_stage);
  const isClosed = ['won','lost','closed'].includes(stage?.behavior ?? '');
  const backwardTabs:Record<string,string>={'Equipment & Quotes':'Products and Requirements','Activity & Visits':'Activity Timeline','Documents & Duplicates':'Documents'};
  const tab=desktop?(desktopTabs.includes(activeTab)?activeTab:tabAliases[activeTab]??'Overview'):(backwardTabs[activeTab]??activeTab);
  const timeline=desktop?lead.timeline:[...lead.timeline,...lead.related.map(record=>({
    kind:recordLabels[record.kind],occurred_at:record.created_at,actor:null,
    details:{summary:record.title,notes:[record.status,record.reference].filter(Boolean).join(' · ')},
  }))].sort((first,second)=>Date.parse(second.occurred_at)-Date.parse(first.occurred_at));
  const [logging, setLogging] = useState(startCall);
  const [activityPreset,setActivityPreset]=useState(startCall?'Call':'');
  const [nextAction,setNextAction]=useState(false);
  const [confirmConvert,setConfirmConvert]=useState(false);
  const convertKey=useRef<{version:number;key:string} | null>(null);
  const phone=telephone(data.mobile??data.contact_route);
  const email=data.email??(data.contact_route?.includes('@')?data.contact_route:undefined);
  const whatsapp=waLink(data.mobile??data.contact_route);
  const qualified=canConvert&&data.lifecycle==='Qualified'&&Boolean(data.account_id)&&!isClosed;
  const relatedCards=[
    ['Products and Requirements',lead.products.length,'Product lines'],['Contacts',data.contact_person||data.mobile||data.email?1:0,'Primary contact'],
    ...Object.entries(relatedTypes).map(([name,kind])=>[name,name==='Demonstrations'?null:lead.related.filter(item=>item.kind===kind).length,'Linked records']),
    ['Documents',null,'Private files'],['Status History',null,'Stage and assignment history'],
  ] as const;
  const schedule=lead.can_edit&&!isClosed&&Boolean(stage?.active);
  function beginActivity(kind:string) {setActivityPreset(kind);setLogging(true);setTab('Activity Timeline');}
  const [merge, setMerge] = useState<string>();
  const [duplicateDismissed,setDuplicateDismissed]=useState(false);
  const [convertNotice, setConvertNotice] = useState('');
  const [converting, setConverting] = useState(false);
  function log(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = readFields(event.currentTarget);
    void mutate('activity',{id:data.id,version:data.row_version,kind:values.kind,summary:values.summary,occurred_at:readTime(values.occurred_at)})
      .then(success => { if (success) setLogging(false); });
  }
  async function convert() {
    if(converting||!qualified) return;
    setConverting(true);setConvertNotice('');
    if(convertKey.current?.version!==data.row_version) convertKey.current={version:data.row_version,key:crypto.randomUUID()};
    try {
      const {error}=await db.rpc('progress_lead',{p_org:organization,p_id:data.id,p_key:convertKey.current.key,
        p_version:data.row_version,p_action:'convert',p_input:{}});
      if(error) {setConvertNotice(commandError(error));return;}
      convertKey.current=null;
      setConfirmConvert(false);setConvertNotice('Opportunity created.');
      await mutate('refresh',{});
    } catch { setConvertNotice('The conversion could not be confirmed. Retry to check the result.'); }
    finally {setConverting(false);}
  }
  const activityForm=logging && <form onSubmit={log} className="lead-inline-form">
          <label>Activity type<select name="kind" key={activityPreset} defaultValue={activityPreset||activityTypes[0]}>{activityTypes.map(kind => <option key={kind}>{kind}</option>)}</select></label>
          <label>Occurred at (device time)<input name="occurred_at" type="datetime-local" /></label>
          <label className="lead-span">Activity summary<textarea name="summary" required maxLength={2000} /></label>
          <button disabled={busy} type="submit">Save Activity</button>
        </form>;
  const documents=<>        <LeadCardDetails db={db} organization={organization} lead={data.id} documents/>
        {(lead.can_attach || lead.can_download) ? <RecordFiles db={db} organization={organization} record={data.id} canUpload={lead.can_attach} />
          : <p className="muted">Your file permissions do not allow viewing or uploading attachments for this lead.</p>}
      </>;
  const originalInquiries=lead.inquiries.length > 0 && <section className="lead-section"><h3>Original merged inquiries</h3>
          {lead.inquiries.map(inquiry => <details key={inquiry.number}>
            <summary>{inquiry.number} · {inquiry.customer}</summary>
            <p>{label(workspace,'source',inquiry.source)} · {dateTime(inquiry.received_at)}{inquiry.external_reference && ` · ${inquiry.external_reference}`}</p>
            {inquiry.description && <p className="requirement">{inquiry.description}</p>}
            {inquiry.requirements && <p className="requirement">{inquiry.requirements}</p>}
            <ProductRows rows={inquiry.products} />
          </details>)}</section>;
  const quoted=lead.related.filter(item=>item.kind==='quotation'||item.kind==='financial_reference');
  const selectedMatch=lead.duplicates.find(item=>item.id===merge);
  const stageIndex=milestoneIndex(data.sales_stage,stage?.behavior);
  const nextMilestone=milestones[stageIndex+1]?.stages.find(code=>workspace.catalog.some(item=>item.kind==='stage'&&item.code===code&&item.active));
  const owner=lead.owner_name??'Unassigned';
  const nextTask=tasks.filter(row=>row.planned_at&&Date.parse(row.planned_at)>=Date.now()&&
    !['Completed','Cancelled'].includes(row.status))
    .sort((a,b)=>a.planned_at!.localeCompare(b.planned_at!))[0];
  const taskComesFirst=nextTask&&(!data.next_action_due_at||Date.parse(data.next_action_due_at)>Date.parse(nextTask.planned_at!));
  const nextDate=taskComesFirst?nextTask.planned_at:data.next_action_due_at;
  const nextTitle=taskComesFirst?nextTask.title:data.next_action??(nextDate?'Follow-up':'No follow-up planned');
  const ownerInitials=owner.split(/\s+/).slice(0,2).map(word=>word[0]).join('').toUpperCase();

  return <>
    <button className="link lead-back" type="button" onClick={back}>← Back to leads</button>
    {desktop?<div className="lead-desktop-detail">
      <header className="lead-desktop-card lead-desktop-header">
        <div className="lead-desktop-heading"><div>
          <span className="lead-id-pill">{lead.number}</span><h1>{data.prospect_name}</h1>
          <div className="lead-tags">
            <span className="lead-badge" data-tone={stage?.behavior}>{stage?.label??data.sales_stage}</span>
            {data.lifecycle==='Qualified'&&<span className="lead-badge" data-tone="won">Qualified</span>}
            <span className="lead-owner-chip"><span aria-hidden="true">{ownerInitials}</span>{owner}</span>
          </div>
        </div><div className="lead-actions lead-desktop-actions">
          {lead.can_edit&&<button className="secondary" type="button" onClick={()=>beginActivity('Call')}>Log Call</button>}
          {schedule&&scheduleVisit&&<button className="secondary" type="button" onClick={scheduleVisit}>Schedule Visit</button>}
          {lead.can_edit&&<button className="secondary" type="button" onClick={()=>edit()}>Edit Lead</button>}
          {lead.can_edit&&(!isClosed||lead.can_reopen)&&<button className="avi-primary" type="button"
            onClick={()=>changeStage(isClosed?undefined:nextMilestone)}>{isClosed?'Reopen Lead':'Advance Stage →'}</button>}
          {(reassign||archive||qualified)&&<details className="avi-action-menu"><summary aria-label="More lead actions">⋯</summary><div>
            {reassign&&<button className="secondary" type="button" onClick={reassign}>Reassign Lead</button>}
            {archive&&<button className="secondary lead-delete-option" type="button" onClick={archive}>Delete Lead</button>}
            {qualified&&<button className="secondary" type="button" onClick={()=>{setConvertNotice('');setConfirmConvert(true);}}>Convert Lead</button>}
          </div></details>}
        </div></div>
        {convertNotice&&!confirmConvert&&<p role="status">{convertNotice}</p>}
        <DesktopPath workspace={workspace} stage={data.sales_stage} select={lead.can_edit&&!isClosed?changeStage:undefined}/>
      </header>
      <div className="lead-desktop-split">
        <section className="lead-desktop-main" aria-label="Lead detail workspace">
          <nav aria-label="Lead details" className="lead-desktop-tabs">{desktopTabs.map(name=>
            <button className="secondary" type="button" key={name} aria-current={tab===name?'page':undefined}
              onClick={()=>{setLogging(false);setTab(name);}}>{name}
              {name==='Documents & Duplicates'&&lead.duplicates.length>0&&<span aria-label={`${lead.duplicates.length} potential duplicates`}>{lead.duplicates.length}</span>}
            </button>)}</nav>
          {tab==='Overview'&&<>
            {lead.duplicates.length>0&&!duplicateDismissed&&<div className="lead-duplicate-banner">
              <strong>{lead.duplicates.length} Potential {lead.duplicates.length===1?'Duplicate':'Duplicates'} Found</strong>
              <div><button type="button" className="link" onClick={()=>workspace.can_manage&&lead.duplicates.length===1
                ?setMerge(lead.duplicates[0].id):setTab('Documents & Duplicates')}>{workspace.can_manage?'View Match & Merge →':'View matches →'}</button>
                <button type="button" className="secondary" aria-label="Dismiss duplicate alert" onClick={()=>setDuplicateDismissed(true)}>×</button></div>
            </div>}
            <section className="lead-desktop-card"><h2>Lead &amp; Hospital Profile</h2>
              <PopulatedFacts rows={[
                ['Lead Source',label(workspace,'source',data.source_key)],['Territory',workspace.territories.find(item=>item.id===lead.territory)?.name],
                ['Address',data.hospital_address||[data.city,data.state,data.country].filter(Boolean).join(', ')],['Pincode',data.pincode],
                ['Customer Type',data.customer_type],['Website',websiteLink(data.website)],['Created',dateTime(data.ingested_at)],['Created By',lead.created_name],
                ['External inquiry reference',data.external_reference],['Received',data.received_at!==data.ingested_at?dateTime(data.received_at):null],
              ]}/>
              {(data.description||data.requirement_text)&&<div className="lead-requirement-callout"><h3>Requirement / Description</h3>
                {data.description&&<p>{data.description}</p>}
                {data.requirement_text&&data.requirement_text!==data.description&&<p>{data.requirement_text}</p>}
              </div>}
              {data.source_key==='visiting_card'&&<LeadCardDetails db={db} organization={organization} lead={data.id}/>}
            </section>
            <section className="lead-desktop-card"><h2>Commercial &amp; Timeline</h2>
              <PopulatedFacts rows={[
                ['Estimated Budget',money(data.budget)],['Expected Order Value',money(data.expected_value)],['Expected Purchase Date',data.expected_purchase_on],
                ['Conversion Probability',data.probability!=null?`${data.probability}%`:null],['Competitor',data.competitor],
                ['Last Updated',dateTime(data.updated_at)],['Updated By',lead.updated_name],['Estimated units from demo',data.demo_estimated_quantity],
                ['Lost reason',data.loss_reason?label(workspace,'loss',data.loss_reason):null],
              ]}/>
            </section>
          </>}
          {tab==='Equipment & Quotes'&&<>
            <section className="lead-desktop-card"><h2>Equipment Requirements</h2>
              {lead.products.length?<ul className="lead-equipment-detail">{lead.products.map((product,index)=>
                <li key={index}><strong>{product.model||product.category}</strong>
                  <small>{[product.model&&product.category,product.quantity!=null?`${product.quantity} units`:null,
                    product.estimated_unit_price!=null?money(product.estimated_unit_price)+' / unit':null].filter(Boolean).join(' · ')}</small>
                  {product.requirements&&<p>{product.requirements}</p>}</li>)}</ul>:<p className="muted">No itemized equipment.</p>}
              {data.requirement_text&&<p className="lead-requirement-callout">{data.requirement_text}</p>}
            </section>
            <section className="lead-desktop-card"><h2>Quotations &amp; Orders</h2>
              {quoted.length>0?<ul className="records">{quoted.map(item=><li key={item.id}><strong>{item.title}</strong>
                <small>{[item.reference,item.status,dateTime(item.planned_at??item.created_at)].filter(Boolean).join(' · ')}</small></li>)}</ul>:
                <p className="muted">No linked quotations or orders.</p>}
              <Timeline workspace={workspace} events={lead.timeline.filter(item=>item.kind==='Quotation'||item.kind==='Order')}/>
            </section>
          </>}
          {tab==='Activity & Visits'&&<>
            <section className="lead-desktop-card"><div className="card-heading"><h2>Activity &amp; Visits</h2>
              {lead.can_edit&&<button className="secondary" type="button" onClick={()=>{setActivityPreset('');setLogging(!logging);}}>Log Activity</button>}
            </div>{activityForm}</section>
            <LeadDesktopActivity db={db} organization={organization} lead={lead} workspace={workspace} timeline={timeline} tasks={tasks}/>
          </>}
          {tab==='Documents & Duplicates'&&<>
            <section className="lead-desktop-card"><h2>Documents</h2>{documents}</section>
            <section className="lead-desktop-card"><h2>Potential Duplicates</h2>
              {lead.duplicates.length?<ul className="lead-equipment-detail">{lead.duplicates.map(candidate=>
                <li key={candidate.id}><strong>{candidate.customer}</strong><small>{candidate.number} · {candidate.match}</small>
                  {workspace.can_manage&&<button type="button" className="secondary" onClick={()=>setMerge(candidate.id)}>Review Merge</button>}</li>)}</ul>:
                <p className="muted">No potential duplicates found.</p>}{originalInquiries}
            </section>
          </>}
        </section>
        <aside className="lead-desktop-rail" aria-label="Lead summary">
          <section className="lead-desktop-card avi-lead-work"><h2><AviIcon name="calendar" size={17}/>Next Scheduled Action</h2>
            <strong>{nextTitle}</strong>
            {nextDate&&<><small>{dateTime(nextDate)}</small><small>Assigned to {taskComesFirst?(nextTask.owner_name??'Unassigned'):owner}</small></>}
            {schedule&&<button className="secondary lead-rail-action" type="button" aria-label="Schedule Follow-up" onClick={()=>setNextAction(true)}>＋ Schedule Follow-up</button>}
          </section>
          <section className="lead-desktop-card"><h2>Key Contact</h2>
            {data.contact_person&&<strong>{data.contact_person}</strong>}
            {data.designation&&<p>{data.designation}</p>}
            <PopulatedFacts rows={[
              ['Phone',phone&&(data.mobile??data.contact_route)],
              ['Alternate mobile',data.alternate_mobile],
              ['Department',data.department],
              ['Email',email?<a aria-label="Email" href={`mailto:${encodeURIComponent(email).replace('%40','@')}?subject=${encodeURIComponent(`AVI Healthcare inquiry · ${lead.number}`)}`}>{email}</a>:null],
            ]}/>
            {!data.contact_person&&!phone&&!email&&<p className="muted">{data.missing_contact_reason||'No contact recorded.'}</p>}
            {(phone||whatsapp)&&<div className="lead-contact-actions">
              {phone&&<a href={`tel:${phone}`}><AviIcon name="call" size={15}/>Call</a>}
              {whatsapp&&<a href={whatsapp} target="_blank" rel="noopener noreferrer"><AviIcon name="message" size={15}/>WhatsApp</a>}
            </div>}
          </section>
          <section className="lead-desktop-card"><h2>Equipment Interest</h2>
            {lead.products.length?<ul className="lead-equipment-pills" aria-label="Equipment summary">{lead.products.map((product,index)=>
              <li key={index} data-tone={index%3}>{product.model||product.category}{product.quantity!=null&&` × ${product.quantity}`}</li>)}</ul>:
              <p className="muted">No itemized equipment.</p>}
            {data.expected_value!=null&&<p>Estimated value <strong>{money(data.expected_value)}</strong></p>}
            {lead.can_edit&&<button className="link" type="button" aria-label="Add Product" onClick={()=>edit(true)}>＋ Add Product</button>}
          </section>
        </aside>
      </div>
    </div>:    <section className="panel lead-profile">
      <div className="page-heading"><div>
        <p className="lead-number">{lead.number}</p><h1>{data.prospect_name}</h1>
        <div className="lead-tags"><span className="lead-badge" data-tone={stage?.behavior}>{stage?.label ?? data.sales_stage}</span>
          <span className="lead-badge" data-tone={data.priority.toLowerCase()}>{data.priority}</span>
          <span>{lead.owner_name ?? 'Unassigned'}</span><strong>{money(data.expected_value)}</strong></div>
        <div className="avi-lead-contact">
          {phone&&<a href={`tel:${phone}`}>Call</a>}
          {email&&<a href={`mailto:${encodeURIComponent(email).replace('%40','@')}?subject=${encodeURIComponent(`AVI Healthcare inquiry · ${lead.number}`)}`}>Email</a>}
          {whatsapp&&<a href={whatsapp} target="_blank" rel="noopener noreferrer">WhatsApp</a>}
        </div>
      </div><div className="lead-actions">
        {lead.can_edit && <button className="secondary" type="button" onClick={()=>edit()}>Edit Lead</button>}
        {lead.can_edit && (!isClosed || lead.can_reopen) && <button type="button" onClick={()=>changeStage()}>{isClosed ? 'Reopen Lead' : 'Change Stage'}</button>}
        {qualified&&<button className="secondary" type="button" onClick={()=>{setConvertNotice('');setConfirmConvert(true);}}>Convert Lead</button>}
      </div></div>
      {convertNotice&&!confirmConvert&&<p role="status">{convertNotice}</p>}
      <SalesPath workspace={workspace} stage={data.sales_stage} select={lead.can_edit&&!isClosed?changeStage:undefined} />
      <div className="avi-lead-work">
        <div><span>Next action</span><strong>{data.next_action??'No follow-up planned'}</strong>
          {data.next_action_due_at&&<small>{dateTime(data.next_action_due_at)}</small>}</div>
        <div className="lead-actions">
          {lead.can_edit&&<><button className="secondary" type="button" onClick={()=>beginActivity('Call')}>Log Call</button>
            <button className="secondary" type="button" onClick={()=>beginActivity('Note')}>Add Note</button></>}
          {schedule&&<button className="secondary" type="button" onClick={()=>setNextAction(true)}>Schedule Follow-up</button>}
        </div>
      </div>
      <nav aria-label="Lead details" className="lead-detail-tabs">{tabs.map(name =>
        <button className="secondary" type="button" key={name} aria-current={tab === name ? 'page' : undefined}
          onClick={() => { setLogging(false); setTab(name); }}>{name}</button>)}</nav>
      {tab === 'Overview' && <>
        <h2>Overview</h2>
        <Facts rows={[
          ['Lead source',label(workspace,'source',data.source_key)], ['External inquiry reference',data.external_reference],
          ['Customer type',data.customer_type], ['Address',data.hospital_address], ['Pincode',data.pincode], ['Website',data.website], ['Location',[data.city,data.state,data.country].filter(Boolean).join(', ') || null],
          ['Territory',workspace.territories.find(item => item.id === lead.territory)?.name], ['Created',dateTime(data.ingested_at)],
          ['Received',dateTime(data.received_at)], ['Created by',lead.created_name], ['Last updated',dateTime(data.updated_at)],
          ['Last updated by',lead.updated_name], ['Estimated budget',money(data.budget)], ['Expected order value',money(data.expected_value)],
          ['Estimated conversion probability',data.probability === null ? null : `${data.probability}%`], ['Expected purchase date',data.expected_purchase_on],
          ['Estimated units from demo',data.demo_estimated_quantity],
          ['Competitor',data.competitor], ['Lost reason',data.loss_reason ? label(workspace,'loss',data.loss_reason) : null],
        ]} />
        {data.source_key==='visiting_card'&&<LeadCardDetails db={db} organization={organization} lead={data.id}/>}
        {data.description && <><h3>Description</h3><p className="requirement">{data.description}</p></>}
        {lead.duplicates.length > 0 && <section className="lead-section"><h3>Potential duplicates</h3>
          <p className="muted">Compare the inquiry, contact, and equipment details before merging.</p>
          <div className="table-scroll"><table className="lead-table"><thead><tr><th scope="col">Inquiry</th><th scope="col">Hospital</th>
            <th scope="col">Contact</th><th scope="col">Equipment requirement</th><th scope="col">Match</th>
            {workspace.can_manage && <th scope="col">Action</th>}</tr></thead><tbody>
            {lead.duplicates.map(candidate => <tr key={candidate.id}><td>{candidate.number}<small>{label(workspace,'source',candidate.source)}</small></td>
              <td>{candidate.customer}<small>{candidate.city}</small></td><td>{candidate.contact}<small>{[candidate.mobile,candidate.email].filter(Boolean).join(' · ')}</small></td>
              <td>{candidate.requirements || '—'}</td><td>{candidate.match}</td>
              {workspace.can_manage && <td><button className="secondary" type="button" onClick={() => setMerge(candidate.id)}>Review Merge</button></td>}</tr>)}
          </tbody></table></div>
        </section>}
        {originalInquiries}
      </>}
      {tab === 'Products and Requirements' && <><h2>{tab}</h2><ProductRows rows={lead.products} />{data.requirement_text && <p className="requirement">{data.requirement_text}</p>}</>}
      {tab === 'Contacts' && <><h2>Contacts</h2><Facts rows={[
        ['Contact person',data.contact_person],['Designation',data.designation],['Department',data.department],['Mobile',data.mobile],
        ['Alternate mobile',data.alternate_mobile],['Email',data.email],['Original contact route',data.contact_route],
        ['Missing contact reason',data.missing_contact_reason],
      ]} /></>}
      {tab === 'Activity Timeline' && <><div className="card-heading"><h2>{tab}</h2>
        {lead.can_edit && <button className="secondary" type="button" onClick={() => {setActivityPreset('');setLogging(!logging);}}>Log Activity</button>}</div>
        {activityForm}
        <Timeline events={timeline} workspace={workspace} /></>}
      {tab==='Related'&&<><h2>Related records</h2><div className="avi-lead-related">
        {relatedCards.map(([name,count,description])=><button key={name} className="secondary" type="button" onClick={()=>setTab(String(name))}>
          <strong>{name}</strong><small>{count!==null?`${count} · ` : ''}{description}</small>
        </button>)}
      </div></>}
      {tab === 'Status History' && <><h2>{tab}</h2><Timeline workspace={workspace}
        events={lead.timeline.filter(event => ['Inquiry created','Stage change','Reopened','Assignment','Merge','Staff handover','Lead converted'].includes(event.kind))} /></>}
      {relatedTypes[tab] && <><h2>{tab}</h2>
        {tab==='Demonstrations'&&<DemoHistory db={db} organization={organization} id={data.id} relatedBy="lead"/>}
        {tab === 'Follow-ups' && <Facts rows={ [['Next action',data.next_action],['Next follow-up',dateTime(data.next_action_due_at)]] } />}
        {(tab==='Follow-ups'||tab==='Field Visits')&&<FieldLinkedRecords db={db} org={organization} id={data.id} linkedBy="lead" kind={tab==='Follow-ups'?'task':'visit'}/>}
        {tab!=='Follow-ups'&&tab!=='Field Visits'&&lead.related.some(item => item.kind === relatedTypes[tab]) && <ul className="records">{lead.related.filter(item => item.kind===relatedTypes[tab]).map(item =>
          <li key={item.id}><strong>{item.title}</strong><p>{item.status} · {dateTime(item.planned_at ?? item.created_at)}{item.reference && ` · ${item.reference}`}</p></li>)}</ul>}
        <Timeline workspace={workspace} events={lead.timeline.filter(event => relatedEvents[tab].includes(event.kind))} />
      </>}
      {tab === 'Documents' && <><h2>Documents</h2>
        {documents}</>}
    </section>}
    {nextAction&&schedule&&<LeadDialog title="Schedule Follow-up" onClose={()=>setNextAction(false)}>
      <form className="lead-form" onSubmit={event=>{
        event.preventDefault();
        const fields=readFields(event.currentTarget);
        void mutate('stage',{id:data.id,version:data.row_version,stage:data.sales_stage,next_action:fields.next_action,
          follow_up:readTime(fields.follow_up),reschedule_reason:fields.reason}).then(success=>{if(success){setNextAction(false);setTab('Follow-ups');}});
      }}>
        <label>Next action<input name="next_action" required maxLength={500} defaultValue={data.next_action??''} /></label>
        <label>Next follow-up date (device time)<input type="datetime-local" name="follow_up" required defaultValue={inputTime(data.next_action_due_at)} /></label>
        {data.next_action_due_at&&<label>Reschedule reason<textarea name="reason" minLength={3} maxLength={1000} required/></label>}
        {error&&<p role="alert" className="error">{error}</p>}
        <div className="lead-form-actions"><button className="secondary" type="button" onClick={()=>setNextAction(false)}>Cancel</button>
          <button disabled={busy}>Save Follow-up</button></div>
      </form>
    </LeadDialog>}
    {confirmConvert&&<LeadDialog title="Convert Lead" onClose={()=>{if(!converting)setConfirmConvert(false);}}>
      <div className="lead-form">
        <p>Create an opportunity for <strong>{data.prospect_name}</strong> using the customer already linked to {lead.number}.</p>
        <Facts rows={[
          ['Customer account',workspace.accounts.find(account=>account.id===data.account_id)?.name ?? 'Linked customer'],
          ['Equipment requirement',data.requirement_text],['Estimated value',money(data.expected_value)],
        ]} />
        <p className="muted">The lead and its activity stay available after conversion.</p>
        {convertNotice&&<p role="alert" className="error">{convertNotice}</p>}
        <div className="lead-form-actions"><button className="secondary" type="button" disabled={converting} onClick={()=>setConfirmConvert(false)}>Cancel</button>
          <button type="button" disabled={converting||busy||!qualified} onClick={()=>void convert()}>{converting?'Converting…':'Create Opportunity'}</button></div>
      </div>
    </LeadDialog>}
    {merge && <LeadDialog title="Merge Duplicate Inquiry" onClose={() => setMerge(undefined)}>
      <form className="lead-form" onSubmit={event => {
        event.preventDefault();
        const values=readFields(event.currentTarget);
        const candidate=lead.duplicates.find(item => item.id===merge);
        if (!candidate) return;
        void mutate('merge',{id:data.id,version:data.row_version,other_id:candidate.id,other_version:candidate.version,reason:values.reason})
          .then(success => { if (success) setMerge(undefined); });
      }}>
        <p>Keep <strong>{lead.number} · {data.prospect_name}</strong> as the main lead. The duplicate’s original inquiry, products, and activity history remain available here.</p>
        {selectedMatch&&<div className="lead-merge-comparison">
          <section><h3>Main lead</h3><PopulatedFacts rows={[
            ['Lead ID',lead.number],['Hospital',data.prospect_name],['Contact',data.contact_person],
            ['Contact details',[data.mobile,data.email].filter(Boolean).join(' · ')],['Requirements',data.requirement_text],
          ]}/></section>
          <section><h3>Potential duplicate</h3><PopulatedFacts rows={[
            ['Lead ID',selectedMatch.number],['Hospital',selectedMatch.customer],['Contact',selectedMatch.contact],
            ['Contact details',[selectedMatch.mobile,selectedMatch.email].filter(Boolean).join(' · ')],
            ['Requirements',selectedMatch.requirements],['Matched by',selectedMatch.match],
          ]}/></section>
        </div>}
        <label>Merge reason<textarea name="reason" required maxLength={1000} /></label>
        {error && <p role="alert" className="error">{error}</p>}
        <div className="lead-form-actions"><button className="secondary" type="button" onClick={() => setMerge(undefined)}>Cancel</button>
          <button disabled={busy} type="submit">Merge Leads</button></div>
      </form>
    </LeadDialog>}
  </>;
}
