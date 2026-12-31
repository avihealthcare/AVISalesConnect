import { attachmentAccept, attachmentMime } from '../../../supabase/functions/_shared/attachment-formats.js';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AviIcon } from './AviIcon';
import { LeadDialog } from './LeadEditor';
import { lazy, Suspense } from 'react';
import type { Database, Json } from '../../../packages/domain/database.types';

type TenderRecord = {
  id: string; authority: string; portal: string; reference: string; portal_url: string | null;
  lifecycle: string; bid_decision: string; deadline: string; source_timezone: string;
  geography: string | null; procurement_sites: string | null; estimate: string | null; fees: string | null;
  title:string;internal_id:string;stage:string;priority:string;salesperson_name?:string;owner?:string;
  customer_id?:string;customer_name?:string;distributor_id?:string;distributor_name?:string;salesperson_id?:string;
  procurement_agency?:string;publication_at?:string;prebid_at?:string;clarification_at?:string;technical_open_at?:string;financial_open_at?:string;
  validity_days?:number;delivery_days?:number;emd_amount?:number;pbg_requirement?:string;payment_terms?:string;warranty_requirement?:string;notes?:string;
  participation_mode?:string;authorized_dealer_id?:string;authorized_dealer_name?:string;
  authority_letter_ref?:string;authority_letter_date?:string;authority_letter_pdf?:string;authority_scope?:string;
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
type ProductLine={id:string;product_id:string|null;product_name?:string;quoted_model?:string;category:string;model:string;quantity:number;unit_price?:string;line_total?:string;specifications?:string;specifications_pdf?:string;compliance_pdf?:string};
type ComplianceRow={id:string;line_id:string;serial:string;specification:string;parameter?:string;offered?:string;status:string;deviation?:string;evidence_id?:string;remarks?:string};
type Competitor={id:string;company:string;model?:string;brand?:string;qualification:string;rank?:string;price?:number;remarks?:string};
type DeadlineChange={id:string;field_name:string;previous_date:string|null;new_date:string;corrigendum_ref:string;issue_on:string;summary:string;file_id:string;changed_at:string};
type Approval={id:string;kind:string;status:string;requester:string;reviewer?:string;requested_at:string;reviewed_at?:string;request_comments?:string;comments?:string};
type SecurityIndex={id:string;tender_id:string;reference:string;kind:string;instrument:string;state:string;expires_on?:string;refund_due?:string;refunded_on?:string;amount?:string};
type Metrics={active:number;pipeline:string|null;l1:number;awarded:number;decided:number;deadlines:number;exposure:string|null};
type Bid={base_price:number;gst:number;freight:number;warranty:number;margin:number;final_value:number;submitted_on?:string;rank_status?:string;remarks?:string;bid_pdf?:string};
type TenderSecurity = { id: string; kind: string; lot_id: string | null; instrument: string; amount: string;
  issuer: string; reference: string; issued_on: string | null; expires_on: string | null; state: string;
  refund_due?:string;refunded_on?:string;next_follow_up: string | null; expired: boolean; follow_up_due: boolean; exemption_evidence: string | null };
type TenderExecution = { id: string; lot_id: string; kind: string; quantity: string; happened_at: string; reference: string };
type TenderInvoice = { payment_status?:string;id: string; lot_id: string; reference: string; due_on: string; amount: string; paid: string; outstanding: string;
  invoice_on?:string;milestone?:string;next_follow_up: string | null; overdue: boolean };
type PrebidQuery = { id: string; issue: string; change_requested: string; responsible_person: string; letter_pdf?:string;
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
  'execution_terms'|'security_dates'|'invoice_terms'|'payment_milestone'|
  'product_requirement'|'product_requirement_delete'|'prebid_entry'|'financial_bid_delete'|'authority_letter'|'authority_letter_delete';
type Payload = Record<string, Json>;
type Command = (action: TenderCommand, payload: Payload, request: string, expectedVersion?:number) => Promise<void>;
type Option = [string, string];
type Field = {
  name: string; label: string; required?: boolean; type?: 'text' | 'date' | 'datetime-local' | 'checkbox' | 'textarea' | 'url' | 'number' | 'hidden' | 'file';
  min?:number;step?:number;category?:string;readOnly?:boolean;
  choices?: Option[]; initial?: string; max?: number; help?: string;
};
type TenderProps = { db: SupabaseClient<Database>; organization: string; membership: string;selectedId?:string;navigate:(id?:string)=>void };

const stages=['Identified','Under Evaluation','Participation Approval Pending','Participating','Pre-Bid Representation Submitted',
  'Awaiting Corrigendum','Documentation In Progress','Bid Submitted','Technical Evaluation','Technical Qualified','Technical Rejected',
  'Financial Bid Opened','L1','L2','Other Ranking','Negotiation','Awarded','Lost','Cancelled','Not Participating','Order Execution','Completed'];
const tabs=['Tender Overview','Product Requirements','Documents','Pre-Bid Clarifications',
  'Corrigenda & Deadline','EMD and Bank Guarantee','Financial Bid','Competitors','Authority Letter'];
const portals=['GeM','CPPP / eProcure','State Medical Corp','Direct Institutional','Other'];
const priorities=['Critical','High','Medium','Low'];
const directoryFilters=[['stage','Status',stages],['geography','State',null],['portal','Tender Portal',null],['priority','Priority',priorities],
  ['owner_name','Tender Executive',null],['salesperson_name','Salesperson',null]] as const;
const filterLabel=(key:string)=>directoryFilters.find(item=>item[0]===key)?.[1]??'Participation / Authorized Dealer';
const documentCategories=['Tender NIT / Bid Document','Technical Specifications','BoQ / Price Schedule','Corrigendum',
  'Pre-Bid Representation','Submitted Bid Packet','Authorization / Certificates','Other'];
const approvalKinds=['Participation Approval','Special Pricing / Discount Approval','EMD / PBG Issuance Approval'];
const stageTone=(stage:string)=>['L1','Awarded','Completed','Technical Qualified','Complied','Approved','Paid'].includes(stage)?'won':
  ['Lost','Cancelled','Technical Rejected','Not Complied','Rejected','Overdue','Expired'].includes(stage)?'lost':
  ['Clarification Required','Partially Complied','Awaiting Corrigendum','Negotiation','Pending','Critical'].includes(stage)?'warm':'active';
const rupees=(value:number|string|undefined|null)=>value==null?'—':new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:0,maximumFractionDigits:2}).format(Number(value));
const mask='••••••••';
const bidAmounts=['base_price','gst','freight','warranty','margin'];
const legacyTabs:Record<string,string>={'Tender Overview':'Overview','Product Requirements':'Lots and evaluation',
 'Corrigenda & Deadline':'Dates','Pre-Bid Clarifications':'Pre-bid and market','Competitors':'Pre-bid and market',
 'EMD and Bank Guarantee':'Securities and execution','Documents':'Checklist and submission'};
const zones = ['Asia/Kolkata', 'UTC', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'America/New_York'];
const labels: Record<string, string> = {
  authority_letter:'Tender participation saved', authority_letter_delete:'Authority letter removed',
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
  product_line:'Product line saved',product_requirement:'Product requirement saved',product_requirement_delete:'Product requirement deleted',prebid_entry:'Pre-bid clarification saved',financial_bid_delete:'Financial bid deleted',compliance:'Technical compliance saved',stage:'Tender stage updated',deadline_change:'Corrigendum recorded',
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
  const savingTender=useRef(false);
  const [startForm,setStartForm]=useState('');
  const [loading,setLoading]=useState(true);
  const [tab,setTab]=useState(tabs[0]);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  useEffect(()=>{
    if(!notice)return;
    const timeout=window.setTimeout(()=>setNotice(''),6500);
    return ()=>window.clearTimeout(timeout);
  },[notice]);
  const [revision,refresh]=useState(0);
  const [query,setQuery]=useState('');
  const [filters,setFilters]=useState<Record<string,string>>({});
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

  const command:Command=async(action,payload,request,expectedVersion)=>{
    const result=await db.rpc('execute_tender_command',{
      p_organization_id:organization,p_action:action,p_payload:payload,p_request_key:request,
      p_tender_id:selected,p_expected_version:selected?(expectedVersion??detail?.record.version):undefined,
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
  const [deadlineFrom,setDeadlineFrom]=useState('');
  const [deadlineTo,setDeadlineTo]=useState('');
  const invalidRange=Boolean(deadlineFrom&&deadlineTo&&deadlineFrom>deadlineTo);
  function matchesDeadline(record:TenderRecord) {
    if(!deadlineFrom&&!deadlineTo)return true;
    const day=localParts(Date.parse(record.deadline),record.source_timezone).slice(0,10);
    return (!deadlineFrom||day>=deadlineFrom)&&(!deadlineTo||day<=deadlineTo);
  }
  const [order,setOrder]=useState('deadline');
  const [descending,setDescending]=useState(false);
  const [view,setView]=useState<'table'|'board'>('table');
  const [expanded,setExpanded]=useState<'filters'|'dates'|null>(null);
  const activeFilters=Object.entries(filters).filter(([,value])=>Boolean(value));
  const hasFilters=Boolean(query||deadlineFrom||deadlineTo||activeFilters.length);
  const clearFilters=()=>{setFilters({});setQuery('');setDeadlineFrom('');setDeadlineTo('');};
  const togglePanel=(panel:'filters'|'dates')=>setExpanded(value=>value===panel?null:panel);
  const filterPanelId=useId(), datePanelId=useId();
  const dateLabel=deadlineFrom||deadlineTo?[deadlineFrom,deadlineTo].map(day=>day?new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(day+'T00:00:00Z')):'Any').join(' – '):'Date Range';
  const current=detail?.record.id===selected?detail:undefined;
  const records=index?.records.filter(record=>matchesDeadline(record)&&Object.entries(filters).every(([key,value])=>!value||(key==='participation'?(value==='Authorized Dealer'?record.participation_mode:participationKey(record)):record[key as keyof TenderRecord])===value)
    && [record.authority,record.internal_id,record.title,record.reference,record.authorized_dealer_name,...(record.products??[]).map(line=>line.model)]
      .some(value=>value?.toLowerCase().includes(query.trim().toLowerCase())))??[];
  records.sort((a,b)=>{
    const key=order==='estimate'&&!index?.can_view_tender_financials?'deadline':order;
    const value=(row:TenderRecord)=>key==='deadline'?Date.parse(row.deadline):key==='estimate'?row.estimate==null?null:Number(row.estimate):key==='stage'?row.stage:row.geography;
    const x=value(a),y=value(b);
    if(x==null||y==null)return Number(x==null)-Number(y==null);
    return (descending?-1:1)*(typeof x==='number'?x-Number(y):x.localeCompare(String(y),'en',{sensitivity:'base'}));
  });
  return <section className="avi-lead-console lead-workspace tender-console"  aria-labelledby="tender-heading">
    {selected&&<button type="button" className="link lead-back" onClick={()=>open()}>← Back to tender register</button>}
    {!selected&&<nav className="tender-breadcrumbs" aria-label="Breadcrumb"><span>Dashboard</span><span aria-hidden="true">/</span><span>Sales</span><span aria-hidden="true">/</span><strong aria-current="page">Tenders</strong></nav>}
    <header className={'page-heading avi-lead-hero'+(!selected?' tender-directory-hero':'')}>
      <div>
        {current&&<p className="lead-number">{current.record.internal_id} · {current.record.reference}</p>}
        <h1 id="tender-heading">{current?current.record.title:'Government & Institutional Tenders'}</h1>
        {!selected&&<p className="tender-subtitle">Manage and track public, institutional, and government tender opportunities</p>}
        {current&&<div className="lead-tags"><span>{current.record.authority}</span><Stage value={current.record.stage}/>
          <Countdown deadline={current.record.deadline} now={tick}/><Participation record={current.record}/></div>}
      </div>
      {!selected&&index?.can_register&&<button type="button" className="avi-primary avi-with-icon" onClick={()=>setCreating(true)}>
        <AviIcon name="add"/>Add New Tender</button>}
      {current?.can_edit&&<div className="lead-actions">
        <button type="button" className="secondary" onClick={()=>{setStartForm(value=>value==='stage'?'stage-again':'stage');setTab('Tender Overview');}}>Change Status</button>
        <button type="button" className="secondary avi-with-icon" onClick={()=>setTab('Documents')}><AviIcon name="upload"/>Quick Upload</button>
      </div>}
    </header>
    {notice&&<p className="lead-feedback avi-upload-toast" role="status">{notice}</p>}
    {error&&<p className="error" role="alert">{error} <button type="button" className="link" onClick={()=>refresh(value=>value+1)}>Retry</button></p>}
    {loading&&!index&&!current&&<p role="status">Loading tenders…</p>}
    {!selected&&index&&!error&&<>
      <TenderKpis index={index}/>
      <div className="avi-data-card tender-directory" aria-label="Tender register" aria-busy={loading}>
        <div className="tender-directory-heading"><h2>Tender Directory</h2><span role="status">{records.length} {records.length===1?'tender':'tenders'}{hasFilters?' of '+index.records.length:''}</span></div>
        <div className="tender-toolbar">
          <label className="tender-search"><AviIcon name="search" size={19}/><span className="avi-sr-only">Search tenders</span>
            <input type="search" placeholder="Search tender ID, title, authority..." value={query} onChange={event=>setQuery(event.target.value)}/></label>
          <button type="button" className="secondary tender-control" aria-label={activeFilters.length?'Filters ('+activeFilters.length+')':'Filters'} aria-expanded={expanded==='filters'} aria-controls={filterPanelId} onClick={()=>togglePanel('filters')}>
            <AviIcon name="filter"/>Filters{activeFilters.length>0&&<span className="tender-filter-count">{activeFilters.length}</span>}<AviIcon name="chevron" size={14}/>
          </button>
          <button type="button" className="secondary tender-control tender-date-trigger" aria-label={'Date Range'+(deadlineFrom||deadlineTo?': '+dateLabel:'')} aria-expanded={expanded==='dates'} aria-controls={datePanelId} onClick={()=>togglePanel('dates')}>
            <AviIcon name="calendar"/><span>{dateLabel}</span><AviIcon name="chevron" size={14}/>
          </button>
          <div className="tender-sort">
            <label><span>Sort by</span><select value={order} onChange={e=>setOrder(e.target.value)} title="Sort by">
              <option value="deadline">Submission deadline</option><option value="stage">Status</option><option value="state">State</option>
              {index.can_view_tender_financials&&<option value="estimate">Tender value</option>}</select></label>
            <button type="button" className="secondary tender-control" onClick={()=>setDescending(!descending)}>{descending?'↓ Descending':'↑ Ascending'}</button>
          </div>
          <div className="tender-view" role="group" aria-label="Tender view">
            <button type="button" className="secondary" aria-pressed={view==='table'} onClick={()=>setView('table')}><AviIcon name="table"/>Table</button>
            <button type="button" className="secondary" aria-pressed={view==='board'} onClick={()=>setView('board')}><AviIcon name="kanban"/>Board</button>
          </div>
          <button type="button" className="secondary tender-control tender-refresh" aria-label="Refresh tenders" title="Refresh tenders" disabled={loading} onClick={()=>refresh(value=>value+1)}><AviIcon name="refresh" size={18}/></button>
        </div>
        <div id={filterPanelId} className="tender-filter-panel" hidden={expanded!=='filters'}>
          <div className="tender-filter-grid">
            {directoryFilters.map(([key,label,choices])=>
              <label key={key}>{label}<select value={filters[key]??''} onChange={event=>setFilters({...filters,[key]:event.target.value})}>
                <option value="">All</option>{(choices??[...new Set(index.records.map(record=>record[key]).filter(Boolean) as string[])].sort())
                  .map(value=><option key={value}>{value}</option>)}
              </select></label>)}
            <label>Participation / Authorized Dealer<select value={filters.participation??''}
              onChange={event=>setFilters({...filters,participation:event.target.value})}>
              <option value="">All</option><option value="Direct">Direct</option><option value="Authorized Dealer">All authorized dealers</option>
              {[...new Set(index.records.filter(record=>record.participation_mode==='Authorized Dealer').map(participationKey))].sort()
                .map(value=><option key={value} value={value}>{value.slice(7)}</option>)}
            </select></label>
          </div>
          <button type="button" className="secondary tender-control" onClick={()=>setExpanded(null)}>Done</button>
        </div>
        <div id={datePanelId} className="tender-filter-panel tender-range-panel" hidden={expanded!=='dates'}>
          <label>Submission deadline from<input type="date" value={deadlineFrom} max={deadlineTo||undefined} onChange={e=>setDeadlineFrom(e.target.value)}/></label>
          <label>Submission deadline to<input type="date" value={deadlineTo} min={deadlineFrom||undefined} onChange={e=>setDeadlineTo(e.target.value)}/></label>
          <button type="button" className="secondary tender-control" onClick={()=>setExpanded(null)}>Done</button>
        </div>
        {invalidRange&&<p className="tender-range-error error" role="alert">The end date must be on or after the start date.</p>}
        {hasFilters&&<div className="tender-active-filters" aria-label="Active filters">
          {activeFilters.map(([key,value])=><button type="button" className="secondary tender-filter-chip" key={key} aria-label={'Clear '+filterLabel(key)+' filter'} onClick={()=>setFilters(previous=>({...previous,[key]:''}))}>
            <span>{filterLabel(key)}: <strong>{value.startsWith('dealer:')?value.slice(7):value}</strong></span><span aria-hidden="true">×</span></button>)}
          {(deadlineFrom||deadlineTo)&&<button type="button" className="secondary tender-filter-chip" aria-label="Clear date range" onClick={()=>{setDeadlineFrom('');setDeadlineTo('');}}><span>{dateLabel}</span><span aria-hidden="true">×</span></button>}
          {query&&<button type="button" className="secondary tender-filter-chip" aria-label="Clear search" onClick={()=>setQuery('')}><span>Search: <strong>{query}</strong></span><span aria-hidden="true">×</span></button>}
          <button type="button" className="link tender-clear" onClick={clearFilters}>Clear all</button>
        </div>}
        {view==='table'?<div className="table-scroll tender-table-scroll" tabIndex={0} role="region" aria-label="Tender directory table (scroll horizontally for more columns)"><table className="lead-table tender-directory-table">
            <thead><tr>{['Internal ID / Bid No.','Tender / Authority','State','Products & Qty','Est. Value','Submission Deadline',
              'Status','Executive / Rep','Actions'].map((label,i)=><th scope="col" className={i===8?'tender-sticky-action':undefined} key={label}>{label}</th>)}</tr></thead>
            <tbody>{records.length?records.map(record=><tr key={record.id}>
              <td><button type="button" className="link tender-id" onClick={()=>open(record.id)}>{record.internal_id}</button><small>{record.reference}</small></td>
              <td><strong>{record.title}</strong><small>{record.authority} · {record.portal}</small><Participation record={record}/></td><td>{record.geography??'—'}</td>
              <td className="tender-numeric">{record.products?.map(line=>line.model+' × '+line.quantity).join(', ')||'—'}</td>
              <td className="tender-money">{index.can_view_tender_financials?rupees(record.estimate):mask}</td>
              <td><span className="tender-deadline-time" title={record.source_timezone}>{formatTime(record.deadline,record.source_timezone)}</span><small><Countdown deadline={record.deadline} now={tick} directory/></small></td>
              <td><Stage value={record.stage}/><small>{record.priority}</small></td>
              <td>{record.owner_name}<small>{record.salesperson_name}</small></td>
              <td className="tender-sticky-action"><TenderOpen onClick={()=>open(record.id)}/></td>
            </tr>):<tr><td colSpan={9} className="tender-empty">{hasFilters?'No tenders match these filters.':'No tenders have been added.'}</td></tr>}</tbody>
          </table></div>:<TenderBoard records={records} finance={index.can_view_tender_financials} now={tick} onOpen={open} hasFilters={hasFilters}/>}
      </div>
      {creating&&<LeadDialog className="tender-dialog tender-master-dialog" title="Add New Tender"
        subtitle="Create a new government or institutional tender entry" onClose={()=>{if(!savingTender.current)setCreating(false);}}>
        <CommandForm action="register_details" command={command} busy={loading} label="Save Tender" dateZone="Asia/Kolkata"
          onCancel={()=>setCreating(false)} onRunning={value=>{savingTender.current=value;}} fields={[]} groups={registrationGroups(index)}/>
      </LeadDialog>}
    </>}
    {current&&!error&&<>
      <nav className="lead-detail-tabs tender-tabs" aria-label="Tender details">{tabs.map(name=><button key={name} type="button" className="secondary"
        aria-current={tab===name?'page':undefined} onClick={()=>{setStartForm('');setTab(name);}}>{name}</button>)}</nav>
      <section className="panel tender-detail">
        <TenderSupplement key={current.record.id+':'+tab} {...{db,organization,tab,command}} detail={current} busy={loading} requestedForm={startForm} refresh={()=>refresh(value=>value+1)}/>
        {legacyTabs[tab]&&(tab==='Product Requirements'||tab==='Documents'?<details className="tender-disclosure">
          <summary>{tab==='Documents'?'Submission readiness and evidence review':'Lot evaluation and awards'}</summary>
          <TenderSection key={'legacy:'+current.record.id+':'+tab} db={db} command={command} tab={legacyTabs[tab]}
            sectionName={tab} detail={current} busy={loading}/></details>:
          <TenderSection key={'legacy:'+current.record.id+':'+tab} db={db} command={command} tab={legacyTabs[tab]}
            sectionName={tab} detail={current} busy={loading}/>)}
      </section>
    </>}
  </section>;
}

function participationKey(record:TenderRecord) {
  return record.participation_mode==='Authorized Dealer'?'dealer:'+record.authorized_dealer_name:'Direct';
}
function Participation({record}:{record:TenderRecord}) {
  return <span className="lead-badge tender-participation" data-tone={record.participation_mode==='Authorized Dealer'?'active':'hold'}>
    {record.authority_letter_pdf&&<AviIcon name="receipt" size={13}/>}
    {record.participation_mode==='Authorized Dealer'?'Authorized Dealer: '+record.authorized_dealer_name:'Direct (AVI Healthcare)'}
    {record.authority_letter_pdf&&<span className="avi-sr-only"> · Authority letter attached</span>}
  </span>;
}

function Stage({value}:{value:string}) {
  return <span className="lead-badge" data-tone={stageTone(value)}>{value}</span>;
}
function Countdown({deadline,now,directory=false}:{deadline:string;now:number;directory?:boolean}) {
  const remaining=(Date.parse(deadline)-now)/60_000;
  const hours=Math.floor(remaining/60), days=Math.floor(hours/24);
  const label=remaining<=0?'Deadline passed':days>=1?days+'d '+hours%24+'h left':hours>=1?hours+'h '+Math.floor(remaining%60)+'m left':Math.ceil(remaining)+'m left';
  return <span className="lead-badge" data-tone={remaining<=0?(directory?'lost':'hold'):remaining<1440?'warm':'active'}>{label}</span>;
}
function TenderOpen({onClick}:{onClick:()=>void}) {
  return <button type="button" className="secondary tender-open" aria-label="Open tender" onClick={onClick}>Open <span aria-hidden="true">›</span></button>;
}
function TenderBoard({records,finance,now,onOpen,hasFilters}:{records:TenderRecord[];finance:boolean;now:number;onOpen:(id:string)=>void;hasFilters:boolean}) {
  const groups=new Map<string,TenderRecord[]>();
  for(const record of records) {
    const group=groups.get(record.stage)??[];
    group.push(record);
    groups.set(record.stage,group);
  }
  if(!records.length)return <p className="tender-empty">{hasFilters?'No tenders match these filters.':'No tenders have been added.'}</p>;
  return <div className="tender-board" tabIndex={0} role="region" aria-label="Tender board grouped by status">
    {[...groups].map(([stage,rows])=><section className="tender-board-column" key={stage} aria-label={stage}>
      <h3><Stage value={stage}/><span>{rows.length}</span></h3>
      {rows.map(record=><article key={record.id} className="tender-board-card">
        <button type="button" className="link tender-id" onClick={()=>onOpen(record.id)}>{record.internal_id}</button>
        <small>{record.reference}</small>
        <strong>{record.title}</strong><small>{record.authority} · {record.portal}</small><Participation record={record}/>
        <dl><dt>State</dt><dd>{record.geography??'—'}</dd><dt>Products &amp; Qty</dt><dd>{record.products?.map(line=>line.model+' × '+line.quantity).join(', ')||'—'}</dd>
          <dt>Est. value</dt><dd className="tender-money">{finance?rupees(record.estimate):mask}</dd><dt>Deadline</dt><dd title={record.source_timezone}>{formatTime(record.deadline,record.source_timezone)}<br/><Countdown deadline={record.deadline} now={now} directory/></dd>
          <dt>Priority</dt><dd>{record.priority}</dd><dt>Executive / Rep</dt><dd>{record.owner_name}<small>{record.salesperson_name}</small></dd></dl>
        <TenderOpen onClick={()=>onOpen(record.id)}/>
      </article>)}
    </section>)}
  </div>;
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
  return <div className="tender-kpis" aria-label="Tender summary">
    {([
      ['Active tenders',m.active,'Participation, documentation and submission','gavel','purple'],
      ['Total pipeline bid value',index.can_view_tender_financials?rupees(m.pipeline):mask,'Open tender estimates','chart','teal'],
      ['L1 / Awarded tenders',m.l1+' / '+m.awarded,winRate,'check-circle','green'],
      ['Upcoming deadlines',m.deadlines,'Next 7 days · EMD / PBG '+(index.can_view_tender_financials?rupees(m.exposure):mask),'calendar','amber'],
    ] as const).map(([label,value,note,icon,tone])=><div key={label} className="tender-kpi"><div className="tender-kpi-label"><span>{label}</span><span className="tender-kpi-icon" data-tone={tone}><AviIcon name={icon} size={19}/></span></div><strong>{value}</strong><small>{note}</small></div>)}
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

function registrationGroups(index:TenderIndex) {
  const finance=index.can_view_tender_financials;
  const master=masterFields(index.choices,finance);
  const group=(title:string,names:string[],extra:Field[]=[])=>({
    title,fields:[...names.map(name=>master.find(item=>item.name===name)).filter((item):item is Field=>!!item),...extra],
  });
  return [
    group('Basic & Portal Details',['title'],[
      field('reference','Bid reference',{max:160}),field('authority','Procuring authority'),
      master.find(item=>item.name==='procurement_agency')!,field('portal','Portal',{choices:options(portals),initial:'GeM'}),
      field('portal_url','Portal URL',{required:false,type:'url',max:2000}),field('geography','State',{required:false,max:150}),
      master.find(item=>item.name==='priority')!,
    ]),
    group('Ownership & Stakeholders',[],[
      picker('owner','Tender executive',index.owners,'Assign to me'),
      ...['salesperson_id','customer_id','distributor_id'].map(name=>master.find(item=>item.name===name)!),
    ]),
    group('Key Milestones & Deadlines',[],[zone(),
      ...['published_at','prebid_at','clarification_at'].map(name=>master.find(item=>item.name===name)!),
      field('deadline','Submission deadline',{type:'datetime-local'}),
      ...['technical_open_at','financial_open_at'].map(name=>master.find(item=>item.name===name)!),
    ]),
    group('Commercial & Terms',[],[
      ...(finance?[moneyField('estimate','Estimated tender value (₹)'),moneyField('fees','Tender fee (₹)')]:[]),
      ...master.filter(item=>['emd_amount','pbg_requirement','validity_days','delivery_days','payment_terms','warranty_requirement','notes'].includes(item.name)),
    ]),
  ];
}

function CommandForm({ action, command, label, fields, dateZone, busy, groups, onCancel, attachment, bidTotal, onRunning }: {
  action: TenderCommand; command: Command; label: string; fields: Field[]; dateZone?: string; busy: boolean;
  groups?:{title:string;fields:Field[]}[];onCancel?:()=>void;attachment?:{db:SupabaseClient<Database>;org:string;tender:string;version:number};bidTotal?:boolean;onRunning?:(running:boolean)=>void;
}) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState('');
  const [dealerMode,setDealerMode]=useState(fields.find(entry=>entry.name==='participation_mode')?.initial==='Authorized Dealer');
  const last = useRef<{ payload: string; key: string } | undefined>(undefined);
  const id = useId();
  const [total,setTotal]=useState('');
  const versions=useRef(attachment?.version);
  const reservations=useRef(new Map<File,{key:string;stage?:string;complete?:boolean;category:string}>());

  function updatePreview(form: HTMLFormElement) {
    const values = new FormData(form);
    if(action==='authority_letter')setDealerMode(values.get('participation_mode')==='Authorized Dealer');
    if(bidTotal)setTotal(rupees(bidAmounts.reduce((sum,key)=>sum+Number(values.get(key)||0),0)));
    const deadline = String(values.get('deadline') ?? '');
    if (!deadline || !dateZone) {setPreview('');return;}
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
    setRunning(true);onRunning?.(true);
    setError('');
    try {
      const values = new FormData(form);
      const payload: Payload = {};
      const dealer=values.get('participation_mode')==='Authorized Dealer';
      if(action==='authority_letter'&&dealer&&!values.get('authorized_dealer_id')&&!String(values.get('authorized_dealer_name')??'').trim()){
        throw new Error('Choose a distributor or enter an authorized dealer name.');
      }
      const submitted=groups?.flatMap(group=>group.fields)??fields;
      for (const entry of submitted.filter(entry=>action!=='authority_letter'||dealer||entry.name==='participation_mode')) {
        if(entry.type==='file'){
          const input=form.elements.namedItem(entry.name);
          const file=input instanceof HTMLInputElement?input.files?.[0]:undefined;
          if(file instanceof File&&file.name&&attachment&&entry.category){
            if(!file.size||file.size>52_428_800||(attachmentMime(file.name)!=='application/pdf'||(file.type!==''&&file.type!=='application/pdf')))throw new Error('Choose a PDF up to 50 MB.');
            let saved=reservations.current.get(file);
            if(!saved){
              saved={key:crypto.randomUUID(),category:entry.category};
              reservations.current.set(file,saved);
            }
            if(!saved.stage){
              const reservation=await attachment.db.rpc('reserve_tender_document',{p_org:attachment.org,p_tender:attachment.tender,
                p_key:saved.key,p_name:file.name,p_mime:'application/pdf',p_size:file.size,
                p_metadata:{title:file.name.slice(0,200),category:saved.category,tag:entry.label}});
              if(reservation.error||!reservation.data)throw new Error(reservation.error?.message??'Could not reserve the PDF.');
              saved.stage=reservation.data;
              versions.current=(versions.current??attachment.version)+1;
            }
            if(!saved.complete){
              const result=await (await requestTenderFile(attachment.db,saved.stage,file,'application/pdf')).json() as {status:string};
              if(result.status!=='available')throw new Error('The PDF is not available yet. Retry to finish saving.');
              saved.complete=true;
            }
            payload[entry.name]=saved.stage;
          }else payload[entry.name]=entry.initial??null;
          continue;
        }
        const value = String(values.get(entry.name) ?? '').trim();
        if (entry.type === 'checkbox') payload[entry.name] = values.has(entry.name);
        else if (entry.type === 'datetime-local' && value) payload[entry.name] = zonedTime(value, String(values.get('timezone') || dateZone || 'Asia/Kolkata'));
        else payload[entry.name] = value || null;
      }
      const serial = JSON.stringify(payload);
      if (last.current?.payload !== serial) last.current = { payload: serial, key: crypto.randomUUID() };
      await command(action, payload, last.current.key,versions.current);
      last.current = undefined;
      form.reset();
      setPreview('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to confirm the tender action.');
    } finally {
      setRunning(false);onRunning?.(false);
    }
  }

  if(onCancel){
    return <form onSubmit={submit} onChange={event=>updatePreview(event.currentTarget)} className="tender-modal-form">
      <div className="tender-modal-body">
        {(groups??[{title:'',fields}]).map(group=><fieldset key={group.title} disabled={busy||running} className="tender-form-card">
          {group.title&&<h3>{group.title}</h3>}
          <div className="tender-form-grid">{group.fields.filter(entry=>action!=='authority_letter'||dealerMode||entry.name==='participation_mode').map(entry=><TenderInput key={entry.name} entry={entry} id={id+entry.name}/>)}</div>
        </fieldset>)}
        {running&&attachment&&<p className="product-upload-status" role="status"><span className="product-upload-spinner"/>Saving and validating attachments…</p>}
        {bidTotal&&<p className="demo-info" role="status">Total quoted bid value {total||rupees(fields.reduce((sum,entry)=>sum+(bidAmounts.includes(entry.name)?Number(entry.initial??0):0),0))}</p>}
        {preview&&<p role="status">{preview}</p>}
        {error&&<p role="alert" className="error avi-upload-alert">{error}</p>}
      </div>
      <footer className="tender-modal-footer"><button type="button" className="secondary" disabled={running} onClick={onCancel}>Cancel</button>
        <button type="submit" disabled={busy||running}>{running?'Saving…':label}</button></footer>
    </form>;
  }
  return <form onSubmit={submit} onChange={event=>updatePreview(event.currentTarget)} className="policy-form">
    <fieldset disabled={busy||running}><legend>{label}</legend>
      <div className="policy-fields">{fields.map(entry=><TenderInput key={entry.name} entry={entry} id={id+entry.name}/>)}</div>
      {preview&&<p role="status">{preview}</p>}
      <button type="submit">{running?'Saving…':label}</button>{error&&<p role="alert">{error}</p>}
    </fieldset>
  </form>;
}

function TenderInput({entry,id}:{entry:Field;id:string}){
  if(entry.type==='hidden')return <input type="hidden" name={entry.name} value={entry.initial}/>;
  return <label htmlFor={id} className={entry.type==='textarea'?'tender-form-wide':undefined}>{entry.label}
    {entry.choices?<select id={id} name={entry.name} defaultValue={entry.initial??''} required={entry.required}>
      {entry.required&&!entry.initial&&<option value="">Choose one</option>}
      {entry.choices.map(([value,name])=><option value={value} key={value}>{name}</option>)}
    </select>:entry.type==='textarea'?<textarea id={id} name={entry.name} required={entry.required} readOnly={entry.readOnly} maxLength={entry.max} defaultValue={entry.initial}/>:
      entry.type==='file'?<input id={id} name={entry.name} type="file" accept=".pdf,application/pdf"/>:
      <input id={id} name={entry.name} type={entry.type??'text'} readOnly={entry.readOnly} required={entry.type!=='checkbox'&&entry.required}
        min={entry.min} step={entry.step} defaultChecked={entry.type==='checkbox'&&entry.initial==='yes'} maxLength={entry.max}
        defaultValue={entry.type==='checkbox'?undefined:entry.initial}/>}
    {entry.help&&<small>{entry.help}</small>}
  </label>;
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
  const { securities, prebid } = detail.tracking;
  const awarded = lotChoices.filter(([id]) => lotsById[id]?.evaluation === 'Awarded');
  const securitiesOpen = securities.filter(item => !['Released', 'Forfeited', 'Cancelled'].includes(item.state));
  const pbgExtendable = securitiesOpen.filter(item => item.kind === 'PBG' && item.state !== 'Draft' && item.expires_on);
  const queryChoices=(rows:PrebidQuery[]):Option[]=>rows.map(item=>[item.id,item.issue]);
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
      if (can_edit && finance) {
        if (sectionName==='EMD and Bank Guarantee') addForm('security_add', 'Add EMD / Bank Guarantee', [
          field('kind', 'Security type', { choices: options(awarded.length ? ['EMD', 'PBG'] : ['EMD']), initial: 'EMD' }),
          field('lot', 'Awarded lot for PBG', { required: false, choices: [['', 'Tender level'], ...awarded] }),
          field('instrument','Instrument or exemption category',{choices:options(['EMD - Online/NEFT','EMD - DD','EMD - Bank Guarantee',
            'EMD Exemption - MSME/NSIC',...(awarded.length?['Performance Bank Guarantee (PBG)']:[])])}),
          field('amount', `Amount (${record.currency})`, { max: 18, help: 'For an exemption, enter 0 and attach evidence.' }),
          field('issuer', 'Issuer or exemption authority'), field('reference', 'Instrument reference'),
          day('issued_on', 'Issue date', false), day('expires_on', 'Expiry date', false), followUp(),
          evidence(false, 'Exemption evidence'),
        ]);
        if (sectionName==='EMD and Bank Guarantee' && securitiesOpen.length) addForm('security_step', 'Update security status', [
          field('security', 'Security record', { choices: securitiesOpen.map(item => [item.id, `${item.reference} · ${item.kind} · ${item.state}`]) }),
          field('state', 'New status', { choices: options(['Submitted', 'Active', 'Release Requested', 'Released', 'Forfeited', 'Cancelled']) }),
          day('occurred_on', 'Action date'), field('reference', 'Release or forfeiture reference', { required: false }),
          reason('Status update details'), followUp(), evidence(false, 'Supporting evidence'),
        ]);
        if (sectionName==='EMD and Bank Guarantee' && pbgExtendable.length) addForm('security_extend', 'Extend PBG expiry', [
          field('security', 'PBG record', { choices: pbgExtendable.map(item => [item.id, `${item.reference} · ${item.expires_on}`]) }),
          day('expires_on', 'New expiry date'), reason('Extension reason'), evidence(),
        ]);
      }
      break;
    case 'Pre-bid and market':
      if (can_edit) {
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
      <dl className="lead-facts tender-overview-commercial">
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
      {lots.length ? <div className="table-scroll"><table className="lead-table">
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
      <h2>Document evidence</h2>
      {checklist.length ? <div className="table-scroll"><table className="lead-table">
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
      <div className="table-scroll"><table className="lead-table"><thead><tr><th>Milestone</th><th>Source time</th><th>Reason</th></tr></thead>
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
    {sectionName==='EMD and Bank Guarantee'&&<>
      <h2>EMD and PBG</h2>
      {securities.length ? <div className="table-scroll"><table className="lead-table">
        <thead><tr><th>Type</th><th>Instrument and reference</th><th>Issuer</th><th>Amount</th><th>Status</th><th>Expiry</th><th>Refund due</th><th>Refunded</th></tr></thead>
        <tbody>{securities.map(item => <tr key={item.id}><td>{item.kind}{item.lot_id && ` · ${lotsById[item.lot_id]?.lot_number}`}</td>
          <td>{item.instrument} {item.reference}</td><td>{item.issuer}</td>
          <td>{item.exemption_evidence?'Exempt':finance?rupees(item.amount):mask}</td>
          <td>{item.refunded_on?'Refunded':item.kind==='EMD'&&item.state==='Release Requested'?'Refund Requested':item.state}{item.expired && ' · Expired'}</td><td>{item.expires_on ?? '—'}</td>
          <td>{item.refund_due??'—'}</td><td>{item.refunded_on??'—'}</td></tr>)}</tbody>
      </table></div> : <p>No security instruments recorded.</p>}
    </>}{sectionName==='Competitors'&&finance&&<>
      <h2>Competitor observations</h2>
      {competitorObservations.length ? <div className="table-scroll"><table className="lead-table">
        <thead><tr><th>Competitor</th><th>Observation</th><th>Source</th><th>Date</th><th>Confidence</th></tr></thead>
        <tbody>{competitorObservations.map(({ id, payload }) => <tr key={id}><td>{String(payload.competitor)}</td><td>{String(payload.observation)}</td>
          <td>{String(payload.source)}</td><td>{String(payload.observed_on)}</td><td>{String(payload.confidence)}</td></tr>)}</tbody>
      </table></div> : <p>No competitor observations recorded.</p>}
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

function TenderFileLink({db,file,label,previewPdf}:{db:SupabaseClient<Database>;file?:TenderFile;label?:string;previewPdf?:boolean}) {
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [preview,setPreview]=useState<Blob>();
  if(!file)return '—';
  if(file.status!=='Available')return file.title??file.name;
  function download(blob:Blob,name:string){
    const url=URL.createObjectURL(blob);
    const link=document.createElement('a');
    link.href=url;
    link.download=name;
    link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  return <><button className={previewPdf?'secondary tender-pdf-pill':'link'} type="button" disabled={busy} onClick={async()=>{
    setBusy(true);setError('');
    try {
      const blob=await (await requestTenderFile(db,file.id)).blob();
      if(previewPdf)setPreview(blob);
      else download(blob,file.name);
    }catch{setError('Document is unavailable.');}
    finally{setBusy(false);}
  }}>{previewPdf&&<AviIcon name="receipt"/>}{label??file.title??file.name}</button>{error&&<small role="alert">{error}</small>}
    {preview&&<LeadDialog className="tender-dialog" title={file.title??file.name} onClose={()=>setPreview(undefined)}>
      <div className="tender-preview-content">
        <Suspense fallback={<p role="status">Loading preview…</p>}><PdfPreview file={preview}/></Suspense>
        <button className="secondary" type="button" onClick={()=>download(preview,file.name)}>Download PDF</button>
      </div>
    </LeadDialog>}
  </>;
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
  const identifier=(value?:string)=>value?[field('id','Record ID',{type:'hidden',initial:value})]:[];
  const pdfField=(name:string,label:string,category:string,initial?:string)=>field(name,label,{type:'file',category,initial,required:false,
    help:initial?'Choose a replacement PDF to change the current attachment.':undefined});
  const pdf=(id?:string,label?:string)=><TenderFileLink db={db} file={detail.files.find(row=>row.id===id)} label={label} previewPdf/>;
  const savingForm=useRef(false);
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
      </>;
      if(edit){
        add('stage','Change tender stage',[field('status','Lifecycle stage',{choices:options(stages),initial:record.stage})]);
        if(editable&&record.bid_decision!=='Go')add('master','Edit tender master',masterFields(choices,finance,record));
      }
      if(detail.approvals.length||edit){
        const pending=detail.approvals.filter(item=>item.status==='Pending');
        content=<>{content}<details className="tender-disclosure"><summary>Bid review decisions</summary><TenderTable headers={['Approval','Status','Requested by','Requested','Reviewer','Reviewed','Request and decision comments']}
        rows={detail.approvals.map(row=>[row.kind,<Stage value={row.status}/>,row.requester,formatTime(row.requested_at),row.reviewer,
          row.reviewed_at&&formatTime(row.reviewed_at),[row.request_comments,row.comments].filter(Boolean).join(' · ')])} empty="No approval requests recorded."/></details></>;
        if(edit)add('approval_request','Request approval',[
        field('kind','Approval type',{choices:options(finance?approvalKinds:[approvalKinds[0]])}),
        field('comments','Request comments',{type:'textarea',required:false,max:1000})]);
        if(detail.can_approve&&pending.length)add('approval_review','Review approval',[
        picker('id','Approval request',pending.map(item=>({id:item.id,name:item.kind})),'',true),
        field('status','Decision',{choices:options(['Approved','Changes Requested','Rejected'])}),field('comments','Approver comments',{type:'textarea',max:1000})]);
    }
      break;
    }
    case 'Product Requirements': {
      const lines=detail.product_lines;
      content=<><div className="card-heading"><h2>Product Requirements <small>({lines.length})</small></h2>
        {editable&&finance&&<button type="button" className="avi-primary" onClick={()=>setActiveForm('product-new')}>+ Add Product Requirement</button>}</div>
        {editable&&!finance&&<p className="muted">Commercial access is required to manage quoted product requirements.</p>}
        <TenderTable headers={['Product name','Quoted model','Quantity','Quoted price (₹)','Specifications PDF','Technical Compliance PDF','Actions']}
          rows={lines.map(line=>[
          <><strong>{line.product_name??line.model}</strong>{line.specifications&&<small className="tender-line-note">{line.specifications}</small>}</>,
          line.product_name?line.quoted_model:line.model,line.quantity,amount(line.unit_price),pdf(line.specifications_pdf),pdf(line.compliance_pdf),
          editable&&finance&&<div className="lead-actions">
            <button type="button" className="link" onClick={()=>setActiveForm(line.id)}>Edit</button>
            <button type="button" className="link tender-delete" onClick={()=>setActiveForm('delete-'+line.id)}>Delete</button>
          </div>])} empty="No product requirements recorded."/>
        <div className="tender-totals"><span>Quoted products <strong>{lines.length}</strong></span>
          <span>Total quantity <strong>{lines.reduce((sum,line)=>sum+line.quantity,0)}</strong></span>
          <span>Total value <strong>{amount(lines.reduce((sum,line)=>sum+Number(line.line_total??0),0))}</strong></span></div>
      </>;
      const line=lines.find(item=>item.id===activeForm);
      const removed=lines.find(item=>'delete-'+item.id===activeForm);
      if(editable&&finance&&(line||activeForm==='product-new'))add('product_requirement',line?'Edit Product Requirement':'Add Product Requirement',[
        ...identifier(line?.id),field('product_name','Product Name',{initial:line?.product_name??line?.model,max:200}),
        field('model','Quoted Model',{initial:line?.product_name?line.quoted_model:line?.model,required:false,max:200}),
        field('quantity','Quantity',{type:'number',initial:line?.quantity.toString(),min:1,step:1}),
        moneyField('unit_price','Quoted Price (₹)',true,line?.unit_price?.toString()),
        pdfField('specifications_pdf','Specifications PDF','Technical Specifications',line?.specifications_pdf),
        pdfField('compliance_pdf','Technical Compliance PDF','Technical Specifications',line?.compliance_pdf),
        field('specifications','Specification summary',{type:'textarea',required:false,max:2000,initial:line?.specifications}),
      ],activeForm);
      if(editable&&finance&&removed)add('product_requirement_delete','Delete Product Requirement',identifier(removed.id),activeForm);
      break;
    }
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
      content=<><div className="card-heading"><h2>Pre-Bid Clarifications</h2>
        {editable&&<button className="avi-primary" type="button" onClick={()=>setActiveForm('prebid-new')}>+ Add Clarification</button>}
      </div>{content}<TenderTable headers={['Issue and requested change','Responsible person','Submission','Authority response','Pre-Bid Letter','Status','Actions']}
        rows={detail.tracking.prebid.map(item=>[<><strong>{item.issue}</strong><small className="tender-line-note">{item.change_requested}</small>
          {item.justification&&<small className="tender-line-note">{item.justification}</small>}
          {(item.corrigendum_reference||item.revised_specification)&&<small className="tender-line-note">{[item.corrigendum_reference,item.revised_specification].filter(Boolean).join(' · ')}</small>}</>,
          item.responsible_person,item.submitted_at?formatTime(item.submitted_at,record.source_timezone)+' · '+item.submission_reference:'Draft',
          item.reply_at&&item.reply?formatTime(item.reply_at,record.source_timezone)+' · '+item.reply:'—',
          pdf(item.letter_pdf,'View / Download Pre-Bid Letter (PDF)'),<Stage value={item.response_status??'Pending'}/>,
          edit&&<button type="button" className="link" onClick={()=>setActiveForm(item.id)}>Edit</button>])} empty="No pre-bid clarifications recorded."/></>;
      const item=detail.tracking.prebid.find(row=>row.id===activeForm);
      if(edit&&(item||editable&&activeForm==='prebid-new'))add('prebid_entry',item?'Edit Pre-Bid Clarification':'Add Pre-Bid Clarification',[
        ...identifier(item?.id),
        field('issue','Specification issue',{type:'textarea',initial:item?.issue,max:1000,readOnly:!!item?.submitted_at}),
        field('change','Requested change',{type:'textarea',initial:item?.change_requested,max:1000,readOnly:!!item?.submitted_at}),
        field('responsible','Responsible person',{initial:item?.responsible_person,readOnly:!!item?.submitted_at}),
        pdfField('letter_pdf','Pre-Bid Letter (PDF)','Pre-Bid Representation',item?.letter_pdf),
        field('status','Response status',{choices:options(['Pending','Accepted','Partially Accepted','Rejected']),initial:item?.response_status??'Pending'}),
        field('corrigendum_ref','Corrigendum reference',{initial:item?.corrigendum_reference,required:false,max:120}),
        field('justification','Technical / clinical justification',{initial:item?.justification,type:'textarea',required:false,max:2000}),
        field('revised_specification','Revised specification',{initial:item?.revised_specification,type:'textarea',required:false,max:2000}),
      ],activeForm);
      break;
    }
    case 'Corrigenda & Deadline':
      content=<DeadlineHistory db={db} detail={detail}/>;
      if(editable)add('deadline_change','Add corrigendum',[
        field('corrigendum_ref','Corrigendum number'),dayField('issue_on','Issue date',true),
        field('summary','Summary of changes',{type:'textarea',max:2000}),evidence(true),
        ...([['deadline','Revised submission deadline'],['prebid_at','Revised pre-bid meeting'],['clarification_at','Revised clarification deadline']])
          .map(([name,label])=>field(name,label,{type:'datetime-local',required:false}))]);
      break;
    case 'EMD and Bank Guarantee':
      if(edit&&finance&&detail.tracking.securities.length)add('security_dates','Record refund dates',[
        picker('id','Instrument',detail.tracking.securities.map(item=>({id:item.id,name:item.reference})),'',true),
        dayField('refund_due','Refund due date'),dayField('refunded_on','Actual refund date')]);
      break;
    case 'Authority Letter': {
      const dealer=record.participation_mode==='Authorized Dealer';
      const formatDate=(value:string)=>new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeZone:'UTC'}).format(new Date(value));
      content=<section className="tender-section-card" aria-label="Authority Letter">
        <div className="card-heading"><h2>Authority Letter</h2>{edit&&<div className="lead-actions">
          <button type="button" className="avi-primary" onClick={()=>setActiveForm('authority-edit')}>{dealer?'Edit':'Record participation'}</button>
          {dealer&&<button type="button" className="secondary danger-icon" onClick={()=>setActiveForm('authority-delete')}>Delete</button>}
        </div>}</div>
        <Participation record={record}/>
        {dealer&&<dl className="lead-facts">
          <div><dt>Authorized dealer</dt><dd>{record.authorized_dealer_name}</dd></div>
          <div><dt>Reference number</dt><dd>{record.authority_letter_ref||'—'}</dd></div>
          <div><dt>Issue date</dt><dd>{record.authority_letter_date?formatDate(record.authority_letter_date):'—'}</dd></div>
          <div><dt>Scope of authorization</dt><dd>{record.authority_scope||'—'}</dd></div>
        </dl>}
        {record.authority_letter_pdf&&pdf(record.authority_letter_pdf,'View / Download Authority Letter (PDF)')}
      </section>;
      if(edit&&activeForm==='authority-edit')add('authority_letter','Edit Tender Participation',[
        field('participation_mode','Participation mode',{choices:[['Direct','Direct (AVI Healthcare)'],['Authorized Dealer','Through Authorized Dealer / Channel Partner']],initial:record.participation_mode??'Direct'}),
        {...picker('authorized_dealer_id','Distributor / channel partner',choices.customers.filter(item=>item.distributor),'Enter name below'),initial:choices.customers.some(item=>item.id===record.authorized_dealer_id)?record.authorized_dealer_id:''},
        field('authorized_dealer_name','Authorized dealer name (free text)',{required:false,max:200,initial:record.authorized_dealer_name}),
        field('authority_letter_ref','Authority letter reference no.',{required:false,max:150,initial:record.authority_letter_ref}),
        dayField('authority_letter_date','Issue date',false,record.authority_letter_date),
        pdfField('authority_letter_pdf','Signed Authority Letter (PDF)','Authorization / Certificates',record.authority_letter_pdf),
        field('authority_scope','Remarks / scope of authorization',{required:false,type:'textarea',max:3000,initial:record.authority_scope}),
      ],activeForm);
      if(edit&&activeForm==='authority-delete')add('authority_letter_delete','Delete Authority Letter',[],activeForm);
      break;
    }
    case 'Financial Bid': {
      const bid=detail.bid;
      const priorCharges=bid?Number(bid.freight)+Number(bid.warranty)+Number(bid.margin):0;
      content=<><div className="card-heading"><h2>Financial Bid</h2>
        {editable&&finance&&!bid&&<button className="avi-primary" type="button" onClick={()=>setActiveForm('bid-new')}>+ Add Financial Bid</button>}</div>
        {finance?<>{bid&&<div className="tender-totals"><span>Total quoted bid value <strong>{amount(bid.final_value)}</strong></span>
          {bid.rank_status&&<Stage value={bid.rank_status}/>}</div>}
          <TenderTable headers={['Submission date','Base amount','GST / Taxes','Total quoted bid value','Rank','Document PDF','Remarks','Actions']}
            rows={bid?[[bid.submitted_on,amount(bid.base_price),amount(bid.gst),amount(bid.final_value),
              bid.rank_status,pdf(bid.bid_pdf),bid.remarks,editable&&<div className="lead-actions">
                <button className="link" type="button" onClick={()=>setActiveForm('bid-edit')}>Edit</button>
                <button className="link tender-delete" type="button" onClick={()=>setActiveForm('bid-delete')}>Delete</button>
              </div>]]:[]} empty="No financial bid recorded."/>
          {priorCharges>0&&<p className="muted">The existing total includes {amount(priorCharges)} in previously recorded charges.</p>}
          <h3>Financial opening results</h3><TenderTable headers={['Bidder','Ranking','Quote']}
            rows={detail.competitors.filter(entry=>entry.rank).map(entry=>[entry.company,entry.rank,amount(entry.price)])} empty="No competitor ranks recorded."/>
        </>:<p>Financial bid and quoted prices are restricted. {mask}</p>}</>;
      if(editable&&finance&&['bid-new','bid-edit'].includes(activeForm))add('financial_bid',bid?'Edit Financial Bid':'Add Financial Bid',[
        dayField('submitted_on','Bid Submission Date',false,bid?.submitted_on),
        field('rank_status','L1/L2/L3 Rank Status',{choices:[['','Unranked'],...options(['L1','L2','L3','Other'])],required:false,initial:bid?.rank_status}),
        moneyField('base_price','Base Amount (₹)',true,bid?.base_price.toString()),
        moneyField('gst','GST / Taxes (₹)',false,bid?.gst.toString()),
        ...(['freight','warranty','margin'] as const).map(key=>field(key,key,{type:'hidden',initial:bid?.[key].toString()})),
        pdfField('bid_pdf','Financial Bid Document PDF','BoQ / Price Schedule',bid?.bid_pdf),
        field('remarks','Remarks',{type:'textarea',required:false,max:2000,initial:bid?.remarks}),
      ],activeForm);
      if(editable&&finance&&bid&&activeForm==='bid-delete')add('financial_bid_delete','Delete Financial Bid',[],activeForm);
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
  }
  const form=forms.find(item=>item.key===activeForm);
  return <>{content}{exportError&&<p role="alert" className="error">{exportError}</p>}
    {!!forms.length&&<div className="settings-tabs tender-form-actions">{forms.filter(item=>item.key===item.action).map(item=>
      <button className="secondary" type="button" aria-pressed={activeForm===item.key} key={item.key}
        onClick={()=>setActiveForm(activeForm===item.key?'':item.key)}>{item.label}</button>)}</div>}
    {form&&(['product_requirement','product_requirement_delete','prebid_entry','financial_bid','financial_bid_delete','authority_letter','authority_letter_delete'].includes(form.action)?
      <LeadDialog className="tender-dialog tender-record-dialog" title={form.label}
        subtitle={form.action==='authority_letter_delete'?'Remove the dealer authorization and reset this tender to Direct? The signed document remains in Documents.':form.action.endsWith('_delete')?'Confirm removal from this tender. Existing documents and audit history are retained.':undefined}
        onClose={()=>{if(!savingForm.current){setActiveForm('');refresh();}}}>
        <CommandForm key={form.key} action={form.action} command={async(...args)=>{await command(...args);setActiveForm('');}}
          busy={busy} fields={form.fields} label={form.action.endsWith('_delete')?'Confirm Delete':'Save'}
          onCancel={()=>{setActiveForm('');refresh();}} dateZone={record.source_timezone}
          onRunning={value=>{savingForm.current=value;}}
          attachment={{db,org:organization,tender:record.id,version:record.version}} bidTotal={form.action==='financial_bid'}/>
      </LeadDialog>:<CommandForm key={form.key} action={form.action} command={async(...args)=>{await command(...args);setActiveForm('');}}
        busy={busy} fields={form.fields} label={form.label} dateZone={record.source_timezone}/>)}
  </>;
}

function DeadlineHistory({db,detail}:{db:SupabaseClient<Database>;detail:TenderDetail}) {
  const labels:Record<string,string>={deadline:'Submission deadline',prebid_at:'Pre-bid meeting',clarification_at:'Clarification deadline'};
  return <><h2>Deadline change history</h2><TenderTable headers={['Corrigendum','Issue date','Milestone','Previous','Revised','Change','Document','Recorded']}
    rows={detail.deadline_history.map(row=>[row.corrigendum_ref,row.issue_on,labels[row.field_name],
      row.previous_date&&formatTime(row.previous_date,detail.record.source_timezone),formatTime(row.new_date,detail.record.source_timezone),
      row.summary,<TenderFileLink db={db} file={detail.files.find(file=>file.id===row.file_id)}/>,formatTime(row.changed_at)])} empty="No deadline changes have been recorded."/></>;
}
