import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../../packages/domain/database.types';
import { commandError, type LeadDetail } from './leadModel.ts';

export const indiaMartHeaders = ['Date', 'Contact Number', 'Person Name', 'Product Name',
  'Location', 'Company Name', 'Mail-id', 'Remark'] as const;

type SourceRow = {
  sheet: string; row: number; received: string; phone: string; contact: string; product: string;
  location: string; company: string; email: string; note: string;
};
export type ImportIssue = { sheet: string; row: number; message: string };
export type IndiaMartLead = SourceRow & { reference: string; city: string | null; state: string | null; country: string | null; matchingInquiry: boolean };
type Db = SupabaseClient<Database>;

const normalize = (value: unknown) => String(value ?? '').replace(/\p{Cf}/gu,'').trim();
const lower = (value: unknown) => normalize(value).toLowerCase();
const indiaDay = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Kolkata'});
const normalizePhone = (value: string) => {
  const digits = normalize(value).replace(/[ .()-]/g,'');
  if (/^91\d{10}$/.test(digits)) return '+' + digits;
  return digits;
};
const comparablePhone = (value: string) => normalizePhone(value).replace(/^\+91(?=\d{10}$)/,'');

function receiptDate(value: unknown, serial: {y:number;m:number;d:number;H:number;M:number;S:number}|null) {
  const pad = (n: number) => String(n).padStart(2,'0');
  const raw = normalize(value);
  if (!serial && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(raw)) {
    if (Number.isFinite(Date.parse(raw)) && Date.parse(raw)<=Date.now()
      && receiptDate(raw.slice(0,10),null)) return new Date(raw).toISOString();
    return null;
  }
  const date = serial
    ? `${serial.y}-${pad(serial.m)}-${pad(serial.d)}`
    : raw.replace(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/,(_,d,m,y)=>`${y}-${pad(Number(m))}-${pad(Number(d))}`);
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) return null;
  const day = new Date(date+'T00:00:00Z');
  if (!Number.isFinite(day.valueOf()) || day.toISOString().slice(0,10)!==date) return null;
  const time = serial ? [serial.H,serial.M,serial.S].map(pad).join(':') : '00:00:00';
  const received = new Date(date+'T'+time+'+05:30');
  return Number.isFinite(received.valueOf()) && received.valueOf()<=Date.now() ? received.toISOString() : null;
}

async function hash(value: string) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));
  return Array.from(digest,byte=>byte.toString(16).padStart(2,'0')).join('');
}

const identity = (row: SourceRow) => JSON.stringify([
  row.received,comparablePhone(row.phone),lower(row.contact),lower(row.product),lower(row.location),
]);
const evidence = (row: SourceRow) => JSON.stringify([identity(row),lower(row.email),row.note]);

export async function readIndiaMartWorkbook(bytes: ArrayBuffer) {
  const { read, utils, SSF } = await import('xlsx');
  const workbook = read(bytes,{type:'array',sheetRows:1006});
  const issues:ImportIssue[] = [];
  const groups = new Map<string, SourceRow[]>();
  let recognized = 0;
  let rowCount = 0;
  let supplements = 0;
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet?.['!ref']) continue;
    const range = utils.decode_range(sheet['!fullref']??sheet['!ref']);
    const address = (r:number,c:number) => sheet[utils.encode_cell({r,c})];
    const header = [range.s.r,range.s.r+1].find(r=>{
      const names=Array.from({length:Math.min(range.e.c-range.s.c+1,32)},(_,i)=>lower(address(r,range.s.c+i)?.v));
      return names.includes('person name') && names.includes('product name');
    });
    if (header===undefined) continue;
    if (range.e.r-header>1000 || range.e.c-range.s.c>=32) {
      throw new Error('Include at most 1,000 inquiry rows and 32 columns per worksheet.');
    }
    const names=Array.from({length:range.e.c-range.s.c+1},(_,i)=>lower(address(header,range.s.c+i)?.v));
    const indexes = indiaMartHeaders.map(name=>names.indexOf(lower(name)));
    if (indexes.some((index,i)=>index<0 || names.lastIndexOf(lower(indiaMartHeaders[i]))!==index)
      || indexes.some(index=>{const cell=address(header,range.s.c+index);return cell?.f||cell?.F;})) {
      throw new Error('Use the eight IndiaMART template headers once each in '+sheetName+'.');
    }
    recognized += 1;
    for(let r=header+1;r<=range.e.r;r+=1){
      const cells = indexes.map(index=>address(r,range.s.c+index));
      const [date, number, contact, product, location, company, email, note] = cells.map(cell=>normalize(cell?.v));
      if (!cells.some(cell=>normalize(cell?.v)||cell?.f||cell?.F)) continue;
      if (++rowCount>1000) throw new Error('Include at most 1,000 inquiry rows across the workbook.');
      const serial = typeof cells[0]?.v==='number' ? SSF.parse_date_code(cells[0].v,{date1904:workbook.Workbook?.WBProps?.date1904===true}) : null;
      const received=receiptDate(date,serial);
      const phone=normalizePhone(number);
      let message = '';
      if(cells.some(cell=>cell?.f||cell?.F)) message='Replace formulas with their values.';
      else if(!received) message='Enter a past inquiry date.';
      else if(phone&&!/^\+?\d{7,15}$/.test(phone)) message='Review the contact number.';
      else if(email&&(email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)||email.split('@').length!==2)) message='Review the email address.';
      else if(!contact&&!phone&&!email&&!company) message='Enter a contact or organisation.';
      else if(company.length>200||contact.length>500||product.length>200||location.length>500||note.length>1900) message='Shorten the field values.';
      if(message||!received){
        issues.push({sheet:sheetName,row:r+1,message});
        continue;
      }
      const row={sheet:sheetName,row:r+1,received,phone,contact,product,location,company,email,note};
      const key=evidence(row);
      const group=groups.get(key)??[];
      const repeat=group.find(previous=>lower(previous.company)===lower(company)
        || (previous.sheet!==sheetName && (!previous.company||!company)));
      if(repeat){
        if (!repeat.company && company) repeat.company=company;
        supplements+=1;
      } else groups.set(key,[...group,row]);
    }
  }
  if (!recognized) throw new Error('Use the IndiaMART Excel template headers.');
  if (!rowCount) throw new Error('Add at least one inquiry to the workbook.');
  const rows=[...groups.values()].flat().sort((a,b)=>workbook.SheetNames.indexOf(a.sheet)-workbook.SheetNames.indexOf(b.sheet)||a.row-b.row);
  const byIdentity=new Map<string,number>();
  for(const row of rows) byIdentity.set(identity(row),(byIdentity.get(identity(row))??0)+1);
  const leads=await Promise.all(rows.map(async row=>{
    const key=identity(row);
    const matchingInquiry=(byIdentity.get(key)??0)>1;
    const fingerprint=matchingInquiry ? JSON.stringify([evidence(row),lower(row.company)]) : key;
    const reference='INDIAMART-XLSX-'+(await hash(fingerprint)).slice(0,32);
    const parts=row.location.split(',').map(normalize);
    const countryOnly=parts.length===1 && /^(india|bangladesh|nepal|bhutan|sri lanka|pakistan)$/i.test(parts[0]);
    const city=countryOnly ? null : parts[0]||null;
    const state=parts[1]||null;
    const country=countryOnly ? parts[0] : parts.slice(2).join(', ')||null;
    return {...row,reference,city,state,country,matchingInquiry};
  }));
  return {leads,issues,supplements};
}

type Existing = Pick<LeadDetail['data'],'id'|'row_version'|'external_reference'|'received_at'|'mobile'|
  'contact_route'|'contact_person'|'city'|'email'>;
export async function reviewIndiaMartLeads(db:Db,organization:string,leads:IndiaMartLead[]) {
  const records:Existing[]=[];
  for(let offset=0;;offset+=500){
    const {data,error}=await db.from('leads').select('id,row_version,external_reference,received_at,mobile,contact_route,contact_person,city,email')
      .eq('organization_id',organization).eq('source_key','indiamart').order('id').range(offset,offset+499);
    if(error) throw new Error(commandError(error));
    records.push(...data);
    if(data.length<500) break;
  }
  const references=new Map(records.filter(row=>row.external_reference).map(row=>[row.external_reference,row]));
  const candidates=new Map<string,Existing[]>();
  for(const row of records){
    if (row.external_reference?.startsWith('INDIAMART-XLSX-')) continue;
    const day=indiaDay.format(new Date(row.received_at));
    const list=candidates.get(day)??[];
    list.push(row);
    candidates.set(day,list);
  }
  return leads.map(lead=>{
    const existing=references.get(lead.reference);
    const possibleDuplicate=!existing && (candidates.get(indiaDay.format(new Date(lead.received)))??[]).some(row=>
      (lead.phone && comparablePhone(row.mobile??row.contact_route??'')===comparablePhone(lead.phone))
      || (lead.email && lower(row.email)===lower(lead.email))
      || (lead.contact && lead.city && lower(row.contact_person)===lower(lead.contact) && lower(row.city)===lower(lead.city)));
    return {lead,existing,possibleDuplicate};
  });
}

async function operationKey(reference:string,action:string){
  const hex=await hash('avi-indiamart:'+action+':'+reference);
  return [hex.slice(0,8),hex.slice(8,12),'5'+hex.slice(13,16),'8'+hex.slice(17,20),hex.slice(20,32)].join('-');
}

export async function saveIndiaMartLead(db:Db,organization:string,entry:Awaited<ReturnType<typeof reviewIndiaMartLeads>>[number]) {
  const {lead,existing}=entry;
  const product=lead.product ? [{category:'Other',model:lead.product,quantity:'1'}] : [];
  const summary=lead.note ? lead.note+'\n\nImported from IndiaMART. The source does not record the call date.' : '';
  let id=existing?.id;
  let created=false;
  if(!id){
    const {data,error}=await db.rpc('command_lead_management',{p_org:organization,p_action:'create',
      p_key:await operationKey(lead.reference,'create'),p_input:{fields:{
        source:'indiamart',stage:'new',routing:'unassigned',customer:lead.company||'Organisation not provided',
        contact:lead.contact||null,mobile:lead.phone||null,email:lead.email||null,city:lead.city,
        state:lead.state,country:lead.country,received_at:lead.received,external_reference:lead.reference,
        missing_contact_reason:lead.phone||lead.email ? null : 'No contact number or email in the IndiaMART workbook',
      },products:product}});
    if(error) throw new Error(commandError(error));
    id=(data as {id:string}).id;
    created=true;
  }
  const savedId=id;
  const read=async()=>{
    const {data,error}=await db.rpc('read_lead_management',{p_org:organization,p_id:savedId});
    if(error) throw new Error(commandError(error));
    return data as unknown as LeadDetail;
  };
  const detail=await read();
  if(created && (detail.data.source_key!=='indiamart' || detail.data.external_reference!==lead.reference
    || detail.data.prospect_name!==(lead.company||'Organisation not provided') || detail.data.contact_person!==(lead.contact||null)
    || detail.data.city!==lead.city || detail.data.state!==lead.state || detail.data.country!==lead.country
    || detail.data.mobile!==(lead.phone||null) || detail.data.email!==(lower(lead.email)||null)
    || Date.parse(detail.data.received_at)!==Date.parse(lead.received) || detail.products.length!==product.length
    || (product.length>0 && detail.products[0]?.model!==lead.product))) {
    throw new Error('The saved lead differs from the workbook mapping.');
  }
  const hasCall=(record:LeadDetail)=>record.timeline.some(event=>event.kind==='Call'&&event.details.summary===summary);
  if(summary && !hasCall(detail)){
    const {error}=await db.rpc('command_lead_management',{p_org:organization,p_action:'activity',
      p_key:await operationKey(lead.reference,'activity'),p_input:{id,version:detail.data.row_version,kind:'Call',summary}});
    if(error) throw new Error(commandError(error));
    if(!hasCall(await read())) throw new Error('The call note could not be verified.');
  }
  return {created,call:Boolean(summary)};
}
