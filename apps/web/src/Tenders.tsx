import { attachmentAccept, attachmentMime } from '../../../supabase/functions/_shared/attachment-formats.js';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AviIcon } from './AviIcon';
import { LeadDialog } from './LeadEditor';
import { lazy, Suspense } from 'react';
import { downloadWorkbook } from './spreadsheets';
import type { Database, Json } from '../../../packages/domain/database.types';

type TenderRecord = {
  id: string; authority: string; portal: string; reference: string; portal_url: string | null;
  lifecycle: string; bid_decision: string; deadline: string; source_timezone: string;
  geography: string | null; procurement_sites: string | null; estimate: string | null; fees: string | null;
  title:string;internal_id:string;stage:string;priority:string;salesperson_name?:string;owner?:string;
  customer_id?:string;customer_name?:string;distributor_id?:string;distributor_name?:string;salesperson_id?:string;
  procurement_agency?:string;publication_at?:string;prebid_at?:string;clarification_at?:string;technical_open_at?:string;financial_open_at?:string;
  validity_days?:number;delivery_days?:number;emd_amount?:number;pbg_requirement?:string;payment_terms?:string;warranty_requirement?:string;notes?:string;
  execution_terms?:Record<string,string|number|null>;
  products?:{model:string;quantity:number}[];
  owner_name: string; currency: string; version: number; required_items: number; reviewed_items: number;
};
type TenderLot = { id: string; lot_number: string; description: string; offered_model: string | null;
  offered_quantity: string | null; evaluation: string; observed_rank: number | null };
type ChecklistItem = { id: string; title: string; lot_id: string | null; kind: string; mandatory: boolean;
  nonwaivable: boolean; evidence_id: string | null; reviewed_by: string | null; deviation: string | null;
  document_status?:string;valid_until: string | null; waiver_policy: string | null };
type TenderEvent = { id: string; kind: string; actor_name: string; recorded_at: string; payload: Record<string, Json> };
type TenderFile = { id:string;name:string;status:string;title?:string;category?:string;tag?:string;review_notes?:string;
  replaces?:string;mime?:string;uploaded_at?:string;uploaded_by?:string };
type Named={id:string;name:string};
type TenderChoices={customers:(Named&{distributor:boolean})[];products:Named[];salespeople:Named[]};
type ProductLine={id:string;product_id:string;category:string;model:string;quantity:number;unit_price?:string;line_total?:string;specifications?:string};
type ComplianceRow={id:string;line_id:string;serial:string;specification:string;parameter?:string;offered?:string;status:string;deviation?:string;evidence_id?:string;remarks?:string};
type Competitor={id:string;company:string;model?:string;brand?:string;qualification:string;rank?:string;price?:number;remarks?:string};
type DeadlineChange={id:string;field_name:string;previous_date:string|null;new_date:string;corrigendum_ref:string;issue_on:string;summary:string;file_id:string;changed_at:string};
type Approval={id:string;kind:string;status:string;requester:string;reviewer?:string;requested_at:string;reviewed_at?:string;request_comments?:string;comments?:string};
type SecurityIndex={id:string;tender_id:string;reference:string;kind:string;instrument:string;state:string;expires_on?:string;refund_due?:string;refunded_on?:string;amount?:string};
type Metrics={active:number;pipeline:string|null;l1:number;awarded:number;decided:number;deadlines:number;exposure:string|null};
type Bid={base_price:number;gst:number;freight:number;warranty:number;margin:number;final_value:number};
type TenderSecurity = { id: string; kind: string; lot_id: string | null; instrument: string; amount: string;
  issuer: string; reference: string; issued_on: string | null; expires_on: string | null; state: string;
  refund_due?:string;refunded_on?:string;next_follow_up: string | null; expired: boolean; follow_up_due: boolean; exemption_evidence: string | null };
type TenderExecution = { id: string; lot_id: string; kind: string; quantity: string; happened_at: string; reference: string };
type TenderInvoice = { payment_status?:string;id: string; lot_id: string; reference: string; due_on: string; amount: string; paid: string; outstanding: string;
  invoice_on?:string;milestone?:string;next_follow_up: string | null; overdue: boolean };
type PrebidQuery = { id: string; issue: string; change_requested: string; responsible_person: string;
  justification?:string;revised_specification?:string;corrigendum_reference?:string;response_status?:string;
  submitted_at: string | null; submission_reference: string | null; reply_at: string | null; reply: string | null };
type TenderIndex={can_register:boolean;records:TenderRecord[];owners:Named[];choices:TenderChoices;metrics:Metrics;
  securities:SecurityIndex[];can_view_tender_financials:boolean};
type TenderDetail = {
  submission_details_digest?:string;can_view_tender_financials:boolean;can_approve:boolean;can_export:boolean;choices:TenderChoices;
  product_lines:ProductLine[];compliance:ComplianceRow[];deadline_history:DeadlineChange[];bid:Bid|null;competitors:Competitor[];
  billing_milestones:{id:string;title:string;due_on:string;invoice_id:string|null}[];
  approvals:Approval[];opportunities:Named[];
  activities:{id:string;title:string;kind:string;status:string;planned_at?:string}[];
  record: TenderRecord; can_edit: boolean; can_review: boolean; can_waive: boolean; can_submit: boolean;
  lots: TenderLot[]; checklist: ChecklistItem[]; events: TenderEvent[]; files: TenderFile[];
  tracking: { securities: TenderSecurity[]; execution: TenderExecution[]; invoices: TenderInvoice[]; prebid: PrebidQuery[] };
  readiness: { reason: string }[]; reminders: { days_before: number; due_at: string }[];
};
type TenderCommand = 'register' | 'add_lot' | 'offer_lot' | 'add_checklist' | 'attach_checklist' |
  'review_checklist' | 'waive_checklist' | 'bid_decision' | 'corrigendum' | 'milestone' |
  'record_submission' | 'submission_addendum' | 'evaluate_lot' | 'award_lot' | 'cancel' | 'close' | 'reopen' |
  'security_add' | 'security_step' | 'security_extend' | 'execution_entry' | 'invoice_add' | 'invoice_follow_up' |
  'prebid_add' | 'prebid_submit' | 'prebid_reply' | 'observe_competitor' |
  'register_details'|'master'|'product_line'|'compliance'|'stage'|'deadline_change'|'financial_bid'|'competitor'|
  'document_metadata'|'approval_request'|'approval_review'|'checklist_status'|'prebid_details'|
  'execution_terms'|'security_dates'|'invoice_terms'|'payment_milestone';
type Payload = Record<string, Json>;
type Command = (action: TenderCommand, payload: Payload, request: string) => Promise<void>;
type Option = [string, string];
type Field = {
  name: string; label: string; required?: boolean; type?: 'text' | 'date' | 'datetime-local' | 'checkbox' | 'textarea' | 'url' | 'number';
  min?:number;step?:number;
  choices?: Option[]; initial?: string; max?: number; help?: string;
};
type TenderProps = { db: SupabaseClient<Database>; organization: string; membership: string;selectedId?:string;navigate:(id?:string)=>void };

const stages=['Identified','Under Evaluation','Participation Approval Pending','Participating','Pre-Bid Representation Submitted',
  'Awaiting Corrigendum','Documentation In Progress','Bid Submitted','Technical Evaluation','Technical Qualified','Technical Rejected',
  'Financial Bid Opened','L1','L2','Other Ranking','Negotiation','Awarded','Lost','Cancelled','Not Participating','Order Execution','Completed'];
const tabs=['Tender Overview','Product Requirements','Technical Compliance','Eligibility Checklist','Documents','Pre-Bid Clarifications',
  'Corrigenda & Deadline Audit Log','EMD and Bank Guarantees','Financial Bid','Competitors','Approvals','Order Execution','Payment Status','Activity History'];
const portals=['GeM','CPPP / eProcure','State Medical Corp','Direct Institutional','Other'];
const priorities=['Critical','High','Medium','Low'];
const documentCategories=['Tender NIT / Bid Document','Technical Specifications','BoQ / Price Schedule','Corrigendum',
  'Pre-Bid Representation','Submitted Bid Packet','Authorization / Certificates','Other'];
const approvalKinds=['Participation Approval','Special Pricing / Discount Approval','EMD / PBG Issuance Approval'];
const complianceStates=['Complied','Partially Complied','Not Complied','Clarification Required','Not Applicable'];
const stageTone=(stage:string)=>['L1','Awarded','Completed','Technical Qualified','Complied','Approved','Paid'].includes(stage)?'won':
  ['Lost','Cancelled','Technical Rejected','Not Complied','Rejected','Overdue','Expired'].includes(stage)?'lost':
  ['Clarification Required','Partially Complied','Awaiting Corrigendum','Negotiation','Pending','Critical'].includes(stage)?'warm':'active';
const rupees=(value:number|string|undefined|null)=>value==null?'—':new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:0,maximumFractionDigits:2}).format(Number(value));
const mask='••••••••';
const legacyTabs:Record<string,string>={'Tender Overview':'Overview','Product Requirements':'Lots and evaluation','Eligibility Checklist':'Checklist and submission',
 'Corrigenda & Deadline Audit Log':'Dates','Pre-Bid Clarifications':'Pre-bid and market','Competitors':'Pre-bid and market',
 'EMD and Bank Guarantees':'Securities and execution','Order Execution':'Securities and execution','Payment Status':'Securities and execution','Activity History':'Files and history'};
const zones = ['Asia/Kolkata', 'UTC', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'America/New_York'];
const labels: Record<string, string> = {
  register: 'Registered', add_lot: 'Lot added', offer_lot: 'Lot offering revised', add_checklist: 'Requirement added',
  attach_checklist: 'Evidence attached', review_checklist: 'Evidence reviewed', waive_checklist: 'Waiver approved',
  bid_decision: 'Bid decision', corrigendum: 'Deadline revised', milestone: 'Milestone recorded', record_submission: 'Submission recorded',
  submission_addendum: 'Submission addendum', evaluate_lot: 'Lot evaluated', award_lot: 'Award recorded',
  cancel: 'Cancelled', close: 'Closed', reopen: 'Reopened',
  security_add: 'Security entered', security_step: 'Security status recorded', security_extend: 'PBG expiry extended',
  execution_entry: 'Award execution recorded', invoice_add: 'Invoice entered', invoice_follow_up: 'Collection follow-up recorded',
  prebid_add: 'Pre-bid query created', prebid_submit: 'Query submission recorded', prebid_reply: 'Authority reply recorded',
  'file.stored':'Document uploaded','file.format.validated':'File format verified','file.scan.clean':'Document scan cleared','file.scan.rejected':'Document scan rejected',
  observe_competitor: 'Competitor observation recorded',register_details:'Tender registered',master:'Tender terms updated',
  product_line:'Product line saved',compliance:'Technical compliance saved',stage:'Tender stage updated',deadline_change:'Corrigendum recorded',
  financial_bid:'Financial bid saved',competitor:'Competitor saved',document_metadata:'Document registered',approval_request:'Approval requested',
  approval_review:'Approval reviewed',checklist_status:'Checklist status updated',prebid_details:'Representation updated',execution_terms:'Execution details saved',security_dates:'Security dates saved',invoice_terms:'Invoice details saved',payment_milestone:'Billing milestone saved',
};
const options = (values: string[]): Option[] => values.map(value => [value, value]);
const field = (name: string, label: string, extra: Partial<Field> = {}): Field => ({ name, label, required: true, max: 250, ...extra });
const reason = (label = 'Reason', required = true): Field => field('reason', label, { type: 'textarea', required, max: 1000 });
const zone = (initial = 'Asia/Kolkata'): Field => field('timezone', 'Deadline timezone', { choices: options([...new Set([initial, ...zones])]), initial });

function formatTime(instant: string, timeZone = 'Asia/Kolkata') {
  return new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium', timeStyle: 'short', timeZone,
  }).format(new Date(instant));
}

function localParts(epoch: number, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone,
  }).formatToParts(epoch).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function zonedTime(input: string, timeZone: string) {
  const target = Date.parse(input + 'Z');
  const candidateOffsets = new Set<number>();
  for (const halfDay of [-43200000, 0, 43200000]) {
    const sample = target + halfDay;
    candidateOffsets.add(Date.parse(localParts(sample, timeZone) + 'Z') - sample);
  }
  const matches = [...candidateOffsets].filter(offset => localParts(target - offset, timeZone) === input);
  if (matches.length !== 1) throw new Error('This local time is ambiguous or unavailable. Choose a different local time.');
  const minutes = Math.abs(matches[0]) / 60000;
  const hours = String(Math.floor(minutes / 60)).padStart(2, '0');
  const remainder = String(minutes % 60).padStart(2, '0');
  return input + (matches[0] < 0 ? '-' : '+') + hours + ':' + remainder;
}

function displayDeadline(record: TenderRecord) {
  return `${formatTime(record.deadline, record.source_timezone)} (${record.source_timezone})`;
}

export function Tenders(props: TenderProps) {
  return <TenderWorkspace key={props.organization + ':' + props.membership} {...props} />;
}

function TenderWorkspace({ db, organization, selectedId:selected, navigate }: TenderProps) {
  const [index,setIndex]=useState<TenderIndex>();
  const [detail,setDetail]=useState<TenderDetail>();
  const [creating,setCreating]=useState(false);
  const [startForm,setStartForm]=useState('');
  const [loading,setLoading]=useState(true);
  const [tab,setTab]=useState(tabs[0]);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [revision,refresh]=useState(0);
  const [query,setQuery]=useState('');
  const [filters,setFilters]=useState<Record<string,string>>({});
  const [register,setRegister]=useState<'directory'|'securities'>('directory');
  const [tick,setTick]=useState(Date.now());

  useEffect(()=>{
    const timer=window.setInterval(()=>setTick(Date.now()),60_000);
    return ()=>window.clearInterval(timer);
  },[]);
  useEffect(()=>{
    let current=true;
    setLoading(true);
    setError('');
    void db.rpc('tender_workspace',{p_organization_id:organization,p_tender_id:selected}).then(result=>{
      if(!current)return;
      const data=result.data as unknown as TenderIndex|TenderDetail|null;
      if(result.error||!data)setError('This tender workspace is unavailable or access has changed.');
      else if('record' in data)setDetail(data);
      else setIndex(data);
      setLoading(false);
    });
    return ()=>{current=false;};
  },[db,organization,selected,revision]);

  const command:Command=async(action,payload,request)=>{
    const result=await db.rpc('execute_tender_command',{
      p_organization_id:organization,p_action:action,p_payload:payload,p_request_key:request,
      p_tender_id:selected,p_expected_version:selected?detail?.record.version:undefined,
    });
    const data=result.data as {id:string;version:number}|null;
    if(result.error||!data)throw new Error(result.error?.code==='23505'?'A record with the same tender reference, lot or item already exists.':
      result.error?.code==='23503'||result.error?.code==='23514'?'Check the required fields and allowed values.':result.error?.message??'Tender action could not be confirmed.');
    setNotice(labels[action]+'.');
    if(action==='register_details'){navigate(data.id);setTab(tabs[0]);setCreating(false);}
    refresh(value=>value+1);
  };
  function open(id?:string) {
    setDetail(undefined);
    setCreating(false);
    setNotice('');
    setTab(tabs[0]);
    setStartForm('');
    navigate(id);
  }
  const current=detail?.record.id===selected?detail:undefined;
  const records=index?.records.filter(record=>Object.entries(filters).every(([key,value])=>!value||record[key as keyof TenderRecord]===value)
    && [record.authority,record.internal_id,record.title,record.reference,...(record.products??[]).map(line=>line.model)]
      .some(value=>value?.toLowerCase().includes(query.trim().toLowerCase())))??[];
  return <section className="avi-lead-console lead-workspace tender-console" aria-labelledby="tender-heading">
    {selected&&<button type="button" className="link lead-back" onClick={()=>open()}>← Back to tender register</button>}
    <header className="page-heading avi-lead-hero">
      <div>
        {current&&<p className="lead-number">{current.record.internal_id} · {current.record.reference}</p>}
        <h1 id="tender-heading">{current?current.record.title:'Government & Institutional Tenders'}</h1>
        {current&&<div className="lead-tags"><span>{current.record.authority}</span><Stage value={current.record.stage}/>
          <Countdown deadline={current.record.deadline} now={tick}/></div>}
      </div>
      {!selected&&index?.can_register&&<button type="button" className="avi-primary avi-with-icon" onClick={()=>setCreating(true)}>
        <AviIcon name="add"/>Add New Tender</button>}
      {current?.can_edit&&<div className="lead-actions">
        <button type="button" className="secondary" onClick={()=>{setStartForm(value=>value==='stage'?'stage-again':'stage');setTab('Tender Overview');}}>Change Status</button>
        <button type="button" className="secondary avi-with-icon" onClick={()=>setTab('Documents')}><AviIcon name="upload"/>Quick Upload</button>
      </div>}
    </header>
    {notice&&<p className="lead-feedback" role="status">{notice}</p>}
    {error&&<p className="error" role="alert">{error} <button type="button" className="link" onClick={()=>refresh(value=>value+1)}>Retry</button></p>}
    {loading&&!index&&!current&&<p role="status">Loading tenders…</p>}
    {!selected&&index&&!error&&<>
      <TenderKpis index={index}/>
      <div className="avi-data-card" aria-label="Tender register">
        <div className="avi-data-toolbar"><nav className="avi-view-tabs" aria-label="Tender views">
          <button className="secondary" aria-current={register==='directory'?'page':undefined} onClick={()=>setRegister('directory')}>Tender Directory</button>
          <button className="secondary" aria-current={register==='securities'?'page':undefined} onClick={()=>setRegister('securities')}>EMD &amp; BG Register</button>
        </nav><button className="secondary avi-icon-button" aria-label="Refresh tenders" onClick={()=>refresh(value=>value+1)}><AviIcon name="refresh"/></button></div>
        {register==='directory'?<>
          <div className="avi-data-filters tender-filters">
            <label>Search tenders<input type="search" placeholder="Tender ID, reference, authority or model" value={query} onChange={event=>setQuery(event.target.value)}/></label>
            {([['stage','Status',stages],['geography','State',null],['portal','Tender Portal',null],['priority','Priority',priorities],
              ['owner_name','Tender Executive',null],['salesperson_name','Salesperson',null]] as const).map(([key,label,choices])=>
              <label key={key}>{label}<select value={filters[key]??''} onChange={event=>setFilters({...filters,[key]:event.target.value})}>
                <option value="">All</option>{(choices??[...new Set(index.records.map(record=>record[key]).filter(Boolean) as string[])].sort())
                  .map(value=><option key={value}>{value}</option>)}
              </select></label>)}
          </div>
          <div className="table-scroll"><table className="lead-table">
            <thead><tr>{['Internal ID / Bid No.','Tender / Authority','State','Products & Qty','Est. Value','Submission Deadline',
              'Status','Executive / Rep','Actions'].map(label=><th scope="col" key={label}>{label}</th>)}</tr></thead>
            <tbody>{records.length?records.map(record=><tr key={record.id}>
              <td><button type="button" className="link lead-number" onClick={()=>open(record.id)}>{record.internal_id}</button><small>{record.reference}</small></td>
              <td><strong>{record.title}</strong><small>{record.authority} · {record.portal}</small></td><td>{record.geography??'—'}</td>
              <td>{record.products?.map(line=>line.model+' × '+line.quantity).join(', ')||'—'}</td>
              <td>{index.can_view_tender_financials?rupees(record.estimate):mask}</td>
              <td>{formatTime(record.deadline,record.source_timezone)}<small><Countdown deadline={record.deadline} now={tick}/></small></td>
              <td><Stage value={record.stage}/><small>{record.priority}</small></td>
              <td>{record.owner_name}<small>{record.salesperson_name}</small></td>
              <td><button type="button" className="link" onClick={()=>open(record.id)}>Open tender</button></td>
            </tr>):<tr><td colSpan={9}>{query||Object.values(filters).some(Boolean)?'No tenders match these filters.':'No tenders have been added.'}</td></tr>}</tbody>
          </table></div>
        </>:<TenderTable headers={['Tender','Instrument','Status','Expiry','Refund due','Refund received','Amount']}
          rows={index.securities.map(item=>[<button className="link" onClick={()=>open(item.tender_id)}>{item.reference}</button>,
            item.kind+' · '+item.instrument,<Stage value={item.state}/>,item.expires_on,item.refund_due,item.refunded_on,
            index.can_view_tender_financials?rupees(item.amount):mask])} empty="No EMD or bank guarantees recorded."/>}
      </div>
      {creating&&<LeadDialog className="tender-dialog" title="Add New Tender" onClose={()=>setCreating(false)}>
        <CommandForm action="register_details" command={command} busy={loading} label="Save tender" dateZone="Asia/Kolkata"
          fields={[field('authority','Procuring authority'),field('portal','Portal',{choices:options(portals),initial:'GeM'}),
            field('reference','Bid reference',{max:160}),field('portal_url','Portal URL',{required:false,type:'url',max:2000}),zone(),
            field('deadline','Submission deadline',{type:'datetime-local'}),field('geography','State',{required:false,max:150}),
            ...(index.owners.length?[picker('owner','Tender executive',index.owners,'Assign to me')]:[]),
            ...masterFields(index.choices,index.can_view_tender_financials),
            ...(index.can_view_tender_financials?[moneyField('estimate','Estimated tender value (₹)'),moneyField('fees','Tender fee (₹)')]:[])]}/>
      </LeadDialog>}
    </>}
    {current&&!error&&<>
      <nav className="lead-detail-tabs" aria-label="Tender details">{tabs.map(name=><button key={name} type="button" className="secondary"
        aria-current={tab===name?'page':undefined} onClick={()=>{setStartForm('');setTab(name);}}>{name}</button>)}</nav>
      <section className="panel tender-detail">
        <TenderSupplement key={current.record.id+':'+tab} {...{db,organization,tab,command}} detail={current} busy={loading} requestedForm={startForm} refresh={()=>refresh(value=>value+1)}/>
        {legacyTabs[tab]&&<TenderSection key={'legacy:'+current.record.id+':'+tab} db={db} command={command} tab={legacyTabs[tab]}
          sectionName={tab} detail={current} busy={loading}/>}
      </section>
    </>}
  </section>;
}

function Stage({value}:{value:string}) {
  return <span className="lead-badge" data-tone={stageTone(value)}>{value}</span>;
}
function Countdown({deadline,now}:{deadline:string;now:number}) {
  const remaining=(Date.parse(deadline)-now)/60_000;
  const hours=Math.floor(remaining/60), days=Math.floor(hours/24);
  const label=remaining<=0?'Deadline passed':days>=1?days+'d '+hours%24+'h left':hours>=1?hours+'h '+Math.floor(remaining%60)+'m left':Math.ceil(remaining)+'m left';
  return <span className="lead-badge" data-tone={remaining<=0?'hold':remaining<1440?'warm':'active'}>{label}</span>;
}
function TenderTable({headers,rows,empty}:{headers:string[];rows:React.ReactNode[][];empty:string}) {
  return <div className="table-scroll"><table className="lead-table"><thead><tr>
    {headers.map(label=><th key={label} scope="col">{label}</th>)}</tr></thead><tbody>
    {rows.length?rows.map((row,index)=><tr key={index}>{row.map((cell,i)=><td key={i}>{cell??'—'}</td>)}</tr>):
      <tr><td colSpan={headers.length}>{empty}</td></tr>}
  </tbody></table></div>;
}
function TenderKpis({index}:{index:TenderIndex}) {
  const m=index.metrics;
  const winRate=m.decided?Math.round(100*m.awarded/m.decided)+'% win rate':'No decisions';
  return <div className="avi-kpis" aria-label="Tender summary">
    {([
      ['Active tenders',m.active,'Participation, documentation and submission'],
      ['Total pipeline bid value',index.can_view_tender_financials?rupees(m.pipeline):mask,'Open tender estimates'],
      ['L1 / Awarded tenders',m.l1+' / '+m.awarded,winRate],
      ['Upcoming deadlines',m.deadlines,'Next 7 days · EMD / PBG '+(index.can_view_tender_financials?rupees(m.exposure):mask)],
    ] as const).map(([label,value,note])=><div key={label} className="panel avi-kpi"><span>{label}</span><strong>{value}</strong><small>{note}</small></div>)}
  </div>;
}
const picker=(name:string,label:string,choices:Named[],placeholder='Choose one',required=false):Field=>field(name,label,
  {choices:required?choices.map(item=>[item.id,item.name]):[['',placeholder],...choices.map((item):Option=>[item.id,item.name])],required});
const moneyField=(name:string,label:string,required=false,initial?:string):Field=>field(name,label,{type:'number',min:0,step:.01,required,initial});
const dayField=(name:string,label:string,required=false,initial?:string):Field=>field(name,label,{type:'date',required,initial});
const masterFields=(choices:TenderChoices,finance:boolean,record?:TenderRecord):Field[]=>{
  const times=Object.entries({'published_at':'Publication date','prebid_at':'Pre-bid meeting','clarification_at':'Clarification deadline',
    'technical_open_at':'Technical bid opening','financial_open_at':'Financial bid opening'});
  const originals:Record<string,string|undefined>={published_at:record?.publication_at,prebid_at:record?.prebid_at,clarification_at:record?.clarification_at,
    technical_open_at:record?.technical_open_at,financial_open_at:record?.financial_open_at};
  return [field('title','Tender title',{initial:record?.title}),field('procurement_agency','Procurement agency',{required:false,initial:record?.procurement_agency}),
    {...picker('customer_id','Customer',choices.customers.filter(item=>!item.distributor)),initial:record?.customer_id},
    {...picker('distributor_id','Distributor / Channel Partner',choices.customers.filter(item=>item.distributor)),initial:record?.distributor_id},
    {...picker('salesperson_id','Salesperson',choices.salespeople),initial:record?.salesperson_id},
    field('priority','Priority',{choices:options(priorities),initial:record?.priority??'Medium'}),
    ...times.filter(([name])=>!record||!['prebid_at','clarification_at'].includes(name)).map(([name,label])=>field(name,label,
      {type:'datetime-local',required:false,initial:originals[name]?localParts(Date.parse(originals[name]),record?.source_timezone??'Asia/Kolkata'):undefined})),
    ...([['validity_days','Tender validity (days)'],['delivery_days','Delivery period (days)']] as const).map(([name,label])=>
      field(name,label,{type:'number',min:1,step:1,required:false,initial:record?.[name]?.toString()})),
    ...(finance?[moneyField('emd_amount','EMD amount (₹)',false,record?.emd_amount?.toString()),
      field('pbg_requirement','PBG requirement',{required:false,initial:record?.pbg_requirement})]:[]),
    field('payment_terms','Payment terms',{type:'textarea',required:false,max:1000,initial:record?.payment_terms}),
    field('warranty_requirement','Warranty requirement',{required:false,initial:record?.warranty_requirement}),
    field('notes','Notes',{type:'textarea',required:false,max:2000,initial:record?.notes})];
};

function CommandForm({ action, command, label, fields, dateZone, busy }: {
  action: TenderCommand; command: Command; label: string; fields: Field[]; dateZone?: string; busy: boolean;
}) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState('');
  const last = useRef<{ payload: string; key: string } | undefined>(undefined);
  const id = useId();

  function updatePreview(form: HTMLFormElement) {
    const values = new FormData(form);
    const deadline = String(values.get('deadline') ?? '');
    if (!deadline || !dateZone) return;
    const selectedZone = String(values.get('timezone') || dateZone);
    try {
      setPreview(`India time ${formatTime(zonedTime(deadline, selectedZone))} IST`);
    } catch (failure) {
      setPreview(failure instanceof Error ? failure.message : '');
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || running) return;
    const form = event.currentTarget;
    setRunning(true);
    setError('');
    try {
      const values = new FormData(form);
      const payload: Payload = {};
      for (const entry of fields) {
        const value = String(values.get(entry.name) ?? '').trim();
        if (entry.type === 'checkbox') payload[entry.name] = values.has(entry.name);
        else if (entry.type === 'datetime-local' && value) payload[entry.name] = zonedTime(value, String(values.get('timezone') || dateZone || 'Asia/Kolkata'));
        else payload[entry.name] = value || null;
      }
      const serial = JSON.stringify(payload);
      if (last.current?.payload !== serial) last.current = { payload: serial, key: crypto.randomUUID() };
      await command(action, payload, last.current.key);
      last.current = undefined;
      form.reset();
      setPreview('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to confirm the tender action.');
    } finally {
      setRunning(false);
    }
  }

  return <form onSubmit={submit} onChange={event => updatePreview(event.currentTarget)} className="policy-form">
    <fieldset disabled={busy || running}>
      <legend>{label}</legend>
      <div className="policy-fields">
        {fields.map(entry => <label key={entry.name} htmlFor={id + entry.name}>{entry.label}
          {entry.choices ? <select id={id + entry.name} name={entry.name} defaultValue={entry.initial ?? ''} required={entry.required}>
            {entry.required && !entry.initial && <option value="">Choose one</option>}
            {entry.choices.map(([value, name]) => <option value={value} key={value}>{name}</option>)}
          </select>
            : entry.type === 'textarea' ? <textarea id={id + entry.name} name={entry.name} required={entry.required} maxLength={entry.max} defaultValue={entry.initial} />
              : <input id={id + entry.name} name={entry.name} type={entry.type ?? 'text'} required={entry.type !== 'checkbox' && entry.required}
                min={entry.min} step={entry.step} defaultChecked={entry.type === 'checkbox' && entry.initial === 'yes'} maxLength={entry.max} defaultValue={entry.type === 'checkbox' ? undefined : entry.initial} />}
          {entry.help && <small>{entry.help}</small>}
        </label>)}
      </div>
      {preview && <p role="status">{preview}</p>}
      <button type="submit">{running ? 'Saving…' : label}</button>
      {error && <p role="alert">{error}</p>}
    </fieldset>
  </form>;
}

function TenderSection({ db, tab, sectionName, detail, command, busy }: {
  db:SupabaseClient<Database>;tab:string;sectionName:string;detail:TenderDetail;command:Command;busy:boolean;
}) {
  const { record, lots, checklist, events, files, can_edit, can_review, can_waive, can_submit, can_view_tender_financials:finance } = detail;
  const [action, choose] = useState('');
  const preparing = record.lifecycle === 'Preparing';
  const identified = record.lifecycle === 'Identified';
  const evaluation = ['Submitted', 'Under Evaluation'].includes(record.lifecycle);
  const submitted = events.find(event => event.kind === 'record_submission');
  const approvalAvailable = preparing || identified;
  const lotChoices: Option[] = lots.map(lot => [lot.id, `${lot.lot_number} · ${lot.description}`]);
  const checklistChoices: Option[] = checklist.map(item => [item.id, item.title]);
  const cleanChoices: Option[] = files.filter(file => file.status === 'Available').map(file => [file.id, file.name]);
  const evidence = (required = true, label = 'Attachment') => field('file', label, {
    choices: required ? cleanChoices : [['', 'No attachment'], ...cleanChoices], required,
    help: required && !cleanChoices.length ? 'Upload an attachment under Documents.' : undefined,
  });
  const lot = (choices = lotChoices) => field('lot', 'Lot', { choices });
  const checklistField = (choices = checklistChoices) => field('item', 'Checklist item', { choices });
  const time = (name: string, label: string): Field => field(name, `${label} (${record.source_timezone})`, { type: 'datetime-local' });
  const editableLots = lots.filter(item => !['Awarded', 'Lost', 'Technical Rejected'].includes(item.evaluation));
  const itemsById = Object.fromEntries(checklist.map(item => [item.id, item]));
  const lotsById = Object.fromEntries(lots.map(item => [item.id, item]));
  const { securities, execution, invoices, prebid } = detail.tracking;
  const awarded = lotChoices.filter(([id]) => lotsById[id]?.evaluation === 'Awarded');
  const securitiesOpen = securities.filter(item => !['Released', 'Forfeited', 'Cancelled'].includes(item.state));
  const pbgExtendable = securitiesOpen.filter(item => item.kind === 'PBG' && item.state !== 'Draft' && item.expires_on);
  const invoicesOpen = invoices.filter(item => !/^0(\.0+)?$/.test(item.outstanding));
  const pendingQueries = prebid.filter(item => !item.submitted_at);
  const awaitingReply = prebid.filter(item => item.submitted_at && !item.reply);
  const competitorObservations = events.filter(event => event.kind === 'observe_competitor');
  const day = (name: string, label: string, required = true) => field(name, label, { type: 'date', required });
  const followUp = () => day('follow_up', 'Next follow-up date', false);
  const forms: { name: TenderCommand; button: string; fields: Field[] }[] = [];
  const addForm = (name: TenderCommand, button: string, fields: Field[]) => forms.push({ name, button, fields });

  switch (tab) {
    case 'Overview':
      if (can_review && identified && record.bid_decision === 'Pending') addForm('bid_decision', 'Record bid decision', [
        field('decision', 'Bid decision', { choices: options(['Go', 'No Go']) }), reason('Decision rationale'),
      ]);
      if (can_review && (preparing || record.lifecycle === 'Cancelled' || (identified && record.bid_decision === 'No Go'))) {
        addForm('reopen', 'Reopen bid decision', [reason()]);
      }
      if (can_edit && approvalAvailable) addForm('cancel', 'Cancel tender', [reason('Cancellation reason'), evidence(false)]);
      if (can_edit && evaluation && !editableLots.length) addForm('close', 'Close tender', [reason('Closure reason')]);
      break;
    case 'Lots and evaluation':
      if (can_edit && identified) addForm('add_lot', 'Add lot', [
        field('number', 'Lot number', { max: 80 }), field('description', 'Description', { max: 500 }),
      ]);
      if (can_edit && preparing && lots.length) addForm('offer_lot', 'Record lot offering', [
        lot(), field('model', 'Offered model', { max: 160 }), field('quantity', 'Offered quantity', { max: 19 }),
      ]);
      if (can_edit && evaluation && editableLots.length) {
        addForm('evaluate_lot', 'Record evaluation', [
          lot(lotChoices.filter(([id]) => editableLots.some(item => item.id === id))),
          field('state', 'Evaluation outcome', { choices: options(['Technical Pending','Technical Qualified','Technical Rejected',...(finance?['Financial Opened']:[]),'Lost']) }),
          ...(finance?[field('rank','Observed rank after financial opening',{required:false,max:9})]:[]), reason('Outcome source and rationale'),
        ]);
        const opened = lotChoices.filter(([id]) => lotsById[id]?.evaluation === 'Financial Opened');
        if (finance && opened.length) addForm('award_lot', 'Record lot award', [
          lot(opened), field('customer', 'Awarded customer'), field('contract', 'Contract reference'),
          field('quantity', 'Awarded quantity', { max: 19 }), field('value', `Award value (${record.currency})`, { max: 18 }),
          time('awarded_at', 'Awarded at'), evidence(),
        ]);
      }
      break;
    case 'Checklist and submission':
      if (can_edit && approvalAvailable) addForm('add_checklist', 'Add checklist requirement', [
        field('title', 'Requirement', { max: 300 }), field('kind', 'Requirement type', {
          choices: [['document', 'Document'], ['compliance', 'Lot compliance']], initial: 'document',
          help: 'For lot compliance, choose a lot and mark the requirement mandatory and non-waivable.',
        }),
        field('lot', 'Applies to lot', { required: false, choices: [['', 'Entire tender'], ...lotChoices] }),
        field('mandatory', 'Mandatory', { type: 'checkbox', initial: 'yes' }),
        field('nonwaivable', 'Non-waivable', { type: 'checkbox' }),
      ]);
      if (can_edit && preparing && checklist.length) addForm('attach_checklist', 'Attach checklist evidence', [
        checklistField(), evidence(), field('valid_until', 'Evidence expiry date', { type: 'date', required: false }),
        field('deviation', 'Deviation from requirement, if any', { type: 'textarea', required: false, max: 2000 }),
      ]);
      if (can_review && preparing && checklist.some(item => item.evidence_id)) addForm('review_checklist', 'Verify checklist evidence', [
        checklistField(checklistChoices.filter(([id]) => itemsById[id].evidence_id)), reason('Review note and deviation rationale', false),
      ]);
      if (can_waive && preparing && checklist.some(item => !item.nonwaivable)) addForm('waive_checklist', 'Approve checklist waiver', [
        checklistField(checklistChoices.filter(([id]) => !itemsById[id].nonwaivable)), reason('Waiver rationale'),
      ]);
      if (can_submit && preparing) addForm('record_submission', 'Record portal acknowledgement', [
        time('submitted_at', 'Actual submission time'),
        field('submitted_by', 'Person who submitted'), field('acknowledgement', 'Acknowledgement reference', { required: false }),
        evidence(false, 'Acknowledgement file'),
        field('late_reason', 'Explanation for a late submission', { required: false, type: 'textarea', max: 1000 }),
      ]);
      if (can_edit && submitted) addForm('submission_addendum', 'Add submission correction', [reason('Correction details'), evidence()]);
      break;
    case 'Securities and execution':
      if (can_edit && (finance || sectionName==='Order Execution')) {
        if (sectionName==='EMD and Bank Guarantees') addForm('security_add', 'Add EMD / Bank Guarantee', [
          field('kind', 'Security type', { choices: options(awarded.length ? ['EMD', 'PBG'] : ['EMD']), initial: 'EMD' }),
          field('lot', 'Awarded lot for PBG', { required: false, choices: [['', 'Tender level'], ...awarded] }),
          field('instrument','Instrument or exemption category',{choices:options(['EMD - Online/NEFT','EMD - DD','EMD - Bank Guarantee',
            'EMD Exemption - MSME/NSIC',...(awarded.length?['Performance Bank Guarantee (PBG)']:[])])}),
          field('amount', `Amount (${record.currency})`, { max: 18, help: 'For an exemption, enter 0 and attach evidence.' }),
          field('issuer', 'Issuer or exemption authority'), field('reference', 'Instrument reference'),
          day('issued_on', 'Issue date', false), day('expires_on', 'Expiry date', false), followUp(),
          evidence(false, 'Exemption evidence'),
        ]);
        if (sectionName==='EMD and Bank Guarantees' && securitiesOpen.length) addForm('security_step', 'Update security status', [
          field('security', 'Security record', { choices: securitiesOpen.map(item => [item.id, `${item.reference} · ${item.kind} · ${item.state}`]) }),
          field('state', 'New status', { choices: options(['Submitted', 'Active', 'Release Requested', 'Released', 'Forfeited', 'Cancelled']) }),
          day('occurred_on', 'Action date'), field('reference', 'Release or forfeiture reference', { required: false }),
          reason('Status update details'), followUp(), evidence(false, 'Supporting evidence'),
        ]);
        if (sectionName==='EMD and Bank Guarantees' && pbgExtendable.length) addForm('security_extend', 'Extend PBG expiry', [
          field('security', 'PBG record', { choices: pbgExtendable.map(item => [item.id, `${item.reference} · ${item.expires_on}`]) }),
          day('expires_on', 'New expiry date'), reason('Extension reason'), evidence(),
        ]);
        if (awarded.length) {
          if(sectionName==='Order Execution') addForm('execution_entry', 'Record execution milestone', [
            lot(awarded), field('kind', 'Movement', { choices: options(['Dispatched', 'Installed', 'Accepted']) }),
            field('quantity', 'Quantity', { max: 19 }), time('happened_at', 'Actual event time'), field('reference', 'Evidence reference'), evidence(),
          ]);
          if(sectionName==='Payment Status') addForm('invoice_add', 'Record invoice follow-up item', [
            lot(awarded), field('reference', 'Invoice reference'), day('due_on', 'Invoice due date'),
            field('amount', `Invoiced amount (${record.currency})`, { max: 18 }), followUp(), evidence(),
          ]);
        }
        if (sectionName==='Payment Status' && invoicesOpen.length) addForm('invoice_follow_up', 'Record collection follow-up', [
          field('invoice', 'Outstanding invoice', { choices: invoicesOpen.map(item => [item.id, `${item.reference} · ${record.currency} ${item.outstanding}`]) }),
          field('received', `Amount received externally (${record.currency})`, { max: 18, required: false }),
          time('happened_at', 'Actual follow-up or payment time'), field('reference', 'Payment reference, if any', { required: false }),
          followUp(), reason('Follow-up result'), evidence(false, 'Proof of receipt (required for payments)'),
        ]);
      }
      break;
    case 'Pre-bid and market':
      if (can_edit) {
        if (sectionName==='Pre-Bid Clarifications' && approvalAvailable) addForm('prebid_add', 'Add pre-bid query', [
          field('issue', 'Specification issue', { type: 'textarea', max: 1000 }),
          field('change', 'Requested change', { type: 'textarea', max: 1000 }),
          field('responsible', 'Person responsible'),
        ]);
        const queryChoices = (items: PrebidQuery[]): Option[] => items.map(item => [item.id, item.issue]);
        if (sectionName==='Pre-Bid Clarifications' && pendingQueries.length) addForm('prebid_submit', 'Record external query submission', [
          field('query', 'Pre-bid query', { choices: queryChoices(pendingQueries) }), time('happened_at', 'Submission time'),
          field('reference', 'Submission reference'), evidence(false),
        ]);
        if (sectionName==='Pre-Bid Clarifications' && awaitingReply.length) addForm('prebid_reply', 'Record authority response', [
          field('query', 'Pre-bid query', { choices: queryChoices(awaitingReply) }), time('happened_at', 'Response time'),
          field('response', 'Authority response', { type: 'textarea', max: 2000 }), evidence(false),
        ]);
        if (sectionName==='Competitors' && finance) addForm('observe_competitor', 'Record competitor observation', [
          field('competitor', 'Competitor'), field('observation', 'Observation', { type: 'textarea', max: 1500 }),
          field('source', 'Public source or evidence reference', { max: 500 }), day('observed_on', 'Observed on'),
          field('confidence', 'Confidence', { choices: options(['Low', 'Medium', 'High']) }),
        ]);
      }
      break;
    case 'Dates':
      if (can_edit && approvalAvailable) {
        addForm('milestone', 'Record milestone date', [
          field('kind', 'Milestone', { choices: options(['Publication', 'Pre-bid', 'Clarification', 'Opening']) }), time('instant', 'Date and time'),
          reason('Source or change reason'), evidence(false, 'Corrigendum file (required for changes)'),
        ]);
        addForm('corrigendum', 'Record deadline corrigendum', [
          zone(record.source_timezone), field('deadline', 'Revised submission deadline', { type: 'datetime-local' }),
          reason('Corrigendum reason'), evidence(),
        ]);
      }
      break;
  }
  const form = forms.find(value => value.name === action);
  const dates = events.filter(event => ['register', 'corrigendum', 'milestone'].includes(event.kind));
  const safeUrl = record.portal_url?.startsWith('https://') ? record.portal_url : null;

  return <>
    {tab === 'Overview' && <>
      <dl>
        <dt>Portal</dt><dd>{safeUrl ? <a href={safeUrl} target="_blank" rel="noopener noreferrer">{record.portal}</a> : record.portal}</dd>
        <dt>Estimated value</dt><dd>{finance?rupees(record.estimate):mask}</dd>
        {record.fees && <><dt>Tender fees</dt><dd>{record.currency} {record.fees}</dd></>}
        {record.geography && <><dt>Geography</dt><dd>{record.geography}</dd></>}
        {record.procurement_sites && <><dt>Procurement sites</dt><dd>{record.procurement_sites}</dd></>}
      </dl>
      {identified && record.bid_decision === 'Pending' && !can_review && <p>Awaiting an independent bid reviewer. An administrator can configure tender approval in Organization settings.</p>}
    </>}
    {tab === 'Lots and evaluation' && <>
      <h2>Lots</h2>
      {lots.length ? <div className="table-scroll"><table>
        <thead><tr><th>Lot</th><th>Description</th><th>Offering</th><th>Evaluation</th><th>Observed rank</th><th>Award</th></tr></thead>
        <tbody>{lots.map(item => {
          const award = events.find(event => event.kind === 'award_lot' && event.payload.lot === item.id)?.payload;
          return <tr key={item.id}><td>{item.lot_number}</td><td>{item.description}</td>
            <td>{item.offered_model ? `${item.offered_model} × ${item.offered_quantity}` : 'Pending'}</td>
            <td>{item.evaluation}</td><td>{item.observed_rank ? 'L' + item.observed_rank : '—'}</td>
            <td>{award ? `${award.quantity} · ${finance?rupees(String(award.value)):mask} · ${award.contract}` : '—'}</td></tr>;
        })}</tbody>
      </table></div> : <p>No lots recorded.</p>}
    </>}
    {tab === 'Checklist and submission' && <>
      <h2>Checklist</h2>
      {checklist.length ? <div className="table-scroll"><table>
        <thead><tr><th>Requirement</th><th>Applies to</th><th>Restriction</th><th>Evidence</th><th>Review</th><th>Deviation</th></tr></thead>
        <tbody>{checklist.map(item => <tr key={item.id}><td>{item.title}</td>
          <td>{item.lot_id ? `Lot ${lotsById[item.lot_id]?.lot_number}` : 'Tender'}</td>
          <td>{item.nonwaivable ? 'Non-waivable' : item.mandatory ? 'Mandatory' : 'Optional'}</td>
          <td><TenderFileLink db={db} file={files.find(file=>file.id===item.evidence_id)}/>{item.valid_until && ` · valid to ${item.valid_until}`}</td>
          <td>{item.waiver_policy?'Waiver approved':item.valid_until&&item.valid_until<new Date().toISOString().slice(0,10)?'Expired':item.reviewed_by?'Verified':item.document_status??'Pending'}</td>
          <td>{item.deviation || '—'}</td></tr>)}</tbody>
      </table></div> : <p>No checklist requirements recorded.</p>}
      <h2>{submitted ? 'Recorded submission' : 'Submission readiness'}</h2>
      {submitted ? <>
        <p>{formatTime(String(submitted.payload.submitted_at), record.source_timezone)} · {String(submitted.payload.submitted_by)}
          {submitted.payload.late && ` · Late — ${submitted.payload.late_reason}`}</p>
        {typeof submitted.payload.acknowledgement === 'string' && <p>Reference {submitted.payload.acknowledgement}</p>}
        <p>Snapshot SHA-256 <code>{String(submitted.payload.snapshot_sha256)}</code></p>
        {detail.submission_details_digest&&<p>Product, compliance and bid snapshot <code>{detail.submission_details_digest}</code></p>}
      </> : detail.readiness.length ? <ul>{detail.readiness.map((item, index) => <li key={item.reason + index}>{item.reason}</li>)}</ul>
        : <p>Checklist is ready for an authorized submission recording. Enter the external portal acknowledgement after the bid is submitted.</p>}
    </>}
    {tab === 'Dates' && <>
      <h2>Milestone history</h2>
      <div className="table-scroll"><table><thead><tr><th>Milestone</th><th>Source time</th><th>Reason</th></tr></thead>
        <tbody>{dates.flatMap(event => {
          const name = String(event.payload.kind || 'Submission deadline');
          const when = String(event.payload.instant || event.payload.deadline);
          const timezone = String(event.payload.timezone || record.source_timezone);
          return [
            <tr key={event.id}><td>{name}</td><td>{formatTime(when, timezone)} ({timezone})</td><td>{String(event.payload.reason || 'Registration')}</td></tr>,
            ...(event.payload.published_at ? [<tr key={event.id + ':published'}><td>Publication</td><td>{formatTime(String(event.payload.published_at), timezone)} ({timezone})</td><td>Registration</td></tr>] : []),
          ];
        })}</tbody>
      </table></div>
      <h2>Upcoming deadline reminders</h2>
      {detail.reminders.filter(item => Date.parse(item.due_at) > Date.now()).length ? <ul>
        {detail.reminders.filter(item => Date.parse(item.due_at) > Date.now()).map(item =>
          <li key={item.days_before}>{item.days_before} {item.days_before === 1 ? 'day' : 'days'} before closing · {formatTime(item.due_at)} IST</li>)}
      </ul> : <p>No upcoming deadline reminders.</p>}
    </>}
    {sectionName==='EMD and Bank Guarantees'&&<>
      <h2>EMD and PBG</h2>
      {securities.length ? <div className="table-scroll"><table>
        <thead><tr><th>Type</th><th>Instrument and reference</th><th>Issuer</th><th>Amount</th><th>Status</th><th>Expiry</th><th>Refund due</th><th>Refunded</th></tr></thead>
        <tbody>{securities.map(item => <tr key={item.id}><td>{item.kind}{item.lot_id && ` · ${lotsById[item.lot_id]?.lot_number}`}</td>
          <td>{item.instrument} {item.reference}</td><td>{item.issuer}</td>
          <td>{item.exemption_evidence?'Exempt':finance?rupees(item.amount):mask}</td>
          <td>{item.refunded_on?'Refunded':item.kind==='EMD'&&item.state==='Release Requested'?'Refund Requested':item.state}{item.expired && ' · Expired'}</td><td>{item.expires_on ?? '—'}</td>
          <td>{item.refund_due??'—'}</td><td>{item.refunded_on??'—'}</td></tr>)}</tbody>
      </table></div> : <p>No security instruments recorded.</p>}
    </>}{sectionName==='Order Execution'&&<>
      <h2>Award execution</h2>
      {execution.length ? <div className="table-scroll"><table>
        <thead><tr><th>Lot</th><th>Event</th><th>Quantity</th><th>Actual time</th><th>Reference</th></tr></thead>
        <tbody>{execution.map(item => <tr key={item.id}><td>{lotsById[item.lot_id]?.lot_number}</td>
          <td>{item.kind}</td><td>{item.quantity}</td><td>{formatTime(item.happened_at, record.source_timezone)}</td><td>{item.reference}</td></tr>)}</tbody>
      </table></div> : <p>No dispatch, installation or acceptance recorded.</p>}
    </>}{sectionName==='Payment Status'&&<>
      <h2>Invoice and collection follow-up</h2>
      {invoices.length ? <div className="table-scroll"><table>
        <thead><tr><th>Invoice</th><th>Milestone</th><th>Invoice date</th><th>Lot</th><th>Due</th><th>Invoiced ({record.currency})</th><th>Recorded receipts</th>
          <th>Outstanding</th><th>Status</th><th>Next follow-up</th></tr></thead>
        <tbody>{invoices.map(item => <tr key={item.id}><td>{item.reference}</td><td>{item.milestone??'—'}</td><td>{item.invoice_on??'—'}</td><td>{lotsById[item.lot_id]?.lot_number}</td>
          <td>{item.due_on}{item.overdue && ' · Overdue'}</td><td>{finance?rupees(item.amount):mask}</td><td>{finance?rupees(item.paid):mask}</td>
          <td>{finance?rupees(item.outstanding):mask}</td><td><Stage value={item.overdue?'Overdue':item.payment_status??'Invoiced'}/></td><td>{item.next_follow_up ?? '—'}</td></tr>)}</tbody>
      </table></div> : <p>No invoices recorded for follow-up.</p>}
    </>}
    {sectionName==='Pre-Bid Clarifications'&&<>
      <h2>Pre-bid queries</h2>
      {prebid.length ? <div className="table-scroll"><table>
        <thead><tr><th>Specification issue</th><th>Requested change</th><th>Responsible person</th><th>Submission</th><th>Authority response</th><th>Justification</th><th>Corrigendum / Revised spec</th><th>Status</th></tr></thead>
        <tbody>{prebid.map(item => <tr key={item.id}><td>{item.issue}</td><td>{item.change_requested}</td><td>{item.responsible_person}</td>
          <td>{item.submitted_at ? formatTime(item.submitted_at, record.source_timezone) + ' · ' + item.submission_reference : 'Draft'}</td>
          <td>{item.reply && item.reply_at ? formatTime(item.reply_at, record.source_timezone) + ' · ' + item.reply : '—'}</td><td>{item.justification}</td><td>{[item.corrigendum_reference,item.revised_specification].filter(Boolean).join(' · ')}</td><td><Stage value={item.response_status??'Pending'}/></td></tr>)}</tbody>
      </table></div> : <p>No pre-bid queries recorded.</p>}
    </>}{sectionName==='Competitors'&&finance&&<>
      <h2>Competitor observations</h2>
      {competitorObservations.length ? <div className="table-scroll"><table>
        <thead><tr><th>Competitor</th><th>Observation</th><th>Source</th><th>Date</th><th>Confidence</th></tr></thead>
        <tbody>{competitorObservations.map(({ id, payload }) => <tr key={id}><td>{String(payload.competitor)}</td><td>{String(payload.observation)}</td>
          <td>{String(payload.source)}</td><td>{String(payload.observed_on)}</td><td>{String(payload.confidence)}</td></tr>)}</tbody>
      </table></div> : <p>No competitor observations recorded.</p>}
    </>}
    {tab === 'Files and history' && <>
      <h2>Change history</h2>
      <div className="table-scroll"><table><thead><tr><th>When (IST)</th><th>Action</th><th>By</th><th>Details</th></tr></thead>
        <tbody>{events.map(event => <tr key={event.id}><td>{formatTime(event.recorded_at)}</td><td>{labels[event.kind]??event.kind}</td>
          <td>{event.actor_name}</td><td>{String(event.payload.reason || event.payload.decision || event.payload.state || '')}</td></tr>)}</tbody>
      </table></div>
    </>}
    {forms.length > 0 && <div className="settings-tabs" aria-label={tab + ' actions'}>
      {forms.map(item => <button type="button" key={item.name} className="secondary" aria-pressed={action === item.name}
        onClick={() => choose(action === item.name ? '' : item.name)}>{item.button}</button>)}
    </div>}
    {form && <CommandForm key={form.name} action={form.name} label={form.button} fields={form.fields} command={async (...args) => {
      await command(...args);
      choose('');
    }} busy={busy} dateZone={record.source_timezone} />}
  </>;
}

const PdfPreview=lazy(()=>import('./TenderPdfPreview').then(module=>({default:module.TenderPdfPreview})));
async function requestTenderFile(db:SupabaseClient<Database>,stage:string,file?:File,mime?:string) {
    const {data}=await db.auth.getSession();
    if(!data.session)throw new Error('Sign in again to access attachments.');
    const endpoint=new URL('/functions/v1/private-files',import.meta.env.VITE_SUPABASE_URL);
    endpoint.searchParams.set('stage',stage);
    const response=await fetch(endpoint,{
      method:file?'POST':'GET',credentials:'omit',
      headers:{authorization:'Bearer '+data.session.access_token,apikey:import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
        ...(file&&mime?{'content-type':mime}:{})},body:file,
    });
    if(!response.ok)throw new Error(response.status===422?'The file contents do not match the selected format.':
      'Attachment service is unavailable or access has changed.');
    return response;
  }

function TenderFileLink({db,file}:{db:SupabaseClient<Database>;file?:TenderFile}) {
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  if(!file)return '—';
  if(file.status!=='Available')return file.title??file.name;
  return <><button className="link" type="button" disabled={busy} onClick={async()=>{
    setBusy(true);setError('');
    try {
      const blob=await (await requestTenderFile(db,file.id)).blob();
      const url=URL.createObjectURL(blob);
      const link=document.createElement('a');
      link.href=url;
      link.download=file.name;
      link.click();
      window.setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch{setError('Document is unavailable.');}
    finally{setBusy(false);}
  }}>{file.title??file.name}</button>{error&&<small role="alert">{error}</small>}</>;
}

function TenderAttachments({db,organization,detail,refresh}:{
  db:SupabaseClient<Database>;organization:string;detail:TenderDetail;refresh:()=>void;
}) {
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [uploads,setUploads]=useState<File[]>([]);
  const [replacement,setReplacement]=useState<TenderFile>();
  const [category,setCategory]=useState(documentCategories[0]);
  const [preview,setPreview]=useState<{file:TenderFile;blob:Blob;url?:string}>();
  const reservations=useRef(new Map<File,{body:string;key:string;stage?:string}>());
  const isFinance=detail.can_view_tender_financials;
  const allowedCategories=isFinance?documentCategories:documentCategories.filter(name=>!['BoQ / Price Schedule','Submitted Bid Packet'].includes(name));
  const latestByPrior=new Map(detail.files.filter(file=>file.replaces&&file.status==='Available').map(file=>[file.replaces,file]));
  const availableForPreview=(file:TenderFile)=>{
    const mime=file.mime??attachmentMime(file.name);
    return mime==='application/pdf'||Boolean(mime?.startsWith('image/'));
  };
  useEffect(()=>()=>{if(preview?.url)URL.revokeObjectURL(preview.url);},[preview]);

  async function upload(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(busy||!uploads.length)return;
    const form=event.currentTarget;
    const values=new FormData(form);
    if(uploads.length>10||replacement&&uploads.length!==1){setError('Choose up to 10 files, or one replacement.');return;}
    if(uploads.some(file=>!file.size||file.size>52_428_800||!attachmentMime(file.name))){
      setError('Choose PDF, supported images, Word (.docx) or Excel (.xlsx) files up to 50 MB each.');return;
    }
    setBusy(true);setMessage('');setError('');
    const failures:string[]=[];
    const unconfirmed:File[]=[];
    let available=0, awaiting=0, rejected=0;
    for(const file of uploads){
      try {
        const mime=attachmentMime(file.name)!;
        const metadata={title:String(values.get('title')||'').trim()||file.name.slice(0,200),
          category,tag:String(values.get('tag')||'').trim(),review_notes:String(values.get('notes')||'').trim(),replaces:replacement?.id??null};
        const serial=JSON.stringify(metadata);
        let reservation=reservations.current.get(file);
        if(reservation?.body!==serial){reservation={body:serial,key:crypto.randomUUID()};reservations.current.set(file,reservation);}
        if(!reservation.stage){
          const saved=await db.rpc('reserve_tender_document',{p_org:organization,p_tender:detail.record.id,p_key:reservation.key,
            p_name:file.name,p_mime:mime,p_size:file.size,p_metadata:metadata});
          if(saved.error||!saved.data)throw new Error(saved.error?.message??'Could not reserve the attachment.');
          reservation.stage=saved.data;
        }
        const result=await (await requestTenderFile(db,reservation.stage,file,mime)).json() as {status:string};
        if(result.status==='available')available++;
        else if(result.status==='rejected')rejected++;
        else awaiting++;
      }catch(failure){failures.push(file.name+' — '+(failure instanceof Error?failure.message:'Upload failed.'));unconfirmed.push(file);}
    }
    setUploads(unconfirmed);setBusy(false);
    if(!unconfirmed.length){form.reset();setReplacement(undefined);}
    if(failures.length)setError(failures.join('\n'));
    if(available+awaiting+rejected)setMessage(available+' available · '+awaiting+' incomplete · '+rejected+' rejected');
    refresh();
  }

  async function openFile(file:TenderFile,view:boolean) {
    if(busy)return;
    setBusy(true);setError('');
    try {
      const blob=await (await requestTenderFile(db,file.id)).blob();
      if(view)setPreview({file,blob,url:blob.type.startsWith('image/')?URL.createObjectURL(blob):undefined});
      else{
        const url=URL.createObjectURL(blob);
        const link=document.createElement('a');
        link.href=url;link.download=file.name;link.click();
        window.setTimeout(()=>URL.revokeObjectURL(url),1000);
      }
    }catch(failure){setError(failure instanceof Error?failure.message:'Unable to read the attachment.');}
    finally{setBusy(false);}
  }

  return <>
    <h2>Document repository</h2>
    <TenderTable headers={['Document','Category','Version','Uploaded by','Uploaded','Review notes','Upload status','Actions']}
      empty="No tender documents recorded." rows={detail.files.map(file=>[
        file.status==='Available'&&availableForPreview(file)?<button type="button" className="link" disabled={busy}
          onClick={()=>void openFile(file,true)}>{file.title??file.name}</button>:file.title??file.name,file.category??'Unclassified',
        [file.tag,file.replaces?'Replacement':null,latestByPrior.has(file.id)?'Superseded':null].filter(Boolean).join(' · '),
        file.uploaded_by,file.uploaded_at&&formatTime(file.uploaded_at),file.review_notes,<Stage value={file.status}/>,
        <div className="lead-actions">
          {file.status==='Available'&&<>
            {availableForPreview(file)&&<button type="button" className="link" disabled={busy} onClick={()=>void openFile(file,true)}>Preview</button>}
            <button type="button" className="link" disabled={busy} onClick={()=>void openFile(file,false)}>Download</button>
          </>}
          {detail.can_edit&&file.category&&!latestByPrior.has(file.id)&&<button type="button" className="link" onClick={()=>{
            setReplacement(file);setCategory(file.category??documentCategories[0]);setUploads([]);
          }}>Upload new version</button>}
        </div>])}/>
    {detail.can_edit&&<form onSubmit={upload} className="policy-form">
      <fieldset disabled={busy}><legend>{replacement?'Replace '+(replacement.title??replacement.name):'Upload tender documents'}</legend>
        {replacement&&<button type="button" className="link" onClick={()=>{setReplacement(undefined);setUploads([]);}}>Cancel version replacement</button>}
        <div className="policy-fields">
          <label title="Defaults to the filename">Document title<input name="title" maxLength={200}/></label>
          <label>Document category<select value={category} disabled={!!replacement} onChange={event=>setCategory(event.target.value)}>
            {allowedCategories.map(value=><option key={value}>{value}</option>)}</select></label>
          <label>Version / tag<input name="tag" maxLength={80}/></label>
          <label>Review notes<input name="notes" maxLength={1000}/></label>
        </div>
        <div className="tender-drop" onDragOver={event=>event.preventDefault()} onDrop={event=>{
          event.preventDefault();if(!busy)setUploads(Array.from(event.dataTransfer.files));
        }}>
          <label>Choose or drop files<input type="file" multiple={!replacement} accept={attachmentAccept}
            onChange={event=>setUploads(Array.from(event.target.files??[]))}/></label>
          <p className="muted">{uploads.length?uploads.map(file=>file.name).join(', '):'PDF, images, Word (.docx) or Excel (.xlsx) · up to 50 MB each'}</p>
        </div>
        <button type="submit" disabled={!uploads.length}>{busy?'Uploading…':'Upload documents'}</button>
      </fieldset>
    </form>}
    {detail.files.some(file=>file.status==='Upload incomplete')&&<button type="button" className="secondary" onClick={refresh}>Refresh upload status</button>}
    {message&&<p role="status">{message}</p>}{error&&<p role="alert" className="error tender-upload-error">{error}</p>}
    {preview&&<LeadDialog className="tender-preview-dialog" title={preview.file.title??preview.file.name} onClose={()=>setPreview(undefined)}>
      {preview.url?<div className="tender-preview"><img src={preview.url} alt={preview.file.title??preview.file.name}/></div>:
        <Suspense fallback={<p role="status">Loading preview…</p>}><PdfPreview file={preview.blob}/></Suspense>}
    </LeadDialog>}
  </>;
}

function TenderSupplement({db,organization,tab,detail,command,busy,refresh,requestedForm}:{
  db:SupabaseClient<Database>;organization:string;tab:string;detail:TenderDetail;command:Command;busy:boolean;refresh:()=>void;requestedForm:string
}) {
  const [activeForm,setActiveForm]=useState(requestedForm?'stage':'');
  useEffect(()=>{if(requestedForm)setActiveForm('stage');},[requestedForm]);
  const [exportError,setExportError]=useState('');
  const {record,can_edit:edit,can_view_tender_financials:finance,choices}=detail;
  const forms:{key:string;action:TenderCommand;label:string;fields:Field[]}[]=[];
  const add=(action:TenderCommand,label:string,fields:Field[],key:string=action)=>forms.push({action,label,fields,key});
  const evidence=(required=false)=>picker('file','Attachment',detail.files.filter(f=>f.status==='Available')
    .map(f=>({id:f.id,name:f.title??f.name})),'No attachment',required);
  const lineChoices=detail.product_lines.map(line=>({id:line.id,name:line.model+' × '+line.quantity,product_id:line.product_id}));
  const editable=edit&&['Identified','Preparing'].includes(record.lifecycle);
  const amount=(value:string|number|null|undefined)=>finance?rupees(value):mask;
  let content:React.ReactNode=null;
  async function exportFile(run:()=>Promise<void>){
    setExportError('');
    try {await run();}
    catch {setExportError('The export could not be generated. Try again.');}
  }
  switch(tab){
    case 'Tender Overview': {
      const dates=[['Publication',record.publication_at],['Pre-bid meeting',record.prebid_at],['Clarification deadline',record.clarification_at],
        ['Submission deadline',record.deadline],['Technical opening',record.technical_open_at],['Financial opening',record.financial_open_at]];
      content=<>
        <h2>Tender master</h2>
        <dl className="lead-facts">
          {[
            ['Executive',record.owner_name],['Salesperson',record.salesperson_name],['Customer',record.customer_name],
            ['Procurement agency',record.procurement_agency],['Channel partner',record.distributor_name],['State',record.geography],
            ['Priority',record.priority],['Validity (days)',record.validity_days],['Delivery period (days)',record.delivery_days],
            ['EMD',amount(record.emd_amount)],['PBG',finance?record.pbg_requirement:mask],
            ['Payment terms',record.payment_terms],['Warranty',record.warranty_requirement],['Notes',record.notes],
          ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value??'—'}</dd></div>)}
        </dl>
        <h2>Key dates</h2>
        <TenderTable headers={['Milestone','Date and time']} rows={dates.map(([label,value])=>[label,value&&formatTime(value,record.source_timezone)])}
          empty="No milestone dates."/>
        <DeadlineHistory db={db} detail={detail}/>
      </>;
      if(edit){
        add('stage','Change tender stage',[field('status','Lifecycle stage',{choices:options(stages),initial:record.stage}),reason('Change reason')]);
        if(editable&&record.bid_decision!=='Go')add('master','Edit tender master',masterFields(choices,finance,record));
      }
      break;
    }
    case 'Product Requirements': {
      content=<><h2>Product lines</h2><TenderTable headers={['Category','AVI model','Quantity','Unit estimate','Line total','Specifications','Action']}
        rows={detail.product_lines.map(line=>[line.category,line.model,line.quantity,amount(line.unit_price),amount(line.line_total),line.specifications,
          editable&&<button className="link" type="button" onClick={()=>setActiveForm(line.id)}>Edit</button>])}
        empty="No product lines recorded. Add models from the AVI product catalogue."/>
        {editable&&!choices.products.length&&<p className="lead-feedback">Add or activate a model in the <a href="/products">Product Catalogue</a> before adding a tender line.</p>}</>;
      if(editable&&choices.products.length){
        const modelFields=(line?:ProductLine):Field[]=>[
          ...(line?[{...picker('id','Product line',[{id:line.id,name:line.model}],'',true),initial:line.id}]:[]),
          {...picker('product_id','AVI catalogue model',choices.products,'',true),initial:line?.product_id},
          field('quantity','Required quantity',{type:'number',min:1,step:1,initial:line?.quantity.toString()}),
          ...(finance?[moneyField('unit_price','Unit estimated price (₹)',false,line?.unit_price)]:[]),
          field('specifications','Specification summary',{type:'textarea',required:false,max:2000,initial:line?.specifications}),
        ];
        add('product_line','Add Product Line',modelFields());
        const selected=detail.product_lines.find(item=>item.id===activeForm);
        if(selected)add('product_line','Edit Product Line',modelFields(selected),selected.id);
      }
      break;
    }
    case 'Technical Compliance': {
      const rows=detail.compliance.map(item=>{
        const model=detail.product_lines.find(line=>line.id===item.line_id)?.model??'';
        return [model,item.serial,item.specification,item.parameter??'',item.offered??'',item.status,item.deviation??'',
          detail.files.find(file=>file.id===item.evidence_id)?.title??detail.files.find(file=>file.id===item.evidence_id)?.name??'',item.remarks??''];
      });
      const headers=['Offered model','Serial','Tender specification','Required parameter','Offered specification','Status','Deviation','Document','Remarks'];
      content=<><div className="card-heading"><h2>Technical Compliance</h2>
        {detail.can_export&&rows.length>0&&<div className="lead-actions">
          <button className="secondary" onClick={()=>void exportFile(()=>downloadWorkbook([headers,...rows],'Technical compliance',record.internal_id+'.xlsx'))}>Export Excel</button>
          <button className="secondary" onClick={()=>void exportFile(async()=>{
            const {tenderPdf}=await import('./tenderExports');
            await tenderPdf('Technical Compliance',record.internal_id,rows.map(row=>({heading:row[1]+' · '+row[0],
              value:headers.slice(2).map((label,index)=>label+': '+row[index+2]).join('\n')})));
          })}>Export Branded PDF</button></div>}</div>
        <TenderTable headers={headers} rows={rows.map((row,index)=>row.map((cell,i)=>i===5?<Stage value={cell}/>:i===7?
          <TenderFileLink db={db} file={detail.files.find(file=>file.id===detail.compliance[index].evidence_id)}/>:cell))}
          empty="No compliance rows recorded."/>
        {editable&&lineChoices.length>0&&<ComplianceEntry {...{command,busy,db,organization}} lines={lineChoices} files={detail.files}/>}
      </>;
      break;
    }
    case 'Eligibility Checklist':
      if(editable&&detail.checklist.length)add('checklist_status','Update checklist status',[
        picker('id','Checklist item',detail.checklist.map(item=>({id:item.id,name:item.title})),'',true),
        field('status','Document status',{choices:options(['Required','Available','Pending','Expired','Not Applicable'])}),
        dayField('valid_until','Document expiry'),evidence()]);
      break;
    case 'Documents':
      content=<TenderAttachments {...{db,organization,detail,refresh}}/>;
      break;
    case 'Pre-Bid Clarifications': {
      const lines=detail.tracking.prebid.map((item,index)=>({heading:(index+1)+'. '+item.issue,
        value:['Requested amendment: '+item.change_requested,'Technical / clinical justification: '+(item.justification??'—')].join('\n')}));
      content=detail.can_export&&lines.length>0?<div className="lead-actions">
        <button className="secondary" onClick={()=>void exportFile(async()=>{
          const {prebidWord}=await import('./tenderExports');
          await prebidWord(record.internal_id,record.authority,lines);
        })}>Export Representation to Word</button>
        <button className="secondary" onClick={()=>void exportFile(async()=>{
          const {tenderPdf}=await import('./tenderExports');
          await tenderPdf('Pre-Bid Representation',record.internal_id,[{heading:'To '+record.authority,value:'Tender '+record.reference},...lines]);
        })}>Export Representation to PDF</button>
      </div>:null;
      if(edit&&detail.tracking.prebid.length)add('prebid_details','Update representation details',[
        picker('id','Pre-bid item',detail.tracking.prebid.map(item=>({id:item.id,name:item.issue})),'',true),
        field('justification','Technical / clinical justification',{type:'textarea',required:false,max:2000}),
        field('corrigendum_ref','Corrigendum reference',{required:false}),field('revised_specification','Revised specification',{type:'textarea',required:false,max:2000}),
        field('status','Response status',{choices:options(['Pending','Accepted','Partially Accepted','Rejected']),initial:'Pending'})]);
      break;
    }
    case 'Corrigenda & Deadline Audit Log':
      content=<DeadlineHistory db={db} detail={detail}/>;
      if(editable)add('deadline_change','Add corrigendum',[
        field('corrigendum_ref','Corrigendum number'),dayField('issue_on','Issue date',true),
        field('summary','Summary of changes',{type:'textarea',max:2000}),evidence(true),
        ...([['deadline','Revised submission deadline'],['prebid_at','Revised pre-bid meeting'],['clarification_at','Revised clarification deadline']])
          .map(([name,label])=>field(name,label,{type:'datetime-local',required:false}))]);
      break;
    case 'EMD and Bank Guarantees':
      if(edit&&finance&&detail.tracking.securities.length)add('security_dates','Record refund dates',[
        picker('id','Instrument',detail.tracking.securities.map(item=>({id:item.id,name:item.reference})),'',true),
        dayField('refund_due','Refund due date'),dayField('refunded_on','Actual refund date')]);
      break;
    case 'Financial Bid': {
      const bid=detail.bid;
      const components=[['base_price','Base price'],['gst','GST'],['freight','Freight / installation'],['warranty','Warranty'],['margin','Distributor margin']] as const;
      content=<><h2>Financial Bid</h2>{finance?<><dl className="lead-facts">
        {[...components,['final_value','Final quoted value'] as const].map(([key,label])=><div key={key}><dt>{label}</dt><dd>{amount(bid?.[key])}</dd></div>)}
        </dl><h3>Financial opening results</h3><TenderTable headers={['Bidder','Ranking','Quote']}
          rows={detail.competitors.filter(entry=>entry.rank).map(entry=>[entry.company,entry.rank,amount(entry.price)])} empty="No competitor ranks recorded."/>
        </>:<p>Financial bid and quoted prices are restricted. {mask}</p>}</>;
      if(editable&&finance)add('financial_bid','Save financial bid',components.map(([key,label])=>moneyField(key,label,key==='base_price',bid?.[key]?.toString())));
      break;
    }
    case 'Competitors': {
      content=<><h2>Competing bidders</h2><TenderTable headers={['Company','Brand','Model','Technical status','Rank','Quoted price','Remarks']}
        rows={detail.competitors.map(item=>[item.company,item.brand,item.model,<Stage value={item.qualification}/>,finance?item.rank:mask,amount(item.price),item.remarks])}
        empty="No competitors recorded."/></>;
      if(edit){
        const competitorFields=(item?:Competitor):Field[]=>[
          ...(item?[{...picker('id','Competitor record',[{id:item.id,name:item.company}],'',true),initial:item.id}]:[]),
          field('company','Competitor company',{initial:item?.company}),field('brand','Brand',{required:false,initial:item?.brand}),
          field('model','Offered model',{required:false,initial:item?.model}),
          field('qualification','Technical qualification',{choices:options(['Pending','Qualified','Disqualified']),initial:item?.qualification??'Pending'}),
          ...(finance?[field('rank','Financial ranking',{choices:[['','Unranked'],...options(['L1','L2','L3','Other'])],required:false,initial:item?.rank}),
            moneyField('price','Quoted price (₹)',false,item?.price?.toString())]:[]),
          field('remarks','Remarks',{required:false,type:'textarea',max:1500,initial:item?.remarks})];
        add('competitor','Add competitor',competitorFields());
        const item=detail.competitors.find(row=>row.id===activeForm);
        if(item)add('competitor','Edit competitor',competitorFields(item),item.id);
        content=<>{content}<div className="lead-actions">{detail.competitors.map(item=>
          <button className="link" key={item.id} onClick={()=>setActiveForm(item.id)}>Edit {item.company}</button>)}</div></>;
      }
      break;
    }
    case 'Approvals': {
      const pending=detail.approvals.filter(item=>item.status==='Pending');
      content=<><h2>Management approvals</h2><TenderTable headers={['Approval','Status','Requested by','Requested','Reviewer','Reviewed','Request and decision comments']}
        rows={detail.approvals.map(row=>[row.kind,<Stage value={row.status}/>,row.requester,formatTime(row.requested_at),row.reviewer,
          row.reviewed_at&&formatTime(row.reviewed_at),[row.request_comments,row.comments].filter(Boolean).join(' · ')])} empty="No approval requests recorded."/></>;
      if(edit)add('approval_request','Request approval',[
        field('kind','Approval type',{choices:options(finance?approvalKinds:[approvalKinds[0]])}),
        field('comments','Request comments',{type:'textarea',required:false,max:1000})]);
      if(detail.can_approve&&pending.length)add('approval_review','Review approval',[
        picker('id','Approval request',pending.map(item=>({id:item.id,name:item.kind})),'',true),
        field('status','Decision',{choices:options(['Approved','Changes Requested','Rejected'])}),field('comments','Approver comments',{type:'textarea',max:1000})]);
      break;
    }
    case 'Order Execution': {
      const awarded=['Awarded','Order Execution','Completed'].includes(record.stage);
      const awardedQuantity=detail.events.filter(event=>event.kind==='award_lot').reduce((sum,event)=>sum+Number(event.payload.quantity??0),0);
      const installed=detail.tracking.execution.filter(row=>row.kind==='Installed').reduce((sum,row)=>sum+Number(row.quantity),0);
      const dispatched=detail.tracking.execution.filter(row=>row.kind==='Dispatched').reduce((sum,row)=>sum+Number(row.quantity),0);
      const terms=record.execution_terms;
      const ordered=Number(terms?.order_quantity??awardedQuantity);
      content=awarded?<><h2>Order fulfilment</h2><dl className="lead-facts">
        {[
          ['PO / NOA',terms?.po],['Order date',terms?.po_date],
          ['Delivery deadline',terms?.delivery_on],['Order quantity',ordered],['Dispatched',dispatched],['Installed',installed],
          ['Pending installation',Math.max(0,ordered-installed)],['Site readiness',terms?.site_status],['CRAC status',terms?.crac],
          ['Payment status',finance?(detail.tracking.invoices.map(invoice=>invoice.payment_status??'Invoiced').join(', ')||'Unbilled'):'Restricted'],
          ['LD risk',terms?.ld_risk],['LD amount',amount(terms?.ld_amount)],['PBG status',detail.tracking.securities.filter(s=>s.kind==='PBG').map(s=>s.state).join(', ')||'—'],
        ].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value??'—'}</dd></div>)}
      </dl></>:<p>Execution opens after a lot award is recorded.</p>;
      if(awarded&&edit){
        add('execution_terms','Update fulfilment milestones',[
          field('po','PO / NOA number',{initial:String(terms?.po??'')}),dayField('po_date','PO / NOA date',true,String(terms?.po_date??'')),
          field('order_quantity','Order quantity',{type:'number',required:false,min:Math.max(1,dispatched),step:.001,
            initial:ordered>0?String(ordered):undefined,help:'Cannot exceed the awarded quantity.'}),
          dayField('delivery_on','Delivery deadline',true,String(terms?.delivery_on??'')),
          field('site_status','Site readiness',{choices:options(['Not Ready','In Progress','Ready']),initial:String(terms?.site_status??'Not Ready')}),
          field('crac','CRAC status',{choices:options(['Pending','Submitted','Accepted']),initial:String(terms?.crac??'Pending')}),
          field('ld_risk','LD risk',{required:false,initial:String(terms?.ld_risk??'')}),
          ...(finance?[moneyField('ld_amount','LD amount (₹)',false,String(terms?.ld_amount??''))]:[])]);
      }
      break;
    }
    case 'Payment Status': {
      const milestones=detail.billing_milestones;
      const invoices=detail.tracking.invoices;
      content=<><h2>Billing milestones</h2><TenderTable headers={['Milestone','Due date','Invoice','Status','Action']}
        rows={milestones.map(item=>{
          const invoice=invoices.find(row=>row.id===item.invoice_id);
          return [item.title,item.due_on,invoice?.reference,<Stage value={invoice?.payment_status??'Unbilled'}/>,
            edit&&finance&&<button type="button" className="link" onClick={()=>setActiveForm(item.id)}>Edit</button>];
        })} empty="No billing milestones planned."/></>;
      if(edit&&finance&&record.execution_terms?.po){
        const paymentFields=(item?:typeof milestones[number]):Field[]=>[
          ...(item?[{...picker('id','Milestone record',[{id:item.id,name:item.title}],'',true),initial:item.id}]:[]),
          field('title','Milestone',{initial:item?.title}),dayField('due_on','Due date',true,item?.due_on),
          {...picker('invoice','Linked invoice',invoices.map(row=>({id:row.id,name:row.reference})),'Unbilled'),initial:item?.invoice_id??undefined}];
        add('payment_milestone','Add billing milestone',paymentFields());
        const item=milestones.find(row=>row.id===activeForm);
        if(item)add('payment_milestone','Edit billing milestone',paymentFields(item),item.id);
      }
      if(edit&&finance&&detail.tracking.invoices.length)add('invoice_terms','Record payment milestone',[
        picker('id','Invoice',detail.tracking.invoices.map(item=>({id:item.id,name:item.reference})),'',true),
        dayField('invoice_on','Invoice date'),field('milestone','Payment milestone')]);
      break;
    }
    case 'Activity History':
      content=<><h2>Linked tasks and visits</h2><TenderTable headers={['Activity','Type','Status','Scheduled']}
        rows={detail.activities.map(row=>[row.title,row.kind==='task'?'Task':'Visit',<Stage value={row.status}/>,row.planned_at&&formatTime(row.planned_at)])}
        empty="No linked field activity is visible."/></>;
      break;
  }
  const form=forms.find(item=>item.key===activeForm);
  return <>{content}{exportError&&<p role="alert" className="error">{exportError}</p>}
    {!!forms.length&&<div className="settings-tabs tender-form-actions">{forms.filter(item=>item.key===item.action).map(item=>
      <button className="secondary" type="button" aria-pressed={activeForm===item.key} key={item.key}
        onClick={()=>setActiveForm(activeForm===item.key?'':item.key)}>{item.label}</button>)}</div>}
    {form&&<CommandForm key={form.key} action={form.action} command={async(...args)=>{await command(...args);setActiveForm('');}}
      busy={busy} fields={form.fields} label={form.label} dateZone={record.source_timezone}/>}
  </>;
}

function DeadlineHistory({db,detail}:{db:SupabaseClient<Database>;detail:TenderDetail}) {
  const labels:Record<string,string>={deadline:'Submission deadline',prebid_at:'Pre-bid meeting',clarification_at:'Clarification deadline'};
  return <><h2>Deadline change history</h2><TenderTable headers={['Corrigendum','Issue date','Milestone','Previous','Revised','Change','Document','Recorded']}
    rows={detail.deadline_history.map(row=>[row.corrigendum_ref,row.issue_on,labels[row.field_name],
      row.previous_date&&formatTime(row.previous_date,detail.record.source_timezone),formatTime(row.new_date,detail.record.source_timezone),
      row.summary,<TenderFileLink db={db} file={detail.files.find(file=>file.id===row.file_id)}/>,formatTime(row.changed_at)])} empty="No deadline changes have been recorded."/></>;
}

function ComplianceEntry({command,busy,lines,files,db,organization}:{command:Command;busy:boolean;
  lines:(Named&{product_id:string})[];files:TenderFile[];db:SupabaseClient<Database>;organization:string}) {
  const [chosenLine,setChosenLine]=useState('');
  const [offered,setOffered]=useState('');
  const [filling,setFilling]=useState(false);
  const [mode,setMode]=useState<'one'|'paste'>('one');
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const request=useRef<{key:string;body:string}|undefined>(undefined);
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(saving||busy)return;
    const form=event.currentTarget;
    const fields=Object.fromEntries(new FormData(form).entries()) as Record<string,string>;
    setSaving(true);setError('');
    try{
      let rows:Payload[];
      if(mode==='paste'){
        const {read,utils}=await import('xlsx');
        const sheet=read(fields.rows,{type:'string',raw:true,sheetRows:102});
        const parsed=utils.sheet_to_json<string[]>(sheet.Sheets[sheet.SheetNames[0]],{header:1,raw:false,blankrows:false});
        rows=parsed.map(([serial,specification,parameter,offered,status,deviation,remarks])=>
          ({serial,specification,parameter:parameter||null,offered:offered||null,status,deviation:deviation||null,remarks:remarks||null}));
      } else {
        const {line_id, ...row}=fields;
        rows=[Object.fromEntries(Object.entries(row).map(([key,value])=>[key,value.trim()||null]))];
      }
      if(rows.length<1||rows.length>100||rows.some(row=>!row.serial||!row.specification||!complianceStates.includes(String(row.status)))) {
        throw new Error('Enter 1–100 rows with a serial, tender specification and valid compliance status.');
      }
      const payload={line_id:fields.line_id,rows};
      const body=JSON.stringify(payload);
      if(request.current?.body!==body)request.current={body,key:crypto.randomUUID()};
      await command('compliance',payload,request.current.key);
      request.current=undefined;
      setOffered('');
      form.reset();
    }catch(failure){setError(failure instanceof Error?failure.message:'Unable to save compliance.');}
    finally{setSaving(false);}
  }
  return <details className="field-history tender-compliance"><summary>+ Add Specification Row</summary>
    <div className="settings-tabs"><button type="button" className="secondary" aria-pressed={mode==='one'} onClick={()=>setMode('one')}>Single row</button>
      <button className="secondary" type="button" aria-pressed={mode==='paste'} onClick={()=>setMode('paste')}>Paste CSV</button></div>
    <form onSubmit={save}>
      <label>Product line<select name="line_id" required value={chosenLine} onChange={event=>{setChosenLine(event.target.value);setOffered('');}}><option value="">Choose model</option>
        {lines.map(line=><option value={line.id} key={line.id}>{line.name}</option>)}</select></label>
      {mode==='paste'?<label>CSV rows<textarea name="rows" required rows={6} maxLength={70_000}
        placeholder="Serial, specification, parameter, offered, status, deviation, remarks"/>
        <small>Paste data rows without a header. An existing serial on this product line will be updated.</small></label>:<div className="policy-fields">
        <label>Serial number<input name="serial" required maxLength={60}/></label>
        <label>Tender specification<textarea name="specification" required maxLength={2000}/></label>
        <label>Required parameter<input name="parameter" maxLength={1000}/></label>
        <label>Offered specification<textarea name="offered" maxLength={1500} value={offered} onChange={event=>setOffered(event.target.value)}/></label>
        <button type="button" className="secondary" disabled={!chosenLine||filling} onClick={async()=>{
          const product=lines.find(line=>line.id===chosenLine)?.product_id;
          if(!product)return;
          setFilling(true);setError('');
          try {
            const result=await db.rpc('product_spec_sheet',{p_org:organization,p_product:product});
            if(result.error)throw new Error(result.error.message);
            const sheet=result.data as {summary?:string;specifications?:{name:string;value:string}[]}|null;
            const text=[sheet?.summary,...(sheet?.specifications??[]).map(row=>row.name+': '+row.value)].filter(Boolean).join('\n');
            if(!text)throw new Error('This model has no catalogue specifications.');
            setOffered(text.slice(0,1500));
          } catch(failure){setError(failure instanceof Error?failure.message:'Unable to load catalogue specifications.');}
          finally{setFilling(false);}
        }}>{filling?'Loading specifications…':'Fill offered specification from catalogue'}</button>
        <label>Compliance status<select name="status">{complianceStates.map(status=><option key={status}>{status}</option>)}</select></label>
        <label>Deviation<textarea name="deviation" maxLength={1000}/></label>
        <label>Supporting document<select name="file"><option value="">No attachment</option>
          {files.filter(file=>file.status==='Available').map(file=><option key={file.id} value={file.id}>{file.title??file.name}</option>)}</select></label>
        <label>Remarks<textarea name="remarks" maxLength={1000}/></label>
      </div>}
      <button disabled={saving||busy}>{saving?'Saving…':'Save compliance'}</button>
      {error&&<p role="alert" className="error">{error}</p>}
    </form>
  </details>;
}
