import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

async function signIn(page) {
  const account = execFileSync(process.execPath, ['scripts/bootstrap-local.mjs','--disposable','--pilot-admin'], {
    encoding:'utf8', stdio:['ignore','pipe','pipe'],
  });
  await page.goto('/dashboard');
  await page.getByLabel('Email',{exact:true}).fill(/^Email: (.+)$/m.exec(account)[1]);
  await page.getByLabel('Password',{exact:true}).fill(/^Password: (.+)$/m.exec(account)[1]);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Executive Sales & Field Operations Overview'})).toBeVisible();
}

test('route changes and repeated auth events preserve workspace state and hydrate cached access', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  let accessRequests = 0;
  page.on('request',request=>{
    if(new URL(request.url()).pathname.endsWith('/rpc/workspace_access')) accessRequests++;
  });
  await signIn(page);
  expect(accessRequests).toBe(1);
  const nav=page.getByRole('navigation',{name:'SalesConnect',exact:true});
  await nav.getByRole('button',{name:'Leads',exact:true}).click();
  const search=page.getByPlaceholder('Search by Lead ID, hospital, contact, or equipment…');
  await search.fill('Synthetic retained draft');
  await page.evaluate(()=>{
    const storageKey=Object.keys(sessionStorage).find(key=>key.endsWith('-auth-token'));
    const session=JSON.parse(sessionStorage.getItem(storageKey));
    window.testAuthBroadcast=new BroadcastChannel(storageKey);
    for(const event of ['TOKEN_REFRESHED','SIGNED_IN']) window.testAuthBroadcast.postMessage({event,session});
    window.dispatchEvent(new Event('focus'));
  });
  await expect(search).toHaveValue('Synthetic retained draft');
  await nav.getByRole('button',{name:'Customers',exact:true}).click();
  await nav.getByRole('button',{name:'Leads',exact:true}).click();
  expect(accessRequests).toBe(1);
  let release;
  const pause=new Promise(resolve=>{release=resolve;});
  await page.route('**/rpc/workspace_access',async route=>{await pause;await route.continue();});
  try {
    await page.reload();
    await expect(page.getByRole('heading',{name:'Hospital & Institutional Leads'})).toBeVisible();
    await expect(page.getByText('Checking access…',{exact:true})).toHaveCount(0);
  } finally {
    release();
  }
  await page.getByLabel('User profile').click();
  await page.getByRole('button',{name:'Sign out',exact:true}).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(await page.evaluate(()=>Object.keys(sessionStorage).filter(key=>key.startsWith('avi-access-v1:')))).toEqual([]);
});

test('mobile tabs, More and quick actions open the existing permitted forms', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone');
  await signIn(page);
  const nav=page.getByRole('navigation',{name:'Mobile navigation'});
  for(const tab of ['Home','Leads','Visits','Tasks','More']) await expect(nav.getByRole('button',{name:tab,exact:true})).toBeVisible();
  await expect(page.getByRole('navigation',{name:'SalesConnect',exact:true})).toBeHidden();
  await nav.getByRole('button',{name:'More',exact:true}).click();
  const more=page.getByRole('dialog',{name:'More',exact:true});
  for(const name of ['Customers','Attendance','Visit Planner','Tenders','Travel & Expenses','Demonstrations','Product Catalogue','User Management']) {
    await expect(more.getByRole('button',{name,exact:true})).toBeVisible();
  }
  await more.getByRole('button',{name:'Dark mode'}).click();
  await expect(page.locator('.sales-shell')).toHaveAttribute('data-theme','dark');
  await more.getByRole('button',{name:'Close menu'}).click();
  const actions=page.getByRole('region',{name:'Quick actions'});
  await actions.getByRole('button',{name:'Add Lead',exact:true}).click();
  await page.getByRole('dialog',{name:'Add Lead',exact:true}).getByRole('button',{name:'Manual Entry'}).click();
  const lead=page.getByRole('dialog',{name:'Add New Lead',exact:true});
  await expect(lead).toBeVisible();
  const hospital=lead.getByLabel('Hospital / Organization Name');
  expect(await hospital.evaluate(control=>getComputedStyle(control).fontSize)).toBe('16px');
  expect(await hospital.evaluate(control=>control.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  await lead.getByRole('button',{name:'Cancel',exact:true}).click();
  for(const [action,title] of [['Check In','Check In to Visit'],['Add Hospital','Add Customer'],['Add Contact','Add Contact'],['Schedule Follow-up','Create Task']]) {
    await page.getByRole('button',{name:'Open quick actions'}).click();
    await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:action,exact:true}).click();
    const editor=page.getByRole('dialog',{name:title,exact:true});
    await expect(editor).toBeVisible();
    await editor.getByRole('button',{name:'Close dialog'}).click();
  }
  await page.getByRole('button',{name:'Open quick actions'}).click();
  await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Submit Expense',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Log expense',exact:true})).toBeVisible();
  await expect(page.getByLabel('Camera Photo')).toHaveAttribute('capture','environment');
});
