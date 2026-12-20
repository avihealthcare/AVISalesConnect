import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '../../../packages/domain/database.types';
import { LeadDialog } from './LeadEditor';
import { addDemoDays, demoActions, demoDate, equipmentConditions, type DemoAction, type DemoAvailability,
  type DemoChoice, type DemoEquipment, type DemoExtension, type DemoWorkspace, type Demonstration } from './demoModel';

type Payload = Record<string, Json>;
export type SaveDemo = (action: DemoAction, payload: Payload) => Promise<void>;

type DialogProps = {
  title: string; label: string; close: () => void; busy: boolean; error: string;
  onSave: (values: Payload) => void; children: ReactNode; disabled?: boolean; request?: boolean;
};

function DemoForm({ title, label, close, busy, error, onSave, children, disabled, request }: DialogProps) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || disabled) return;
    const data = Object.fromEntries(Array.from(new FormData(event.currentTarget), ([name, value]) => [name, String(value).trim()]));
    onSave(data);
  }
  return <LeadDialog className={request?"demo-dialog demo-request-dialog":"demo-dialog"} title={title} subtitle={request?"Request equipment for a customer demonstration or clinical evaluation.":undefined} onClose={() => { if (!busy) close(); }}>
    <form className={request?"lead-form demo-request-form":"lead-form"} onSubmit={submit}>
      {request?<div className="demo-request-grid">{children}</div>:children}
      {error && <p className="lead-span form-error" role="alert">{error}</p>}
      <div className="lead-span demo-form-actions">
        <button type="button" className="secondary" onClick={close} disabled={busy}>Cancel</button>
        <button type="submit" disabled={busy || disabled}>{busy ? 'Saving…' : label}</button>
      </div>
    </form>
  </LeadDialog>;
}

function Choices({ name, label, rows, optional = false, selected, onChange }: {
  name: string; label: string; rows: DemoChoice[]; optional?: boolean; selected?: string; onChange?: (value: string) => void;
}) {
  return <label>{label}<select name={name} required={!optional} {...(onChange ? { value: selected, onChange: event => onChange(event.target.value) }
    : { defaultValue: selected ?? '' })}>
    <option value="">{optional ? 'None selected' : 'Select'}</option>
    {rows.map(row => <option key={row.id} value={row.id}>{row.title}</option>)}
  </select></label>;
}

function AvailabilitySelect({ db, organization, product, starts, through, selected, setSelected, demoId, required, inline }: {
  db: SupabaseClient<Database>; organization: string; product: string; starts: string; through: string;
  selected: string; setSelected: (id: string) => void; demoId?: string; required?: boolean; inline?: boolean;
}) {
  const feedbackId=useId();
  const [units, setUnits] = useState<DemoAvailability[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!product || !starts || !through) {
      setUnits([]);
      setLoading(false);
      return;
    }
    let active = true;
    setUnits([]);
    setLoading(true);
    setError('');
    void db.rpc('demo_availability', { p_org: organization, p_product: product, p_from: starts, p_through: through, p_demo: demoId })
      .then(result => {
        if (!active) return;
        setUnits(result.error ? [] : result.data as unknown as DemoAvailability[]);
        setError(result.error ? 'Availability could not be checked. Try refreshing, or leave the unit unassigned.' : '');
        setLoading(false);
      });
    return () => { active = false; };
  }, [db, organization, demoId, product, starts, through]);

  const selectedOption = units.find(unit => unit.id === selected);
  const conflicts = units.filter(unit => unit.conflict);
  const canUseSelection = selectedOption && !selectedOption.conflict;
  return <div className={inline?"demo-availability-field":"lead-span demo-availability-field"}>
    <label>Equipment serial number<select name="equipment_id" required={required} disabled={loading&&!required} value={canUseSelection ? selected : ''}
      onChange={event => setSelected(event.target.value)} aria-describedby={feedbackId}>
      <option value="">{required ? 'Select an available unit' : 'Assign during approval'}</option>
      {units.filter(unit => !unit.conflict).map(unit => <option key={unit.id} value={unit.id}>
        {unit.equipment_id} · {unit.serial_number}
      </option>)}
    </select></label>
    <div id={feedbackId} aria-live="polite">
      {loading && <small className="muted">Checking available serial numbers…</small>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {!loading && !error && product && starts && through && units.length === 0 && <small className="muted">No usable units are registered for this model.</small>}
      {!loading && conflicts.length > 0 && <details className="demo-conflicts" open={Boolean(selectedOption?.conflict) || conflicts.length === units.length}>
        <summary>{conflicts.length === 1 ? '1 unavailable serial' : conflicts.length + ' unavailable serials'}</summary>
        <ul>{conflicts.map(({ id, serial_number, conflict }) => <li key={id}>
          <strong>{serial_number}</strong> · {conflict?.customer ?? 'Reserved'} · {demoDate(conflict?.from)} to {demoDate(conflict?.through)}
          {conflict?.rep && <> · {conflict.rep}</>}{conflict?.occupied && <> · Awaiting release</>}
        </li>)}</ul>
      </details>}
    </div>
  </div>;
}

type FormEnvironment = {
  db: SupabaseClient<Database>; organization: string; workspace: DemoWorkspace;
  save: SaveDemo; close: () => void; busy: boolean; error: string;
};

export function DemoRequestForm({ db, organization, workspace, save, close, busy, error, initialProduct }: FormEnvironment & {initialProduct?:string}) {
  const [customer, setCustomer] = useState('');
  const [product, setProduct] = useState(initialProduct ?? '');
  const [starts, setStarts] = useState(workspace.today);
  const [duration, setDuration] = useState('7');
  const [unit, setUnit] = useState('');
  const days = Number(duration);
  const through = Number.isInteger(days) && days > 0 && days <= 365 ? addDemoDays(starts, days) : '';
  const staff = workspace.staff;
  const buffer=workspace.settings.buffer_days;
  return <DemoForm request title="Request Demonstration" label="Submit Request" close={close} busy={busy} error={error}
    disabled={!workspace.can_request || !workspace.customers.length || !workspace.products.length}
    onSave={values => { void save('request', {...values,submit_for_approval:true}); }}>
    <Choices name="customer_id" label="Hospital or customer *" rows={workspace.customers} selected={customer} onChange={setCustomer} />
    <Choices key={customer} name="related_lead_id" label="Related lead" rows={customer?workspace.leads.filter(lead => lead.customer_id === customer):[]} optional />
    <Choices name="product_id" label="Product model *" rows={workspace.products} selected={product}
      onChange={value => { setProduct(value); setUnit(''); }} />
    <AvailabilitySelect db={db} organization={organization} product={product} starts={starts} through={through}
      selected={unit} setSelected={setUnit} inline />
    <label>Requested start date *<input type="date" name="requested_start_date" required value={starts} onChange={event => { setStarts(event.target.value);setUnit(''); }} /></label>
    <label>Expected duration (days) *<input type="number" name="expected_duration_days" min={1} max={365} required value={duration}
      onChange={event => { setDuration(event.target.value);setUnit(''); }} /></label>
    <p className="lead-span demo-date-summary" aria-live="polite"><strong>Expected return: {demoDate(through)}</strong>
      <span>Includes a {buffer}-day transit buffer. Equipment reserved through {demoDate(through?addDemoDays(through,buffer):undefined)}.</span></p>
    <Choices name="responsible_salesperson_id" label="Responsible salesperson" rows={staff.filter(member => member.can_assign_sales)}
      selected={workspace.actor} />
    <Choices name="responsible_service_engineer_id" label="Responsible service engineer" rows={staff.filter(member => member.can_service)} optional />
    <label className="lead-span">Purpose / Clinical Objective *<textarea name="purpose" required minLength={3} maxLength={500} rows={2}
      placeholder="e.g. ICU clinical trial evaluation or neonatal ward demonstration" /></label>
  </DemoForm>;
}

export function ProductDemoRequest({db,organization,product,close,created}:{
  db:SupabaseClient<Database>;organization:string;product:string;close:()=>void;created:(id:string)=>void;
}) {
  const [workspace,setWorkspace]=useState<DemoWorkspace>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const pending=useRef(false);
  const receipt=useRef<{body:string;key:string}|undefined>(undefined);
  useEffect(()=>{
    let active=true;
    void db.rpc('demo_workspace',{p_org:organization}).then(result=>{
      if(!active)return;
      if(result.error)setError('The demonstration workspace is unavailable.');
      else setWorkspace(result.data as unknown as DemoWorkspace);
    });
    return ()=>{active=false;};
  },[db,organization]);
  const save:SaveDemo=async(action,payload)=>{
    if(pending.current)return;
    pending.current=true;
    setBusy(true);setError('');
    const body=JSON.stringify(payload);
    if(receipt.current?.body!==body)receipt.current={body,key:crypto.randomUUID()};
    try {
      const result=await db.rpc('demo_command',{p_org:organization,p_action:action,p_key:receipt.current.key,p_input:payload});
      if(result.error)throw new Error(result.error.message);
      created((result.data as {id:string}).id);
    } catch(failure) {
      setError(failure instanceof Error?failure.message:'The request could not be saved. Try again.');
    } finally {pending.current=false;setBusy(false);}
  };
  if(workspace?.can_request&&workspace.customers.length&&workspace.products.some(row=>row.id===product)){
    return <DemoRequestForm {...{db,organization,workspace,save,close,busy,error}} initialProduct={product}/>;
  }
  return <LeadDialog className="demo-dialog" title="Request Demonstration" onClose={close}>
    <p className="demo-section" role={error?'alert':'status'}>{error||(workspace
      ?'An active product and an accessible customer are required to request a demonstration.':'Loading demonstration options…')}</p>
  </LeadDialog>;
}

export function UnitHistory({workspace,unit,save,close,busy,error}:FormEnvironment & {unit:DemoEquipment}) {
  return <DemoForm title={'Past demonstrations · '+unit.equipment_id} label={demoActions.add_history}
    close={close} busy={busy} error={error} onSave={values=>void save('add_history',{...values,id:unit.id,version:unit.version})}>
    <div className="lead-span">{unit.placement_history?.map((item,i)=><p key={i}><strong>{item.site}</strong> · {demoDate(item.started)} – {demoDate(item.returned)} · {item.outcome}</p>)}
      <small>Record a completed placement. Current custody and bookings stay unchanged.</small></div>
    <label>Hospital / site<input name="site" required maxLength={200}/></label>
    <label>Started<input name="started" type="date" max={workspace.today} required/></label>
    <label>Returned<input name="returned" type="date" max={workspace.today} required/></label>
    <label>Outcome and return condition<textarea name="outcome" required maxLength={1000}/></label>
  </DemoForm>;
}

export function DemoEquipmentForm({ workspace, unit, save, close, busy, error }: FormEnvironment & { unit?: DemoEquipment }) {
  const physicalStatus = unit?.availability_status === 'Under Maintenance' || unit?.availability_status === 'Retired' ? unit.availability_status : 'Available';
  return <DemoForm title={unit ? 'Edit demo equipment' : 'Add demo equipment'} label={demoActions.save_unit}
    close={close} busy={busy} error={error}
    onSave={values => { void save('save_unit', { ...values, id: unit?.id ?? null, version: unit?.version ?? null }); }}>
    <label>Asset code<input name="asset_code" maxLength={80} minLength={2} required defaultValue={unit?.equipment_id} /></label>
    <label>Serial number<input name="serial_number" maxLength={120} required defaultValue={unit?.serial_number} /></label>
    <Choices name="product_id" label="Product model" rows={workspace.products} selected={unit?.product_id} />
    <label>Base store or office<input name="base_location" maxLength={200} required defaultValue={unit?.base_location} /></label>
    <label>Fleet status<select name="availability_status" defaultValue={physicalStatus}>
      {['Available','Under Maintenance','Retired'].map(value => <option key={value}>{value}</option>)}</select></label>
    <label>Equipment condition<select name="equipment_condition" defaultValue={unit?.equipment_condition}>
      {equipmentConditions.map(value => <option key={value}>{value}</option>)}</select></label>
    <Choices name="responsible_employee_id" label="Responsible custodian" rows={workspace.staff} selected={unit?.responsible_employee_id ?? undefined} optional />
    <label>Last calibration date<input type="date" name="last_calibration_date" max={workspace.today} defaultValue={unit?.last_calibration_date ?? ''} /></label>
    <label className="lead-span">Accessories checklist<textarea name="accessories_checklist" maxLength={3000} defaultValue={unit?.accessories_checklist ?? ''}
      placeholder="Power cord, probes, circuits, and trolley" /></label>
  </DemoForm>;
}

export function DemoSettingsForm({ workspace, save, close, busy, error }: FormEnvironment) {
  const [validation, setValidation] = useState('');
  return <DemoForm title="Demonstration settings" label={demoActions.settings} busy={busy} error={error || validation} close={close}
    onSave={values => {
      const offsets = String(values.reminder_days).split(',').map(value => Number(value.trim()));
      if (offsets.length > 5 || offsets.some(value => !Number.isInteger(value) || value < 1 || value > 30)) {
        setValidation('Enter up to five reminder offsets between 1 and 30 days.');
        return;
      }
      setValidation('');
      void save('settings', { buffer_days: values.buffer_days, reminder_days: offsets });
    }}>
    <label>Transit and sanitization buffer (days)<input type="number" name="buffer_days" min={0} max={30} required
      defaultValue={workspace.settings.buffer_days} /></label>
    <label>Reminders before the return date<input name="reminder_days" required defaultValue={workspace.settings.reminder_days.join(', ')}
      placeholder="3, 1" aria-describedby="demo-offset-help" /></label>
    <p id="demo-offset-help" className="lead-span muted">Enter comma-separated days. The buffer is fixed for each approved booking.</p>
  </DemoForm>;
}

type DetailAction = Exclude<DemoAction, 'request' | 'save_unit' | 'settings'>;
export type DemoActionSelection = { action: DetailAction; extension?: DemoExtension };

export function DemoActionForm({ db, organization, workspace, save, close, busy, error, record, action, extension }: FormEnvironment
  & DemoActionSelection & { record: Demonstration }) {
  const [unit, setUnit] = useState(record.equipment_id ?? '');
  const [extensionDate, setExtensionDate] = useState(addDemoDays(record.expected_return_date, 1));
  const [extensionConflict, setExtensionConflict] = useState<DemoAvailability['conflict']>();
  const [bookingDate,setBookingDate]=useState(record.requested_start_date);
  const [bookingDays,setBookingDays]=useState(record.expected_duration_days);
  const extDays = Math.round((Date.parse(extensionDate) - Date.parse(record.expected_return_date)) / 86400000);
  const approval = action === 'approve' || action === 'reassign_unit';
  let fields: ReactNode;
  if (approval) {
    fields = <AvailabilitySelect db={db} organization={organization} product={record.product_id} starts={record.requested_start_date}
      through={record.expected_return_date} demoId={record.id} selected={unit} setSelected={setUnit} required />;
  } else if (action === 'edit_booking') {
    fields=<>
      <label>Requested start date<input type="date" name="requested_start_date" min={workspace.today} required value={bookingDate}
        onChange={event=>setBookingDate(event.target.value)}/></label>
      <label>Duration (days)<input type="number" min={1} max={365} name="expected_duration_days" required value={bookingDays}
        onChange={event=>setBookingDays(event.target.valueAsNumber||1)}/></label>
      {bookingDate&&bookingDays>0&&bookingDays<=365&&record.equipment_id&&<DemoExtensionCheck db={db} organization={organization}
        record={record} from={bookingDate} through={addDemoDays(bookingDate,bookingDays)}
        collision={extensionConflict} setCollision={setExtensionConflict}/>}
    </>;
  } else if (action === 'dispatch') {
    fields = <>
      <label>Dispatch date<input type="date" name="dispatch_date" max={workspace.today} required defaultValue={workspace.today} /></label>
      <label>Courier or vehicle details<input name="courier_or_vehicle_details" required maxLength={500} /></label>
    </>;
  } else if (action === 'start') {
    fields = <>
      <label>Actual start date<input type="date" name="actual_start_date" min={record.dispatch_date ?? undefined} max={workspace.today}
        required defaultValue={workspace.today} /></label>
      <label className="lead-span">Installation and commissioning notes<textarea name="technical_feedback" maxLength={3000} /></label>
    </>;
  } else if (action === 'customer_feedback') {
    fields = <>
      <label className="lead-span">Customer and clinician feedback<textarea name="customer_feedback" required maxLength={3000}
        defaultValue={record.customer_feedback ?? ''} /></label>
      <label>Ease of use (1–5)<input type="number" name="ease_of_use_rating" min={1} max={5}
        defaultValue={record.ease_of_use_rating ?? ''} /></label>
      <label>Expected order probability (%)<input type="number" name="expected_order_probability" min={0} max={100}
        defaultValue={record.expected_order_probability ?? ''} />
        <small className="muted">High 75–100%, Medium 40–74%, Low below 40%</small></label>
      <label>Estimated order quantity<input type="number" name="estimated_order_quantity" min={1} max={1000000}
        defaultValue={record.estimated_order_quantity ?? ''} /></label>
      <label>Estimated order date<input type="date" name="estimated_order_date" defaultValue={record.estimated_order_date ?? ''} /></label>
    </>;
  } else if (action === 'technical_feedback') {
    fields = <>
      <label className="lead-span">Technical feedback<textarea name="technical_feedback" required maxLength={3000}
        defaultValue={record.technical_feedback ?? ''} /></label>
      <label>Power and oxygen compatibility<textarea name="site_compatibility" maxLength={1000} defaultValue={record.site_compatibility ?? ''} /></label>
      <label>Accessories used<textarea name="accessories_used" maxLength={1000} defaultValue={record.accessories_used ?? ''} /></label>
    </>;
  } else if (action === 'return') {
    fields = <>
      <label>Actual return date<input type="date" name="actual_return_date" required max={workspace.today}
        min={record.actual_start_date ?? record.dispatch_date ?? undefined} defaultValue={workspace.today} /></label>
      <label>Return condition<select name="return_condition" required defaultValue="">
        <option value="">Select an inspection condition</option>
        {equipmentConditions.map(value => <option key={value}>{value}</option>)}
      </select></label>
      <label className="lead-span">Missing or damaged accessories<textarea name="missing_or_damaged_accessories" maxLength={3000} /></label>
    </>;
  } else if (action === 'request_extension') {
    fields = <>
      <label>Requested return date<input type="date" name="requested_return_date" required min={addDemoDays(record.expected_return_date, 1)}
        max={addDemoDays(record.expected_return_date, 365)} value={extensionDate} onChange={event => setExtensionDate(event.target.value)} /></label>
      <p className="demo-date-summary"><strong>{extDays > 0 ? extDays : '—'}</strong> additional days</p>
      <label className="lead-span">Justification<textarea name="justification" required minLength={3} maxLength={1000} /></label>
      {extDays > 0 && <DemoExtensionCheck db={db} organization={organization} record={record} through={extensionDate}
        collision={extensionConflict} setCollision={setExtensionConflict} />}
    </>;
  } else if (action === 'reject' || action === 'cancel' || action === 'reject_extension') {
    fields = <label className="lead-span">Reason<textarea name="reason" required minLength={3} maxLength={500} /></label>;
  } else if (action === 'approve_extension' && extension) {
    fields = <p className="lead-span">Extend {record.demo_code} through <strong>{demoDate(extension.requested_return_date)}</strong>?</p>;
  } else {
    fields = <p className="lead-span">{record.demo_code} · {record.customer_name}</p>;
  }
  return <DemoForm title={demoActions[action]} label={demoActions[action]} close={close} busy={busy} error={error}
    disabled={['request_extension','edit_booking'].includes(action) && Boolean(extensionConflict)} onSave={values => {
    void save(action, { ...values, id: record.id, version: record.version, extension_id: extension?.id ?? null });
  }}>{fields}</DemoForm>;
}

function DemoExtensionCheck({ db, organization, record, through, from, collision, setCollision }: {
  db: SupabaseClient<Database>; organization: string; record: Demonstration; through: string; from?:string;
  collision?: DemoAvailability['conflict']; setCollision: (value: DemoAvailability['conflict'] | undefined) => void;
}) {
  const [alternatives,setAlternatives]=useState<string[]>([]);
  useEffect(() => {
    let active = true;
    setCollision(undefined);
    void db.rpc('demo_availability', { p_org: organization, p_product: record.product_id,
      p_from: from??record.actual_start_date??record.requested_start_date, p_through: through, p_demo: record.id }).then(({ data, error }) => {
      if (!active || error) return;
      const units=data as unknown as DemoAvailability[];
      setCollision(units.find(row => row.id === record.equipment_id)?.conflict);
      setAlternatives(units.filter(row=>!row.conflict&&row.id!==record.equipment_id).map(row=>row.serial_number));
    });
    return () => { active = false; };
  }, [db, organization, record.id, record.product_id, record.equipment_id, record.actual_start_date, record.requested_start_date, from, through, setCollision]);
  return collision ? <p className="lead-span error" role="alert">
    Booking conflict with {collision.customer ?? 'another booking'} from {demoDate(collision.from)} to {demoDate(collision.through)}{collision.rep ? ' · '+collision.rep : ''}.
    {alternatives.length?` Available serials: ${alternatives.join(', ')}.`:' No other serial is available on these dates.'}
  </p> : null;
}
