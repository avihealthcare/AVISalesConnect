import {captureActions} from './leadCaptureOptions';
const leadActions=captureActions.map(([key])=>key);
import { useEffect, useRef, useState } from 'react';
import { AviIcon } from './AviIcon';

const actionDetails = {
  attendance: ['Attendance','clock'],
  'add-lead': ['Add Lead', 'users'],
  qr: ['Scan QR Code', 'qr'],
  contacts: ['Import from Phone Contacts', 'users'],
  'check-in': ['Check In', 'pin'],
  'plan-visit': ['Schedule Visit', 'calendar'],
  'record-visit': ['Record Visit', 'tasks'],
  'add-hospital': ['Add Hospital', 'building'],
  'add-contact': ['Add Contact', 'users'],
  expense: ['Submit Expense', 'receipt'],
  'follow-up': ['Schedule Follow-up', 'calendar'],
  manual: ['Manual Lead Entry', 'add'],
  scan: ['Scan Visiting Card', 'camera'],
} as const;

export type QuickAction = keyof typeof actionDetails;
export type QuickLaunch = { action: QuickAction; id: number; lead?: { id: string; name: string; number: string; account: string | null } };
const tabs = [
  ['home', 'Home', 'home'], ['leads', 'Leads', 'users'], ['visit', 'Visits', 'pin'], ['task', 'Tasks', 'tasks'],
] as const;
type ActionProps = { actions: QuickAction[]; launch: (action: QuickAction) => void };
type Menu = 'more' | 'actions' | 'lead';
type Item = { id: string; label: string; open: () => void; count?: number };

export function MobileQuickActions({ actions, launch }: ActionProps) {
  const [choose, setChoose] = useState(false);
  if (!actions.length) return null;
  return <section className="mobile-quick" aria-label="Quick actions">
    <h2>Quick Actions</h2>
    <ActionGrid compact actions={(['add-lead','check-in','expense','follow-up','attendance'] as QuickAction[]).filter(key=>actions.includes(key))} launch={action => {
      if (action === 'add-lead') setChoose(true);
      else launch(action);
    }}/>
    {choose && <MobileSheet title="Add Lead" close={() => setChoose(false)}>
      <ActionGrid actions={leadActions} launch={action => { setChoose(false); launch(action); }}/>
    </MobileSheet>}
  </section>;
}

function ActionGrid({ actions, launch, compact }: ActionProps & {compact?:boolean}) {
  return <div className="mobile-action-grid">{actions.map(action => {
    const [label, icon] = actionDetails[action];
    return <button type="button" key={action} onClick={() => launch(action)}>
      <AviIcon name={icon} size={20}/><span>{compact&&action==='expense'?'Expense':compact&&action==='follow-up'?'Follow-up':label}</span>
    </button>;
  })}</div>;
}

export function MobileSheet({ title, close, children }: {
  title: string; close: () => void; children: React.ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const current = dialog.current;
    current?.showModal();
    return () => current?.close();
  }, []);
  return <dialog ref={dialog} className="mobile-sheet" aria-label={title}
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="mobile-sheet-inner">
      <header><h2>{title}</h2><button type="button" className="secondary" aria-label="Close menu" onClick={close}>×</button></header>
      {children}
    </div>
  </dialog>;
}

export function MobileNavigation({ screen, items, actions, launch, signOut, busy }: ActionProps & {
  screen: string; items: Item[]; signOut: () => void; busy: boolean;
}) {
  const [menu, setMenu] = useState<Menu>();
  const close = () => setMenu(undefined);
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 768px)');
    const resize = () => { if (desktop.matches) setMenu(undefined); };
    desktop.addEventListener('change', resize);
    return () => desktop.removeEventListener('change', resize);
  }, []);
  const more = items.filter(item => !tabs.some(([id]) => item.id === id));
  return <div className="mobile-navigation">
    <nav className="mobile-tabs" aria-label="Mobile navigation">
      {tabs.map(([id, label, icon]) => {
        const item = items.find(entry => entry.id === id);
        return item && <button type="button" key={id} aria-current={screen === id ? 'page' : undefined} onClick={item.open}>
          <AviIcon name={icon} size={21}/><span>{label}</span>
          {!!item.count && <span className="mobile-tab-count" aria-label={item.count+' pending'}>{Math.min(99,item.count)}</span>}
        </button>;
      })}
      <button type="button" aria-expanded={menu === 'more'} aria-current={more.some(item=>item.id===screen) ? 'page' : undefined} onClick={() => setMenu('more')}>
        <AviIcon name="more" size={21}/><span>More</span>
      </button>
    </nav>
    {screen==='home' && !!actions.length && <button type="button" className="mobile-quick-fab" aria-label="Open quick actions" onClick={() => setMenu('actions')}>
      <AviIcon name="add" size={27}/>
    </button>}
    {menu && <MobileSheet title={menu === 'more' ? 'More' : menu === 'lead' ? 'Add Lead' : 'Quick actions'} close={close}>
      {menu === 'more' ? <div className="mobile-more-list">
        {more.map(item => <button type="button" className="secondary" key={item.id} onClick={() => { close(); item.open(); }}>
          {item.label}{!!item.count && <span className="avi-queue-count">{item.count}</span>}
        </button>)}
        <button type="button" className="secondary" disabled={busy} onClick={signOut}>Sign out</button>
      </div> : <ActionGrid actions={menu==='lead'?leadActions:actions} launch={action => {
        if (action === 'add-lead') setMenu('lead');
        else { close(); launch(action); }
      }}/>}
    </MobileSheet>}
  </div>;
}
