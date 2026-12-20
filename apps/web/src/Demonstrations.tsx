import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '../../../packages/domain/database.types';
import { AviIcon } from './AviIcon';
import { RecordFiles } from './RecordFiles';
import { UnitHistory, DemoActionForm, DemoEquipmentForm, DemoRequestForm, DemoSettingsForm, type DemoActionSelection, type SaveDemo } from './DemonstrationForms';
import { addDemoDays, demoActions, demoDate, demoProbability, demoStages, type DemoDetail, type DemoEquipment,
  type Demonstration, type DemoStatus, type DemoWorkspace } from './demoModel';

type Db = SupabaseClient<Database>;
type DemoTab = 'Pipeline' | 'Equipment Register' | 'Availability Calendar';
type Dialog = {section:'history';unit:DemoEquipment} | { section: 'request' | 'settings' } | { section: 'equipment'; unit?: DemoEquipment }
  | ({ section: 'action'; row?:Demonstration } & DemoActionSelection);

const eventTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const operational = new Set<DemoStatus>(['Dispatched','Demonstration In Progress','Completed','Return Pending']);
const editableRequests = new Set<DemoStatus>(['Requested','Approval Pending','Approved','Scheduled']);
const tabs: DemoTab[] = ['Pipeline','Equipment Register','Availability Calendar'];

const badgeTone: Record<string,string> = {
  'Approval Pending':'caution', Requested:'neutral', Approved:'info', Scheduled:'info', 'In Transit':'info', Dispatched:'info',
  'Demonstration In Progress':'info', 'At Customer Site':'info', Completed:'good', Returned:'good', Available:'good', Reserved:'caution',
  'Return Pending':'caution', 'Under Maintenance':'caution', Rejected:'danger', Cancelled:'neutral', Retired:'neutral',
};

function Status({ value }: { value: string }) {
  return <span className={'demo-badge '+(badgeTone[value] ?? 'neutral')}>{value}</span>;
}

function DemoPerson({name}:{name:string|null}) {
  if(!name)return <span className="muted">Unassigned</span>;
  return <span className="demo-person"><span aria-hidden="true">{name.trim().split(/\s+/).slice(0,2).map(part=>part[0]).join('').toUpperCase()}</span>{name}</span>;
}

const steps=[
  {label:'Requested',statuses:['Requested']},
  {label:'Approval Pending',statuses:['Approval Pending','Approved','Scheduled']},
  {label:'Dispatched',statuses:['Dispatched']},
  {label:'In Progress',statuses:['Demonstration In Progress','Completed','Return Pending']},
  {label:'Returned & Evaluated',statuses:['Returned']},
];
function DemoProgress({detail}:{detail:DemoDetail}) {
  const index=steps.findIndex(step=>step.statuses.includes(detail.record.status));
  if(index<0)return null;
  return <ol className="demo-panel demo-stepper" aria-label="Demonstration lifecycle">
    {steps.map((step,i)=>{
      const event=[...detail.events].reverse().find(item=>step.statuses.includes(item.to_status));
      return <li key={step.label} data-progress={i<index?'done':i===index?'current':'upcoming'} aria-current={i===index?'step':undefined}>
        <span className="demo-step-node" aria-hidden="true">{i<index&&<AviIcon name="check" size={11}/>}</span>
        <strong>{step.label}</strong>
        {i===index?<small>{detail.record.status===step.label?'Current stage':detail.record.status}</small>:event&&i<index?<small>{demoDate(event.occurred_at)}</small>:null}
      </li>;
    })}
  </ol>;
}
function ReturnDate({ row }: { row: Demonstration }) {
  return <><span>{demoDate(row.expected_return_date)}</span>
    {row.overdue_days > 0 && <span className="demo-badge danger demo-late">Overdue by {row.overdue_days} day{row.overdue_days === 1 ? '' : 's'}</span>}
  </>;
}

export function Demonstrations({ db, organization, selectedId, navigate }: {
  db: Db; organization: string; selectedId?: string; navigate: (id?: string) => void;
}) {
  const [workspace, setWorkspace] = useState<DemoWorkspace>();
  const [detail, setDetail] = useState<DemoDetail>();
  const [loadError, setLoadError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [tab, setTab] = useState<DemoTab>('Pipeline');
  const [query, setQuery] = useState('');
  const [model,setModel]=useState('');
  const [stage, setStage] = useState<DemoStatus | ''>('');
  const [revision, setRevision] = useState(0);
  const [dialog, setDialog] = useState<Dialog>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const retry = useRef<{ body: string; key: string } | null>(null);

  useEffect(() => {
    let active = true;
    setLoadError('');
    void db.rpc('demo_workspace', { p_org: organization }).then(result => {
      if (!active) return;
      if (result.error) setLoadError('The demonstration workspace could not be opened. Check your access and try again.');
      else setWorkspace(result.data as unknown as DemoWorkspace);
    });
    return () => { active = false; };
  }, [db, organization, revision]);

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    setDetailError('');
    void db.rpc('demo_workspace', { p_org: organization, p_demo: selectedId }).then(result => {
      if (!active) return;
      if (result.error) setDetailError('This demonstration is unavailable.');
      else setDetail(result.data as unknown as DemoDetail);
    });
    return () => { active = false; };
  }, [db, organization, selectedId, revision]);

  function open(next: Dialog) {
    retry.current = null;
    setError('');
    setDialog(next);
  }

  const save: SaveDemo = async (action, payload) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const body = JSON.stringify([action, payload]);
      if (retry.current?.body !== body) retry.current = { body, key: crypto.randomUUID() };
      const response = await db.rpc('demo_command', { p_org: organization, p_action: action, p_key: retry.current.key, p_input: payload });
      if (response.error) throw new Error(response.error.message);
      const result = response.data as { id?: string };
      setDialog(undefined);
      retry.current = null;
      setRevision(count => count + 1);
      if (action === 'request' && result.id) navigate(result.id);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The action could not be saved. Please try again.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  if (loadError) return <section className="panel"><h1>Demonstrations</h1><p role="alert">{loadError}</p>
    <button className="secondary" onClick={() => setRevision(n => n + 1)}>Try again</button></section>;
  if (!workspace) return <section className="panel"><h1>Demonstrations</h1><p role="status">Loading demonstrations…</p></section>;

  const search = query.trim().toLowerCase();
  const models=[...new Map([...workspace.products.map(row=>[row.id,row.title] as const),...workspace.rows.map(row=>[row.product_id,row.product_model] as const)]).entries()]
    .sort((a,b)=>a[1].localeCompare(b[1]));
  const filtered = workspace.rows.filter(row => (!stage || row.status === stage) && (!model||row.product_id===model)
    && [row.demo_code,row.customer_name,row.product_model,row.salesperson,row.serial_number].some(value => value?.toLowerCase().includes(search)));
  const forms = { db, organization, workspace, save, busy, error, close: () => setDialog(undefined) };
  const selected = selectedId && detail?.record.id === selectedId ? detail : undefined;

  const actionRow=dialog?.section==='action'?(dialog.row??selected?.record):undefined;

  return <section className="demo-workspace" aria-label="Demonstration Management">
    {selectedId ? <>
      <button type="button" className="link demo-back" onClick={() => navigate()}>← All demonstrations</button>
      {detailError ? <p role="alert">{detailError}</p> : selected
        ? <DemoDetails db={db} organization={organization} detail={selected} manage={workspace.manage}
          choose={selection => open({ section:'action', ...selection })} />
        : <p role="status">Loading demonstration…</p>}
    </> : <>
      <header className="demo-page-title">
        <div><h1>Demonstrations</h1><p className="muted">Manage demo equipment, hospital evaluations, and unit returns.</p></div>
        <div className="demo-controls">
          {workspace.admin && <button type="button" className="secondary" onClick={() => open({ section:'settings' })}><AviIcon name="gear" /> Demo Settings</button>}
          {workspace.can_request && <button type="button" disabled={!workspace.products.length || !workspace.customers.length}
            onClick={() => open({ section:'request' })}><AviIcon name="add" /> Request Demonstration</button>}
        </div>
      </header>
      {workspace.can_request && (!workspace.products.length || !workspace.customers.length)
        && <p className="demo-info">Add a product model and an accessible customer before creating a demonstration request.</p>}
      <div className="demo-metrics" aria-label="Demonstration KPIs">
        {([['Active demos at hospitals','at_hospitals','building'],['Pending approvals','pending','tasks'],
          ['Available demo units','available','presentation'],['Overdue returns','overdue','clock']] as const).map(([label,key,icon]) =>
          <article key={key} className="demo-metric" data-metric={key}>
            <span>{label}</span><span className="demo-metric-icon"><AviIcon name={icon}/></span><strong>{workspace.kpis[key]}</strong></article>)}
      </div>
      <div className="demo-panel">
        <nav className="demo-tabs" aria-label="Demonstrations views">
          {tabs.map(name => <button key={name} type="button" aria-current={tab===name?'page':undefined} onClick={() => setTab(name)}>
            {name==='Pipeline'?'Demo Requests & Pipeline':name==='Equipment Register'?'Demo Equipment Register':name}
          </button>)}
        </nav>
        {tab==='Pipeline' && <>
          <div className="demo-toolbar demo-pipeline-filters">
            <label className="catalogue-search"><AviIcon name="search"/><input type="search" aria-label="Search demonstrations" placeholder="Search code, hospital, model or serial…"
              value={query} onChange={event => setQuery(event.target.value)} /></label>
            <select aria-label="Filter demonstration status" value={stage} onChange={event => setStage(event.target.value as DemoStatus | '')}>
              <option value="">All statuses</option>
              {demoStages.map(value => <option key={value}>{value}</option>)}
            </select>
            <select aria-label="Filter equipment or model" value={model} onChange={event=>setModel(event.target.value)}>
              <option value="">All equipment/models</option>{models.map(([id,name])=><option key={id} value={id}>{name}</option>)}
            </select>
            <button className="secondary" type="button" aria-label="Refresh demonstration data" onClick={() => setRevision(n => n + 1)}><AviIcon name="refresh" /></button>
          </div>
          {filtered.length ? <div className="table-scroll"><table className="lead-table demo-table">
            <thead><tr><th scope="col">Demo / Hospital</th><th scope="col">Product / Serial</th><th scope="col">Salesperson</th>
              <th scope="col">Expected return</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
            <tbody>{filtered.map(row => <tr key={row.id} className={row.overdue_days?'demo-overdue-row':undefined}>
              <td><button type="button" className="link" onClick={() => navigate(row.id)}>{row.demo_code}</button><strong>{row.customer_name}</strong>
                {row.site_name && <small>{row.site_name}</small>}</td>
              <td>{row.product_model}<small>{row.serial_number ?? 'Unassigned'}</small></td>
              <td><DemoPerson name={row.salesperson}/></td>
              <td><ReturnDate row={row} /></td><td><Status value={row.status} /></td>
              <td><div className="demo-controls demo-row-actions">
                {row.status==='Approval Pending'&&row.can_approve&&<button type="button" onClick={()=>open({section:'action',action:'approve',row})}>Approve</button>}
                <button type="button" className="secondary" onClick={()=>navigate(row.id)}>View Details</button>
              </div></td>
            </tr>)}</tbody>
          </table></div> : <p className="demo-empty muted">{query || stage || model ? 'No demonstrations match these filters.' : 'No demonstration requests yet.'}</p>}
          {workspace.legacy.length>0 && <details className="demo-legacy"><summary>Earlier demonstration logs</summary>
            <ul className="records">{workspace.legacy.map(row => <li key={row.id}><strong>{row.title}</strong>
              <p>{row.details.product_summary} {row.details.outcome}</p><small>{demoDate(row.created_at)} · {row.status}</small></li>)}</ul>
          </details>}
        </>}
        {tab==='Equipment Register' && <EquipmentRegister workspace={workspace}
          history={unit=>open({section:'history',unit})} edit={unit => open({ section:'equipment',unit })} />}
        {tab==='Availability Calendar' && <AvailabilityCalendar workspace={workspace} navigate={navigate} />}
      </div>
    </>}
    {dialog?.section==='request' && <DemoRequestForm {...forms} />}
    {dialog?.section==='settings' && <DemoSettingsForm {...forms} />}
    {dialog?.section==='history'&&<UnitHistory {...forms} unit={dialog.unit}/>}
    {dialog?.section==='equipment' && <DemoEquipmentForm {...forms} unit={dialog.unit} />}
    {dialog?.section==='action' && actionRow && <DemoActionForm key={dialog.action+actionRow.version} {...forms}
      action={dialog.action} extension={dialog.extension} record={actionRow} />}
  </section>;
}

function EquipmentRegister({ workspace, edit, history }: { history:(unit:DemoEquipment)=>void; workspace: DemoWorkspace; edit: (unit?: DemoEquipment) => void }) {
  const [filter,setFilter] = useState('');
  const rows = workspace.units.filter(row => !filter || row.product_id===filter);
  return <>
    <div className="demo-toolbar demo-register-toolbar">
      <label>Product model<select value={filter} onChange={event => setFilter(event.target.value)}>
        <option value="">All models</option>{workspace.products.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
      </select></label>
      {workspace.manage && <button type="button" onClick={() => edit()} disabled={!workspace.products.length}><AviIcon name="add" /> Add Unit</button>}
    </div>
    {rows.length ? <div className="table-scroll"><table className="lead-table demo-table">
      <thead><tr><th scope="col">Asset / Serial</th><th scope="col">Model / Accessories</th><th scope="col">Current location / Custodian</th>
        <th scope="col">Availability</th><th scope="col">Condition / Calibration</th>{workspace.manage && <th scope="col">Manage</th>}</tr></thead>
      <tbody>{rows.map(unit => <tr key={unit.id}>
        <td><strong>{unit.equipment_id}</strong><small>{unit.serial_number}</small></td>
        <td>{unit.product_model}{unit.accessories_checklist && <details><summary>Accessories</summary><p>{unit.accessories_checklist}</p></details>}</td>
        <td>{unit.current_location}<small>{unit.custodian ?? 'No custodian assigned'}</small></td>
        <td><Status value={unit.availability_status} /></td>
        <td>{unit.equipment_condition}<small>Calibrated {demoDate(unit.last_calibration_date)}</small></td>
        {workspace.manage && <td><button type="button" className="secondary" aria-label={'Edit '+unit.equipment_id}
          disabled={['In Transit','At Customer Site'].includes(unit.availability_status)} onClick={() => edit(unit)}>Edit</button> <button className="secondary" onClick={()=>history(unit)}>History ({unit.placement_history?.length??0})</button></td>}
      </tr>)}</tbody>
    </table></div> : <p className="demo-empty muted">No demo units are registered for this selection.</p>}
  </>;
}

function AvailabilityCalendar({ workspace, navigate }: { workspace: DemoWorkspace; navigate: (id: string) => void }) {
  const [starts, setStarts] = useState(workspace.today);
  const [product, setProduct] = useState('');
  const range = Array.from({length:14}, (_, index) => addDemoDays(starts, index));
  const units = workspace.units.filter(unit => !product || unit.product_id === product);
  return <>
    <div className="demo-toolbar">
      <label>Calendar start<input type="date" value={starts} onChange={event => { if (event.target.value) setStarts(event.target.value); }} /></label>
      <label>Product model<select value={product} onChange={event => setProduct(event.target.value)}>
        <option value="">All models</option>{workspace.products.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}</select></label>
      <div className="demo-controls">
        <button className="secondary" type="button" onClick={() => setStarts(addDemoDays(starts,-14))}>Previous 14 days</button>
        <button className="secondary" type="button" onClick={() => setStarts(workspace.today)}>Today</button>
        <button className="secondary" type="button" onClick={() => setStarts(addDemoDays(starts,14))}>Next 14 days</button>
      </div>
    </div>
    {units.length ? <>
      <ul className="demo-legend" aria-label="Calendar key"><li>Available</li><li className="booked">Booked</li>
        <li className="buffer">Transit buffer</li><li className="unavailable">Blocked or overdue custody</li></ul>
      <div className="table-scroll" tabIndex={0} aria-label="Scrollable equipment availability calendar">
        <table className="demo-calendar">
          <thead><tr><th scope="col">Unit / Serial</th>{range.map(day => <th key={day} scope="col">{demoDate(day)}</th>)}</tr></thead>
          <tbody>{units.map(unit => <tr key={unit.id}>
            <th scope="row"><span>{unit.equipment_id}</span><small>{unit.serial_number}</small></th>
            {range.map(day => {
              const booking = workspace.bookings.find(slot => slot.equipment_id===unit.id && day>=slot.from && day<=slot.through);
              const overdue = workspace.bookings.find(slot => slot.equipment_id===unit.id && slot.occupied && slot.expected_return_date<workspace.today && day>=workspace.today);
              const out = unit.availability_status==='Under Maintenance'||unit.availability_status==='Retired';
              const state = out ? 'unavailable' : overdue ? 'unavailable' : booking ? (day>booking.expected_return_date?'buffer':'booked') : 'free';
              const text = out ? unit.availability_status : overdue ? 'Overdue custody' : booking
                ? day>booking.expected_return_date ? 'Transit buffer' : booking.label : 'Available';
              return <td key={day} className={state} title={text}>
                {booking?.id ? <button type="button" className="link" onClick={() => navigate(booking.id!)} aria-label={text+' · '+demoDate(day)}>{text}</button>
                  : <span>{text}</span>}
              </td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>
    </> : <p className="demo-empty muted">Register a demo unit to see its availability.</p>}
  </>;
}

function DemoFacts({ items }: { items: [string,ReactNode][] }) {
  return <dl className="lead-facts demo-facts">{items.map(([key,value]) => <div key={key}><dt>{key}</dt><dd>{value ?? '—'}</dd></div>)}</dl>;
}

function DemoDetails({ db, organization, detail, manage, choose }: {
  db: Db; organization: string; detail: DemoDetail; manage: boolean; choose: (selection: DemoActionSelection) => void;
}) {
  const row = detail.record;
  const all: DemoActionSelection['action'][] = [];
  if (row.status==='Requested' && row.can_sell) all.push('submit');
  if (row.status==='Approval Pending' && row.can_approve) all.push('approve','reject');
  if ((row.can_sell&&['Requested','Approval Pending'].includes(row.status))||
      (manage&&row.can_service&&['Approved','Scheduled'].includes(row.status))) all.push('edit_booking');
  if (row.status==='Approved' && (row.can_sell || row.can_service)) all.push('schedule');
  if (manage && row.can_service && ['Approved','Scheduled'].includes(row.status)) all.push('reassign_unit');
  if (row.status==='Scheduled' && (row.can_sell || row.can_service)) all.push('dispatch');
  if (row.status==='Dispatched' && (row.can_service || row.can_sell && !row.responsible_service_engineer_id)) all.push('start');
  if (operational.has(row.status) && row.can_service) all.push('technical_feedback');
  if (operational.has(row.status) && row.status!=='Dispatched' && row.can_sell) all.push('customer_feedback');
  if (row.status==='Demonstration In Progress' && (row.can_sell || row.can_service)) all.push('complete');
  if (row.status==='Completed' && (row.can_sell || row.can_service)) all.push('queue_return');
  if (row.status==='Return Pending' && row.can_service) all.push('return');
  if (row.can_sell && ['Demonstration In Progress','Return Pending'].includes(row.status)
    && !detail.extensions.some(extension => extension.status==='Pending')) all.push('request_extension');
  if (row.can_sell && editableRequests.has(row.status)) all.push('cancel');

  return <>
    <header className="demo-panel demo-detail-title">
      <div><p className="demo-code">{row.demo_code}</p><h1>{row.customer_name}</h1>
        <p className="muted">{row.product_model}{row.site_name ? ' · '+row.site_name : ''}{row.serial_number ? ' · '+row.serial_number : ''}</p></div>
      <div className="demo-detail-status"><Status value={row.status} /><span>Return due</span><ReturnDate row={row} /></div>
      {all.length>0 && <div className="demo-controls demo-detail-actions">
        {all.map((action,index) => <button type="button" className={index>0?'secondary':undefined}
          key={action} onClick={() => choose({action})}>{demoActions[action]}</button>)}
      </div>}
    </header>
    <DemoProgress detail={detail}/>
    <div className="demo-detail-grid">
      <div className="demo-detail-column">
        <section className="demo-panel demo-section"><h2><AviIcon name="calendar"/> Schedule &amp; Assignment</h2>
          <DemoFacts items={[
            ['Responsible salesperson',<DemoPerson name={row.salesperson}/>],['Service engineer',row.engineer],
            ['Requested start',demoDate(row.requested_start_date)],['Duration',row.expected_duration_days+' days'],
            ['Expected return',demoDate(row.expected_return_date)],['Purpose',row.purpose],
          ]} />
        </section>
        <section className="demo-panel demo-section"><h2><AviIcon name="presentation"/> Logistics &amp; Custody</h2>
          <DemoFacts items={[
            ['Dispatch date',demoDate(row.dispatch_date)],['Courier or vehicle',row.courier_or_vehicle_details],
            ['Actual start',demoDate(row.actual_start_date)],['Actual return',demoDate(row.actual_return_date)],
            ['Transit buffer',row.buffer_days+' days'],['Returned condition',row.return_condition],
            ['Missing or damaged accessories',row.missing_or_damaged_accessories],['Reason closed',row.reason],
          ]} />
        </section>
        <section className="demo-panel demo-section"><h2><AviIcon name="tasks"/> Clinical Evaluation</h2>
          <DemoFacts items={[
            ['Customer feedback',row.customer_feedback],['Ease of use',row.ease_of_use_rating===null?null:row.ease_of_use_rating+' / 5'],
            ['Technical notes',row.technical_feedback],['Power and oxygen compatibility',row.site_compatibility],
            ['Accessories used',row.accessories_used],['Expected order probability',row.expected_order_probability===null?null:<span className={'demo-badge '+(row.expected_order_probability>=75?'good':row.expected_order_probability>=40?'info':'caution')}>{demoProbability(row.expected_order_probability)}</span>],
            ['Estimated order quantity',row.estimated_order_quantity],['Estimated order date',demoDate(row.estimated_order_date)],
          ]} />
          {row.related_lead_id && <a href={'/leads/'+row.related_lead_id}>Open related lead</a>}
        </section>
        <section className="demo-panel demo-section"><h2>Private evidence</h2>
          <p className="muted">Delivery challans, evaluation reports, installation or return inspection photos, and gate passes. Keep patient information out of attachments.</p>
          <RecordFiles db={db} organization={organization} record={row.id}
            canUpload={(row.can_sell || row.can_service) && !['Cancelled','Rejected'].includes(row.status)} listProcedure="demo_record_files" />
        </section>
      </div>
      <div className="demo-detail-column">
        <section className="demo-panel demo-section"><h2><AviIcon name="clock"/> Activity Timeline</h2>
          <ol className="demo-timeline">{detail.events.map(event => <li key={event.version}>
            <Status value={event.to_status}/>
            <div className="demo-event-meta"><strong>{demoActions[event.event_type as keyof typeof demoActions] ?? event.event_type}</strong>
              <span>{eventTime.format(new Date(event.occurred_at))}{event.actor ? ' · '+event.actor : ''}</span></div>
            {event.from_status !== event.to_status && <p>{event.from_status ? event.from_status+' → ' : ''}{event.to_status}</p>}
            {event.details.reason && <p>{event.details.reason}</p>}
          </li>)}</ol>
          {!detail.events.length&&<p className="muted">No activity recorded.</p>}
        </section>
        <section className="demo-panel demo-section"><h2><AviIcon name="clock"/> Extension History</h2>
          {detail.extensions.length ? <ul className="records">{detail.extensions.map(ext =>
            <li key={ext.id}><div className="demo-extension-title"><strong>{ext.extension_days} additional days</strong><Status value={ext.status} /></div>
              <p>{demoDate(ext.previous_return_date)} → {demoDate(ext.requested_return_date)}</p>
              <p>{ext.justification}</p><small>{ext.requester} · {eventTime.format(new Date(ext.requested_at))}</small>
              {ext.decision_reason && <p>{ext.decision_reason}</p>}
              {ext.approver && ext.decided_at && <small>{ext.approver} · {eventTime.format(new Date(ext.decided_at))}</small>}
              {ext.status==='Pending' && row.can_approve && ['Demonstration In Progress','Return Pending'].includes(row.status) &&
                <div className="demo-controls">
                  <button type="button" onClick={() => choose({ action:'approve_extension',extension:ext })}>Approve Extension</button>
                  <button className="secondary" type="button" onClick={() => choose({ action:'reject_extension',extension:ext })}>Reject Extension</button>
                </div>}
            </li>)}</ul> : <p className="muted">No extension requests.</p>}
        </section>
      </div>
    </div>
  </>;
}
