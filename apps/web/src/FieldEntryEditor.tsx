import { useLocationCapture } from './LocationCapture';
import { formatCoordinates, toGps } from './lib/geolocation';
import { RecordFiles } from './RecordFiles';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import type {Json} from '../../../packages/domain/database.types';
import type {QuickLaunch} from './MobileNavigation';
import {ScheduleFields} from './FieldControls';
import {LeadDialog} from './LeadEditor';
import {addDays,attendanceStatuses,clockInput,emptyReferences,fields,gpsCondition,indiaDay,localInstant,saveField,
  visitOutcomes,type Entry,type FieldDb,type FieldKind,type FieldSnapshot,type Option,type References} from './fieldModel';

export type FieldEdit={action:'start'|'finish'|'create'|'correction'|'review'|'review_location'|'acknowledge'|'begin'|'complete'|'cancel'|'reschedule';
  entry?:Entry;correction?:{id:string;member_name:string;day:string};plan?:Entry;day?:string;owner?:string;lead?: QuickLaunch['lead']};
const startTitles={attendance_session:'Start Working Day',visit:'Check In to Visit',visit_plan:'Plan Visit',task:'Create Task'};

function Choices({label,name,choices}:{label:string;name:string;choices:Option[]}) {
  return <fieldset className="field-choices"><legend>{label}</legend>{choices.length?choices.map(item=>
    <label key={item.id} className="lead-check"><input type="checkbox" name={name} value={item.id}/>{item.name}</label>)
    :<p className="muted">No records available.</p>}</fieldset>;
}
function ChoiceChips({label,name,values,required=false}:{label:string;name:string;values:string[];required?:boolean}) {
  return <fieldset className="field-radio-chips"><legend>{label}</legend><div>
    {values.map((value,index)=><label key={value}><input type="radio" name={name} value={value==='Keep existing status'?'':value} required={required} defaultChecked={!required&&!index}/><span>{value}</span></label>)}
  </div></fieldset>;
}
export function FieldEntryEditor({db,org,kind,edit,workspace,close,onSaved}:{db:FieldDb;org:string;kind:FieldKind;edit:FieldEdit;
  workspace:FieldSnapshot;close:()=>void;onSaved:(result:{id:string|null;lead?:{id:string;number:string}|null})=>void}) {
  const {action,entry,plan,correction}=edit;
  const account=entry?.account_id??plan?.account_id??'';
  const site=entry?.parent_id??plan?.parent_id??'';
  const [scheduleDay,setScheduleDay]=useState(()=>clockInput(entry?.planned_at).slice(0,10)||indiaDay());
  const [scheduleTime,setScheduleTime]=useState(()=>clockInput(entry?.planned_at).slice(11)||'10:00');
  const [duration,setDuration]=useState(()=>entry?.planned_at&&entry.ended_at?
    Math.max(1,Math.round((Date.parse(entry.ended_at)-Date.parse(entry.planned_at))/60_000)):30);
  const [correctionDay,setCorrectionDay]=useState(edit.day??indiaDay());
  const [overnight,setOvernight]=useState(false);
  const [refs,setRefs]=useState<References>(emptyReferences);
  const [quickContact,setQuickContact]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [revision,refresh]=useState(0);
  const [requestError,setRequestError]=useState(false);
  const command=useRef<{key:string;body:string}|undefined>(undefined);
  const contactRequest=useRef<{key:string;body:string}|undefined>(undefined);
  const checkout=kind==='visit'&&action==='finish';
  const location=useLocationCapture(checkout,'visit');
  const checkoutFix=location.result?.permission==='granted'?location.result.fix:undefined;
  const locationError=location.result&&location.result.permission!=='granted'?location.result.message:'';
  const submitting=useRef(false);
  const requiresRefs=kind==='visit'&&action==='finish';
  useEffect(()=>{
    if(!requiresRefs)return;
    let current=true;
    setRequestError(false);
    const timer=window.setTimeout(()=>{
      void db.rpc('field_reference_data',{p_org:org,p_mode:kind,p_account:account||null}).then(result=>{
        if(!current)return;
        if(result.error)setRequestError(true);
        else setRefs(result.data as unknown as References);
      });
    },150);
    return ()=>{current=false;window.clearTimeout(timer);};
  },[db,org,kind,account,requiresRefs,revision]);
  const core=action==='create'||action==='start';
  const headline=action==='finish'?(kind==='visit'?'Check Out & Complete Report':'End Working Day'):
    action==='correction'?'Request Correction':action==='review'?'Review Attendance Correction':action==='review_location'?'Review Location Exception':
      action==='acknowledge'?'Acknowledge Report':core?startTitles[kind]:
        ({begin:'Start Task',complete:'Complete Task',cancel:'Cancel Task',reschedule:'Reschedule'} as const)[action];
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(busy||submitting.current||location.capturing||quickContact)return;
    const form=event.currentTarget;
    const values=fields(form);
    const formValues=new FormData(form);
    const list=(name:string)=>formValues.getAll(name).map(String);
    const purpose=values.purpose||plan?.title;
    const requestedOutDay=overnight?addDays(correctionDay,1):correctionDay;
    const startsAt=action==='reschedule'?scheduleDay+'T'+scheduleTime:action==='correction'&&values.starts_at?correctionDay+'T'+values.starts_at:values.starts_at;
    const startMs=Date.parse(localInstant(startsAt));
    const plannedEnd=action==='reschedule'&&kind==='visit_plan'&&Number.isFinite(startMs)
      ? new Date(startMs+duration*60_000).toISOString():null;
    const endsAt=action==='correction'&&values.ends_at?requestedOutDay+'T'+values.ends_at:values.ends_at;
    submitting.current=true;setBusy(true);setError('');
    try {
      let evidence=location.result;
      const fix=toGps(checkoutFix);
      if(checkout&&(!evidence||fix&&gpsCondition(fix,false,undefined,0)==='Stale GPS')){
        evidence=await location.capture();
        if(!evidence||evidence.permission!=='granted')return;
      }
      const input:Json={
        ...values,
        id:entry?.id??correction?.id??null,version:entry?.version??null,plan:plan?.id??null,
        title:values.title??purpose??null,
        account:account||null,site:site||null,
        related:values.related||null,owner:edit.owner??values.owner??null,day:values.day||edit.day||null,
        starts_at:localInstant(startsAt),ends_at:plannedEnd??localInstant(endsAt),follow_up:localInstant(values.follow_up),
        ...(checkout?{gps:toGps(evidence?.permission==='granted'?evidence.fix:undefined)??null,permission:evidence?.permission??'skipped'}:{}),
        contacts:list('contacts'),products:list('products'),leads:list('leads'),new_lead:values.new_lead==='on',
      };
      const serialized=JSON.stringify(input);
      if(command.current?.body!==serialized)command.current={key:crypto.randomUUID(),body:serialized};
      const result=await saveField(db,org,kind,action,command.current.key,input);
      if(result.error){setError(result.error.message);return;}
      onSaved(result.data as {id:string|null;lead?:{id:string;number:string}|null});
    } catch {setError('The save could not be confirmed. Try again with the same details.');}
    finally {submitting.current=false;setBusy(false);}
  }
  async function addContact(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!account||busy)return;
    const data=fields(event.currentTarget);
    const body={fields:{name:data.name,account,phone:data.phone,email:data.email},links:[{account}]};
    const serialized=JSON.stringify(body);
    if(contactRequest.current?.body!==serialized)contactRequest.current={key:crypto.randomUUID(),body:serialized};
    setBusy(true);setError('');
    try {
      const result=await db.rpc('command_customer_master',{p_org:org,p_action:'contact_create',p_key:contactRequest.current.key,p_input:body});
      if(result.error){setError(result.error.message);return;}
      setQuickContact(false);refresh(value=>value+1);
    } catch {setError('The contact save could not be confirmed. Try again.');}
    finally {setBusy(false);}
  }
  const quickAdd=kind==='visit'&&action==='finish'&&Boolean(account)&&workspace.can_contact;
  return <LeadDialog title={headline} onClose={()=>{if(!busy)close();}}>
    <div className="lead-form">
      {(entry||plan)&&<p className="muted">{(entry??plan)?.title} · {(entry??plan)?.account_name??'Visit record'}</p>}
      <form hidden={quickContact} onSubmit={submit}>
        <div className="lead-form-grid">
          {action==='reschedule'&&<div className="lead-span"><ScheduleFields day={scheduleDay} time={scheduleTime}
            onDay={setScheduleDay} onTime={setScheduleTime} duration={kind==='visit_plan'?duration:undefined} onDuration={setDuration}/></div>}
          {kind==='visit'&&action==='finish'&&<>
            <div className="lead-span"><ChoiceChips name="outcome" label="Meeting Outcome *" values={visitOutcomes} required/></div>
            <label>Next action<input name="next_action" maxLength={200}/></label>
            <label>Next follow-up date and time (IST)<input type="datetime-local" name="follow_up"/></label>
            <label className="lead-span">Checkout notes<textarea name="checkout_notes" rows={2} maxLength={2500}/></label>
            <label>Customer requirements<textarea name="requirements" rows={3} maxLength={2500}/></label>
            <label>Competitor information<textarea name="competition" rows={3} maxLength={1500}/></label>
          </>}
          {action==='correction'&&<>
            <label>Attendance date<input name="day" type="date" required max={indiaDay()} value={correctionDay}
              onChange={event=>setCorrectionDay(event.target.value)}/></label>
            <div className="lead-span"><ChoiceChips name="status" label="Requested status" values={['Keep existing status',...attendanceStatuses]}/></div>
            <label>Requested punch-in (IST)<input name="starts_at" type="time"/></label>
            <label>Requested punch-out (IST)<input name="ends_at" type="time"/></label>
            <label className="lead-check"><input type="checkbox" checked={overnight} onChange={event=>setOvernight(event.target.checked)}/> Punch-out was the following day</label>
          </>}
          {(action==='review'||action==='review_location')&&<>
            <p>{correction?.member_name??entry?.owner_name} · {correction?.day??(entry?.planned_at&&indiaDay(entry.planned_at))}</p>
            {action==='review_location'&&<p>{[entry?.details.start_evidence?.exception,entry?.details.end_evidence?.exception].filter(Boolean).join(' · ')||
              (entry?.details.overnight?'Overnight working day':'Location evidence needs review')}</p>}
            <ChoiceChips label="Decision" name="status" values={['Approved','Rejected']}/>
          </>}
          {['correction','review','review_location','reschedule','complete','cancel','acknowledge'].includes(action)&&
            <label className="lead-span">{({review:'Review comments',review_location:'Review comments',correction:'Justification',complete:'Completion notes',reschedule:'Reschedule reason',
              cancel:'Cancellation reason',acknowledge:'Manager feedback'} as Record<string,string>)[action]}
              <textarea name="reason" required={action!=='acknowledge'} minLength={action==='acknowledge'?0:3} maxLength={1000} rows={3}/></label>}
        </div>
        {kind==='visit'&&action==='finish'&&<>
          <div className="field-report-picks"><Choices label="Contacts met" name="contacts" choices={refs.contacts}/>
            <Choices label="Products discussed" name="products" choices={refs.products}/>
            <Choices label="Link existing leads" name="leads" choices={refs.leads}/>
          </div>
          {quickAdd&&<button type="button" className="secondary" onClick={()=>setQuickContact(true)}>+ Quick Add Contact</button>}
          {workspace.can_lead&&<label className="lead-check"><input name="new_lead" type="checkbox"/>Create New Lead from Visit</label>}

        </>}
        {checkout&&<fieldset className="field-location"><legend>Location evidence</legend>
          <p role="status">{location.capturing?'Capturing GPS location…':checkoutFix?
            `GPS captured (±${Math.round(checkoutFix.accuracy)} m) · ${formatCoordinates(checkoutFix.latitude,checkoutFix.longitude)}`:
            locationError||'Location can be captured when you check out.'}</p>
          <button className="secondary" type="button" disabled={location.capturing||busy} onClick={()=>void location.capture()}>
            {locationError?'Retry GPS':'Capture Location'}</button>
          {locationError&&<p className="field-warning">You can finish checkout without coordinates. The visit will show a location exception.</p>}
          {(locationError||checkoutFix&&checkoutFix.accuracy>100)&&<label>Location exception note (optional)<textarea name="exception" rows={2} maxLength={500}/></label>}
        </fieldset>}
        {requestError&&<p className="muted">Related records could not be loaded.</p>}
        <div className="lead-form-actions"><button className="secondary" type="button" onClick={close} disabled={busy}>Cancel</button>
          <button disabled={busy||location.capturing}>{busy?'Saving…':headline}</button></div>
      </form>
      {kind==='visit'&&action==='finish'&&entry&&!quickContact&&(workspace.can_attach||workspace.can_download)&&
        <RecordFiles db={db} organization={org} record={entry.id} canUpload={workspace.can_attach}/>}
      {quickContact&&<form onSubmit={addContact}>
        <label>Contact name<input name="name" required maxLength={150}/></label>
        <label>Mobile number<input name="phone" type="tel" maxLength={32}/></label>
        <label>Email address<input name="email" type="email" maxLength={254}/></label>
        <div className="lead-form-actions"><button type="button" className="secondary" onClick={()=>setQuickContact(false)} disabled={busy}>Back</button>
          <button disabled={busy}>Save Contact</button></div>
      </form>}
      {error&&<p role="alert" className="error">{error}</p>}
    </div>
  </LeadDialog>;
}
