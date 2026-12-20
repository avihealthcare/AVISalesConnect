import { ExpenseChoice } from './ExpenseChoice';
import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../../packages/domain/database.types';
import type { ExpenseCategory } from './PolicySettings';

type ReportRow = { claim: string; employee_id: string; employee: string; region: string; day: string; category: string;
  title: string; status: string; version:number; line_id:string; policy_id:string; has_receipt:boolean; claimed: number; approved: number; paid: number; advanced: number };
type MonthMetrics = { month: string; orders: number; visits: number; leads: number };
type Report = { rows: ReportRow[]; pipeline: number | null; members: { id: string; employee: string; region: string }[]; metrics: MonthMetrics[] };
const pending = new Set(['Pending Routing','Submitted','Returned','Manager Approved','Finance Review']);
const ranges = ['This Month','Last Month','Current Quarter','Financial Year (Apr–Mar)'] as const;
type Range = typeof ranges[number];
const reports = { employee:'Employee-wise summary', register:'Monthly expense register', audit:'Financial-year audit report' } as const;
type ReportKind = keyof typeof reports;
type Cell = number|string;
const iso = (date: Date) => date.toISOString().slice(0,10);

function period(today: string, range: Range) {
  const date=new Date(today+'T00:00:00Z');
  const year=date.getUTCFullYear(), month=date.getUTCMonth();
  let starts=Date.UTC(year,month,1), ends=+date;
  if (range==='Last Month') { starts=Date.UTC(year,month-1,1); ends=Date.UTC(year,month,0); }
  if (range==='Current Quarter') starts=Date.UTC(year,month-month%3,1);
  if (range==='Financial Year (Apr–Mar)') starts=Date.UTC(year-(month<3?1:0),3,1);
  return { p_from:iso(new Date(starts)), p_to:iso(new Date(ends)) };
}

function breakdown(rows: ReportRow[], label: (row: ReportRow) => string) {
  const amounts = new Map<string,number>();
  for(const row of rows) {
    const key=label(row);
    amounts.set(key,(amounts.get(key)??0)+row.claimed);
  }
  return [...amounts].sort((a,b)=>b[1]-a[1]);
}

function deliver(body: Blob, name: string) {
  const url=URL.createObjectURL(body);
  const a=document.createElement('a');a.href=url;a.download=name;a.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function ExpenseAnalytics({ db,organization,today,categories,money }: { db:SupabaseClient<Database>;organization:string;
  today:string;categories:ExpenseCategory[];money:(amount:number)=>string }) {
  const [range,setRange]=useState<Range>('This Month');
  const [employee,setEmployee]=useState('');
  const [region,setRegion]=useState('');
  const [category,setCategory]=useState('');
  const [report,setReport]=useState<Report>();
  const [kind,setKind]=useState<ReportKind>('employee');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const dates=period(today,range);
  useEffect(()=>{
    let current=true;setError('');setLoading(true);
    void db.rpc('expense_report',{p_org:organization,...period(today,range),p_employee:employee||null,
      p_region:region||null,p_category:category||null,p_export:null}).then(result=>{
      if(!current)return;
      if(result.error)setError(result.error.code==='22023'?result.error.message:'Unable to load expense reports.');
      else setReport(result.data as unknown as Report);
      setLoading(false);
    });
    return ()=>{current=false;};
  },[db,organization,today,range,employee,region,category]);
  const rows=report?.rows??[];
  const categoryLabel=(code:string)=>categories.find(item=>item.code===code)?.label??code;
  const claimCount=new Set(rows.filter(line=>pending.has(line.status)).map(line=>line.claim)).size;
  const totals=rows.reduce((sum,line)=>{
    const liability=Math.max(0,line.approved-line.paid-line.advanced);
    sum.submitted+=line.claimed;
    if(pending.has(line.status))sum.pending+=line.claimed;
    if(line.status==='Approved for Payment')sum.awaiting+=liability;
    sum.approved+=line.approved;
    sum.paid+=line.paid;
    if(line.status==='Rejected'||line.status==='Closed'||line.approved>0||['Approved for Payment','Partly Reimbursed','Reimbursed'].includes(line.status))sum.disallowed+=line.claimed-line.approved;
    sum.due+=liability;
    return sum;
  },{submitted:0,pending:0,awaiting:0,approved:0,paid:0,disallowed:0,due:0});
  const metrics=report?.metrics??[];
  const approvedByMonth=new Map<string,number>();
  for(const line of rows) {
    const month=line.day.slice(0,7);
    approvedByMonth.set(month,(approvedByMonth.get(month)??0)+line.approved);
  }
  const relation={ orders:0, visits:0, leads:0 };
  for(const line of metrics) {relation.orders+=line.orders;relation.visits+=line.visits;relation.leads+=line.leads;}
  const regions=[...new Set(report?.members.map(member=>member.region)??[])].sort();
  const categoryOptions=[...new Set([...categories.map(item=>item.code),...rows.map(row=>row.category)])].sort((a,b)=>categoryLabel(a).localeCompare(categoryLabel(b)));

  async function exportReport(format:'csv'|'xlsx') {
    if(busy)return;
    setBusy(true);setError('');
    try{
      const result=await db.rpc('expense_report',{p_org:organization,...period(today,kind==='audit'?'Financial Year (Apr–Mar)':range),
        p_employee:employee||null,p_region:region||null,p_category:category||null,p_export:kind});
      if(result.error||!result.data)throw new Error(result.error?.message);
      const data=result.data as unknown as Report;
      let cells:Cell[][];
      if(kind==='employee'){
        cells=[['Employee','Territory','Claimed INR','Approved INR','Reimbursed INR','Advances applied INR']];
        const employees=new Map<string,Cell[]>();
        for(const row of data.rows){
          const previous=employees.get(row.employee_id)??[row.employee,row.region,0,0,0,0];
          employees.set(row.employee_id,[row.employee,row.region,Number(previous[2])+row.claimed,Number(previous[3])+row.approved,
            Number(previous[4])+row.paid,Number(previous[5])+row.advanced]);
        }
        cells.push(...employees.values());
      }else{
        cells=[['Claim ID','Title','Employee','Territory','Service date','Category','Status','Claimed INR','Approved INR','Reimbursed INR','Advances applied INR'],
          ...data.rows.map(row=>[row.claim,row.title,row.employee,row.region,row.day,categoryLabel(row.category),row.status,
            row.claimed,row.approved,row.paid,row.advanced])];
      }
      if(kind==='audit'){
        cells[0].push('Claim version','Line ID','Policy revision','Has receipt');
        data.rows.forEach((row,index)=>cells[index+1].push(row.version,row.line_id,row.policy_id,row.has_receipt?'Yes':'No'));
      }
      const name=`expenses-${kind}-${today}.${format}`;
      if(format==='xlsx'){
        const {utils,write}=await import('xlsx');
        const workbook=utils.book_new();
        utils.book_append_sheet(workbook,utils.aoa_to_sheet(cells),'Expense report');
        deliver(new Blob([write(workbook,{type:'array',bookType:'xlsx'}) as ArrayBuffer],
          {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),name);
      }else{
        const csv=cells.map(row=>row.map(value=>{
          const text=String(value);
          return '"'+(typeof value==='string'&&/^[\s\u0000-\u001f]*[=+@-]|^[\t\r\n]/.test(text)?"'":'')+text.replaceAll('"','""')+'"';
        }).join(',')).join('\r\n');
        deliver(new Blob([csv],{type:'text/csv;charset=utf-8'}),name);
      }
    }catch(failure){setError(failure instanceof Error&&failure.message?failure.message:'Unable to export the report.');}
    finally{setBusy(false);}
  }

  const percent=(n:number,d:number)=>d?(n/d).toLocaleString('en-IN',{style:'percent',maximumFractionDigits:1}):'—';
  function chart(label:string,values:[string,number][]) {
    const max=Math.max(1,...values.map(([,amount])=>amount));
    return <section className="expense-chart"><h3>{label}</h3>{values.length
      ? <ul>{values.slice(0,12).map(([key,amount])=><li key={key}>
        <span>{key}</span><meter min={0} max={max} value={amount} aria-label={key}/><strong>{money(amount)}</strong>
      </li>)}</ul>:<p className="muted">No expenses in this period.</p>}</section>;
  }
  return <section className="expense-content" aria-label="Expense analytics">
    <div className="policy-fields">
      <ExpenseChoice label="Reporting period" value={range} onChange={selectedValue=>setRange(selectedValue as Range)}>
        {ranges.map(value=><option key={value}>{value}</option>)}</ExpenseChoice>
      <ExpenseChoice label="Employee" value={employee} onChange={selectedValue=>setEmployee(selectedValue)}>
        <option value="">All visible staff</option>{report?.members.map(member=><option value={member.id} key={member.id}>{member.employee}</option>)}</ExpenseChoice>
      <ExpenseChoice label="Territory / region" value={region} onChange={selectedValue=>setRegion(selectedValue)}>
        <option value="">All visible regions</option>{regions.map(item=><option key={item}>{item}</option>)}</ExpenseChoice>
      <ExpenseChoice label="Category" value={category} onChange={selectedValue=>setCategory(selectedValue)}>
        <option value="">All categories</option>{categoryOptions.map(item=><option key={item} value={item}>{categoryLabel(item)}</option>)}</ExpenseChoice>
    </div>
    <p className="muted">Service dates {dates.p_from} to {dates.p_to}. Payments reflect the current ledger.</p>
    {loading&&<p role="status">Loading expense analytics…</p>}{error&&<p className="error" role="alert">{error}</p>}
    {report&&!loading&&!error&&<>
      <div className="expense-kpis">
        {([
          ['Total Expenses Submitted',money(totals.submitted)],['Pending Approval',money(totals.pending)+' · '+claimCount+' claims'],
          ['Approved & Awaiting Payout',money(totals.awaiting)],['Total Reimbursed',money(totals.paid)],
          ['Rejected / Disallowed',money(totals.disallowed)],['Outstanding Reimbursement Liability',money(totals.due)],
        ] as const).map(([label,value])=><div key={label} className="avi-data-card"><span className="muted">{label}</span><strong>{value}</strong></div>)}
      </div>
      <div className="expense-charts">
        {chart('Expense category breakdown',breakdown(rows,row=>categoryLabel(row.category)))}
        {chart('Employee expenses',breakdown(rows,row=>row.employee))}
        {chart('Territory expenses',breakdown(rows,row=>row.region))}
        <section className="expense-chart">
          <h3>Hospital visit cost efficiency</h3>
          <dl><div><dt>Approved expense per completed hospital visit</dt><dd>{relation.visits?money(totals.approved/relation.visits):'—'}</dd></div>
          <div><dt>Approved expense per new lead</dt><dd>{relation.leads?money(totals.approved/relation.leads):'—'}</dd></div></dl>
        </section>
      </div>
      <section className="expense-chart">
        <h3>Approved expenses vs. historical order value</h3>
        {report.pipeline!=null&&<p>Current open pipeline {money(report.pipeline)} · approved expenses are {percent(totals.approved,report.pipeline)} of open pipeline.</p>}
        <p>{money(totals.approved)} approved · {money(relation.orders)} in recorded orders · {percent(totals.approved,relation.orders)} expense-to-order ratio</p>
        <div className="table-scroll"><table className="lead-table"><thead><tr><th>Month</th><th>Approved expenses</th><th>Recorded orders</th><th>Expense-to-order ratio</th></tr></thead>
          <tbody>{[...new Set([...approvedByMonth.keys(),...metrics.map(row=>row.month)])].sort().map(month=>{
            const approved=approvedByMonth.get(month)??0, orders=metrics.find(row=>row.month===month)?.orders??0;
            return <tr key={month}><td>{month}</td><td>{money(approved)}</td><td>{money(orders)}</td><td>{percent(approved,orders)}</td></tr>;
          })}</tbody></table></div>
      </section>
      <div className="lead-actions">
        <ExpenseChoice label="Report" value={kind} onChange={selectedValue=>setKind(selectedValue as ReportKind)}>
          {Object.entries(reports).map(([value,label])=><option key={value} value={value}>{label}</option>)}</ExpenseChoice>
        <button className="secondary" disabled={busy} onClick={()=>void exportReport('csv')}>Export CSV</button>
        <button className="secondary" disabled={busy} onClick={()=>void exportReport('xlsx')}>Export Excel</button>
      </div>
    </>}
  </section>;
}
