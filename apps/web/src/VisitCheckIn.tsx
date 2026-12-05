import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { Json } from '../../../packages/domain/database.types';
import { AviIcon } from './AviIcon';
import { LeadDialog } from './LeadEditor';
import type { FieldEdit } from './FieldEntryEditor';
import { distanceInMeters, emptyReferences, saveField, visitPurposes, type FieldDb, type FieldSnapshot, type Option, type References } from './fieldModel';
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
const notesInserts=['Brochure','Demo Unit','Quotation'];
type SaveResult={id:string|null;lead?:{id:string;number:string}|null};

function locationMessage(point:VisitLocation,radius:number) {
  if(point.status==='permission_denied')return 'Location permission blocked in browser';
  if(point.status==='timeout')return 'Indoor GPS signal weak — timed out';
  if(point.status==='unavailable')return 'Location unavailable on this device or connection';
  if(point.status==='outside_geofence')return `${Math.round(point.distanceToSiteMeters!)}m from hospital (${radius}m limit)`;
  if(point.accuracyMeters!=null&&point.accuracyMeters>100)return `GPS accuracy too low · ±${Math.round(point.accuracyMeters)}m`;
  return '';
}
function LocationCard({point,radius,retry,exception,change,reason,changeReason,sitePending}:{
  point:VisitLocation;radius:number;retry:()=>void;exception:boolean;change:(value:boolean)=>void;reason:string;changeReason:(value:string)=>void;sitePending:boolean;
}) {
  const acquiring=point.status==='acquiring';
  const warning=acquiring?'':locationMessage(point,radius);
  const hint=point.status==='permission_denied'?'Allow Location in this site’s browser settings.':
    point.status==='unavailable'?'Check Location Services and use a secure HTTPS connection.':'';
  const coordinates=(value:number,positive:string,negative:string)=>Math.abs(value).toFixed(4)+'° '+(value<0?negative:positive);
  const position=point.latitude!=null&&point.longitude!=null
    ? [point.distanceToSiteMeters==null?(sitePending?'Checking site coordinates':'No site coordinates'):`${Math.round(point.distanceToSiteMeters)}m from hospital site`,
      coordinates(point.latitude,'N','S')+', '+coordinates(point.longitude,'E','W')].join(' · ') : '';
  const noSite=!sitePending&&!acquiring&&!warning&&point.distanceToSiteMeters===null;
  const title=acquiring?(point.accuracyMeters!=null?`Refining accuracy (±${Math.round(point.accuracyMeters)}m)…`:'Acquiring GPS lock…'):
    warning||`GPS Locked · ±${Math.round(point.accuracyMeters!)}m accuracy`;
  return <section className="visit-gps" data-tone={acquiring?'acquiring':warning?'warning':'locked'} aria-label="Location evidence">
    <div className="visit-gps-main">
      <span className="visit-gps-icon"><AviIcon name="pin" size={22}/></span>
      <div role="status"><strong>{title}</strong>{position&&<p>{position}</p>}{hint&&<p>{hint}</p>}
        {noSite&&<p>GPS will be saved with a location exception because the site could not be verified.</p>}
      </div>
      <button type="button" className="secondary" onClick={retry}>{warning?'Retry GPS':'Refresh'}</button>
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
      onClick={()=>change(value===item.id?'':item.id)}>{item.name}{value===item.id&&<span aria-hidden="true"> ×</span>}</button>)}
    {children}
  </div></fieldset>;
}

export function VisitCheckIn({db,org,edit,workspace,close,onSaved}:{
  db:FieldDb;org:string;edit:FieldEdit;workspace:FieldSnapshot;close:()=>void;onSaved:(result:SaveResult)=>void;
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
  const [related,setRelated]=useState(plan?.details.lead??'');
  const [provisionalName,setProvisionalName]=useState('');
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
  const notesInput=useRef<HTMLTextAreaElement>(null);
  const searchInput=useRef<HTMLInputElement>(null);
  const resultsId=useId();
  const checkInRequest=useRef<{key:string;body:string}|undefined>(undefined);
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
  const {telemetry:point,retry}=useResilientGeolocation(activeSite,radius);
  const warning=locationMessage(point,radius);
  const sitePending=Boolean(account&&(refAccount!==account||refError));
  const implicitException=point.status==='locked'&&!warning&&point.distanceToSiteMeters===null&&!sitePending;
  const canCapture=exception||point.status==='locked'&&!warning&&(point.distanceToSiteMeters!==null||implicitException);
  const hasTarget=Boolean(plan||(mode==='provisional'?provisionalName.trim():target));
  const canSubmit=hasTarget&&canCapture&&!addingContact&&!busy;
  const activePurpose=purposes.find(([value])=>value===purpose);
  const shownPurposes=extraPurposes?purposes:purposes.slice(0,6);
  const accountTitle=selectedAccount?.name??target?.name??plan?.account_name??plan?.title;
  const targetLocation=[target?.city,target?.state].filter(Boolean).join(', ');

  useEffect(()=>{
    if(plan||target||mode==='provisional')return;
    let active=true;
    setChoices([]);setHighlight(-1);setResultsState('loading');
    const timer=window.setTimeout(()=>{
      void db.rpc('visit_check_in_targets',{p_org:org,p_mode:mode,p_search:query.trim()}).then(result=>{
        if(!active)return;
        if(result.error){setResultsState('error');return;}
        setChoices(result.data as unknown as Target[]);setResultsState('success');
      },()=>{if(active)setResultsState('error');});
    },query.trim()?150:0);
    return ()=>{active=false;window.clearTimeout(timer);};
  },[db,org,plan,mode,target,query,revision]);
  useEffect(()=>{
    if(!account)return;
    let active=true;
    setRefError(false);
    void db.rpc('field_reference_data',{p_org:org,p_mode:'visit',p_account:account}).then(result=>{
      if(!active)return;
      if(result.error)setRefError(true);
      else {setRefs(result.data as unknown as References);setRefAccount(account);}
    },()=>{if(active)setRefError(true);});
    return ()=>{active=false;};
  },[db,org,account,revision]);
  useLayoutEffect(()=>{
    if(!notesInput.current)return;
    notesInput.current.style.height='auto';
    notesInput.current.style.height=Math.min(notesInput.current.scrollHeight+2,176)+'px';
  },[notes]);

  function clearTarget() {
    setTarget(undefined);setQuery('');setSite(undefined);setContact('');setRelated('');
    setRefs(emptyReferences);setRefAccount('');setRefError(false);
    setAddingContact(false);setContactError('');setChoices([]);setResultsState('loading');
  }
  function selectTarget(item:Target) {
    setTarget(item);setQuery('');setSite(undefined);setContact('');setRelated('');
    if(mode==='lead')setPurpose('Lead Follow-up');
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!canSubmit||pending.current)return;
    const validPoint=point.latitude!=null&&point.longitude!=null&&point.accuracyMeters!=null&&point.capturedAt &&
      Date.now()-Date.parse(point.capturedAt)<180_000;
    if(!validPoint&&!exception){setError('Location expired. Refresh GPS or log a location exception.');return;}
    const provisional=mode==='provisional'||mode==='lead'&&!account;
    const writtenReason=reason.trim();
    const exceptionReason=exception||implicitException
      ? writtenReason.length>=3 ? writtenReason : writtenReason ? 'Note: '+writtenReason :
        warning || (implicitException?'Site coordinates unavailable':'Location exception requested during check-in')
      : null;
    const input:Json={
      plan:plan?.id??null,account:account||null,site:selectedSite||null,
      related:(mode==='lead'?target?.id:related)||null,contact:contact||null,
      provisional,title:provisional?(target?.name??provisionalName.trim()):purpose,purpose,priority,notes:notes.trim(),
      gps:validPoint?{lat:point.latitude!,lon:point.longitude!,accuracy:point.accuracyMeters!,captured_at:point.capturedAt!}:null,
      permission:validPoint?'granted':point.status==='permission_denied'?'denied':'unavailable',
      exception:exceptionReason,latitude:validPoint?point.latitude!:null,longitude:validPoint?point.longitude!:null,
      gps_accuracy_m:validPoint?point.accuracyMeters!:null,distance_from_site_m:validPoint?point.distanceToSiteMeters:null,
      location_exception:Boolean(exceptionReason),location_exception_reason:exceptionReason,
    };
    const body=JSON.stringify(input);
    if(checkInRequest.current?.body!==body)checkInRequest.current={key:crypto.randomUUID(),body};
    pending.current=true;setBusy(true);setError('');
    try {
      const result=await saveField(db,org,'visit','start',checkInRequest.current.key,input);
      if(result.error)setError(result.error.message);
      else onSaved(result.data as SaveResult);
    } catch {setError('The check-in could not be confirmed. Retry with the same details.');}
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

  return <LeadDialog title="Check In to Visit" subtitle="Record hospital visit & verify on-site presence" className="visit-check-in" onClose={cancel}>
    <form className="visit-check-form" onSubmit={submit}>
      <div className="visit-check-body">
        {!plan&&<div className="visit-segments" role="group" aria-label="Visit target">
          {modes.map(([value,label])=><button type="button" className="secondary" key={value} aria-pressed={mode===value}
            disabled={busy||contactBusy} onClick={()=>{if(mode!==value){clearTarget();setMode(value);}}}>{label}</button>)}
        </div>}
        {mode==='provisional' ? <label>Hospital / Organisation Name<input maxLength={150} required value={provisionalName}
          onChange={event=>setProvisionalName(event.target.value)} placeholder="Enter hospital or clinic name"/></label> :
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
            <div className="visit-account-heading"><AviIcon name="building" size={20}/><div><strong>{accountTitle}</strong>
              {targetLocation&&<small>{targetLocation}</small>}
              {plan&&<small>Planned visit</small>}
            </div>{!plan&&<button type="button" className="link" disabled={busy||contactBusy} onClick={()=>{clearTarget();requestAnimationFrame(()=>searchInput.current?.focus());}}>Change</button>}</div>
            <div className="visit-account-details">
              {mode==='lead'&&target?.number&&<p className="muted">Related lead · {target.number}</p>}
              {!account&&mode==='lead'&&<p className="muted">This lead has no linked customer. Check-in uses a provisional hospital.</p>}
              {refError&&<p role="alert">Site and contact choices could not load. <button type="button" className="link" onClick={()=>reload(value=>value+1)}>Retry</button></p>}
              {account&&refAccount!==account&&!refError&&<p role="status">Loading sites and contacts…</p>}
              {account&&refAccount===account&&<>
                {plan ? plan.site_name&&<p>Site / Branch · {plan.site_name}</p> :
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
                {mode==='account'&&!plan&&<OptionChips label="Linked Lead" items={selectedRefs.leads} value={related} change={setRelated}>
                  {!selectedRefs.leads.length&&<small className="muted">No active leads for this customer</small>}
                </OptionChips>}
              </>}
            </div>
          </section>}
        {plan?<p className="muted">{[plan.details.purpose,plan.details.priority&&plan.details.priority+' priority'].filter(Boolean).join(' · ')}</p>:<>
          <fieldset className="visit-chips"><legend>Visit Purpose</legend><div>
            {shownPurposes.map(([value,label,icon])=><button className="secondary" type="button" key={value}
              aria-pressed={purpose===value} onClick={()=>setPurpose(value)}><AviIcon name={icon}/>{label}</button>)}
            {!extraPurposes&&!shownPurposes.some(([value])=>value===purpose)&&<button className="secondary" type="button" aria-pressed={true}
              onClick={()=>setExtraPurposes(true)}>{activePurpose?.[1]??purpose}</button>}
            <button className="link" type="button" aria-expanded={extraPurposes} onClick={()=>setExtraPurposes(!extraPurposes)}>
              {extraPurposes?'Fewer purposes':'More purposes'}</button>
          </div></fieldset>
          <fieldset className="visit-priority"><legend>Priority</legend><div className="visit-segments">
            {['Low','Medium','High'].map(value=><button className="secondary" type="button" key={value}
              aria-pressed={priority===value} data-priority={value} onClick={()=>setPriority(value)}><span aria-hidden="true"/>{value}</button>)}
          </div></fieldset>
          <div className="visit-notes"><label>Preparation Notes<textarea rows={2} ref={notesInput} value={notes} maxLength={1500}
            onChange={event=>setNotes(event.target.value)} placeholder="Add a checklist or details for the visit"/></label>
            <div>{notesInserts.map(item=><button className="secondary" type="button" key={item}
              disabled={notes.length+item.length+3>1500} onClick={()=>setNotes(current=>current.trim()?current+'\n• '+item:'• '+item)}>+ {item}</button>)}</div>
          </div>
        </>}
        <LocationCard point={point} radius={radius} retry={retry} sitePending={sitePending} exception={exception} change={setException} reason={reason} changeReason={setReason}/>
        {error&&<p role="alert" className="error">{error}</p>}
      </div>
      <footer className="visit-check-footer"><button className="secondary" type="button" onClick={cancel} disabled={busy||contactBusy}>Cancel</button>
        <button type="submit" disabled={!canSubmit}>{busy?'Checking in…':'Confirm Check-In'}</button></footer>
    </form>
  </LeadDialog>;
}
