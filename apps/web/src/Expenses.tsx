import {expenseFileRequest,enqueueExpense,type useExpenseQueue} from './expenseQueue';
import {downloadFile} from './spreadsheets';
import {monthlyExpense} from './expenseHelpers';
import { ExpenseChoice } from './ExpenseChoice';
import { attachmentAccept, attachmentMime } from '../../../supabase/functions/_shared/attachment-formats.js';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { LeadDialog } from './LeadEditor';
import { QuickExpense } from './QuickExpense';
import { ExpenseMileageSettings } from './ExpenseMileageSettings';
import { ExpenseAvatar, ExpenseKpis, ExpenseReviewLines, ExpenseStatus, expenseDate, expenseStatus, pendingStatuses } from './ExpensePresentation';
import { AviIcon } from './AviIcon';
import { PolicyEditor, type ExpenseCategory, type Revision } from './PolicySettings';
import { ExpenseZohoExport } from './ExpenseZohoExport';
import { ExpenseAnalytics } from './ExpenseAnalytics';
import { ExpenseContext, MileagePreview, type ExpenseFormContext } from './ExpenseContext';
import type { Database, Json } from '../../../packages/domain/database.types';

export type ExpenseClient = SupabaseClient<Database> & {
  rpc(name: 'read_expense_workspace', args: { p_org: string }): PromiseLike<{ data: Workspace | null; error: { message: string } | null }>;
  rpc(name: 'run_expense_command', args: { p_org: string; p_action: string; p_key: string; p_payload: Json }):
    PromiseLike<{ data: { id?: string; status?: string; revision?: number; submitted_count?:number; rows?: ExportLine[] } | null; error: { message: string; code: string } | null }>;
};
type ExportLine = { claim: string; version: number; line_id: string; service_on: string; category: string; cost_center: string | null;
  line_reference: string | null; currency: string; claimed: number; allowed: number; status: string;
  mileage?:number|null; mileage_rate?:number|null; route_from?:string|null; route_to?:string|null; vehicle?:string|null;
  employee: string | null; title: string; advance_applied: number; reimbursed: number; outstanding: number; payment_references: string };
export type Line = {
  route_from?: string; route_to?: string; vehicle?: string; currency?: string; fx_rate?: string; remarks?: string; related?: string[];
  id?: string; purpose?: string; reference?: string; cost_center?: string;
  category: string; service_on: string; vendor: string; amount: string; mileage: string;
  days: string; geography: string; travel_type: string; receipt_id: string; exception_reason: string;
};
export type Calculated = Line & { rule?:{calculation?:string;rate?:string|number}; over_policy_limit?: boolean; claimed: number; allowed: number; possible_duplicate: boolean; exception_requested: boolean };
export type Draft = {
  destination?: string; departure?: string; return_at?: string; itinerary?: string; related?: string[];
  budget?: { travel: string; hotel: string; allowance: string }; employee?: string; entry_only?: boolean; frequency?: string; period?: string; source_line_ids?: string[];
  title: string; starts: string; ends: string; estimated: string; requested_advance: string; geography: string;
  travel_type: string; purpose: string; retrospective_reason: string; travel_id: string; lines: Line[];
};
export type ExpenseFile = { id: string; name: string; status: string; purpose: string };
type Movement = { id: string; kind: 'advance' | 'advance_issue' | 'advance_return' | 'reimbursement' | 'reversal'; amount: number; payment_date: string; reference: string; payment_mode?: string | null; reverses_id: string | null };
export type ExpenseRecord = {
  id: string; kind: 'travel' | 'claim'; status: string; revision: number; version: number;
  owner_id: string; owner_name: string; owner_territory?:string|null; related_labels?:Record<string,string>; draft_mileage_amount?:number|null; approver_id: string | null; manager_id: string | null; senior_id?: string | null; finance_id: string | null;
  routing_stage: string | null; draft: Partial<Draft>; claimed: number; allowed: number; paid: number; outstanding: number; unused_advance: number;
  versions: { version: number; route_policy_id: string; submitted_at: string; snapshot: { title: string; lines?: Calculated[] } }[];
  final_allowances: { id: string; amount: number; adjustment_reason?: string | null }[];
  decisions: { action: string; at: string; version: number; reason: string | null; from_status?: string; to_status?: string; actor?: string }[];
  movements: Movement[]; files: ExpenseFile[];
};

type Grade = { id: string; name: string; grade: string | null };
type Workspace = { today: string; currency: string; records: ExpenseRecord[]; grade_directory: Grade[] | null;
  admin: boolean; admin_approval?: boolean; can_finance: boolean; categories: ExpenseCategory[]; policy: Revision | null };
type ExpenseTab = 'claim' | 'travel' | 'entry' | 'review' | 'team' | 'reports' | 'settings';
const viewLabels: Record<ExpenseTab,string> = { claim:'Claims',travel:'Trips',entry:'Daily',
  review:'Approval Queue',team:'All Team Expenses',reports:'Reports',settings:'Expense Policies' };
const displayStatus=expenseStatus;
const visitShortcut = () => {
  const id = new URLSearchParams(window.location.search).get('visit');
  return id && /^[a-f0-9-]{36}$/i.test(id) ? id : '';
};
type ReceiptFiles = Record<number,File>;
type Command = (action: string, payload: Json, receipts?:ReceiptFiles) => Promise<boolean>;
const receiptAccept='application/pdf,image/*,.pdf';

const newDraft: Draft = { title: '', starts: '', ends: '', estimated: '', requested_advance: '', geography: '', travel_type: '', purpose: '',
  retrospective_reason: '', travel_id: '', lines: [] };
const blankLine: Line = { category: '', service_on: '', vendor: '', amount: '', mileage: '', days: '', geography: 'INDIA', travel_type: 'LOCAL',
  receipt_id: '', exception_reason: '' };
const finishStates = ['Approved for Payment', 'Partly Reimbursed', 'Reimbursed'];
const editableStates = ['Draft', 'Returned'];
const decimal = '(0|[1-9][0-9]{0,13})([.][0-9]{1,2})?';
const distance = '(0|[1-9][0-9]{0,8})([.][0-9]{1,3})?';
const code = '[A-Za-z][A-Za-z0-9_\\-]{0,30}';

function ReceiptThumb({id,load}:{id:string;load:(id:string)=>Promise<Blob>}){
  const [url,setUrl]=useState('');
  const ref=useRef<HTMLSpanElement>(null);
  useEffect(()=>{
    let live=true,src='';
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return;
      observer.disconnect();
      void load(id).then(blob=>{
        if(live&&blob.type.startsWith('image/')){src=URL.createObjectURL(blob);setUrl(src);}
      }).catch(()=>{});
    });
    if(ref.current)observer.observe(ref.current);
    return ()=>{live=false;observer.disconnect();if(src)URL.revokeObjectURL(src);};
  },[id,load]);
  return <span ref={ref}>{url?<img width="42" height="48" alt="Receipt" src={url}/>:<AviIcon name="receipt"/>}</span>;
}

export function Expenses({ db, organization, membership, quick, queue }: { queue:ReturnType<typeof useExpenseQueue>; db: SupabaseClient<Database>; organization: string; membership: string; quick?: number }) {
  const rpc = db as ExpenseClient;
  const [workspace, setWorkspace] = useState<Workspace>();
  const [visit] = useState(visitShortcut);
  const [tab, setTab] = useState<ExpenseTab>('entry');
  const [active, setActive] = useState<string>();
  const [activeLine, setActiveLine] = useState<string>();
  const [creating, setCreating] = useState(!!visit);
  const [search, setSearch] = useState('');
  const [showApprovalSetup, setShowApprovalSetup] = useState(false);
  const approvalSetup = useRef<HTMLDetailsElement>(null);
  const [grouping, setGrouping] = useState(false);
  const [justReviewed,setJustReviewed]=useState<string>();
  const [quickRevision,setQuickRevision]=useState(0);
  const [month,setMonth]=useState('');
  const exports=useRef<HTMLDetailsElement>(null);
  const [narrow,setNarrow]=useState(()=>window.matchMedia('(width < 1024px)').matches);
  const [log,setLog]=useState(!!quick||!!visit);
  const [shortcut,setShortcut]=useState('');
  const sheet=useRef<HTMLDialogElement>(null);
  const [all,setAll]=useState(false);
  const initialTab=useRef(false);

  useEffect(()=>{
    const media=window.matchMedia('(width < 1024px)');
    const resize=()=>setNarrow(media.matches);
    media.addEventListener('change',resize);
    return ()=>media.removeEventListener('change',resize);
  },[]);
  useEffect(()=>{
    if(log&&workspace&&tab==='entry'&&sheet.current&&!sheet.current.open)sheet.current.showModal();
  },[log,workspace,tab]);
  const [reload, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const request = useRef<{ fingerprint: string; key: string; submitKey:string } | null>(null);
  const pending = useRef(false);
  useEffect(() => {
    if (!quick) return;
    setTab('entry');setLog(true);setShortcut('');setCreating(false);setGrouping(false);setActive(undefined);
  }, [quick]);

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const response = await rpc.rpc('read_expense_workspace', { p_org: organization });
        if (!current) return;
        if (response.error || !response.data) {
          setFailure('Travel and expenses are unavailable. Try refreshing.');
          return;
        }
        if(!initialTab.current){
          initialTab.current=true;
          if(response.data.admin&&!visit&&!quick)setTab('review');
        }
        validated.current=Date.now();setWorkspace(response.data);
      } catch {
        if (current) setFailure('Travel and expenses are unavailable. Try refreshing.');
      }
    })();
    return () => { current = false; };
  }, [organization, rpc, reload, visit, quick,queue.revision]);

  useEffect(()=>{
    if(queue.revision)setMessage(old=>old.startsWith('Draft saved locally')?'Expense draft synced.':old);
  },[queue.revision]);
  const validated=useRef(0);
  async function quickSave(data:Partial<Draft>,file:File|undefined,submit:boolean){
    if(!data.lines?.[0]?.purpose?.trim()){setFailure('Enter the business purpose before saving.');return false;}
    if(submit)return command('log_expense',data,file?{0:file}:{},true);
    if(Date.now()-validated.current>86400000){setFailure('Reconnect and refresh access before saving.');return false;}
    if(pending.current)return false;
    pending.current=true;setBusy(true);
    try{
      await enqueueExpense(queue.scope,data,file);
      setFailure('');setMessage('Draft saved locally. Sync runs while signed in and online.');
      setLog(false);setQuickRevision(value=>value+1);
      return true;
    }catch{
      if(!navigator.onLine){setFailure('Could not save locally. Check device storage or reconnect and try again.');return false;}
    }finally{pending.current=false;setBusy(false);}
    return command('log_expense',data,file?{0:file}:{});

  }

  async function command(action: string, data: Json, receipts:ReceiptFiles={}, submitAfter=false) {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    setFailure('');
    setMessage('');
    const fingerprint = JSON.stringify([organization, action, data]);
    if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, key: crypto.randomUUID(),submitKey:crypto.randomUUID() };
    try {
      const result = await rpc.rpc('run_expense_command', { p_org: organization, p_action: action, p_key: request.current.key, p_payload: data });
      if (result.error) {
        const friendly = ['22023', '40001', '42501'].includes(result.error.code);
        setFailure(friendly ? result.error.message : result.error.code === '23505' ? 'That payment reference or request key is already in use.' :
          'The change could not be confirmed. Try again or refresh.');
        if (result.error.code === '40001') refresh(value => value + 1);
        return false;
      }
      const submitKey=request.current.submitKey;
      request.current = null;
      let savedStatus=result.data?.status;
      let savedId=result.data?.id;
      let uploadIncomplete=false;
      let submittedCount=result.data?.submitted_count;
      if(action==='log_expense'){setLog(false);setQuickRevision(value=>value+1);}
      if (savedId&&action!=='log_expense'&&action!=='submit_entries') setActive(savedId);
      if(result.data?.id&&result.data.revision!=null&&Object.keys(receipts).length){
        const draft=data as unknown as Draft;
        const lines=[...draft.lines];
        let linked=0;
        for(const [index,file] of Object.entries(receipts)){
          const line=lines[Number(index)];
          const mime=attachmentMime(file.name);
          if(!line||!mime||mime!=='application/pdf'&&!mime.startsWith('image/')||!file.size||file.size>10*1024*1024)continue;
          try{
            const stage=await db.rpc('reserve_file_stage',{p_org:organization,p_parent:result.data.id,p_key:crypto.randomUUID(),
              p_name:file.name,p_purpose:'receipt',p_mime:mime,p_size:file.size});
            if(stage.error||!stage.data)continue;
            const upload=await expenseFileRequest(db,stage.data,'POST',file);
            if((await upload.json()).status!=='available')continue;
            lines[Number(index)]={...line,receipt_id:stage.data};
            linked++;
          }catch{/* The saved draft and any reserved files remain available for retry. */}
        }
        if(linked){
          const edited=await rpc.rpc('run_expense_command',{p_org:organization,p_action:'edit',p_key:crypto.randomUUID(),
            p_payload:{...draft,record:result.data.id,revision:result.data.revision,lines}});
          if(edited.error){uploadIncomplete=true;setFailure('Draft saved. Link the uploaded receipts in Edit draft.');}
        }
        if(linked<Object.keys(receipts).length){
          uploadIncomplete=true;
          setFailure('Draft saved. Some receipts need to be uploaded again under Private attachments.');
        }
      }
      if(submitAfter&&savedId&&!uploadIncomplete){
        try{
          const submitted=await rpc.rpc('run_expense_command',{p_org:organization,p_action:'submit_entries',
            p_key:submitKey,p_payload:{entries:[savedId]}});
          if(submitted.error){
            setFailure('Expense saved as a draft. '+(submitted.error.code==='22023'?submitted.error.message:'Submission could not be confirmed.'));
          }else{
            savedId=submitted.data?.id??savedId;
            savedStatus=submitted.data?.status??savedStatus;
            submittedCount=submitted.data?.submitted_count;
          }
        }catch{setFailure('Expense saved. Refresh to check the submission status.');}
      }
      if(action==='log_expense'&&(uploadIncomplete||submitAfter&&savedStatus==='Draft'))setActive(savedId);
      if(['approve','finance_approve','return','reject'].includes(action)){
        setJustReviewed(result.data?.id);setActive(undefined);
      }
      if (action==='group_claim') { setGrouping(false); setTab('claim'); }
      setCreating(false);
      setMessage(submittedCount?`Submitted ${submittedCount} ${submittedCount===1?'claim':'claims'}`:
        savedStatus ? `Saved · ${savedStatus}` : 'Saved');
      refresh(value => value + 1);
      return true;
    } catch {
      setFailure('The change could not be confirmed. Try again or refresh.');
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const entries = workspace?.records.filter(record => record.owner_id===membership && record.draft.entry_only) ?? [];
  const entrySignature = (record: ExpenseRecord) => {
    const line=record.draft.lines?.[0];
    if (!line?.amount) return '';
    const inr=Number(line.amount)*(line.currency&&line.currency!=='INR'?Number(line.fx_rate):1);
    return Number.isFinite(inr)?[line.service_on,line.category,inr.toFixed(2)].join('|'):'';
  };
  const entryCounts = new Map<string,number>();
  for(const entry of entries.filter(row=>row.status==='Draft')) {
    const key=entrySignature(entry);
    if(key)entryCounts.set(key,(entryCounts.get(key)??0)+1);
  }
  const reviewable=(record:ExpenseRecord)=>record.owner_id!==membership&&(workspace?.admin||record.approver_id===membership||
    [record.manager_id,record.senior_id,record.finance_id].includes(membership));
  const reviewQueue=(workspace?.records??[]).filter(record=>reviewable(record)&&(record.kind==='claim'||workspace?.admin_approval&&workspace.admin)&&pendingStatuses.includes(record.status)&&!record.draft.entry_only);
  const groupedEntries=(workspace?.records??[]).filter(record=>record.owner_id===membership&&!record.draft.entry_only&&
    record.kind==='claim'&&record.draft.source_line_ids?.length);
  const records = (workspace?.records.filter(record => tab==='review' ? reviewQueue.includes(record) :
    tab==='team'?reviewable(record)&&record.kind==='claim'&&!record.draft.entry_only:
    tab==='entry' ? record.owner_id===membership && record.draft.entry_only
    : record.kind===tab && record.owner_id===membership && !record.draft.entry_only) ?? []).filter(record =>
      !search || [record.draft.title,record.owner_name,record.owner_territory,displayStatus(record),
        ...Object.values(record.related_labels??{}),...(record.draft.lines??[]).map(line=>line.vendor)].some(text=>text?.toLowerCase().includes(search.toLowerCase().trim())));
  const editorContext: ExpenseFormContext = { db, organization };
  const selection = records.find(item => item.id === active)??(tab==='entry'?groupedEntries.find(item=>item.id===active):undefined)??(tab==='review'&&!narrow?(records.find(item=>item.id!==justReviewed)??records[0]):undefined);
  const loadReceipt=useCallback(async (stage:string)=>(await expenseFileRequest(db,stage,'GET')).blob(),[db]);
  const drafts=entries.filter(record=>record.status==='Draft');
  const dailyRows=[...records.map(record=>({record,line:record.draft.lines?.[0]})),
    ...(tab==='entry'?groupedEntries.flatMap(record=>(record.versions[0]?.snapshot.lines??record.draft.lines??[])
      .filter(line=>record.draft.source_line_ids?.includes(line.id??''))
      .filter(line=>!search||[line.vendor,line.purpose,line.route_from,line.route_to,record.draft.title]
        .some(value=>value?.toLowerCase().includes(search.trim().toLowerCase())))
      .map(line=>({record,line}))):[])].sort((a,b)=>(b.line?.service_on??'').localeCompare(a.line?.service_on??''));
  const trips = workspace?.records.filter(item => item.kind === 'travel' && item.owner_id === membership && ['Approved', 'Closed'].includes(item.status)) ?? [];
  const money = (amount: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: workspace?.currency ?? 'INR' }).format(amount);

  useEffect(() => {
    if (tab !== 'settings' || !showApprovalSetup) return;
    const heading = approvalSetup.current?.querySelector<HTMLElement>('[data-approval-routes]');
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'start' });
  }, [tab, showApprovalSetup]);

  function openTab(value: typeof tab) {
    // An explicit tab selection takes precedence over the initial admin view.
    initialTab.current=true;
    setShowApprovalSetup(false);
    setTab(value);
    setSearch('');
    setGrouping(false);
    setActive(undefined);
    setCreating(false);
    setFailure('');
    setMessage('');
  }

  async function exportCsv(batch = false, format:'csv'|'xlsx'='csv', period?:string) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailure('');
    try {
      const response = await rpc.rpc('run_expense_command', {
        p_org: organization, p_action: 'export_csv', p_key: crypto.randomUUID(), p_payload: { batch,...(period?{month:period}:{}) },
      });
      if (response.error || !response.data?.rows) throw new Error();
      const rows = [['Claim ID', 'Version', 'Line ID', 'Employee', 'Claim', 'Status', 'Service date', 'Category',
        'Cost center', 'Line reference', 'Currency', 'Line claimed', 'Line allowed', 'Claim advances',
        'Claim reimbursed', 'Claim outstanding', 'Payment references','Vehicle','Start place','End place','Distance (km)','Rate (₹/km)']];
      const first = new Set<string>();
      for (const line of response.data.rows) {
        const printClaimTotals = !first.has(line.claim);
        rows.push([line.claim, String(line.version), line.line_id, line.employee ?? '', line.title, line.status, line.service_on,
          line.category, line.cost_center ?? '', line.line_reference ?? '', line.currency, line.claimed.toFixed(2), line.allowed.toFixed(2),
          printClaimTotals ? line.advance_applied.toFixed(2) : '', printClaimTotals ? line.reimbursed.toFixed(2) : '',
          printClaimTotals ? line.outstanding.toFixed(2) : '', printClaimTotals ? line.payment_references : '',
          line.vehicle==='TWO_WHEELER'?'Two-Wheeler':line.vehicle==='FOUR_WHEELER'?'Car':'',line.route_from??'',line.route_to??'',
          line.mileage==null?'':String(line.mileage),line.mileage_rate==null?'':Number(line.mileage_rate).toFixed(2)]);
        first.add(line.claim);
      }
      if (batch) {
        const paymentRows = [['Claim ID','Employee','Approved outstanding','Currency','Ledger']];
        const added = new Set<string>();
        for (const line of response.data.rows) {
          if (added.has(line.claim)) continue;
          paymentRows.push([line.claim,line.employee ?? '',line.outstanding.toFixed(2),line.currency,'Employee reimbursement']);
          added.add(line.claim);
        }
        rows.splice(0,rows.length,...paymentRows);
      }
      if(format==='xlsx'){
        const {utils,write}=await import('xlsx');
        const workbook=utils.book_new();
        const numeric=new Set([11,12,13,14,15,20,21]);
        utils.book_append_sheet(workbook,utils.aoa_to_sheet(rows.map((row,index)=>index?row.map((value,column)=>
          numeric.has(column)&&value!==''?Number(value):value):row)),'Approved payouts');
        download(new Blob([write(workbook,{type:'array',bookType:'xlsx'})],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),
          `approved-payouts-${period??workspace?.today}.xlsx`);
        return;
      }
      const csv = rows.map(row => row.map(value => '"' + (/^[\s\u0000-\u001f]*[=+@-]|^[\t\r\n]/.test(value) ? "'" : '') +
        value.replaceAll('"', '""') + '"').join(',')).join('\r\n');
      download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${period?'approved-payouts':batch?'expense-payment-batch':'expense-reconciliation'}-${period??workspace?.today}.csv`);
    } catch {
      setFailure('The finance export could not be created.');
    } finally {
      setBusy(false);
      pending.current = false;
    }
  }

  const isDirectory=!['reports','settings'].includes(tab);
  const visibleTabs: ExpenseTab[]=workspace?.admin?['review','team','travel','settings','entry','claim','reports']:
    ['entry','claim','travel',...(!workspace?.admin_approval ? ['review' as const] : []),...(workspace?.can_finance||workspace?.records.some(reviewable)?['team' as const]:[]),
      'reports',...(workspace?.can_finance?['settings' as const]:[])];
  const financeExport=workspace?.can_finance||records.some(record=>record.finance_id===membership&&record.kind==='claim');
  const categoryNames=Object.fromEntries((workspace?.categories??[]).map(category=>[category.code,category.label]));
  const today=workspace?.today??'';
  const openRecord=(id:string,lineId?:string)=>{setJustReviewed(undefined);setActive(id);setActiveLine(lineId);setCreating(false);setGrouping(false);setFailure('');setMessage('');};
  const startQuick=(category='')=>{openTab('entry');setShortcut(category);setLog(true);};
  const {approved,pending:waiting}=monthlyExpense(workspace?.records??[],membership,today);
  const editor=selection&&workspace&&<ExpenseDetails key={`${selection.id}:${selection.revision}:${activeLine??''}`} initialLine={activeLine} record={selection} member={membership}
    categories={workspace.categories} context={editorContext} trips={trips} today={today} busy={busy}
    command={command} money={money} db={db} organization={organization} refresh={()=>refresh(value=>value+1)} loadReceipt={loadReceipt}
    adminApproval={!!workspace.admin_approval} isAdmin={workspace.admin}
    openApprovalSetup={!workspace.admin_approval&&workspace.can_finance ? () => { openTab('settings'); setShowApprovalSetup(true); } : undefined}/>;
  const searchBox=<label className="avi-record-search"><AviIcon name="search"/><input type="search" aria-label="Search travel and expenses"
    placeholder={tab==='review'?'Search claims or employees…':'Search travel and expenses…'} value={search}
    onChange={event=>setSearch(event.target.value)}/></label>;

  return <section className="lead-workspace avi-lead-console expense-workspace expense-redesign" aria-labelledby="expense-name">
    <header className="page-heading avi-lead-hero">
      <div><h1 id="expense-name">Travel &amp; Expenses</h1><p className="muted">{workspace?.admin&&tab!=='entry'?
        'Review field expenses, verify receipts, and approve reimbursements':
        'Log daily field expenses, attach receipts, and track reimbursements'}</p></div>
      <div className="lead-actions">
        {financeExport&&(tab==='review'||tab==='team')&&<button className="secondary" type="button" onClick={()=>{
          if(!exports.current)return;
          exports.current.open=true;
          exports.current.scrollIntoView({block:'nearest'});
          exports.current.querySelector('input')?.focus({preventScroll:true});
        }}>↓ Export CSV / Excel</button>}
        {(tab==='claim'||tab==='travel')&&<button className="secondary" type="button" disabled={busy||!workspace} onClick={()=>{
          setCreating(true);setGrouping(false);setActive(undefined);
        }}>{tab==='travel'?'New travel request':'New claim'}</button>}
        <button aria-label="Log Expense" hidden={log} className="avi-primary avi-with-icon expense-quick-cta" type="button" disabled={busy||!workspace} onClick={()=>startQuick()}>
          <AviIcon name="add" size={28}/>
        </button>
      </div>
    </header>
    {workspace&&tab!=='entry'&&<ExpenseKpis records={workspace.records} entries={entries} member={membership}
      admin={workspace.admin&&tab!=='claim'} today={today} money={money}/>}
    <nav className="expense-tabs" aria-label="Travel and expense views">
      {visibleTabs.filter(value=>['entry','claim','travel','reports'].includes(value)).map(value=><button type="button" className="secondary" key={value} aria-current={tab===value?'page':undefined}
        onClick={()=>openTab(value)}>{viewLabels[value]}</button>)}
    </nav>
    {visibleTabs.some(value=>['team','review','settings'].includes(value))&&<div className="lead-actions">
      {visibleTabs.filter(value=>['team','review','settings'].includes(value)).map(value=>
        <button key={value} className={tab===value?'avi-primary':'secondary'} onClick={()=>openTab(value)}>
          {value==='team'&&!workspace?.admin?'Reviewed Claims':viewLabels[value]}{value==='review'?' · '+reviewQueue.length:''}</button>)}</div>}
    {failure&&!log&&<p role="alert" className="lead-feedback error">{failure} <button className="link" onClick={()=>{
      setFailure('');refresh(value=>value+1);
    }}>Refresh</button></p>}
    {message&&<p role="status" className="lead-feedback">{message}</p>}
    {!workspace&&!failure&&<p role="status">Loading travel and expenses…</p>}
    {workspace&&tab==='entry'&&<>
      {!!queue.items.length&&<section className="expense-surface expense-content" aria-label="Offline drafts">
        <strong>Local drafts</strong>
        <p role="status">{(['pending','uploading','failed','conflict'] as const).map(state=>state+' '+queue.items.filter(item=>item.state===state).length).join(' · ')}</p>
        <p>Keep this app open to sync. For conflicts, compare the export with the saved draft before editing.</p>
        <button className="secondary" onClick={()=>window.dispatchEvent(new Event('expense-queued'))}>Retry sync</button>
        <button className="secondary" onClick={()=>downloadFile(JSON.stringify(queue.items.map(item=>item.draft),null,2),'application/json','expense-drafts.json')}>Export draft text</button>
      </section>}
      <div className="expense-month">This Month<strong>{money(approved+waiting)}</strong>
        <div><span>✓ Approved {money(approved)}</span><span>◷ Pending {money(waiting)}</span></div>
      </div>
      <div className="expense-shortcuts">{([['Scan Bill','camera','scan'],['Cab','cab','TAXI'],['Fuel','fuel','FUEL'],['Meal','meal','FOOD']] as const).map(([label,icon,key])=>
        <button type="button" className="secondary" key={key} onClick={()=>startQuick(key)}><AviIcon name={icon} size={26}/>{label}</button>)}</div>
      {log&&<dialog className="expense-quick-card" aria-label="Log Expense" ref={sheet} onCancel={event=>{event.preventDefault();if(!busy)setLog(false);}}>
        <header><button className="link" aria-label="Back to expenses" disabled={busy} onClick={()=>setLog(false)}>‹</button><h2>Log Expense</h2></header>

        <QuickExpense key={quickRevision+':'+(quick??'')+':'+visit} today={today}
          failure={failure} scan={shortcut==='scan'} initial={{...blankLine,category:workspace.categories.some(c=>c.code===shortcut&&c.active)?shortcut:'',service_on:today,related:visit?[visit]:[]}} context={editorContext}
          categories={workspace.categories} trips={trips} busy={busy}
          save={quickSave}/>
        {workspace.admin&&<details><summary>Log for an employee or enter advanced details</summary>
          <DraftForm key={'advanced-'+quickRevision} kind="claim" single today={today} categories={workspace.categories}
            context={editorContext} employees={workspace.grade_directory??[]} membership={membership}
            initial={{lines:[{...blankLine,service_on:today}]}} trips={trips} files={[]} busy={busy}
            save={(data,receipts)=>command('log_expense',data,receipts)}/>
        </details>}
      </dialog>}
      <section className="expense-surface expense-feed" aria-label="Recent daily expenses">
        <header><h2>Recent Expenses</h2><button className="link" onClick={()=>{if(all){setSearch('');setGrouping(false);}setAll(!all);}}>{all?'Show less':'View All'}</button></header>
        {all&&<div className="lead-actions">
          <button className="secondary" type="button" disabled={!drafts.length||busy} onClick={()=>{setActive(undefined);setGrouping(value=>!value);}}>
            Group into a claim</button>
          <button className="avi-primary" type="button" disabled={!drafts.length||busy}
            onClick={()=>void command('submit_entries',{entries:drafts.map(item=>item.id)})}>Submit All Drafts for Approval</button>
        </div>}
        {all&&grouping&&<GroupEntries entries={entries} trips={trips} today={today} busy={busy} submit={data=>command('group_claim',data)}/>}
        {all&&searchBox}
        <div className="expense-feed-head" aria-hidden="true">{['Expense','Date','Business purpose','Amount','Receipt','Status'].map(label=><span key={label}>{label}</span>)}</div>
        {dailyRows.length?<ul className="expense-rows">{dailyRows.slice(0,all?undefined:6).map(({record,line})=>{
          const route=[line?.route_from,line?.route_to].filter(Boolean).join(' → ');
          const frozen=line as Calculated|undefined;
          const linked=(line?.related??[]).map(id=>record.related_labels?.[id]).filter(Boolean).join(' · ');
          return <li key={record.id+':'+(line?.id??'entry')} className="expense-feed-row">
            <div><button type="button" className="link" onClick={()=>openRecord(record.id)}>{line?.vehicle&&route||line?.vendor||record.draft.title}</button>
              <small>{categoryNames[line?.category??'']??line?.category}{line?.vehicle&&` · ${line.mileage} km (${line.vehicle==='TWO_WHEELER'?'Two-Wheeler':'Car'})`}</small></div>
            <span>{expenseDate(line?.service_on)}</span>
            <div>{line?.purpose??'—'}{linked&&<small>{linked}</small>}</div>
            <strong>{frozen?.claimed!=null?money(Number(frozen.claimed)):line?.amount?
              (line.currency&&line.currency!=='INR'?line.currency+' '+line.amount:money(Number(line.amount))):record.draft_mileage_amount!=null?money(record.draft_mileage_amount):'—'}</strong>
            <div>{line?.receipt_id?<button className="secondary expense-file-action" type="button" aria-label={'Open receipt for '+record.draft.title}
              onClick={()=>openRecord(record.id,line.id)}><ReceiptThumb id={line.receipt_id} load={loadReceipt}/></button>:line?.vehicle?<small>Mileage Policy</small>:<small>—</small>}</div>
            <div><ExpenseStatus record={record}/>{record.status==='Draft'&&(entryCounts.get(entrySignature(record))??0)>1&&<small>Possible Duplicate</small>}</div>
          </li>;
        })}</ul>:<p className="expense-empty">No daily expenses match this view.</p>}
      </section>
    </>}
    {workspace&&tab==='review'&&<div className="expense-review">
      <section className="expense-surface expense-review-queue" aria-label="Claims pending review">
        <h2>{workspace.admin_approval?'Requests Pending Approval':'Claims Pending Review'} ({records.length})</h2>{searchBox}
        {records.length?<ul>{records.map(record=>{
          const lines=record.versions[0]?.snapshot.lines??[];
          return <li key={record.id}><button type="button" className="secondary" aria-label={record.draft.title}
            aria-pressed={selection?.id===record.id} onClick={()=>openRecord(record.id)}>
            <div className="expense-review-person"><ExpenseAvatar name={record.owner_name}/><span><strong>{record.owner_name}</strong>
              {record.owner_territory&&<small>{record.owner_territory}</small>}</span></div>
            <strong>{record.draft.title}</strong><small>{money(record.claimed)} · {lines.length} items · {expenseDate(record.versions[0]?.submitted_at)}</small>
            <div className="expense-queue-status"><ExpenseStatus record={record}/>{lines.some(line=>line.exception_requested)&&
              <span className="expense-status" data-state="rose">Missing receipt</span>}</div>
          </button></li>;
        })}</ul>:<p className="expense-empty">No claims match this queue.</p>}
      </section>
      {!narrow&&<section className="expense-surface expense-review-detail">
        {editor??<p className="expense-empty">Select a claim to review its items and receipts.</p>}
      </section>}
    </div>}
    {workspace&&['claim','travel','team'].includes(tab)&&<section className="expense-surface expense-directory">
      <h2>{tab==='team'&&!workspace.admin?'Reviewed Claims':viewLabels[tab]}</h2>{searchBox}
      {records.length?<ul className="expense-rows">{records.map(record=><li key={record.id} className="expense-directory-row">
        <div><button className="link" aria-pressed={selection?.id===record.id} onClick={()=>openRecord(record.id)}>{record.draft.title}</button>
          {record.draft.frequency&&<small>{record.draft.frequency} · {record.draft.period}</small>}</div>
        <span>{record.owner_name}</span><ExpenseStatus record={record}/>
        <strong>{money(record.kind==='travel'&&record.status==='Draft'?Number(record.draft.estimated??0):record.claimed)}</strong>
        {record.outstanding>0&&<small>{money(record.outstanding)} outstanding</small>}
      </li>)}</ul>:<p className="expense-empty">No records match this view.</p>}
    </section>}
    {workspace&&financeExport&&(tab==='review'||tab==='team')&&<details ref={exports} className="expense-surface expense-exports"><summary>Export reports and payment batches</summary>
      <div className="policy-fields"><label>Approval month<input type="month" value={month||today.slice(0,7)}
        onChange={event=>setMonth(event.target.value)}/></label>
        <div className="lead-actions">
          <button className="secondary" disabled={busy} onClick={()=>void exportCsv(false,'csv',month||today.slice(0,7))}>Export monthly CSV</button>
          <button className="secondary" disabled={busy} onClick={()=>void exportCsv(false,'xlsx',month||today.slice(0,7))}>Export monthly Excel</button>
          <button className="secondary" disabled={busy} onClick={()=>void exportCsv()}>Finance reconciliation CSV</button>
          <button className="secondary" disabled={busy} onClick={()=>void exportCsv(true)}>Export payment batch</button>
        </div>
      </div>
      {workspace.can_finance&&<ExpenseZohoExport context={editorContext} today={today}/>}
    </details>}
    {workspace&&tab==='reports'&&<section className="expense-surface expense-content"><ExpenseAnalytics db={db} organization={organization} today={today}
      categories={workspace.categories} money={money}/></section>}
    {workspace&&tab==='settings'&&workspace.can_finance&&<section className="expense-surface expense-content" aria-label="Expense policies">
      <h2>{workspace.admin?'Expense Policies':'Finance Configuration'}</h2>
      {workspace.admin&&<ExpenseMileageSettings policy={workspace.policy} today={today} context={editorContext} refresh={()=>refresh(value=>value+1)}/>}
      <details ref={approvalSetup} open={showApprovalSetup || undefined}><summary>Advanced expense rules, routing and grades</summary>
        <ExpenseGradeEditor staff={workspace.grade_directory??[]} busy={busy} save={command}/>
        <PolicyEditor key={workspace.policy?.id??'expense-policy'} section="expense" latest={workspace.policy} today={today} currency={workspace.currency} allowMileageChanges={workspace.admin} adminExpenseApproval={workspace.admin_approval}
          categories={workspace.categories} staff={(workspace.grade_directory??[]).map(member=>({membership_id:member.id,display_name:member.name,status:'Active'}))}
          db={db} organization={organization} refresh={()=>refresh(value=>value+1)}/>
      </details>
    </section>}
    {creating&&workspace&&(tab==='claim'||tab==='travel')&&<LeadDialog title={tab==='travel'?'New travel request':'New claim'}
      onClose={()=>{if(!busy)setCreating(false);}} className="expense-editor-dialog"><div className="expense-content">
      <DraftForm key={tab} kind={tab==='travel'?'travel':'claim'} today={today} categories={workspace.categories}
        context={editorContext} membership={membership} initial={tab==='claim'?{lines:[{...blankLine,service_on:today}]}:undefined}
        trips={trips} files={[]} busy={busy} save={(data,receipts)=>command(tab==='travel'?'create_travel':'create_claim',data,receipts)}/>
    </div></LeadDialog>}
    {editor&&selection&&!(tab==='review'&&!narrow)&&<LeadDialog title={selection.draft.title??'Expense details'}
      onClose={()=>{if(!busy)setActive(undefined);}} className="expense-editor-dialog">{failure&&<p role="alert" className="lead-feedback error">{failure}</p>}{editor}</LeadDialog>}
  </section>;
}

function GroupEntries({ entries,trips,today,busy,submit }: { entries: ExpenseRecord[]; trips: ExpenseRecord[]; today: string; busy: boolean;
  submit:(data:Json)=>Promise<boolean> }) {
  const [frequency,setFrequency]=useState('Weekly');
  const [period,setPeriod]=useState(today);
  const [trip,setTrip]=useState('');
  const [selected,setSelected]=useState<string[]>([]);
  const start = new Date(period+'T00:00:00Z');
  if (frequency==='Weekly') start.setUTCDate(start.getUTCDate()-((start.getUTCDay()+6)%7));
  else start.setUTCDate(1);
  const end=new Date(start);
  if (frequency==='Weekly') end.setUTCDate(end.getUTCDate()+6);
  else end.setUTCMonth(end.getUTCMonth()+1,0);
  const lower=Number.isFinite(+start)?start.toISOString().slice(0,10):'';
  const upper=Number.isFinite(+end)?end.toISOString().slice(0,10):'';
  const eligible=entries.filter(entry=>{
    const day=entry.draft.lines?.[0]?.service_on ?? '';
    return entry.status==='Draft'&&day>=lower&&day<=upper&&(entry.draft.travel_id??'')===trip;
  });
  const picked=eligible.filter(entry=>selected.includes(entry.id)).map(entry=>entry.id);
  return <form className="expense-content policy-form" onSubmit={event=>{
    event.preventDefault();void submit({frequency,period,travel_id:trip,entries:picked});
  }}>
    <h2>Group draft expenses</h2>
    <div className="policy-fields">
      <ExpenseChoice label="Claim frequency" value={frequency} onChange={selectedValue=>{setFrequency(selectedValue);setSelected([]);}}>
        <option>Weekly</option><option>Monthly</option>
      </ExpenseChoice>
      <label>Date within the claim period<input required type="date" value={period} onChange={event=>{setPeriod(event.target.value);setSelected([]);}}/></label>
      <ExpenseChoice label="Related trip" value={trip} onChange={selectedValue=>{setTrip(selectedValue);setSelected([]);}}>
        <option value="">No linked trip</option>{trips.map(value=><option key={value.id} value={value.id}>{value.draft.title}</option>)}
      </ExpenseChoice>
    </div>
    {lower&&upper&&<p className="muted">{lower} to {upper}</p>}
    {eligible.length?<fieldset><legend>Select expenses</legend>{eligible.map(entry=><label key={entry.id} className="lead-check">
      <input type="checkbox" checked={selected.includes(entry.id)} onChange={event=>setSelected(old=>event.target.checked?[...old,entry.id]:old.filter(value=>value!==entry.id))}/>
      {entry.draft.title} · {entry.draft.lines?.[0]?.service_on}
    </label>)}</fieldset>:<p>No unused drafts in this period and trip.</p>}
    <button disabled={busy||!picked.length}>Create grouped claim</button>
  </form>;
}

function ExpenseGradeEditor({ staff, busy, save }: { staff: Grade[]; busy: boolean; save: Command }) {
  const [member, setMember] = useState('');
  const [grade, setGrade] = useState('');
  return <details>
    <summary>Employee expense grades</summary>
    <form onSubmit={event => { event.preventDefault(); void save('set_grade', { membership: member, grade }); }}>
      <ExpenseChoice label="Employee" value={member} required onChange={selectedValue=> {
        setMember(selectedValue); setGrade(staff.find(person => person.id === selectedValue)?.grade ?? '');
      }}>
        <option value="">Select an employee</option>
        {staff.map(person => <option value={person.id} key={person.id}>{person.name}</option>)}
      </ExpenseChoice>
      <label>Policy grade code<input pattern={code} value={grade} onChange={event => setGrade(event.target.value)} /></label>
      <p>Leave blank to remove the grade assignment.</p>
      <button disabled={busy}>Save grade</button>
    </form>
  </details>;
}

function DraftForm({ kind, initial, trips, files, busy, save, amendment = false, single = false, today,
  categories, context, employees = [], membership }: {
  kind: ExpenseRecord['kind']; initial?: Partial<Draft>; trips: ExpenseRecord[]; files: ExpenseFile[];
  busy: boolean; save: (data: Draft & { reason?: string },receipts?:ReceiptFiles) => Promise<boolean>; amendment?: boolean;
  single?: boolean; today: string; categories: ExpenseCategory[]; context: ExpenseFormContext; employees?: Grade[]; membership: string;
}) {
  const [draft, setDraft] = useState<Draft>({ ...newDraft, ...initial });
  const [reason, setReason] = useState('');
  const [receipts,setReceipts]=useState<ReceiptFiles>({});
  const chooseReceipt=(index:number,file?:File)=>{if(file)setReceipts(old=>({...old,[index]:file}));};
  function removeLine(index:number) {
    setDraft(old=>({...old,lines:old.lines.filter((_,i)=>i!==index)}));
    setReceipts(old=>Object.fromEntries(Object.entries(old).filter(([key])=>Number(key)!==index)
      .map(([key,file])=>[Number(key)>index?Number(key)-1:Number(key),file])));
  }
  function set<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft(previous => ({ ...previous, [key]: value }));
  }
  function changeLine<K extends keyof Line>(index: number, key: K, value: Line[K]) {
    setDraft(previous => ({ ...previous, lines: previous.lines.map((line, i) => i === index ? { ...line, [key]: value } : line) }));
  }
  const budget = draft.budget ?? { travel: String(draft.estimated||'0'), hotel: '0', allowance: '0' };
  const estimate = (Number(budget.travel)+Number(budget.hotel)+Number(budget.allowance)).toFixed(2);
  return <form className="policy-form" onSubmit={(event) => {
    event.preventDefault();
    const payload = kind==='travel' ? {...draft,budget,estimated:estimate} : draft;
    void save(amendment ? { ...payload, reason } : payload,receipts);
  }}>
    {amendment && <label>Reason for changing approved travel<textarea value={reason} required maxLength={500}
      onChange={event => setReason(event.target.value)} /></label>}
    {single && <ExpenseChoice label="Employee" value={draft.employee||membership} disabled={!employees.length} onChange={selectedValue=>set('employee',selectedValue)}>
      <option value={membership}>Me</option>{employees.filter(person=>person.id!==membership).map(person=><option key={person.id} value={person.id}>{person.name}</option>)}
    </ExpenseChoice>}
    <label>Title<input value={draft.title} onChange={event => set('title', event.target.value)} required maxLength={120} /></label>
    {kind === 'travel' ? <>
      <div className="policy-fields">
      <label>Destination city / region<input value={draft.destination??''} onChange={event=>set('destination',event.target.value)} maxLength={150} required/></label>
      <label>Expected departure<input type="datetime-local" value={draft.departure??(draft.starts?draft.starts+'T09:00':'')} required
        onChange={event=>setDraft(old=>({...old,departure:event.target.value,starts:event.target.value.slice(0,10)}))}/></label>
      <label>Expected return<input type="datetime-local" value={draft.return_at??(draft.ends?draft.ends+'T18:00':'')} required min={draft.departure}
        onChange={event=>setDraft(old=>({...old,return_at:event.target.value,ends:event.target.value.slice(0,10)}))}/></label>
      <label>Geography code<input value={draft.geography} onChange={event => set('geography', event.target.value)} required pattern={code} /></label>
      <label>Travel type code<input value={draft.travel_type} onChange={event => set('travel_type', event.target.value)} required pattern={code} /></label>
      {([['travel','Estimated travel expense (₹)'],['hotel','Estimated hotel expense (₹)'],['allowance','Estimated daily allowance (₹)']] as const).map(([key,label])=>
        <label key={key}>{label}<input inputMode="decimal" pattern={decimal} required
          value={budget[key]}
          onChange={event=>set('budget',{...budget,[key]:event.target.value})}/></label>)}
      <label>Total estimated budget (₹)<input readOnly value={estimate}/></label>
      <label>Requested advance<input inputMode="decimal" pattern={decimal} value={draft.requested_advance}
        onChange={event => set('requested_advance', event.target.value)} /></label></div>
      <ExpenseContext context={context} selected={draft.related??[]} update={ids=>set('related',ids)}/>
      <label>Notes / itinerary<textarea value={draft.itinerary??''} onChange={event=>set('itinerary',event.target.value)} maxLength={1500}/></label>
      <label>Business purpose<textarea value={draft.purpose} onChange={event => set('purpose', event.target.value)} required maxLength={500} /></label>
      <label>Emergency reason for retrospective travel<textarea value={draft.retrospective_reason ?? ''} onChange={event => set('retrospective_reason', event.target.value)} maxLength={500} /></label>
    </> : <>
      <ExpenseChoice label="Related trip" value={draft.travel_id ?? ''} onChange={selectedValue=>{
        const id=selectedValue;
        const trip=trips.find(item=>item.id===id);
        setDraft(old=>({...old,travel_id:id,lines:trip?old.lines.map(line=>({...line,
          geography:trip.draft.geography??line.geography,travel_type:trip.draft.travel_type??line.travel_type})):old.lines}));
      }}>
        <option value="">No linked travel</option>
        {trips.map(trip => <option value={trip.id} key={trip.id}>{trip.draft.title}</option>)}
      </ExpenseChoice>
      <div>
        {draft.lines.map((line, index) => {
          const category=categories.find(item=>item.code===line.category);
          const calculation=category?.calculation??'actual';
          return <fieldset className="expense-step panel" key={line.id??index}>
          <legend>Expense line {index + 1}</legend>
          <div className="policy-fields">
          <ExpenseChoice label="Expense category" value={line.category??''} onChange={selectedValue=>changeLine(index,'category',selectedValue)} required>
            <option value="">Choose expense category</option>
            {categories.filter(item=>item.active||item.code===line.category).map(item=><option key={item.code} value={item.code}>{item.label}</option>)}
            {line.category&&!category&&<option value={line.category}>{line.category}</option>}
          </ExpenseChoice>
          <label>Expense date<input type="date" value={line.service_on ?? ''} onChange={event => changeLine(index, 'service_on', event.target.value)} required /></label>
          <label>Vendor<input value={line.vendor ?? ''} onChange={event => changeLine(index, 'vendor', event.target.value)} maxLength={120} /></label>
          <label>Business purpose<input value={line.purpose ?? ''} onChange={event => changeLine(index, 'purpose', event.target.value)} required maxLength={300} /></label>
          <label>Remarks<input value={line.remarks ?? ''} onChange={event=>changeLine(index,'remarks',event.target.value)} maxLength={500}/></label>
          <label>Reference<input value={line.reference ?? ''} onChange={event => changeLine(index, 'reference', event.target.value)} maxLength={120} /></label>
          <label>Cost center<input value={line.cost_center ?? ''} onChange={event => changeLine(index, 'cost_center', event.target.value)} maxLength={60} /></label>
          <label>Geography code<input value={line.geography ?? ''} onChange={event => changeLine(index, 'geography', event.target.value)} required pattern={code} /></label>
          <label>Travel type code<input value={line.travel_type ?? ''} onChange={event => changeLine(index, 'travel_type', event.target.value)} required pattern={code} /></label>
          {category?.route&&<>
            <label>Travel from<input value={line.route_from??''} onChange={event=>changeLine(index,'route_from',event.target.value)} maxLength={150} required/></label>
            <label>Travel to<input value={line.route_to??''} onChange={event=>changeLine(index,'route_to',event.target.value)} maxLength={150} required/></label>
          </>}
          {calculation==='actual'&&<>
            <ExpenseChoice label="Currency" value={line.currency??'INR'} onChange={selectedValue=>changeLine(index,'currency',selectedValue)}>
              {['INR','AED','USD','EUR','GBP','SGD'].map(value=><option key={value}>{value}</option>)}
            </ExpenseChoice>
            <label>Actual amount<input inputMode="decimal" pattern={decimal} value={line.amount ?? ''} required onChange={event=>changeLine(index,'amount',event.target.value)}/></label>
            {line.currency&&line.currency!=='INR'&&<label>INR per {line.currency}<input type="number" min="0.000001" max="999999.999999"
              step="0.000001" value={line.fx_rate??''} required onChange={event=>changeLine(index,'fx_rate',event.target.value)}/></label>}
          </>}
          {calculation==='mileage'&&<>
            <ExpenseChoice label="Vehicle type" value={line.vehicle??''} required onChange={selectedValue=>changeLine(index,'vehicle',selectedValue)}>
              <option value="">Choose vehicle</option><option value="TWO_WHEELER">Two-Wheeler</option><option value="FOUR_WHEELER">Four-Wheeler</option>
            </ExpenseChoice>
            <label>Actual business distance (km)<input inputMode="decimal" pattern={distance} value={line.mileage ?? ''} required
              onChange={event=>changeLine(index,'mileage',event.target.value)}/></label>
          </>}
          {calculation==='daily'&&<ExpenseChoice label="Day fraction for allowance" required value={line.days ?? ''} onChange={selectedValue=>changeLine(index,'days',selectedValue)}>
            <option value="">Choose day fraction</option><option value="0.5">Half day</option><option value="1">Full day</option>
          </ExpenseChoice>}
          <ExpenseChoice label="Receipt attachment" value={line.receipt_id ?? ''} onChange={selectedValue=> changeLine(index, 'receipt_id', selectedValue)}>
            <option value="">Select after uploading</option>
            {files.filter(file => file.purpose === 'receipt' && file.status === 'Available').map(file => <option value={file.id} key={file.id}>{file.name}</option>)}
          </ExpenseChoice>
          <label>Upload Receipt<input type="file" accept={receiptAccept} disabled={busy}
            onChange={event=>chooseReceipt(index,event.target.files?.[0])}/></label>
          <label>Camera Photo<input type="file" accept="image/*" capture="environment" disabled={busy}
            onChange={event=>chooseReceipt(index,event.target.files?.[0])}/></label>
          {receipts[index]&&<p role="status">{receipts[index].name} will upload when you save the draft.</p>}
          <label>Receipt exception reason<textarea value={line.exception_reason ?? ''} onChange={event => changeLine(index, 'exception_reason', event.target.value)} maxLength={500} /></label>
          </div>
          {calculation==='mileage'&&<MileagePreview context={context} category={line.category} date={line.service_on}
            geography={line.geography} vehicle={line.vehicle??''} distance={line.mileage} employee={draft.employee}/>}
          <ExpenseContext context={context} allowVisits selected={line.related??[]} update={ids=>changeLine(index,'related',ids)}/>
          {!single&&!draft.source_line_ids?.includes(line.id??'')&&<button type="button" className="secondary" disabled={busy}
            onClick={() => removeLine(index)}>Remove line {index + 1}</button>}
        </fieldset>;})}
      </div>
      {!single&&<button type="button" className="secondary" disabled={busy || draft.lines.length >= 100} onClick={() => setDraft(previous => ({
        ...previous, lines: [...previous.lines, { ...blankLine, service_on:today,
          geography: trips.find(trip => trip.id === draft.travel_id)?.draft.geography ?? blankLine.geography,
          travel_type: trips.find(trip => trip.id === draft.travel_id)?.draft.travel_type ?? blankLine.travel_type }] }))}>Add expense line</button>}
    </>}
    <div className="lead-form-actions expense-save-actions"><button disabled={busy}>Save draft</button></div>
  </form>;
}

function ExpenseDetails({ record, member, trips, today, busy, command, money, db, organization, refresh, categories, context,loadReceipt,initialLine,openApprovalSetup,adminApproval,isAdmin }: {
  record: ExpenseRecord; member: string; trips: ExpenseRecord[]; today: string; busy: boolean;
  categories: ExpenseCategory[]; context: ExpenseFormContext; command: Command; money: (amount: number) => string; db: SupabaseClient<Database>; organization: string; refresh: () => void; loadReceipt:(stage:string)=>Promise<Blob>; initialLine?:string; openApprovalSetup?: () => void; adminApproval: boolean; isAdmin: boolean;
}) {
  const owner = record.owner_id === member;
  const isClaim = record.kind === 'claim';
  const assigned = record.approver_id === member && member !== record.owner_id;
  const finance = record.finance_id === member && member !== record.manager_id && member !== record.senior_id && !owner;
  const editable = owner && editableStates.includes(record.status);
  const [editing, setEditing] = useState(false);
  const revisedTravel = owner && record.kind === 'travel' && record.status === 'Approved';
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState(false);
  const lines = record.versions[0]?.snapshot.lines ?? [];
  const [decision,setDecision]=useState<'return'|'reject'>();
  const [allowances, setAllowances] = useState(lines.map(line => String(line.allowed)));
  const exception = lines.some(line => line.exception_requested || adminApproval && line.over_policy_limit);
  const final = isClaim && finishStates.includes(record.status);
  const adminReview = adminApproval && isAdmin && !owner && record.version>0 && pendingStatuses.includes(record.status);
  const canReview = adminApproval ? adminReview : assigned && ['Submitted', 'Manager Approved', 'Finance Review'].includes(record.status);
  const canApprovePayment = adminApproval ? adminReview && isClaim : finance && record.status==='Finance Review';
  const canCancel = owner && ['Draft', 'Returned', 'Submitted', 'Pending Routing', 'Approved'].includes(record.status);
  const canPay = finance && final;
  const canPostTripAdvance = finance && !isClaim && ['Approved', 'Closed'].includes(record.status) &&
    (record.unused_advance > 0 || record.status === 'Approved' && Number(record.draft.requested_advance) > 0);
  const reversed = new Set(record.movements.map(item => item.reverses_id));
  const applied = record.movements.filter(item => item.kind === 'advance' && !reversed.has(item.id))
    .reduce((total, item) => total + item.amount, 0);
  const totals = [['Claimed', record.claimed], [record.final_allowances.length ? 'Finance approved' : 'Policy allowance', record.allowed],
    ['Disallowed', record.claimed - record.allowed], ['Applied advances', applied],
    ['Net payable', record.allowed - applied], ['Reimbursed', record.paid - applied],
    ['Outstanding', record.outstanding]] as const;

  function run(action: string, extra: { [key: string]: Json } = {}, receipts?:ReceiptFiles) {
    return command(action, { record: record.id, revision: record.revision, ...extra },receipts);
  }

  return <article className="expense-content" aria-label={record.draft.title}>
    <h2>{record.draft.title}</h2>
    <p>{displayStatus(record)}{!owner && ' · ' + record.owner_name}</p>
    {isClaim&&record.final_allowances.length>0&&record.allowed<record.claimed&&record.allowed>0&&<p><span className="lead-badge" data-tone="warm">Partially Approved</span></p>}
    {!isClaim && <div>
      <p>{record.draft.starts} to {record.draft.ends} · {money(Number(record.draft.estimated))} estimated</p>
      <p>{record.draft.destination??record.draft.geography} · {record.draft.travel_type}</p>
      {record.draft.itinerary&&<p>{record.draft.itinerary}</p>}
      {Number(record.draft.requested_advance) > 0 && <p>{money(Number(record.draft.requested_advance))} requested advance · {money(record.unused_advance)} unused</p>}
      <p>{record.draft.purpose}</p>
      {record.draft.retrospective_reason && <p>Retrospective travel reason {record.draft.retrospective_reason}</p>}
    </div>}
    {isClaim && record.version > 0 && <dl>
      {totals.slice(0, record.final_allowances.length ? undefined : 3).map(([name, amount]) =>
        <div key={name}><dt>{name}</dt><dd>{money(amount)}</dd></div>)}
    </dl>}
    {adminApproval && owner && pendingStatuses.includes(record.status) &&
      <p>Your request is waiting for approval from an independent administrator.</p>}
    {!adminApproval && record.status === 'Pending Routing' && <div className="lead-feedback">
      <p>Approval is waiting for an eligible {record.routing_stage === 'finance' ? 'Finance reviewer' :
        record.routing_stage === 'senior' ? 'senior reviewer' : 'manager reviewer'}.</p>
      <p>{openApprovalSetup ?
        'Set an approval route, then ask the submitter to retry routing on the existing record.' :
        'Ask an administrator to configure the approval route. The submitter can then retry routing.'}</p>
      {openApprovalSetup && <button type="button" className="secondary" onClick={openApprovalSetup}>Configure approval routes</button>}
    </div>}
    {!adminApproval && record.status !== 'Pending Routing' && pendingStatuses.includes(record.status) && !assigned &&
      <p>{owner ? 'Your request is assigned to an independent reviewer.' : 'Approval is available to the assigned reviewer.'}</p>}
    <ExpenseReviewLines record={record} initialLine={initialLine} lines={lines.length?lines:(record.draft.lines??[]).map(line=>({
      ...line,claimed:Number(line.amount||record.draft_mileage_amount||0),allowed:0,possible_duplicate:false,exception_requested:false,
    }))} money={money} load={loadReceipt}
      categories={Object.fromEntries(categories.map(category=>[category.code,category.label]))}/>
    {record.versions.length > 0 && <details>
      <summary>Submitted versions ({record.versions.length})</summary>
      <ul className="records">{record.versions.map(version => <li key={version.version}>
        <strong>Version {version.version} · {new Date(version.submitted_at).toLocaleDateString()}</strong>
        <div>{version.snapshot.title}</div>
        {version.snapshot.lines?.map((line, index) => <div key={index}>
          {line.category} · {line.service_on} · {money(line.claimed)} claimed · {money(line.allowed)} allowed
        </div>)}
      </li>)}</ul>
    </details>}
    {!!record.decisions.length && <details>
      <summary>Decision history</summary>
      <ul className="records">{record.decisions.map((decision, index) => <li key={index}>
        {decision.action.replace('expense.', '').replaceAll('_', ' ')}{decision.from_status&&decision.to_status&&' · '+decision.from_status+' → '+decision.to_status} · Version {decision.version} · {new Date(decision.at).toLocaleString()}
        {decision.reason && <div>{decision.reason}</div>}
      </li>)}</ul>
    </details>}
    <ExpenseFiles db={db} organization={organization} record={record} upload={owner && editableStates.includes(record.status) || canPay || canPostTripAdvance}
      purpose={isClaim && owner ? 'receipt' : 'business_document'} refresh={refresh} />
    {(editable || revisedTravel) && <>
      <button className="secondary" disabled={busy} onClick={() => setEditing(value => !value)}>
        {editing ? 'Hide draft form' : revisedTravel ? 'Revise approved travel' : 'Edit draft'}
      </button>
      {editing && <DraftForm initial={record.draft} kind={record.kind} trips={trips} files={record.files} busy={busy}
        today={today} categories={categories} context={context} membership={member} single={record.draft.entry_only}
        amendment={revisedTravel} save={(data,receipts) => run(revisedTravel ? 'revise_travel' : 'edit', data,receipts)} />}
    </>}
    {owner && editableStates.includes(record.status) && !record.draft.entry_only && <button disabled={busy || editing} onClick={() => void run('submit')}>
      {isClaim ? 'Submit claim' : 'Submit travel request'}
    </button>}
    {owner && ((!adminApproval && ['Pending Routing','Submitted','Manager Approved','Finance Review'].includes(record.status))
      || !isClaim && record.status === 'Approved' && !record.finance_id && Number(record.draft.requested_advance) > 0) && <button className="secondary"
      disabled={busy} onClick={() => void run('reroute')}>Retry approval routing</button>}
    {owner && record.kind === 'travel' && record.status === 'Approved' && (record.draft.ends ?? '') <= today && <button
      disabled={busy} onClick={() => void run('close')}>Close travel request</button>}
    {(decision || canApprovePayment || canCancel) && <label>{decision==='return'?'Clarification note':decision==='reject'?'Rejection reason':adminReview&&exception?'Reason for approving exceptions':'Reason for cancelling or reducing a claim'}
      <textarea value={reason} maxLength={500} onChange={event => setReason(event.target.value)} />
    </label>}
    {canCancel && <button className="secondary" disabled={busy || !reason.trim()} onClick={() => void run('cancel', { reason })}>Cancel request</button>}
    {(canReview||!adminApproval&&finance&&record.status==='Manager Approved')&&<div className="expense-review-actions">
      {canReview&&<>
        {decision?<><button className="secondary" disabled={busy||!reason.trim()} onClick={()=>void run(decision,{reason})}>
          {decision==='return'?'Send clarification':'Confirm rejection'}</button>
          <button className="link" type="button" onClick={()=>setDecision(undefined)}>Cancel decision</button></>:<>
          <button className="secondary expense-reject" disabled={busy} onClick={()=>setDecision('reject')}>Reject with Reason</button>
          <button className="secondary expense-clarify" disabled={busy} onClick={()=>setDecision('return')}>Request Clarification</button>
        </>}
        {(adminApproval?adminReview&&!isClaim:assigned&&record.status==='Submitted')&&!decision&&<>
          {exception&&<label className="lead-check"><input type="checkbox" checked={confirm} onChange={event=>setConfirm(event.target.checked)}/>Approve stated receipt exceptions</label>}
          <button className="expense-approve" disabled={busy||exception&&!confirm} onClick={()=>void run('approve',{confirm_exceptions:confirm})}>
            {isClaim?'Approve claim · '+money(record.allowed):'Approve travel'}</button>
        </>}
      </>}
      {!adminApproval&&finance&&record.status==='Manager Approved'&&<button className="expense-approve" disabled={busy} onClick={()=>void run('start_finance')}>Begin finance review</button>}
      {canApprovePayment&&!decision&&<form className="expense-finance-approval" onSubmit={event=>{
        event.preventDefault();void run('finance_approve',{allowances,reason,confirm_exceptions:confirm});
      }}>
        <details><summary>Adjust line allowances</summary>{lines.map((line,index)=><label key={line.id??index}>Line {index+1} · {line.category} allowance
          <input required inputMode="decimal" pattern={decimal} value={allowances[index]} onChange={event=>
            setAllowances(previous=>previous.map((value,i)=>i===index?event.target.value:value))}/></label>)}</details>
        {adminReview&&exception&&<label className="lead-check"><input type="checkbox" checked={confirm}
          onChange={event=>setConfirm(event.target.checked)}/>Confirm policy or receipt exceptions</label>}
        <button className="expense-approve" disabled={busy||adminReview&&exception&&(!confirm||!reason.trim())}>Approve for payment · {money(allowances.reduce((sum,value)=>sum+(Number(value)||0),0))}</button>
      </form>}
    </div>}
    {!!record.movements.length && <table>
      <caption>Manual payment ledger</caption>
      <thead><tr><th scope="col">Date</th><th scope="col">Movement</th><th scope="col">Reference</th><th scope="col">Amount</th></tr></thead>
      <tbody>{record.movements.map(movement => <tr key={movement.id}>
        <td>{movement.payment_date}</td><td>{movement.kind}{movement.payment_mode&&' · '+movement.payment_mode}</td><td>{movement.reference}</td>
        <td>{movement.kind === 'reversal' ? '−' : ''}{money(movement.amount)}</td>
      </tr>)}</tbody>
    </table>}
    {(canPay || canPostTripAdvance) && <PaymentForm record={record} today={today} busy={busy} pay={run} />}
  </article>;
}

function PaymentForm({ record, today, busy, pay }: {
  record: ExpenseRecord; today: string; busy: boolean;
  pay: (action: string, data: { [key: string]: Json }) => Promise<boolean>;
}) {
  const reversalIds = new Set(record.movements.map(item => item.reverses_id));
  const reversible = record.movements.filter(item => item.kind !== 'reversal' && !reversalIds.has(item.id));
  const proofs = record.files.filter(file => file.status === 'Available' && file.purpose === 'business_document');
  const travel = record.kind === 'travel';
  const [action, setAction] = useState(travel ? (record.status === 'Approved' ? 'issue_advance' : 'return_advance') :
    (record.outstanding > 0 ? 'reimburse' : 'reverse'));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    void pay(action, { ...fields } as { [key: string]: string });
  }
  return <form onSubmit={submit}>
    <h3>{travel ? 'Manage travel advance' : 'Record a manual payment'}</h3>
    {!proofs.length && <p>Upload payment evidence before posting a movement.</p>}
    <ExpenseChoice label="Action" value={action} onChange={selectedValue=> setAction(selectedValue)}>
      {travel && record.status === 'Approved' && <option value="issue_advance">Record issued advance</option>}
      {travel && record.unused_advance > 0 && <option value="return_advance">Record returned advance balance</option>}
      {!travel && record.outstanding > 0 && <option value="reimburse">Reimbursement</option>}
      {!travel && record.outstanding > 0 && record.unused_advance > 0 && <option value="advance">Apply available travel advance</option>}
      {!travel && !!reversible.length && <option value="reverse">Reverse a payment</option>}
    </ExpenseChoice>
    {action === 'reverse' ? <>
      <ExpenseChoice label="Original movement" name="movement" required>
        <option value="">Select a payment</option>
        {reversible.map(item => <option value={item.id} key={item.id}>{item.reference} · {item.payment_date}</option>)}
      </ExpenseChoice>
      <label>Reversal reason<textarea name="reason" maxLength={500} required /></label>
    </> : <label>Amount<input name="amount" required pattern={decimal} inputMode="decimal" /></label>}
    {action==='reimburse'&&<ExpenseChoice label="Payment mode" name="payment_mode" required>
      <option value="">Choose payment mode</option><option>NEFT</option><option>RTGS</option><option>UPI</option><option>Payroll</option>
    </ExpenseChoice>}
    <label>Payment date<input type="date" name="payment_date" defaultValue={today} max={today} required /></label>
    <label>Payment reference<input name="reference" required maxLength={120} /></label>
    <ExpenseChoice label="Payment attachment" name="evidence" required>
      <option value="">Select an attachment</option>
      {proofs.map(file => <option value={file.id} key={file.id}>{file.name}</option>)}
    </ExpenseChoice>
    <button disabled={busy || !proofs.length}>Post movement</button>
  </form>;
}

function download(blob: Blob, name: string) {
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}

function ExpenseFiles({ db, organization, record, upload, purpose, refresh }: {
  db: SupabaseClient<Database>; organization: string; record: ExpenseRecord; upload: boolean;
  purpose: 'receipt' | 'business_document'; refresh: () => void;
}) {
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<ExpenseFile>();
  const [selectedFile, setSelectedFile] = useState<File>();
  const reservation = useRef<{ file: File; key: string } | null>(null);
  const limit = purpose === 'receipt' ? 10 : 25;

  async function requestFile(stage: string, method: 'GET' | 'POST', file?: File) {
    return expenseFileRequest(db,stage,method,file);
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const file = selectedFile;
    setMessage('');
    setError('');
    const mime = file && attachmentMime(file.name);
    if (!file || !mime || !file.size || file.size > limit * 1024 * 1024) {
      setError(`Choose a PDF, supported image, Word (.docx) or Excel (.xlsx) file up to ${limit} MB.`);
      return;
    }
    setBusy(true);
    try {
      let stage = retry?.id;
      if (!stage) {
        if (reservation.current?.file !== file) reservation.current = { file, key: crypto.randomUUID() };
        const reservationResult = await db.rpc('reserve_file_stage', {
          p_org: organization, p_parent: record.id, p_key: reservation.current.key,
          p_name: file.name, p_purpose: purpose, p_mime: mime, p_size: file.size,
        });
        if (reservationResult.error || !reservationResult.data) throw new Error('Unable to reserve the attachment.');
        stage = reservationResult.data;
      }
      const response = await requestFile(stage, 'POST', file);
      const { status } = await response.json();
      setMessage(status === 'available' ? 'Attachment available.' : status === 'rejected' ? 'This attachment was previously rejected.' :
        'The upload could not be confirmed.');
      setRetry(undefined);
      setSelectedFile(undefined);
      reservation.current = null;
      form.reset();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The upload could not be confirmed.');
    } finally {
      refresh();
      setBusy(false);
    }
  }

  async function open(file: ExpenseFile) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await requestFile(file.id, 'GET');
      download(await response.blob(), file.name);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to download this attachment.');
    } finally {
      setBusy(false);
    }
  }

  return <details>
    <summary>Private attachments ({record.files.length})</summary>
    {!!record.files.length && <ul className="records">{record.files.map(file => <li key={file.id}>
      {file.name} · {file.status}
      {file.status === 'Available' && <button disabled={busy} className="secondary" onClick={() => void open(file)}>Download</button>}
      {upload && ['Pending upload','Upload incomplete'].includes(file.status) &&
        <button disabled={busy} className="secondary" onClick={() => { setSelectedFile(undefined); setRetry(file); }}>Retry upload</button>}
    </li>)}</ul>}
    {upload && <form onSubmit={event => { void add(event); }} onDragOver={event => event.preventDefault()} onDrop={event => {
      event.preventDefault();
      if (!busy && event.dataTransfer.files.length === 1) setSelectedFile(event.dataTransfer.files[0]);
    }}>
      <label>{retry ? 'Select original ' + retry.name : purpose === 'receipt' ? 'Add receipt' : 'Add supporting evidence'}
        <input type="file" name="attachment" accept={attachmentAccept} disabled={busy}
          onChange={event => setSelectedFile(event.target.files?.[0])} /></label>
      {purpose === 'receipt' && <label>Take Photo of Receipt
        <input type="file" accept="image/*" capture="environment" disabled={busy}
          onChange={event => setSelectedFile(event.target.files?.[0])} /></label>}
      <p aria-live="polite">{selectedFile ? `Selected ${selectedFile.name}` : 'Drop one file here or choose a file.'}</p>
      <button disabled={busy || !selectedFile}>{busy ? 'Uploading…' : 'Upload'}</button>
      {retry && <button type="button" className="secondary" disabled={busy} onClick={() => setRetry(undefined)}>Cancel retry</button>}
    </form>}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
  </details>;
}
