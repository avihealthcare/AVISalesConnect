import {useEffect,useState} from 'react';
import type {ExpenseFormContext} from './ExpenseContext';
import type {FieldSnapshot} from './fieldModel';
type Place={id:string;name:string;purpose:string;kind:string};
export function ExpenseDestination({context,date,value,change,choose}:{context:ExpenseFormContext;date:string;value:string;change:(text:string)=>void;choose:(place:Place)=>void}){
  const [places,setPlaces]=useState<Place[]>([]);
  const [open,setOpen]=useState(false);
  const {db,organization}=context;
  useEffect(()=>{
    if(!open)return;
    let live=true;
    const timer=setTimeout(async()=>{
      const [plans,leads,visits]=await Promise.all([
        db.rpc('field_workspace',{p_org:organization,p_kind:'visit_plan',p_query:{from:date,through:date}}),
        ...['lead','visit'].map(kind=>db.rpc('expense_entry_options',{p_org:organization,p_kind:kind,p_search:value,p_date:null,p_category:null,p_geography:null,p_vehicle:null,p_employee:null}))
      ]);
      const schedule=plans.data as unknown as FieldSnapshot|null;
      const choices:Place[]=(schedule?.rows??[]).filter(row=>row.status==='Planned'&&row.owner_id===schedule?.actor).map(row=>({
        id:row.id,name:row.account_name||row.site_name||row.title,
        purpose:row.details.purpose||row.title,kind:'Scheduled visit'
      })).filter(place=>place.name.toLowerCase().includes(value.toLowerCase()));
      for(const [result,kind] of [[leads,'Lead'],[visits,'Visit']] as const){
        for(const row of (result.data??[]) as {name:string;id:string}[])choices.push({...row,kind,purpose:kind+' · '+row.name});
      }
      if(live)setPlaces(choices.slice(0,12));
    },250);
    return ()=>{live=false;clearTimeout(timer);};
  },[db,organization,date,value,open]);
  return <div onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))setOpen(false);}}>
    <label>Travel to<input required maxLength={150} value={value} placeholder="Scheduled visit, lead or destination"
      onFocus={()=>setOpen(true)} onChange={e=>{setPlaces([]);setOpen(true);change(e.target.value);}}/></label>
    {open&&<div className="expense-picker-options">{places.map((p,i)=><button type="button" className="secondary" key={i}
      onMouseDown={e=>e.preventDefault()} onClick={()=>{choose(p);setOpen(false);}}>{p.kind} · {p.name}</button>)}</div>}
  </div>;
}
