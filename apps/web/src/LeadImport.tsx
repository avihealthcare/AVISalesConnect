import { useRef, useState, type ChangeEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import {downloadFile,readLeadWorkbook} from './spreadsheets';
import type { Database } from '../../../packages/domain/database.types';

import {applyLeadImportOptions,leadColumns,leadPayload,leadTemplate} from './leadSheet';
import {commandError, type Option, type Person} from './leadModel';
const fields = ['prospect_name', 'received_at', 'contact_route', 'missing_contact_reason', 'requirement_text'] as const;
const template = fields.join(',') + '\r\n';
type LeadInput = Record<typeof fields[number], string | null> & { source: 'CSV' };
type ImportRow = { number: number; name: string; input: LeadInput; extended?:ReturnType<typeof leadPayload>; issue?: string; saved?: boolean };

export function readCsv(text: string) {
  const input = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let enclosed = false;
  let closed = false;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (enclosed) {
      if (char !== '"') field += char;
      else if (input[index + 1] === '"') { field += '"'; index += 1; }
      else { enclosed = false; closed = true; }
    } else if (char === ',') {
      row.push(field); field = ''; closed = false;
    } else if (char === '\n' || char === '\r') {
      row.push(field); rows.push(row);
      row = []; field = ''; closed = false;
      if (char === '\r' && input[index + 1] === '\n') index += 1;
    } else if (char === '"' && field === '' && !closed) {
      enclosed = true;
    } else {
      if (closed || char === '"') throw new Error('A quoted CSV cell is malformed.');
      field += char;
    }
  }
  if (enclosed) throw new Error('A quoted CSV cell is unfinished.');
  if (row.length || field || closed) rows.push([...row, field]);
  return rows;
}

async function requestKey(input: unknown) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(input))));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes.slice(0,16), value => value.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join('-');
}

export function LeadImport({ db, organization, sources, staff, stages = [], lossReasons = [], onSaved }: {
  db: SupabaseClient<Database>; organization: string; sources:string[]; staff?:Person[];
  stages?:Option[]; lossReasons?:Option[]; onSaved: () => void;
}) {
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [message, setMessage] = useState('');
  const [invalidFile, setInvalidFile] = useState(false);
  const [fileLabel,setFileLabel] = useState('CSV');
  const [busy, setBusy] = useState(false);
  const [owner, setOwner] = useState('');
  const [stage, setStage] = useState('new');
  const [lossReason, setLossReason] = useState('');
  const [closureReason, setClosureReason] = useState('');
  const selectedStage = stages.find(item=>item.code===stage);
  const [started, setStarted] = useState(false);
  const committing = useRef(false);
  const unavailable = (owner !== '' && !staff?.some(person => person.id === owner))
    || (stage !== 'new' && !selectedStage)
    || (selectedStage?.behavior==='lost' && lossReason !== '' && !lossReasons.some(item=>item.code===lossReason));
  const prepared = rows.map(row => {
    if (row.issue || row.saved || (!owner && stage === 'new')) return row;
    try {
      const payload = row.extended ?? leadPayload(name =>
        name === 'source' ? 'csv' : row.input[name as keyof LeadInput] ?? null, sources);
      return {...row, extended:applyLeadImportOptions(payload, owner, selectedStage, lossReason, closureReason)};
    } catch (error) {
      return {...row, issue:(error as Error).message};
    }
  });
  const ready = prepared.filter(row => !row.issue && !row.saved).length;

  async function preview(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    setRows([]);
    setStarted(false);
    setOwner('');
    setStage('new');
    setLossReason('');
    setClosureReason('');
    setMessage('');
    setInvalidFile(false);
    if (!file) return;
    setBusy(true);
    try {
      if (file.size > 1024 * 1024) throw new Error('Choose a CSV, XLS or XLSX file under 1 MB.');
      const extension = file.name.split('.').at(-1)?.toLowerCase();
      if (extension!=='csv' && extension!=='xls' && extension!=='xlsx') throw new Error('Choose a CSV, XLS or XLSX file.');
      setFileLabel(extension.toUpperCase());
      const bytes = await file.arrayBuffer();
      const parsed = extension==='csv'
        ? {data:readCsv(new TextDecoder('utf-8',{fatal:true}).decode(bytes)),formulas:new Set<number>(),firstRow:1}
        : await readLeadWorkbook(bytes);
      const [header = [], ...data] = parsed.data;
      const names = header.map(value => value.trim().toLowerCase());
      if (!names.includes('prospect_name') || !names.includes('received_at') || new Set(names).size !== names.length) {
        throw new Error('Use the template headers, including prospect_name and received_at.');
      }
      const allowed:string[]=[...leadColumns,'contact_route'];
      if(names.some(name=>!allowed.includes(name)))throw Error('Unknown column. Use the template headers.');
      const rich=names.some(name=>!(fields as readonly string[]).includes(name));
      const used = new Set<string>();
      const reviewed = data.map((row, index): ImportRow => {
        const read = (name: string) => row[names.indexOf(name)]?.trim() || null;
        const original = read('received_at');
        const timestamp = original ? new Date(original) : null;
        const timed = Boolean(original && /T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(original) &&
          timestamp && Number.isFinite(timestamp.valueOf()) && timestamp.valueOf() <= Date.now());
        const input: LeadInput = {
          source: 'CSV', prospect_name: read('prospect_name'), received_at: timed ? timestamp!.toISOString() : original,
          contact_route: read('contact_route'), missing_contact_reason: read('missing_contact_reason'), requirement_text: read('requirement_text'),
        };
        if(rich){
          try{
            if(parsed.formulas.has(index+1))throw Error('Replace formulas with values.');
            if(row.length!==names.length)throw Error('Column count differs from the header.');
            const extended=leadPayload(read,sources);
            const key=JSON.stringify(extended);
            if(used.has(key))throw Error('Exact repeat in this file.');
            used.add(key);
            return {number:index+parsed.firstRow+1,name:extended.fields.customer!,input,extended};
          }catch(error){return {number:index+parsed.firstRow+1,name:input.prospect_name||'',input,issue:(error as Error).message};}
        }
        const fingerprint = JSON.stringify(input);
        const issue = parsed.formulas.has(index+1) ? 'Replace formulas with their values.'
          : row.length !== names.length ? 'Column count differs from the header.'
          : !input.prospect_name || input.prospect_name.length > 200 ? 'Enter a name up to 200 characters.'
          : !timed ? 'Use a past receipt time with an offset, such as 2026-01-01T10:00:00+05:30.'
          : !input.contact_route && !input.missing_contact_reason ? 'Enter contact details or a missing-contact reason.'
          : input.contact_route && (!/^([+]?[0-9]{7,15}|[^\s@]+@[^\s@]+\.[^\s@]+)$/.test(input.contact_route) || input.contact_route.length > 254) ? 'Review the phone number or email.'
          : (input.missing_contact_reason?.length ?? 0) > 500 || (input.requirement_text?.length ?? 0) > 10000 ? 'Shorten the notes.'
          : used.has(fingerprint) ? 'Exact repeat in this file.' : undefined;
        if (!issue) used.add(fingerprint);
        return { number: index + parsed.firstRow + 1, name: input.prospect_name ?? '', input, issue };
      }).filter((_,index) => parsed.formulas.has(index+1)||data[index].some(cell => cell.trim()));
      if (!reviewed.length || reviewed.length > 250) throw new Error('Include between 1 and 250 rows per file.');
      setRows(reviewed);
    } catch (error) {
      setInvalidFile(true);
      setMessage(error instanceof Error ? error.message : 'Unable to preview this file.');
    } finally { setBusy(false); }
  }

  async function commit() {
    if (busy || committing.current || unavailable || !ready) return;
    committing.current = true;
    setStarted(true);
    setBusy(true);
    setMessage('');
    let saved = 0;
    try {
      for (const row of prepared.filter(row => !row.issue && !row.saved)) {
        const result = row.extended ? await db.rpc('command_lead_management',{
          p_org:organization,p_key:await requestKey(row.extended),p_action:'create',p_input:row.extended,
        }) : await db.rpc('create_intake_record', {
          p_org: organization, p_key: await requestKey(row.input), p_kind: 'lead', p_input: row.input,
        });
        if (result.error) {
          setMessage(`Import paused at ${fileLabel} row ${row.number}. ${commandError(result.error)}`);
          return;
        }
        saved += 1;
        setRows(previous => previous.map(item => item.number === row.number ? { ...item, saved: true } : item));
      }
      setMessage(`${saved} ${fileLabel} ${saved === 1 ? 'row' : 'rows'} saved or matched to your earlier import.`);
    } catch {
      setMessage('The import paused. Retry the remaining rows to resume.');
    } finally {
      if (saved > 0) onSaved();
      committing.current = false;
      setBusy(false);
    }
  }

  return <div className="lead-form">
    <p>Upload a CSV, XLS or XLSX file. For workbooks, use the first sheet. Excel dates use IST. Enter hospital, receipt date, and a phone, email or reason. See Instructions in the Excel template.</p>
    <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(template)}`} download="salesconnect-leads-template.csv">Download CSV template</a>
    <button className="secondary" type="button" onClick={()=>void leadTemplate(sources).then(bytes=>downloadFile(bytes,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','salesconnect-leads-template.xlsx'))
      .catch(()=>{setInvalidFile(true);setMessage('Unable to download the Excel template. Try again.');})}>Download Excel template</button>
    <label>CSV or Excel file<input type="file" accept=".csv,.xls,.xlsx,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={preview} /></label>
    {message && <p role={invalidFile ? 'alert' : 'status'}>{message}</p>}
    {rows.length > 0 && <>
      {staff&&<fieldset>
        <legend>Import options for this file</legend>
        <label>Assign leads to<select aria-label="Assign leads to" value={owner} disabled={busy||started} onChange={event=>setOwner(event.target.value)}>
          <option value="">Me (signed-in importer)</option>
          {staff.map(person=><option key={person.id} value={person.id}>{person.name}</option>)}
        </select></label>
        {stages.length>0&&<label>Initial sales stage<select aria-label="Initial sales stage" value={stage} disabled={busy||started}
          onChange={event=>{setStage(event.target.value);setLossReason('');setClosureReason('');}}>
          {!stages.some(item=>item.code==='new')&&<option value="new">New Inquiry</option>}
          {stages.map(item=><option key={item.code} value={item.code}>{item.label}</option>)}
        </select></label>}
        {selectedStage?.behavior==='qualified'&&<p>Each row needs a requirement or product and a next action or follow-up date.</p>}
        {selectedStage?.behavior==='lost'&&<label>Lost lead reason<select aria-label="Lost lead reason" value={lossReason} disabled={busy||started}
          onChange={event=>setLossReason(event.target.value)}>
          <option value="">Select reason</option>
          {lossReasons.map(item=><option key={item.code} value={item.code}>{item.label}</option>)}
        </select></label>}
        {selectedStage?.behavior==='closed'&&<label>Closure reason<textarea value={closureReason} maxLength={1000}
          disabled={busy||started} onChange={event=>setClosureReason(event.target.value)}/></label>}
      </fieldset>}
      {unavailable&&<p role="alert">The selected assignee or stage is no longer available.</p>}
      <div className="table-scroll"><table><thead><tr><th scope="col">Row</th><th scope="col">Lead</th><th scope="col">Contact / product</th><th scope="col">Review</th></tr></thead>
        <tbody>{prepared.map(row => <tr key={row.number}><td>{row.number}</td><td>{row.name}</td><td>{row.extended?.fields.mobile||row.extended?.fields.email||row.input.contact_route} {row.extended?.products[0]?.model}</td><td>{row.saved ? 'Saved' : row.issue ?? 'Ready'}</td></tr>)}</tbody>
      </table></div>
      <button type="button" disabled={busy || unavailable || !ready} onClick={commit}>{busy ? 'Importing…' : `Import ${ready} valid ${ready === 1 ? 'row' : 'rows'}`}</button>
    </>}
  </div>;
}
