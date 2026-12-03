import { attachmentAccept, attachmentMime } from '../../../supabase/functions/_shared/attachment-formats.js';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AviIcon } from './AviIcon';
import { PolicyEditor, type ExpenseCategory, type Revision } from './PolicySettings';
import { ExpenseZohoExport } from './ExpenseZohoExport';
import { ExpenseAnalytics } from './ExpenseAnalytics';
import { ExpenseContext, MileagePreview, type ExpenseFormContext } from './ExpenseContext';
import type { Database, Json } from '../../../packages/domain/database.types';

type ExpenseClient = SupabaseClient<Database> & {
  rpc(name: 'read_expense_workspace', args: { p_org: string }): PromiseLike<{ data: Workspace | null; error: { message: string } | null }>;
  rpc(name: 'run_expense_command', args: { p_org: string; p_action: string; p_key: string; p_payload: Json }):
    PromiseLike<{ data: { id?: string; status?: string; revision?: number; rows?: ExportLine[] } | null; error: { message: string; code: string } | null }>;
};
type ExportLine = { claim: string; version: number; line_id: string; service_on: string; category: string; cost_center: string | null;
  line_reference: string | null; currency: string; claimed: number; allowed: number; status: string;
  employee: string | null; title: string; advance_applied: number; reimbursed: number; outstanding: number; payment_references: string };
type Line = {
  route_from?: string; route_to?: string; vehicle?: string; currency?: string; fx_rate?: string; remarks?: string; related?: string[];
  id?: string; purpose?: string; reference?: string; cost_center?: string;
  category: string; service_on: string; vendor: string; amount: string; mileage: string;
  days: string; geography: string; travel_type: string; receipt_id: string; exception_reason: string;
};
type Calculated = Line & { over_policy_limit?: boolean; claimed: number; allowed: number; possible_duplicate: boolean; exception_requested: boolean };
type Draft = {
  destination?: string; departure?: string; return_at?: string; itinerary?: string; related?: string[];
  budget?: { travel: string; hotel: string; allowance: string }; employee?: string; entry_only?: boolean; frequency?: string; period?: string; source_line_ids?: string[];
  title: string; starts: string; ends: string; estimated: string; requested_advance: string; geography: string;
  travel_type: string; purpose: string; retrospective_reason: string; travel_id: string; lines: Line[];
};
type ExpenseFile = { id: string; name: string; status: string; purpose: string };
type Movement = { id: string; kind: 'advance' | 'advance_issue' | 'advance_return' | 'reimbursement' | 'reversal'; amount: number; payment_date: string; reference: string; payment_mode?: string | null; reverses_id: string | null };
type ExpenseRecord = {
  id: string; kind: 'travel' | 'claim'; status: string; revision: number; version: number;
  owner_id: string; owner_name: string; approver_id: string | null; manager_id: string | null; senior_id?: string | null; finance_id: string | null;
  routing_stage: string | null; draft: Partial<Draft>; claimed: number; allowed: number; paid: number; outstanding: number; unused_advance: number;
  versions: { version: number; route_policy_id: string; submitted_at: string; snapshot: { title: string; lines?: Calculated[] } }[];
  final_allowances: { id: string; amount: number; adjustment_reason?: string | null }[];
  decisions: { action: string; at: string; version: number; reason: string | null; from_status?: string; to_status?: string; actor?: string }[];
  movements: Movement[]; files: ExpenseFile[];
};

type Grade = { id: string; name: string; grade: string | null };
type Workspace = { today: string; currency: string; records: ExpenseRecord[]; grade_directory: Grade[] | null;
  admin: boolean; can_finance: boolean; categories: ExpenseCategory[]; policy: Revision | null };
type ExpenseTab = 'claim' | 'travel' | 'entry' | 'review' | 'reports' | 'settings';
const viewLabels: Record<ExpenseTab,string> = { claim:'My claims',travel:'Travel Requests',entry:'Expense Entries',
  review:'Assigned reviews',reports:'Dashboard & Reports',settings:'Expense Settings' };
const statuses: Record<string,string> = { Returned:'Returned for Correction', 'Finance Review':'Accounts Verification' };
function displayStatus(record: ExpenseRecord) {
  if (record.status==='Submitted') return record.kind==='travel' ? 'Pending Manager Approval'
    : record.routing_stage==='senior' ? 'Senior Approval Pending' : 'Manager Approval Pending';
  return statuses[record.status] ?? record.status;
}
const visitShortcut = () => {
  const id = new URLSearchParams(window.location.search).get('visit');
  return id && /^[a-f0-9-]{36}$/i.test(id) ? id : '';
};
type ReceiptFiles = Record<number,File>;
type Command = (action: string, payload: Json, receipts?:ReceiptFiles) => Promise<boolean>;
const receiptAccept='application/pdf,image/*,.pdf';

async function expenseFileRequest(db:SupabaseClient<Database>,stage:string,method:'GET'|'POST',file?:File) {
  const {data}=await db.auth.getSession();
  if(!data.session)throw new Error('Sign in again before accessing attachments.');
  const endpoint=new URL('/functions/v1/private-files',import.meta.env.VITE_SUPABASE_URL);
  endpoint.searchParams.set('stage',stage);
  const response=await fetch(endpoint,{method,credentials:'omit',headers:{
    authorization:'Bearer '+data.session.access_token,apikey:import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    ...(file?{'content-type':attachmentMime(file.name)!}:{}),
  },body:file});
  if(!response.ok)throw new Error(response.status===409?'Select the original file for this attachment.':
    'The file service is unavailable or this attachment is outside your access.');
  return response;
}

const newDraft: Draft = { title: '', starts: '', ends: '', estimated: '', requested_advance: '', geography: '', travel_type: '', purpose: '',
  retrospective_reason: '', travel_id: '', lines: [] };
const blankLine: Line = { category: '', service_on: '', vendor: '', amount: '', mileage: '', days: '', geography: 'INDIA', travel_type: 'LOCAL',
  receipt_id: '', exception_reason: '' };
const finishStates = ['Approved for Payment', 'Partly Reimbursed', 'Reimbursed'];
const editableStates = ['Draft', 'Returned'];
const decimal = '(0|[1-9][0-9]{0,13})([.][0-9]{1,2})?';
const distance = '(0|[1-9][0-9]{0,8})([.][0-9]{1,3})?';
const code = '[A-Za-z][A-Za-z0-9_\\-]{0,30}';

export function Expenses({ db, organization, membership, quick }: { db: SupabaseClient<Database>; organization: string; membership: string; quick?: number }) {
  const rpc = db as ExpenseClient;
  const [workspace, setWorkspace] = useState<Workspace>();
  const [visit] = useState(visitShortcut);
  const [tab, setTab] = useState<ExpenseTab>(visit ? 'entry' : 'claim');
  const [active, setActive] = useState<string>();
  const [creating, setCreating] = useState(!!visit);
  const [search, setSearch] = useState('');
  const [grouping, setGrouping] = useState(false);
  const [reload, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const request = useRef<{ fingerprint: string; key: string } | null>(null);
  const pending = useRef(false);
  useEffect(() => {
    if (!quick) return;
    setTab('entry');setCreating(true);setGrouping(false);setActive(undefined);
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
        setWorkspace(response.data);
      } catch {
        if (current) setFailure('Travel and expenses are unavailable. Try refreshing.');
      }
    })();
    return () => { current = false; };
  }, [organization, rpc, reload]);

  async function command(action: string, data: Json, receipts:ReceiptFiles={}) {
    if (pending.current) return false;
    pending.current = true;
    setBusy(true);
    setFailure('');
    setMessage('');
    const fingerprint = JSON.stringify([organization, action, data]);
    if (request.current?.fingerprint !== fingerprint) request.current = { fingerprint, key: crypto.randomUUID() };
    try {
      const result = await rpc.rpc('run_expense_command', { p_org: organization, p_action: action, p_key: request.current.key, p_payload: data });
      if (result.error) {
        const friendly = ['22023', '40001', '42501'].includes(result.error.code);
        setFailure(friendly ? result.error.message : result.error.code === '23505' ? 'That payment reference or request key is already in use.' :
          'The change could not be confirmed. Try again or refresh.');
        if (result.error.code === '40001') refresh(value => value + 1);
        return false;
      }
      request.current = null;
      if (result.data?.id) setActive(result.data.id);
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
          if(edited.error)setFailure('Draft saved. Link the uploaded receipts in Edit draft.');
        }
        if(linked<Object.keys(receipts).length)setFailure('Draft saved. Some receipts need to be uploaded again under Private attachments.');
      }
      if (action==='group_claim') { setGrouping(false); setTab('claim'); }
      setCreating(false);
      setMessage(result.data?.status ? `Saved · ${result.data.status}` : 'Saved');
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
  const records = (workspace?.records.filter(record => tab === 'review' ? record.owner_id !== membership
    : tab==='entry' ? record.owner_id===membership && record.draft.entry_only
    : record.kind === tab && record.owner_id === membership && !record.draft.entry_only) ?? []).filter(record =>
      !search || [record.draft.title,record.owner_name,displayStatus(record)].some(text=>text?.toLowerCase().includes(search.toLowerCase().trim())));
  const editorContext: ExpenseFormContext = { db, organization };
  const selection = records.find(item => item.id === active);
  const trips = workspace?.records.filter(item => item.kind === 'travel' && item.owner_id === membership && ['Approved', 'Closed'].includes(item.status)) ?? [];
  const money = (amount: number) => new Intl.NumberFormat(undefined, { style: 'currency', currency: workspace?.currency ?? 'INR' }).format(amount);

  function openTab(value: typeof tab) {
    setTab(value);
    setSearch('');
    setGrouping(false);
    setActive(undefined);
    setCreating(false);
    setFailure('');
    setMessage('');
  }

  async function exportCsv(batch = false) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailure('');
    try {
      const response = await rpc.rpc('run_expense_command', {
        p_org: organization, p_action: 'export_csv', p_key: crypto.randomUUID(), p_payload: { batch },
      });
      if (response.error || !response.data?.rows) throw new Error();
      const rows = [['Claim ID', 'Version', 'Line ID', 'Employee', 'Claim', 'Status', 'Service date', 'Category',
        'Cost center', 'Line reference', 'Currency', 'Line claimed', 'Line allowed', 'Claim advances',
        'Claim reimbursed', 'Claim outstanding', 'Payment references']];
      const first = new Set<string>();
      for (const line of response.data.rows) {
        const printClaimTotals = !first.has(line.claim);
        rows.push([line.claim, String(line.version), line.line_id, line.employee ?? '', line.title, line.status, line.service_on,
          line.category, line.cost_center ?? '', line.line_reference ?? '', line.currency, line.claimed.toFixed(2), line.allowed.toFixed(2),
          printClaimTotals ? line.advance_applied.toFixed(2) : '', printClaimTotals ? line.reimbursed.toFixed(2) : '',
          printClaimTotals ? line.outstanding.toFixed(2) : '', printClaimTotals ? line.payment_references : '']);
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
      const csv = rows.map(row => row.map(value => '"' + (/^[\s\u0000-\u001f]*[=+@-]|^[\t\r\n]/.test(value) ? "'" : '') +
        value.replaceAll('"', '""') + '"').join(',')).join('\r\n');
      download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${batch?'expense-payment-batch':'expense-reconciliation'}-${workspace?.today}.csv`);
    } catch {
      setFailure('The finance export could not be created.');
    } finally {
      setBusy(false);
      pending.current = false;
    }
  }

  const isDirectory = tab==='claim'||tab==='entry'||tab==='travel'||tab==='review';
  const visibleTabs: ExpenseTab[] = ['claim','entry','travel','review','reports',...(workspace?.can_finance ? ['settings' as const] : [])];
  return <section className="lead-workspace avi-lead-console expense-workspace" aria-labelledby="expense-name">
    <header className="page-heading avi-lead-hero">
      <div><h1 id="expense-name">Travel &amp; expenses</h1><p className="muted">Log field expenses, request travel approval, and track reimbursements.</p></div>
      {isDirectory && tab!=='review' && <div className="lead-actions">
        {tab==='entry'&&<button className="secondary" type="button" disabled={!entries.length || busy} onClick={()=>{
          setGrouping(true);setCreating(false);setActive(undefined);
        }}>Group into a claim</button>}
        <button className="avi-primary avi-with-icon" disabled={busy || !workspace} onClick={()=>{
          setCreating(true);setGrouping(false);setActive(undefined);
        }}><AviIcon name="add"/>{tab==='travel'?'New travel request':tab==='entry'?'Log expense':'New claim'}</button>
      </div>}
    </header>
    <section className="avi-data-card" aria-label="Travel and expense views">
      <div className="avi-data-filters"><div className="settings-tabs">
        {visibleTabs.map(value=><button type="button" className="secondary" key={value} aria-pressed={tab===value}
          onClick={()=>openTab(value)}>{viewLabels[value]}</button>)}
      </div></div>
      {failure && <p role="alert" className="lead-feedback error">{failure} <button className="link" onClick={() => {
        setFailure(''); refresh(value => value + 1);
      }}>Refresh</button></p>}
      {message && <p role="status" className="lead-feedback">{message}</p>}
      {!workspace && !failure && <p className="lead-feedback" role="status">Loading travel and expenses…</p>}
      {workspace && isDirectory && <div className="avi-data-filters">
        <label className="avi-record-search"><AviIcon name="search"/><input type="search" aria-label="Search travel and expenses"
          placeholder="Search title, employee or status…" value={search} onChange={event=>setSearch(event.target.value)}/></label>
        {tab==='review'&&(workspace.can_finance||records.some(record=>record.finance_id===membership&&record.kind==='claim'))&&<div className="lead-actions">
          <button className="secondary" disabled={busy} onClick={()=>void exportCsv()}>Finance reconciliation CSV</button>
          <button className="secondary" disabled={busy} onClick={()=>void exportCsv(true)}>Export payment batch</button>
        </div>}
      </div>}
      {workspace?.can_finance&&tab==='review'&&<ExpenseZohoExport context={editorContext} today={workspace.today}/>}
      {workspace && isDirectory && !records.length && !creating && !grouping && <p className="lead-feedback">
        {tab==='review'?'No assigned reviews.':search?'No matching records.':'No records in this view.'}
      </p>}
      {!!records.length && isDirectory && <div className="avi-data-table table-scroll"><table className="lead-table">
        <thead><tr><th>Request / Claim</th><th>Employee</th><th>Status</th><th>Amount</th><th>Outstanding</th></tr></thead>
        <tbody>{records.map(record=><tr key={record.id}>
          <td><button className="link" aria-pressed={selection?.id===record.id} onClick={()=>{
            setActive(record.id);setCreating(false);setGrouping(false);setFailure('');setMessage('');
          }}>{record.draft.title}</button>{record.draft.frequency&&<small>{record.draft.frequency} · {record.draft.period}</small>}</td>
          <td>{record.owner_name}</td><td><span className="lead-badge" data-tone={record.status==='Rejected'?'lost':finishStates.includes(record.status)||record.status==='Approved'?'won':'active'}>{displayStatus(record)}</span>
            {tab==='entry'&&record.status==='Draft'&&(entryCounts.get(entrySignature(record))??0)>1&&<small className="lead-badge" data-tone="warm">Possible Duplicate</small>}</td>
          <td>{record.draft.entry_only&&record.version===0
            ? (record.draft.lines?.[0]?.amount ? (record.draft.lines[0].currency??'INR')+' '+record.draft.lines[0].amount : '—')
            : money(record.kind==='travel'&&record.status==='Draft'?Number(record.draft.estimated??0):record.claimed)}</td>
          <td>{!record.outstanding?'—':money(record.outstanding)}</td>
        </tr>)}</tbody>
      </table></div>}
      {workspace && tab==='reports' && <ExpenseAnalytics db={db} organization={organization} today={workspace.today} categories={workspace.categories} money={money}/>}
      {workspace && tab==='settings' && workspace.can_finance && <div className="expense-content">
        <h2>Expense Rules &amp; KM Rates</h2>
        <ExpenseGradeEditor staff={workspace.grade_directory??[]} busy={busy} save={command}/>
        <PolicyEditor key={workspace.policy?.id??'expense-policy'} section="expense" latest={workspace.policy} today={workspace.today} currency={workspace.currency}
          categories={workspace.categories} staff={(workspace.grade_directory??[]).map(member=>({membership_id:member.id,display_name:member.name,status:'Active'}))}
          db={db} organization={organization} refresh={()=>refresh(value=>value+1)}/>
      </div>}
      {workspace && grouping && tab==='entry' && <GroupEntries entries={entries} trips={trips} today={workspace.today}
        busy={busy} submit={data=>command('group_claim',data)}/>}
      {creating && workspace && (tab==='entry'||tab==='claim'||tab==='travel') && <div className="expense-content">
        <h2>{tab==='travel'?'New travel request':tab==='entry'?'Log expense':'New claim'}</h2>
        <DraftForm key={tab} kind={tab==='travel'?'travel':'claim'} single={tab==='entry'} today={workspace.today}
          categories={workspace.categories} context={editorContext} employees={workspace.admin?workspace.grade_directory??[]:[]} membership={membership}
          initial={tab!=='travel'?{lines:[{...blankLine,service_on:workspace.today,related:tab==='entry'&&visit?[visit]:[]}]}:undefined}
          trips={trips} files={[]} busy={busy} save={(data,receipts)=>command(tab==='travel'?'create_travel':tab==='entry'?'log_expense':'create_claim',data,receipts)}/>
      </div>}
      {selection && workspace && <ExpenseDetails key={`${selection.id}:${selection.revision}`} record={selection} member={membership}
        categories={workspace.categories} context={editorContext} trips={trips} today={workspace.today} busy={busy}
        command={command} money={money} db={db} organization={organization} refresh={()=>refresh(value=>value+1)}/>}
    </section>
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
      <label>Claim frequency<select value={frequency} onChange={event=>{setFrequency(event.target.value);setSelected([]);}}>
        <option>Weekly</option><option>Monthly</option>
      </select></label>
      <label>Date within the claim period<input required type="date" value={period} onChange={event=>{setPeriod(event.target.value);setSelected([]);}}/></label>
      <label>Related trip<select value={trip} onChange={event=>{setTrip(event.target.value);setSelected([]);}}>
        <option value="">No linked trip</option>{trips.map(value=><option key={value.id} value={value.id}>{value.draft.title}</option>)}
      </select></label>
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
      <label>Employee<select value={member} required onChange={event => {
        setMember(event.target.value); setGrade(staff.find(person => person.id === event.target.value)?.grade ?? '');
      }}>
        <option value="">Select an employee</option>
        {staff.map(person => <option value={person.id} key={person.id}>{person.name}</option>)}
      </select></label>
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
    {single && <label>Employee<select value={draft.employee||membership} disabled={!employees.length} onChange={event=>set('employee',event.target.value)}>
      <option value={membership}>Me</option>{employees.filter(person=>person.id!==membership).map(person=><option key={person.id} value={person.id}>{person.name}</option>)}
    </select></label>}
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
      <label>Related trip<select value={draft.travel_id ?? ''} onChange={event=>{
        const id=event.target.value;
        const trip=trips.find(item=>item.id===id);
        setDraft(old=>({...old,travel_id:id,lines:trip?old.lines.map(line=>({...line,
          geography:trip.draft.geography??line.geography,travel_type:trip.draft.travel_type??line.travel_type})):old.lines}));
      }}>
        <option value="">No linked travel</option>
        {trips.map(trip => <option value={trip.id} key={trip.id}>{trip.draft.title}</option>)}
      </select></label>
      <div>
        {draft.lines.map((line, index) => {
          const category=categories.find(item=>item.code===line.category);
          const calculation=category?.calculation??'actual';
          return <fieldset className="expense-step panel" key={line.id??index}>
          <legend>Expense line {index + 1}</legend>
          <div className="policy-fields">
          <label>Expense category<select value={line.category??''} onChange={event=>changeLine(index,'category',event.target.value)} required>
            <option value="">Choose expense category</option>
            {categories.filter(item=>item.active||item.code===line.category).map(item=><option key={item.code} value={item.code}>{item.label}</option>)}
            {line.category&&!category&&<option value={line.category}>{line.category}</option>}
          </select></label>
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
            <label>Currency<select value={line.currency??'INR'} onChange={event=>changeLine(index,'currency',event.target.value)}>
              {['INR','AED','USD','EUR','GBP','SGD'].map(value=><option key={value}>{value}</option>)}
            </select></label>
            <label>Actual amount<input inputMode="decimal" pattern={decimal} value={line.amount ?? ''} required onChange={event=>changeLine(index,'amount',event.target.value)}/></label>
            {line.currency&&line.currency!=='INR'&&<label>INR per {line.currency}<input type="number" min="0.000001" max="999999.999999"
              step="0.000001" value={line.fx_rate??''} required onChange={event=>changeLine(index,'fx_rate',event.target.value)}/></label>}
          </>}
          {calculation==='mileage'&&<>
            <label>Vehicle type<select value={line.vehicle??''} required onChange={event=>changeLine(index,'vehicle',event.target.value)}>
              <option value="">Choose vehicle</option><option value="TWO_WHEELER">Two-Wheeler</option><option value="FOUR_WHEELER">Four-Wheeler</option>
            </select></label>
            <label>Actual business distance (km)<input inputMode="decimal" pattern={distance} value={line.mileage ?? ''} required
              onChange={event=>changeLine(index,'mileage',event.target.value)}/></label>
          </>}
          {calculation==='daily'&&<label>Day fraction for allowance<select required value={line.days ?? ''} onChange={event=>changeLine(index,'days',event.target.value)}>
            <option value="">Choose day fraction</option><option value="0.5">Half day</option><option value="1">Full day</option>
          </select></label>}
          <label>Receipt attachment<select value={line.receipt_id ?? ''} onChange={event => changeLine(index, 'receipt_id', event.target.value)}>
            <option value="">Select after uploading</option>
            {files.filter(file => file.purpose === 'receipt' && file.status === 'Available').map(file => <option value={file.id} key={file.id}>{file.name}</option>)}
          </select></label>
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

function ExpenseDetails({ record, member, trips, today, busy, command, money, db, organization, refresh, categories, context }: {
  record: ExpenseRecord; member: string; trips: ExpenseRecord[]; today: string; busy: boolean;
  categories: ExpenseCategory[]; context: ExpenseFormContext; command: Command; money: (amount: number) => string; db: SupabaseClient<Database>; organization: string; refresh: () => void;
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
  const [allowances, setAllowances] = useState(lines.map(line => String(line.allowed)));
  const exception = lines.some(line => line.exception_requested);
  const final = isClaim && finishStates.includes(record.status);
  const canReview = assigned && ['Submitted', 'Manager Approved', 'Finance Review'].includes(record.status);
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
    {owner && record.status === 'Pending Routing' && <p>An independent reviewer is needed. Retry routing after the administrator updates the approval settings.</p>}
    {!!lines.length && <table>
      <caption>Submitted expense lines</caption>
      <thead><tr><th scope="col">Category</th><th scope="col">Service date</th><th scope="col">Claimed</th>
        <th scope="col">Policy allowance</th>{!!record.final_allowances.length && <th scope="col">Finance allowance</th>}
        <th scope="col">Review notes</th></tr></thead>
      <tbody>{lines.map((line, index) => <tr key={index}>
        <td>{line.category}{line.vendor && ' · ' + line.vendor}</td><td>{line.service_on}</td>
        <td>{money(line.claimed)}</td><td>{money(line.allowed)}</td>
        {!!record.final_allowances.length && <td>{money(record.final_allowances.find(decision => decision.id === line.id)?.amount ?? 0)}</td>}<td>
          {line.possible_duplicate && <div>Possible Duplicate</div>}
          {line.over_policy_limit && <div>Above category limit</div>}
          {line.exception_requested && <div>Receipt exception requested · {line.exception_reason}</div>}
          {record.final_allowances.find(decision=>decision.id===line.id)?.adjustment_reason&&<div>{record.final_allowances.find(decision=>decision.id===line.id)?.adjustment_reason}</div>}
        </td>
      </tr>)}</tbody>
    </table>}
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
    {owner && (['Pending Routing','Submitted','Manager Approved','Finance Review'].includes(record.status)
      || !isClaim && record.status === 'Approved' && !record.finance_id && Number(record.draft.requested_advance) > 0) && <button className="secondary"
      disabled={busy} onClick={() => void run('reroute')}>Retry approval routing</button>}
    {owner && record.kind === 'travel' && record.status === 'Approved' && (record.draft.ends ?? '') <= today && <button
      disabled={busy} onClick={() => void run('close')}>Close travel request</button>}
    {(canReview || canCancel) && <label>Reason for returning, rejecting, cancelling or reducing a claim
      <textarea value={reason} maxLength={500} onChange={event => setReason(event.target.value)} />
    </label>}
    {canCancel && <button className="secondary" disabled={busy || !reason.trim()} onClick={() => void run('cancel', { reason })}>Cancel request</button>}
    {canReview && <>
      <button className="secondary" disabled={busy || !reason.trim()} onClick={() => void run('return', { reason })}>Return for changes</button>
      <button className="secondary" disabled={busy || !reason.trim()} onClick={() => void run('reject', { reason })}>Reject</button>
    </>}
    {assigned && record.status === 'Submitted' && <>
      {exception && <label><input type="checkbox" checked={confirm} onChange={event => setConfirm(event.target.checked)} />Approve the stated receipt exceptions</label>}
      <button disabled={busy || exception && !confirm} onClick={() => void run('approve', { confirm_exceptions: confirm })}>
        {isClaim ? record.routing_stage==='senior'?'Approve as senior reviewer':'Approve claim' : 'Approve travel'}
      </button>
    </>}
    {finance && record.status === 'Manager Approved' && <button disabled={busy} onClick={() => void run('start_finance')}>Begin finance review</button>}
    {finance && record.status === 'Finance Review' && <form onSubmit={event => {
      event.preventDefault(); void run('finance_approve', { allowances, reason });
    }}>
      {lines.map((line, index) => <label key={index}>Line {index + 1} · {line.category} allowance
        <input required inputMode="decimal" pattern={decimal} value={allowances[index]} onChange={event =>
          setAllowances(previous => previous.map((value, i) => i === index ? event.target.value : value))} />
      </label>)}
      <button disabled={busy}>Approve final amounts</button>
    </form>}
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
    <label>Action<select value={action} onChange={event => setAction(event.target.value)}>
      {travel && record.status === 'Approved' && <option value="issue_advance">Record issued advance</option>}
      {travel && record.unused_advance > 0 && <option value="return_advance">Record returned advance balance</option>}
      {!travel && record.outstanding > 0 && <option value="reimburse">Reimbursement</option>}
      {!travel && record.outstanding > 0 && record.unused_advance > 0 && <option value="advance">Apply available travel advance</option>}
      {!travel && !!reversible.length && <option value="reverse">Reverse a payment</option>}
    </select></label>
    {action === 'reverse' ? <>
      <label>Original movement<select name="movement" required>
        <option value="">Select a payment</option>
        {reversible.map(item => <option value={item.id} key={item.id}>{item.reference} · {item.payment_date}</option>)}
      </select></label>
      <label>Reversal reason<textarea name="reason" maxLength={500} required /></label>
    </> : <label>Amount<input name="amount" required pattern={decimal} inputMode="decimal" /></label>}
    {action==='reimburse'&&<label>Payment mode<select name="payment_mode" required>
      <option value="">Choose payment mode</option><option>NEFT</option><option>RTGS</option><option>UPI</option><option>Payroll</option>
    </select></label>}
    <label>Payment date<input type="date" name="payment_date" defaultValue={today} max={today} required /></label>
    <label>Payment reference<input name="reference" required maxLength={120} /></label>
    <label>Payment attachment<select name="evidence" required>
      <option value="">Select an attachment</option>
      {proofs.map(file => <option value={file.id} key={file.id}>{file.name}</option>)}
    </select></label>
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
