import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../../packages/domain/database.types';
import { AviIcon } from './AviIcon';

export type ExpenseFormContext = { db: SupabaseClient<Database>; organization: string };
type Choice = { id: string; name: string; kind: string; visited_at?: string|null };
const referenceTypes = [
  ['account','Hospital / Customer'], ['visit','Field Visit'], ['lead','Lead'], ['tender','Tender'],
] as const;

export function ExpenseContext({ context, selected, update, allowVisits = false, compact = false, selectedName }: {
  context: ExpenseFormContext; selected: string[]; update: (ids: string[]) => void; allowVisits?: boolean; compact?:boolean; selectedName?:string;
}) {
  const [kind,setKind] = useState(compact?'all':'account');
  const [search,setSearch] = useState('');
  const [rows,setRows] = useState<{key:string;items:Choice[]}>();
  const [labels,setLabels] = useState<Record<string,string>>({});
  const [problem,setProblem] = useState(false);
  const [open,setOpen] = useState(false);
  const { db, organization } = context;
  const key=kind+'\n'+search;
  const unresolved=selected.filter(id=>!labels[id]).join(',');
  useEffect(()=>{
    if (!open && !unresolved) return;
    let current=true;
    const types=referenceTypes.filter(([value])=>allowVisits||value!=='visit').map(([value])=>value);
    const look = async (referenceKind:string,term:string) => {
      const result=await db.rpc('expense_entry_options', {
        p_org:organization,p_kind:referenceKind,p_search:term,p_date:null,p_category:null,p_geography:null,p_vehicle:null,p_employee:null,
      });
      if(result.error)throw result.error;
      return (result.data as Omit<Choice,'kind'>[]??[]).map(row=>({...row,kind:referenceKind}));
    };
    const timer=window.setTimeout(()=>{
      if(open)void Promise.all((kind==='all'?['visit','lead','account']:[kind]).map(type=>look(type,search.trim()))).then(groups=>{
        if(!current)return;
        const items=groups.flat();
        setProblem(false);setRows({key,items});
        setLabels(old=>({...old,...Object.fromEntries(items.map(row=>[row.id,row.name]))}));
      },()=>{if(current){setProblem(true);setRows({key,items:[]});}});
      if(unresolved)void Promise.allSettled(unresolved.split(',').slice(0,5).flatMap(id=>types.map(type=>look(type,id)))).then(results=>{
        if(!current)return;
        const found=results.flatMap(result=>result.status==='fulfilled'?result.value:[]);
        if(found.length)setLabels(old=>({...old,...Object.fromEntries(found.map(row=>[row.id,row.name]))}));
      });
    },150);
    return ()=>{current=false;window.clearTimeout(timer);};
  },[db,organization,kind,search,key,open,allowVisits,unresolved]);

  const choices=rows?.key===key?rows.items:[];
  const contents=<>
    {selected.map((id,index)=><div key={id} className="expense-linked-pill">
      <AviIcon name="pin"/><span>{selectedName??labels[id]??(compact?'Linked field record':`Linked record ${index+1}`)}</span>
      <button type="button" className="secondary" aria-label="Remove link" onClick={()=>update(selected.filter(value=>value!==id))}>×</button>
    </div>)}
    {open&&(!compact||!selected.length)&&<>
      {!compact&&<div className="expense-choice-pills" role="group" aria-label="Record type">
        {referenceTypes.filter(([value])=>allowVisits||value!=='visit').map(([value,label])=><button type="button"
          key={value} className="secondary" aria-pressed={kind===value} onClick={()=>{setKind(value);setSearch('');}}>{label}</button>)}
      </div>}
      <input type="search" aria-label={compact?'Search hospitals or visits':'Search CRM records'}
        placeholder={compact?'Search hospitals or visits…':'Search records…'} value={search} onChange={event=>setSearch(event.target.value)}/>
      <div className="expense-picker-options" aria-label="Matching records">
        {choices.filter(row=>!selected.includes(row.id)).slice(0,20).map(row=><button key={row.id} type="button" className="secondary"
          disabled={selected.length>=30} onClick={()=>{update([...selected,row.id]);if(compact)setOpen(false);setSearch('');}}>
          <AviIcon name={row.kind==='visit'?'calendar':'building'}/>{row.name}
        </button>)}
      </div>
      {problem?<p role="alert">Related records could not be loaded.</p>:rows?.key!==key?<small>Searching…</small>:
        !choices.length&&<small>No matching records.</small>}
    </>}
  </>;
  return compact?<div className="expense-link-field">
    <span>Linked hospital, lead or visit <small>(optional)</small></span>
    {!selected.length&&<button type="button" className="secondary expense-picker-trigger" aria-expanded={open}
      onClick={()=>setOpen(value=>!value)}><AviIcon name="search"/>Find hospital, lead or visit</button>}
    {contents}
  </div>:<details className="expense-link-field" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>Add Related Record {selected.length>0&&`(${selected.length})`}</summary>{contents}
  </details>;
}

export const mileageVehicles=[['TWO_WHEELER','Two-Wheeler'],['FOUR_WHEELER','Car']] as const;

export function mileageAmount(distance:string,rate:string|null) {
  if(!rate||!/^\d{1,9}(\.\d{1,3})?$/.test(distance)||!/^\d{1,14}(\.\d{1,2})?$/.test(rate))return '';
  const scaled=(value:string,precision:number)=>{
    const [whole,fraction='']=value.split('.');
    return BigInt(whole+fraction.padEnd(precision,'0'));
  };
  const cents=(scaled(distance,3)*scaled(rate,2)+500n)/1000n;
  return `${cents/100n}.${String(cents%100n).padStart(2,'0')}`;
}

export function useMileageRates({context,category,date,geography,employee}:{
  context:ExpenseFormContext;category:string;date:string;geography:string;employee?:string;
}) {
  const [quote,setQuote]=useState<{key:string;rates:Record<string,string|null>;error:boolean}>();
  const {db,organization}=context;
  const key=[category,date,geography,employee].join(':');
  useEffect(()=>{
    if(!category||!date)return;
    let active=true;
    const timer=window.setTimeout(()=>{
      void Promise.all(mileageVehicles.map(async ([vehicle])=>{
        const result=await db.rpc('expense_entry_options',{p_org:organization,p_kind:'rate',p_search:null,p_date:date,
          p_category:category,p_geography:geography,p_vehicle:vehicle,p_employee:employee||null});
        const rule=result.data as {rate?: string;calculation?:string}|null;
        return {vehicle,error:!!result.error,rate:rule?.calculation==='mileage'&&rule.rate!=null?String(rule.rate):null};
      })).then(results=>{
        if(active)setQuote({key,rates:Object.fromEntries(results.map(item=>[item.vehicle,item.rate])),error:results.some(item=>item.error)});
      },()=>{if(active)setQuote({key,rates:{},error:true});});
    },130);
    return ()=>{active=false;window.clearTimeout(timer);};
  },[db,organization,category,date,geography,employee,key]);
  return quote?.key===key?quote:undefined;
}

export function MileagePreview({ context, category, date, geography, vehicle, distance, employee }: {
  context: ExpenseFormContext; category: string; date: string; geography: string; vehicle: string; distance: string; employee?: string;
}) {
  const quote=useMileageRates({context,category,date,geography,employee});
  const rate=quote?.rates[vehicle]??null;
  const calculated=mileageAmount(distance,rate);
  return <div className="policy-fields">
    <label>Applicable rate (₹/km)<input readOnly value={rate==null?'':Number(rate).toFixed(2)} placeholder="No matching rate"/></label>
    <label>Claimed amount (₹)<input readOnly value={calculated}/></label>
    {calculated&&<p role="status">{distance} km × ₹{Number(rate).toFixed(2)} = ₹{calculated}</p>}
  </div>;
}
