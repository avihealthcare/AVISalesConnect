import {clearExpenseQueue} from './expenseQueue';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../../packages/domain/database.types';
import { userManagementEnabled } from './workspaceFeatures';

export type Membership = { id: string; organization_id: string; organizations: { name: string } | null };
type Access = {
  admin: boolean;
  role: 'admin' | 'manager' | 'user';
  manager_team_policy?: boolean;
  is_active: boolean;
  can_view_tender_financials: boolean;
  modules: string[];
  permissions: string[];
  userManagement: boolean;
};
type Workspace = { memberships: Membership[]; access: Record<string, Access> };
type Page = 'loading' | 'login' | 'no-access' | 'home' | 'error' | 'recover' | 'recovery-sent' | 'new-password';
const cacheLifetime = 5 * 60_000;

// The claim is a cache discriminator. Supabase and the database validate the session.
function sessionId(session: Session) {
  try {
    const payload = session.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');
    return String(JSON.parse(atob(payload)).session_id ?? '');
  } catch { return ''; }
}

function accessCache(key: string, session: string): Workspace | undefined {
  try {
    const entry = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (session && entry?.session === session && Date.now() - entry.savedAt < cacheLifetime && Array.isArray(entry.workspace?.memberships)
      && entry.workspace.access && entry.workspace.memberships.every((member: Membership) =>
        entry.workspace.access[member.organization_id]?.is_active === true)) return entry.workspace;
  } catch { /* Storage is optional. */ }
}

async function loadAccess(db: SupabaseClient<Database>, org: string): Promise<Access> {
  const response = userManagementEnabled ? await db.rpc('workspace_access', { p_org: org }) : undefined;
  if (response && response.error?.code !== 'PGRST202') {
    if (response.error) throw response.error;
    const result = response.data as unknown as Omit<Access, 'userManagement'>;
    return { ...result, role: result.role ?? (result.admin ? 'admin' : 'user'), is_active: result.is_active ?? true,
      can_view_tender_financials: result.can_view_tender_financials ?? false, userManagement: true };
  }
  const [grants, roles] = await Promise.all([
    db.from('role_permissions').select('permission_code').eq('organization_id', org),
    db.from('roles').select('id').eq('organization_id', org).eq('code', 'super_admin').limit(1),
  ]);
  if (grants.error || roles.error) throw grants.error ?? roles.error;
  const admin = Boolean(roles.data?.length);
  return { admin, role: admin ? 'admin' : 'user', is_active: true, can_view_tender_financials: admin,
    modules: ['dashboard', 'tenders', 'expenses'], permissions: (grants.data ?? []).map(row => row.permission_code), userManagement: false };
}

function useAuthState(db: SupabaseClient<Database> | null, namespace: string, callback: 'invite' | 'recovery' | undefined) {
  const [page, setPage] = useState<Page>('loading');
  const [session, setSession] = useState<Session | null>(null);
  const [workspace, setWorkspace] = useState<Workspace>();
  const [error, setError] = useState('');
  const passwordSetup = useRef(Boolean(callback));
  const current = useRef<Session | null>(null);
  const request = useRef(0);
  const lastCheck = useRef(0);
  const cacheKey = useCallback((id: string) => `avi-access-v1:${namespace}:${id}`, [namespace]);

  const verify = useCallback(async (userId: string, cached?: Workspace) => {
    if (!db) return;
    const version = ++request.current;
    const valid = () => version === request.current && current.current?.user.id === userId;
    lastCheck.current = Date.now();
    try {
      if (userManagementEnabled) {
        const setup = await db.rpc('workspace_password_required');
        if (!valid()) return;
        if (setup.error && setup.error.code !== 'PGRST202') throw setup.error;
        if (setup.data) {
          passwordSetup.current = true;
          try { sessionStorage.removeItem(cacheKey(userId)); } catch { /* Optional. */ }
          setWorkspace(undefined);
          setPage('new-password');
          return;
        }
      }
      const result = await db.from('memberships').select('id, organization_id, organizations(name)').eq('user_id', userId).eq('status', 'Active').order('id');
      if (!valid()) return;
      if (result.error) throw result.error;
      const organizations = await Promise.all((result.data ?? []).map(async member => {
        try {
          return { member, access: await loadAccess(db, member.organization_id) };
        } catch (failure) {
          if ((failure as { code?: string }).code === '42501') return null;
          throw failure;
        }
      }));
      if (!valid()) return;
      const active = organizations.filter(item => item?.access.is_active).flatMap(item => item ? [item] : []);
      void clearExpenseQueue(active.map(({member})=>member.organization_id+'/'+member.id));
      const next = { memberships: active.map(item => item.member),
        access: Object.fromEntries(active.map(item => [item.member.organization_id, item.access])) };
      try {
        if (active.length) sessionStorage.setItem(cacheKey(userId), JSON.stringify({ session: sessionId(current.current!), savedAt: Date.now(), workspace: next }));
        else sessionStorage.removeItem(cacheKey(userId));
      } catch { /* Optional. */ }
      setWorkspace(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
      setPage(active.length ? 'home' : 'no-access');
    } catch {
      if (!valid()) return;
      // A transient network error does not interrupt an already mounted workspace.
      if (cached) return;
      setPage(previous => previous === 'home' ? previous : 'error');
    }
  }, [db, cacheKey]);

  const clearSession = useCallback(() => {
    ++request.current;
    const id = current.current?.user.id;
    try { if (id) sessionStorage.removeItem(cacheKey(id)); } catch { /* Optional. */ }
    current.current = null;
    passwordSetup.current = false;
    setSession(null);
    setWorkspace(undefined);
    setError('');
    setPage('login');
  }, [cacheKey]);

  useEffect(() => {
    if (!db) { setPage('error'); setError('The app connection is not configured.'); return; }
    let live = true;
    let initialized = false;
    const timers = new Set<number>();
    const sync = (event: string, next: Session | null) => {
      if (!next || event === 'SIGNED_OUT') {
        void clearExpenseQueue();
        if (!initialized && callback && event !== 'SIGNED_OUT') {
          passwordSetup.current = false;
          setError('This password link is unavailable. Request a fresh link.');
          setPage('error');
        } else clearSession();
        initialized = true;
        return;
      }
      const id = sessionId(next);
      const changed = current.current?.user.id !== next.user.id || Boolean(current.current && sessionId(current.current) !== id);
      current.current = next;
      setSession(next);
      if (event === 'PASSWORD_RECOVERY' || !initialized && callback && event !== 'TOKEN_REFRESHED') {
        ++request.current;
        passwordSetup.current = true;
        try { sessionStorage.removeItem(cacheKey(next.user.id)); } catch { /* Optional. */ }
        setWorkspace(undefined);
        setPage('new-password');
      } else if (!passwordSetup.current && (!initialized || changed)) {
        const cached = !callback ? accessCache(cacheKey(next.user.id), id) : undefined;
        setWorkspace(cached);
        if (cached) setPage('home');
        else if (initialized) setPage('login');
        void verify(next.user.id, cached);
      }
      initialized = true;
    };
    const { data } = db.auth.onAuthStateChange((event, next) => {
      // Request the workspace only after Supabase has released its auth lock.
      const timer = window.setTimeout(() => {
        timers.delete(timer);
        if (live) sync(event, next);
      }, 0);
      timers.add(timer);
    });
    const revalidate = () => {
      if (!document.hidden && current.current && !passwordSetup.current && Date.now() - lastCheck.current > 60_000) {
        void verify(current.current.user.id);
      }
    };
    const interval = window.setInterval(revalidate, 60_000);
    window.addEventListener('focus', revalidate);
    return () => {
      live = false;
      ++request.current;
      timers.forEach(timer => window.clearTimeout(timer));
      window.clearInterval(interval);
      window.removeEventListener('focus', revalidate);
      data.subscription.unsubscribe();
    };
  }, [db, callback, cacheKey, clearSession, verify]);

  const refreshAccess = useCallback(() => {
    if (current.current && !passwordSetup.current) void verify(current.current.user.id);
  }, [verify]);
  return { page, isInitializing: page === 'loading', setPage, session, workspace, error, setError, clearSession, refreshAccess };
}

const AuthContext = createContext<ReturnType<typeof useAuthState> | undefined>(undefined);
export function AuthProvider({ db, namespace, callback, children }: {
  db: SupabaseClient<Database> | null; namespace: string; callback?: 'invite' | 'recovery'; children: ReactNode;
}) {
  return <AuthContext.Provider value={useAuthState(db, namespace, callback)}>{children}</AuthContext.Provider>;
}
export function useAuth() {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error('AuthProvider is required.');
  return auth;
}

export function useWorkspaceRead(organization:string|undefined,module:string,permission:string) {
  const {workspace}=useAuth();
  const access=organization?workspace?.access[organization]:undefined;
  return Boolean(access?.is_active&&access.permissions.includes(permission)&&(access.admin||access.modules.includes(module)));
}
