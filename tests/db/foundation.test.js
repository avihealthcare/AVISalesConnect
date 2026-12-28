import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';

const u1='10000000-0000-0000-0000-000000000001', u2='10000000-0000-0000-0000-000000000002';
const u3='10000000-0000-0000-0000-000000000003', m3='30000000-0000-0000-0000-000000000003', r3='40000000-0000-0000-0000-000000000003';
const o1='20000000-0000-0000-0000-000000000001', o2='20000000-0000-0000-0000-000000000002';
const m1='30000000-0000-0000-0000-000000000001', m2='30000000-0000-0000-0000-000000000002';
const r1='40000000-0000-0000-0000-000000000001', r2='40000000-0000-0000-0000-000000000002';

test('foundation enforces tenant, owner, membership and mutation boundaries', async () => {
  const db = new PGlite({ extensions: { btree_gist } });
  try {
    await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin; create schema auth;
      create table auth.users(id uuid primary key,encrypted_password text);
      create table auth.sessions(id uuid primary key, user_id uuid not null, aal text, not_after timestamptz);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
      create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)$$;
      grant usage on schema auth to authenticated, anon; grant execute on function auth.uid(), auth.jwt() to authenticated, anon;
      create schema storage;
      create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table storage.objects(bucket_id text references storage.buckets(id), name text);
      alter table storage.objects enable row level security;
      grant usage on schema storage to anon, authenticated;
      grant select, insert on storage.objects to anon, authenticated;`);
    const files = await import('node:fs/promises').then(fs => fs.readdir('supabase/migrations'));
    for (const migration of files.filter(f => f.endsWith('.sql')).sort()) await db.exec(await readFile(`supabase/migrations/${migration}`, 'utf8'));
    await db.exec(`insert into storage.buckets(id, name, public) values ('test-bucket', 'test-bucket', false);
      insert into storage.objects values ('avi-file-quarantine', 'synthetic-pending'), ('lead-cards', 'synthetic-card'), ('test-bucket', 'synthetic-other');
      create policy test_permissive_policy on storage.objects for all to anon, authenticated using (true) with check (true);`);
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role};`);
      const visible = await db.query('select name from storage.objects');
      assert.deepEqual(visible.rows, [{ name: 'synthetic-other' }], 'quarantine stays invisible under a permissive policy');
      await assert.rejects(db.exec("insert into storage.objects values ('avi-file-quarantine', 'synthetic-denied')"), /row-level security/i);
      await assert.rejects(db.exec("insert into storage.objects values ('lead-cards', 'synthetic-denied')"), /row-level security/i);
      await db.exec('reset role;');
    }
    // Audit the whole migrated public schema, including tables added by future migrations.
    const unsafeTables = await db.query(`select c.relname from pg_class c
      join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relkind in ('r','p') and
        (not c.relrowsecurity or has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))`);
    assert.deepEqual(unsafeTables.rows, [], 'public tables must enforce RLS and deny anonymous table privileges');
    const unsafeFunctions = await db.query(`select n.nspname, p.proname from pg_proc p
      join pg_namespace n on n.oid=p.pronamespace
      where n.nspname in ('public','private') and p.prosecdef and
        (n.nspname <> 'private' or not coalesce(p.proconfig @> array['search_path=pg_catalog'],false)
         or (has_function_privilege('anon',p.oid,'EXECUTE')
             and p.oid<>to_regprocedure('private.redeem_product_literature(text)')))`);
    assert.deepEqual(unsafeFunctions.rows, [], 'privileged functions must be private, fix search_path and deny anonymous execution');
    await db.exec(`insert into auth.users values ('${u1}'), ('${u2}'), ('${u3}');
      insert into public.organizations(id,name,timezone,base_currency,financial_year_start_month) values ('${o1}','Synthetic 1','Asia/Kolkata','INR',4),('${o2}','Synthetic 2','Asia/Kolkata','INR',4);
      insert into public.profiles(id,display_name) values ('${u1}','Synthetic A'), ('${u2}','Synthetic B'), ('${u3}','Synthetic C');
      insert into public.memberships(id,organization_id,user_id,status) values ('${m1}','${o1}','${u1}','Active'), ('${m2}','${o2}','${u2}','Active'), ('${m3}','${o1}','${u3}','Active');
      insert into public.resources(id,organization_id,resource_type,owner_membership_id) values ('${r1}','${o1}','lead','${m1}'), ('${r2}','${o2}','lead','${m2}'), ('${r3}','${o1}','lead','${m3}');
      insert into public.roles(id,organization_id,code,name,requires_mfa) values ('50000000-0000-0000-0000-000000000001','${o1}','rep','Rep',false), ('50000000-0000-0000-0000-000000000002','${o2}','finance','Finance',false);
      insert into public.permissions(code,description,requires_mfa) values ('lead.read','Read leads',false),('expense.approve','Approve expenses',true) on conflict(code) do nothing;
      insert into public.role_permissions values ('${o1}','50000000-0000-0000-0000-000000000001','lead.read'), ('${o2}','50000000-0000-0000-0000-000000000002','expense.approve');
      insert into public.member_roles(organization_id,membership_id,role_id,effective_from) values ('${o1}','${m1}','50000000-0000-0000-0000-000000000001',now() - interval '1 day'), ('${o2}','${m2}','50000000-0000-0000-0000-000000000002',now() - interval '1 day');`);
    const stage = (organization, parent, uploader, purpose='receipt', size=100, extra='') => db.exec(`
      insert into private.file_upload_stages(organization_id,parent_resource_id,uploader_membership_id,original_name,purpose,declared_mime,declared_size_bytes,expires_at)
      values ('${organization}','${parent}','${uploader}','Synthetic.pdf','${purpose}','application/pdf',${size},now() + interval '${extra || '1 hour'}')`);
    await stage(o1,r1,m1);
    await assert.rejects(stage(o1,r2,m1), /foreign key/i);
    await assert.rejects(stage(o1,r1,m2), /foreign key/i);
    await assert.rejects(stage(o1,r1,m1,'receipt',10485761), /check constraint/i);
    await assert.rejects(stage(o1,r1,m1,'business_document',26214401), /check constraint/i);
    await assert.rejects(stage(o1,r1,m1,'receipt',10,'25 hours'), /check constraint/i);
    await assert.rejects(db.exec('delete from private.file_upload_stages'), /append-only/i);
    await assert.rejects(db.exec('truncate private.file_upload_stages cascade'), /append-only/i);
    await db.exec(`insert into private.audit_events(organization_id,actor_membership_id,action,request_id) values ('${o1}','${m1}','test','60000000-0000-0000-0000-000000000001');
      insert into private.operation_receipts(organization_id,actor_membership_id,operation_key,command_type,request_hash,response_snapshot) values ('${o1}','${m1}','70000000-0000-0000-0000-000000000001','test',repeat('a',64),'{}');`);
    await assert.rejects(db.exec('delete from private.audit_events'), /append-only/i);
    await assert.rejects(db.exec('truncate private.operation_receipts'), /append-only/i);
    await assert.rejects(db.exec(`insert into private.operation_receipts(organization_id,actor_membership_id,operation_key,command_type,request_hash,response_snapshot) values ('${o1}','${m1}','70000000-0000-0000-0000-000000000001','test',repeat('b',64),'{}')`), /duplicate key/i);
    await assert.rejects(db.exec(`insert into public.member_roles(organization_id,membership_id,role_id,effective_from) values ('${o1}','${m1}','50000000-0000-0000-0000-000000000002',now())`), /foreign key/i);
    await assert.rejects(db.exec(`insert into public.member_roles(organization_id,membership_id,role_id,effective_from) values ('${o1}','${m1}','50000000-0000-0000-0000-000000000001',now())`), /conflicting key/i);
    await db.exec(`insert into public.member_roles(organization_id,membership_id,role_id,effective_from,effective_to) values ('${o1}','${m1}','50000000-0000-0000-0000-000000000001',now() - interval '3 days',(select effective_from from public.member_roles where membership_id='${m1}'))`);
    await assert.rejects(db.exec(`insert into public.resources(organization_id,resource_type,owner_membership_id) values ('${o1}','lead','${m2}')`), /foreign key/i);
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${u1}',false);`);
    for (const [table, id] of [['organizations',o1],['memberships',m1],['profiles',u1],['resources',r1]]) {
      const result=await db.query(`select id from public.${table}`);
      assert.deepEqual(result.rows.map(row=>row.id),[id],table);
    }
    assert.equal((await db.query(`select id from public.resources where id in ('${r2}','${r3}')`)).rows.length,0);
    await db.exec(`reset role; delete from public.role_permissions where organization_id='${o1}' and permission_code='lead.read'; set role authenticated;`);
    assert.equal((await db.query('select id from public.resources')).rows.length,0,'ownership without permission is denied');
    await db.exec(`reset role; insert into public.role_permissions values ('${o1}','50000000-0000-0000-0000-000000000001','lead.read'); set role authenticated;`);
    await db.exec(`select set_config('request.jwt.claims','{"aal":"aal1","user_metadata":{"role":"admin","permissions":["expense.approve"]}}',false)`);
    assert.equal((await db.query('select id from public.resources')).rows.length,1);
    assert.equal((await db.query(`select private.has_permission('${o1}','expense.approve') as allowed`)).rows[0].allowed,false, 'editable metadata grants no authority');
    assert.deepEqual((await db.query('select code from public.roles')).rows.map(x=>x.code), ['rep']);
    assert.deepEqual((await db.query('select code from public.permissions')).rows.map(x=>x.code), ['lead.read']);
    await db.exec(`update public.profiles set display_name='Updated synthetic' where id='${u1}'`);
    assert.equal((await db.query('select display_name from public.profiles')).rows[0].display_name,'Updated synthetic');
    await assert.rejects(db.exec(`update public.profiles set id='${u2}' where id='${u1}'`), /permission denied/i);
    await assert.rejects(db.exec('select * from private.audit_events'), /permission denied/i);
    await assert.rejects(db.exec('select * from private.file_upload_stages'), /permission denied/i);
    await assert.rejects(db.exec(`insert into public.member_roles(organization_id,membership_id,role_id,effective_from) values ('${o1}','${m1}','50000000-0000-0000-0000-000000000001',now())`), /permission denied/i);
    assert.equal((await db.query(`select private.has_permission('${o1}','lead.read') as allowed`)).rows[0].allowed,true);
    assert.equal((await db.query(`select private.has_permission('${o2}','expense.approve') as allowed`)).rows[0].allowed,false);
    await db.exec(`select set_config('request.jwt.claim.sub','${u2}',false); select set_config('request.jwt.claims','{"aal":"aal1"}',false)`);
    assert.equal((await db.query(`select private.has_permission('${o2}','expense.approve') as allowed`)).rows[0].allowed,true,
      'a current assignment authorizes email/password sessions even if legacy permission metadata still has an MFA flag');
    await db.exec(`reset role; update public.member_roles set effective_to=now() where membership_id='${m2}'; set role authenticated;`);
    assert.equal((await db.query(`select private.has_permission('${o2}','expense.approve') as allowed`)).rows[0].allowed,false);
    await db.exec(`select set_config('request.jwt.claim.sub','${u1}',false)`);
    await assert.rejects(db.exec(`update public.memberships set status='Active' where id='${m1}'`), /permission denied/i);
    await assert.rejects(db.exec(`insert into public.resources(organization_id,resource_type) values ('${o1}','lead')`), /permission denied/i);
    const create = (kind, key, input, org=o1) => db.query('select public.create_intake_record($1,$2,$3,$4) as id',[org,key,kind,JSON.stringify(input)]);
    const accountKey='80000000-0000-0000-0000-000000000001', leadKey='80000000-0000-0000-0000-000000000002';
    const account={name:'Synthetic Hospital',account_type:'Hospital'};
    await assert.rejects(create('account',accountKey,account), {code:'42501'});
    await db.exec(`reset role; insert into public.role_permissions
      select '${o1}','50000000-0000-0000-0000-000000000001',code from public.permissions
      where code in ('account.create','account.read','lead.create'); set role authenticated;`);
    await assert.rejects(create('account',accountKey,account,o2), {code:'42501'});
    const [{id:accountId}]=(await create('account',accountKey,account)).rows;
    assert.equal((await create('account',accountKey,account)).rows[0].id,accountId);
    await assert.rejects(create('account',accountKey,{...account,name:'Changed'}), {code:'PT409'});
    const lead={source:'Telephone',received_at:'2026-01-01T10:00:00+05:30',prospect_name:'Synthetic prospect',account_id:accountId};
    await assert.rejects(create('lead',leadKey,lead), {code:'23514'});
    await db.exec('reset role');
    assert.equal((await db.query("select count(*)::int as n from private.operation_receipts where operation_key=$1",[leadKey])).rows[0].n,0,'failed command must not leave a receipt');
    assert.equal((await db.query("select count(*)::int as n from private.audit_events where request_id=$1",[leadKey])).rows[0].n,0,'failed command must not leave an audit event');
    assert.equal((await db.query("select count(*)::int as n from public.resources where resource_type='lead'")).rows[0].n,3,'failed command must roll back its resource');
    await db.exec('set role authenticated');
    await assert.rejects(create('lead',leadKey,{...lead,contact_route:'+919000000000',account_id:r3}), {code:'42501'});
    await assert.rejects(create('lead',leadKey,{...lead,contact_route:'+919000000000',owner_membership_id:m3}), {code:'22023'});
    await assert.rejects(create('lead',leadKey,{...lead,source:'IndiaMART',contact_route:'+919000000000'}), {code:'22023'});
    const [{id:leadId}]=(await create('lead',leadKey,{...lead,contact_route:'+919000000000'})).rows;
    assert.equal((await db.query('select id from public.leads')).rows[0].id,leadId);
    await assert.rejects(db.exec('update public.leads set received_at=now()'), {code:'42501'});
    const progress = (key, version, action, input={}) => db.query('select public.progress_lead($1,$2,$3,$4,$5,$6) as id',
      [o1,leadId,'90000000-0000-0000-0000-'+String(key).padStart(12,'0'),version,action,JSON.stringify(input)]);
    await assert.rejects(progress(1,1,'contact',{outcome:'Reached'}),{code:'42501'});
    await db.exec(`reset role; insert into public.role_permissions
      select '${o1}','50000000-0000-0000-0000-000000000001',code from public.permissions
      where code in ('lead.contact','lead.qualify','lead.disqualify','lead.convert','opportunity.read'); set role authenticated;`);
    await assert.rejects(progress(2,1,'convert'),{code:'PT422'});
    await progress(1,1,'contact',{outcome:'No answer'});
    await progress(1,1,'contact',{outcome:'No answer'});
    assert.equal((await db.query('select outcome from public.lead_contact_attempts')).rows.length,1);
    const first = (await db.query('select first_attempt_at,first_successful_contact_at from public.leads where id=$1',[leadId])).rows[0];
    assert.ok(first.first_attempt_at);
    assert.equal(first.first_successful_contact_at,null);
    await assert.rejects(progress(3,1,'contact',{outcome:'Reached'}),{code:'PT409'});
    await progress(3,2,'contact',{outcome:'Reached'});
    const contacted=(await db.query('select first_attempt_at,first_successful_contact_at from public.leads where id=$1',[leadId])).rows[0];
    assert.deepEqual(contacted.first_attempt_at,first.first_attempt_at);
    assert.ok(contacted.first_successful_contact_at);
    await assert.rejects(progress(4,3,'qualify',{requirement:'Monitor'}),{code:'22023'});
    await progress(4,3,'qualify',{requirement:'Monitor',next_action:'Call',due_at:new Date(Date.now()+86400000).toISOString()});
    const opportunity = (await progress(5,4,'convert')).rows[0].id;
    assert.equal((await progress(5,4,'convert')).rows[0].id,opportunity);
    await assert.rejects(progress(6,4,'convert'),{code:'PT409'});
    assert.deepEqual((await db.query('select id,stage from public.opportunities')).rows,[{id:opportunity,stage:'Qualified'}]);
    assert.equal((await db.query('select lifecycle from public.leads where id=$1',[leadId])).rows[0].lifecycle,'Converted');
    const pipeline = (key,version,stage,amount='100000.01',probability=40) => db.query(
      'select public.update_opportunity_pipeline($1,$2,$3,$4,$5,$6,$7,$8) as version',
      [o1,opportunity,'92000000-0000-0000-0000-'+String(key).padStart(12,'0'),version,stage,amount,probability,'Synthetic estimate']);
    await assert.rejects(pipeline(1,1,'Proposal'),{code:'42501'});
    await db.exec(`reset role; insert into public.role_permissions values ('${o1}','50000000-0000-0000-0000-000000000001','opportunity.edit_pipeline'); set role authenticated;`);
    await assert.rejects(pipeline(1,1,'Won'),{code:'22023'});
    await assert.rejects(pipeline(1,1,'Proposal','1.001'),{code:'22023'});
    assert.equal((await pipeline(1,1,'Proposal')).rows[0].version,2);
    assert.equal((await pipeline(1,1,'Proposal')).rows[0].version,2);
    await assert.rejects(pipeline(1,1,'Negotiation'),{code:'PT409'});
    await assert.rejects(pipeline(2,1,'Negotiation'),{code:'PT409'});
    assert.deepEqual((await db.query('select stage,weighted_net_inr::text from public.opportunities')).rows,
      [{stage:'Proposal',weighted_net_inr:'40000.00'}]);
    await pipeline(2,2,'Qualified',null,null);
    assert.equal((await db.query('select weighted_net_inr from public.opportunities')).rows[0].weighted_net_inr,null);
    await assert.rejects(db.exec("update public.opportunities set stage='Won'"),{code:'42501'});
    await db.exec(`reset role`);
    assert.equal((await db.query('select count(*)::int as n from private.audit_events where resource_id in ($1,$2)',[accountId,leadId])).rows[0].n,6);
    assert.equal((await db.query("select count(*)::int as n from private.operation_receipts where command_type in ('lead.create','account.create')")).rows[0].n,2);
    await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${u3}',false)`);
    assert.deepEqual((await db.query('select id from public.accounts')).rows,[]);
    assert.deepEqual((await db.query('select id from public.leads')).rows,[]);
    assert.deepEqual((await db.query('select id from public.opportunities')).rows,[]);
    assert.deepEqual((await db.query('select id from public.lead_contact_attempts')).rows,[]);
    const provision = () => db.query('select private.provision_intake_staff($1,$2,$3,null,$4) as id',
      [o2,u3,'Synthetic staff','91000000-0000-0000-0000-000000000001']);
    await assert.rejects(provision(),{code:'42501'});
    await db.exec('reset role');
    const newMembership=(await provision()).rows[0].id;
    assert.ok(newMembership);
    await assert.rejects(provision(),{code:'23505'});
    assert.equal((await db.query("select count(*)::int as n from private.audit_events where action='staff.provision'")).rows[0].n,1);
    await db.exec(`set role authenticated; select set_config('request.jwt.claims','{"aal":"aal1"}',false)`);
    assert.equal((await db.query("select private.has_permission($1,'lead.create') as can",[o2])).rows[0].can,true);
    assert.equal((await db.query("select private.has_permission($1,'expense.approve') as can",[o2])).rows[0].can,false);
    await db.exec(`select set_config('request.jwt.claim.sub','${u1}',false)`);
    await db.exec(`reset role; update public.memberships set status='Inactive' where id='${m1}'; set role authenticated;`);
    assert.equal((await db.query(`select private.has_permission('${o1}','lead.read') as allowed`)).rows[0].allowed,false);
    for (const table of ['organizations','memberships','profiles','resources','roles','member_roles','permissions','role_permissions']) assert.equal((await db.query(`select * from public.${table}`)).rows.length,0,table);
    await assert.rejects(create('lead',leadKey,{...lead,contact_route:'+919000000000'}), {code:'42501'});
    await db.exec(`reset role; set role anon;`);
    await assert.rejects(db.exec('select * from public.resources'), /permission denied/i);
    await assert.rejects(create('lead',leadKey,{...lead,contact_route:'+919000000000'}), {code:'42501'});

    const adminSession = '92000000-0000-0000-0000-000000000001';
    await db.exec(`reset role;
      select private.provision_pilot_super_admin('${o1}','${u2}','Synthetic administrator','91000000-0000-0000-0000-000000000002');
      insert into auth.sessions(id,user_id,aal) values ('${adminSession}','${u2}','aal1');
      set role authenticated;
      select set_config('request.jwt.claim.sub','${u2}',false);
      select set_config('request.jwt.claims','{"aal":"aal1","session_id":"${adminSession}"}',false);`);
    const fieldWrite = (kind, action, key, data) => db.query(
      'select public.run_sales_field($1,$2,$3,$4,$5) as record', [o1,kind,action,key,data],
    ).then(result => result.rows[0].record);
    const product = { product_code:'SYN-1', product_name:'Synthetic model', product_category:'Testing', model_number:'Fixture' };
    const saveProduct = (key,data) => db.query('select public.product_command($1,$2,$3,$4) as result',[o1,'save_product',key,data])
      .then(result=>result.rows[0].result);
    const productKey = '94000000-0000-0000-0000-000000000001';
    await assert.rejects(fieldWrite('product','create',productKey,product),{code:'42501'});
    const savedProduct = await saveProduct(productKey,product);
    assert.deepEqual(await saveProduct(productKey,product),savedProduct);
    await assert.rejects(saveProduct(productKey,{...product,product_name:'Different'}),{code:'PT409'});
    await assert.rejects(saveProduct('94000000-0000-0000-0000-000000000002',product),{code:'PT409'});
    await saveProduct('94000000-0000-0000-0000-000000000003',{...product,...savedProduct,version:1,product_name:'Updated synthetic model'});
    await assert.rejects(saveProduct('94000000-0000-0000-0000-000000000004',{...product,...savedProduct,version:1}),{code:'PT409'});
    const fetched = await db.query("select public.read_sales_field($1,'product') as data",[o1]);
    assert.equal(fetched.rows[0].data.rows[0].title,'Updated synthetic model');
    await assert.rejects(db.query("select public.read_sales_field($1,'product')",[o2]), {code:'42501'});
    const fieldAction = (kind,action,data,key=crypto.randomUUID(),org=o1) => db.query(
      'select public.field_command($1,$2,$3,$4,$5) as record',[org,kind,action,key,data]).then(result=>result.rows[0].record);
    const fieldRead = (kind,query={},org=o1) => db.query(
      'select public.field_workspace($1,$2,$3) as record',[org,kind,query]).then(result=>result.rows[0].record);
    const attendance = {work_mode:'Field Work',exception:'Synthetic GPS exception'};
    await assert.rejects(fieldWrite('attendance_session','create',crypto.randomUUID(),attendance),{code:'22023'});
    await assert.rejects(fieldAction('attendance_session','start',{work_mode:'Field Work'}),/exception reason/i);
    const punchKey=crypto.randomUUID();
    const punch=await fieldAction('attendance_session','start',attendance,punchKey);
    assert.deepEqual(await fieldAction('attendance_session','start',attendance,punchKey),punch);
    await assert.rejects(fieldAction('attendance_session','start',attendance),{code:'PT409'});
    await fieldAction('attendance_session','finish',{...punch,version:1,gps:{lat:19.1,lon:72.8,accuracy:12,captured_at:new Date().toISOString()}});
    const attendanceLog=await fieldRead('attendance_session');
    const row=attendanceLog.rows[0];
    assert.ok(attendanceLog.attendance_staff.some(person=>person.id===attendanceLog.actor));
    assert.equal(typeof attendanceLog.attendance_pending_corrections,'number');
    assert.equal(typeof row.details.duration_minutes,'number');
    assert.equal(row.status,'Pending Review');
    assert.equal(row.details.start_evidence.verdict,'Location Exception');
    assert.equal(row.details.end_evidence.accuracy_meters,12);
    assert.equal(row.details.end_evidence.raw,undefined);
    assert.equal((await db.query("select public.read_sales_field($1,'attendance_session') as data",[o1]))
      .rows[0].data.rows[0].details.end_evidence.raw,undefined);
    const gpsRecord = (record,org=o1) => db.query(
      'select public.field_record_gps($1,$2) as points',[org,record]).then(result=>result.rows[0].points);
    assert.deepEqual(await gpsRecord(punch.id),[{event:'end',latitude:19.1,longitude:72.8,gps_accuracy_meters:12}]);
    assert.deepEqual(await gpsRecord(punch.id,o2),[]);
    const workspaceAccess=(await db.query('select public.workspace_access($1) as data',[o1])).rows[0].data;
    assert.ok(workspaceAccess.is_active);
    assert.equal(typeof workspaceAccess.can_view_tender_financials,'boolean');
    await assert.rejects(db.query('select private.expire_employee_gps()'),{code:'42501'});
    await assert.rejects(db.query('select * from private.employee_gps_evidence'),{code:'42501'});
    await db.exec('reset role');
    const storedGps=await db.query(`select count(*)::int as count,
      bool_and(g.expires_at=r.ended_at+interval '2160 hours') as expires_on_time,
      bool_and(r.details#>'{end_evidence,raw}' is null) as summary_has_no_raw
      from private.employee_gps_evidence g join private.sales_field_records r
      on (r.organization_id,r.id)=(g.organization_id,g.record_id) where g.record_id=$1`,[punch.id]);
    assert.deepEqual(storedGps.rows[0],{count:1,expires_on_time:true,summary_has_no_raw:true});
    assert.equal((await db.query('select private.expire_employee_gps() as count')).rows[0].count,0);
    await db.query('update private.employee_gps_evidence set expires_at=now() where record_id=$1',[punch.id]);
    assert.equal((await db.query('select private.expire_employee_gps() as count')).rows[0].count,1);
    await db.exec('set role authenticated');
    assert.deepEqual(await gpsRecord(punch.id),[]);
    assert.equal((await fieldRead('attendance_session')).rows[0].details.end_evidence.accuracy_meters,12);
    await assert.rejects(fieldRead('attendance_session',{},o2),{code:'42501'});
    const settings=await fieldRead('settings');
    assert.equal(settings.radius,500);
    await fieldAction('settings','save',{...settings,radius:600});
    assert.equal((await fieldRead('settings')).radius,600);
    await assert.rejects(fieldAction('settings','save',settings),{code:'PT409'});
    const leadRead = (query={},id=null,org=o1) => db.query('select public.read_lead_management($1,$2,$3) as result',[org,query,id])
      .then(result => result.rows[0].result);
    const leadCommand = (action,input,key=crypto.randomUUID()) =>
      db.query('select public.command_lead_management($1,$2,$3,$4) as result',[o1,action,key,input]).then(result => result.rows[0].result);
    await assert.rejects(leadRead({},null,o2),{code:'42501'});
    const workspace = await leadRead();
    assert.deepEqual(workspace.catalog.filter(entry=>['qr_code_scan','phone_contacts'].includes(entry.code))
      .map(({code,label,active})=>({code,label,active})),[
      {code:'qr_code_scan',label:'QR Code Scan',active:true},{code:'phone_contacts',label:'Phone Contacts',active:true},
    ]);
    assert.equal(workspace.catalog.filter(entry => entry.kind==='stage').length,16);
    const {leadPayload,applyLeadImportOptions}=await import('../../apps/web/src/leadSheet.ts');
    const cells={prospect_name:'Synthetic spreadsheet clinic',received_at:'2026-01-01',contact:'Synthetic contact',
      mobile:'9000001223',email:'sheet@example.invalid',department:'NICU',product_model:'Sheet unit',quantity:'3',budget:'24000'};
    const imported=await leadCommand('create',leadPayload(name=>cells[name]||null,['csv']));
    const readBack=await leadRead({},imported.id);
    assert.equal(readBack.data.department,'NICU');
    assert.equal(readBack.data.email,cells.email);
    assert.equal(Number(readBack.products[0].quantity),3);
    assert.equal(readBack.data.sales_stage,'new');
    const createInput = { fields:{ customer:'Synthetic lead workflow',source:'indiamart',contact:'Synthetic buyer',
      external_reference:'INQUIRY-001',mobile:'+91 90000 00001',email:'Pilot@Example.invalid',stage:'demo_requested',
      department:'NICU',website:'https://example.invalid',hospital_address:'1 Synthetic Road',pincode:'400001',
      requirements:'Synthetic equipment',priority:'Hot',next_action:'Confirm demo',value:'4500.25',received_at:'2025-01-01T00:00:00Z' },
      products:[{category:'Test',model:'Synthetic warmer',quantity:'1',estimated_unit_price:'2500.25'},
        {category:'Test',model:'Synthetic monitor',quantity:'2',estimated_unit_price:'1000.00'}] };
    const newLeadKey = crypto.randomUUID();
    const created = await leadCommand('create',createInput,newLeadKey);
    assert.match(created.number,/^LD-\d{4}-\d+$/);
    assert.deepEqual(await leadCommand('create',createInput,newLeadKey),created);
    await assert.rejects(leadCommand('create',createInput),{code:'23505'});
    let record = await leadRead({},created.id);
    assert.equal(record.data.department,'NICU');
    assert.equal(record.data.website,'https://example.invalid');
    assert.equal(record.data.pincode,'400001');
    assert.equal(record.products.length,2);
    assert.deepEqual((await leadRead({search:'Synthetic monitor'})).rows[0].equipment,
      [{model:'Synthetic warmer',quantity:1},{model:'Synthetic monitor',quantity:2}]);
    assert.equal(record.data.sales_stage,'demo_requested');
    assert.equal(record.data.mobile,'+919000000001');
    assert.equal((await leadRead({view:'escalated',search:'Synthetic lead workflow'})).total,1);
    await assert.rejects(leadCommand('stage',{id:created.id,version:1,stage:'lost'}),{code:'22023'});
    const lost = await leadCommand('stage',{id:created.id,version:1,stage:'lost',loss_reason:'price',competitor:'Synthetic supplier'});
    await assert.rejects(leadCommand('stage',{id:created.id,version:2,stage:'quote_requested'}),{code:'22023'});
    const reopened = await leadCommand('reopen',{id:created.id,version:lost.version,stage:'quote_requested',reason:'Customer resumed project'});
    const activity = await leadCommand('activity',{id:created.id,version:reopened.version,kind:'Call',summary:'Synthetic conversation'});
    assert.equal((await leadRead({view:'escalated',search:'Synthetic lead workflow'})).total,0);
    const copy = await leadCommand('create',{fields:{...createInput.fields,external_reference:'INQUIRY-002',routing:'unassigned'},products:[]});
    record = await leadRead({},created.id);
    assert.equal(record.duplicates[0].id,copy.id);
    const merged = await leadCommand('merge',{id:created.id,version:activity.version,other_id:copy.id,other_version:copy.version,reason:'Same original inquiry'});
    assert.equal(merged.version,activity.version+1);
    record = await leadRead({},created.id);
    assert.equal(record.inquiries[0].external_reference,'INQUIRY-002');
    assert.ok(record.timeline.some(event => event.kind==='Call'));
    assert.ok(record.timeline.some(event => event.kind==='Merge'));
    await assert.rejects(leadRead({},copy.id),{code:'PT404'});
    const exported = await leadCommand('export',{query:{search:'Synthetic lead workflow'},format:'csv'});
    assert.equal(exported.total,1);
    await leadCommand('settings',{kind:'source',code:'indiamart',label:'IndiaMART',sort_order:10,active:false});
    await assert.rejects(leadCommand('create',{...createInput,fields:{...createInput.fields,external_reference:'INQUIRY-003'}}),{code:'22023'});
    await leadCommand('settings',{kind:'stage',code:'custom_wave',label:'Pilot stage',sort_order:15,behavior:'active',active:true});
    assert.ok((await leadRead()).catalog.some(entry => entry.code==='custom_wave'));
    const convertedLead = await leadRead({},leadId);
    assert.equal(convertedLead.data.lifecycle,'Converted');
    const continued = await leadCommand('stage',{id:leadId,version:convertedLead.data.row_version,stage:'negotiation'});
    const continuingLead = await leadRead({},leadId);
    assert.equal(continuingLead.data.row_version,continued.version);
    assert.equal(continuingLead.data.sales_stage,'negotiation');
    assert.equal(continuingLead.data.lifecycle,'Converted','linked opportunities stay intact as the lead advances');
    await leadCommand('settings',{kind:'territory_create',label:'Synthetic Northeast'});
    assert.ok((await leadRead()).territories.some(item=>item.name==='Synthetic Northeast'));
    const territoryFixture = '95000000-0000-0000-0000-000000000001';
    const salespersonRole = '95000000-0000-0000-0000-000000000002';
    await db.exec(`reset role;
      insert into private.territories(id,organization_id,name) values ('${territoryFixture}','${o1}','Synthetic lead territory');
      insert into private.territory_memberships values ('${o1}','${m3}','${territoryFixture}');
      insert into public.roles(id,organization_id,code,name) values ('${salespersonRole}','${o1}','lead_test_rep','Synthetic salesperson');
      insert into public.role_permissions values ('${o1}','${salespersonRole}','lead.read');
      insert into public.member_roles(organization_id,membership_id,role_id,effective_from)
        values ('${o1}','${m3}','${salespersonRole}',now());
      set role authenticated;`);
    await leadCommand('settings',{kind:'territory',territory:territoryFixture,member:m3});
    const routed = await leadCommand('create',{fields:{customer:'Synthetic routed lead',source:'website',
      missing_contact_reason:'Telephone pending',territory:territoryFixture,routing:'territory'}});
    assert.equal((await leadRead({},routed.id)).owner,m3);
    assert.ok((await leadRead()).territories.some(t=>t.owner===m3));
    const allocated = await leadCommand('create',{fields:{customer:'Synthetic allocated lead',source:'website',missing_contact_reason:'Telephone pending',routing:'unassigned'}});
    await assert.rejects(leadCommand('assign',{rows:[{id:routed.id,version:0},{id:allocated.id,version:allocated.version}],member:m3,reason:'Synthetic reassignment'}),{code:'PT409'});
    assert.equal((await leadRead({},allocated.id)).owner,null,'bulk assignments are atomic');
    await leadCommand('assign',{rows:[{id:allocated.id,version:allocated.version}],member:m3,reason:'Synthetic reassignment'});
    await db.exec(`select set_config('request.jwt.claim.sub','${u3}',false);`);
    const personal = await leadRead({view:'mine'});
    assert.equal(personal.total,2);
    assert.equal(personal.notifications.length,2);
    assert.ok((await leadCommand('read_notice',{id:personal.notifications[0].id})).saved);
    assert.equal((await leadRead({view:'mine'})).notifications.filter(n=>n.read_at).length,1);
    await assert.rejects(leadRead({},created.id),{code:'PT404'});
    await assert.rejects(leadCommand('export',{query:{},format:'csv'}),{code:'42501'});
    await assert.rejects(leadCommand('activity',{id:routed.id,version:routed.version,kind:'Call',summary:'Read-only user'}),{code:'PT404'});
    await db.exec(`select set_config('request.jwt.claim.sub','${u2}',false);`);
    const batchPayload = leadPayload(name => ({
      ...cells, prospect_name:'Synthetic qualified import', external_reference:'SYN-QUALIFIED-IMPORT',
    })[name] || null, ['csv']);
    const qualifiedStage = {code:'qualified',behavior:'qualified'};
    assert.throws(() => applyLeadImportOptions(batchPayload,m3,qualifiedStage), /next action or follow-up/);
    const qualifiedImport = applyLeadImportOptions({
      ...batchPayload, fields:{...batchPayload.fields,next_action:'Confirm requirements'},
    },m3,qualifiedStage);
    await assert.rejects(leadCommand('create',{
      ...qualifiedImport, fields:{...qualifiedImport.fields,owner:m2},
    }),{code:'22023'});
    const qualifiedKey = crypto.randomUUID();
    const qualifiedLead = await leadCommand('create',qualifiedImport,qualifiedKey);
    assert.deepEqual(await leadCommand('create',qualifiedImport,qualifiedKey),qualifiedLead);
    const qualifiedReadBack = await leadRead({},qualifiedLead.id);
    assert.equal(qualifiedReadBack.data.sales_stage,'qualified');
    assert.equal(qualifiedReadBack.owner,m3);
    assert.equal(qualifiedReadBack.data.next_action,'Confirm requirements');
    assert.ok(qualifiedReadBack.timeline.some(event => event.kind==='Assignment'));
    const importCatalog = (await leadRead()).catalog.filter(item=>item.kind==='stage'&&item.active);
    assert.ok(importCatalog.some(item=>item.code==='custom_wave'));
    for (const stage of importCatalog) {
      const input = applyLeadImportOptions({
        ...batchPayload,
        fields:{...batchPayload.fields,external_reference:'SYN-IMPORT-'+stage.code,next_action:'Review imported requirement'},
      },m3,stage,'price','Historical closure');
      const saved = await leadCommand('create',input);
      const fetched = await leadRead({},saved.id);
      assert.equal(fetched.data.sales_stage,stage.code);
      assert.equal(fetched.owner,m3);
      if (stage.behavior==='lost') assert.equal(fetched.data.loss_reason,'price');
      if (stage.behavior==='closed') assert.match(fetched.data.description,/Historical closure/);
    }
    assert.throws(()=>applyLeadImportOptions(batchPayload,m3,{code:'lost',behavior:'lost'}),/lost lead reason/);
    assert.throws(()=>applyLeadImportOptions(batchPayload,m3,{code:'not_qualified',behavior:'closed'}),/closure reason/);
    const customerRead=(query={},id=null,org=o1)=>db.query(
      'select public.read_customer_master($1,$2,$3) as result',[org,query,id]).then(result=>result.rows[0].result);
    const customerWrite=(action,input,key=crypto.randomUUID())=>db.query(
      'select public.command_customer_master($1,$2,$3,$4) as result',[o1,action,key,input]).then(result=>result.rows[0].result);
    const westProfile={name:'Synthetic Medical Centre',group:'Synthetic Group',category:'Private Hospital',status:'Active',
      address:'1 Synthetic Street',city:'Mumbai',nicu:'12',latitude:'19.075',longitude:'72.8777',zoho_id:'TEST-100',phone:'+91 22222 22222'};
    const creationKey=crypto.randomUUID();
    const west=await customerWrite('create',{fields:westProfile},creationKey);
    assert.deepEqual(await customerWrite('create',{fields:westProfile},creationKey),west);
    await assert.rejects(customerWrite('create',{fields:westProfile}),{code:'PT409'});
    await assert.rejects(customerWrite('create',{fields:{...westProfile,name:'Synthetic Zoho duplicate'}}),{code:'23505'});
    await assert.rejects(customerWrite('create',{fields:{...westProfile,longitude:'',name:'Synthetic invalid coordinates'}}),{code:'22023'});
    const east=await customerWrite('create',{fields:{...westProfile,address:'2 Synthetic Street',group:'synthetic  group',zoho_id:'TEST-101'}});
    const westDetails=await customerRead({},west.id);
    assert.match(westDetails.number,/^CUST-\d+$/);
    assert.equal(westDetails.details.nicu,'12');
    assert.equal(westDetails.details.phone,'+912222222222');
    assert.equal(westDetails.branches[0].id,east.id);
    await assert.rejects(customerRead({},west.id,o2),{code:'42501'});
    await customerWrite('department',{id:west.id,version:westDetails.version,fields:{name:'NICU'}});
    await assert.rejects(customerWrite('edit',{id:west.id,version:westDetails.version,fields:westProfile}),{code:'PT409'});
    const contactBody={fields:{name:'Synthetic Clinical Contact',account:west.id,designation:'Neonatologist',
      phone:'+91 90000 00001',whatsapp:'+91 90000 00002',email:'clinic@example.invalid',decision_role:'Technical Evaluator'},
      links:[{account:west.id,department:'nicu'},{account:east.id}]};
    await assert.rejects(customerWrite('contact_create',{...contactBody,links:[{account:west.id,department:'missing'}]}),{code:'22023'});
    const linked=await customerWrite('contact_create',contactBody);
    assert.equal((await customerRead({},west.id)).contacts[0].id,linked.id);
    assert.equal((await customerRead({},east.id)).contacts[0].id,linked.id);
    const person=await customerRead({kind:'contacts'},linked.id);
    assert.equal(person.accounts.length,2);
    assert.equal(person.accounts.find(a=>a.primary).department,'NICU');
    assert.equal(person.details.whatsapp,'+919000000002');
    const matching=await db.query('select public.find_card_matches($1,$2,$3,$4,$5) as result',
      [o1,'Synthetic Medical Centre','09000000001','','clinic@example.invalid']);
    assert.ok(matching.rows[0].result.customers.some(item=>item.id===west.id&&item.can_link));
    assert.deepEqual(matching.rows[0].result.contacts.map(item=>item.id),[linked.id]);
    await assert.rejects(db.query('select public.find_card_matches($1,$2,$3,$4,$5)',
      [o2,'Synthetic Medical Centre','','','clinic@example.invalid']),{code:'42501'});
    const uploadKey=crypto.randomUUID();
    const cardKey=crypto.randomUUID();
    const cardInput={upload_key:uploadKey,front:'jpg',back:'png',fields:{
      source:'visiting_card',customer:'Synthetic Visiting Card',account:west.id,linked_contact_id:linked.id,
      email:'clinic@example.invalid',salutation:'Dr.',department:'NICU',pincode:'400001'}};
    const createCard=(input,key=cardKey)=>db.query('select public.create_card_lead($1,$2,$3) as result',[o1,key,input])
      .then(result=>result.rows[0].result);
    const readCards=(org,lead)=>db.query('select public.read_lead_cards($1,$2) as result',[org,lead])
      .then(result=>result.rows[0].result);
    await assert.rejects(createCard(cardInput),{code:'22023'});
    await db.exec(`reset role;
      insert into storage.objects values
        ('lead-cards','${o1}/${u2}/${uploadKey}/front.jpg'),
        ('lead-cards','${o1}/${u2}/${uploadKey}/back.png');
      set role authenticated;`);
    const cardLead=await createCard(cardInput);
    assert.deepEqual(await createCard(cardInput),cardLead);
    await assert.rejects(createCard({...cardInput,fields:{...cardInput.fields,department:'ICU'}}),{code:'PT409'});
    await assert.rejects(createCard(cardInput,crypto.randomUUID()),{code:'23505'});
    const savedCards=await readCards(o1,cardLead.id);
    assert.equal(savedCards[0].details.department,'NICU');
    assert.equal(savedCards[0].contact,'Synthetic Clinical Contact');
    assert.equal(savedCards[0].has_back,true);
    assert.doesNotMatch(JSON.stringify(savedCards),/front.jpg|back.png/);
    await assert.rejects(readCards(o2,cardLead.id),{code:'PT404'});
    await db.query("select public.authorize_card_request($1,'extract')",[o1]);
    await assert.rejects(db.query("select public.authorize_card_request($1,'extract')",[o2]),{code:'42501'});
    const picker=await customerRead({kind:'contact_choices',search:'mumbai'});
    assert.ok(picker.some(account=>account.id===west.id&&account.departments.some(d=>d.key==='nicu')));
    const masterOwner=(await customerRead({},west.id)).owner;
    const scopedContactRole=crypto.randomUUID(), scopedContactSession=crypto.randomUUID();
    await db.exec(`reset role;
      insert into auth.sessions(id,user_id,aal) values ('${scopedContactSession}','${u3}','aal1');
      insert into public.roles(id,organization_id,code,name) values ('${scopedContactRole}','${o1}','customer_fixture','Synthetic account reader');
      insert into public.role_permissions(organization_id,role_id,permission_code)
      select '${o1}','${scopedContactRole}',code from public.permissions
      where code in ('account.read','contact.read','lead.read','visit.read','visit.create');
      insert into public.member_roles(organization_id,membership_id,role_id,effective_from)
        values ('${o1}','${m3}','${scopedContactRole}',now());
      insert into private.crm_record_shares(organization_id,resource_id,resource_type,owner_membership_id,recipient_membership_id,expires_at)
        values ('${o1}','${east.id}','account','${masterOwner}','${m3}',now()+interval '1 day');
      set role authenticated;
      select set_config('request.jwt.claim.sub','${u3}',false);
      select set_config('request.jwt.claims','{"aal":"aal1","session_id":"${scopedContactSession}"}',false);`);
    await assert.rejects(customerRead({kind:'contacts'},linked.id),{code:'PT404'});
    await assert.rejects(customerWrite('assign_owners',{accounts:[east.id],owners:[m3],mode:'add'}),{code:'42501'});
    assert.equal((await db.query('select id from public.accounts where id=$1',[east.id])).rows.length,0);
    await db.exec(`select set_config('request.jwt.claim.sub','${u2}',false);
      select set_config('request.jwt.claims','{"aal":"aal1","session_id":"${adminSession}"}',false);`);
    const doctors=await customerWrite('create',{fields:{name:'Synthetic doctor',category:'Doctors',status:'Active',specialization:'Neonatology'}});
    const hospital=await customerWrite('create',{fields:{name:'Synthetic customer taxonomy hospital',category:'Hospital',status:'Active',beds:'120'}});
    const key=crypto.randomUUID(), assignment={accounts:[east.id,doctors.id],owners:[m3],mode:'add'};
    assert.deepEqual(await customerWrite('assign_owners',assignment,key),{updated:2});
    assert.deepEqual(await customerWrite('assign_owners',assignment,key),{updated:2});
    assert.equal((await customerRead({},east.id)).owners.length,2);
    await assert.rejects(customerWrite('assign_owners',{accounts:[east.id,hospital.id],owners:[m2],mode:'replace'}),{code:'22023'});
    await db.exec(`select set_config('request.jwt.claim.sub','${u3}',false);
      select set_config('request.jwt.claims','{"aal":"aal1","session_id":"${scopedContactSession}"}',false);`);
    assert.equal((await db.query('select id from public.accounts where id=$1',[east.id])).rows.length,1);
    assert.equal((await customerRead({},doctors.id)).details.specialization,'Neonatology');
    const leadAccounts=(await db.query("select public.read_lead_management($1,'{}') as data",[o1])).rows[0].data.accounts;
    assert.ok(leadAccounts.some(account=>account.id===east.id));
    assert.ok(!leadAccounts.some(account=>account.id===hospital.id));
    const visitAccounts=(await db.query("select public.visit_check_in_targets($1,'account','Synthetic') as data",[o1])).rows[0].data;
    assert.ok(visitAccounts.some(account=>account.id===east.id));
    assert.ok(!visitAccounts.some(account=>account.id===hospital.id));
    assert.equal((await db.query('select public.enterprise_customer_directory($1,$2) as listing',[o1,{category:'Doctors'}]))
      .rows[0].listing.rows[0].id,doctors.id);
    await assert.rejects(customerRead({},hospital.id),{code:'PT404'});
    await assert.rejects(customerWrite('delete',{id:doctors.id}),{code:'42501'});
    await assert.rejects(leadCommand('archive',{id:routed.id}),{code:'42501'});
    const scopedContact=await customerRead({kind:'contacts'},linked.id);
    assert.deepEqual(scopedContact.accounts.map(a=>a.id),[east.id]);
    assert.equal(scopedContact.can_edit,false);
    await assert.rejects(customerRead({},west.id),{code:'PT404'});
    await db.exec(`select set_config('request.jwt.claim.sub','${u2}',false);
      select set_config('request.jwt.claims','{"aal":"aal1","session_id":"${adminSession}"}',false);`);
    const deletionKey=crypto.randomUUID();
    const deleted=await customerWrite('delete',{id:hospital.id},deletionKey);
    assert.equal(deleted.visible,false);
    assert.deepEqual(await customerWrite('delete',{id:hospital.id},deletionKey),deleted);
    await assert.rejects(customerRead({},hospital.id),{code:'PT404'});
    assert.equal((await db.query('select id from public.accounts where id=$1',[hospital.id])).rows.length,0);
    const archiveKey=crypto.randomUUID();
    const archived=await leadCommand('archive',{id:routed.id},archiveKey);
    assert.equal(archived.id,routed.id);
    await assert.rejects(leadRead({},routed.id),{code:'PT404'});
    await customerWrite('assign_owners',{accounts:[doctors.id],owners:[m3],mode:'replace'});
    assert.equal((await customerRead({},doctors.id)).owner,m3);
    await customerWrite('contact_edit',{...contactBody,id:linked.id,version:person.version,links:[contactBody.links[0]]});
    assert.equal((await customerRead({},east.id)).contacts.length,0);
    const fileStage = () => db.query("select public.reserve_file_stage($1,$2,$3,'Synthetic card.pdf','business_document','application/pdf',100) as id",
      [o1,linked.id,crypto.randomUUID()]);
    await assert.rejects(fileStage(),{code:'42501'});
    await db.exec(`reset role;
      insert into public.role_permissions(organization_id,role_id,permission_code) select organization_id,id,'file.stage'
       from public.roles where organization_id='${o1}' and code='super_admin';
      set role authenticated;`);
    assert.ok((await fileStage()).rows[0].id);
    assert.equal((await db.query('select status from public.crm_record_files($1,$2,0)',[o1,linked.id])).rows[0].status,'Pending upload');
    await db.exec(`select set_config('request.jwt.claim.sub','${u3}',false);`);
    await assert.rejects(customerRead({},west.id),{code:'PT404'});
    await db.exec(`select set_config('request.jwt.claim.sub','${u2}',false);`);
    const consoleRead=org=>db.query('select public.read_lead_console($1) as result',[org]).then(result=>result.rows[0].result);
    await assert.rejects(consoleRead(o2),{code:'42501'});
    const summary=await consoleRead(o1);
    assert.ok(summary.active>0);
    assert.ok(summary.categories.includes('Test'));
    const metricsLead=await leadCommand('create',{fields:{customer:'Synthetic console demo',source:'government',priority:'Hot',city:'Mumbai',
      stage:'demo_requested',next_action:'Test follow-up',missing_contact_reason:'Synthetic contact pending',value:'1500000'},
      products:[{category:'Synthetic monitors',model:'Test monitor',quantity:'2'}]});
    const filtered=await leadRead({view:'hot_tenders',city:'Mumbai',product_category:'Synthetic monitors'});
    assert.equal(filtered.total,1);
    assert.equal(filtered.rows[0].id,metricsLead.id);
    assert.equal(filtered.rows[0].next_action,'Test follow-up');
    assert.equal((await leadRead({view:'needs_follow_up',search:'Synthetic console demo'})).total,0);

    for(const format of ['csv','excel']){
      const exported=await leadCommand('export',{format,query:{view:'hot_tenders',city:'Mumbai',product_category:'Synthetic monitors',
        search:'Synthetic console demo',stage:'demo_requested',owner:masterOwner}});
      assert.deepEqual(exported.rows.map(row=>row.id),filtered.rows.map(row=>row.id));
    }
    const scheduleKey=crypto.randomUUID();
    const due=new Date(Date.now()+1000*60*10).toISOString();
    const scheduleDemo=(version=metricsLead.version,key=scheduleKey)=>db.query(
      'select public.schedule_lead_demo($1,$2,$3,$4,$5,$6) as result',
      [o1,metricsLead.id,key,version,due,'Synthetic trial']).then(result=>result.rows[0].result);
    const scheduled=await scheduleDemo();
    assert.deepEqual(await scheduleDemo(),scheduled);
    await assert.rejects(scheduleDemo(metricsLead.version,crypto.randomUUID()),{code:'PT409'});
    const scheduledDetail=await leadRead({},metricsLead.id);
    assert.equal(scheduledDetail.timeline.filter(e=>e.kind==='Demo scheduled').length,1);
    assert.equal((await leadRead({search:'Synthetic console demo'})).rows[0].demo_at!==null,true);
    const dailyReport=(member,day)=>db.query('select public.field_report($1,$2,$3) as report',[o1,member,day])
      .then(result=>result.rows[0].report);
    const day=(await db.query("select (now() at time zone 'Asia/Kolkata')::date::text as day")).rows[0].day;
    const dueDay=new Date(Date.now()+8*86_400_000).toISOString().slice(0,10);
    const demoInput={title:'Synthetic return reminder',parent_id:west.id,details:{return_on:dueDay}};
    const demoKey=crypto.randomUUID();
    const demo=await fieldWrite('demo','create',demoKey,demoInput);
    assert.deepEqual(await fieldWrite('demo','create',demoKey,demoInput),demo);
    await db.exec('reset role');
    await db.query('update public.resources set owner_membership_id=$1 where (organization_id,id)=($2,$3)',[masterOwner,o1,opportunity]);
    await db.exec('set role authenticated');
    await assert.rejects(fieldWrite('financial_reference','create',crypto.randomUUID(),{
      title:'Retired invoice workspace',parent_id:opportunity,
    }),{code:'42501'});
    await db.exec('reset role');
    await db.query(`select private.field_insert($1,$2,'financial_reference',$2,$3,null,null,
      'Synthetic payment milestone','Recorded',null,null,$4)`,[o1,masterOwner,opportunity,
        {type:'Invoice',number:'FIELD-PAYMENT-1',source:'Synthetic reference',document_on:day,due_on:dueDay,amount:'250.00'}]);
    await db.exec('set role authenticated');
    const automated=(await fieldRead('task')).rows;
    assert.equal(automated.filter(item=>item.parent_id===demo.id&&item.details.task_type==='Product Demonstration').length,1);
    assert.equal(automated.filter(item=>item.parent_id===null&&item.details.task_type==='Payment Follow-up').length,1);
    const updatedPolicy=await fieldRead('settings');
    await fieldAction('settings','save',{...updatedPolicy,automation:{...updatedPolicy.automation,demo:false}});
    const quiet=await fieldWrite('demo','create',crypto.randomUUID(),{...demoInput,title:'Synthetic disabled reminder'});
    assert.equal((await fieldRead('task')).rows.some(item=>item.parent_id===quiet.id),false);
    const reportRole=crypto.randomUUID(), repSession=crypto.randomUUID();
    await db.exec(`reset role;
      insert into auth.sessions(id,user_id,aal) values ('${repSession}','${u3}','aal1');
      insert into public.roles(id,organization_id,code,name) values ('${reportRole}','${o1}','field_fixture','Synthetic field user');
      insert into public.role_permissions select '${o1}','${reportRole}',code from public.permissions
        where code in ('attendance_session.read','attendance_session.create','visit.read','visit.create','visit.update','task.read');
      insert into public.member_roles(organization_id,membership_id,role_id,effective_from)
        values ('${o1}','${m3}','${reportRole}',now());
      set role authenticated;
      select set_config('request.jwt.claim.sub','${u3}',false);
      select set_config('request.jwt.claims','{"aal":"aal1","session_id":"${repSession}"}',false);`);
    assert.deepEqual((await fieldRead('attendance_session')).rows,[]);
    assert.deepEqual((await fieldRead('attendance_session')).team,[]);
    assert.equal((await fieldRead('attendance_session')).attendance_staff,null);
    assert.equal((await fieldRead('attendance_session')).attendance_pending_corrections,null);
    await assert.rejects(fieldRead('settings'),{code:'42501'});
    await assert.rejects(dailyReport(masterOwner,day),{code:'42501'});
    await assert.rejects(db.query('select public.field_review_map($1,$2,$3)',[o1,day,masterOwner]),{code:'42501'});
    const correction=await fieldAction('attendance_session','correction',{day,status:'Work From Home',reason:'Synthetic remote shift'});
    await assert.rejects(fieldAction('attendance_session','review',{id:correction.id,status:'Approved',reason:'Self review'}),{code:'42501'});
    const temporaryVisit=await fieldAction('visit','start',{title:'Synthetic Provisional Customer',
      purpose:'New Customer Introduction',provisional:true,exception:'Synthetic indoor exception'});
    const temporary=(await fieldRead('visit')).rows.find(row=>row.id===temporaryVisit.id);
    await assert.rejects(fieldAction('visit','verify_customer',{id:temporary.account_id}),{code:'42501'});
    await fieldAction('visit','finish',{id:temporaryVisit.id,version:temporary.version,outcome:'No Decision',exception:'Synthetic checkout exception',
      gps:{lat:19.1,lon:72.8,accuracy:12,captured_at:new Date().toISOString()}});
    assert.equal((await gpsRecord(temporaryVisit.id))[0].gps_accuracy_meters,12);
    await assert.rejects(fieldAction('visit','review_location',{id:temporaryVisit.id,version:2,status:'Approved',reason:'Self review'}),{code:'42501'});
    await assert.rejects(db.query("select public.reserve_file_stage($1,$2,$3,'Synthetic visit.pdf','business_document','application/pdf',50)",
      [o1,temporaryVisit.id,crypto.randomUUID()]),{code:'42501'});
    await db.exec(`select set_config('request.jwt.claim.sub','${u2}',false);
      select set_config('request.jwt.claims','{"aal":"aal1","session_id":"${adminSession}"}',false);`);
    const beforeVerify=await customerRead({},temporary.account_id);
    await fieldAction('visit','verify_customer',{id:temporary.account_id});
    const verified=await customerRead({},temporary.account_id);
    assert.equal(verified.details.is_provisional,'false');
    assert.equal(verified.version,beforeVerify.version+1);
    await fieldAction('visit','review_location',{id:temporaryVisit.id,version:2,status:'Approved',reason:'Synthetic review confirmed'});
    assert.equal((await fieldRead('visit')).rows.find(item=>item.id===temporaryVisit.id).details.location_review.reason,'Synthetic review confirmed');
    const adminVisit=await fieldAction('visit','start',{title:'Synthetic visit for attachments',purpose:'Other',
      account:west.id,gps:{lat:19.075,lon:72.8777,accuracy:14,captured_at:new Date().toISOString()}});
    const accountEvidence=(await fieldRead('visit')).rows.find(row=>row.id===adminVisit.id).details.start_evidence;
    assert.equal(accountEvidence.verdict,'GPS captured');
    assert.equal(accountEvidence.distance_meters,null);
    assert.ok((await db.query("select public.reserve_file_stage($1,$2,$3,'Synthetic visit.pdf','business_document','application/pdf',50) as id",
      [o1,adminVisit.id,crypto.randomUUID()])).rows[0].id);
    assert.equal((await db.query('select status from public.crm_record_files($1,$2,0)',[o1,adminVisit.id])).rows[0].status,'Pending upload');
    await assert.rejects(fieldAction('visit','finish',{id:adminVisit.id,version:1}),{code:'22023'});
    const relatedLeads=[];
    for(const name of ['Synthetic visit inquiry A','Synthetic visit inquiry B']){
      relatedLeads.push(await leadCommand('create',{fields:{customer:name,account:west.id,source:'hospital_visit',
        routing:'self',missing_contact_reason:'Synthetic contact details pending'}}));
    }
    const visitVersion=(await fieldRead('visit')).rows.find(row=>row.id===adminVisit.id).version;
    const visitReport=await fieldAction('visit','finish',{id:adminVisit.id,version:visitVersion,
      outcome:'Demo Requested',exception:'Synthetic checkout exception',leads:relatedLeads.map(lead=>lead.id),
      new_lead:true,next_action:'Send demonstration details',follow_up:new Date(Date.now()+86_400_000).toISOString()});
    assert.ok(visitReport.lead?.id);
    const linkedVisit=(await fieldRead('visit')).rows.find(row=>row.id===adminVisit.id);
    const outcomeOnlyVisit=await fieldAction('visit','start',{account:doctors.id,title:'Synthetic unregistered location',purpose:'Other',
      gps:{lat:12.9,lon:77.5,accuracy:16,captured_at:new Date().toISOString()}});
    await fieldAction('visit','finish',{id:outcomeOnlyVisit.id,version:1,outcome:'No Decision'});
    const outcomeOnly=(await fieldRead('visit')).rows.find(item=>item.id===outcomeOnlyVisit.id);
    assert.ok(outcomeOnly.ended_at);
    assert.equal(outcomeOnly.details.start_evidence.verdict,'GPS captured');
    assert.equal(outcomeOnly.details.end_evidence.verdict,'Location Exception');
    assert.deepEqual(new Set(linkedVisit.lead_ids),new Set([...relatedLeads.map(lead=>lead.id),visitReport.lead.id]));
    assert.equal((await fieldRead('task')).rows.filter(row=>row.parent_id===adminVisit.id&&row.title==='Send demonstration details').length,1);
    await fieldAction('attendance_session','review',{id:correction.id,status:'Approved',reason:'Checked with the supervisor'});
    assert.equal((await fieldRead('attendance_session')).corrections.find(entry=>entry.id===correction.id).status,'Approved');
    await fieldAction('visit','acknowledge',{owner:m3,day,reason:'Synthetic manager feedback'});
    assert.equal((await dailyReport(m3,day)).review.feedback,'Synthetic manager feedback');
    const outreach=(await fieldRead('task',{lead:metricsLead.id})).rows.filter(entry=>entry.details.task_type==='Customer Call');
    assert.equal(outreach.length,1);
    const firstFollowup=await leadCommand('stage',{id:metricsLead.id,version:scheduled.version,stage:'demo_requested',
      next_action:'Confirm device trial',follow_up:new Date(Date.now()+86_400_000).toISOString()});
    const changedFollowup={id:metricsLead.id,version:firstFollowup.version,stage:'demo_requested',
      next_action:'Confirm device trial',follow_up:new Date(Date.now()+2*86_400_000).toISOString()};
    await assert.rejects(leadCommand('stage',changedFollowup),/reschedule reason/i);
    const rescheduled=await leadCommand('stage',{...changedFollowup,reschedule_reason:'Hospital requested a later call'});
    assert.ok((await leadRead({},metricsLead.id)).timeline.some(entry=>entry.details?.summary==='Hospital requested a later call'));
    await leadCommand('stage',{id:metricsLead.id,version:rescheduled.version,stage:'demo_requested',
      next_action:'Collect demo feedback',follow_up:new Date(Date.now()-60_000).toISOString(),reschedule_reason:'Synthetic test adjustment'});
    const followUpQueue=await leadRead({view:'needs_follow_up',search:'Synthetic console demo'});
    assert.equal(followUpQueue.rows[0]?.id,metricsLead.id);
    assert.equal(followUpQueue.rows[0]?.next_action,'Collect demo feedback');
    const qrLead=await leadCommand('create',{fields:{customer:'Synthetic QR prospect',source:'qr_code_scan',
      mobile:'+919000000002',routing:'self'}});
    const phoneLead=await leadCommand('create',{fields:{customer:'Synthetic phone prospect',source:'phone_contacts',
      email:'contact@example.invalid',value:'450000',routing:'self'}});
    assert.equal((await leadRead({},phoneLead.id)).data.source_key,'phone_contacts');
    const checkInTargets = (mode, search, org=o1) => db.query(
      'select public.visit_check_in_targets($1,$2,$3) as options',[org,mode,search]
    ).then(result=>result.rows[0].options);
    const activeTargets=await checkInTargets('lead','9000000002');
    assert.deepEqual(activeTargets.map(item=>item.id),[qrLead.id]);
    assert.equal(activeTargets[0].account_id,null);
    assert.equal(activeTargets[0].mobile,undefined);
    const customersByPhone=await checkInTargets('account','(22222) 22222');
    assert.deepEqual(new Set(customersByPhone.map(item=>item.id)),new Set([west.id,east.id]));
    assert.ok(customersByPhone.every(item=>item.phone===undefined));
    assert.ok(customersByPhone.find(item=>item.id===west.id).last_visit);
    assert.equal(customersByPhone.find(item=>item.id===west.id).lat,19.075);
    assert.ok((await db.query("select public.field_reference_data($1,'visit',$2,'') as refs",[o1,west.id]))
      .rows[0].refs.contacts.some(item=>item.role==='Neonatologist'));
    await assert.rejects(checkInTargets('account','',o2),{code:'42501'});
    assert.equal((await checkInTargets('plan_lead','9000000002'))[0].id,qrLead.id);
    const scheduleTimes={starts_at:day+'T10:00:00+05:30',ends_at:day+'T10:45:00+05:30'};
    const plannedInput={...scheduleTimes,related:phoneLead.id,provisional:true,title:'Ignored client title',
      purpose:'Lead Follow-up',priority:'High',provisional_city:'Synthetic City',provisional_contact:'Synthetic Contact'};
    await assert.rejects(fieldAction('visit_plan','create',{...plannedInput,provisional_city:'x'.repeat(121)}),/provisional hospital details/i);
    await assert.rejects(fieldAction('visit_plan','create',{...plannedInput,related:relatedLeads[0].id}),/choose a lead/i);
    const planKey=crypto.randomUUID();
    const planned=await fieldAction('visit_plan','create',plannedInput,planKey);
    assert.deepEqual(await fieldAction('visit_plan','create',plannedInput,planKey),planned);
    const planRow=(await fieldRead('visit_plan',{from:day,through:day})).rows.find(row=>row.id===planned.id);
    const plannedExpense=(await db.query("select public.run_expense_command($1,'log_expense',$2,$3) as entry",
      [o1,crypto.randomUUID(),{title:'Scheduled trip',lines:[{category:'TAXI',amount:'100',service_on:day,
        purpose:'Lead Follow-up',related:[planned.id,phoneLead.id]}]}])).rows[0].entry;
    const expenses=(await db.query("select public.read_expense_workspace($1) as data",[o1])).rows[0].data;
    const expenseLabels=expenses.records.find(entry=>entry.id===plannedExpense.id).related_labels;
    assert.ok(expenseLabels[planned.id]);
    assert.equal(expenseLabels[phoneLead.id],'Synthetic phone prospect');
    assert.equal(planRow.account_name,'Synthetic phone prospect');
    assert.equal(planRow.account_city,'Synthetic City');
    assert.equal(planRow.details.provisional_contact,'Synthetic Contact');
    assert.equal(Date.parse(planRow.ended_at)-Date.parse(planRow.planned_at),45*60*1000);
    const plannedCheckIn=await fieldAction('visit','start',{plan:planned.id,exception:'Synthetic indoor visit'});
    const checkedInRow=(await fieldRead('visit')).rows.find(row=>row.id===plannedCheckIn.id);
    assert.equal(checkedInRow.account_id,planRow.account_id);
    assert.deepEqual(checkedInRow.lead_ids,[phoneLead.id]);
    assert.equal(checkedInRow.details.provisional_contact,'Synthetic Contact');
    assert.equal(checkedInRow.visit_lead_title,'Synthetic phone prospect');
    assert.equal(Number(checkedInRow.visit_lead_value),450000);
    await fieldAction('visit','finish',{id:plannedCheckIn.id,version:checkedInRow.version,outcome:'No Decision',
      exception:'Synthetic checkout'});
    const taskReferences=await db.query("select public.field_reference_data($1,'task',null,$2) as refs",[o1,'Synthetic phone prospect']);
    assert.ok(taskReferences.rows[0].refs.related.some(item=>item.id===phoneLead.id&&item.kind==='lead'));
    const linkedTask=await fieldAction('task','create',{related:phoneLead.id,title:'Synthetic linked task',
      starts_at:scheduleTimes.starts_at,task_type:'Send Quotation',priority:'Medium'});
    const taskRow=(await fieldRead('task')).rows.find(row=>row.id===linkedTask.id);
    assert.equal(taskRow.related_kind,'lead');
    assert.match(taskRow.related_name,/Synthetic phone prospect/);
    await db.exec(`select set_config('request.jwt.claim.sub','${u3}',false);
      select set_config('request.jwt.claims','{"aal":"aal1","session_id":"${repSession}"}',false);`);
    await assert.rejects(checkInTargets('plan_lead','Synthetic phone prospect'),{code:'42501'});
    assert.equal((await fieldRead('task')).rows.some(row=>row.id===linkedTask.id),false);
    await db.exec(`select set_config('request.jwt.claim.sub','${u2}',false);
      select set_config('request.jwt.claims','{"aal":"aal1","session_id":"${adminSession}"}',false);`);
    const qrVisit={related:qrLead.id,provisional:true,title:'Untrusted client name',purpose:'Lead Follow-up',
      exception:'Synthetic GPS exception'};
    const qrKey=crypto.randomUUID();
    await assert.rejects(fieldAction('visit','start',{...qrVisit,related:relatedLeads[0].id}),/choose a lead/i);
    await assert.rejects(fieldAction('visit','start',{...qrVisit,related:crypto.randomUUID()}),/choose a lead/i);
    const firstQrVisit=await fieldAction('visit','start',qrVisit,qrKey);
    assert.deepEqual(await fieldAction('visit','start',qrVisit,qrKey),firstQrVisit);
    const qrVisitRow=(await fieldRead('visit')).rows.find(row=>row.id===firstQrVisit.id);
    assert.equal(qrVisitRow.account_name,'Synthetic QR prospect');
    assert.deepEqual(qrVisitRow.lead_ids,[qrLead.id]);
    assert.equal((await leadRead({},qrLead.id)).data.account_id,null);
    await fieldAction('visit','finish',{id:firstQrVisit.id,version:qrVisitRow.version,outcome:'No Decision',exception:'Synthetic checkout exception'});
    const nextQrVisit=await fieldAction('visit','start',qrVisit);
    assert.equal((await fieldRead('visit')).rows.find(row=>row.id===nextQrVisit.id).account_id,qrVisitRow.account_id);
    const contactPlan=await fieldAction('visit_plan','create',{...scheduleTimes,account:west.id,contact:linked.id,
      title:'Synthetic contact plan',purpose:'Product Demonstration'});
    const contactPlanRow=(await fieldRead('visit_plan',{from:day,through:day})).rows.find(row=>row.id===contactPlan.id);
    assert.equal(contactPlanRow.contact_name,'Synthetic Clinical Contact');
    assert.equal(contactPlanRow.contact_role,'Neonatologist');
    await db.exec('reset role');
    await db.query(`select private.field_insert($1,$2,'visit',$2,null,$3,null,'Synthetic legacy visit','Completed',now(),now(),$4)`,
      [o1,masterOwner,west.id,{contact:'Legacy freetext contact',completion:{meeting_contacts:'Synthetic historical contact'}}]);
    await db.exec('set role authenticated');
    const legacyVisit=(await fieldRead('visit')).rows.find(row=>row.title==='Synthetic legacy visit');
    assert.equal(legacyVisit.contact_name,null);
    assert.equal(legacyVisit.details.completion.meeting_contacts,'Synthetic historical contact');
    const readPolicy = organization => db.query('select public.read_operating_policy_settings($1) as settings', [organization]);
    assert.equal((await readPolicy(o1)).rows[0].settings.expense, null, 'a live email/password session can read admin settings');
    await assert.rejects(readPolicy(o2), {code:'42501'});

    const scopeChange = (action, subject, target, key=crypto.randomUUID()) => db.query(
      'select public.change_staff_scope($1,$2,$3,$4,$5) as member', [o1,action,subject,target,key]);
    const reportingCapability = async () => (await db.query('select public.workspace_user_directory($1) as staff',[o1]))
      .rows[0].staff.find(member=>member.self).can_manage_reporting_lines;
    assert.equal(await reportingCapability(),false);
    await assert.rejects(scopeChange('set_manager',m1,m3),{code:'42501'});
    const reportingRole=crypto.randomUUID(), managerRole=crypto.randomUUID();
    await db.exec(`reset role;
      insert into public.roles(id,organization_id,code,name) values
        ('${reportingRole}','${o1}','reporting_line_admin','Synthetic reporting administrator'),
        ('${managerRole}','${o1}','workspace_manager_reporting_fixture','Synthetic manager');
      insert into public.role_permissions values ('${o1}','${reportingRole}','staff.reporting.manage');
      insert into public.member_roles(organization_id,membership_id,role_id,effective_from) values
        ('${o1}','${masterOwner}','${reportingRole}',now()),('${o1}','${m3}','${reportingRole}',now()),
        ('${o1}','${m3}','${managerRole}',now());
      set role authenticated;`);
    assert.equal(await reportingCapability(),true);
    await assert.rejects(scopeChange('set_manager',masterOwner,m3),{code:'42501'});
    await assert.rejects(scopeChange('set_manager',m1,masterOwner),{code:'42501'});
    await assert.rejects(scopeChange('set_manager',m1,m3),{code:'42501'},'inactive employees cannot be assigned a manager');
    await db.exec(`reset role; update public.memberships set status='Active' where id='${m1}'; set role authenticated;`);
    await assert.rejects(scopeChange('set_manager',m1,m2),{code:'42501'});
    await assert.rejects(scopeChange('set_manager',m3,m1),{code:'22023'});
    for(const action of ['grant_territory','revoke_territory','set_record_territory']) {
      await assert.rejects(scopeChange(action,action==='set_record_territory'?east.id:m1,territoryFixture),{code:'42501'});
    }
    const reportingKey=crypto.randomUUID();
    assert.equal((await scopeChange('set_manager',m1,m3,reportingKey)).rows[0].member,m1);
    assert.equal((await scopeChange('set_manager',m1,m3,reportingKey)).rows[0].member,m1);
    await assert.rejects(scopeChange('set_manager',m1,null,reportingKey),{code:'PT409'});
    await db.exec(`select set_config('request.jwt.claim.sub','${u3}',false);
      select set_config('request.jwt.claims','{"aal":"aal1","session_id":"${repSession}"}',false);`);
    await assert.rejects(scopeChange('set_manager',m1,null),{code:'42501'},'the designation also requires an Admin role');
    await db.exec(`reset role;
      insert into public.member_roles(organization_id,membership_id,role_id,effective_from)
        values ('${o1}','${m1}','${managerRole}',now());
      set role authenticated;
      select set_config('request.jwt.claim.sub','${u2}',false);
      select set_config('request.jwt.claims','{"aal":"aal1","session_id":"${adminSession}"}',false);`);
    await assert.rejects(scopeChange('set_manager',m3,m1),{code:'PT409'});
    assert.equal((await scopeChange('set_manager',m1,null)).rows[0].member,m1);
    await db.exec('reset role');
    assert.equal((await db.query("select count(*) as total from private.audit_events where request_id=$1 and action='staff.scope.set_manager'",[reportingKey])).rows[0].total,1);
    await db.exec(`update auth.sessions set not_after=now() - interval '1 day' where id='${adminSession}'; set role authenticated;`);
    assert.equal(await reportingCapability(),false);
    await assert.rejects(scopeChange('set_manager',m1,m3,reportingKey),{code:'42501'});
    await assert.rejects(readPolicy(o1), {code:'42501'});
    await assert.rejects(fieldRead('attendance_session'), {code:'42501'});
  } finally { await db.close(); }
});
