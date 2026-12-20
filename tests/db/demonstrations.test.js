import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';


test('demonstrations enforce buffered reservations, custody, extensions and scoped reminders', async () => {
  const db = new PGlite({ extensions: { btree_gist } });
  const org = randomUUID();
  const externalOrg = randomUUID();
  const [owner, manager, engineer, peer, outsider] = Array.from({ length: 5 }, () => ({
    user: randomUUID(), member: randomUUID(), session: randomUUID(),
  }));
  try {
    await db.exec(`
      create role anon nologin; create role authenticated nologin; create role service_role nologin;
      create schema auth;
      create table auth.users(id uuid primary key,email_confirmed_at timestamptz,encrypted_password text);
      create table auth.sessions(id uuid primary key,user_id uuid not null,aal text,not_after timestamptz);
      create function auth.uid() returns uuid language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create function auth.jwt() returns jsonb language sql stable
        as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb) $$;
      grant usage on schema auth to authenticated,anon;
      grant execute on function auth.uid(),auth.jwt() to authenticated,anon;
      create schema storage;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(bucket_id text references storage.buckets(id),name text);
      alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated,anon;
      grant select,insert on storage.objects to authenticated,anon;
    `);
    for (const file of (await readdir('supabase/migrations')).filter(file => file.endsWith('.sql')).sort()) {
      await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'));
    }
    const scalar = async (sql, params = []) => Object.values((await db.query(sql, params)).rows[0] ?? {})[0];
    await db.query(`insert into public.organizations (id,name,timezone,base_currency,financial_year_start_month)
      values ($1,'Synthetic demonstration team','UTC','INR',4),($2,'Synthetic other organization','UTC','INR',4)`, [org, externalOrg]);
    const role = randomUUID();
    await db.query("insert into public.roles (id,organization_id,code,name) values ($1,$2,'demo_test','Synthetic demo staff')", [role, org]);
    await db.query(`insert into public.role_permissions (organization_id,role_id,permission_code)
      select $1,$2,code from public.permissions where code in ('demo.read','demo.create','demo.update','account.read','account.create',
      'lead.read','lead.create','lead.contact','task.read','product.read')`, [org, role]);
    for (const [name, actor] of Object.entries({ owner, manager, engineer, peer, outsider })) {
      const tenant = actor === outsider ? externalOrg : org;
      await db.query('insert into auth.users values ($1,now(),null)', [actor.user]);
      await db.query("insert into auth.sessions values ($1,$2,'aal1',null)", [actor.session, actor.user]);
      await db.query("insert into public.memberships (id,organization_id,user_id,status) values ($1,$2,$3,'Active')", [actor.member, tenant, actor.user]);
      await db.query('insert into public.profiles (id,display_name) values ($1,$2)', [actor.user, `Synthetic ${name}`]);
      if (tenant === org) await db.query('insert into public.member_roles (organization_id,membership_id,role_id,effective_from) values ($1,$2,$3,now())', [org, actor.member, role]);
    }
    await db.query('insert into private.reporting_lines (organization_id,member_id,manager_id) values ($1,$2,$3)', [org, owner.member, manager.member]);
    await db.query('insert into private.demo_service_grants (organization_id,membership_id) values ($1,$2)', [org, engineer.member]);
    const product = await scalar(`select private.field_insert($1,$2,'product',$2,null,null,null,'Synthetic Ventilator','Active',null,null,'{"code":"SYN-DEMO"}')`, [org, manager.member]);
    const today = await scalar('select current_date::text');
    const todayPlus = n => new Date(Date.parse(today) + n * 86400000).toISOString().slice(0,10);
    const as = async actor => {
      await db.exec('reset role; set role authenticated');
      await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)", [
        actor.user, JSON.stringify({ aal: 'aal1', role: 'authenticated', session_id: actor.session }),
      ]);
    };
    const invoke = (action, payload, key = randomUUID()) => scalar('select public.demo_command($1,$2,$3,$4)', [org, action, key, payload]);
    const details = id => scalar('select public.demo_workspace($1,$2)', [org, id ?? null]);
    const step = (action, current, more = {}) => invoke(action, { id: current.id, version: current.version, ...more });
    const readTasks = id => db.query(`select status,automation_key from private.sales_field_records
      where organization_id=$1 and kind='task' and parent_id=$2 order by automation_key`, [org,id]);

    await as(manager);
    const asset = { product_id:product,asset_code:'DEMO-A',serial_number:'SERIAL-A',base_location:'Synthetic Store',
      equipment_condition:'Excellent / Ready',availability_status:'Available',responsible_employee_id:engineer.member };
    const unit = await invoke('save_unit', asset);
    const past={id:unit.id,version:unit.version,started:todayPlus(-45),returned:todayPlus(-40),site:'Synthetic clinic',outcome:'Returned'};
    const historicalKey=randomUUID();
    await assert.rejects(invoke('add_history',{...past,returned:todayPlus(1)}),/ordered dates/);
    await invoke('add_history',past,historicalKey);
    await invoke('add_history',past,historicalKey);
    assert.equal((await details()).units[0].placement_history.length,1);
    const alternate = await invoke('save_unit', { ...asset, asset_code:'DEMO-B', serial_number:'SERIAL-B' });
    await assert.rejects(invoke('save_unit', { ...asset, serial_number:'serial-a', asset_code:'DEMO-C' }), /already exists/i);
    await as(owner);
    assert.equal((await details()).units[0].placement_history,undefined);
    await assert.rejects(invoke('add_history',past),/management access/);
    await assert.rejects(invoke('save_unit', { ...asset, asset_code:'NO' }), /management access/i);
    const account = await scalar("select public.create_intake_record($1,$2,'account',$3)", [org, randomUUID(), { name:'Synthetic Hospital',account_type:'Hospital' }]);
    const lead = await scalar("select public.create_intake_record($1,$2,'lead',$3)", [org, randomUUID(),
      { prospect_name:'Synthetic Lead',source:'Telephone',received_at:`${todayPlus(-10)}T00:00:00Z`,missing_contact_reason:'Synthetic',account_id:account }]);
    const request = { customer_id:account,related_lead_id:lead,product_id:product,equipment_id:unit.id,
      responsible_service_engineer_id:engineer.member,requested_start_date:todayPlus(-4),expected_duration_days:3,purpose:'Synthetic ICU evaluation' };
    const replay = randomUUID();
    let first = await invoke('request', request, replay);
    assert.deepEqual(await invoke('request', request, replay), first);
    assert.match(first.demo_code,/^DEMO-\d{4}-001$/);
    first = await step('submit', first);
    await assert.rejects(step('approve', first), /unavailable/i);
    await as(peer);
    assert.deepEqual((await details()).rows, []);
    await assert.rejects(details(first.id), /unavailable/i);
    await as(outsider);
    await assert.rejects(details(), /denied/i);
    await as(manager);
    first = await step('approve', first);
    assert.equal(first.status, 'Approved');
    await as(owner);
    const overlapping = { ...request, requested_start_date:today, expected_duration_days:3 };
    await assert.rejects(invoke('request', overlapping), /Synthetic Hospital.*SERIAL-B/i);
    const options = await scalar('select public.demo_availability($1,$2,$3,$4)', [org,product,today,todayPlus(3)]);
    assert.equal(options.find(option=>option.id===unit.id).conflict.customer,'Synthetic Hospital');
    assert.equal(options.find(option=>option.id===alternate.id).conflict,null);
    const queuedPayload={...request,requested_start_date:todayPlus(4),submit_for_approval:true};
    const queuedKey=randomUUID();
    let queued=await invoke('request',queuedPayload,queuedKey);
    assert.equal(queued.status,'Approval Pending');
    assert.deepEqual(await invoke('request',queuedPayload,queuedKey),queued);
    assert.deepEqual((await details(queued.id)).events.map(event=>event.to_status),['Approval Pending','Requested']);
    await as(manager);
    queued = await step('approve',queued);
    assert.equal(queued.status,'Approved');
    await assert.rejects(step('edit_booking',queued,{requested_start_date:today,expected_duration_days:3}),/Synthetic Hospital.*SERIAL-B/i);
    queued = await step('edit_booking',queued,{requested_start_date:todayPlus(4),expected_duration_days:3});
    assert.equal(queued.status,'Approved');
    await as(owner);
    first = await step('schedule',first);
    first = await step('dispatch',first,{dispatch_date:todayPlus(-4),courier_or_vehicle_details:'Synthetic service van'});
    await assert.rejects(step('start',first,{actual_start_date:todayPlus(-4)}),/unavailable/i);
    await as(engineer);
    first = await step('start',first,{actual_start_date:todayPlus(-4),technical_feedback:'Synthetic commissioning'});
    first = await step('technical_feedback',first,{technical_feedback:'Synthetic service note',site_compatibility:'Test power compatibility',accessories_used:'Power cord'});
    assert.equal(first.overdue_days,1);
    assert.match((await details()).units.find(u=>u.id===unit.id).current_location,/Synthetic Hospital/);
    await as(peer);
    assert.deepEqual((await details()).rows, []);
    assert.equal((await details()).units.find(u=>u.id===unit.id).current_location,'At Customer Site');
    await as(owner);
    await assert.rejects(step('request_extension',first,{requested_return_date:todayPlus(4),justification:'Synthetic extension'}),/booked/i);
    first = await step('customer_feedback', first, {customer_feedback:'Synthetic evaluation',ease_of_use_rating:4,expected_order_probability:80,
      estimated_order_quantity:3,estimated_order_date:todayPlus(30)});
    assert.equal(await scalar('select demo_estimated_quantity from public.leads where id=$1',[lead]),3);
    const leadHistory = await scalar('select public.demo_workspace($1,null,null,$2)',[org,lead]);
    assert.ok(leadHistory.some(demo=>demo.id===first.id));
    const fileStage = await scalar('select public.reserve_file_stage($1,$2,$3,$4,$5,$6,$7)',
      [org,first.id,randomUUID(),'Synthetic-challan.pdf','business_document','application/pdf',250]);
    assert.match(fileStage,/^[0-9a-f-]{36}$/);
    await db.exec('reset role');
    assert.equal((await readTasks(first.id)).rows.filter(t=>t.status==='Pending'&&t.automation_key.includes(':overdue:')).length,1);
    await as(owner);
    first = await step('request_extension',first,{requested_return_date:todayPlus(1),justification:'Synthetic clinical team requested time'});
    const extended = (await details(first.id)).extensions[0];
    await as(manager);
    first = await step('approve_extension',first,{extension_id:extended.id});
    assert.equal(first.expected_return_date,todayPlus(1));
    assert.equal(first.overdue_days,0);
    await db.exec('reset role');
    await db.query('select private.demo_reconcile_tasks($1,$2)',[org,first.id]);
    const tasks = (await readTasks(first.id)).rows;
    assert.equal(new Set(tasks.map(t=>t.automation_key)).size,tasks.length);
    assert.equal(tasks.filter(t=>t.status==='Pending'&&t.automation_key.includes(':return-')).length,4);
    assert.equal(tasks.filter(t=>t.status==='Pending'&&t.automation_key.includes(':overdue:')).length,0);
    await as(engineer);
    first = await step('complete',first);
    first = await step('queue_return',first);
    first = await step('return',first,{actual_return_date:today,return_condition:'Needs Calibration',missing_or_damaged_accessories:'None'});
    assert.equal(first.status,'Returned');
    assert.equal((await details()).units.find(u=>u.id===unit.id).availability_status,'Under Maintenance');
    await as(manager);
    queued = await step('reassign_unit',queued,{equipment_id:alternate.id});
    assert.equal(queued.equipment_id,alternate.id);
    const audit = (await details(first.id)).events;
    assert.equal(audit[0].event_type,'return');
    assert.equal(audit.at(-1).to_status,'Requested');
    await as(owner);
    let unstaffed=await invoke('request',{...request,equipment_id:alternate.id,responsible_service_engineer_id:null,
      requested_start_date:todayPlus(-3),expected_duration_days:1});
    unstaffed=await step('submit',unstaffed);
    await as(manager);
    unstaffed=await step('approve',unstaffed);
    await as(owner);
    unstaffed=await step('schedule',unstaffed);
    unstaffed=await step('dispatch',unstaffed,{dispatch_date:todayPlus(-3),courier_or_vehicle_details:'Synthetic vehicle'});
    unstaffed=await step('start',unstaffed,{actual_start_date:todayPlus(-3)});
    assert.equal(unstaffed.status,'Demonstration In Progress');
    assert.equal((await details()).units.find(u=>u.id===alternate.id).availability_status,'At Customer Site');
    await db.exec('reset role');
    await assert.rejects(db.query('delete from private.demo_events where demo_id=$1',[first.id]),/append.only|immutable/i);
  } finally {
    await db.close();
  }
});
