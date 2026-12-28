import { MobileSheet, type QuickLaunch } from './MobileNavigation';
import { captureActions, PhoneContacts, QRScanner, type LeadCaptureAction } from './LeadCaptureDialog';
import { normalizeCardPhone } from './cardText';
import type { CardFields } from './visitingCardModel';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '../../../packages/domain/database.types';
import { AviIcon } from './AviIcon';
import {downloadFile,downloadWorkbook} from './spreadsheets';
import { LeadImport } from './LeadImport';
import { IndiaMartLeadImport } from './IndiaMartLeadImport';
import { LeadDialog, LeadEditor } from './LeadEditor';
import { VisitingCardScanner } from './VisitingCardScanner';
import { LeadDetailView, StageChange } from './LeadDetailView';
import { LeadSettings } from './LeadSettings';
import { commandError, compactLeadValue, dateTime, label, money, priorities, readFields, readTime, type LeadConsoleMetrics, type LeadDetail, type LeadRow, type Workspace } from './leadModel';

const views: [string,string][] = [
  ['all','All Leads'], ['mine','My Leads'], ['hot_tenders','Hot Tenders'], ['needs_follow_up','Needs Follow-up'], ['demo_week','Demos This Week'], ['team','Team Leads'], ['unassigned','Unassigned Leads'], ['new','New Leads'],
  ['hot','Hot Leads'], ['active','Active Leads'], ['overdue','Overdue Follow-ups'], ['inactive','Inactive Leads'], ['won','Won Leads'],
  ['lost','Lost Leads'], ['escalated','Response Escalations'],
];
type Display = 'table' | 'kanban' | 'split';
type Filters = { view:string; source:string; stage:string; priority:string; owner:string; territory:string; city:string; product_category:string; sort:string; mode:Display };
type SavedView = { id:string; name:string; filters:Filters };
type ViewPreferences = { saved:SavedView[]; pinned:string };
type QuickAction = 'edit' | 'call' | 'stage' | 'demo';
const baseFilters: Filters = { view:'all',source:'',stage:'',priority:'',owner:'',territory:'',city:'',product_category:'',sort:'newest',mode:'table' };
function getPreferences(key:string):ViewPreferences {
  try {
    const stored=JSON.parse(localStorage.getItem(key) ?? 'null') as ViewPreferences | null;
    if(stored && Array.isArray(stored.saved) && typeof stored.pinned==='string') {
      const saved=stored.saved.filter(item=>item && typeof item.id==='string' && typeof item.name==='string'
        && item.filters && ['table','kanban','split'].includes(item.filters.mode))
        .map(item=>({...item,filters:{...baseFilters,...item.filters}}))
        .filter(item=>Object.keys(baseFilters).every(field=>typeof item.filters[field as keyof Filters]==='string'));
      return {saved,pinned:stored.pinned};
    }
  } catch { /* Unavailable browser preferences do not prevent using Leads. */ }
  return {saved:[],pinned:''};
}

type ExportFormat = 'csv' | 'excel';

async function downloadReport(records: LeadRow[], format: ExportFormat, workspace: Workspace) {
  const columns = ['Lead number','Hospital or organisation','City','State','Source','Contact person','Designation','Mobile','Email','Products','Salesperson',
    'Territory','Expected value (INR)','Stage','Priority','Received','Follow-up','First response overdue'];
  const rows = [columns,...records.map(row => [row.number,row.customer,row.city,row.state,label(workspace,'source',row.source),row.contact,row.designation,
    row.mobile,row.email,row.products,row.owner_name,row.territory_name,row.value,label(workspace,'stage',row.stage),row.priority,
    row.received_at,row.follow_up,row.first_response_overdue?'Yes':'No'])];
  const csv = (value: string | null) => {
    const text = value ?? '';
    return '"' + (/^[\x00-\x20]*[=+\-@]|^[\t\r\n]/.test(text) ? "'" : '') + text.replaceAll('"','""') + '"';
  };
  if (format==='excel') await downloadWorkbook(rows,'Leads','salesconnect-leads.xlsx');
  else downloadFile('\uFEFF'+rows.map(row=>row.map(csv).join(',')).join('\r\n'),'text/csv;charset=utf-8','salesconnect-leads.csv');
}

function LeadImportOptions({listing,db,organization,csv,indiaMart,onSaved}:{
  db:SupabaseClient<Database>;organization:string;listing?:Workspace;csv:boolean;indiaMart:boolean;onSaved:()=>void;
}) {
  const [format,setFormat]=useState<'standard'|'indiamart'>(csv?'standard':'indiamart');
  const useIndiaMart=indiaMart&&(!csv||format==='indiamart');
  return <>
    {csv&&indiaMart&&<label>Import template<select value={format}
      onChange={event=>setFormat(event.target.value==='indiamart'?'indiamart':'standard')}>
      <option value="standard">Standard Leads</option>
      <option value="indiamart">IndiaMART inquiries</option>
    </select></label>}
    <div hidden={useIndiaMart}>{csv&&<LeadImport
      sources={listing?.catalog.filter(item=>item.kind==='source'&&item.active).map(item=>item.code)??[]}
      staff={listing?.can_manage?listing.staff:undefined}
      stages={listing?.can_manage?listing.catalog.filter(item=>item.kind==='stage'&&item.active):[]}
      lossReasons={listing?.can_manage?listing.catalog.filter(item=>item.kind==='loss'&&item.active):[]}
      db={db} organization={organization} onSaved={onSaved}/>}</div>
    <div hidden={!useIndiaMart}>{indiaMart&&<IndiaMartLeadImport db={db} organization={organization} onSaved={onSaved}/>}</div>
  </>;
}

export function LeadWorkspace({ db, organization, membership, isAdmin, canEditOwn, metrics, metricsError, refreshMetrics, notificationsOpen, closeNotifications, initialName, initialView, quick: quickLaunch, search, setSearch, clearSearch, logVisit, scheduleVisit }: {
  db: SupabaseClient<Database>; organization: string; membership:string; isAdmin:boolean; canEditOwn:boolean; metrics?:LeadConsoleMetrics; metricsError:boolean; refreshMetrics:()=>void;
  notificationsOpen:boolean; closeNotifications:()=>void; initialName: string; initialView: string; quick?: QuickLaunch; search: string; setSearch:(value:string)=>void; scheduleVisit?:(lead:NonNullable<QuickLaunch['lead']>)=>void; clearSearch:()=>void; logVisit?:(lead:NonNullable<QuickLaunch['lead']>)=>void;
}) {
  const preferenceKey=`avi-lead-views:${organization}:${membership}`;
  const [preferences,setPreferences]=useState(()=>getPreferences(preferenceKey));
  const pinned=preferences.saved.find(item=>item.id===preferences.pinned);
  const usePinned=initialView==='all'&&!initialName;
  const initialFilters=usePinned?pinned?.filters:undefined;
  const [activeSaved,setActiveSaved]=useState(usePinned?pinned?.id ?? '':'');
  const directLead=/^[0-9a-f-]{36}$/i.test(initialName)?initialName:undefined;
  const [mobile,setMobile]=useState(()=>!window.matchMedia('(min-width: 768px)').matches);
  const [mobileSheet,setMobileSheet]=useState<'filters'|'create'>();
  useEffect(()=>{
    const breakpoint=window.matchMedia('(min-width: 768px)');
    const resize=()=>{setMobile(!breakpoint.matches);setPage(0);if(breakpoint.matches)setMobileSheet(undefined);};
    breakpoint.addEventListener('change',resize);
    return ()=>breakpoint.removeEventListener('change',resize);
  },[]);
  const [view, setView]=useState(initialFilters?.view ?? initialView);
  const [source,setSource]=useState(initialFilters?.source ?? '');
  const [stage,setStage]=useState(initialFilters?.stage ?? '');
  const [priority,setPriority]=useState(initialFilters?.priority ?? '');
  const [territory,setTerritory]=useState(initialFilters?.territory ?? '');
  const [city,setCity]=useState(initialFilters?.city ?? '');
  const [productCategory,setProductCategory]=useState(initialFilters?.product_category ?? '');
  const [owner,setOwner]=useState(initialFilters?.owner ?? '');
  const [sort,setSort]=useState(initialFilters?.sort ?? 'newest');
  const [mode,setMode]=useState<Display>(initialFilters?.mode ?? 'table');
  const [filtersOpen,setFiltersOpen]=useState(false);
  const [stageChoice,setStageChoice]=useState('');
  const [startCall,setStartCall]=useState(false);
  const [startProduct,setStartProduct]=useState(false);
  const [movingCard,setMovingCard]=useState(false);
  const [page,setPage]=useState(0);
  const [selected,setSelected]=useState<Pick<LeadRow,'id'|'version'>[]>([]);
  const [listing,setListing]=useState<Workspace>();
  const appliedQuery=useRef('');
  const [detail,setDetail]=useState<LeadDetail>();
  const [leadId,openLead]=useState<string|undefined>(directLead);
  const [tab,setTab]=useState('Overview');
  const createMenu = useRef<HTMLDetailsElement>(null);
  const [deleteTarget,setDeleteTarget]=useState<{id:string;name:string}>();
  const [dialog,setDialog]=useState<'create'|'scan'|'qr'|'contacts'|'edit'|'stage'|'assignment'|'archive'|'save-view'|'import'|'demo'>();
  const [capture,setCapture]=useState<{fields:CardFields;source:'qr_code_scan'|'phone_contacts';message:string}>();
  const [settingsOpen,setSettingsOpen]=useState(false);
  const fileMenu=useRef<HTMLDetailsElement>(null);
  const viewsMenu=useRef<HTMLDetailsElement>(null);
  const [notificationError,setNotificationError]=useState('');
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [listError,setListError]=useState('');
  const [detailError,setDetailError]=useState('');
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [revision,refresh]=useState(0);
  const retries=useRef(new Map<string,string>());
  const pending=useRef(false);
  const display=mobile?'table':mode;
  const pageSize=display==='kanban'?100:25;
  const previousSearch=useRef(search);
  useEffect(()=>{
    if(previousSearch.current===search)return;
    previousSearch.current=search;
    setPage(0);setSelected([]);openLead(undefined);
  },[search]);
  const filters={view,source,stage,priority,owner,territory,city,product_category:productCategory,sort,mode};
  const query={search:search.trim(),...filters,mode:display,offset:page*pageSize};
  const queryKey=JSON.stringify(query);
  const appending=mobile&&page>0&&appliedQuery.current===JSON.stringify({...query,offset:(page-1)*pageSize});

  useEffect(() => {
    const controller=new AbortController();
    let current=true;
    setLoading(true);
    setListError('');
    const fail=()=>{window.clearTimeout(deadline);if(current){setListError('Unable to load leads.');setLoading(false);}};
    const timer=window.setTimeout(async()=>{
      try {
        const query=JSON.parse(queryKey);
        // Re-read accumulated pages on invalidation so edits and removals also update earlier cards.
        const append=mobile&&page>0&&appliedQuery.current===JSON.stringify({...query,offset:(page-1)*pageSize});
        const rows:Workspace['rows']=[];
        for(let index=mobile&&!append?0:page;index<=page;index++){
          const result=await db.rpc('read_lead_management',{p_org:organization,p_query:{...query,offset:index*pageSize}})
            .abortSignal(controller.signal);
          if(!current||controller.signal.aborted)return;
          const data=result.data as unknown as Workspace|null;
          if(result.error||!Array.isArray(data?.rows)){fail();return;}
          rows.push(...data.rows);
          if(index<page&&rows.length<data.total)continue;
          window.clearTimeout(deadline);
          appliedQuery.current=queryKey;
          setListing(previous=>{
            const combined=append&&previous?[...previous.rows,...rows]:rows;
            return {...data,rows:Array.from(new Map(combined.map(row=>[row.id,row])).values())};
          });
          setLoading(false);
          break;
        }
      } catch {fail();}
    },120);
    const deadline=window.setTimeout(()=>{controller.abort();fail();},12000);
    return ()=>{current=false;controller.abort();window.clearTimeout(timer);window.clearTimeout(deadline);};
  },[db,organization,queryKey,revision,mobile,page,pageSize]);

  useEffect(() => {
    if(!leadId)return;
    const controller=new AbortController();
    let current=true;
    setDetailError('');
    const fail=()=>{window.clearTimeout(deadline);if(current)setDetailError('Unable to load this lead.');};
    const deadline=window.setTimeout(()=>{controller.abort();fail();},12000);
    void db.rpc('read_lead_management',{p_org:organization,p_id:leadId}).abortSignal(controller.signal).then(result=>{
      if(!current||controller.signal.aborted)return;
      window.clearTimeout(deadline);
      if(result.error?.code==='PT404'||result.error?.code==='42501'){
        setDetailError('You do not have permission to view this lead, or it is no longer available.');
      }else if(result.error||!result.data){fail();}
      else setDetail(result.data as unknown as LeadDetail);
    },fail);
    return ()=>{current=false;controller.abort();window.clearTimeout(deadline);};
  },[db,organization,leadId,revision]);

  useEffect(() => {
    const interval=window.setInterval(() => { if (!pending.current && !document.hidden) refresh(value=>value+1); },60000);
    return () => window.clearInterval(interval);
  },[]);
  function open(id: string, destination='Overview') {
    if(leadId!==id) {setDetail(undefined);setDetailError('');openLead(id);}
    else if(detailError) refresh(value=>value+1);
    setStartCall(false);setTab(destination);setError('');setMessage('');closeNotifications();
  }
  function clearInFlight() { setStartProduct(false); if(movingCard) openLead(undefined);setMovingCard(false);setDialog(undefined);setError(''); }
  function filter<T extends string>(set: (next:T) => void, next:T) { set(next);setPage(0);setSelected([]);setActiveSaved('');if(!mobile&&mode==='split')openLead(undefined); }
  function applyFilters(next:Filters) {
    setView(next.view);setSource(next.source);setStage(next.stage);setPriority(next.priority);
    setOwner(next.owner);setTerritory(next.territory);setCity(next.city);setProductCategory(next.product_category);setSort(next.sort);setMode(next.mode);
    setPage(0);setSelected([]);
  }
  function chooseView(id:string) {
    const saved=preferences.saved.find(item=>item.id===id);
    applyFilters(saved?.filters ?? {...baseFilters,mode,view:id});
    clearSearch();setActiveSaved(saved?.id ?? '');openLead(undefined);if(viewsMenu.current) viewsMenu.current.open=false;
  }
  function savePreferences(next:ViewPreferences) {
    try {
      localStorage.setItem(preferenceKey,JSON.stringify(next));
      setPreferences(next);
      return true;
    } catch {
      setError('This browser could not save your lead view.');
      return false;
    }
  }
  function saveView(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name=readFields(event.currentTarget).name;
    if(!name) return;
    if(preferences.saved.some(item=>item.name.toLowerCase()===name.toLowerCase())) {
      setError('Choose a different name for this view.');return;
    }
    const item={id:crypto.randomUUID(),name,filters};
    if(savePreferences({...preferences,saved:[...preferences.saved,item]})) {
      setActiveSaved(item.id);setDialog(undefined);announce('Lead view saved on this browser.');
    }
  }
  function changeStage(code='') { setStageChoice(code);setDialog('stage');setError(''); }
  function quick(row:LeadRow,action:QuickAction,code='') {
    open(row.id,action==='call'?'Activity Timeline':'Overview');
    if(action==='edit') {setStartProduct(false);setDialog('edit');}
    if(action==='demo') {setMovingCard(true);setDialog('demo');}
    if(action==='call') setStartCall(true);
    if(action==='stage') {setMovingCard(mode==='kanban');changeStage(code);}
  }
  function askDelete(row:LeadRow) {
    setError('');setDeleteTarget({id:row.id,name:row.customer});setDialog('archive');
  }
  function toggle(row: LeadRow) {
    setSelected(previous=>previous.some(item=>item.id===row.id)?previous.filter(item=>item.id!==row.id):[...previous,row]);
  }
  function announce(text: string) { setError('');setMessage(text); }
  async function command(action: string,input: Json) {
    const request=JSON.stringify([action,input]);
    const key=retries.current.get(request) ?? crypto.randomUUID();
    retries.current.set(request,key);
    const {data,error}=await db.rpc('command_lead_management',{p_org:organization,p_action:action,p_key:key,p_input:input});
    if (error) throw new Error(commandError(error));
    retries.current.delete(request);
    return data;
  }
  async function mutate(action: string,input: Json) {
    if (action==='refresh') { refresh(value=>value+1); return true; }
    if (pending.current) return false;
    pending.current=true;setBusy(true);setError('');setMessage('');
    try {
      await command(action,input);
      refresh(value=>value+1);
      announce(action==='merge'?'Duplicate merged. Original inquiry and activity preserved.':action==='assign'?'Lead assignment saved.':'Saved.');
      return true;
    } catch (failure) {
      setError(failure instanceof Error?failure.message:commandError(null));return false;
    } finally { pending.current=false;setBusy(false); }
  }
  async function saveEditor(input: Json) {
    if (pending.current || !input || typeof input!=='object' || Array.isArray(input)) return;
    const action=dialog==='create'?'create':'edit';
    pending.current=true;setBusy(true);setError('');setMessage('');
    try {
      const {open_documents:openDocuments,...record}=input;
      const result=await command(action,record) as {id:string;number:string};
      setDialog(undefined);refresh(value=>value+1);
      if (action==='create') open(result.id,openDocuments?'Documents':'Overview');
      else if (openDocuments) setTab('Documents');
      announce(`${result.number} saved.`);
    } catch (failure) { setError(failure instanceof Error?failure.message:commandError(null)); }
    finally { pending.current=false;setBusy(false); }
  }
  async function mark(notice: Workspace['notifications'][number]) {
    setNotificationError('');
    if (!notice.read_at) {
      try { await command('read_notice',{id:notice.id});refresh(value=>value+1); }
      catch { setNotificationError('Unable to mark the notification as read.'); }
    }
    if (notice.message.includes('allocated')) open(notice.lead_id);
  }
  async function exportRows(format: ExportFormat) {
    if (pending.current || !listing || appliedQuery.current!==queryKey) return;
    pending.current=true;setBusy(true);setError('');setMessage('');
    try {
      const result=await command('export',{query:{...query,offset:0},format}) as {rows:LeadRow[];total:number};
      if (result.rows.length<result.total) throw new Error('Apply additional filters to export up to 5,000 leads.');
      await downloadReport(result.rows,format,listing);
      announce(`${result.rows.length} lead records exported.`);
    } catch (failure) { setError(failure instanceof Error?failure.message:commandError(null)); }
    finally { pending.current=false;setBusy(false); }
  }
  function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input=readFields(event.currentTarget);
    void mutate('assign',{reason:input.reason,member:input.owner==='territory'?'':input.owner,
      routing:input.owner==='territory'?'territory':'manual',rows:selected.map(({id,version})=>({id,version}))})
      .then(success=>{ if (success) {setDialog(undefined);setSelected([]);} });
  }

  useEffect(()=>{if(revision>0)refreshMetrics();},[revision,refreshMetrics]);
  const openedQuick = useRef<number>(0);
  function chooseCapture(action:LeadCaptureAction) {
    if(createMenu.current)createMenu.current.open=false;
    setMobileSheet(undefined);setCapture(undefined);setError('');
    setDialog(action==='manual'?'create':action);
  }
  useEffect(() => {
    if (!quickLaunch || !listing?.can_create || openedQuick.current === quickLaunch.id) return;
    const action=quickLaunch.action;
    if (action !== 'manual' && action !== 'scan' && action !== 'qr' && action !== 'contacts') return;
    openedQuick.current = quickLaunch.id;
    chooseCapture(action);
  }, [quickLaunch, listing?.can_create]);
  const canImportCsv=Boolean(listing?.can_create&&listing.catalog.some(item=>item.kind==='source'&&item.code==='csv'&&item.active));
  const canImportIndiaMart=Boolean(isAdmin&&listing?.can_create&&listing.can_manage
    &&listing.catalog.some(item=>item.kind==='source'&&item.code==='indiamart'&&item.active));
  const canImport=canImportCsv||canImportIndiaMart;
  const mainViews: [string,string][] = mobile ? views.filter(([code])=>['all','mine','hot_tenders'].includes(code)) :
    [['all','All Leads'],['mine','My Leads'],['hot_tenders','Hot Tenders'],['needs_follow_up','Needs Follow-up']];
  const currentView=views.find(([code])=>code===view)?.[1]??'Lead views';
  async function scheduleDemo(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!activeDetail||pending.current) return;
    const fields=readFields(event.currentTarget);
    const payload={p_org:organization,p_id:activeDetail.data.id,p_version:activeDetail.data.row_version,
      p_due:readTime(fields.when),p_note:fields.note};
    const request=JSON.stringify(['schedule_demo',payload]);
    const key=retries.current.get(request)??crypto.randomUUID();
    retries.current.set(request,key);pending.current=true;setBusy(true);setError('');
    try {
      const result=await db.rpc('schedule_lead_demo',{...payload,p_key:key});
      if(result.error) throw new Error(commandError(result.error));
      retries.current.delete(request);clearInFlight();refresh(value=>value+1);announce('Demo or trial scheduled.');
    } catch(failure) {setError(failure instanceof Error?failure.message:commandError(null));}
    finally {pending.current=false;setBusy(false);}
  }
  const activeDetail=detail?.data.id===leadId?detail:undefined;
  const selectedView=preferences.saved.find(item=>item.id===activeSaved);
  const editable=(row:LeadRow)=>Boolean(listing?.can_manage||(canEditOwn&&row.owner===membership));
  const detailProblem=detailError || (!listing ? listError : '');
  const detailPane=leadId ? detailProblem ? <p role="alert">{detailProblem} <button className="link" onClick={()=>refresh(value=>value+1)}>Retry</button> <button className="link" onClick={()=>openLead(undefined)}>Back to leads</button></p>
    : listing && activeDetail ? <LeadDetailView key={activeDetail.data.id} db={db} organization={organization} lead={activeDetail}
      workspace={listing} tab={tab} setTab={setTab} back={()=>{openLead(undefined);setError('');setMessage('');}}
      edit={addProduct=>{setStartProduct(Boolean(addProduct));setDialog('edit');setError('');}} changeStage={changeStage} mutate={mutate} busy={busy} error={error} startCall={startCall} desktop={!mobile}
      scheduleVisit={scheduleVisit?()=>scheduleVisit({id:activeDetail.data.id,name:activeDetail.data.prospect_name,number:activeDetail.number,account:activeDetail.data.account_id}):undefined}
      reassign={listing.can_manage?()=>{setSelected([{id:activeDetail.data.id,version:activeDetail.data.row_version}]);setDialog('assignment');}:undefined}
      archive={isAdmin?()=>{setDeleteTarget({id:activeDetail.data.id,name:activeDetail.data.prospect_name});setDialog('archive');}:undefined} />
    : <p role="status">Loading lead…</p> : null;
  const files=(canImport||listing?.can_export)&&<details className="avi-action-menu" ref={fileMenu}>
    <summary>Import / Export <AviIcon name="chevron" size={13}/></summary>
    <div>
      {canImport&&<button className="secondary" type="button" onClick={()=>{
        if(fileMenu.current)fileMenu.current.open=false;
        setMobileSheet(undefined);setDialog('import');
      }}>Import leads from CSV or Excel</button>}
      {listing?.can_export&&(['csv','excel'] as const).map(format=><button key={format} type="button" className="secondary"
        disabled={busy||loading||!!listError||appliedQuery.current!==queryKey} onClick={()=>{
          if(fileMenu.current)fileMenu.current.open=false;
          setMobileSheet(undefined);void exportRows(format);
        }}>{format==='csv'?'Export CSV':'Export Excel'}</button>)}
    </div>
  </details>;
  const captureButtons=captureActions.map(([action,title,icon])=>
    <button className="secondary avi-with-icon" key={action} type="button" onClick={()=>chooseCapture(action)}>
      <AviIcon name={icon} size={19}/>{title}
    </button>);
  const settings=listing?.can_settings&&<button className="secondary avi-with-icon" type="button" aria-expanded={settingsOpen}
    onClick={()=>{setMobileSheet(undefined);setSettingsOpen(!settingsOpen);setError('');}}><AviIcon name="gear"/>Lead Settings</button>;
  const saveViewButton=<button className="secondary avi-with-icon" type="button" disabled={preferences.saved.length>=20}
    onClick={()=>{if(viewsMenu.current)viewsMenu.current.open=false;setMobileSheet(undefined);setError('');setDialog('save-view');}}><AviIcon name="add" size={14}/>Save View</button>;
  const viewTabs=<>{mainViews.map(([key,title])=><button className="secondary" type="button" key={key}
    aria-current={!activeSaved&&view===key?'page':undefined} onClick={()=>chooseView(key)}>{mobile&&key==='all'?'All':title}</button>)}</>;
  const moreViews=<details className="avi-action-menu" ref={viewsMenu}>
    <summary>{selectedView?.name??(mainViews.some(([key])=>view===key)?'More Views':currentView)} <AviIcon name="chevron" size={13}/></summary>
    <div>
      {views.filter(([key])=>!mainViews.some(([id])=>id===key)).map(([key,title])=><button className="secondary" key={key} type="button"
        aria-current={!activeSaved&&view===key?'page':undefined} onClick={()=>chooseView(key)}>{title}</button>)}
      {!mobile&&<button className="secondary" type="button" aria-pressed={mode==='split'}
        onClick={()=>{filter(setMode,'split');openLead(undefined);if(viewsMenu.current)viewsMenu.current.open=false;}}>Split</button>}
      {!mobile&&saveViewButton}
      {preferences.saved.map(item=><button className="secondary" key={item.id} type="button"
        aria-current={activeSaved===item.id?'page':undefined} onClick={()=>chooseView(item.id)}>{item.name}</button>)}
      {selectedView&&<><button className="secondary" type="button" onClick={()=>savePreferences({...preferences,pinned:
        preferences.pinned===selectedView.id?'':selectedView.id})}>{preferences.pinned===selectedView.id?'Unpin Default':'Pin as Default'}</button>
      <button className="secondary" type="button" onClick={()=>{
        if(savePreferences({saved:preferences.saved.filter(item=>item.id!==selectedView.id),
          pinned:preferences.pinned===selectedView.id?'':preferences.pinned}))setActiveSaved('');
      }}>Remove Saved View</button></>}
    </div>
  </details>;
  const presentation=<div className="avi-segment" aria-label={mobile?'Desktop lead presentation':'Lead presentation'}>
    {([['table','Table','table'],['kanban','Kanban','kanban'],['split','Split','split']] as const).filter(([value])=>mobile||value!=='split').map(([value,title,icon])=>
      <button key={value} type="button" className="secondary avi-with-icon" aria-pressed={mode===value}
        onClick={()=>{if(mobile)setMode(value);else{filter(setMode,value);openLead(undefined);}}}><AviIcon name={icon} size={14}/>{title}</button>)}
  </div>;
  const primaryFilters=<>
    <FilterPill label="Stage" value={stage} change={value=>filter(setStage,value)}
      options={(listing?.catalog??[]).filter(item=>item.kind==='stage').map(item=>[item.code,item.label])}/>
    <FilterPill label="Product Category" value={productCategory} change={value=>filter(setProductCategory,value)}
      options={(metrics?.categories??[]).map(item=>[item,item])}/>
    <FilterPill label="Region / City" value={territory?'territory:'+territory:city?'city:'+city:''} change={value=>{
      filter(setTerritory,value.startsWith('territory:')?value.slice(10):'');setCity(value.startsWith('city:')?value.slice(5):'');
    }} options={[...(listing?.territories??[]).map(item=>['territory:'+item.id,item.name]),
      ...(metrics?.cities??[]).map(item=>['city:'+item,item])]} />
    <FilterPill label="Assigned Rep" value={owner} change={value=>filter(setOwner,value)}
      options={(listing?.staff??[]).map(item=>[item.id,item.name])}/>
  </>;
  const extraFilters=<>
    <label>Source<select value={source} onChange={event=>filter(setSource,event.target.value)}>
      <option value="">All sources</option>{listing?.catalog.filter(part=>part.kind==='source').map(part=>
        <option key={part.code} value={part.code}>{part.label}</option>)}</select></label>
    <label>Priority<select value={priority} onChange={event=>filter(setPriority,event.target.value)}>
      <option value="">All priorities</option>{priorities.map(part=><option key={part}>{part}</option>)}</select></label>
    <label>Sort by<select value={sort} onChange={event=>filter(setSort,event.target.value)}>
      <option value="newest">Newest inquiry</option><option value="oldest">Oldest inquiry</option>
      <option value="customer">Hospital name</option><option value="value">Highest value</option><option value="followup">Next follow-up</option>
    </select></label>
    <button className="secondary" type="button" onClick={()=>{applyFilters({...baseFilters,view:mobile?'all':view,mode});setActiveSaved('');}}>Clear Filters</button>
  </>;
  const filterCount=[source,stage,priority,owner,territory||city,productCategory,view==='all'?'':view].filter(Boolean).length;
  const listVisible=!leadId||display==='split'||movingCard;
  return <div className="lead-workspace avi-lead-console">
    {listVisible && <div className="page-heading avi-lead-hero lead-list-hero"><div><h1>Hospital &amp; Institutional Leads</h1>
      {!mobile&&<p>Manage healthcare inquiries, equipment requirements, and clinical demonstrations</p>}</div>
      {!mobile&&<div className="lead-actions">
        {files}{settings}
        {listing?.can_create&&<details ref={createMenu} className="avi-action-menu avi-create-lead-menu"
          onKeyDown={event=>{if(event.key==='Escape'&&event.currentTarget.open){event.currentTarget.open=false;event.currentTarget.querySelector('summary')?.focus();}}}>
          <summary className="avi-primary"><AviIcon name="add"/>Add New Lead <AviIcon name="chevron" size={13}/></summary>
          <div>{captureButtons}</div>
        </details>}
      </div>}</div>}
    {mobile&&listVisible&&listing?.can_create&&<button type="button" className="lead-mobile-fab" aria-label="Add New Lead"
      onClick={()=>setMobileSheet('create')}><AviIcon name="add" size={27}/></button>}
    {mobileSheet==='create'&&<MobileSheet title="Add New Lead" close={()=>setMobileSheet(undefined)}>
      <div className="lead-capture-options">{captureButtons}</div>
    </MobileSheet>}
    {mobileSheet==='filters'&&<MobileSheet title="Filters & Views" close={()=>setMobileSheet(undefined)}>
      <div className="lead-mobile-filter-options">
        <div className="avi-filter-pills">{primaryFilters}</div>
        <div className="lead-mobile-filter-fields">{extraFilters}</div>
        <div className="lead-mobile-view-tools">{moreViews}{saveViewButton}{files}{settings}</div>
        <div className="lead-mobile-view-mode"><span>Desktop view</span>{presentation}</div>
        <button type="button" onClick={()=>setMobileSheet(undefined)}>Show Leads</button>
      </div>
    </MobileSheet>}
    {message && <p role="status" className="lead-feedback">{message}</p>}
    {error && !dialog && <p role="alert" className="error lead-feedback">{error}</p>}
    {settingsOpen && listing && <LeadSettings workspace={listing} mutate={mutate} busy={busy} />}
    {notificationsOpen&&<section className="panel lead-notices avi-notifications" aria-label="Lead Notifications">
      <button className="link avi-notice-close" type="button" onClick={closeNotifications}>Close</button>
      <h2>Lead Notifications</h2>
      {notificationError && <p role="alert">{notificationError}</p>}
      {listing&&listing.escalations>0 && <button className="secondary" type="button" onClick={()=>{chooseView('escalated');closeNotifications();}}>
        {listing&&listing.escalations} first-response {listing.escalations===1?'deadline':'deadlines'} missed</button>}
      {!listing?<p role="status">Loading notifications…</p>:listing.notifications.length>0 ? <ul className="records">{listing.notifications.map(item=><li key={item.id}>
        <button className={item.read_at?'link':'secondary'} onClick={()=>void mark(item)} type="button">
          {item.message}{!item.read_at && ' · New'}</button><p>{dateTime(item.created_at)}</p></li>)}</ul>
        : <p className="muted">No allocation notifications.</p>}
    </section>}
    {!listVisible?detailPane:<>
      <LeadKpis desktop={!mobile} metrics={metrics} error={metricsError} choose={chooseView} />
      <section className="avi-data-card" aria-label="Lead records" aria-busy={loading}>
        {mobile?<nav className="lead-mobile-filters avi-view-tabs" aria-label="Lead views">
          {viewTabs}
          <button type="button" className="secondary lead-mobile-filter-button" onClick={()=>setMobileSheet('filters')}>
            Filters {filterCount>0&&<span className="avi-queue-count">{filterCount}</span>}
          </button>
        </nav>:<>
          <div className="lead-desktop-controls" aria-label="Lead list controls">
            <nav className="avi-view-tabs" aria-label="Lead views">{viewTabs}{moreViews}</nav>
            {presentation}
            <div className="lead-desktop-filters">
              <label className="lead-inline-search"><AviIcon name="search"/><input type="search" aria-label="Filter leads"
                placeholder="Filter leads by hospital, city, equipment, or ID…" value={search} onChange={event=>setSearch(event.target.value)}/></label>
              <LeadFilter label="Stage" value={stage} options={(listing?.catalog??[]).filter(item=>item.kind==='stage').map(item=>[item.code,item.label])} change={value=>filter(setStage,value)}/>
              <LeadFilter label="Owner" value={owner} options={(listing?.staff??[]).map(item=>[item.id,item.name])} change={value=>filter(setOwner,value)}/>
              <LeadFilter label="City" value={city} options={(metrics?.cities??[]).map(value=>[value,value])} change={value=>{filter(setCity,value);setTerritory('');}}/>
              <button className="secondary avi-with-icon" type="button" aria-expanded={filtersOpen} aria-controls="avi-lead-filter-options"
                onClick={()=>setFiltersOpen(!filtersOpen)}><AviIcon name="filter"/>Filters</button>
              <button className="secondary avi-icon-button" type="button" aria-label="Refresh" onClick={()=>refresh(value=>value+1)}><AviIcon name="refresh"/></button>
            </div>
            <div id="avi-lead-filter-options" className="avi-lead-filter-options" hidden={!filtersOpen}>
              {extraFilters}
              <LeadFilter label="Territory" value={territory} options={(listing?.territories??[]).map(item=>[item.id,item.name])}
                change={value=>{filter(setTerritory,value);setCity('');}}/>
              <LeadFilter label="Product Category" value={productCategory} options={(metrics?.categories??[]).map(value=>[value,value])}
                change={value=>filter(setProductCategory,value)}/>
            </div>
          </div>
        </>}
      {!mobile&&selected.length>0 && <div className="lead-selection"><span>{selected.length} selected</span>
        <button type="button" onClick={()=>{setDialog('assignment');setError('');}}>Assign Selected</button>
        <button className="link" type="button" onClick={()=>setSelected([])}>Clear selection</button></div>}
      {listError ? <p role="alert">{listError} <button className="link" onClick={()=>refresh(value=>value+1)}>Retry</button></p>
        : !listing || (appliedQuery.current!==queryKey&&!appending) ? <p className="lead-mobile-loading lead-list-state" role="status">Loading leads…</p>
        : <div>
          {listing.rows.length===0 ? <div className="panel lead-empty"><h2>No leads match this view</h2>
            </div>
            : mobile ? <MobileLeadCards listing={listing} open={open} logVisit={logVisit} remove={isAdmin?askDelete:undefined}/>
            : display==='kanban' ? <Pipeline listing={listing} open={open} editable={editable} move={(row,code)=>quick(row,'stage',code)} />
            : display==='split' ? <div className="avi-lead-split">
              <nav aria-label="Leads in this view" className="avi-lead-queue">{listing.rows.map(row=><button className="secondary" type="button" key={row.id}
                aria-current={leadId===row.id?'page':undefined} onClick={()=>open(row.id)}>
                <strong>{row.customer}</strong><small>{row.number} · {label(listing,'stage',row.stage)}</small>
                <small>{row.follow_up?`Follow-up ${dateTime(row.follow_up)}`:row.owner_name??'Unassigned'}</small>
              </button>)}</nav>
              <div className="avi-lead-record-pane">{detailPane??<p className="panel muted">Select a lead to view its details.</p>}</div>
            </div>
            : <LeadTable listing={listing} logVisit={logVisit} remove={isAdmin?askDelete:undefined} selected={selected} toggle={toggle} open={open} editable={editable} quick={quick} toggleAll={()=>
                setSelected(selected.length===listing.rows.length?[]:listing.rows)} />}
          {mobile ? (page+1)*pageSize<listing.total&&<button className="secondary load-more" disabled={loading} onClick={()=>setPage(page+1)}>Load more</button> : listing.total>0 && <div className="lead-pagination"><span>Showing {page*pageSize+1}–{Math.min((page+1)*pageSize,listing.total)} of {listing.total} leads</span>
            <button className="secondary" disabled={page===0||loading} onClick={()=>{setSelected([]);setPage(value=>value-1);}}>Previous</button>
            <button className="secondary" disabled={(page+1)*pageSize>=listing.total||loading} onClick={()=>{setSelected([]);setPage(value=>value+1);}}>Next</button>
          </div>}
        </div>}
      </section>
    </>}
    {dialog==='import'&&canImport&&<LeadDialog title="Import leads from CSV or Excel" onClose={clearInFlight}>
      <LeadImportOptions listing={listing} db={db} organization={organization} csv={canImportCsv} indiaMart={canImportIndiaMart}
        onSaved={()=>{setPage(0);refresh(value=>value+1);}} />
    </LeadDialog>}
    {dialog==='demo'&&activeDetail?.can_edit&&<LeadDialog title="Schedule Demo" onClose={clearInFlight}>
      <form className="lead-form" onSubmit={scheduleDemo}>
        <p>{activeDetail.data.prospect_name}</p>
        <label>Demo date and time<input type="datetime-local" name="when" required/></label>
        <label>Equipment or trial details<textarea name="note" maxLength={500}/></label>
        {error&&<p role="alert" className="error">{error}</p>}
        <div className="lead-form-actions"><button className="secondary" type="button" onClick={clearInFlight}>Cancel</button>
          <button disabled={busy}>Save Demo</button></div>
      </form>
    </LeadDialog>}
    {listing&&dialog==='scan'&&<VisitingCardScanner db={db} organization={organization} workspace={listing} close={clearInFlight}
      saved={(result,another,documents)=>{
        refresh(value=>value+1);
        if(!another){setDialog(undefined);open(result.id,documents?'Documents':'Overview');announce(`${result.number} saved.`);}
      }}/>}
    {listing&&dialog==='qr'&&<QRScanner close={clearInFlight} review={(fields,message)=>{
      setCapture({fields,message,source:'qr_code_scan'});setDialog('create');
    }}/>}
    {listing&&dialog==='contacts'&&<PhoneContacts close={clearInFlight} review={(fields,message)=>{
      setCapture({fields,message,source:'phone_contacts'});setDialog('create');
    }}/>}
    {listing && (dialog==='create' || (dialog==='edit'&&activeDetail?.can_edit)) &&
      <LeadEditor imports={mobile&&dialog==='create'&&!capture?<div className="quick-import">{captureActions.filter(([action])=>action!=='manual').map(([action,,icon],index)=>
        <button type="button" key={action} className="secondary" disabled={busy} onClick={event=>{
          const form=event.currentTarget.closest('dialog')?.querySelector('form');
          if(!form?.dataset.dirty||window.confirm('Discard the current entry and import a new lead?'))chooseCapture(action);
        }}><AviIcon name={icon}/>{['Scan Card','Scan QR','From Contacts'][index]}</button>)}</div>:null} key={dialog} startProduct={dialog==='edit'&&startProduct} capture={dialog==='create'?capture:undefined} db={db} organization={organization} workspace={listing} lead={dialog==='edit'?activeDetail:undefined} save={saveEditor} onClose={clearInFlight} busy={busy} error={error} />}
    {dialog==='stage'&&listing&&activeDetail?.can_edit && <StageChange workspace={listing} lead={activeDetail} initialStage={stageChoice} busy={busy} error={error} onClose={clearInFlight}
      save={async (action,input)=>{if(await mutate(action,input)) {if(movingCard) openLead(undefined);setMovingCard(false);setDialog(undefined);}}} />}
    {movingCard&&!activeDetail&&!detailError&&<p role="status">Loading selected lead…</p>}
    {movingCard&&(detailError||activeDetail&&!activeDetail.can_edit)&&<p role="alert">
      That lead cannot be updated. <button className="link" onClick={clearInFlight}>Dismiss</button></p>}
    {dialog==='save-view'&&<LeadDialog title="Save Lead View" onClose={clearInFlight}>
      <form className="lead-form" onSubmit={saveView}>
        <label>View name<input name="name" maxLength={60} required /></label>
        <p className="muted">Your filters, sort, and display are saved on this browser.</p>
        {error&&<p role="alert" className="error">{error}</p>}
        <div className="lead-form-actions"><button className="secondary" type="button" onClick={clearInFlight}>Cancel</button><button>Save View</button></div>
      </form></LeadDialog>}
    {dialog==='archive'&&isAdmin&&deleteTarget&&<LeadDialog title="Delete Lead" onClose={()=>{if(!busy)clearInFlight();}}>
      <div className="lead-form"><p>Are you sure you want to delete {deleteTarget.name}? This action cannot be undone from the Leads workspace.</p>
        {error&&<p className="error" role="alert">{error}</p>}
        <div className="lead-form-actions"><button type="button" className="secondary" onClick={clearInFlight}>Cancel</button>
          <button disabled={busy} className="danger-button" onClick={()=>void mutate('archive',{id:deleteTarget.id}).then(success=>{
            if(success){setDialog(undefined);setDeleteTarget(undefined);openLead(undefined);setSelected(items=>items.filter(item=>item.id!==deleteTarget.id));if(page>0&&listing?.rows.length===1)setPage(page-1);refreshMetrics();announce('Lead deleted.');}
          })}>Delete Lead</button></div>
      </div>
    </LeadDialog>}
    {dialog==='assignment'&&listing && <LeadDialog title="Assign Leads" onClose={clearInFlight}>
      <form className="lead-form" onSubmit={assign}>
        <p>{selected.length} selected {selected.length===1?'lead':'leads'}</p>
        <label>Assigned salesperson<select name="owner">
          <option value="">Leave unassigned</option><option value="territory">Route by territory</option>
          {listing.staff.map(person=><option key={person.id} value={person.id}>{person.name}</option>)}
        </select></label>
        <label>Assignment reason<textarea name="reason" maxLength={1000} required /></label>
        {error && <p role="alert" className="error">{error}</p>}
        <div className="lead-form-actions"><button className="secondary" type="button" onClick={clearInFlight}>Cancel</button>
          <button disabled={busy}>Save Assignment</button></div>
      </form></LeadDialog>}
  </div>;
}

function FilterPill({ label,value,options,change }: {
  label:string;value:string;options:string[][];change:(value:string)=>void;
}) {
  return <label className="avi-filter-select" data-active={Boolean(value)}>
    <span className="avi-sr-only">{label}</span>
    <select value={value} onChange={event=>change(event.target.value)}>
      <option value="">{label}</option>
      {value&&!options.some(([key])=>key===value)&&<option value={value}>Current selection</option>}
      {options.map(([key,text])=><option key={key} value={key}>{text}</option>)}
    </select>
    <AviIcon name="chevron" size={12}/>
  </label>;
}
function LeadFilter({ label,value,options,change }: {label:string;value:string;options:string[][];change:(value:string)=>void}) {
  const disclosure=useRef<HTMLDetailsElement>(null);
  return <details ref={disclosure} className="avi-action-menu lead-filter-popover" onKeyDown={event=>{
    if(event.key==='Escape'&&disclosure.current?.open){event.stopPropagation();disclosure.current.open=false;disclosure.current.querySelector('summary')?.focus();}
  }}>
    <summary>{label}: {value ? options.find(([code])=>code===value)?.[1]??'Selected' : 'All'} <AviIcon name="chevron" size={12}/></summary>
    <div>{[['','All'],...options].map(([code,title])=><button type="button" className="secondary" key={code}
      aria-pressed={value===code} onClick={()=>{change(code);if(disclosure.current){disclosure.current.open=false;disclosure.current.querySelector('summary')?.focus();}}}>{title}</button>)}</div>
  </details>;
}
function LeadKpis({desktop,metrics,error,choose}:{desktop:boolean;metrics?:LeadConsoleMetrics;error:boolean;choose:(view:string)=>void}) {
  const number=new Intl.NumberFormat('en-IN',{maximumFractionDigits:2});
  const value=compactLeadValue(metrics?.pipeline??0);
  const change=metrics&&metrics.previous_month>0?Math.round((metrics.current_month-metrics.previous_month)/metrics.previous_month*100):undefined;
  const trend=change!==undefined?`${change>0?'+':''}${change}% MoM`:metrics?.current_month?'New this month':'No prior baseline';
  const items=[
    {title:desktop?'Active Leads':'Total Active Leads',value:metrics?.active, badge:metrics?trend:undefined, detail:'Active lead intake this month compared with last month',view:'active'},
    {title:desktop?'Pipeline Value':'Estimated Pipeline Value',value,badge:'Open pipeline',detail:'Estimated value across visible active leads in INR',view:'active'},
    {title:desktop?'Demos Scheduled':'Demos / Trials Scheduled',value:metrics?.week_demos,badge:'This week',detail:'Scheduled demos and trials for active leads this calendar week',view:'demo_week'},
    {title:'Overdue Follow-ups',value:metrics?.overdue,badge:metrics?.overdue?'Needs attention':'On track',detail:'Active leads with a past-due next follow-up',view:'overdue',warning:Boolean(metrics?.overdue)},
  ];
  return <section className="avi-kpis" aria-label="Lead performance">
    {items.map((item,index)=><button className="secondary avi-kpi" key={item.title} type="button" onClick={()=>choose(item.view)} title={item.detail}>
      <span>{desktop?item.title:['Active','Pipeline','Demos','Overdue'][index]}</span>
      {metrics?<strong>{typeof item.value==='number'?number.format(item.value):item.value}</strong>
        :error?<strong aria-label="Unavailable">—</strong>:<span className="avi-skeleton avi-kpi-placeholder" aria-hidden="true"/>}
      {metrics&&item.badge&&<small data-warning={item.warning??false}>{item.badge}</small>}
    </button>)}
    {error&&!metrics&&<span className="avi-sr-only" role="status">Lead metrics are temporarily unavailable.</span>}
  </section>;
}
function leadStageLabel(listing:Workspace,row:LeadRow) {
  return row.stage==='demo_requested'&&row.demo_at&&Date.parse(row.demo_at)>Date.now()
    ? 'Demo Scheduled' : label(listing,'stage',row.stage);
}

const cleanLeadText=(value?:string|null)=>value?.trim()&&!/^[-–—]+$/.test(value.trim())?value.trim():'';

function updatedLabel(value:string) {
  const date=Date.parse(value);
  if(!Number.isFinite(date))return '';
  const minutes=Math.max(0,Math.floor((Date.now()-date)/60_000));
  if(minutes<1)return 'Updated just now';
  if(minutes<60)return `Updated ${minutes}m ago`;
  if(minutes<1440)return `Updated ${Math.floor(minutes/60)}h ago`;
  return `Updated ${Math.floor(minutes/1440)}d ago`;
}

function assignedTo(ownerName: string | null) {
  return ownerName ? `Assigned to ${ownerName}` : 'Unassigned';
}

function MobileLeadCards({listing,open,logVisit,remove}:{
  listing:Workspace;open:(id:string)=>void;remove?:(row:LeadRow)=>void;logVisit?:(lead:NonNullable<QuickLaunch['lead']>)=>void;
}) {
  return <div className="lead-mobile-cards">{listing.rows.map(row=>{
    const contact=[cleanLeadText(row.contact),cleanLeadText(row.designation)].filter(Boolean).join(', ');
    const location=[cleanLeadText(row.city),cleanLeadText(row.state)].filter(Boolean).join(', ');
    const phone=normalizeCardPhone(row.mobile??'')??normalizeCardPhone(row.alternate_mobile??'');
    const whatsapp=phone?`https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(
      `Hello${row.contact?' '+row.contact:''}, I’m reaching out from AVI Healthcare about your equipment requirements.`
    )}`:undefined;
    const callLabel=<><AviIcon name="call"/>Call</>;
    const whatsappLabel=<><AviIcon name="message"/>WhatsApp</>;
    const fallbackEquipment=cleanLeadText(row.products);
    return <article className="lead-mobile-card" key={row.id}>
      <div className="lead-mobile-card-title">
        <h2><button className="link" type="button" onClick={()=>open(row.id)}>{row.customer}</button></h2>
        <span className="lead-badge" data-tone={row.behavior} data-stage={row.stage}>{leadStageLabel(listing,row)}</span>
      </div>
      {(contact||location)&&<p>{[contact,location].filter(Boolean).join(' • ')}</p>}
      {row.equipment?.length ? <ul className="lead-mobile-equipment" aria-label="Equipment interest">
        {row.equipment.map(({model,quantity},index)=><li key={index}>{model} × {quantity}</li>)}
      </ul> : fallbackEquipment && <p className="lead-mobile-requirement">{fallbackEquipment}</p>}
      <p className="lead-mobile-meta">{[row.number, label(listing,'source',row.source), updatedLabel(row.updated_at)].map(cleanLeadText).filter(Boolean).join(' • ')}</p>
      <p className="lead-mobile-meta">{assignedTo(row.owner_name)}</p>
      <div className="lead-mobile-card-actions">
        {phone?<a href={`tel:${phone}`}>{callLabel}</a>:<button type="button" disabled>{callLabel}</button>}
        {whatsapp?<a href={whatsapp} target="_blank" rel="noopener noreferrer">{whatsappLabel}</a>:<button type="button" disabled>{whatsappLabel}</button>}
        <button type="button" disabled={!logVisit} onClick={()=>logVisit?.({id:row.id,name:row.customer,number:row.number,account:row.account_id??null})}>
          <AviIcon name="pin"/>Log Visit
        </button>
        {remove&&<button type="button" className="secondary danger-icon" aria-label={`Delete lead ${row.customer}`} onClick={()=>remove(row)}><AviIcon name="trash"/></button>}
      </div>
    </article>;
  })}</div>;
}

const leadColumns=['Hospital & Lead ID','Contact & City','Equipment Interest','Est. Value','Stage','Next Action & Actions'];

function LeadTable({ listing, selected, toggle, toggleAll, open, editable, quick, logVisit, remove }: {
  listing:Workspace;selected:Pick<LeadRow,'id'|'version'>[];toggle:(row:LeadRow)=>void;toggleAll:()=>void;open:(id:string)=>void;
  remove?:(row:LeadRow)=>void;editable:(row:LeadRow)=>boolean;quick:(row:LeadRow,action:QuickAction)=>void;logVisit?:(lead:NonNullable<QuickLaunch['lead']>)=>void;
}) {
  return <table className="lead-table lead-desktop-table">
    <colgroup>{leadColumns.map(title=><col key={title}/>)}</colgroup>
    <thead><tr>{leadColumns.map((title,index)=><th key={title} scope="col">
      {index===0&&listing.can_manage&&<input type="checkbox" aria-label="Select all leads on this page"
        checked={listing.rows.length===selected.length} onChange={toggleAll}/>}
      {title}</th>)}</tr></thead>
    <tbody>{listing.rows.map(row=>{
      const closed=['won','lost','closed'].includes(row.behavior);
      const pastDue=row.follow_up&&Date.parse(row.follow_up)<Date.now()&&!closed;
      const canEdit=editable(row);
      const equipment=row.equipment?.map(item=>item.model).filter(Boolean)??[];
      const products=equipment.length?equipment:row.products?[row.products]:[];
      return <tr key={row.id} onClick={event=>{if(!(event.target as Element).closest('button,a,input,summary,details'))open(row.id);}}>
        <td><div className="lead-table-name">
          {listing.can_manage&&<input type="checkbox" aria-label={`Select ${row.number}`} checked={selected.some(item=>item.id===row.id)} onChange={()=>toggle(row)}/>}
          <div>
            <button className="link lead-customer" type="button" onClick={()=>open(row.id)}>{row.customer}</button>
            <small>{row.number}</small>
            <small>{assignedTo(row.owner_name)}</small>
          </div>
        </div></td>
        <td>{row.contact&&<strong>{row.contact}</strong>}
          <small>{[row.designation,row.city||row.state].filter(Boolean).join(' · ')||'—'}</small></td>
        <td>{products.length?<ul className="lead-equipment-pills" aria-label="Equipment interest">{products.map((model,index)=>
          <li key={index} data-tone={index%3}>{model}</li>)}</ul>:'—'}</td>
        <td className="lead-value" title={money(row.value)}>{compactLeadValue(row.value)}</td>
        <td><span className="lead-badge" data-tone={row.behavior} data-stage={row.stage}>{leadStageLabel(listing,row)}</span>
          {row.first_response_overdue&&<small className="avi-past-due">First response overdue</small>}</td>
        <td><div className="lead-table-next">
          <div className={pastDue?'avi-past-due':undefined}>
            {row.next_action||(!closed&&row.follow_up?'Follow-up':!closed&&row.demo_at?'Demonstration':'—')}
            {row.follow_up&&<small>{dateTime(row.follow_up)}</small>}
          </div>
          <div className="avi-row-quick">
            {canEdit&&<button type="button" className="secondary avi-icon-button" aria-label={`Log call for ${row.customer}`} title="Log call" onClick={()=>quick(row,'call')}><AviIcon name="call"/></button>}
            {logVisit&&!closed&&<button type="button" className="secondary avi-icon-button" aria-label={`Check in for ${row.customer}`} title="Check in"
              onClick={()=>logVisit({id:row.id,name:row.customer,number:row.number,account:row.account_id??null})}><AviIcon name="pin"/></button>}
            <button type="button" className="secondary avi-icon-button" aria-label={`Open lead for ${row.customer}`} title="Open lead" onClick={()=>open(row.id)}><AviIcon name="open-record"/></button>
            {remove&&<button type="button" className="secondary avi-icon-button danger-icon" aria-label={`Delete lead ${row.customer}`} title="Delete lead"
              onClick={event=>{event.stopPropagation();remove(row);}}><AviIcon name="trash"/></button>}
            {canEdit&&<details className="avi-lead-row-actions"><summary aria-label={`Actions for ${row.customer}`}>⋯</summary>
              <div>
                <button className="link" type="button" onClick={()=>quick(row,'edit')}>Edit Lead</button>
                {!closed&&<><button className="link" type="button" aria-label={`Schedule demo for ${row.customer}`} onClick={()=>quick(row,'demo')}>Schedule Demo</button>
                  <button className="link" type="button" onClick={()=>quick(row,'stage')}>Change Stage</button></>}
              </div>
            </details>}
          </div>
        </div></td>
      </tr>;
    })}</tbody>
  </table>;
}
function Pipeline({ listing, open, editable, move }: {
  listing:Workspace; open:(id:string)=>void; editable:(row:LeadRow)=>boolean; move:(row:LeadRow,code:string)=>void;
}) {
  const [dragged,setDragged]=useState<string>();
  const [target,setTarget]=useState<string>();
  const current=listing.rows.find(row=>row.id===dragged);
  const canMove=(row:LeadRow)=>editable(row)&&!['won','lost','closed'].includes(row.behavior);
  const stages=listing.catalog.filter(item=>item.kind==='stage'&&(item.active||listing.rows.some(row=>row.stage===item.code)));
  return <div className="lead-kanban" aria-label="Lead pipeline">
    {stages.map(stage=>{
      const rows=listing.rows.filter(row=>row.stage===stage.code);
      const accepts=Boolean(current&&stage.active&&current.stage!==stage.code&&canMove(current));
      return <section key={stage.code} aria-label={stage.label} data-drop-target={accepts&&target===stage.code}
        onDragOver={event=>{if(accepts){event.preventDefault();event.dataTransfer.dropEffect='move';setTarget(stage.code);}}}
        onDrop={event=>{
          if(!accepts||!current) return;
          event.preventDefault();setDragged(undefined);setTarget(undefined);move(current,stage.code);
        }}>
        <h2>{stage.label}<span title="Leads in this page">{rows.length}</span></h2>
        {rows.map(row=><div className="avi-lead-kanban-record" key={row.id} draggable={canMove(row)}
          onDragStart={event=>{if(canMove(row)){event.dataTransfer.setData('text/plain',row.id);event.dataTransfer.effectAllowed='move';setDragged(row.id);}}}
          onDragEnd={()=>{setDragged(undefined);setTarget(undefined);}}>
          <button className="secondary lead-card" onClick={()=>open(row.id)}>
            <span className="lead-number">{row.number}</span><strong>{row.customer}</strong><span>{row.products ?? label(listing,'source',row.source)}</span>
            <span className="lead-card-footer">{row.owner_name ?? 'Unassigned'}<strong>{money(row.value)}</strong></span>
            <span className="lead-badge" data-tone={row.priority.toLowerCase()}>{row.priority}</span>
          </button>
          {canMove(row)&&<button className="link avi-lead-move" onClick={()=>move(row,'')} aria-label={`Move ${row.customer} to another stage`}>Move stage</button>}
        </div>)}
      </section>;
    })}
  </div>;
}
