import {useEffect,useRef,useState,type FormEvent} from 'react';
import { attachmentMime } from '../../../supabase/functions/_shared/attachment-formats.js';
import { AviIcon } from './AviIcon';
import { decodeCaptureImage } from './captureImage';
import { ExpenseChoice } from './ExpenseChoice';
import { ExpenseContext, mileageAmount, mileageVehicles, useMileageRates, type ExpenseFormContext } from './ExpenseContext';
import type { Draft, ExpenseRecord, Line } from './Expenses';
import { addDays } from './fieldModel';
import { LocationPreview } from './LocationCapture';
import type { ExpenseCategory } from './PolicySettings';

const quickCategories=[
  ['TAXI','Local Travel / Cab','pin'],['MILEAGE','Fuel / Mileage','pulse'],['HOTEL','Hotel Stay','building'],
  ['FOOD','Meals','receipt'],['AIRFARE','Flight / Train','calendar'],['CUSTOMER_MEETING','Client Demo / Misc','presentation'],
] as const;

export function QuickExpense({today,initial,context,categories,trips,busy,save}:{
  today:string;initial:Line;context:ExpenseFormContext;categories:ExpenseCategory[];trips:ExpenseRecord[];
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
  const [receiptOpen,setReceiptOpen]=useState(false);
  const [error,setError]=useState('');
  const processingFile=useRef(false);
  const browse=useRef<HTMLInputElement>(null);
  const camera=useRef<HTMLInputElement>(null);
  const category=active.find(item=>item.code===line.category);
  const mileage=category?.calculation==='mileage';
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
      setReceipt(selected);setMissing(false);set('exception_reason','');
    } catch(error) {
      setError(error instanceof Error?error.message:'The receipt could not be attached.');
    } finally {
      processingFile.current=false;setProcessing(false);
    }
  }

  function chooseCategory(code:string) {
    setLine(old=>({...old,category:code,currency:'INR',vehicle:mileageVehicles[0][0]}));
    setReceiptOpen(false);
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(busy||processing||!category)return;
    const asClaim=(event.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='submit';
    if(mileage&&asClaim&&(!amount||Number(line.mileage)<=0)){setError('Enter a positive distance with an applicable mileage rate.');return;}
    const title=(mileage?[line.route_from,line.route_to].filter(Boolean).join(' → '):line.vendor.trim())||category.label;
    const {vehicle,...fields}=line;
    const payload:Line={...fields,currency:'INR',amount:mileage||daily?'':line.amount,vehicle:mileage?vehicle:undefined,
      mileage:mileage?line.mileage:'',days:daily?line.days:'',remarks:mileage?line.remarks||'Calculated via company per-km mileage policy':line.remarks,
      exception_reason:missing?line.exception_reason:''};
    setError('');
    await save({title:title.slice(0,120),travel_id:trip,lines:[payload]},receipt,asClaim);
  }

  return <form className="expense-quick" onSubmit={event=>void submit(event)}>
    <fieldset className="expense-quick-categories"><legend>Category</legend><div className="expense-choice-pills">
      {quickCategories.filter(([code])=>active.some(item=>item.code===code)).map(([code,label,icon])=>
        <button className="secondary" type="button" key={code} aria-pressed={line.category===code} onClick={()=>chooseCategory(code)}>
          <AviIcon name={icon}/>{label}</button>)}
      {active.some(item=>!quickCategories.some(([code])=>item.code===code))&&
        <button className="secondary" type="button" aria-expanded={expanded} onClick={()=>setExpanded(value=>!value)}>More categories</button>}
    </div>
    {(expanded||line.category&&!quickCategories.some(([code])=>code===line.category))&&<ExpenseChoice label="Other expense categories"
      value={line.category} onChange={chooseCategory}>{active.map(item=><option key={item.code} value={item.code}>{item.label}</option>)}</ExpenseChoice>}
    </fieldset>
    <div className="expense-quick-layout">
      <div className="expense-quick-fields">
        {!mileage&&!daily&&<label>Amount (₹)<span className="expense-prefix"><span aria-hidden="true">₹</span>
          <input aria-label="Amount (₹)" inputMode="decimal" pattern="[0-9]{1,14}([.][0-9]{1,2})?" value={line.amount} required onChange={event=>set('amount',event.target.value)}/></span></label>}
        <fieldset className="expense-choice"><legend>Expense date</legend><div className="expense-quick-date">
          <div className="expense-choice-pills">{[['Today',today],['Yesterday',yesterday]].map(([label,date])=>
            <button type="button" className="secondary" key={label} aria-pressed={line.service_on===date} onClick={()=>set('service_on',date)}>{label}</button>)}</div>
          <input type="date" aria-label="Expense date" required max={today} value={line.service_on} onChange={event=>set('service_on',event.target.value)}/>
        </div></fieldset>
        {!mileage&&<label>Vendor / Merchant<input value={line.vendor} maxLength={120} placeholder="e.g., Uber, IndiGo, Treebo"
          onChange={event=>set('vendor',event.target.value)}/></label>}
        <ExpenseContext context={context} allowVisits compact selected={line.related??[]} update={ids=>set('related',ids)}/>
        <div className="expense-wide"><LocationPreview/></div>
        {mileage&&<section className="expense-mileage expense-wide" aria-label="Mileage calculator">
          <h3><AviIcon name="pin"/>Mileage calculator</h3>
          <div className="expense-vehicle-options" role="group" aria-label="Vehicle type">
            {mileageVehicles.map(([code,label])=><button type="button" className="secondary" key={code} aria-pressed={line.vehicle===code}
              onClick={()=>set('vehicle',code)}>{label}<small>{quotes?.rates[code]?('₹'+Number(quotes.rates[code]).toFixed(2)+' / km'):
                quotes?.error?'Rate unavailable':quotes?'No applicable rate':'Loading rate…'}</small></button>)}
          </div>
          <div className="expense-quick-fields">
            <label>Start place<input required value={line.route_from??''} maxLength={150} placeholder="e.g., Andheri East Office"
              onChange={event=>set('route_from',event.target.value)}/></label>
            <label>End place<input required value={line.route_to??''} maxLength={150} placeholder="e.g., Hospital or branch"
              onChange={event=>set('route_to',event.target.value)}/></label>
            <label>Distance (km)<input required inputMode="decimal" pattern="[0-9]{1,9}([.][0-9]{1,3})?" placeholder="24.5"
              value={line.mileage} onChange={event=>set('mileage',event.target.value)}/></label>
            <label>Calculated amount (₹)<input className="expense-calculated" value={amount} readOnly placeholder="Calculated from the company rate"/></label>
          </div>
          {amount&&<output aria-live="polite">{line.mileage} km × ₹{Number(rate).toFixed(2)}/km ({vehicleLabel}) = ₹{amount}</output>}
        </section>}
        {!mileage&&category?.route&&<>
          <label>Travel from<input value={line.route_from??''} maxLength={150} required onChange={event=>set('route_from',event.target.value)}/></label>
          <label>Travel to<input value={line.route_to??''} maxLength={150} required onChange={event=>set('route_to',event.target.value)}/></label>
        </>}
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
      <section className="expense-receipt-zone" aria-label="Receipt upload">
        <h3>{mileage?'Optional receipt':'Receipt upload'}</h3>
        {mileage&&!receipt&&!receiptOpen?<button className="secondary" type="button" onClick={()=>setReceiptOpen(true)}>
          <AviIcon name="attach"/>Attach a toll or fuel receipt</button>:<>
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
            </div>:<><p>Drop a receipt or choose a file</p><small>Images or PDF · up to 10 MB</small></>}
            <div className="expense-receipt-buttons">
              <button className="secondary" type="button" disabled={busy||processing} onClick={()=>camera.current?.click()}>
                <AviIcon name="camera"/>Snap Photo</button>
              <button className="secondary" type="button" disabled={busy||processing} onClick={()=>browse.current?.click()}>
                <AviIcon name="attach"/>{receipt?'Replace File':'Upload File'}</button>
            </div>
            {processing&&<small role="status">Preparing receipt…</small>}
          </div>
          {!receipt&&<label className="expense-missing"><input type="checkbox" checked={missing} onChange={event=>setMissing(event.target.checked)}/>
            No receipt available</label>}
          {missing&&<label>Receipt exception reason<input value={line.exception_reason} maxLength={500} required
            onChange={event=>set('exception_reason',event.target.value)}/></label>}
        </>}
      </section>
    </div>
    {error&&<p role="alert" className="error">{error}</p>}
    <footer className="expense-quick-actions">
      <button className="secondary" type="submit" value="draft" disabled={busy||processing||!category}>Save as Draft</button>
      <button className="avi-primary" type="submit" value="submit" disabled={busy||processing||!category}>Add &amp; Submit Expense</button>
    </footer>
  </form>;
}
