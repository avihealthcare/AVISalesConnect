import {useEffect,useRef,useState,type FormEvent} from 'react';
import { attachmentMime } from '../../../supabase/functions/_shared/attachment-formats.js';
import { AviIcon } from './AviIcon';
import { decodeCaptureImage } from './captureImage';
import { ExpenseChoice } from './ExpenseChoice';
import { ExpenseContext, mileageAmount, mileageVehicles, useMileageRates, type ExpenseFormContext } from './ExpenseContext';
import type { Draft, ExpenseRecord, Line } from './Expenses';
import { addDays } from './fieldModel';
import {receiptFields} from './expenseHelpers';
import {ExpenseDestination} from './ExpenseDestination';
import { useLocationCapture } from './LocationCapture';
import type { ExpenseCategory } from './PolicySettings';

const quickCategories=[
  ['TAXI','Cab','cab'],['FUEL','Fuel','fuel'],['HOTEL','Hotel','building'],
  ['FOOD','Meals','meal'],['AIRFARE','Flight','plane'],['OTHER','Misc','more'],
] as const;

export function QuickExpense({failure,scan,today,initial,context,categories,trips,busy,save}:{
  failure:string;scan:boolean;today:string;initial:Line;context:ExpenseFormContext;categories:ExpenseCategory[];trips:ExpenseRecord[];
  busy:boolean;save:(draft:Partial<Draft>,receipt:File|undefined,submit:boolean)=>Promise<boolean>;
}) {
  const active=categories.filter(category=>category.active);
  const defaultCategory=quickCategories.find(([code])=>active.some(category=>category.code===code))?.[0]??active[0]?.code??'';
  const [line,setLine]=useState<Line>({...initial,category:initial.category||defaultCategory,vehicle:initial.vehicle||mileageVehicles[0][0]});
  const [trip,setTrip]=useState('');
  const [receipt,setReceipt]=useState<File>();
  const [preview,setPreview]=useState('');
  const [processing,setProcessing]=useState(false);
  const [missing,setMissing]=useState(false);
  const [expanded,setExpanded]=useState(false);
  const [start,setStart]=useState('');
  const [end,setEnd]=useState('');
  const [hint,setHint]=useState('');
  const [destination,setDestination]=useState('');
  const [error,setError]=useState('');
  const processingFile=useRef(false);
  const browse=useRef<HTMLInputElement>(null);
  const camera=useRef<HTMLInputElement>(null);
  const opened=useRef(false);
  useEffect(()=>{if(scan&&!opened.current){opened.current=true;camera.current?.click();}},[scan]);
  const category=active.find(item=>item.code===line.category);
  const mileage=category?.calculation==='mileage';
  const travel=mileage||category?.route||['TAXI','FUEL','AIRFARE'].includes(line.category);
  const {result,capture,capturing}=useLocationCapture();
  useEffect(()=>{if(travel)void capture();},[travel,capture]);
  useEffect(()=>{
    if(result?.permission==='granted'){
      const {latitude,longitude}=result.fix;
      setLine(old=>old.route_from!==undefined?old:{...old,route_from:'Current Location (GPS) '+latitude.toFixed(5)+', '+longitude.toFixed(5)});
    }
  },[result]);
  const daily=category?.calculation==='daily';
  const quotes=useMileageRates({context,category:mileage?line.category:'',date:line.service_on,geography:line.geography});
  const rate=quotes?.rates[line.vehicle??'']??null;
  const amount=mileageAmount(line.mileage,rate);
  const yesterday=addDays(today,-1);
  const vehicleLabel=mileageVehicles.find(([code])=>code===line.vehicle)?.[1];
  const set=<K extends keyof Line>(key:K,value:Line[K])=>setLine(old=>({...old,[key]:value}));
  useEffect(()=>{
    if(!receipt||!attachmentMime(receipt.name)?.startsWith('image/')){setPreview('');return;}
    const url=URL.createObjectURL(receipt);
    setPreview(url);
    return ()=>URL.revokeObjectURL(url);
  },[receipt]);

  async function attach(file:File|undefined,cameraCapture=false) {
    if(!file||busy||processingFile.current)return;
    processingFile.current=true;setProcessing(true);setError('');
    try {
      let selected=file;
      const mime=attachmentMime(file.name);
      if(cameraCapture&&mime!=='application/pdf' || /hei[cf]/i.test(file.type)||/\.hei[cf]$/i.test(file.name)){
        const canvas=await decodeCaptureImage(file,1600);
        const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',0.82));
        if(!blob)throw Error('The photo could not be compressed. Choose the receipt file instead.');
        const basename=file.name.replace(/\.[^.]*$/,'').replace(/[^A-Za-z0-9_.-]+/g,'-').slice(0,100)||'Receipt';
        selected=new File([blob],basename+'.jpg',{type:'image/jpeg'});
      }
      const format=attachmentMime(selected.name);
      if(!(format==='application/pdf'||format?.startsWith('image/'))||!selected.size||selected.size>10*1024*1024)
        throw Error('Choose a supported image or PDF up to 10 MB.');
      setReceipt(selected);setHint('');setMissing(false);set('exception_reason','');
      if(format.startsWith('image/')){
        try{
          const {extractCardFields}=await import('./cardOCR');
          const {rawText}=await extractCardFields([await decodeCaptureImage(selected,1800)],()=>{},true);
          const parsed=receiptFields(rawText);
          setLine(old=>({...old,vendor:old.vendor||parsed.vendor||'',amount:old.amount||parsed.amount,
            service_on:old.service_on===today&&parsed.day&&parsed.day<=today?parsed.day:old.service_on}));
          setHint('Check the merchant, amount and date before saving. Fill any missing details.');
        }catch{setHint('Receipt attached. Unable to read the image. Enter details manually.');}
      }
    } catch(error) {
      setError(error instanceof Error?error.message:'The receipt could not be attached.');
    } finally {
      processingFile.current=false;setProcessing(false);
    }
  }

  function chooseCategory(code:string) {
    setLine(old=>({...old,category:code,currency:'INR',vehicle:mileageVehicles[0][0]}));
    setStart('');setEnd('');set('mileage','');
    if(!active.find(item=>item.code===code)?.route&&destination){
      set('related',[]);setDestination('');set('route_to','');
    }
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(busy||processing||!category)return;
    const asClaim=(event.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='submit';
    if(asClaim&&!navigator.onLine){setError('Connect to submit, or save a draft offline.');return;}
    if(mileage&&asClaim&&(!amount||Number(line.mileage)<=0)){setError('Enter a positive distance with an applicable mileage rate.');return;}
    const title=(mileage?[line.route_from,line.route_to].filter(Boolean).join(' → '):line.vendor.trim())||category.label;
    const {vehicle,...fields}=line;
    const payload:Line={...fields,route_from:travel?fields.route_from:'',route_to:travel?fields.route_to:'',currency:'INR',amount:mileage||daily?'':line.amount,vehicle:mileage?vehicle:undefined,
      mileage:mileage?line.mileage:'',days:daily?line.days:'',remarks:mileage?start&&end?'Odometer '+start+' – '+end+' km':line.remarks||'Calculated via company per-km mileage policy':line.remarks,
      exception_reason:missing?line.exception_reason:''};
    setError('');
    await save({title:title.slice(0,120),travel_id:trip,lines:[payload]},receipt,asClaim);
  }

  return <form className="expense-quick" onSubmit={event=>void submit(event)}>
      <section className="expense-receipt-zone" aria-label="Receipt upload">
          <input ref={browse} className="avi-sr-only" type="file" accept="application/pdf,image/*,.pdf" tabIndex={-1}
            aria-label="Receipt file" onChange={event=>{void attach(event.target.files?.[0]);event.target.value='';}}/>
          <input ref={camera} className="avi-sr-only" type="file" accept="image/*" capture="environment" tabIndex={-1}
            aria-label="Receipt camera" onChange={event=>{void attach(event.target.files?.[0],true);event.target.value='';}}/>
          <div className="expense-receipt-drop" onDragOver={event=>event.preventDefault()} onDrop={event=>{
            event.preventDefault();if(event.dataTransfer.files.length===1)void attach(event.dataTransfer.files[0]);
          }}>
            {receipt?<div className="expense-receipt-file">
              {preview?<img src={preview} alt="Receipt preview"/>:<AviIcon name="receipt" size={28}/>}
              <div><strong>{receipt.name}</strong><small>{Math.ceil(receipt.size/1024)} KB</small><span className="expense-receipt-good">✓ Receipt attached</span></div>
              <button className="secondary" type="button" aria-label="Remove receipt" disabled={busy||processing} onClick={()=>setReceipt(undefined)}>×</button>
            </div>:<><small>Photo scan · Amount, merchant and date</small></>}
            <div className="expense-receipt-buttons">
              <button className="secondary" type="button" disabled={busy||processing} onClick={()=>camera.current?.click()}>
                <AviIcon name="camera"/>Scan Receipt to Auto-Fill</button>
              <button className="secondary" type="button" disabled={busy||processing} onClick={()=>browse.current?.click()}>
                <AviIcon name="attach"/>{receipt?'Replace File':'Upload File'}</button>
            </div>
            {processing&&<small role="status">Reading receipt…</small>}
          </div>
          {!receipt&&<label className="expense-missing"><input type="checkbox" checked={missing} onChange={event=>setMissing(event.target.checked)}/>
            No receipt</label>}
          {missing&&<label>Receipt exception reason<input value={line.exception_reason} maxLength={500} required
            onChange={event=>set('exception_reason',event.target.value)}/></label>}

        {hint&&receipt&&<small role="status">{hint}</small>}
      </section>
        {!mileage&&!daily&&<label>Amount (₹)<span className="expense-prefix"><span aria-hidden="true">₹</span>
          <input aria-label="Amount (₹)" inputMode="decimal" pattern="[0-9]{1,14}([.][0-9]{1,2})?" value={line.amount} required onChange={event=>set('amount',event.target.value)}/></span></label>}
    <fieldset className="expense-quick-categories"><legend>Category</legend><div className="expense-choice-pills">
      {quickCategories.filter(([code])=>active.some(item=>item.code===code)).map(([code,label,icon])=>
        <button className="secondary" type="button" key={code} aria-pressed={line.category===code||code==='FUEL'&&mileage} onClick={()=>chooseCategory(code)}>
          <AviIcon name={icon}/>{label}</button>)}
    </div>
      {active.some(item=>!quickCategories.some(([code])=>item.code===code))&&
        <button className="secondary" type="button" aria-expanded={expanded} onClick={()=>setExpanded(value=>!value)}>More categories</button>}
    {['FUEL','MILEAGE'].includes(line.category)&&active.some(item=>item.code==='MILEAGE')&&
      <label><input type="checkbox" checked={mileage} onChange={e=>chooseCategory(e.target.checked?'MILEAGE':'FUEL')}/> Own vehicle · use mileage policy</label>}
    {(expanded||line.category!=='MILEAGE'&&line.category&&!quickCategories.some(([code])=>code===line.category))&&<ExpenseChoice label="Other expense categories"
      value={line.category} onChange={chooseCategory}>{active.map(item=><option key={item.code} value={item.code}>{item.label}</option>)}</ExpenseChoice>}
    </fieldset>
    <div className="expense-quick-layout">
      <div className="expense-quick-fields">
        <fieldset className="expense-choice"><legend>Expense date</legend><div className="expense-quick-date">
          <div className="expense-choice-pills">{[['Today',today],['Yesterday',yesterday]].map(([label,date])=>
            <button type="button" className="secondary" key={label} aria-pressed={line.service_on===date} onClick={()=>set('service_on',date)}>{label}</button>)}</div>
          <label className="expense-calendar"><AviIcon name="calendar"/>{line.service_on?new Date(line.service_on+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short'}):'Date'}<input type="date" aria-label="Expense date"  required max={today} value={line.service_on} onChange={event=>set('service_on',event.target.value)}/></label>
        </div></fieldset>
        {!mileage&&<label>Vendor / Merchant<input value={line.vendor} maxLength={120} placeholder="e.g., Uber, IndiGo, Treebo"
          onChange={event=>set('vendor',event.target.value)}/></label>}
        <ExpenseContext context={context} allowVisits compact selectedName={destination?line.route_to:undefined} selected={line.related??[]} update={ids=>{setDestination('');set('related',ids);}}/>
        {travel&&<>
          <label>Travel from<input aria-label="Travel from" required maxLength={150} placeholder={capturing?'Acquiring GPS…':'Enter starting location'} value={line.route_from??''}
            onChange={event=>set('route_from',event.target.value)}/>
            {result&&result.permission!=='granted'&&<small>{result.message}</small>}</label>
          <button className="secondary" type="button" disabled={capturing} onClick={()=>{setLine(old=>({...old,route_from:undefined}));void capture();}}>Refresh GPS</button>
          <ExpenseDestination context={context} date={line.service_on} value={line.route_to??''}
            change={value=>{setLine(old=>({...old,route_to:value,related:old.related?.filter(id=>id!==destination)}));setDestination('');}}
            choose={place=>{setDestination(place.id);setLine(old=>({...old,route_to:place.name.slice(0,150),purpose:place.purpose.slice(0,300),
              related:place.id?[place.id]:[]}));}}/>
        </>}
        {mileage&&<section className="expense-mileage expense-wide" aria-label="Mileage calculator">
          <h3><AviIcon name="pin"/>Mileage calculator</h3>
          <div className="expense-vehicle-options" role="group" aria-label="Vehicle type">
            {mileageVehicles.map(([code,label])=><button type="button" className="secondary" key={code} aria-pressed={line.vehicle===code}
              onClick={()=>set('vehicle',code)}>{label}<small>{quotes?.rates[code]?('₹'+Number(quotes.rates[code]).toFixed(2)+' / km'):
                quotes?.error?'Rate unavailable':quotes?'No applicable rate':'Loading rate…'}</small></button>)}
          </div>
          <div className="expense-quick-fields">
            <label>Start odometer (km)<input type="number" min="0" step="0.1" value={start} onChange={e=>{
              const value=e.target.value;setStart(value);set('mileage',value&&Number(end)>Number(value)?(Number(end)-Number(value)).toFixed(1):'');
            }}/></label>
            <label>End odometer (km)<input type="number" min="0" step="0.1" value={end} onChange={e=>{
              const value=e.target.value;setEnd(value);set('mileage',start&&Number(value)>Number(start)?(Number(value)-Number(start)).toFixed(1):'');
            }}/></label>
            <label>Distance (km)<input required inputMode="decimal" pattern="[0-9]{1,9}([.][0-9]{1,3})?" placeholder="24.5"
              value={line.mileage} onChange={event=>{setStart('');setEnd('');set('mileage',event.target.value);}}/></label>
            <label>Calculated amount (₹)<input className="expense-calculated" value={amount} readOnly placeholder="Calculated from the company rate"/></label>
          </div>
          {amount&&<output aria-live="polite">{line.mileage} km × ₹{Number(rate).toFixed(2)}/km ({vehicleLabel}) = ₹{amount}</output>}
        </section>}
        {daily&&<ExpenseChoice label="Day fraction" value={line.days} onChange={value=>set('days',value)} required>
          <option value="0.5">Half day</option><option value="1">Full day</option>
        </ExpenseChoice>}
        <label className="expense-wide">Business purpose / Notes<input value={line.purpose??''} maxLength={300} required
          placeholder="What was this expense for?" onChange={event=>set('purpose',event.target.value)}/></label>
        {trips.length>0&&<ExpenseChoice label="Related travel request" value={trip} onChange={id=>{
          setTrip(id);
          const related=trips.find(item=>item.id===id);
          setLine(old=>({...old,geography:related?.draft.geography??initial.geography,travel_type:related?.draft.travel_type??initial.travel_type}));
        }}><option value="">No linked travel</option>{trips.map(item=><option key={item.id} value={item.id}>{item.draft.title}</option>)}</ExpenseChoice>}
      </div>

    </div>
    {error&&<p role="alert" className="error">{error}</p>}
    <footer className="expense-quick-actions">
      {failure&&<p className="error expense-wide" role="alert">{failure}</p>}
      <button className="secondary" type="submit" value="draft" disabled={busy||processing||!category}>Save Draft</button>
      <button className="avi-primary" type="submit" value="submit" disabled={busy||processing||!category}>Submit Expense</button>
    </footer>
  </form>;
}
