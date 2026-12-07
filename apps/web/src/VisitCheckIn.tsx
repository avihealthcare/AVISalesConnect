import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { Json } from '../../../packages/domain/database.types';
import { AviIcon } from './AviIcon';
import { AutoNotes, PriorityPicker, ScheduleFields } from './FieldControls';
import { LocationPreview, useLocationCapture } from './LocationCapture';
import { locationErrors, type LocationResult } from './lib/geolocation';
import { LeadDialog } from './LeadEditor';
import type { LeadDetail } from './leadModel';
import type { FieldEdit } from './FieldEntryEditor';
import { distanceInMeters, emptyReferences, indiaDay, localInstant, saveField, visitPurposes, type FieldDb, type FieldSnapshot, type Option, type References } from './fieldModel';
import { useResilientGeolocation, type VisitLocation } from './useResilientGeolocation';

type Mode = 'account' | 'lead' | 'provisional';
type Target = Option & {
  city?:string|null; state?:string|null; account_id?:string|null; number?:string;
  last_visit?:string|null; lat?:number|null; lon?:number|null;
};
const modes=[['account','Existing Customer'],['lead','Active Lead'],['provisional','+ New Provisional']] as const;
const purposes=[
  ['New Customer Introduction','New Customer Intro','users'],
  ['Product Demonstration','Product Demo','presentation'],
  ['Lead Follow-up','Lead Follow-up','tasks'],
  ['Tender Follow-up','Tender / Quote','gavel'],
  ['Service Coordination','Service / Installation','gear'],
  ['Payment Collection','Payment Collection','receipt'],
  ...visitPurposes.filter(value=>!['New Customer Introduction','Product Demonstration','Lead Follow-up','Tender Follow-up',
    'Service Coordination','Payment Collection'].includes(value)).map(value=>[value,value,'tasks'] as const),
] as const;
const leadValueFormat=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',notation:'compact',maximumFractionDigits:1});
const notesInserts=['Brochure','Demo Unit','Quotation'];
type SaveResult={id:string|null;lead?:{id:string;number:string}|null};

function locationMessage(point:VisitLocation,radius:number) {
  if(point.status==='permission_denied')return locationErrors[1];
  if(point.status==='timeout')return locationErrors[3];
  if(point.status==='unavailable')return locationErrors[2];
  if(point.status==='outside_geofence')return `Outside ${radius}m geofence · ${Math.round(point.distanceToSiteMeters!)}m from hospital (${radius}m limit)`;
  if(point.accuracyMeters!=null&&point.accuracyMeters>100)return `GPS accuracy too low · ±${Math.round(point.accuracyMeters)}m`;
  return '';
}
function LocationCard({point,radius,retry,exception,change,reason,changeReason,sitePending,targetReady}:{
  point:VisitLocation;radius:number;retry:()=>void;exception:boolean;change:(value:boolean)=>void;reason:string;changeReason:(value:string)=>void;sitePending:boolean;targetReady:boolean;
}) {
  const awaiting=point.status==='awaiting_permission';
  const acquiring=point.status==='acquiring'||awaiting;
  const warning=acquiring?'':locationMessage(point,radius);
  const hint=point.status==='permission_denied'?'Allow Location in this site’s browser settings.':
    point.status==='unavailable'?'Check Location Services and use a secure HTTPS connection.':'';
  const coordinates=(value:number,positive:string,negative:string)=>Math.abs(value).toFixed(4)+'° '+(value<0?negative:positive);
  const position=point.latitude!=null&&point.longitude!=null
    ? [point.distanceToSiteMeters==null?(!targetReady?'Choose a hospital to check distance':sitePending?'Checking site coordinates':'No site coordinates'):`${Math.round(point.distanceToSiteMeters)}m from hospital site`,
      coordinates(point.latitude,'N','S')+', '+coordinates(point.longitude,'E','W')].join(' · ') : '';
  const noSite=targetReady&&!sitePending&&!acquiring&&!warning&&point.distanceToSiteMeters===null;
  const title=awaiting?'Allow location access to continue':acquiring?(point.accuracyMeters!=null?`Refining accuracy (±${Math.round(point.accuracyMeters)}m)…`:'Acquiring high-accuracy GPS lock…'):
    warning||`GPS Locked · ±${Math.round(point.accuracyMeters!)}m accuracy`;
  return <section className="visit-gps" data-tone={acquiring?'acquiring':warning?'warning':'locked'} aria-label="Location evidence">
    <div className="visit-gps-main">
      <span className="visit-gps-icon"><AviIcon name="satellite" size={23}/></span>
      <div role="status"><strong>{title}{!acquiring&&!warning&&<span className="visit-gps-lock-dot" aria-hidden="true"/>}</strong>{position&&<p>{position}</p>}{hint&&<p>{hint}</p>}
        {noSite&&<p>GPS will be saved with a location exception because the site could not be verified.</p>}
      </div>
      <button type="button" className="secondary" onClick={retry}><AviIcon name="refresh" size={14}/>{warning||awaiting?'Retry GPS':'Refresh'}</button>
    </div>
    {(warning||exception||acquiring)&&<label className="visit-exception">
      <input type="checkbox" checked={exception} onChange={event=>change(event.target.checked)}/> Log Location Exception
    </label>}
    {exception&&<label>Location exception reason (optional)<input maxLength={500}
      value={reason} onChange={event=>changeReason(event.target.value)} placeholder="e.g. Basement NICU"/></label>}
  </section>;
}

function OptionChips({label,items,value,change,children}:{
  label:string;items:Option[];value:string;change:(id:string)=>void;children?:React.ReactNode;
}) {
  return <fieldset className="visit-chips"><legend>{label}</legend><div>
    {items.map(item=><button type="button" className="secondary" key={item.id} aria-pressed={value===item.id}
      onClick={()=>change(value===item.id?'':item.id)}>{value===item.id&&<AviIcon name="check-circle" size={13}/>}<span>{item.name}</span></button>)}
    {children}
  </div></fieldset>;
}

export function VisitCheckIn({db,org,edit,workspace,close,onSaved,planning=false}:{
  db:FieldDb;org:string;edit:FieldEdit;workspace:FieldSnapshot;close:()=>void;onSaved:(result:SaveResult)=>void;planning?:boolean;
}) {
  const {plan,lead}=edit;
  const [mode,setMode]=useState<Mode>(lead?'lead':'account');
  const [target,setTarget]=useState<Target|undefined>(plan?.account_id
    ? {id:plan.account_id,name:plan.account_name??plan.title}
    : lead ? {id:lead.id,name:lead.name,number:lead.number,account_id:lead.account} : undefined);
  const [query,setQuery]=useState('');
  const [choices,setChoices]=useState<Target[]>([]);
  const [highlight,setHighlight]=useState(-1);
  const [resultsState,setResultsState]=useState<'loading'|'success'|'error'>('loading');
  const [refs,setRefs]=useState<References>(emptyReferences);
  const [refAccount,setRefAccount]=useState('');
  const [refError,setRefError]=useState(false);
  const [revision,reload]=useState(0);
  const [site,setSite]=useState<string|undefined>(plan?.parent_id??undefined);
  const [contact,setContact]=useState(plan?.details.contact??'');
  const [related,setRelated]=useState(plan?.details.lead??lead?.id??'');
  const [leadDetail,setLeadDetail]=useState<LeadDetail>();
  const [choosingLead,setChoosingLead]=useState(false);
  const [provisionalName,setProvisionalName]=useState('');
  const [provisionalCity,setProvisionalCity]=useState('');
  const [provisionalContact,setProvisionalContact]=useState('');
  const [scheduleDay,setScheduleDay]=useState(edit.day??indiaDay());
  const [scheduleTime,setScheduleTime]=useState('10:00');
  const [duration,setDuration]=useState(30);
  const [linkedQuery,setLinkedQuery]=useState('');
  const [purpose,setPurpose]=useState(plan?.details.purpose??(lead?'Lead Follow-up':'New Customer Introduction'));
  const [priority,setPriority]=useState(plan?.details.priority??'Medium');
  const [notes,setNotes]=useState(plan?.details.notes??'');
  const [extraPurposes,setExtraPurposes]=useState(false);
  const [exception,setException]=useState(false);
  const [reason,setReason]=useState('');
  const [addingContact,setAddingContact]=useState(false);
  const [contactBusy,setContactBusy]=useState(false);
  const [contactError,setContactError]=useState('');
  const [newContact,setNewContact]=useState({name:'',phone:'',email:''});
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const searchInput=useRef<HTMLInputElement>(null);
  const resultsId=useId();
  const checkInRequest=useRef<{key:string;signature:string;input:Json}|undefined>(undefined);
  const contactRequest=useRef<{key:string;body:string}|undefined>(undefined);
  const pending=useRef(false);
  const contactPending=useRef(false);
  const account=plan?.account_id??(mode==='account'?target?.id:target?.account_id)??'';
  const selectedRefs=refAccount===account?refs:emptyReferences;
  const selectedSite=site ?? (selectedRefs.sites.length===1&&!plan ? selectedRefs.sites[0].id : '');
  const selectedAccount=selectedRefs.accounts.find(item=>item.id===account);
  const activeSite=selectedSite?selectedRefs.sites.find(item=>item.id===selectedSite):
    selectedAccount?.lat!=null&&selectedAccount.lon!=null?
      {id:selectedAccount.id,name:selectedAccount.name,lat:selectedAccount.lat,lon:selectedAccount.lon}:undefined;
  const radius=workspace.radius||500;
  const {telemetry}=useResilientGeolocation(activeSite,radius,!planning);
  const location=useLocationCapture();
  function directPoint(result:LocationResult):VisitLocation {
    if(result.permission!=='granted')return {status:result.permission==='denied'?'permission_denied':
      result.message===locationErrors[3]?'timeout':'unavailable',distanceToSiteMeters:null};
    const {latitude,longitude,accuracy,timestamp}=result.fix;
    const distance=activeSite?.lat!=null&&activeSite.lon!=null?
      distanceInMeters(latitude,longitude,activeSite.lat,activeSite.lon):null;
    return {latitude,longitude,accuracyMeters:accuracy,capturedAt:timestamp,distanceToSiteMeters:distance,
      status:distance!==null&&distance>radius?'outside_geofence':'locked'};
  }
  const point:VisitLocation=location.capturing?{...telemetry,status:'acquiring'}:
    location.result?directPoint(location.result):telemetry;
  const sitePending=Boolean(account&&(refAccount!==account||refError));
  const hasTarget=Boolean(plan||(mode==='provisional'?provisionalName.trim():target));
  const warning=locationMessage(point,radius);
  const canSubmit=hasTarget&&(planning||exception||!sitePending&&!location.capturing&&!warning)&&!addingContact&&!busy;
  const activePurpose=purposes.find(([value])=>value===purpose);
  const shownPurposes=extraPurposes?purposes:purposes.slice(0,6);
  const accountTitle=selectedAccount?.name??target?.name??plan?.account_name??plan?.title;
  const targetLocation=[selectedAccount?.city??target?.city,target?.state].filter(Boolean).join(', ');
  const linkedOption=selectedRefs.leads.find(item=>item.id===related)
    ?? (target?.id===related&&target?.number?{id:related,name:`${target.number} · ${target.name}`}:undefined);
  const currentLead=leadDetail?.data.id===related?leadDetail:undefined;
  const equipment=currentLead?.products[0]?.model;
  const linkedLabel=equipment||linkedOption?.name||currentLead?.number||'Linked lead';
  const expectedValue=Number(currentLead?.data.expected_value??0);
  const linkedValue=Number.isFinite(expectedValue)&&expectedValue>0?leadValueFormat.format(expectedValue):'';
  const canUnlink=Boolean(account&&!plan);

  useEffect(()=>{
    if(plan||target||mode==='provisional')return;
    let active=true;
    setChoices([]);setHighlight(-1);setResultsState('loading');
    const timer=window.setTimeout(()=>{
      void db.rpc('visit_check_in_targets',{p_org:org,p_mode:planning?'plan_'+mode:mode,p_search:query.trim()}).then(result=>{
        if(!active)return;
        if(result.error){setResultsState('error');return;}
        setChoices(result.data as unknown as Target[]);setResultsState('success');
      },()=>{if(active)setResultsState('error');});
    },query.trim()?150:0);
    return ()=>{active=false;window.clearTimeout(timer);};
  },[db,org,plan,planning,mode,target,query,revision]);
  useEffect(()=>{
    if(!account)return;
    let active=true;
    setRefError(false);
    void db.rpc('field_reference_data',{p_org:org,p_mode:planning?'visit_plan':'visit',p_account:account}).then(result=>{
      if(!active)return;
      if(result.error)setRefError(true);
      else {setRefs(result.data as unknown as References);setRefAccount(account);}
    },()=>{if(active)setRefError(true);});
    return ()=>{active=false;};
  },[db,org,account,revision,planning]);
  useEffect(()=>{
    if(!related)return;
    let active=true;
    void db.rpc('read_lead_management',{p_org:org,p_id:related}).then(result=>{
      if(active&&!result.error)setLeadDetail(result.data as unknown as LeadDetail);
    });
    return ()=>{active=false;};
  },[db,org,related]);
  function clearTarget() {
    setTarget(undefined);setQuery('');setSite(undefined);setContact('');setRelated('');setChoosingLead(false);setLinkedQuery('');
    setRefs(emptyReferences);setRefAccount('');setRefError(false);
    setAddingContact(false);setContactError('');setChoices([]);setResultsState('loading');
  }
  function selectTarget(item:Target) {
    setTarget(item);setQuery('');setSite(undefined);setContact('');setRelated(mode==='lead'?item.id:'');setChoosingLead(false);setLinkedQuery('');
    if(mode==='lead')setPurpose('Lead Follow-up');
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!canSubmit||pending.current)return;
    const provisional=mode==='provisional'||mode==='lead'&&!account;
    const start=localInstant(scheduleDay+'T'+scheduleTime);
    const startMs=Date.parse(start);
    if(planning&&!Number.isFinite(startMs)){setError('Enter a valid visit schedule.');return;}
    const fields={
      plan:plan?.id??null,account:account||null,site:selectedSite||null,
      related:related||null,contact:contact||null,
      provisional,title:provisional?(target?.name??provisionalName.trim()):purpose,purpose,priority,notes:notes.trim(),
      provisional_city:provisional?(target?.city??provisionalCity.trim()):null,
      provisional_contact:provisional?provisionalContact.trim():null,
    };
    const writtenReason=reason.trim();
    const signature=JSON.stringify([fields,planning?{start,duration}:{exception,writtenReason}]);
    pending.current=true;setBusy(true);setError('');
    try {
      let request=checkInRequest.current;
      if(request?.signature!==signature){
        let input:Json;
        if(planning){
          input={...fields,starts_at:start,ends_at:new Date(startMs+duration*60_000).toISOString()};
        }else{
          let candidate=point;
          if(!exception){
            const reading=await location.capture();
            if(!reading)return;
            candidate=directPoint(reading);
            const warning=locationMessage(candidate,radius);
            if(warning){setError(reading.permission==='granted'?warning:reading.message);return;}
          }
          const gps=candidate.latitude!=null&&candidate.longitude!=null&&candidate.accuracyMeters!=null&&candidate.capturedAt&&
            Date.now()-Date.parse(candidate.capturedAt)<180_000?
            {lat:candidate.latitude,lon:candidate.longitude,accuracy:candidate.accuracyMeters,captured_at:candidate.capturedAt}:null;
          const missingSite=Boolean(gps&&candidate.distanceToSiteMeters===null);
          const exceptionReason=exception||missingSite
            ? writtenReason.length>=3?writtenReason:writtenReason?'Note: '+writtenReason:
              locationMessage(candidate,radius)||(missingSite?'Site coordinates unavailable':'Location exception requested during check-in')
            : null;
          input={...fields,gps,permission:gps?'granted':candidate.status==='permission_denied'?'denied':'unavailable',
            exception:exceptionReason,latitude:gps?.lat??null,longitude:gps?.lon??null,gps_accuracy_m:gps?.accuracy??null,
            distance_from_site_m:gps?candidate.distanceToSiteMeters:null,
            location_exception:Boolean(exceptionReason),location_exception_reason:exceptionReason};
        }
        request={key:crypto.randomUUID(),signature,input};
        checkInRequest.current=request;
      }
      const result=await saveField(db,org,planning?'visit_plan':'visit',planning?'create':'start',request.key,request.input);
      if(result.error){
        if(result.error.code)checkInRequest.current=undefined;
        setError(result.error.message);
      } else onSaved(result.data as SaveResult);
    } catch {setError('The save could not be confirmed. Retry with the same details.');}
    finally {pending.current=false;setBusy(false);}
  }
  async function addContact() {
    if(contactPending.current||!account||!newContact.name.trim())return;
    const input={fields:{name:newContact.name.trim(),phone:newContact.phone.trim(),email:newContact.email.trim(),account},links:[{account}]};
    const body=JSON.stringify(input);
    if(contactRequest.current?.body!==body)contactRequest.current={key:crypto.randomUUID(),body};
    contactPending.current=true;setContactBusy(true);setContactError('');
    try {
      const result=await db.rpc('command_customer_master',{p_org:org,p_action:'contact_create',p_key:contactRequest.current.key,p_input:input});
      if(result.error){setContactError(result.error.message);return;}
      setContact((result.data as {id:string}).id);setAddingContact(false);
      setNewContact({name:'',phone:'',email:''});reload(value=>value+1);
    } catch {setContactError('The contact save could not be confirmed. Retry with the same details.');}
    finally {contactPending.current=false;setContactBusy(false);}
  }

  const nearby=!query.trim()&&mode==='account'&&point.latitude!=null&&point.longitude!=null ? choices.flatMap(item=>
    item.lat!=null&&item.lon!=null ? [{item,distance:distanceInMeters(point.latitude!,point.longitude!,item.lat,item.lon)}] : [])
    .filter(item=>item.distance<=5000).sort((a,b)=>a.distance-b.distance).slice(0,3).map(({item})=>item) : [];
  const shownChoices=choices.slice(0,12);
  const recent=!query.trim()&&mode==='account'?choices.filter(item=>item.last_visit&&!nearby.some(entry=>entry.id===item.id)).slice(0,3):[];
  const cancel=()=>{if(!pending.current&&!contactPending.current)close();};

  return <LeadDialog title={planning?"Plan Visit":"Check In to Visit"} subtitle={planning?"Schedule an upcoming hospital or institutional visit":"Record hospital visit & verify on-site presence"} className="visit-check-in" onClose={cancel}>
    <form className="visit-check-form" onSubmit={submit}>
      <div className="visit-check-body">
        {!plan&&<div className="visit-segments" role="group" aria-label="Visit target">
          {modes.map(([value,label])=><button type="button" className="secondary" key={value} aria-pressed={mode===value}
            disabled={busy||contactBusy} onClick={()=>{if(mode!==value){clearTarget();setMode(value);}}}>
            {mode===value&&<AviIcon name="check-circle" size={13}/>}<span>{label}</span></button>)}
        </div>}
        {mode==='provisional' ? <section className="visit-provisional">
          <label>Hospital / Organisation Name<input maxLength={150} required value={provisionalName}
            onChange={event=>setProvisionalName(event.target.value)} placeholder="Enter hospital or clinic name"/></label>
          <div>
            <label>City / Locality<input maxLength={120} value={provisionalCity} onChange={event=>setProvisionalCity(event.target.value)}/></label>
            <label>Contact Name<input maxLength={150} value={provisionalContact} onChange={event=>setProvisionalContact(event.target.value)}/></label>
          </div>
        </section> :
          !target&&!plan ? <section className="visit-search">
            <label>{mode==='lead'?'Find an active lead':'Find a customer'}
              <input type="search" role="combobox" autoComplete="off" ref={searchInput} value={query} maxLength={120}
                aria-controls={resultsId} aria-autocomplete="list" aria-expanded={shownChoices.length>0}
                aria-activedescendant={highlight>=0&&shownChoices[highlight]?`${resultsId}-${highlight}`:undefined}
                onChange={event=>{setQuery(event.target.value);setHighlight(-1);}}
                onKeyDown={event=>{
                  if(!shownChoices.length)return;
                  if(event.key==='ArrowDown'||event.key==='ArrowUp'){
                    event.preventDefault();
                    setHighlight(index=>event.key==='ArrowDown'?Math.min(index+1,shownChoices.length-1):Math.max(index-1,0));
                  } else if(event.key==='Enter'&&shownChoices[highlight]){
                    event.preventDefault();selectTarget(shownChoices[highlight]);
                  }
                }} placeholder="Search hospital, clinic, city, or phone..."/>
            </label>
            {nearby.length>0&&<OptionChips label="Nearby hospitals" items={nearby} value="" change={id=>selectTarget(nearby.find(item=>item.id===id)!)}/>}
            {recent.length>0&&<OptionChips label="Recently visited" items={recent} value="" change={id=>selectTarget(recent.find(item=>item.id===id)!)}/>}
            {resultsState==='loading'?<p role="status">Searching…</p>:resultsState==='error'?<p role="alert">Could not load choices.
              <button type="button" className="link" onClick={()=>reload(value=>value+1)}>Retry</button></p>:
              !shownChoices.length&&<p role="status">No {mode==='lead'?'active leads':'customers'} found.</p>}
            <div id={resultsId} role="listbox" className="visit-search-results" aria-label="Search results">
              {shownChoices.map((item,index)=><button className="secondary" type="button" role="option"
                aria-selected={index===highlight} id={`${resultsId}-${index}`} key={item.id} onClick={()=>selectTarget(item)}>
                <strong>{item.name}</strong>
                <small>{[item.number,item.city,item.state].filter(Boolean).join(' · ')}</small>
              </button>)}
            </div>
          </section> :
          <section className="visit-account" aria-label="Selected Account">
            <div className="visit-account-heading"><AviIcon name="building" size={20}/><div><strong>{accountTitle}{targetLocation&&<span> · {targetLocation}</span>}</strong>
              {plan&&<small>Planned visit</small>}
            </div>{!plan&&<button type="button" className="link" disabled={busy||contactBusy} onClick={()=>{clearTarget();requestAnimationFrame(()=>searchInput.current?.focus());}}>Change</button>}</div>
            <div className="visit-account-details">
              {!account&&mode==='lead'&&<p className="muted">This lead has no linked customer. This visit uses a provisional hospital.</p>}
              {refError&&<p role="alert">Site and contact choices could not load. <button type="button" className="link" onClick={()=>reload(value=>value+1)}>Retry</button></p>}
              {account&&refAccount!==account&&!refError&&<p role="status">Loading sites and contacts…</p>}
              {account&&refAccount===account&&<>
                {plan ? plan.site_name&&<OptionChips label="Site / Branch" items={[]} value="" change={()=>{}}><span className="field-tag">{plan.site_name}</span></OptionChips> :
                  <OptionChips label="Site / Branch" items={selectedRefs.sites} value={selectedSite} change={setSite}>
                    {!selectedRefs.sites.length&&<small className="muted">No registered sites</small>}
                  </OptionChips>}
                <OptionChips label="Contact Person" items={selectedRefs.contacts.map(item=>({...item,name:[item.name,item.role].filter(Boolean).join(' · ')}))}
                  value={contact} change={setContact}>
                  {workspace.can_contact&&<button className="secondary visit-add-contact" type="button" disabled={contactBusy}
                    onClick={()=>{setAddingContact(!addingContact);setContactError('');}}>+ Add Contact</button>}
                  {!workspace.can_contact&&!selectedRefs.contacts.length&&<small className="muted">No visible contacts</small>}
                </OptionChips>
                {addingContact&&<fieldset className="visit-inline-contact"><legend>Add Contact</legend>
                  <label>Name<input autoComplete="off" maxLength={180} value={newContact.name}
                    onChange={event=>setNewContact({...newContact,name:event.target.value})}/></label>
                  <label>Phone<input type="tel" maxLength={32} value={newContact.phone}
                    onChange={event=>setNewContact({...newContact,phone:event.target.value})}/></label>
                  <label>Email<input type="email" maxLength={254} value={newContact.email}
                    onChange={event=>setNewContact({...newContact,email:event.target.value})}/></label>
                  {contactError&&<p role="alert" className="error">{contactError}</p>}
                  <div><button type="button" className="secondary" disabled={contactBusy} onClick={()=>setAddingContact(false)}>Cancel contact</button>
                    <button type="button" disabled={contactBusy||!newContact.name.trim()} onClick={()=>void addContact()}>Save Contact</button></div>
                </fieldset>}
              </>}
              {plan?.details.provisional_contact&&<p>Contact · {plan.details.provisional_contact}</p>}
              {(related||account&&!plan&&refAccount===account)&&<fieldset className="visit-chips visit-linked-lead">
                <legend>Linked Lead</legend>
                {related?<div className="visit-linked-tag">
                  <AviIcon name="attach" size={13}/>
                  <span title={linkedOption?.name??currentLead?.number}>
                    {linkedLabel}{linkedValue&&` · ${linkedValue}`}
                    {equipment&&<span className="avi-sr-only"> · {currentLead?.number}</span>}
                  </span>
                  {canUnlink&&<button type="button" className="secondary" aria-label="Remove linked lead"
                    onClick={()=>{setRelated('');setChoosingLead(true);}}>×</button>}
                </div> : selectedRefs.leads.length ? <>
                  <button type="button" className="secondary" aria-expanded={choosingLead}
                    onClick={()=>setChoosingLead(value=>!value)}>+ Link Lead</button>
                  {choosingLead&&<div className="visit-lead-choices" role="group" aria-label="Active leads for this customer">
                    <label>Search linked leads<input type="search" value={linkedQuery} onChange={event=>setLinkedQuery(event.target.value)}/></label>
                    {selectedRefs.leads.filter(item=>item.name.toLowerCase().includes(linkedQuery.trim().toLowerCase())).map(item=>
                      <button type="button" className="secondary" key={item.id}
                        onClick={()=>{setRelated(item.id);setChoosingLead(false);setLinkedQuery('');}}>{item.name}</button>)}
                  </div>}
                </> : <small className="muted">No active leads for this customer</small>}
              </fieldset>}
            </div>
          </section>}
        {plan?<p className="muted">{[plan.details.purpose,plan.details.priority&&plan.details.priority+' priority'].filter(Boolean).join(' · ')}</p>:<>
          <fieldset className="visit-chips visit-purpose"><legend>Visit Purpose</legend>
            <button className="link visit-more-purposes" type="button" aria-expanded={extraPurposes} onClick={()=>setExtraPurposes(!extraPurposes)}>
              {extraPurposes?'Fewer purposes':'More purposes'}</button><div>
            {shownPurposes.map(([value,label,icon])=><button className="secondary" type="button" key={value}
              aria-pressed={purpose===value} onClick={()=>setPurpose(value)}><AviIcon name={icon}/>{label}</button>)}
            {!extraPurposes&&!shownPurposes.some(([value])=>value===purpose)&&<button className="secondary" type="button" aria-pressed={true}
              onClick={()=>setExtraPurposes(true)}>{activePurpose?.[1]??purpose}</button>}
          </div></fieldset>
          <PriorityPicker value={priority} onChange={setPriority}/>
          {planning&&<ScheduleFields day={scheduleDay} time={scheduleTime} onDay={setScheduleDay} onTime={setScheduleTime}
            duration={duration} onDuration={setDuration}/>}
          <div className="visit-notes">
            <AutoNotes label="Preparation Notes / Checklist" id="visit-preparation-notes" value={notes} onChange={setNotes}
              maxLength={1500} placeholder="Add visit details or a preparation checklist"/>
            <div className="visit-chips"><div aria-label="Insert checklist item" role="group">
              {notesInserts.map(item=><button className="secondary" type="button" key={item}
                disabled={notes.length+item.length+3>1500} onClick={()=>{
                  setNotes(current=>current.trim()?current+'\n• '+item:'• '+item);
                  document.getElementById('visit-preparation-notes')?.focus();
                }}>+ {item}</button>)}
            </div></div>
          </div>
        </>}
        {planning&&<LocationPreview label="Check Current Location"/>}
        {!planning&&<LocationCard point={point} radius={radius} retry={()=>void location.capture()} sitePending={sitePending} targetReady={hasTarget}
          exception={exception} change={setException} reason={reason} changeReason={setReason}/>}
        {error&&<p role="alert" className="error">{error}</p>}
      </div>
      <footer className="visit-check-footer"><button className="secondary" type="button" onClick={cancel} disabled={busy||contactBusy}>Cancel</button>
        <button type="submit" disabled={!canSubmit}><AviIcon name={planning?"calendar":"check"} size={15}/>{planning?(busy?"Scheduling…":"Schedule Visit"):(busy?"Checking in…":"Confirm Check-In")}</button></footer>
    </form>
  </LeadDialog>;
}
