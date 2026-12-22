import {useExpenseQueue,confirmDraftRemoval,clearExpenseQueue} from './expenseQueue';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../../packages/domain/database.types';
import { StaffAdministration } from './StaffAdministration';
import { UserManagement } from './UserManagement';
import { CustomerWorkspace } from './CustomerWorkspace';
import { PolicySettings } from './PolicySettings';
import { LeadWorkspace } from './LeadWorkspace';
import { Tenders } from './Tenders';
import { Expenses } from './Expenses';
import { Dashboard } from './Dashboard';
import { SalesField, type SalesFieldKind } from './SalesField';
import { AviIcon } from './AviIcon';
import type { LeadConsoleMetrics } from './leadModel';
import { useAuth } from './AuthContext';
import { MobileNavigation, MobileQuickActions, type QuickAction, type QuickLaunch } from './MobileNavigation';
import { FieldOperations } from './FieldOperations';
import { Demonstrations } from './Demonstrations';
import { ProductCatalogue } from './ProductCatalogue';
import type { FieldKind } from './fieldModel';
import { RecordSearch } from './RecordSearch';

type Screen = 'home' | 'accounts' | 'leads' | 'administration' | 'settings' | 'distributors' | 'tenders' | 'expenses' | SalesFieldKind;
type LeadView = 'all' | 'active' | 'overdue';

const navigation: { id: Screen; label: string; permission?: string; salesField?: boolean }[] = [
  { id: 'home', label: 'Dashboard' }, { id: 'leads', label: 'Leads', permission: 'lead.read' },
  { id: 'accounts', label: 'Customers', permission: 'account.read' },
  { id: 'attendance_session', label: 'Attendance', permission: 'attendance_session.read', salesField: true },
  { id: 'visit', label: 'Field Visits', permission: 'visit.read', salesField: true },
  { id: 'visit_plan', label: 'Visit Planner', permission: 'visit_plan.read', salesField: true },
  { id: 'task', label: 'Follow-ups and Tasks', permission: 'task.read', salesField: true },
  { id: 'product', label: 'Product Catalogue', permission: 'product.read' },
  { id: 'demo', label: 'Demonstrations', permission: 'demo.read' },
  { id: 'tenders', label: 'Tenders' },
  { id: 'expenses', label: 'Travel & Expenses' },
  { id: 'administration', label: 'User Management', permission: 'staff.directory.read' },
  { id: 'settings', label: 'Settings' },
];
const navigationGroups: { title?:string; ids:Screen[] }[] = [
  {title:'CRM & Pipeline',ids:['home','leads','accounts']},
  {title:'Field Operations',ids:['attendance_session','visit','visit_plan','task','expenses']},
  {title:'Catalog & Sales',ids:['product','tenders','demo']},
  {title:'Administration',ids:['administration','settings']},
];
const moduleForScreen:Partial<Record<Screen,string>>={
  home:'dashboard',accounts:'customers',leads:'leads',attendance_session:'attendance',
  visit:'field_visits',visit_plan:'visit_planner',task:'follow_ups',product:'products',
  demo:'demonstrations',tenders:'tenders',expenses:'expenses',
};

const routes:Partial<Record<Screen,string>>={home:'dashboard',accounts:'customers',contact:'contacts',site:'customer-sites',administration:'users',attendance_session:'attendance',visit_plan:'visit-planner',visit:'field-visits',task:'tasks',demo:'demonstrations',product:'products'};
const fieldScreens = new Set<Screen>(['attendance_session','visit_plan','visit','task']);
const detailScreens = new Set<Screen>(['leads','visit','tenders','demo','product']);
function readRoute():{screen:Screen;customerTab:'accounts'|'contact';name:string} {
  const [,slug,detail]=window.location.pathname.split('/');
  const saved=navigation.find(item=>(routes[item.id]??item.id)===slug||item.id===slug)?.id ?? 'home';
  const customerTab=slug==='contacts'||detail==='contacts'?'contact':'accounts';
  return {screen:['hospitals','accounts','contacts','customer-sites','distributors'].includes(slug)?'accounts':saved,
    customerTab,name:detailScreens.has(saved)&&detail&&/^[0-9a-f-]{36}$/i.test(detail)?detail:''};
}
function routePath(screen:Screen,name:string,destination:Screen) {
  if(screen==='accounts'&&destination==='contact')return '/customers/contacts';
  return '/'+(routes[screen]??screen)+(detailScreens.has(screen)&&/^[0-9a-f-]{36}$/i.test(name)?'/'+name:'');
}

export function IntakeWorkspace({ db, signOut, busy }: {
  db: SupabaseClient<Database>; signOut: () => void; busy: boolean;
}) {
  const { workspace, refreshAccess } = useAuth();
  const memberships = workspace!.memberships;
  const [preferredOrg, selectOrganization] = useState(memberships[0].organization_id);
  const current = memberships.find(member => member.organization_id === preferredOrg) ?? memberships[0];
  const organization = current.organization_id;
  const queue=useExpenseQueue(db,organization,current.id);
  async function switchOrg(id:string){
    if(!await confirmDraftRemoval())return;
    await clearExpenseQueue();
    selectOrganization(id);go('home');
  }
  const [quick,setQuick] = useState<QuickLaunch>();
  const quickId = useRef(0);
  const [screen, setScreen] = useState<Screen>(()=>readRoute().screen);
  const [customerTab,setCustomerTab]=useState<'accounts'|'contact'>(()=>readRoute().customerTab);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [phone,setPhone]=useState(()=>window.matchMedia('(max-width:767px)').matches);
  useEffect(()=>{
    const viewport=window.matchMedia('(max-width:767px)');
    const resize=()=>setPhone(viewport.matches);
    viewport.addEventListener('change',resize);
    return ()=>viewport.removeEventListener('change',resize);
  },[]);
  const searchDialog=useRef<HTMLDialogElement>(null);
  const searchInput=useRef<HTMLInputElement>(null);
  const [profile,setProfile]=useState('');
  const [notificationOpen,setNotificationOpen]=useState(false);
  const [summary,setSummary]=useState<{organization:string;data:LeadConsoleMetrics}>();
  const [summaryError,setSummaryError]=useState(false);
  const [summaryRevision,setSummaryRevision]=useState(0);
  const refreshSummary=useCallback(()=>setSummaryRevision(value=>value+1),[]);
  const [leadSearch,setLeadSearch] = useState('');
  const [searchText, setSearchText] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [initialName, setInitialName] = useState(()=>readRoute().name);
  const [initialView, setInitialView] = useState<LeadView>('all');
  const [dark, setDark] = useState(() => localStorage.getItem('salesconnect-color-mode') === 'dark');
  const access = workspace!.access[organization];
  const permissions = useMemo(() => new Set(access.permissions), [access.permissions]);
  const canViewSettings = access.is_active && access.admin;
  const canViewAdministration = canViewSettings;
  const canUseSearch = permissions?.has('account.read') || permissions?.has('lead.read');
  const [queueSnapshot,setQueues]=useState<{organization:string;counts:Partial<Record<Screen,number>>}>();
  const queues=queueSnapshot?.organization===organization?queueSnapshot.counts:{};
  const [queueRevision,refreshQueues]=useState(0);
  useEffect(()=>{
    let active=true;
    const load=()=>{
      if(document.hidden)return;
      void db.rpc('workspace_queue_counts',{p_org:organization}).then(result=>{
        if(active)setQueues({organization,counts:result.error?{}:result.data as Partial<Record<Screen,number>>});
      });
    };
    load();
    const interval=window.setInterval(load,15000);
    window.addEventListener('focus',load);
    return ()=>{active=false;window.clearInterval(interval);window.removeEventListener('focus',load);};
  },[db,organization,screen,queueRevision]);
  useEffect(()=>{
    let current=true;
    void db.from('profiles').select('display_name').limit(1).maybeSingle().then(({data})=>{
      if(current) setProfile(data?.display_name ?? '');
    });
    return ()=>{current=false;};
  },[db,organization]);
  useEffect(()=>{
    if(!permissions?.has('lead.read'))return;
    const controller=new AbortController();
    function fail(){if(!controller.signal.aborted)setSummaryError(true);}
    const timeout=window.setTimeout(()=>{fail();controller.abort();},12000);
    setSummaryError(false);
    void db.rpc('read_lead_console',{p_org:organization}).abortSignal(controller.signal).then(result=>{
      window.clearTimeout(timeout);
      if(controller.signal.aborted)return;
      if(result.error||!result.data)fail();
      else setSummary({organization,data:result.data as unknown as LeadConsoleMetrics});
    },()=>{window.clearTimeout(timeout);fail();});
    return ()=>{controller.abort();window.clearTimeout(timeout);};
  },[db,organization,permissions,summaryRevision]);
  useEffect(()=>{
    const interval=window.setInterval(()=>{if(!document.hidden) refreshSummary();},60000);
    const shortcut=(event:KeyboardEvent)=>{
      if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'&&(searchInput.current||searchDialog.current)&&!document.querySelector('dialog[open]')) {
        event.preventDefault();
        if(window.matchMedia('(max-width:767px)').matches)searchDialog.current?.showModal();
        else searchInput.current?.focus();
      }
    };
    document.addEventListener('keydown',shortcut);
    return ()=>{window.clearInterval(interval);document.removeEventListener('keydown',shortcut);};
  },[refreshSummary]);
  const consoleMetrics=summary?.organization===organization?summary.data:undefined;
  const initials=profile.trim().split(/\s+/).slice(0,2).map(item=>item.charAt(0).toUpperCase()).join('') || 'AV';

  function go(destination: Screen, name = '', view: LeadView = 'all') {
    const customerSection=destination==='contact'||destination==='site'||destination==='distributors';
    const next=customerSection?'accounts':destination;
    setCustomerTab(destination==='contact'?'contact':'accounts');
    const path=routePath(next,name,destination);
    if(window.location.pathname!==path)window.history.pushState(null,'',path);
    if(phone&&(next!==screen||name!==initialName))window.scrollTo(0,0);
    setScreen(next);setNotificationOpen(false);setQuick(undefined);
    setSearchTerm('');
    setLeadSearch(next==='leads'&&!/^[0-9a-f-]{36}$/i.test(name)?name:'');
    setInitialName(name);
    setInitialView(view);
    setNavigationOpen(false);
  }
  useEffect(()=>{
    const redirectRetiredRoute=()=>{
      if (/^\/(opportunities|reports)(?:\/|$)/.test(window.location.pathname)) window.history.replaceState(null,'','/dashboard');
    };
    redirectRetiredRoute();
    const restore=()=>{redirectRetiredRoute();const route=readRoute();setScreen(route.screen);setCustomerTab(route.customerTab);
      setInitialName(route.name);setInitialView('all');setQuick(undefined);setSearchTerm('');setLeadSearch('');setNavigationOpen(false);};
    window.addEventListener('popstate',restore);
    return ()=>window.removeEventListener('popstate',restore);
  },[]);
  useEffect(() => {
    if (screen === 'home' && access.role === 'manager' && !access.modules.includes('dashboard') && access.modules.includes('leads')) {
      window.history.replaceState(null, '', routePath('leads', '', 'leads'));
      setScreen('leads');
    }
  }, [screen, access]);
  const selected = navigation.find(item => item.id === screen);
  const allowed=(item:typeof navigation[number])=>{
    if(item.id==='administration'||item.id==='settings')return Boolean(canViewSettings);
    if(!access.is_active)return false;
    if(access.admin)return true;
    const slug=moduleForScreen[item.id];
    return Boolean(slug&&(access.modules.includes(slug)||!access.userManagement&&
      (item.permission&&permissions.has(item.permission)||item.id==='accounts'&&(permissions.has('contact.read')))));
  };
  const restricted=Boolean(selected&&!allowed(selected));
  const labelFor=(item:typeof navigation[number])=>item.id==='administration'&&!access?.userManagement?'Administration':item.label;
  const title = searchTerm ? 'Search' : selected ? labelFor(selected) : '';
  const can = (id: Screen, grant?: string) => {
    const item = navigation.find(entry => entry.id === id);
    return !!item && allowed(item) && (!grant || permissions.has(grant));
  };
  const quickActions: QuickAction[] = [];
  if (can('leads','lead.create')) quickActions.push('add-lead');
  if (can('attendance_session','attendance_session.read')) quickActions.push('attendance');
  if (can('visit','visit.create')) quickActions.push('check-in');
  if (can('visit','visit.read')) quickActions.push('record-visit');
  if (can('accounts','account.create')) quickActions.push('add-hospital');
  if (can('accounts','contact.create')) quickActions.push('add-contact');
  if (can('expenses')) quickActions.push('expense');
  if (can('task','task.create')) quickActions.push('follow-up');
  function launch(action: QuickAction, lead?: QuickLaunch['lead']) {
    const destination = { attendance:'attendance_session', 'add-lead':'leads', 'manual':'leads', 'scan':'leads', 'qr':'leads', 'contacts':'leads', 'check-in':'visit',
      'plan-visit':'visit_plan', 'record-visit':'visit', 'add-hospital':'accounts', 'add-contact':'contact',
      'expense':'expenses', 'follow-up':'task' } as const;
    go(destination[action]);
    setQuick({ action, id: ++quickId.current, lead });
  }
  const toggleTheme = () => {
    setDark(!dark);
    localStorage.setItem('salesconnect-color-mode',dark?'light':'dark');
  };
  const contextualSearch=screen==='leads'&&!restricted&&permissions.has('lead.read');
  return <div className="sales-shell" data-leads={contextualSearch} data-theme={dark ? 'dark' : 'light'} data-nav-open={navigationOpen} data-collapsed={collapsed}>
    <MobileNavigation screen={searchTerm ? '' : screen} items={navigation.filter(allowed).map(item=>({
      id:item.id,label:labelFor(item),open:()=>go(item.id),count:queues[item.id],
    }))} actions={quickActions} launch={launch} signOut={signOut} busy={busy}/>
    <a className="skip-link" href="#workspace-content">Skip to content</a>
    <aside className="sales-sidebar" id="sales-navigation">
      <div className="sales-brand"><span className="sales-mark" aria-hidden="true">AVI</span>
        <div><strong>AVI SalesConnect</strong><span>AVI Healthcare Pvt. Ltd.</span></div>
      </div>
      <nav aria-label="SalesConnect">
        {navigationGroups.map(group=>{
          const items=group.ids.map(id=>navigation.find(item=>item.id===id)!)
            .filter(allowed);
          return items.length>0&&<div className="sales-nav-section" key={group.title??'remaining'}>
            {group.title&&<p className="sales-nav-heading">{group.title}</p>}
            {items.map(item=><button key={item.id} aria-current={!searchTerm&&item.id===screen?'page':undefined}
              aria-description={queues[item.id]?queues[item.id]+' pending':undefined}
              onClick={()=>go(item.id)}>{item.id==='accounts'&&<AviIcon name="building"/>}{item.id==='tenders'&&<AviIcon name="gavel"/>}{item.id==='expenses'&&<AviIcon name="receipt"/>}{item.id==='demo'&&<AviIcon name="presentation"/>}{labelFor(item)}
              {Boolean(queues[item.id])&&<span className="avi-queue-count" aria-hidden="true">{Math.min(99,queues[item.id]??0)}{(queues[item.id]??0)>99?'+':''}</span>}</button>)}
          </div>;
        })}
      </nav>
    </aside>
    <div className="sales-main">
      <header className="sales-header avi-global-bar">
        {contextualSearch&&<button type="button" className="avi-leads-brand link" aria-label="AVI Healthcare home" onClick={()=>go('home')}><AviIcon name="pulse" size={20}/>AVI</button>}
        <button className="secondary sales-toggle avi-icon-button" type="button" aria-label="Menu" aria-expanded={navigationOpen} aria-controls="sales-navigation"
          onClick={()=>setNavigationOpen(value=>!value)}><AviIcon name="sidebar" size={18}/></button>
        <button className="secondary desktop-nav-toggle avi-icon-button" type="button" aria-label={collapsed?'Show navigation':'Hide navigation'}
          aria-expanded={!collapsed} aria-controls="sales-navigation" onClick={()=>setCollapsed(value=>!value)}><AviIcon name="sidebar" size={18}/></button>
        <div className="breadcrumb"><button type="button" className="link" onClick={()=>go('home')}>AVI SalesConnect</button>
          <span aria-hidden="true">›</span><strong>{title}</strong></div>
        {canUseSearch&&!phone&&<form className="global-search avi-global-search" onSubmit={event=>{
          event.preventDefault();if(!contextualSearch)setSearchTerm(searchText.trim());setNavigationOpen(false);setNotificationOpen(false);
        }}>
          {contextualSearch?<span className="avi-context-search-icon"><AviIcon name="search"/></span>:
            <button type="submit" className="secondary avi-icon-button" aria-label="Search" disabled={!searchText.trim()}><AviIcon name="search"/></button>}
          <input ref={searchInput} type="search" aria-label="Search hospitals and leads" maxLength={140} placeholder={contextualSearch?'Search hospitals, leads, equipment...':'Search hospitals, leads…'}
            value={contextualSearch?leadSearch:searchText} onChange={event=>(contextualSearch?setLeadSearch:setSearchText)(event.target.value)}/>
          <kbd title="Focus search with Command+K or Control+K">⌘K</kbd>
        </form>}
        <strong className="phone-only phone-title">{searchTerm?'Search':({home:'Dashboard',leads:'Leads',visit:'Visits',task:'Tasks',visit_plan:'Visit Planner'} as Record<string,string>)[screen]??title}</strong>
        {canUseSearch&&phone&&<>
          <button className="phone-only phone-search secondary" aria-label="Open search" onClick={()=>searchDialog.current?.showModal()}><AviIcon name="search" size={22}/></button>
          <dialog className="search-sheet" ref={searchDialog} aria-label="Search">
            <form method="dialog" onSubmit={()=>{if(!contextualSearch)setSearchTerm(searchText.trim());setNotificationOpen(false);}}>
              <input autoFocus type="search" aria-label="Search hospitals and leads" placeholder="Search hospitals and leads" maxLength={140}
                value={contextualSearch?leadSearch:searchText} onChange={event=>(contextualSearch?setLeadSearch:setSearchText)(event.target.value)}/>
              <button aria-label="Search"><AviIcon name="search"/></button>
              <button className="secondary" type="button" aria-label="Close search" onClick={()=>searchDialog.current?.close()}>×</button>
            </form>
          </dialog>
        </>}
        <div className="sales-actions">
          {permissions?.has('lead.read')&&<button className="secondary avi-icon-button avi-bell" aria-label="Notifications"
            aria-expanded={notificationOpen} onClick={()=>{
              if(screen!=='leads'||searchTerm) {go('leads');setNotificationOpen(true);}
              else setNotificationOpen(value=>!value);
            }}><AviIcon name="bell" size={18}/>{Boolean(consoleMetrics?.unread)&&<span className="avi-unread"><span className="avi-sr-only">Unread notifications</span></span>}</button>}
          <details className="avi-profile-menu">
            <summary aria-label="User profile"><span>{initials}</span><AviIcon name="chevron" size={13}/></summary>
            <div><strong>{profile||'Signed-in user'}</strong><small>{current?.organizations?.name}</small>
          {memberships.length>1&&<select aria-label="Organization" value={organization} onChange={event=>void switchOrg(event.target.value)}>
            {memberships.map(member=><option key={member.id} value={member.organization_id}>{member.organizations?.name ?? 'Organization'}</option>)}
          </select>}
              <button className="secondary avi-with-icon" aria-label={dark?'Switch to light mode':'Switch to dark mode'} onClick={event=>{
                toggleTheme();
                const menu=event.currentTarget.closest('details');
                if(menu){menu.open=false;menu.querySelector('summary')?.focus();}
              }}><AviIcon name={dark?'sun':'moon'}/>{dark?'Light mode':'Dark mode'}</button>
              <button className="secondary" onClick={signOut} disabled={busy}>Sign out</button></div>
          </details>
        </div>
      </header>
      <main className="sales-content" id="workspace-content" tabIndex={-1}>
        {restricted&&!searchTerm ? <section className="panel"><h1>Access Restricted</h1><p>Contact your administrator for access to this module.</p>{can('home')&&<button onClick={()=>go('home')}>Go to Dashboard</button>}</section> : searchTerm ? <RecordSearch key={organization + searchTerm} db={db} organization={organization} term={searchTerm} open={go} /> : <>
        {screen === 'home' && <Dashboard shortcuts={<MobileQuickActions actions={quickActions} launch={launch}/>}
          attendance={quickActions.includes('attendance')?()=>launch('attendance'):undefined}
          tasks={can('task','task.read')?()=>go('task','','overdue'):undefined} planner={can('visit_plan','visit_plan.read')?()=>go('visit_plan'):undefined} key={organization} db={db} organization={organization} permissions={permissions}
          openLeads={() => go('leads')} openActiveLeads={() => go('leads', '', 'active')}
          openOverdueLeads={() => go('leads', '', 'overdue')}
          openAccounts={() => go('accounts')} openPlan={id=>go('visit',id)} />}
        {screen==='administration'&&canViewAdministration&&(access?.userManagement
          ? <UserManagement key={organization} db={db} organization={organization} onChanged={refreshAccess}/>
          : <StaffAdministration key={organization} db={db} organization={organization}/>)}
        {screen === 'settings' && canViewSettings && <PolicySettings key={organization} db={db} organization={organization} />}
        {screen === 'tenders' && current && <Tenders key={organization} db={db} organization={organization} membership={current.id}
          selectedId={initialName||undefined} navigate={id=>go('tenders',id??'')} />}
        {screen === 'expenses' && current && <Expenses queue={queue} key={organization} db={db} organization={organization} membership={current.id} quick={quick?.action==='expense'?quick.id:undefined} />}
        {screen === 'product' && permissions?.has('product.read') && <ProductCatalogue key={organization} db={db} organization={organization}
          selectedId={initialName||undefined} navigate={id=>go('product',id??'')}
          openDemo={can('demo','demo.read')&&permissions.has('demo.create')?id=>go('demo',id):undefined} />}
        {screen === 'demo' && permissions?.has('demo.read') && <Demonstrations key={organization} db={db} organization={organization}
          selectedId={initialName||undefined} navigate={id=>go('demo',id??'')} />}
        {selected?.salesField && selected.permission && permissions?.has(selected.permission)
          && (fieldScreens.has(screen) ? <FieldOperations overdueFirst={initialView==='overdue'} key={organization+screen+initialName} db={db} org={organization}
            canLogExpense={can('expenses')} isAdmin={access.admin} isTeamManager={access.manager_team_policy} onChanged={()=>refreshQueues(value=>value+1)} kind={screen as FieldKind} quick={quick} initialPlan={screen==='visit'?initialName:undefined} onPlan={id=>go('visit',id)} openLead={id=>go('leads',id)}/>
            : <SalesField key={organization + screen} db={db} organization={organization} kind={screen as SalesFieldKind} />)}
        {screen === 'leads' && current && permissions?.has('lead.read') && <LeadWorkspace
          key={organization+initialName+initialView} db={db} organization={organization} membership={current.id} isAdmin={access.admin} canEditOwn={permissions.has('lead.contact')} metrics={consoleMetrics} metricsError={summaryError} refreshMetrics={refreshSummary} notificationsOpen={notificationOpen} closeNotifications={()=>setNotificationOpen(false)} initialName={initialName} initialView={initialView} quick={quick} search={leadSearch} setSearch={setLeadSearch} clearSearch={()=>setLeadSearch('')}
          scheduleVisit={can('visit_plan','visit_plan.read')&&can('visit_plan','visit_plan.create') ? lead=>launch('plan-visit',lead) : undefined}
          logVisit={can('visit','visit.read')&&can('visit','visit.create') ? lead=>launch('check-in',lead) : undefined} />}
        {screen==='accounts'&&permissions&&<section aria-label="Customers">
          <nav className="lead-detail-tabs" aria-label="Customer workspace">
            {([['accounts','Accounts','account.read'],['contact','Contacts','contact.read']] as const)
              .filter(([, , permission])=>permissions.has(permission)).map(([id,label])=>
                <button key={id} type="button" className="secondary" aria-current={customerTab===id?'page':undefined}
                  onClick={()=>go(id)}>{label}</button>)}
          </nav>
          {customerTab==='contact'&&permissions.has('contact.read')||!permissions.has('account.read') ?
            <CustomerWorkspace key={organization+'contact'+initialName} db={db} organization={organization} initialName={initialName}
              mode="contacts" quick={quick?.action==='add-contact'?quick.id:undefined} openLead={reference=>go('leads',reference)}/>
          : <CustomerWorkspace key={organization+initialName} db={db} organization={organization} initialName={initialName} mode="accounts" quick={quick?.action==='add-hospital'?quick.id:undefined}
              canAssign={permissions.has('lead.create')&&permissions.has('lead.read')} canManageLeads={permissions.has('lead.manage')}
              isAdmin={access.admin}
              membership={current?.id} openLead={reference=>go('leads',reference)}/>}
        </section>}
        </>}
      </main>
    </div>
  </div>;
}
