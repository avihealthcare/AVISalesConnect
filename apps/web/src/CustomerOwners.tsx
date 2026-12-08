import {useRef,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {Database} from '../../../packages/domain/database.types';
import {Avatar} from './FieldControls';
import {LeadDialog} from './LeadEditor';
import {accountOwners,type Customer,type CustomerOwner,type Option} from './customerModel';

export function OwnerChips({owners,limit=2}:{owners:CustomerOwner[];limit?:number}) {
  if(!owners.length)return <span className="muted">Unassigned</span>;
  return <div className="customer-owner-chips">{owners.slice(0,limit).map(owner=><span className="customer-owner-chip" key={owner.id}>
    <Avatar name={owner.name}/>{owner.name}
  </span>)}{owners.length>limit&&<span title={owners.slice(limit).map(owner=>owner.name).join(', ')}>+{owners.length-limit}</span>}</div>;
}

export function CustomerOwners({db,organization,customers,staff,close,saved}:{
  db:SupabaseClient<Database>;organization:string;customers:Customer[];staff:Option[];close:()=>void;saved:(count:number)=>void;
}) {
  const single=customers.length===1;
  const existing=single?accountOwners(customers[0]):[];
  const [mode,setMode]=useState(single?'replace':'add');
  const [owners,setOwners]=useState<string[]>(()=>existing.map(owner=>owner.id));
  const [search,setSearch]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const sending=useRef(false);
  const request=useRef<{body:string;key:string}>(null);
  const selectable=mode==='replace'?[...new Map([...staff,...existing].map(person=>[person.id,person])).values()]:staff;
  const options=selectable.filter(person=>person.name.toLowerCase().includes(search.trim().toLowerCase()));
  async function save() {
    if(sending.current)return;
    const input={mode,owners,accounts:customers.map(item=>item.id)};
    const body=JSON.stringify(input);
    if(request.current?.body!==body)request.current={body,key:crypto.randomUUID()};
    sending.current=true;setBusy(true);setError('');
    try {
      const result=await db.rpc('command_customer_master',{p_org:organization,p_action:'assign_owners',p_key:request.current.key,p_input:input});
      if(result.error){setError(result.error.message);return;}
      saved((result.data as {updated:number}).updated);
    } catch {setError('Unable to confirm the assignment. Retry with the same owners.');}
    finally {sending.current=false;setBusy(false);}
  }
  return <LeadDialog title="Assign Account Owners" onClose={()=>{if(!busy)close();}}>
    <form className="lead-form customer-owner-editor" onSubmit={event=>{event.preventDefault();void save();}}>
      <p>{single?customers[0].name:`${customers.length} selected customers`}</p>
      <div className="customer-owner-modes" role="group" aria-label="Assignment mode">{[['add','Add to existing owners'],['replace','Replace existing owners']].map(([value,label])=>
        <button className="secondary" type="button" key={value} disabled={busy} aria-pressed={mode===value}
          onClick={()=>{setMode(value);setOwners(value==='replace'?existing.map(owner=>owner.id):[]);}}>{label}</button>)}</div>
      <label>Search salespeople<input type="search" value={search} onChange={event=>setSearch(event.target.value)}/></label>
      <fieldset className="customer-owner-options"><legend>Account owners</legend>
        {options.map(person=><label className="lead-check" key={person.id}><input type="checkbox" disabled={busy}
          checked={owners.includes(person.id)} onChange={event=>setOwners(current=>event.target.checked?[...current,person.id]:current.filter(id=>id!==person.id))}/>
          <Avatar name={person.name}/>{person.name}</label>)}
        {!options.length&&<p>No salespeople match this search.</p>}
      </fieldset>
      {mode==='replace'&&!owners.length&&<p className="muted">Saving with nobody selected removes all account owners.</p>}
      {error&&<p role="alert" className="error">{error}</p>}
      <div className="lead-form-actions"><button className="secondary" type="button" disabled={busy} onClick={close}>Cancel</button>
        <button type="submit" disabled={busy||mode==='add'&&!owners.length}>{busy?'Saving…':'Save Account Owners'}</button></div>
    </form>
  </LeadDialog>;
}
