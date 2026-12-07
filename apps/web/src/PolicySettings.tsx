import { ExpenseChoice } from './ExpenseChoice';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '../../../packages/domain/database.types';

import { FieldSettings } from './FieldSettings';

type Section = 'expense' | 'tender';
type ExpenseRule = {
  category: string; grade: string; geography: string; travel_type: string;
  calculation: 'actual' | 'mileage' | 'daily'; partial_day: 'none' | 'half';
  rate: string | null; cap: string | null; receipt_threshold: string | null;
  tax_included: boolean; exception_allowed: boolean; travel_approval_required: boolean; prepayment_allowed: boolean;
  effective_to?: string | null;
};
type Route = { process: string; subject: string | null; primary: string; alternate: string | null; limit: string | null };
export type ExpenseCategory = { code: string; label: string; active: boolean; route: boolean;
  calculation: 'actual' | 'mileage' | 'daily'; cap?: string | null; cap_scope?: 'Day' | 'Claim'; receipt_threshold?: string | null };
type Values = { rules: ExpenseRule[]; routes: Route[]; categories?: ExpenseCategory[]; approval_threshold?: string | null };
export type Revision = { id: string; revision: number; effective_on: string; published_at?:string; published_by_name?:string; settings: Values };
type Snapshot = { today: string; currency: string; expense: Revision | null; tender: Revision | null };
type Staff = { membership_id: string; display_name: string; status: string };

const sections = { expense: 'Expense policy', tender: 'Tender approval' };
const processes = {
  expense: [['travel', 'Travel authorization'], ['manager', 'Manager approval'], ['senior', 'Senior manager / MD approval'], ['finance', 'Finance review']],
  tender: [['bid', 'Bid decision'], ['submission', 'Submission approval'], ['waiver', 'Checklist waiver']],
};
const newRule: ExpenseRule = {
  category: '', grade: '*', geography: '*', travel_type: '*', calculation: 'actual', partial_day: 'none',
  rate: null, cap: null, receipt_threshold: null, tax_included: false, exception_allowed: false,
  travel_approval_required: false, prepayment_allowed: false,
};
const ruleScopes = [['category','Category code'],['grade','Employee grade'],['geography','Geography'],['travel_type','Travel type']] as const;
const options = [
  ['tax_included','Includes tax'], ['exception_allowed','Allow approved exceptions'],
  ['travel_approval_required','Requires travel approval'], ['prepayment_allowed','Allow prepaid expenses'],
] as const;

export function PolicySettings({ db, organization }: { db: SupabaseClient<Database>; organization: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [staff, setStaff] = useState<Staff[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  const [section, setSection] = useState<Section|'field'>('expense');

  useEffect(() => {
    let current = true;
    void Promise.all([
      db.rpc('read_operating_policy_settings', { p_org: organization }),
      db.rpc('staff_directory', { p_org: organization }),
    ]).then(([settings, directory]) => {
      if (!current) return;
      if (settings.error || directory.error || !settings.data) {
        setLoadError(true);
        return;
      }
      setSnapshot(settings.data as unknown as Snapshot);
      setStaff(directory.data ?? []);
    });
    return () => { current = false; };
  }, [db, organization, reload]);

  return <section className="panel" aria-labelledby="settings-title">
    <h1 id="settings-title">Organization settings</h1>
    <div className="settings-tabs" aria-label="Policy sections">
      {(Object.keys(sections) as Section[]).map(key => <button key={key} className="secondary"
        aria-pressed={section === key} onClick={() => setSection(key)}>{sections[key]}</button>)}
      <button className="secondary" aria-pressed={section==='field'} onClick={()=>setSection('field')}>Field Operations</button>
    </div>
    {section==='field' ? <FieldSettings db={db} organization={organization}/> : loadError ? <p role="alert">Policy settings are unavailable. <button className="link"
      onClick={() => { setLoadError(false); setReload(value => value + 1); }}>Retry</button></p>
      : snapshot ? <PolicyEditor key={section + (snapshot[section]?.id ?? '')} section={section}
        latest={snapshot[section]} today={snapshot.today} currency={snapshot.currency} staff={staff}
        db={db} organization={organization} refresh={() => setReload(value => value + 1)} />
      : <p role="status">Loading policy settings…</p>}
    {section==='tender'&&<TenderReminderSettings db={db} organization={organization}/>}
  </section>;
}

export function PolicyEditor({ section, latest, today, currency, staff, db, organization, refresh, categories,allowMileageChanges=true,adminExpenseApproval=false }: {
  section: Section; latest: Revision | null; today: string; currency: string; staff: Staff[];
  db: SupabaseClient<Database>; organization: string; refresh: () => void; categories?: ExpenseCategory[]; allowMileageChanges?:boolean; adminExpenseApproval?:boolean;
}) {
  const [values, setValues] = useState<Values>(latest?.settings ?? { rules: [], routes: [] });
  const [effective, setEffective] = useState(latest && latest.effective_on > today ? latest.effective_on : today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const operation = useRef<{ body: string; key: string } | undefined>(undefined);
  const changeRule = (index: number, edit: Partial<ExpenseRule>) => setValues(old => ({
    ...old, rules: old.rules.map((rule, i) => i === index ? { ...rule, ...edit } : rule),
  }));
  const changeRoute = (index: number, edit: Partial<Route>) => setValues(old => ({
    ...old, routes: old.routes.map((route, i) => i === index ? { ...route, ...edit } : route),
  }));
  const categoryRows = values.categories ?? categories ?? [];
  function changeCategory(index: number, edit: Partial<ExpenseCategory>) {
    setValues(old => ({ ...old, categories: categoryRows.map((category, i) => i === index ? { ...category, ...edit } : category) }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || conflict) return;
    setBusy(true);
    setError('');
    const published = section==='expense'&&categories ? { ...values, categories: categoryRows } : values;
    const body = JSON.stringify({ effective, values: published });
    if (operation.current?.body !== body) operation.current = { body, key: crypto.randomUUID() };
    try {
      const result = await db.rpc('publish_operating_policy_settings', {
        p_org: organization, p_section: section, p_expected: latest?.id ?? null,
        p_effective_on: effective, p_settings: published as Json, p_key: operation.current.key,
      });
      if (result.error?.code === 'PT409') {
        setConflict(true);
        setError('This policy changed while you were editing. Reload the latest version before saving.');
      } else if (result.error?.code === '22023') {
        setError(result.error.message);
      } else if (result.error) {
        setError('Unable to confirm the save. Try again with the same details.');
      } else {
        refresh();
      }
    } catch {
      setError('Unable to confirm the save. Try again with the same details.');
    } finally {
      setBusy(false);
    }
  }

  return <>
    <p className="muted">{latest ? `Saved version ${latest.revision} · Effective ${latest.effective_on}` : 'No policy has been saved.'}</p>
    <form onSubmit={save} className="policy-form">
      <label>Effective date<input required type="date" min={today} value={effective} onChange={event => setEffective(event.target.value)} /></label>
      {section === 'expense' && <>
        {categories && <details><summary>Expense categories and receipt policies</summary>
          <div className="table-scroll"><table className="lead-table"><thead><tr>
            <th>Code</th><th>Category</th><th>Calculation</th><th>Active</th><th>Travel route</th><th>Receipt threshold ({currency})</th><th>Limit ({currency})</th><th>Limit scope</th>
          </tr></thead><tbody>{categoryRows.map((category, index) => <tr key={index}>
            <td><input aria-label="Category code" required value={category.code} maxLength={31} onChange={event => changeCategory(index, { code: event.target.value.toUpperCase() })}/></td>
            <td><input aria-label="Category name" required value={category.label} maxLength={100} onChange={event => changeCategory(index, { label: event.target.value })}/></td>
            <td><ExpenseChoice label="Category calculation" value={category.calculation} onChange={selectedValue=> changeCategory(index, { calculation: selectedValue as ExpenseCategory['calculation'] })}>
              <option value="actual">Actual cost</option><option value="mileage" disabled={!allowMileageChanges}>Mileage</option><option value="daily">Daily allowance</option>
            </ExpenseChoice></td>
            <td><input type="checkbox" aria-label="Category active" checked={category.active} onChange={event => changeCategory(index, { active: event.target.checked })}/></td>
            <td><input type="checkbox" aria-label="Travel route required" checked={category.route} onChange={event => changeCategory(index, { route: event.target.checked })}/></td>
            <td><input aria-label="Category receipt threshold" inputMode="decimal" value={category.receipt_threshold ?? ''} onChange={event => changeCategory(index, { receipt_threshold: event.target.value || null })}/></td>
            <td><input aria-label="Category cost limit" inputMode="decimal" value={category.cap ?? ''} onChange={event => changeCategory(index, { cap: event.target.value || null })}/></td>
            <td><ExpenseChoice label="Category limit scope" value={category.cap_scope??'Claim'} onChange={selectedValue=>changeCategory(index,{cap_scope:selectedValue as 'Day'|'Claim'})}>
              <option value="Claim">Per claim</option><option value="Day">Per day</option>
            </ExpenseChoice></td>
          </tr>)}</tbody></table></div>
          <button type="button" className="secondary" onClick={() => setValues(old => ({ ...old,
            categories: [...categoryRows, { code: '', label: '', active: true, route: false, calculation: 'actual' }] }))}>Add category</button>
        </details>}
        <h2>Mileage rates and expense rules</h2>
        <p className="muted">Use * for an unrestricted scope. For mileage, enter TWO_WHEELER or FOUR_WHEELER as the travel type.</p>
        {values.rules.map((rule, i) => <fieldset key={i} disabled={!allowMileageChanges&&rule.calculation==='mileage'}>
          <legend>Expense rule {i + 1}</legend>
          <div className="policy-fields">
            {ruleScopes.map(([key, label]) => <label key={key}>{label}
              <input required maxLength={31} value={rule[key]}
                onChange={event => changeRule(i, { [key]: event.target.value.toUpperCase() })} />
            </label>)}
            <ExpenseChoice label="Calculation" value={rule.calculation} onChange={selectedValue=> changeRule(i, {
              calculation: selectedValue as ExpenseRule['calculation'], rate: null, partial_day: 'none',
            })}>
              <option value="actual">Actual cost</option><option value="mileage" disabled={!allowMileageChanges}>Mileage</option><option value="daily">Daily allowance</option>
            </ExpenseChoice>
            {rule.calculation !== 'actual' && <label>Rate per {rule.calculation === 'mileage' ? 'kilometre' : 'day'} ({currency})
              <input required inputMode="decimal" value={rule.rate ?? ''} onChange={event => changeRule(i, { rate: event.target.value })} />
            </label>}
            {rule.calculation === 'mileage' && <label>Rate effective to<input type="date" min={effective}
              value={rule.effective_to ?? ''} onChange={event => changeRule(i, { effective_to: event.target.value || null })}/></label>}
            {rule.calculation === 'daily' && <ExpenseChoice label="Partial day" value={rule.partial_day}
              onChange={selectedValue=> changeRule(i, { partial_day: selectedValue as ExpenseRule['partial_day'] })}>
              <option value="none">No partial-day allowance</option><option value="half">Half rate</option>
            </ExpenseChoice>}
            <label>Cap ({currency})<input inputMode="decimal" value={rule.cap ?? ''} onChange={event => changeRule(i, { cap: event.target.value || null })} /></label>
            <label>Receipt threshold ({currency})<input inputMode="decimal" value={rule.receipt_threshold ?? ''} onChange={event => changeRule(i, { receipt_threshold: event.target.value || null })} /></label>
          </div>
          <div className="policy-options">{options.map(([key, label]) => <label key={key}>
            <input type="checkbox" checked={rule[key]} onChange={event => changeRule(i, { [key]: event.target.checked })} /> {label}
          </label>)}</div>
          <button className="secondary" type="button" onClick={() => setValues(old => ({ ...old, rules: old.rules.filter((_, index) => index !== i) }))}>Remove rule</button>
        </fieldset>)}
        <div><button type="button" className="secondary" onClick={() => setValues(old => ({ ...old, rules: [...old.rules, { ...newRule }] }))}>Add expense rule</button></div>
        <label>Senior approval threshold ({currency})<input inputMode="decimal" value={values.approval_threshold ?? ''}
          onChange={event => setValues(old => ({ ...old, approval_threshold: event.target.value || null }))}/></label>
      </>}
      {adminExpenseApproval?<p>Expense and travel requests go directly to Admin for approval.</p>:<>
      <h2 data-approval-routes tabIndex={-1}>Approval routes</h2>
      {values.routes.map((route, i) => <fieldset key={i}>
        <legend>Approval route {i + 1}</legend>
        <div className="policy-fields">
          <ExpenseChoice label="Approval step" value={route.process} onChange={selectedValue=> changeRoute(i, { process: selectedValue })}>
            {processes[section].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </ExpenseChoice>
          {([['subject', 'Applies to', 'All staff'], ['primary', 'Primary approver', 'Select staff'], ['alternate', 'Alternate approver', 'No alternate']] as const).map(([key, label, empty]) => <ExpenseChoice label={label} key={key} value={route[key] ?? ''} required={key === 'primary'} onChange={selectedValue=> changeRoute(i, { [key]: selectedValue || (key === 'primary' ? '' : null) })}>
              <option value="">{empty}</option>
              {staff.filter(member => member.status === 'Active' || member.membership_id === route[key]).map(member =>
                <option key={member.membership_id} value={member.membership_id} disabled={member.status !== 'Active'}>
                  {member.display_name}{member.status !== 'Active' ? ' (inactive)' : ''}
                </option>)}
            </ExpenseChoice>)}
          <label>Approval limit ({currency})<input inputMode="decimal" placeholder="No amount limit" value={route.limit ?? ''}
            onChange={event => changeRoute(i, { limit: event.target.value || null })} /></label>
        </div>
        <button className="secondary" type="button" onClick={() => setValues(old => ({ ...old, routes: old.routes.filter((_, index) => index !== i) }))}>Remove route</button>
      </fieldset>)}
      <div><button className="secondary" type="button" onClick={() => setValues(old => ({
        ...old, routes: [...old.routes, { process: processes[section][0][0], subject: null, primary: '', alternate: null, limit: null }],
      }))}>Add approval route</button></div>
      </>}
      {error && <p role="alert" className="error">{error}</p>}
      <div>
        <button disabled={busy || conflict}>{busy ? 'Saving…' : 'Save new version'}</button>
        {conflict && <button type="button" className="secondary" onClick={refresh}>Reload latest version</button>}
      </div>
    </form>
  </>;
}

function TenderReminderSettings({db,organization}:{db:SupabaseClient<Database>;organization:string}) {
  const [offsets,setOffsets]=useState<string>();
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  useEffect(()=>{
    let current=true;
    void db.rpc('tender_alert_policy',{p_org:organization}).then(result=>{
      if(!current)return;
      if(result.error)setError('Tender reminders could not be loaded.');
      else setOffsets(result.data.join(', '));
    });
    return ()=>{current=false;};
  },[db,organization]);
  return <form className="policy-form" onSubmit={async event=>{
    event.preventDefault();
    if(busy||offsets===undefined)return;
    const days=offsets.trim()?offsets.split(',').map(piece=>Number(piece.trim())):[];
    if(days.length>6||days.some(day=>!Number.isInteger(day)||day<1||day>60)){setError('Enter up to six numbers from 1 to 60.');return;}
    setBusy(true);setError('');setMessage('');
    try{
      const result=await db.rpc('tender_alert_policy',{p_org:organization,p_days:days});
      if(result.error){setError(result.error.message);return;}
      setOffsets(result.data.join(', '));setMessage('Tender reminders updated.');
    }finally{setBusy(false);}
  }}>
    <fieldset disabled={busy||offsets===undefined}><legend>Tender task reminders</legend>
      <label>Days before each milestone<input value={offsets??''} onChange={event=>setOffsets(event.target.value)} placeholder="3, 1"/></label>
      <p className="muted">Use comma-separated days. Leave blank to turn off tender deadline tasks.</p>
      <button type="submit">Save reminder times</button>
    </fieldset>
    {message&&<p role="status">{message}</p>}{error&&<p className="error" role="alert">{error}</p>}
  </form>;
}
