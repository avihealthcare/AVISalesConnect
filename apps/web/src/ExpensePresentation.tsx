import {lazy,Suspense,useEffect,useState} from 'react';
import { AviIcon } from './AviIcon';
import { LeadDialog } from './LeadEditor';
import type { Calculated,ExpenseFile,ExpenseRecord } from './Expenses';

const ReceiptPdf=lazy(()=>import('./TenderPdfPreview').then(module=>({default:module.TenderPdfPreview})));
const formatDate=new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeZone:'Asia/Kolkata'});
export const expenseDate=(value:string|undefined)=>value?formatDate.format(new Date(value.length===10?value+'T00:00:00Z':value)):'—';
export const pendingStatuses=['Pending Routing','Submitted','Manager Approved','Finance Review'];
const settled=['Approved for Payment','Partly Reimbursed','Reimbursed'];
const approvalTime=(record:ExpenseRecord)=>record.decisions.find(item=>item.action==='expense.finance_approve'&&item.version===record.version)?.at;
export function expenseStatus(record:ExpenseRecord) {
  if(record.status==='Returned')return 'Clarification Needed';
  if(record.status==='Submitted')return record.routing_stage==='senior'?'Senior Approval Pending':'Pending Review';
  if(record.status==='Finance Review'||record.status==='Manager Approved')return 'Accounts Verification';
  if(record.status==='Approved for Payment')return 'Approved';
  return record.status;
}
export function ExpenseStatus({record}:{record:ExpenseRecord}) {
  const tone=settled.includes(record.status)||record.status==='Approved'?'green':
    record.status==='Rejected'?'rose':pendingStatuses.includes(record.status)||record.status==='Returned'?'amber':'slate';
  return <span className="expense-status" data-state={tone}>{expenseStatus(record)}</span>;
}
export function ExpenseAvatar({name}:{name:string}) {
  return <span className="expense-avatar" aria-hidden="true">{name.trim().split(/\s+/).slice(0,2).map(part=>part.charAt(0)).join('').toUpperCase()}</span>;
}
export function ExpenseKpis({records,entries,member,admin,today,money}:{records:ExpenseRecord[];entries:ExpenseRecord[];
  member:string;admin:boolean;today:string;money:(value:number)=>string}) {
  const month=today.slice(0,7);
  const dateMonth=(date:string)=>{
    const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit'}).formatToParts(new Date(date));
    return parts.find(part=>part.type==='year')?.value+'-'+parts.find(part=>part.type==='month')?.value;
  };
  const claims=records.filter(record=>record.kind==='claim'&&!record.draft.entry_only&&(admin||record.owner_id===member));
  const pending=claims.filter(record=>pendingStatuses.includes(record.status));
  const approved=claims.filter(record=>settled.includes(record.status)&&approvalTime(record)&&dateMonth(approvalTime(record)!)===month);
  const durations=approved.flatMap(record=>{
    const submitted=record.versions.find(version=>version.version===record.version)?.submitted_at;
    return submitted?[(Date.parse(approvalTime(record)!)-Date.parse(submitted))/86_400_000]:[];
  });
  const flagged=pending.filter(record=>record.versions[0]?.snapshot.lines?.some(line=>line.exception_requested||!line.receipt_id&&line.rule?.calculation!=='mileage')).length;
  const submitted=claims.filter(record=>record.versions[0]?.submitted_at&&dateMonth(record.versions[0].submitted_at)===month);
  const sum=(rows:ExpenseRecord[],field:'claimed'|'allowed')=>rows.reduce((total,record)=>total+Number(record[field]),0);
  const cards=admin?[
    ['Pending Approvals',money(sum(pending,'claimed')),pending.length+' claims','clock'],
    ['Approved This Month',money(sum(approved,'allowed')),'Finance-approved amounts','check-circle'],
    ['Flagged / Missing Receipts',String(flagged),'Pending claims','bell'],
    ['Avg Approval Turnaround',durations.length?(durations.reduce((a,b)=>a+b,0)/durations.length).toFixed(1)+' days':'—',
      approved.length+' approvals this month','clock'],
  ] as const:[
    ['This Month Claimed',money(sum(submitted,'claimed')),submitted.length+' submitted claims','calendar'],
    ['Pending Approval',money(sum(pending,'claimed')),pending.length+' claims awaiting review','clock'],
    ['Approved & Reimbursed',money(sum(approved,'allowed')),'Finance-approved this month','check-circle'],
    ['Draft / Unsubmitted Receipts',String(entries.filter(record=>record.status==='Draft').length),'Daily expenses ready to group','receipt'],
  ] as const;
  return <dl className="expense-kpis">{cards.map(([title,value,detail,icon],index)=><div key={title} data-kpi={index}>
    <dt><span><AviIcon name={icon}/></span>{title}</dt><dd>{value}</dd><small>{detail}</small>
  </div>)}</dl>;
}

export function ReceiptInspector({file,load}:{file:ExpenseFile;load:(id:string)=>Promise<Blob>}) {
  const [state,setState]=useState<{blob:Blob;url:string}|null>();
  const [zoom,setZoom]=useState(false);
  useEffect(()=>{
    let active=true;
    let url='';
    setState(undefined);
    if(file.status==='Available')void load(file.id).then(blob=>{
      if(!active)return;
      url=URL.createObjectURL(blob);setState({blob,url});
    },()=>{if(active)setState(null);});
    return ()=>{active=false;if(url)URL.revokeObjectURL(url);};
  },[file.id,file.status,load]);

  const pdf=state?.blob.type==='application/pdf';
  const image=state?.blob.type.startsWith('image/');
  const render=()=>state&&<>{pdf?<Suspense fallback={<p role="status">Loading PDF preview…</p>}>
    <ReceiptPdf file={state.blob}/></Suspense>:image?<img src={state.url} alt="Receipt preview"/>:<p>Preview is unavailable for this file type.</p>}</>;
  return <>
    <strong>{file.name}</strong>
    {file.status!=='Available'?<p>{file.status}</p>:state===undefined?<p role="status">Loading receipt…</p>:
      state===null?<p role="alert">The receipt is unavailable or outside your access.</p>:<>
        <div className="expense-receipt-preview">{render()}</div>
        <div className="lead-actions">
          {image&&<button type="button" className="secondary" onClick={()=>setZoom(true)}>Zoom receipt</button>}
          <a download={file.name} href={state.url}>Download receipt</a>
        </div>
      </>}
    {zoom&&<LeadDialog title="Receipt preview" className="expense-receipt-zoom" onClose={()=>setZoom(false)}>{render()}</LeadDialog>}
  </>;
}

export function ExpenseReviewLines({record,lines,money,load,categories,initialLine}:{record:ExpenseRecord;lines:Calculated[];
  money:(value:number)=>string;load:(stage:string)=>Promise<Blob>;categories:Record<string,string>;initialLine?:string;
}) {
  const [selected,setSelected]=useState(()=>Math.max(0,lines.findIndex(line=>line.id===initialLine)));
  const index=Math.min(selected,lines.length-1);
  const current=lines[index];
  if(!current)return null;
  const file=record.files.find(item=>item.id===current.receipt_id);
  const mileage=current.rule?.calculation==='mileage';
  const vehicle=current.vehicle==='TWO_WHEELER'?'Two-Wheeler':'Car';
  const linked=(line:Calculated)=>(line.related??[]).map(id=>record.related_labels?.[id]).filter(Boolean).join(' · ');
  return <div className="expense-inspector-layout">
    <section aria-label="Line-item breakdown"><h3>Line-item breakdown</h3><ul className="expense-inspector-lines">
      {lines.map((line,i)=><li key={line.id??i}><button type="button" className="secondary" aria-pressed={index===i} onClick={()=>setSelected(i)}>
        <strong>{[line.route_from,line.route_to].filter(Boolean).join(' → ')||line.vendor||categories[line.category]||line.category}</strong>
        <small>{categories[line.category]??line.category} · {expenseDate(line.service_on)}{linked(line)?' · '+linked(line):''}</small>
        <span>{money(Number(line.claimed))} <small>· Policy allowance {money(Number(line.allowed))}</small></span>
        {line.rule?.calculation==='mileage'&&<small>{line.vehicle==='TWO_WHEELER'?'Two-Wheeler':'Car'} · {line.mileage} km · ₹{line.rule.rate}/km</small>}
        {!!line.receipt_id&&<small>Receipt attached</small>}{line.exception_requested&&<small>Receipt exception</small>}
        {line.possible_duplicate&&<small>Possible duplicate</small>}{line.over_policy_limit&&<small>Above category limit</small>}
      </button></li>)}
    </ul></section>
    <section className="expense-receipt-inspector" aria-label="Receipt inspector"><h3>{mileage?'Company mileage policy':'Receipt preview'}</h3>
      {mileage&&<dl>
        <div><dt>Start place</dt><dd>{current.route_from||'—'}</dd></div>
        <div><dt>End place</dt><dd>{current.route_to||'—'}</dd></div>
        <div><dt>Vehicle type</dt><dd>{vehicle}</dd></div>
        <div><dt>Applied rate</dt><dd>{current.mileage} km × ₹{current.rule?.rate}/km = {money(Number(current.claimed))}</dd></div>
      </dl>}
      {file?<ReceiptInspector key={file.id} file={file} load={load}/>:!mileage&&<p>{current.receipt_id?'Receipt access is restricted.':
        current.exception_reason||'No receipt was attached.'}</p>}
      {current.purpose&&<p>{current.purpose}</p>}
    </section>
  </div>;
}
