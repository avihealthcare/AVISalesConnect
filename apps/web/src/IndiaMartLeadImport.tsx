import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../../packages/domain/database.types';
import { indiaMartHeaders, readIndiaMartWorkbook, reviewIndiaMartLeads, saveIndiaMartLead } from './indiaMartImport';
import { downloadWorkbook } from './spreadsheets';

type Preview = Awaited<ReturnType<typeof readIndiaMartWorkbook>>;
type Review = Awaited<ReturnType<typeof reviewIndiaMartLeads>>;
type Saved = { created: boolean; call: boolean };

export function IndiaMartLeadImport({db,organization,onSaved}:{
  db:SupabaseClient<Database>;organization:string;onSaved:()=>void;
}){
  const [preview,setPreview]=useState<Preview>();
  const [review,setReview]=useState<Review>();
  const [results,setResults]=useState<Record<string,Saved>>({});
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [problem,setProblem]=useState(false);
  const running=useRef(false);
  const currentOrg=useRef(organization);
  useEffect(()=>{
    currentOrg.current=organization;
    return ()=>{currentOrg.current='';};
  },[organization]);
  const remaining=review?.filter(row=>!row.possibleDuplicate&&!results[row.lead.reference])??[];
  const possibleCount=review?.filter(row=>row.possibleDuplicate).length??0;
  const saved=Object.values(results);
  const missingCompanies=preview?.leads.filter(row=>!row.company).length??0;

  async function upload(event:ChangeEvent<HTMLInputElement>){
    const file=event.currentTarget.files?.[0];
    event.currentTarget.value='';
    if(!file||running.current) return;
    running.current=true;
    setBusy(true);setPreview(undefined);setReview(undefined);setResults({});setMessage('');setProblem(false);
    try{
      if(file.size>1024*1024||!/\.xlsx?$/i.test(file.name)) throw new Error('Choose an XLS or XLSX file under 1 MB.');
      const next=await readIndiaMartWorkbook(await file.arrayBuffer());
      setPreview(next);
      setReview(await reviewIndiaMartLeads(db,organization,next.leads));
    }catch(error){
      setProblem(true);
      setMessage(error instanceof Error?error.message:'Unable to read the IndiaMART workbook.');
    }finally{
      running.current=false;
      setBusy(false);
    }
  }

  async function commit(){
    if(!preview||!remaining.length||running.current) return;
    running.current=true;
    setBusy(true);setProblem(false);setMessage('');
    let changed=false;
    let active:Review[number]|undefined;
    try{
      const checked=await reviewIndiaMartLeads(db,organization,remaining.map(row=>row.lead));
      setReview(previous=>previous?.map(row=>checked.find(item=>item.lead.reference===row.lead.reference)??row));
      for(const row of checked){
        if(currentOrg.current!==organization) break;
        if(row.possibleDuplicate) continue;
        active=row;
        setMessage('Importing '+row.lead.sheet+' row '+row.lead.row+'…');
        const saved=await saveIndiaMartLead(db,organization,row);
        changed=true;
        setResults(previous=>({...previous,[row.lead.reference]:saved}));
      }
      setMessage('Finished checking and importing the eligible IndiaMART rows.');
    }catch(error){
      setProblem(true);
      setMessage('Import paused'+(active?' at '+active.lead.sheet+' row '+active.lead.row:'')+'. '
        +(error instanceof Error?error.message:'The save could not be confirmed.')+' Retry the remaining rows to resume.');
    }finally{
      if((changed||active)&&currentOrg.current===organization) onSaved();
      running.current=false;
      setBusy(false);
    }
  }

  return <div className="lead-form">
    <p>Upload the IndiaMART Excel workbook. Date-only inquiries use midnight IST. Remarks appear as call notes and identify when the call date is missing.</p>
    <button type="button" className="secondary" disabled={busy}
      onClick={()=>void downloadWorkbook([[...indiaMartHeaders]],'IndiaMART','salesconnect-indiamart-template.xlsx')
        .catch(()=>{setProblem(true);setMessage('Unable to download the IndiaMART template.');})}>
      Download IndiaMART Excel template
    </button>
    <label>IndiaMART Excel file<input type="file" accept=".xls,.xlsx" disabled={busy} onChange={upload}/></label>
    {preview&&<>
      <p>{preview.leads.length} inquiries · {preview.supplements} repeated rows reconciled · {preview.issues.length} rows need correction
        {review? ' · '+possibleCount+' possible matches in SalesConnect':''}</p>
      {missingCompanies>0&&<p>{missingCompanies} inquiries will use “Organisation not provided”. New leads will be unassigned.</p>}
      <div className="table-scroll"><table><thead><tr>
        <th scope="col">Worksheet row</th><th scope="col">Contact / Organisation</th><th scope="col">Product interest</th><th scope="col">Review</th>
      </tr></thead><tbody>
        {preview.issues.map(issue=><tr key={issue.sheet+':'+issue.row}>
          <td>{issue.sheet} · {issue.row}</td><td>—</td><td>—</td><td>{issue.message}</td>
        </tr>)}
        {review?.map(({lead,existing,possibleDuplicate})=><tr key={lead.reference}>
          <td>{lead.sheet} · {lead.row}</td><td>{[lead.contact,lead.company].filter(Boolean).join(' / ')||'—'}</td><td>{lead.product||'—'}</td>
          <td>{results[lead.reference]?'Verified':existing?'Previously imported':possibleDuplicate?'Review possible duplicate':lead.matchingInquiry?'Ready · matching workbook inquiry':'Ready'}</td>
        </tr>)}
      </tbody></table></div>
      <button type="button" disabled={busy||remaining.length===0} onClick={commit}>
        {busy?'Working…':`Import ${remaining.length} eligible ${remaining.length===1?'row':'rows'}`}
      </button>
    </>}
    <div role={problem?'alert':'status'}>
      {message&&<p>{message}</p>}
      {saved.length>0&&<p>{saved.filter(row=>row.created).length} created · {saved.filter(row=>!row.created).length} existing verified
        {' · '}{saved.filter(row=>row.call).length} call notes verified</p>}
    </div>
  </div>;
}
