import { useState, type FormEvent } from 'react';
import type { ExpenseFormContext } from './ExpenseContext';

type Reimbursement={id:string;payment_date:string;reference:string;amount:number;payment_mode:string|null;claim:string;employee:string};
const xmlCharacters:Record<string,string>={ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;' };
const xml=(value:string)=>value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,'').replace(/[&<>"']/g,char=>xmlCharacters[char]);

function tallyPayments(rows:Reimbursement[],company:string,payable:string,bank:string) {
  const entries=rows.map(row=>{
    const amount=Number(row.amount).toFixed(2);
    return `<TALLYMESSAGE><VOUCHER VCHTYPE="Payment" ACTION="Create" REMOTEID="AVI-EXP-${xml(row.id)}">
<DATE>${xml(row.payment_date.replaceAll('-',''))}</DATE><VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>
<VOUCHERNUMBER>${xml(row.reference)}</VOUCHERNUMBER>
<NARRATION>${xml([row.claim,row.employee,row.payment_mode,row.reference].filter(Boolean).join(' · '))}</NARRATION>
<ALLLEDGERENTRIES.LIST><LEDGERNAME>${xml(payable)}</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-${amount}</AMOUNT></ALLLEDGERENTRIES.LIST>
<ALLLEDGERENTRIES.LIST><LEDGERNAME>${xml(bank)}</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>${amount}</AMOUNT></ALLLEDGERENTRIES.LIST>
</VOUCHER></TALLYMESSAGE>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>
<REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${xml(company)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>
<REQUESTDATA>${entries}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;
}

export function ExpenseTallyExport({ context,today }: { context: ExpenseFormContext; today:string }) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  async function exportBatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(busy)return;
    setBusy(true);setError('');setNotice('');
    const form=new FormData(event.currentTarget);
    const field=(name:string)=>String(form.get(name)??'').trim();
    const [from,to,company,payable,bank]=['from','to','company','payable','bank'].map(field);
    try{
      if(!company||!payable||!bank||payable.toLowerCase()===bank.toLowerCase())throw new Error('Enter the company and two distinct ledger names.');
      const result=await context.db.rpc('expense_reimbursement_export',{p_org:context.organization,p_from:from,p_to:to});
      if(result.error)throw new Error(result.error.message);
      const rows=result.data as Reimbursement[];
      if(!rows.length)throw new Error('No recorded reimbursements in these dates.');
      const blob=new Blob([tallyPayments(rows,company,payable,bank)],{type:'application/xml;charset=utf-8'});
      const href=URL.createObjectURL(blob);
      const link=document.createElement('a');link.href=href;link.download=`tally-reimbursements-${from}-${to}.xml`;link.click();
      window.setTimeout(()=>URL.revokeObjectURL(href),1000);
      setNotice(`Exported ${rows.length} recorded reimbursements.`);
    }catch(failure){setError(failure instanceof Error?failure.message:'Unable to export the Tally file.');}
    finally{setBusy(false);}
  }
  return <details className="expense-content">
    <summary>Tally export for recorded reimbursements</summary>
    <form className="policy-form" onSubmit={event=>void exportBatch(event)}>
      <div className="policy-fields">
        <label>Payment date from<input type="date" name="from" defaultValue={today.slice(0,7)+'-01'} max={today} required/></label>
        <label>Payment date through<input type="date" name="to" defaultValue={today} max={today} required/></label>
        <label>Tally company<input name="company" maxLength={120} required/></label>
        <label>Reimbursement payable ledger<input name="payable" maxLength={120} required/></label>
        <label>Bank or cash ledger<input name="bank" maxLength={120} required/></label>
      </div>
      {notice&&<p role="status">{notice}</p>}{error&&<p role="alert" className="error">{error}</p>}
      <button disabled={busy}>{busy?'Preparing…':'Export Tally XML'}</button>
    </form>
  </details>;
}
