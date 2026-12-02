import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../../packages/domain/database.types';

export type ExpenseFormContext = { db: SupabaseClient<Database>; organization: string };
type Choice = { id: string; name: string };
const referenceTypes = [
  ['account','Hospital / Customer'], ['visit','Field Visit'], ['lead','Lead'], ['tender','Tender'],
] as const;

export function ExpenseContext({ context, selected, update, allowVisits = false }: {
  context: ExpenseFormContext; selected: string[]; update: (ids: string[]) => void; allowVisits?: boolean;
}) {
  const [kind,setKind] = useState<string>('account');
  const [search,setSearch] = useState('');
  const [rows,setRows] = useState<{key:string;items:Choice[]}>();
  const [labels,setLabels] = useState<Record<string,string>>({});
  const [problem,setProblem] = useState(false);
  const [open,setOpen] = useState(false);
  const { db, organization } = context;
  useEffect(()=>{
    if (!open && !selected.length) return;
    let current=true;
    const look = (referenceKind: string, term: string) => db.rpc('expense_entry_options', {
      p_org:organization,p_kind:referenceKind,p_search:term,p_date:null,p_category:null,p_geography:null,p_vehicle:null,p_employee:null,
    });
    const timeout=window.setTimeout(()=>{
      void look(kind,search).then(result=>{
        if(!current)return;
        setProblem(!!result.error);
        const list=(result.data??[]) as Choice[];
        setRows({key:kind+'\n'+search,items:list});
        setLabels(old=>({...old,...Object.fromEntries(list.map(row=>[row.id,row.name]))}));
      });
      if(!open&&allowVisits&&selected[0]) void look('visit',selected[0]).then(result=>{
        if(!current||result.error)return;
        const list=(result.data??[]) as Choice[];
        setLabels(old=>({...old,...Object.fromEntries(list.map(row=>[row.id,row.name]))}));
      });
    },180);
    return ()=>{current=false;clearTimeout(timeout);};
  },[db,organization,kind,search,open,allowVisits,selected.length,selected[0]]);
  return <details open={open} onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Add Related Record {selected.length>0&&`(${selected.length})`}</summary>
    {selected.map((id,index)=><div key={id} className="lead-actions">
      <span>{labels[id]??`Linked record ${index+1}`}</span>
      <button type="button" className="link" onClick={()=>update(selected.filter(value=>value!==id))}>Remove link</button>
    </div>)}
    <div className="policy-fields">
      <label>Record type<select value={kind} onChange={event=>{setKind(event.target.value);setSearch('');}}>
        {referenceTypes.filter(([value])=>allowVisits||value!=='visit').map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Search CRM records<input type="search" value={search} onChange={event=>setSearch(event.target.value)}/></label>
      <label>Add related record<select value="" disabled={selected.length>=30} onChange={event=>{
        if(event.target.value)update([...selected,event.target.value]);
      }}><option value="">{rows?.key===kind+'\n'+search?'Choose a record':'Loading records…'}</option>
        {(rows?.key===kind+'\n'+search?rows.items:[]).filter(row=>!selected.includes(row.id)).map(row=>
        <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
    </div>
    {problem&&<p className="error" role="alert">Related records could not be loaded.</p>}
  </details>;
}

export function MileagePreview({ context, category, date, geography, vehicle, distance, employee }: {
  context: ExpenseFormContext; category: string; date: string; geography: string; vehicle: string; distance: string; employee?: string;
}) {
  const [quote,setQuote]=useState<{key:string;rate:number|null}>();
  const {db,organization}=context;
  const key=[category,date,geography,vehicle,employee].join(':');
  useEffect(()=>{
    if(!category||!date||!vehicle)return;
    let current=true;
    const timer=window.setTimeout(()=>{
      void db.rpc('expense_entry_options',{p_org:organization,p_kind:'rate',p_search:null,p_date:date,
        p_category:category,p_geography:geography,p_vehicle:vehicle,p_employee:employee||null}).then(result=>{
        if(!current)return;
        const rule=result.data as {rate?: string;calculation?:string}|null;
        setQuote({key,rate:!result.error&&rule?.calculation==='mileage'&&rule.rate!=null?Number(rule.rate):null});
      });
    },180);
    return ()=>{current=false;clearTimeout(timer);};
  },[db,organization,category,date,geography,vehicle,employee,key]);
  const rate=quote?.key===key?quote.rate:null;
  return <div className="policy-fields">
    <label>Applicable rate (₹/km)<input readOnly value={rate==null?'':rate.toFixed(2)} placeholder="No matching rate"/></label>
    <label>Claimed amount (₹)<input readOnly value={rate==null||!distance?'':(Number(distance)*rate).toFixed(2)}/></label>
    {rate!=null&&Number(distance)>0&&<p role="status">{distance} km × ₹{rate.toFixed(2)} = ₹{(Number(distance)*rate).toFixed(2)}</p>}
  </div>;
}
