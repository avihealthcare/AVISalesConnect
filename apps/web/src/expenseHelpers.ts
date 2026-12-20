import type {ExpenseRecord} from './Expenses';

export function monthlyExpense(records:ExpenseRecord[],member:string,today:string){
  let approved=0,pending=0;
  for(const record of records){
    if(record.owner_id!==member||record.kind!=='claim'||record.draft.entry_only)continue;
    const settled=['Approved for Payment','Partly Reimbursed','Reimbursed'].includes(record.status);
    if(!settled&&!['Pending Routing','Submitted','Manager Approved','Finance Review'].includes(record.status))continue;
    for(const line of record.versions[0]?.snapshot.lines??[]){
      if(!line.service_on?.startsWith(today.slice(0,7)))continue;
      if(settled)approved+=Number(record.final_allowances?.find(item=>item.id===line.id)?.amount??line.allowed);
      else pending+=Number(line.claimed);
    }
  }
  return {approved,pending};
}

export function receiptFields(text:string){
  const lines=text.split(/\n/).map(s=>s.trim()).filter(Boolean);
  const vendor=lines.slice(0,5).find(s=>/[a-z]{3}/i.test(s)&&!/(invoice|receipt|gstin|tax bill|date|total|phone|^tel|cash memo)/i.test(s))?.slice(0,120);
  const totals=[...text.matchAll(/\b(grand\s*total|net amount|amount paid|amount payable|total payable|total|fare|amount)\b[\s:=-]*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d{1,2})?)/gi)];
  const total=totals.find(m=>/grand|net|paid|payable/i.test(m[1]))??totals.at(-1);
  const amount=Number(total?.[2].replaceAll(',',''));
  const date=text.match(/\b(\d{4}|\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})\b/);
  let day='';
  if(date){
    const [,a,b,c]=date;
    const [year,d]=a.length===4?[a,c]:[c.length===2?'20'+c:c,a];
    const iso=[year,b.padStart(2,'0'),d.padStart(2,'0')].join('-');
    if(Number.isFinite(Date.parse(iso))&&new Date(iso).toISOString().startsWith(iso))day=iso;
  }
  return {vendor,amount:amount>0?amount.toFixed(2):'',day};
}
