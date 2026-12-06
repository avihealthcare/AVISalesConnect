import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AviIcon } from './AviIcon';
import { Avatar, AutoNotes, PriorityPicker, ScheduleFields } from './FieldControls';
import { LeadDialog } from './LeadEditor';
import { indiaDay, localInstant, saveField, taskTypes, type FieldDb, type FieldSnapshot, type References } from './fieldModel';

const mainTypes=[
  ['Customer Call','Customer Call','call'],['Tender Submission','Tender Submission','receipt'],
  ['Hospital Visit','Follow-up Visit','users'],['Send Quotation','Quote / Proposal','tasks'],['Internal Approval','Internal Admin','gear'],
] as const;
const recordModes=[['account','Hospital / Account'],['lead','Active Lead'],['tender','Tender']] as const;
type Related=References['related'][number];

export function taskTypeLabel(value:string) {
  return mainTypes.find(([type])=>type===value)?.[1]??value;
}

export function TaskCreate({db,org,workspace,day,close,onSaved}:{
  db:FieldDb;org:string;workspace:FieldSnapshot;day?:string;close:()=>void;onSaved:()=>void;
}) {
  const [title,setTitle]=useState('');
  const [taskType,setTaskType]=useState('Customer Call');
  const [moreTypes,setMoreTypes]=useState(false);
  const [priority,setPriority]=useState('Medium');
  const [mode,setMode]=useState('account');
  const [query,setQuery]=useState('');
  const [related,setRelated]=useState<Related>();
  const [matches,setMatches]=useState<Related[]>([]);
  const [loading,setLoading]=useState(true);
  const [searchError,setSearchError]=useState(false);
  const [revision,retry]=useState(0);
  const [assignee,setAssignee]=useState(workspace.actor);
  const [searchTeam,setSearchTeam]=useState(false);
  const [assigneeQuery,setAssigneeQuery]=useState('');
  const [date,setDate]=useState(day??indiaDay());
  const [time,setTime]=useState('10:00');
  const [notes,setNotes]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const request=useRef<{key:string;body:string} | undefined>(undefined);
  const pending=useRef(false);
  const recordsInput=useRef<HTMLInputElement>(null);

  useEffect(()=>{
    if(related||mode==='none')return;
    let active=true;
    setLoading(true);setMatches([]);setSearchError(false);
    const timer=window.setTimeout(()=>{
      void db.rpc('field_reference_data',{p_org:org,p_mode:'task',p_search:query.trim()}).then(result=>{
        if(!active)return;
        setLoading(false);
        if(result.error){setSearchError(true);return;}
        setMatches((result.data as unknown as References).related);
      },()=>{if(active){setLoading(false);setSearchError(true);}});
    },query.trim()?150:0);
    return ()=>{active=false;window.clearTimeout(timer);};
  },[db,org,mode,query,related,revision]);

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(pending.current||!title.trim())return;
    const input={title:title.trim(),task_type:taskType,priority,related:related?.id??null,
      owner:assignee,starts_at:localInstant(date+'T'+time),notes:notes.trim()};
    const body=JSON.stringify(input);
    if(request.current?.body!==body)request.current={body,key:crypto.randomUUID()};
    pending.current=true;setBusy(true);setError('');
    try {
      const result=await saveField(db,org,'task','create',request.current.key,input);
      if(result.error)setError(result.error.message);
      else onSaved();
    } catch {setError('The task save could not be confirmed. Retry with the same details.');}
    finally {pending.current=false;setBusy(false);}
  }

  const people=[{id:workspace.actor,name:'Me'},...workspace.team];
  const matchingPeople=searchTeam?people.filter(person=>person.name.toLowerCase().includes(assigneeQuery.trim().toLowerCase())):
    people.filter((person,index)=>index<4||person.id===assignee);
  const results=matches.filter(item=>mode==='other'
    ? !recordModes.some(([kind])=>kind===item.kind)
    : item.kind===mode).slice(0,12);
  const closeModal=()=>{if(!pending.current)close();};
  return <LeadDialog title="Create Task" subtitle="Assign a follow-up, tender action, or customer call" className="visit-check-in task-create" onClose={closeModal}>
    <form className="visit-check-form" onSubmit={submit}>
      <div className="visit-check-body">
        <label>Task Title<input value={title} onChange={event=>setTitle(event.target.value)} maxLength={180} required
          placeholder="e.g., Follow up on NICU Radiant Warmer tender quote"/></label>
        <fieldset className="visit-chips"><legend>Task Type</legend><div>
          {mainTypes.map(([value,label,icon])=><button className="secondary" type="button" key={value} aria-pressed={taskType===value}
            onClick={()=>setTaskType(value)}><AviIcon name={icon}/>{label}</button>)}
          <button className="secondary visit-add-contact" type="button" aria-expanded={moreTypes}
            onClick={()=>setMoreTypes(value=>!value)}>{moreTypes?'Fewer types':'More types'}</button>
          {moreTypes&&taskTypes.filter(type=>!mainTypes.some(([value])=>value===type)).map(value=>
            <button className="secondary" type="button" key={value} aria-pressed={taskType===value} onClick={()=>setTaskType(value)}>{value}</button>)}
          {!moreTypes&&!mainTypes.some(([value])=>value===taskType)&&<button className="secondary" type="button" aria-pressed="true"
            onClick={()=>setMoreTypes(true)}>{taskType}</button>}
        </div></fieldset>
        <PriorityPicker value={priority} onChange={setPriority}/>
        <fieldset className="task-link-picker"><legend>Link to Record</legend>
          <div className="visit-segments">
            {recordModes.map(([value,label])=><button className="secondary" type="button" key={value} aria-pressed={mode===value}
              onClick={()=>{if(mode!==value){setMode(value);setRelated(undefined);setQuery('');}}}>{label}</button>)}
          </div>
          {related?<div className="task-attachment"><AviIcon name="attach"/><strong>{related.name}</strong>
            <button type="button" className="secondary" aria-label="Remove linked record"
              onClick={()=>{setRelated(undefined);setQuery('');requestAnimationFrame(()=>recordsInput.current?.focus());}}>×</button></div>:
            mode!=='none'&&<div className="visit-search">
              <label className="field-search-input"><span className="avi-sr-only">Search linked records</span><AviIcon name="search"/>
                <input ref={recordsInput} type="search" placeholder="Search records…" value={query} maxLength={120}
                  onChange={event=>{setMatches([]);setLoading(true);setQuery(event.target.value);}}/></label>
              {loading?<small role="status">Searching…</small>:searchError?<small role="alert">Could not load records.
                <button type="button" className="link" onClick={()=>retry(value=>value+1)}>Retry</button></small>:
                !results.length?<small role="status">No matching records.</small>:<div className="visit-search-results" aria-label="Matching records">
                  {results.map(item=><button key={item.id} className="secondary" type="button" onClick={()=>setRelated(item)}>{item.name}</button>)}
                </div>}
            </div>}
          <div className="task-link-options">
            <button className="link" type="button" aria-pressed={mode==='none'} onClick={()=>{setMode('none');setRelated(undefined);setQuery('');}}>No linked record</button>
            <button className="link" type="button" aria-pressed={mode==='other'} onClick={()=>{if(mode!=='other'){setMode('other');setRelated(undefined);setQuery('');}}}>Other records</button>
          </div>
        </fieldset>
        <fieldset className="visit-chips"><legend>Assign To</legend>
          {searchTeam&&<label className="task-assignee-search">Search Assignee<input type="search" value={assigneeQuery}
            onChange={event=>setAssigneeQuery(event.target.value)}/></label>}
          <div>{matchingPeople.map(person=><button key={person.id} className="secondary" type="button" aria-pressed={assignee===person.id}
            onClick={()=>setAssignee(person.id)}><Avatar name={person.name}/>{person.name}</button>)}
          {people.length>4&&<button className="secondary visit-add-contact" type="button" aria-expanded={searchTeam}
            onClick={()=>{setSearchTeam(value=>!value);setAssigneeQuery('');}}>{searchTeam?'Close Assignee Search':'+ Search Assignee'}</button>}</div>
          {searchTeam&&!matchingPeople.length&&<small role="status">No matching assignees.</small>}
        </fieldset>
        <ScheduleFields day={date} time={time} onDay={setDate} onTime={setTime}/>
        <AutoNotes label="Notes / Description" value={notes} onChange={setNotes} maxLength={2000} placeholder="Add context or next steps"/>
        {error&&<p role="alert" className="error">{error}</p>}
      </div>
      <footer className="visit-check-footer"><button className="secondary" type="button" onClick={closeModal} disabled={busy}>Cancel</button>
        <button type="submit" disabled={busy||!title.trim()}><AviIcon name="add"/>{busy?'Creating…':'Create Task'}</button></footer>
    </form>
  </LeadDialog>;
}
