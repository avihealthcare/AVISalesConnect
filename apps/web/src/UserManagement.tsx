import {useEffect,useRef,useState,type FormEvent} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {Database} from '../../../packages/domain/database.types';
import {LeadDialog} from './LeadEditor';
import {AviIcon} from './AviIcon';
import {dateTime,readFields} from './leadModel';
import {StaffAdministration} from './StaffAdministration';
import type {ProductFlags} from './productModel';

export const moduleGroups=[
  {name:'CRM & Pipeline',modules:[['dashboard','Dashboard'],['leads','Leads'],['customers','Customers']]},
  {name:'Field Operations',modules:[['attendance','Attendance'],['field_visits','Field Visits'],['visit_planner','Visit Planner'],['follow_ups','Follow-ups and Tasks'],['expenses','Travel & Expenses']]},
  {name:'Catalog & Sales',modules:[['products','Product Catalogue'],['tenders','Tenders'],['demonstrations','Demonstrations']]},
] as const;
const allModules=moduleGroups.flatMap(group=>group.modules.map(([id])=>id));
const managerModules=new Set(['leads','customers','expenses','attendance','field_visits','follow_ups']);
const labels:ReadonlyMap<string,string>=new Map(moduleGroups.flatMap(group=>group.modules.map(([id,name])=>[id,name] as const)));
type StaffRole='user'|'manager'|'admin';
const roleLabels:Record<StaffRole,string>={user:'Standard User',manager:'Manager',admin:'Admin'};
type Member={id:string;name:string;email:string|null;designation:string|null;region:string|null;admin:boolean;role?:StaffRole;modules:string[];
  tender_financials?:boolean;expense_finance?:boolean;demo_service?:boolean;product_access?:ProductFlags;active:boolean;password_pending:boolean;self:boolean;last_login:string|null;
  reporting_manager?:string|null;can_manage_reporting_lines?:boolean;manager_team_policy?:boolean};
type Mode={action:'create'}|{action:'update'|'reset'|'activate'|'deactivate';member:Member};

function strongPassword() {
  const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  return 'A7!'+Array.from(crypto.getRandomValues(new Uint8Array(17)),byte=>alphabet[byte%alphabet.length]).join('');
}

export function UserManagement({db,organization,onChanged}:{db:SupabaseClient<Database>;organization:string;onChanged:()=>void}) {
  const [users,setUsers]=useState<Member[]>();
  const [search,setSearch]=useState('');
  const [revision,refresh]=useState(0);
  const [mode,setMode]=useState<Mode>();
  const [error,setError]=useState('');
  const [financial,setFinancial]=useState<Member>();
  const [expenseReviewer,setExpenseReviewer]=useState<Member>();
  const [demoEngineer,setDemoEngineer]=useState<Member>();
  const [catalogueMember,setCatalogueMember]=useState<Member>();
  const [reportingMember,setReportingMember]=useState<Member>();
  const [financialError,setFinancialError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const pending=useRef(false);
  useEffect(()=>{
    let current=true;
    void db.rpc('workspace_user_directory',{p_org:organization}).then(result=>{
      if(!current)return;
      if(result.error)setError('Unable to load User Management.');
      else setUsers(result.data as unknown as Member[]);
    });
    return ()=>{current=false;};
  },[db,organization,revision]);
  const rows=users?.filter(member=>[member.name,member.email,member.designation,member.region].some(value=>
    value?.toLowerCase().includes(search.trim().toLowerCase())));
  const canManageReportingLines=users?.some(member=>member.self&&member.can_manage_reporting_lines);
  const managerTeamPolicy=users?.some(member=>member.self&&member.manager_team_policy)??false;
  function start(next:Mode){setMode(next);setError('');setNotice('');}
  async function save(body:Record<string,unknown>) {
    if(!mode||pending.current)return;
    pending.current=true;setBusy(true);setError('');
    try {
      const result=await db.functions.invoke('admin-users',{method:mode.action==='create'?'POST':'PATCH',
        body:{organization,action:mode.action,id:'member' in mode?mode.member.id:null,...body}});
      if(result.error){
        const context=result.error.context;
        const serverError=context instanceof Response?await context.json().catch(()=>null):null;
        setError(serverError?.error??'Unable to confirm the user change. Refresh the directory.');
        return;
      }
      setNotice(mode.action==='create'?'User created. Share the temporary password through a private channel.':
        mode.action==='reset'?'Temporary password saved. The user must choose a new password when signing in.':'User access updated.');
      setMode(undefined);refresh(value=>value+1);onChanged();
    } catch {setError('Unable to confirm the user change. Refresh the directory.');}
    finally {pending.current=false;setBusy(false);}
  }
  return <div className="lead-workspace avi-lead-console">
    <div className="page-heading avi-lead-hero"><h1>User Management</h1>
      <button className="avi-primary avi-with-icon" type="button" onClick={()=>start({action:'create'})}><AviIcon name="add"/>Create New User</button></div>
    {notice&&<p role="status" className="lead-feedback">{notice}</p>}
    {!mode&&error&&<p role="alert" className="error">{error} <button className="link" onClick={()=>{setError('');refresh(value=>value+1);}}>Retry</button></p>}
    <section className="avi-data-card" aria-label="Users">
      <div className="avi-data-filters"><label className="avi-record-search"><AviIcon name="search"/><input type="search"
        aria-label="Search users" placeholder="Search name, email, designation or region…" value={search} onChange={event=>setSearch(event.target.value)}/></label></div>
      {!users&&!error&&<p className="lead-feedback" role="status">Loading users…</p>}
      {rows&&<div className="avi-data-table table-scroll"><table className="lead-table"><thead><tr>
        <th>User Name &amp; Email</th><th>Designation &amp; Region</th><th>Role</th><th>Module Access</th><th>Status</th><th>Last Login</th><th>Actions</th>
      </tr></thead><tbody>{rows.map(member=><tr key={member.id}>
        <td><strong>{member.name}{member.self?' (you)':''}</strong><small>{member.email}</small></td>
        <td>{member.designation??'—'}<small>{member.region}</small></td>
        <td><span className="lead-badge" data-tone={member.admin||member.role==='manager'?'active':'hold'}>{roleLabels[member.role??(member.admin?'admin':'user')]}</span></td>
        <td title={member.modules.filter(item=>labels.has(item)).map(item=>labels.get(item)).join(', ')}>{member.modules.filter(item=>labels.has(item)).length} of {allModules.length} modules
          {member.tender_financials&&!member.admin&&<small>Tender financials</small>}
          {member.expense_finance&&!member.admin&&<small>Expense finance</small>}
          {member.demo_service&&!member.admin&&<small>Demo service engineer</small>}</td>
        <td><span className="lead-badge" data-tone={member.active?'won':'hold'}>{member.password_pending?'Password setup':member.active?'Active':'Inactive'}</span></td>
        <td>{member.last_login?dateTime(member.last_login):'—'}</td>
        <td><div className="lead-actions">
          <button className="secondary" type="button" onClick={()=>start({action:'update',member})}>Edit Permissions</button>
          {canManageReportingLines&&member.active&&!member.self&&<button className="secondary" type="button" onClick={()=>{
            setFinancialError('');setReportingMember(member);
          }}>Reporting Manager</button>}
          {!member.admin&&member.modules.includes('tenders')&&<button className="secondary" type="button" onClick={()=>{
            setFinancialError('');setFinancial(member);
          }}>Tender Financial Access</button>}
          {!member.admin&&member.active&&member.modules.includes('expenses')&&<button className="secondary" type="button" onClick={()=>{setFinancialError('');setExpenseReviewer(member);}}>Expense Finance Access</button>}
          {!member.admin&&member.active&&member.modules.includes('demonstrations')&&member.demo_service!==undefined&&
            <button className="secondary" type="button" onClick={()=>{setFinancialError('');setDemoEngineer(member);}}>Demo Service Access</button>}
          {!member.admin&&member.active&&member.modules.includes('products')&&member.product_access&&
            <button className="secondary" type="button" onClick={()=>setCatalogueMember(member)}>Product Access</button>}
          {!member.self&&(member.active||member.password_pending)&&<button className="secondary" type="button" onClick={()=>start({action:'reset',member})}>Reset Password</button>}
          {!member.self&&!member.password_pending&&<button className="secondary" type="button" onClick={()=>start({action:member.active?'deactivate':'activate',member})}>
            {member.active?'Deactivate':'Activate'}</button>}
        </div></td>
      </tr>)}</tbody></table>{!rows.length&&<p className="lead-feedback">No matching users.</p>}</div>}
    </section>
    <details className="panel"><summary>Staff handover</summary><StaffAdministration db={db} organization={organization}/></details>
    {reportingMember&&<LeadDialog title="Reporting Manager" onClose={()=>{if(!busy)setReportingMember(undefined);}}>
      <form onSubmit={async event=>{
        event.preventDefault();
        if(pending.current)return;
        const target=readFields(event.currentTarget).manager||null;
        pending.current=true;setBusy(true);setFinancialError('');
        try{
          const result=await db.rpc('change_staff_scope',{p_org:organization,p_action:'set_manager',
            p_subject:reportingMember.id,p_target:target,p_key:crypto.randomUUID()});
          if(result.error){
            setFinancialError(result.error.code==='42501'?'Reporting line access or staff eligibility changed. Reopen User Management and try again.':result.error.message);
            return;
          }
          setReportingMember(undefined);setNotice('Reporting line saved.');refresh(value=>value+1);
        }catch{setFinancialError('Unable to confirm the reporting line.');}
        finally{pending.current=false;setBusy(false);}
      }}>
        <p>{reportingMember.name}</p>
        <label>Manager<select name="manager" defaultValue={reportingMember.reporting_manager??''}>
          <option value="">None</option>
          {users?.filter(member=>member.id!==reportingMember.id&&!member.self&&member.active&&
            (member.role==='manager'||member.id===reportingMember.reporting_manager)).map(member=><option key={member.id} value={member.id}>{member.name}</option>)}
        </select></label>
        {financialError&&<p role="alert" className="error">{financialError}</p>}
        <button disabled={busy}>Save reporting line</button>
      </form>
    </LeadDialog>}
    {financial&&<LeadDialog title="Tender Financial Access" onClose={()=>{if(!busy)setFinancial(undefined);}}>
      <p>{financial.name} · {financial.tender_financials?'Access granted':'Access restricted'}</p>
      <p>This permission applies to financial bids and quoted prices on tenders the user can access.</p>
      {financialError&&<p className="error" role="alert">{financialError}</p>}
      <button type="button" disabled={busy} onClick={async()=>{
        setBusy(true);setFinancialError('');
        try{
          const result=await db.rpc('set_tender_financial_access',{p_org:organization,p_member:financial.id,p_enabled:!financial.tender_financials});
          if(result.error){setFinancialError(result.error.message);return;}
          setFinancial(undefined);setNotice('Tender financial access updated.');refresh(value=>value+1);
        }finally{setBusy(false);}
      }}>{financial.tender_financials?'Revoke Financial Access':'Grant Financial Access'}</button>
    </LeadDialog>}
    {expenseReviewer&&<LeadDialog title="Expense Finance Access" onClose={()=>{if(!busy)setExpenseReviewer(undefined);}}>
      <p>{expenseReviewer.name} · {expenseReviewer.expense_finance?'Access granted':'Access restricted'}</p>
      <p>Finance access allows expense settings, organization reports and payment-batch exports. Claim verification still follows the assigned approval route.</p>
      {financialError&&<p className="error" role="alert">{financialError}</p>}
      <button type="button" disabled={busy} onClick={async()=>{
        setBusy(true);setFinancialError('');
        try{
          const result=await db.rpc('set_expense_finance_access',{p_org:organization,p_member:expenseReviewer.id,p_enabled:!expenseReviewer.expense_finance});
          if(result.error){setFinancialError(result.error.message);return;}
          setExpenseReviewer(undefined);setNotice('Expense finance access updated.');refresh(value=>value+1);
        }catch{setFinancialError('Could not update expense finance access.');}finally{setBusy(false);}
      }}>{expenseReviewer.expense_finance?'Revoke Finance Access':'Grant Finance Access'}</button>
    </LeadDialog>}
    {demoEngineer&&<LeadDialog title="Demo Service Access" onClose={()=>{if(!busy)setDemoEngineer(undefined);}}>
      <p>{demoEngineer.name} · {demoEngineer.demo_service?'Service access granted':'Service access restricted'}</p>
      <p>Service access allows assignment as an engineer for installation, technical evaluation, and return inspection.</p>
      {financialError&&<p className="error" role="alert">{financialError}</p>}
      <button type="button" disabled={busy} onClick={async()=>{
        setBusy(true);setFinancialError('');
        try{
          const result=await db.rpc('demo_set_service_access',{p_org:organization,p_member:demoEngineer.id,p_enabled:!demoEngineer.demo_service});
          if(result.error){setFinancialError(result.error.message);return;}
          setDemoEngineer(undefined);setNotice('Demo service access updated.');refresh(value=>value+1);
        }catch{setFinancialError('Could not update demo service access.');}finally{setBusy(false);}
      }}>{demoEngineer.demo_service?'Revoke Service Access':'Grant Service Access'}</button>
    </LeadDialog>}
    {catalogueMember&&<CatalogueAccess db={db} organization={organization} member={catalogueMember} close={()=>setCatalogueMember(undefined)}
      saved={()=>{setCatalogueMember(undefined);setNotice('Product access updated.');refresh(value=>value+1);onChanged();}}/>}
    {mode&&<UserEditor mode={mode} managerTeamPolicy={managerTeamPolicy} close={()=>{if(!busy){setMode(undefined);setError('');}}} save={save} busy={busy} error={error}/>}
  </div>;
}

function CatalogueAccess({db,organization,member,close,saved}:{db:SupabaseClient<Database>;organization:string;member:Member;close:()=>void;saved:()=>void}) {
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const fields=[['can_view_min_selling_price','View minimum authorised selling price'],
    ['can_view_distributor_prices','View distributor price lists'],['can_share_product_docs','Share approved product literature']] as const;
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();if(saving)return;
    const data=new FormData(event.currentTarget);
    setSaving(true);setError('');
    try {
      const {error:failure}=await db.rpc('product_command',{p_org:organization,p_action:'access',p_key:crypto.randomUUID(),
        p_input:{membership_id:member.id,...Object.fromEntries(fields.map(([name])=>[name,data.has(name)]))}});
      if(failure)throw new Error(failure.message);saved();
    } catch(failure){setError(failure instanceof Error?failure.message:'Unable to update product access.');}
    finally{setSaving(false);}
  }
  return <LeadDialog title={'Product Access · '+member.name} onClose={()=>{if(!saving)close();}}>
    <form onSubmit={submit}>
      {fields.map(([name,label])=><label key={name} className="lead-check"><input type="checkbox" name={name}
        defaultChecked={member.product_access?.[name]}/>{label}</label>)}
      {error&&<p role="alert" className="error">{error}</p>}
      <button disabled={saving}>{saving?'Saving…':'Save Product Access'}</button>
    </form>
  </LeadDialog>;
}

function UserEditor({mode,managerTeamPolicy,close,save,busy,error}:{mode:Mode;managerTeamPolicy:boolean;close:()=>void;save:(data:Record<string,unknown>)=>Promise<void>;busy:boolean;error:string}) {
  const member='member' in mode?mode.member:undefined;
  const [role,setRole]=useState<StaffRole>(member?.role??(member?.admin?'admin':'user'));
  const admin=role==='admin';
  const [modules,setModules]=useState<string[]>(member?.modules.filter(item=>labels.has(item))??['dashboard']);
  const [password,setPassword]=useState('');
  const [visible,showPassword]=useState(false);
  const details=mode.action==='create'||mode.action==='update';
  const temporary=mode.action==='create'||mode.action==='reset';
  const names={create:'Create New User',update:'Edit Permissions',reset:'Reset Password',activate:'Activate User',deactivate:'Deactivate User'};
  const allowedModules=role==='manager'&&managerTeamPolicy?allModules.filter(id=>managerModules.has(id)):allModules;
  const chosen=admin?allModules:modules.filter(id=>allowedModules.some(allowed=>allowed===id));
  function toggle(ids:readonly string[]) {
    setModules(current=>ids.every(id=>current.includes(id))?current.filter(id=>!ids.includes(id)):[...new Set([...current,...ids])]);
  }
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save({...readFields(event.currentTarget),admin,role,modules:chosen,...(temporary?{password}:{})});
  }
  return <LeadDialog title={names[mode.action]} onClose={close}>
    <form className="lead-form" onSubmit={submit}>
      <fieldset disabled={busy}><legend>{details?'Account Details':member?.name}</legend>
        {details&&<div className="lead-form-grid">
          <label>Full name<input name="name" defaultValue={member?.name} required maxLength={200}/></label>
          <label>Email address<input type="email" name="email" defaultValue={member?.email??''} readOnly={Boolean(member)} required maxLength={254}/></label>
          <label>Designation<input name="designation" defaultValue={member?.designation??''} maxLength={120}/></label>
          <label>Territory or region<input name="region" defaultValue={member?.region??''} maxLength={120}/></label>
          <label>Role<select value={role} onChange={event=>setRole(event.target.value as StaffRole)} disabled={member?.self}>
            {Object.entries(roleLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          {role==='manager'&&<p className="muted">Use Reporting Manager on an employee’s account to add them to this manager’s team.</p>}
        </div>}
        {temporary&&<><label>Temporary password<input type={visible?'text':'password'} autoComplete="new-password"
          required minLength={8} maxLength={128} value={password} onChange={event=>setPassword(event.target.value)}/></label>
          <div className="lead-actions"><button className="secondary" type="button" aria-pressed={visible} onClick={()=>showPassword(!visible)}>
            {visible?'Hide Password':'Show Password'}</button>
          <button className="secondary" type="button" onClick={()=>{setPassword(strongPassword());showPassword(true);}}>Generate Strong Password</button></div></>}
        {!details&&!temporary&&<p>{mode.action==='deactivate'?'Deactivate access for':'Restore access for'} {member?.name}?</p>}
      </fieldset>
      {details&&<section><div className="card-heading"><h3>Module Access</h3>
        <button className="secondary" type="button" disabled={admin||busy} onClick={()=>toggle(allowedModules)}>
          {allowedModules.every(id=>chosen.includes(id))?'Deselect All Modules':'Select All Modules'}</button></div>
        {admin&&<p className="lead-feedback">Admins automatically have full access to all modules and all organizational leads.</p>}
        <div className="user-module-matrix">{moduleGroups.map(group=>{
          const available=group.modules.filter(([id])=>allowedModules.includes(id));
          if(!available.length)return null;
          const ids=available.map(([id])=>id);
          return <fieldset className="customer-360-card" disabled={admin||busy} key={group.name}><legend>{group.name}</legend>
            <button className="secondary" type="button" onClick={()=>toggle(ids)}>{ids.every(id=>chosen.includes(id))?'Deselect All':'Select All'}</button>
            {available.map(([id,name])=><label className="lead-check" key={id}><input type="checkbox"
              checked={chosen.includes(id)} onChange={()=>toggle([id])}/>{name}</label>)}</fieldset>;
        })}</div>
      </section>}
      {error&&<p className="error" role="alert">{error}</p>}
      <div className="lead-form-actions"><button className="secondary" type="button" disabled={busy} onClick={close}>Cancel</button>
        <button disabled={busy}>{busy?'Saving…':mode.action==='update'?'Save permissions':names[mode.action]}</button></div>
    </form>
  </LeadDialog>;
}
