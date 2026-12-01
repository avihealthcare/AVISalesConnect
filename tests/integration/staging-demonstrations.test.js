// Opt-in hosted Demonstrations acceptance. This suite creates synthetic records only.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { chromium, expect } from '@playwright/test';

assert.equal(process.env.CONFIRM_AVI_STAGING, 'synthetic-only');
const root = new URL(process.env.AVI_STAGING_URL);
const key = process.env.AVI_STAGING_PUBLISHABLE_KEY;
assert.equal(root.protocol, 'https:');
assert.match(root.hostname, /^[a-z0-9]+[.]supabase[.]co$/);
assert.notEqual(root.hostname, 'abhmnuwxhoumuqodqmzg.supabase.co', 'Never run against the live pilot');
assert.ok(key?.startsWith('sb_publishable_'));
const fixture = JSON.parse(readFileSync(process.env.AVI_STAGING_FIXTURE,'utf8'));
assert.equal(fixture.origin, root.origin);
for (const actor of ['owner','peer','outsider','manager','engineer','admin']) {
  assert.match(fixture[actor].email,/^staging-[a-z0-9-]+@example[.]invalid$/);
}
const org = fixture.organization;
const asOf = date => offset => new Date(Date.parse(date) + offset * 86400000).toISOString().slice(0,10);
const tag = randomUUID().slice(0,8);
const checked = ({ data, error }) => {
  if (error) throw new Error(error.code+' '+error.message);
  return data;
};
const call = (api, action, payload, requestKey = randomUUID()) => api.rpc('demo_command',
  {p_org:org,p_action:action,p_key:requestKey,p_input:payload});
const command = async (...args) => checked(await call(...args));
const next = (api, action, row, more = {}) => command(api,action,{id:row.id,version:row.version,...more});
const workspace = async (api, params = {}) => checked(await api.rpc('demo_workspace',{p_org:org,...params}));
const tasks = async api => checked(await api.rpc('field_workspace',{p_org:org,p_kind:'task',p_query:{}})).rows;
let returnedCode;

async function signIn(details) {
  const api = createClient(root.origin,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
  const {session} = checked(await api.auth.signInWithPassword({email:details.email,password:details.password}));
  return {api,token:session.access_token};
}

function file(token, stage, bytes) {
  return fetch(new URL('/functions/v1/private-files?stage='+stage,root),{
    method: bytes ? 'POST' : 'GET',
    headers:{authorization:'Bearer '+token,apikey:key,...(bytes?{'content-type':'application/pdf','origin':'http://localhost:5173'}:{})},
    body:bytes,signal:AbortSignal.timeout(20000),
  });
}

test('hosted fleet, role scopes, race protection, custody, reminders and lead synchronization', {timeout:240000}, async () => {
  const [owner,manager,admin,engineer,peer,outsider] =
    await Promise.all(['owner','manager','admin','engineer','peer','outsider'].map(label=>signIn(fixture[label])));
  const rep=owner.api, mgr=manager.api, acct=admin.api, eng=engineer.api;
  const {today} = await workspace(rep);
  const day = asOf(today);
  await command(acct,'settings',{buffer_days:2,reminder_days:[3,1]});
  await workspace(mgr);
  assert.equal((await workspace(mgr)).manage,true);
  assert.equal((await workspace(rep)).manage,false);
  assert.equal((await outsider.api.rpc('demo_workspace',{p_org:org})).error?.code,'42501');
  assert.equal((await mgr.rpc('demo_set_service_access',{p_org:org,p_member:fixture.engineer.member,p_enabled:true})).error?.code,'42501');
  checked(await acct.rpc('demo_set_service_access',{p_org:org,p_member:fixture.engineer.member,p_enabled:true}));
  const directory=checked(await acct.rpc('workspace_user_directory',{p_org:org}));
  assert.equal(directory.find(member=>member.id===fixture.engineer.member).demo_service,true);
  assert.equal((await workspace(rep)).staff.find(member=>member.id===fixture.engineer.member).can_service,true);

  const fleet = serial => ({asset_code:'STAGE-'+tag+'-'+serial,serial_number:'SYN-'+tag+'-'+serial,
    product_id:fixture.product,base_location:'Synthetic Vasai Store',equipment_condition:'Excellent / Ready',availability_status:'Available',
    responsible_employee_id:fixture.engineer.member,accessories_checklist:'Synthetic circuit, trolley, power cord',last_calibration_date:day(-10)});
  const a = await command(mgr,'save_unit',fleet('A'));
  const b = await command(mgr,'save_unit',fleet('B'));
  assert.equal((await call(rep,'save_unit',fleet('C'))).error?.code,'42501');
  assert.equal((await call(mgr,'save_unit',{...fleet('C'),serial_number:fleet('A').serial_number.toLowerCase()})).error?.code,'PT409');

  const request = {customer_id:fixture.account,site_id:fixture.site,related_lead_id:fixture.lead,product_id:fixture.product,
    responsible_service_engineer_id:fixture.engineer.member,requested_start_date:day(-4),expected_duration_days:3,
    purpose:'Synthetic ICU evaluation '+tag};
  assert.equal((await call(rep,'request',{...request,responsible_service_engineer_id:fixture.peer.member})).error?.code,'42501');

  const opening = await Promise.all(['one','two'].map(name=>command(rep,'request',{
    ...request,requested_start_date:day(10),purpose:'Synthetic concurrency '+tag+' '+name})));
  const waiting = await Promise.all(opening.map(item=>next(rep,'submit',item)));
  const raced = await Promise.all(waiting.map(item=>call(mgr,'approve',{id:item.id,version:item.version,equipment_id:a.id})));
  assert.equal(raced.filter(response=>!response.error).length,1,'Only one concurrent approval can reserve the unit');
  assert.equal(raced.filter(response=>response.error?.code==='PT409').length,1);
  assert.match(raced.find(response=>response.error).error.message,/Try serial numbers/i);
  const loser=waiting[raced.findIndex(response=>response.error)];
  await next(rep,'cancel',loser,{reason:'Synthetic overlapping request withdrawn'});

  const requestKey = randomUUID();
  let row = await command(rep,'request',{...request,equipment_id:a.id},requestKey);
  assert.deepEqual(await command(rep,'request',{...request,equipment_id:a.id},requestKey),row);
  row = await next(rep,'submit',row);
  assert.equal((await call(rep,'approve',{id:row.id,version:row.version})).error?.code,'42501');
  assert.ok((await tasks(mgr)).some(task=>task.title.includes('Review demo request')&&task.title.includes(row.demo_code)));
  row = await next(mgr,'approve',row);
  const clash = await call(rep,'request',{...request,equipment_id:a.id,requested_start_date:today});
  assert.equal(clash.error?.code,'PT409');
  assert.match(clash.error.message,new RegExp(fleet('B').serial_number));
  const availability = checked(await peer.api.rpc('demo_availability',{p_org:org,p_product:fixture.product,p_from:today,p_through:day(3)}));
  assert.equal(availability.find(unit=>unit.id===a.id).conflict.customer,null);
  assert.equal(availability.find(unit=>unit.id===a.id).conflict.rep,null);
  assert.equal(availability.find(unit=>unit.id===b.id).conflict,null);
  assert.equal((await peer.api.rpc('demo_workspace',{p_org:org,p_demo:row.id})).error?.code,'42501');

  row = await next(rep,'schedule',row);
  row = await next(rep,'dispatch',row,{dispatch_date:day(-4),courier_or_vehicle_details:'Synthetic service van'});
  assert.equal((await workspace(rep)).units.find(unit=>unit.id===a.id).availability_status,'In Transit');
  assert.equal((await call(rep,'start',{id:row.id,version:row.version,actual_start_date:day(-4)})).error?.code,'42501');
  row = await next(eng,'start',row,{actual_start_date:day(-4),technical_feedback:'Synthetic commissioning passed'});
  row = await next(eng,'technical_feedback',row,{technical_feedback:'Synthetic service evaluation',site_compatibility:'Synthetic power and oxygen checklist',accessories_used:'Power cord'});
  assert.equal(row.overdue_days,1);
  assert.match((await workspace(rep)).units.find(unit=>unit.id===a.id).current_location,/Synthetic Chennai Test Hospital/);
  assert.equal((await workspace(peer.api)).units.find(unit=>unit.id===a.id).current_location,'At Customer Site');
  assert.ok((await tasks(mgr)).some(task=>task.title.includes('Overdue demo return')&&task.title.includes(row.demo_code)));
  assert.ok((await tasks(acct)).some(task=>task.title.includes('Overdue demo return')&&task.title.includes(row.demo_code)));

  const conflict = await call(rep,'request_extension',{id:row.id,version:row.version,requested_return_date:day(10),justification:'Synthetic extension spanning queued booking'});
  assert.equal(conflict.error?.code,'PT409');
  row = await next(rep,'request_extension',row,{requested_return_date:day(5),justification:'Synthetic evaluation continues'});
  const extension = (await workspace(rep,{p_demo:row.id})).extensions[0];
  assert.ok((await tasks(mgr)).some(task=>task.title.includes('Review demo extension')&&task.title.includes(row.demo_code)));
  row = await next(mgr,'approve_extension',row,{extension_id:extension.id});
  assert.equal(row.expected_return_date,day(5));
  assert.equal(row.overdue_days,0);
  for (const api of [rep,eng]) assert.equal((await tasks(api)).filter(task=>
    task.status!=='Cancelled' && task.parent_id===row.id && task.title.startsWith('Return '+row.demo_code)).length,2);

  row = await next(rep,'customer_feedback',row,{customer_feedback:'Synthetic clinician evaluation',ease_of_use_rating:4,
    expected_order_probability:80,estimated_order_quantity:2,estimated_order_date:day(21)});
  const lead = checked(await rep.from('leads').select('demo_estimated_quantity,probability,expected_purchase_on').eq('id',fixture.lead).single());
  assert.deepEqual(lead,{demo_estimated_quantity:2,probability:80,expected_purchase_on:day(21)});
  for(const link of [{p_customer:fixture.account},{p_lead:fixture.lead}]) {
    assert.ok((await workspace(rep,link)).some(item=>item.id===row.id));
  }

  const bytes = Buffer.from('%PDF-1.4\n% Synthetic demo delivery challan\n%%EOF\n');
  const stage = checked(await eng.rpc('reserve_file_stage',{
    p_org:org,p_parent:row.id,p_key:randomUUID(),p_name:'Synthetic-Challan.pdf',p_purpose:'business_document',p_mime:'application/pdf',p_size:bytes.length}));
  assert.equal((await file(engineer.token,stage,bytes)).status,200);
  const verified = await file(owner.token,stage);
  assert.equal(verified.status,200);
  assert.equal(createHash('sha256').update(Buffer.from(await verified.arrayBuffer())).digest('hex'),
    createHash('sha256').update(bytes).digest('hex'));
  assert.equal((await file(peer.token,stage)).status,404);

  row = await next(eng,'complete',row);
  row = await next(eng,'queue_return',row);
  row = await next(eng,'return',row,{actual_return_date:today,return_condition:'Needs Calibration',missing_or_damaged_accessories:'Synthetic missing probe'});
  assert.equal(row.status,'Returned');
  assert.equal((await workspace(mgr)).units.find(unit=>unit.id===a.id).availability_status,'Under Maintenance');
  assert.equal((await workspace(mgr)).units.find(unit=>unit.id===a.id).current_location,'Synthetic Vasai Store');
  const history = await workspace(mgr,{p_demo:row.id});
  assert.equal(history.events[0].event_type,'return');
  assert.equal(history.events.at(-1).to_status,'Requested');
  assert.equal(history.extensions[0].status,'Approved');
  assert.equal((await tasks(rep)).filter(task=>task.status!=='Cancelled'&&task.title.startsWith('Return '+row.demo_code)).length,0);
  const winning=raced.find(response=>!response.error).data;
  await next(mgr,'reassign_unit',winning,{equipment_id:b.id});
  returnedCode=row.demo_code;
});

const preview = process.env.AVI_DEMO_PREVIEW_URL;
test('staging-backed browser renders the workflow and linked history at desktop, tablet and phone widths', {
  timeout:150000,skip:!preview,
}, async () => {
  const origin=new URL(preview);
  assert.equal(origin.origin,'http://localhost:5173','Use the staging worker’s configured test origin');
  assert.ok(returnedCode, 'Complete the staging API workflow before the browser test');
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const desktop=await browser.newPage({viewport:{width:1440,height:900}});
    await browserSignIn(desktop,origin,fixture.owner);
    await expect(desktop.getByRole('heading',{name:'Demonstrations',exact:true})).toBeVisible();
    const row = desktop.getByRole('button',{name:returnedCode,exact:true});
    await expect(row).toBeVisible();
    await row.click();
    await expect(desktop.getByRole('heading',{name:'Synthetic Chennai Test Hospital',exact:true})).toBeVisible();
    await expect(desktop.getByRole('heading',{name:'Extension history'})).toBeVisible();
    await expect(desktop.getByText('Needs Calibration',{exact:true})).toBeVisible();
    await desktop.getByRole('button',{name:'All demonstrations'}).click();
    await desktop.getByRole('button',{name:'Demo Equipment Register'}).click();
    await expect(desktop.getByRole('cell',{name:/Synthetic Vasai Store/}).first()).toBeVisible();
    await desktop.getByRole('button',{name:'Availability Calendar'}).click();
    await expect(desktop.getByRole('table')).toBeVisible();
    await desktop.getByRole('button',{name:'Request Demonstration',exact:true}).click();
    const dialog = desktop.getByRole('dialog');
    await dialog.getByLabel('Hospital or customer').selectOption(fixture.account);
    await dialog.getByLabel('Customer site').selectOption(fixture.site);
    await dialog.getByLabel('Related lead').selectOption(fixture.lead);
    await dialog.getByLabel('Product model').selectOption(fixture.product);
    await dialog.getByLabel('Responsible service engineer').selectOption(fixture.engineer.member);
    await dialog.getByLabel('Purpose').fill('Synthetic browser approval '+tag);
    await dialog.getByRole('button',{name:'Create request'}).click();
    await desktop.waitForURL(/\/demonstrations\/[0-9a-f-]+$/);
    await desktop.getByRole('button',{name:'Submit for approval',exact:true}).click();
    await desktop.getByRole('dialog').getByRole('button',{name:'Submit for approval',exact:true}).click();
    await expect(desktop.getByText('Approval Pending',{exact:true})).toBeVisible();

    await desktop.goto(new URL('/leads/'+fixture.lead,origin).href);
    await desktop.getByRole('navigation',{name:'Lead details'}).getByRole('button',{name:'Demonstrations'}).click();
    await expect(desktop.getByRole('region',{name:'Demo history'}).getByRole('link',{name:returnedCode,exact:true})).toBeVisible();
    await desktop.getByRole('navigation',{name:'SalesConnect'}).getByRole('button',{name:'Customers',exact:true}).click();
    await desktop.getByRole('button',{name:'Synthetic Chennai Test Hospital',exact:true}).click();
    await desktop.getByRole('navigation',{name:'Customer details'}).getByRole('button',{name:'Demonstrations'}).click();
    await expect(desktop.getByRole('region',{name:'Demo history'}).getByRole('link',{name:returnedCode,exact:true})).toBeVisible();

    const tablet=await browser.newPage({viewport:{width:768,height:1024},hasTouch:true});
    await browserSignIn(tablet,origin,fixture.engineer);
    await tablet.getByRole('button',{name:returnedCode,exact:true}).click();
    await expect(tablet.getByRole('heading',{name:'Private evidence'})).toBeVisible();
    assert.ok(await tablet.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));

    const phone=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await browserSignIn(phone,origin,fixture.manager);
    await expect(phone.getByRole('heading',{name:'Demonstrations',exact:true})).toBeVisible();
    await phone.getByRole('button',{name:'Switch to dark mode'}).click();
    await expect(phone.locator('.sales-shell')).toHaveAttribute('data-theme','dark');
    await expect(phone.getByLabel('Demonstration KPIs')).toBeVisible();
    assert.ok(await phone.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth));
    await phone.getByRole('button',{name:'Demo Equipment Register'}).click();
    await expect(phone.getByRole('button',{name:'Add Unit'})).toBeVisible();
  } finally {
    await browser.close();
  }
});

async function browserSignIn(page, origin, identity) {
  await page.goto(new URL('/demonstrations',origin).href);
  await page.getByLabel('Email',{exact:true}).fill(identity.email);
  await page.getByLabel('Password',{exact:true}).fill(identity.password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Demonstrations',exact:true})).toBeVisible({timeout:30000});
}
