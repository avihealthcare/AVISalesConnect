import {useRef,useState,type FormEvent} from 'react';
import type { Json } from '../../../packages/domain/database.types';
import { mileageVehicles as vehicles, type ExpenseFormContext } from './ExpenseContext';
import type { Revision } from './PolicySettings';

type Vehicle=typeof vehicles[number][0];

export function ExpenseMileageSettings({policy,today,context,refresh}:{policy:Revision|null;today:string;
  context:ExpenseFormContext;refresh:()=>void}) {
  const rules=policy?.settings.rules??[];
  const companyRule=(vehicle:Vehicle)=>rules.find(rule=>rule.category==='MILEAGE'&&rule.grade==='*'&&rule.geography==='*'&&
    rule.travel_type===vehicle&&rule.calculation==='mileage');
  const [rates,setRates]=useState<Record<Vehicle,string>>({
    TWO_WHEELER:companyRule('TWO_WHEELER')?.rate??'',FOUR_WHEELER:companyRule('FOUR_WHEELER')?.rate??'',
  });
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const request=useRef<{body:string;id:string}|null>(null);
  const effective=policy&&policy.effective_on>today?policy.effective_on:today;
  const wildcard=rules.find(rule=>rule.category==='MILEAGE'&&rule.grade==='*'&&rule.geography==='*'&&
    rule.travel_type==='*'&&rule.calculation==='mileage'&&(!rule.effective_to||rule.effective_to>=effective));
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(busy)return;
    const rateRules=vehicles.map(([vehicle])=>{
      const template=companyRule(vehicle)??wildcard;
      const fallback={category:'MILEAGE',grade:'*',geography:'*',calculation:'mileage' as const,partial_day:'none' as const,
        cap:null,receipt_threshold:null,tax_included:false,exception_allowed:false,travel_approval_required:false,prepayment_allowed:false};
      return {...(template??fallback),travel_type:vehicle,rate:rates[vehicle],
        effective_to:template?.effective_to&&template.effective_to>=effective?template.effective_to:null};
    });
    const settings={...(policy?.settings??{routes:[]}),
      rules:[...rules.filter(rule=>!vehicles.some(([vehicle])=>companyRule(vehicle)===rule)),...rateRules]};
    const body=JSON.stringify(settings);
    if(request.current?.body!==body)request.current={body,id:crypto.randomUUID()};
    setBusy(true);setError('');setMessage('');
    try {
      const result=await context.db.rpc('publish_operating_policy_settings',{p_org:context.organization,p_section:'expense',
        p_expected:policy?.id??null,p_effective_on:effective,p_settings:settings as Json,p_key:request.current.id});
      if(result.error){setError(result.error.message);return;}
      setMessage(effective===today?'Mileage rates updated for new field entries.':`Mileage rates updated, effective ${effective}.`);
      request.current=null;refresh();
    } catch {setError('The policy update could not be confirmed. Retry with the same values.');}
    finally {setBusy(false);}
  }
  return <form className="expense-mileage-settings" onSubmit={event=>void save(event)}>
    <h3>Fuel &amp; Mileage Reimbursement Rates</h3>
    {policy?.published_at&&<p>Last updated by {policy.published_by_name??'Administrator'} on {new Date(policy.published_at)
      .toLocaleDateString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium'})}</p>}
      {effective!==today&&<p>These rates use the scheduled policy date of {effective}.</p>}
      <div className="expense-quick-fields">{vehicles.map(([vehicle,label])=><label key={vehicle}>{label} Rate
        <span className="expense-prefix"><span aria-hidden="true">₹</span><input aria-label={label+' Rate'} inputMode="decimal" pattern="[0-9]{1,14}([.][0-9]{1,2})?"
          value={rates[vehicle]} required onChange={event=>setRates(old=>({...old,[vehicle]:event.target.value}))}/>
          <span>/ km</span></span></label>)}</div>
      <button className="avi-primary" disabled={busy}>{busy?'Saving…':'Save Policy Rates'}</button>
    {error&&<p role="alert" className="error">{error}</p>}{message&&<p role="status">{message}</p>}
  </form>;
}
