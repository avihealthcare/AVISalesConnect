import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';

test('expense workflow pins effective rules, separates approvals and reconciles manual payments', async () => {
  const db = new PGlite({ extensions: { btree_gist } });
  const org = randomUUID();
  const otherOrg = randomUUID();
  const users = Array.from({ length: 6 }, () => ({ user: randomUUID(), member: randomUUID(), session: randomUUID() }));
  const [owner, manager, finance, outsider, inactive, senior] = users;
  try {
    await db.exec(`
      create role anon nologin; create role authenticated nologin; create role service_role nologin;
      create schema auth;
      create table auth.users(id uuid primary key,encrypted_password text);
      create table auth.sessions(id uuid primary key, user_id uuid not null, aal text, not_after timestamptz);
      create function auth.uid() returns uuid language sql stable
        as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create function auth.jwt() returns jsonb language sql stable
        as $$select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb)$$;
      grant usage on schema auth to authenticated,anon;
      grant execute on function auth.uid(), auth.jwt() to authenticated,anon;
      create schema storage;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(bucket_id text references storage.buckets(id),name text);
      alter table storage.objects enable row level security;
      grant usage on schema storage to anon,authenticated;
      grant select,insert on storage.objects to anon,authenticated;
    `);
    for (const file of (await readdir('supabase/migrations')).filter(file => file.endsWith('.sql')).sort()) {
      await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'));
    }
    await db.query(`insert into public.organizations(id,name,timezone,base_currency,financial_year_start_month)
      values ($1,'Synthetic expenses','UTC','INR',4),($2,'Synthetic expenses external','UTC','INR',4)`, [org, otherOrg]);
    for (const [index, user] of users.entries()) {
      await db.query('insert into auth.users values ($1)', [user.user]);
      await db.query("insert into auth.sessions values ($1,$2,'aal1',null)", [user.session, user.user]);
      await db.query(`insert into public.memberships(id,organization_id,user_id,status)
        values ($1,$2,$3,$4)`, [user.member, user === outsider ? otherOrg : org, user.user, user === inactive ? 'Inactive' : 'Active']);
      await db.query('insert into public.profiles values ($1,$2,null)', [user.user, `Synthetic ${index}`]);
    }
    const businessDate = (await db.query("select ((now() at time zone 'UTC')::date-1)::text as day")).rows[0].day;
    const today = (await db.query("select ((now() at time zone 'UTC')::date)::text as day")).rows[0].day;
    const rule = { category: 'MEALS', grade: '*', geography: '*', travel_type: '*', calculation: 'actual', partial_day: 'none',
      rate: null, cap: '90.00', receipt_threshold: '1000', tax_included: true, prepayment_allowed: false,
      exception_allowed: false, travel_approval_required: true };
    const mileage = { ...rule, category: 'MILEAGE', calculation: 'mileage', rate: '14.25', cap: null };
    const daily = { ...rule, category: 'HOTEL', calculation: 'daily', rate: '50.00', partial_day: 'half', cap: null };
    const routes = [
      { process: 'travel', subject: null, primary: owner.member, alternate: manager.member, limit: '90' },
      { process: 'manager', subject: owner.member, primary: manager.member, alternate: null, limit: '200' },
      { process: 'finance', subject: null, primary: manager.member, alternate: finance.member, limit: '200' },
    ];
    const seedPolicy = async (settings, revision, effectiveOn) => (await db.query(`insert into private.operating_policy_versions
      (organization_id,section,revision,effective_on,settings,published_by) values ($1,'expense',$2,$3,$4,$5) returning id`,
      [org, revision, effectiveOn, settings, manager.member])).rows[0].id;
    const oldPolicy = await seedPolicy({ rules: [rule, mileage, daily], routes }, 1, businessDate);
    await seedPolicy({ rules: [{ ...rule, cap: '70.00' }, mileage, daily], routes }, 2, today);
    const as = async (user, requestedSession = user.session) => {
      await db.exec('reset role; set role authenticated');
      await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",
        [user.user, JSON.stringify({ aal: 'aal1', session_id: requestedSession })]);
    };
    const cmd = async (action, payload, key = randomUUID(), tenant = org) => (await db.query(
      'select public.run_expense_command($1,$2,$3,$4) as result', [tenant, action, key, payload])).rows[0].result;
    const workspace = async (tenant = org) => (await db.query('select public.read_expense_workspace($1) as result', [tenant])).rows[0].result;
    const perform = (action, state, payload = {}, key) => cmd(action, { record: state.id, revision: state.revision, ...payload }, key);

    await as(owner, randomUUID());
    await assert.rejects(workspace(), /access denied/i, 'signed JWT claims without a live session cannot authorize access');
    await as(inactive);
    await assert.rejects(workspace(), /access denied/i);
    await as(owner);
    await assert.rejects(workspace(otherOrg), /access denied/i);
    await assert.rejects(db.exec('select * from private.expense_records'), /permission denied/i);
    const draft = { title: 'Synthetic trip', starts: businessDate, ends: today, geography: 'WEST', travel_type: 'FIELD',
      estimated: '80.00', requested_advance: '75.00', purpose: 'Synthetic client work' };
    let travel = await cmd('create_travel', draft);
    await assert.rejects(perform('submit', travel), /emergency reason/i);
    travel = await perform('edit', travel, { ...draft, retrospective_reason: 'Synthetic emergency' });
    travel = await perform('submit', travel);
    await assert.rejects(perform('approve', travel), /independent approver/i);
    await as(manager);
    travel = await perform('approve', travel);
    assert.equal(travel.status, 'Approved');
    assert.equal((await workspace()).records.find(row => row.id === travel.id).version, 1);
    await as(owner);
    const actual = { category: 'MEALS', service_on: businessDate, vendor: 'Synthetic hotel', amount: '100.50', geography: 'WEST', travel_type: 'FIELD' };
    const claimDraft = { title: 'Synthetic itemized claim', travel_id: travel.id, lines: [
      actual, { ...actual }, { ...actual, category: 'MILEAGE', mileage: '1.25', vehicle: 'TWO_WHEELER', route_from: 'Synthetic start', route_to: 'Synthetic end' }, { ...actual, category: 'HOTEL', days: '0.5' },
    ] };
    const key = randomUUID();
    let claim = await cmd('create_claim', claimDraft, key);
    assert.equal((await cmd('create_claim', claimDraft, key)).id, claim.id);
    await assert.rejects(cmd('create_claim', { ...claimDraft, title: 'Changed request' }, key), /already in use/i);
    const reserveReceipt = async (purpose, size, request = randomUUID()) => (await db.query(
      'select public.reserve_file_stage($1,$2,$3,$4,$5,$6,$7) as id',
      [org, claim.id, request, 'Synthetic.webp', purpose, 'image/webp', size])).rows[0].id;
    const receiptKey = randomUUID();
    const receiptStage = await reserveReceipt('receipt', 42, receiptKey);
    assert.equal(await reserveReceipt('receipt', 42, receiptKey), receiptStage);
    await db.exec('reset role');
    const storedPath=(await db.query('select expense_receipt_path from private.file_upload_stages where id=$1',[receiptStage])).rows[0].expense_receipt_path;
    assert.ok(storedPath.startsWith(owner.user+'/'));
    assert.match(storedPath,/\/\d{4}-\d{2}\/\d+-[a-f0-9-]+-Synthetic\.webp$/);
    await db.exec('set role service_role');
    const worker=(await db.query('select public.file_worker_lookup($1,$2,$3,false) as metadata',
      [owner.user,owner.session,receiptStage])).rows[0].metadata;
    assert.equal(worker.bucket,'expense-receipts');
    assert.equal(worker.path,storedPath);
    await as(owner);
    assert.notEqual(await reserveReceipt('business_document', 42), receiptStage);
    await assert.rejects(reserveReceipt('receipt', 10485761), /invalid file reservation/i);
    await as(outsider);
    await assert.rejects(reserveReceipt('receipt', 42), /access denied/i);
    await as(owner);
    claim = await perform('submit', claim);
    assert.equal(claim.status, 'Pending Routing', 'published route limit is applied to full claimed amount');
    await assert.rejects(perform('edit',claim,claimDraft),/only a draft or returned record can be edited/i);
    await db.exec('reset role');
    await seedPolicy({ rules: [{ ...rule, cap: '70.00' }, mileage, daily], routes: [
      ...routes.filter(route => route.process !== 'manager'),
      { process: 'manager', subject: owner.member, primary: inactive.member, alternate: manager.member, limit: '300' },
    ] }, 3, today);
    await as(owner);
    claim = await perform('reroute', claim);
    await assert.rejects(perform('approve', claim), /independent approver/i);
    const snapshot = (await workspace()).records.find(row => row.id === claim.id).versions[0].snapshot;
    const policyAmounts = snapshot.lines.map(line => line.allowed);
    assert.deepEqual(policyAmounts, [90, 90, 17.81, 25]);
    assert.equal(snapshot.lines[1].possible_duplicate, true);
    assert.equal(snapshot.lines[0].policy_id, oldPolicy, 'actual line uses service date even after a rule update');
    await as(outsider);
    assert.deepEqual((await workspace(otherOrg)).records, []);
    await assert.rejects(perform('approve', claim), /access denied/i);
    await as(manager);
    claim = await perform('return', claim, { reason: 'Check synthetic source' });
    await as(owner);
    claim = await perform('edit', claim, { ...claimDraft, lines: claimDraft.lines.slice(1) });
    claim = await perform('submit', claim);
    assert.equal((await workspace()).records.find(row => row.id === claim.id).versions.length, 2);
    await as(manager);
    claim = await perform('approve', claim);
    assert.equal(claim.status, 'Manager Approved');
    await assert.rejects(perform('start_finance', claim), /independent finance reviewer/i);
    await as(finance);
    claim = await perform('start_finance', claim);
    await assert.rejects(perform('finance_approve', claim, { allowances: ['100', '17.81', '25'] }), /cannot exceed/i);
    await assert.rejects(perform('finance_approve', claim, { allowances: ['80', '17.81', '25'] }), /reason/i);
    claim = await perform('finance_approve', claim, { allowances: ['80', '17.81', '25'], reason: 'Synthetic adjustment' });
    assert.equal(claim.status, 'Approved for Payment');

    const evidence = randomUUID();
    const secondEvidence = randomUUID();
    const travelEvidence = randomUUID();
    await db.exec('reset role');
    for (const [file, parent] of [[evidence, claim.id], [secondEvidence, claim.id], [travelEvidence, travel.id]]) {
      await db.query(`insert into private.file_upload_stages(id,organization_id,parent_resource_id,uploader_membership_id,
        original_name,purpose,declared_mime,declared_size_bytes,expires_at) values
        ($1,$2,$3,$4,'Synthetic proof.pdf','business_document','application/pdf',100,now()+interval '1 hour')`, [file, org, parent, finance.member]);
      await db.query(`insert into private.file_upload_objects(stage_id,sha256,stored_at,verdict,scanner_version,scanned_at)
        values ($1,repeat('a',64),now(),'clean','synthetic',now())`, [file]);
    }
    await as(finance);
    const payment = (amount, reference) => ({ amount, reference, payment_date: today, evidence, payment_mode:'NEFT' });
    await assert.rejects(perform('advance', claim, payment('10', 'SYN-ADV')), /unused trip advance/i);
    const tripPayment = (amount, reference) => ({ ...payment(amount, reference), evidence: travelEvidence });
    await assert.rejects(perform('issue_advance', travel, tripPayment('76', 'SYN-ISSUE')), /remaining balance/i);
    travel = await perform('issue_advance', travel, tripPayment('60', 'SYN-ISSUE'));
    await assert.rejects(perform('advance', claim, payment('61', 'SYN-ADV')), /unused trip advance/i);
    await assert.rejects(perform('reimburse', claim, { ...payment('5', 'SYN-MISSING'), evidence: randomUUID() }), /available proof/i);
    claim = await perform('advance', claim, payment('50', 'SYN-ADV'));
    assert.equal(claim.status, 'Partly Reimbursed');
    const beforePayment = claim;
    const paymentKey = randomUUID();
    claim = await perform('reimburse', claim, payment('72.81', 'SYN-PAY'), paymentKey);
    assert.equal(claim.status, 'Reimbursed');
    assert.deepEqual(await perform('reimburse', beforePayment, payment('72.81', 'SYN-PAY'), paymentKey), claim);
    await assert.rejects(perform('reimburse', beforePayment, payment('1', 'SYN-OVER')), /changed/i);
    await assert.rejects(perform('reimburse', claim, payment('1', 'SYN-OVER')), /outstanding balance/i);
    const movement = (await workspace()).records.find(row => row.id === claim.id).movements.find(item => item.kind === 'reimbursement');
    assert.equal(movement.payment_mode, 'NEFT');
    const paymentExport = async (tenant=org) => (await db.query('select public.expense_reimbursement_export($1,$2,$3) as result',
      [tenant,businessDate,today])).rows[0].result;
    await assert.rejects(paymentExport(),/finance access required/i);
    await db.exec('reset role');
    await db.query('insert into private.expense_finance_grants values ($1,$2)',[org,finance.member]);
    await as(finance);
    const recordedPayment = (await paymentExport())[0];
    assert.equal(recordedPayment.reference,'SYN-PAY');
    assert.equal(recordedPayment.currency,'INR');
    const reversal = { reference: 'SYN-REVERSE', payment_date: today, evidence: secondEvidence, movement: movement.id, reason: 'Synthetic correction' };
    claim = await perform('reverse', claim, reversal);
    assert.deepEqual(await paymentExport(),[]);
    const settled = (await workspace()).records.find(row => row.id === claim.id);
    assert.equal(settled.status, 'Partly Reimbursed');
    assert.equal(settled.paid, 50);
    assert.equal(settled.outstanding, 72.81);
    assert.equal(settled.movements.length, 3);
    assert.equal(settled.unused_advance, 10);
    await assert.rejects(perform('return_advance', travel, tripPayment('11', 'SYN-RETURN')), /remaining balance/i);
    travel = await perform('return_advance', travel, tripPayment('10', 'SYN-RETURN'));
    const exportKey = randomUUID();
    const exportRows = (await cmd('export_csv', {}, exportKey)).rows;
    assert.deepEqual(exportRows.map(row => row.allowed), [80, 17.81, 25]);
    assert.equal(exportRows[0].advance_applied, 50);
    assert.ok(exportRows.every(row => row.outstanding === 72.81 && row.line_id));
    await cmd('export_csv', {}, exportKey);
    const monthlyRows=(await cmd('export_csv',{month:today.slice(0,7)})).rows;
    const mileageExport=monthlyRows.find(row=>row.category==='MILEAGE');
    assert.deepEqual([mileageExport.vehicle,mileageExport.route_from,mileageExport.route_to,
      mileageExport.mileage,mileageExport.mileage_rate],['TWO_WHEELER','Synthetic start','Synthetic end',1.25,14.25]);
    await as(manager);
    await assert.rejects(cmd('export_csv', {}), /finance export access denied/i);
    await as(finance);
    await assert.rejects(perform('reverse', claim, { ...reversal, reference: 'SYN-REVERSE-2' }), /unreversed payment/i);
    await db.exec('reset role');
    await seedPolicy({ rules:[{...rule,category:'FOOD',cap:null,receipt_threshold:null,travel_approval_required:false}],
      categories:[{code:'FOOD',label:'Food',active:true,route:false,calculation:'actual',cap:'30.00',cap_scope:'Claim'}],
      routes:[routes[1],{process:'senior',subject:null,primary:senior.member,alternate:null,limit:null},routes[2]],
      approval_threshold:'25.00' },4,businessDate);
    const scopedMileage={...mileage,grade:'FIELD_EXECUTIVE',travel_type:'TWO_WHEELER',rate:'5.20',effective_to:today,travel_approval_required:false};
    await db.query('insert into private.expense_staff_grades values($1,$2,$3)',[org,owner.member,'FIELD_EXECUTIVE']);
    await seedPolicy({ rules:[{...rule,category:'FOOD',cap:null,receipt_threshold:null,travel_approval_required:false},scopedMileage],
      categories:[{code:'FOOD',label:'Food',active:true,route:false,calculation:'actual',cap:'30.00',cap_scope:'Claim'}],
      routes:[routes[1],{process:'senior',subject:null,primary:senior.member,alternate:null,limit:null},routes[2]],
      approval_threshold:'25.00' },5,today);
    await as(finance);
    const policy=(await workspace()).policy;
    const updatedRules=policy.settings.rules.map(row=>row.calculation==='mileage'?{...row,rate:'6.00'}:row);
    await assert.rejects(db.query(
      "select public.publish_operating_policy_settings($1,'expense',$2,$3,$4,$5)",
      [org,policy.id,today,{...policy.settings,rules:updatedRules},randomUUID()]),/Only administrators can change mileage policy/i);
    await as(owner);
    const quoteRate = async (vehicle, date) => (await db.query(
      "select public.expense_entry_options($1,'rate',null,$2,'MILEAGE','WEST',$3,null) as result",[org,date,vehicle])).rows[0].result;
    assert.equal((await quoteRate('TWO_WHEELER',today)).rate,'5.20');
    assert.equal((await quoteRate('FOUR_WHEELER',today)).rate,'10.00');
    const tomorrow=(await db.query('select ($1::date+1)::text as service_day',[today])).rows[0].service_day;
    assert.equal((await quoteRate('TWO_WHEELER',tomorrow)).rate,'4.50');
    await assert.rejects(db.query('select public.set_expense_finance_access($1,$2,true)',[org,owner.member]),/Administrator access required/i);
    const entryDraft={title:'Synthetic meal',lines:[{category:'FOOD',purpose:'Hospital visit',service_on:businessDate,
      geography:'WEST',travel_type:'FIELD',amount:'20.00'}]};
    await assert.rejects(cmd('log_expense',{...entryDraft,expected_member:randomUUID()}),/access denied/i);
    const firstEntry=await cmd('log_expense',{...entryDraft,expected_member:owner.member});
    const secondEntry=await cmd('log_expense',{...entryDraft,title:'Second synthetic meal'});
    await assert.rejects(perform('submit',firstEntry),/weekly or monthly claim/i);
    const groupArgs={frequency:'Weekly',period:businessDate,entries:[firstEntry.id,secondEntry.id]};
    const groupKey=randomUUID();
    let group=await cmd('group_claim',groupArgs,groupKey);
    assert.deepEqual(await cmd('group_claim',groupArgs,groupKey),group);
    await assert.rejects(cmd('group_claim',groupArgs),/unused drafts/i);
    assert.equal((await workspace()).records.some(row=>row.id===firstEntry.id),false);
    group=await perform('submit',group);
    const groupedLines=(await workspace()).records.find(row=>row.id===group.id).versions[0].snapshot.lines;
    assert.deepEqual(groupedLines.map(line=>line.allowed),[20,10]);
    assert.equal(groupedLines[1].possible_duplicate,true);
    await assert.rejects(perform('approve',group),/independent approver/i);
    await as(manager);
    group=await perform('approve',group);
    assert.equal((await workspace()).records.find(row=>row.id===group.id).routing_stage,'senior');
    await assert.rejects(perform('approve',group),/independent approver/i);
    await as(senior);
    group=await perform('approve',group);
    assert.equal(group.status,'Manager Approved');
    await as(finance);
    group=await perform('start_finance',group);
    await assert.rejects(perform('finance_approve',group,{allowances:['19','10']}),/reason/i);
    group=await perform('finance_approve',group,{allowances:['19','10'],reason:'Synthetic adjustment'});
    const expenseReport = async (tenant, employee, exportKind = null) => (await db.query(
      'select public.expense_report($1,$2,$3,$4,null,null,$5) as result',[tenant,businessDate,today,employee,exportKind])).rows[0].result;
    assert.equal((await expenseReport(org,owner.member,'audit')).rows.filter(row=>row.claim===group.id)
      .reduce((sum,row)=>sum+row.approved,0),29);
    await as(owner);
    const reversibleEntry=await cmd('log_expense',{...entryDraft,title:'Regroup after cancellation'});
    const regroupArgs={frequency:'Monthly',period:businessDate,entries:[reversibleEntry.id]};
    const temporaryGroup=await cmd('group_claim',regroupArgs);
    await assert.rejects(perform('edit',temporaryGroup,{title:'Synthetic incomplete group',lines:[]}),/return its source expenses/i);
    await perform('cancel',temporaryGroup,{reason:'Synthetic regroup'});
    assert.ok((await workspace()).records.some(record=>record.id===reversibleEntry.id));
    assert.notEqual((await cmd('group_claim',regroupArgs)).id,temporaryGroup.id);
    const bulkEntry=await cmd('log_expense',{...entryDraft,title:'Daily bulk test'});
    const bulkOther=await cmd('log_expense',{...entryDraft,title:'Second daily bulk test'});
    const bulkKey=randomUUID();
    const bulk=await cmd('submit_entries',{entries:[bulkEntry.id,bulkOther.id]},bulkKey);
    assert.equal(bulk.submitted_count,1);
    assert.deepEqual(await cmd('submit_entries',{entries:[bulkEntry.id,bulkOther.id]},bulkKey),bulk);
    await assert.rejects(cmd('submit_entries',{entries:[bulkEntry.id]}),/unused drafts/i);
    const bulkClaim=(await workspace()).records.find(record=>record.id===bulk.id);
    assert.equal(bulkClaim.versions[0].snapshot.lines.length,2);
    assert.equal((await workspace()).records.some(record=>record.id===bulkEntry.id),false);
    await as(outsider);
    await assert.rejects(expenseReport(org,owner.member),/access denied/i);
    await db.exec('reset role');
    await assert.rejects(db.exec('delete from private.expense_movements'), /append-only/i);
    await assert.rejects(db.exec('delete from private.expense_versions'), /append-only/i);
    await assert.rejects(db.exec('delete from private.expense_submitted_lines'), /append-only/i);
    assert.equal((await db.query("select count(*) from private.audit_events where action='expense.export_csv'")).rows[0].count, 2);
    assert.equal((await db.query("select count(*) from private.audit_events where action='expense.zoho.export'")).rows[0].count, 2);
    const adminRole = randomUUID(), managerRole = randomUUID();
    await db.query('insert into private.admin_expense_workspaces values ($1)',[org]);
    await db.query("insert into public.roles(id,organization_id,code,name) values ($1,$3,'super_admin','Synthetic Admin'),($2,$3,'workspace_manager_synthetic','Synthetic Manager')",[adminRole,managerRole,org]);
    await db.query('insert into public.member_roles(organization_id,membership_id,role_id,effective_from) values ($1,$2,$3,now()),($1,$4,$5,now())',
      [org,senior.member,adminRole,manager.member,managerRole]);
    await db.query("insert into public.role_permissions(organization_id,role_id,permission_code) select $1,$2,code from public.permissions where code in ('lead.read','lead.create','account.read','account.create','account.manage')",[org,managerRole]);
    await db.query('insert into private.reporting_lines(organization_id,member_id,manager_id) values ($1,$2,$3)',[org,owner.member,manager.member]);
    const ids = {teamAccount:randomUUID(),otherAccount:randomUUID(),teamLead:randomUUID(),otherLead:randomUUID()};
    for (const [kind,subject] of [['account','Account'],['lead','Lead']]) {
      for (const [scope,person] of [['team',owner],['other',finance]]) {
        const id=ids[scope+subject];
        await db.query('insert into public.resources(id,organization_id,resource_type,owner_membership_id) values($1,$2,$3,$4)',[id,org,kind,person.member]);
        if(kind==='account') await db.query("insert into public.accounts(id,organization_id,name,account_type) values($1,$2,'Synthetic customer','Hospital')",[id,org]);
        else await db.query("insert into public.leads(id,organization_id,source,received_at,prospect_name,missing_contact_reason) values($1,$2,'Other',now(),'Synthetic lead','No contact')",[id,org]);
      }
    }
    await as(manager);
    const roleAccess=(await db.query('select public.workspace_access($1) as result',[org])).rows[0].result;
    assert.ok(['leads','customers','expenses'].every(module=>roleAccess.modules.includes(module)));
    assert.deepEqual(roleAccess.permissions,['account.create','account.read','lead.create','lead.read']);
    assert.deepEqual((await db.query('select id from public.accounts where id=any($1::uuid[])',[[ids.teamAccount,ids.otherAccount]])).rows,[{id:ids.teamAccount}]);
    assert.deepEqual((await db.query('select id from public.leads where id=any($1::uuid[])',[[ids.teamLead,ids.otherLead]])).rows,[{id:ids.teamLead}]);
    const customers=(await db.query("select public.read_customer_master($1,'{}',null) as result",[org])).rows[0].result;
    assert.deepEqual(customers.rows.map(row=>row.id),[ids.teamAccount]);
    assert.equal(customers.can_create,true);
    await assert.rejects(db.query("select public.command_lead_management($1,'edit',$2,$3)",[org,randomUUID(),{id:ids.teamLead}]),{code:'PT404'});
    assert.ok((await workspace()).records.every(row=>row.owner_id===manager.member));
    await assert.rejects(perform('finance_approve',bulkClaim,{allowances:['20','10']}),/administrator|unavailable/i);
    const managerDraft=await cmd('log_expense',entryDraft);
    const managerSubmission=await cmd('submit_entries',{entries:[managerDraft.id]});
    const managerClaim=(await workspace()).records.find(row=>row.id===managerSubmission.id);
    assert.equal(managerClaim.status,'Submitted');
    await assert.rejects(perform('finance_approve',managerClaim,{allowances:['20']}),/independent administrator/i);

    await as(finance);
    await assert.rejects(perform('finance_approve',managerClaim,{allowances:['20']}),/administrator|unavailable/i);
    await as(senior);
    assert.equal((await workspace()).admin_approval,true);
    const ownDraft=await cmd('log_expense',entryDraft);
    const ownSubmission=await cmd('submit_entries',{entries:[ownDraft.id]});
    const ownClaim=(await workspace()).records.find(row=>row.id===ownSubmission.id);
    assert.equal(ownClaim.status,'Pending Routing');
    await assert.rejects(perform('finance_approve',ownClaim,{allowances:['20']}),/independent administrator/i);
    const approved=await perform('finance_approve',managerClaim,{allowances:['20']});
    assert.equal(approved.status,'Approved for Payment');
    const finalized=(await workspace()).records.find(row=>row.id===managerClaim.id);
    assert.equal(finalized.decisions.find(row=>row.action==='expense.finance_approve').actor,senior.member);
    assert.equal(finalized.movements.length,0);
    await assert.rejects(perform('finance_approve',managerClaim,{allowances:['20']}),/changed/i);
    const pendingClaim=(await workspace()).records.find(row=>row.id===bulk.id);
    assert.ok(pendingClaim);
    assert.equal((await perform('finance_approve',pendingClaim,{allowances:['20','10'],reason:'Synthetic approved policy exception',confirm_exceptions:true})).status,
      'Approved for Payment');
    await db.exec('reset role');

    const saveManager = async modules => {
      await db.exec('reset role; set role service_role');
      return db.query("select public.admin_workspace_staff($1,$2,'update',$3,null,$4) as result",
        [org,senior.user,manager.member,{name:'Synthetic Manager',role:'manager',admin:false,modules}]);
    };
    const managerModules=['attendance','customers','dashboard','demonstrations','expenses','field_visits',
      'follow_ups','leads','products','tenders','visit_planner'];
    await saveManager(managerModules);
    await db.exec('reset role');
    // A Manager and an inactive employee on the reporting line must still be excluded.
    await db.query('insert into public.member_roles(organization_id,membership_id,role_id,effective_from) values ($1,$2,$3,now())',
      [org,finance.member,managerRole]);
    await db.query('insert into private.reporting_lines(organization_id,member_id,manager_id) values ($1,$2,$4),($1,$3,$4)',
      [org,finance.member,inactive.member,manager.member]);
    await db.query('update public.leads set created_by=$1 where (organization_id,id)=($2,$3)',[owner.member,org,ids.otherLead]);
    for (const [kind,status] of [['attendance_session','Completed'],['visit','Completed'],['task','Pending']]) {
      for (const employee of [owner,finance,inactive,senior,outsider]) {
        const tenant=employee===outsider?otherOrg:org;
        await db.query('select private.field_insert($1,$2,$3,$2,null,null,null,$4,$5,now(),null,$6)',
          [tenant,employee.member,kind,'Synthetic field record',status,{}]);
      }
    }
    await as(manager);
    const updatedAccess=(await db.query('select public.workspace_access($1) as result',[org])).rows[0].result;
    assert.deepEqual(updatedAccess.modules,managerModules);
    assert.equal(updatedAccess.manager_team_policy,true);
    const field = async (kind,query={},tenant=org) => (await db.query('select public.field_workspace($1,$2,$3) as result',
      [tenant,kind,query])).rows[0].result;
    for (const kind of ['attendance_session','visit','task']) {
      const report=await field(kind);
      assert.deepEqual(report.team.map(record=>record.id),[owner.member]);
      assert.ok(report.rows.some(record=>record.owner_id===owner.member));
      assert.ok(report.rows.every(record=>[owner.member,manager.member].includes(record.owner_id)));
      assert.equal(report.can_create,true);
      assert.equal(report.can_update,true);
      assert.equal(report.team_read_only,true);
      await assert.rejects(field(kind,{owner:finance.member}),{code:'42501'});
      await assert.rejects(field(kind,{},otherOrg),{code:'42501'});
    }
    await assert.rejects(db.query("select public.field_command($1,'visit','acknowledge',$2,$3)",
      [org,randomUUID(),{owner:owner.member,day:today,feedback:'Synthetic denied'}]),{code:'42501'});
    await assert.rejects(db.query("select public.field_command($1,'attendance_session','review',$2,$3)",
      [org,randomUUID(),{id:randomUUID(),status:'Approved'}]),{code:'42501'});
    const dailyReport=(await db.query('select public.field_report($1,$2,$3) as result',[org,owner.member,today])).rows[0].result;
    assert.equal(dailyReport.visits,1);
    assert.equal(dailyReport.can_review,false);
    assert.deepEqual((await db.query('select id from public.accounts where id=any($1::uuid[])',[[ids.teamAccount,ids.otherAccount]])).rows,[{id:ids.teamAccount}]);
    assert.deepEqual((await db.query('select id from public.leads where id=any($1::uuid[])',[[ids.teamLead,ids.otherLead]])).rows,[{id:ids.teamLead}]);

    const createOrEdit = async (workspace,action,input) => (await db.query(
      'select '+(workspace==='lead'?'public.command_lead_management':'public.command_customer_master')+'($1,$2,$3,$4) as result',
      [org,action,randomUUID(),input])).rows[0].result;
    const customerFields={name:'Synthetic Manager customer',category:'Hospital',status:'Active'};
    const ownCustomer=await createOrEdit('customer','create',{fields:customerFields});
    const ownLead=await createOrEdit('lead','create',{fields:{customer:'Synthetic Manager lead',account:ownCustomer.id,
      source:'hospital_visit',routing:'self',missing_contact_reason:'Synthetic contact pending'}});
    assert.deepEqual((await db.query('select id from public.accounts where id=$1',[ownCustomer.id])).rows,[{id:ownCustomer.id}]);
    assert.deepEqual((await db.query('select id from public.leads where id=$1',[ownLead.id])).rows,[{id:ownLead.id}]);
    await createOrEdit('lead','activity',{id:ownLead.id,version:ownLead.version,kind:'Note',summary:'Synthetic personal follow-up'});
    const customerVersion=(await db.query('select master_version from public.accounts where id=$1',[ownCustomer.id])).rows[0].master_version;
    await createOrEdit('customer','edit',{id:ownCustomer.id,version:customerVersion,fields:{...customerFields,city:'Synthetic City'}});
    await assert.rejects(createOrEdit('customer','edit',{id:ids.teamAccount,version:0,fields:customerFields}),{code:'PT404'});
    await assert.rejects(createOrEdit('lead','activity',{id:ids.teamLead,version:0,kind:'Note',summary:'Synthetic denied'}),{code:'PT404'});
    await assert.rejects(db.query("select public.log_customer_activity($1,$2,$3,'Note','Synthetic denied')",[org,ids.teamAccount,randomUUID()]),{code:'42501'});
    await assert.rejects(createOrEdit('customer','contact_create',{fields:{name:'Synthetic denied',account:ids.teamAccount},links:[{account:ids.teamAccount}]}),{code:'PT404'});

    const fieldAction = async (kind,action,input) => (await db.query('select public.field_command($1,$2,$3,$4,$5) as result',
      [org,kind,action,randomUUID(),input])).rows[0].result;
    const startTime=today+'T09:30:00+05:30';
    const ownAttendance=await fieldAction('attendance_session','start',{work_mode:'Field Work',exception:'Synthetic indoor attendance'});
    assert.ok((await field('attendance_session')).rows.some(row=>row.id===ownAttendance.id&&row.owner_id===manager.member));
    const visitInput={account:ownCustomer.id,title:'Synthetic personal visit',purpose:'Other',priority:'Medium'};
    const ownPlan=await fieldAction('visit_plan','create',{...visitInput,starts_at:startTime,ends_at:today+'T10:00:00+05:30'});
    assert.ok((await field('visit_plan')).rows.some(row=>row.id===ownPlan.id&&row.owner_id===manager.member));
    const ownVisit=await fieldAction('visit','start',{...visitInput,exception:'Synthetic indoor visit'});
    assert.ok((await field('visit')).rows.some(row=>row.id===ownVisit.id&&row.owner_id===manager.member));
    const taskInput={title:'Synthetic personal task',starts_at:startTime,task_type:'Customer Call',priority:'Medium'};
    const ownTask=await fieldAction('task','create',taskInput);
    const taskRows=(await field('task')).rows;
    const ownTaskRow=taskRows.find(row=>row.id===ownTask.id);
    assert.equal(ownTaskRow.owner_id,manager.member);
    await fieldAction('task','complete',{id:ownTask.id,version:ownTaskRow.version,reason:'Synthetic completed'});
    const teamTask=taskRows.find(row=>row.owner_id===owner.member);
    await assert.rejects(fieldAction('task','complete',{id:teamTask.id,version:teamTask.version}),{code:'PT404'});
    await assert.rejects(fieldAction('task','create',{...taskInput,owner:owner.member}),{code:'42501'});

    await saveManager(managerModules.filter(module=>module!=='attendance'));
    await as(manager);
    assert.deepEqual((await db.query('select public.workspace_access($1) as result',[org])).rows[0].result.modules,
      managerModules.filter(module=>module!=='attendance'));
    await assert.rejects(field('attendance_session'),{code:'42501'});
    assert.ok((await field('visit')).rows.length);
    await as(manager,randomUUID());
    await assert.rejects(field('visit'),{code:'42501'});
    await db.exec('reset role');
    await db.exec('set role anon');
    await assert.rejects(workspace(), /permission denied/i);
  } finally {
    await db.close();
  }
});
