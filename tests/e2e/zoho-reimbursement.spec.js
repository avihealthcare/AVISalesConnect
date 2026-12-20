import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { read, utils } from 'xlsx';

test('finance downloads a recorded reimbursement in Zoho Books XLS format', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Workbook download is viewport-independent');
  const account = execFileSync(process.execPath, ['scripts/bootstrap-local.mjs', '--disposable', '--pilot-admin'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  const email = /^Email: (demo-([a-f0-9-]{36})@example.invalid)$/m.exec(account);
  const password = /^Password: (.+)$/m.exec(account)?.[1];
  if (!email || !password) throw new Error('Expected a synthetic local account');
  const organization = email[2], claim = randomUUID(), proof = randomUUID();

  // This fixture seeds the result of an already recorded payment in the disposable database.
  // Approval and reimbursement authorization are covered by the expense database tests.
  execFileSync('docker', ['exec', '-i', 'supabase_db_avi-salesconnect-local',
    'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres', '-q'], {
    stdio: ['pipe', 'pipe', 'pipe'],
    input: `
      begin;
      insert into public.resources(id,organization_id,resource_type,owner_membership_id)
        select '${claim}',organization_id,'expense_claim',id from public.memberships where organization_id='${organization}';
      insert into private.expense_records(id,organization_id,owner_id,kind,draft,status,version,claimed,allowed)
        select id,organization_id,owner_membership_id,'claim','{"title":"Synthetic Zoho claim"}','Reimbursed',1,42.5,42.5
        from public.resources where id='${claim}';
      insert into private.expense_versions(organization_id,record_id,version,snapshot,snapshot_hash)
        values('${organization}','${claim}',1,'{}',repeat('a',64));
      insert into private.file_upload_stages(id,organization_id,parent_resource_id,uploader_membership_id,original_name,purpose,
        declared_mime,declared_size_bytes,expires_at)
        select '${proof}',organization_id,id,owner_id,'Synthetic proof.pdf','business_document','application/pdf',10,now()+interval '1 hour'
        from private.expense_records where id='${claim}';
      insert into private.expense_movements(organization_id,record_id,actor_id,kind,amount,payment_date,reference,evidence_id,version,payment_mode)
        select organization_id,id,owner_id,'reimbursement',42.5,(now() at time zone 'Asia/Kolkata')::date,'SYN-ZOHO-REF','${proof}',1,'NEFT'
        from private.expense_records where id='${claim}';
      commit;
    `,
  });

  await page.goto('/expenses');
  await page.getByLabel('Email', { exact: true }).fill(email[1]);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: /^Approval Queue( · [0-9]+)?$/ }).click();
  await page.getByRole('button',{name:/Export CSV \/ Excel/}).click();
  await page.getByText('Zoho Books export for recorded reimbursements', { exact: true }).click();
  await page.getByRole('group',{name:'Payment mode',exact:true}).getByRole('button',{name:'NEFT',exact:true}).click();
  await page.getByLabel('Expense Account', { exact: true }).fill('Synthetic Travel Expense');
  await page.getByLabel('Paid Through', { exact: true }).fill('Synthetic Bank');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export Zoho Books (.xls)', exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^zoho-books-reimbursements-.*\.xls$/);
  const bytes = await readFile(await download.path());
  expect(bytes.subarray(0, 8).toString('hex')).toBe('d0cf11e0a1b11ae1');
  const workbook = read(bytes);
  const [headers, row] = utils.sheet_to_json(workbook.Sheets.sample_expense, { header: 1, defval: null });
  expect(headers).toHaveLength(43);
  expect(row.slice(19, 21)).toEqual(['SYN-ZOHO-REF', 'Synthetic Bank']);
  expect(row[2]).toBe('Synthetic Travel Expense');
  expect(row[6]).toBe(42.5);
  const [monthly] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export monthly Excel', exact: true }).click(),
  ]);
  expect(monthly.suggestedFilename()).toMatch(/^approved-payouts-\d{4}-\d{2}\.xlsx$/);

  await page.getByRole('button',{name:'Expense Policies',exact:true}).click();
  await page.getByLabel('Two-Wheeler Rate',{exact:true}).fill('4.50');
  await page.getByLabel('Car Rate',{exact:true}).fill('11.00');
  await page.getByRole('button',{name:'Save Policy Rates',exact:true}).click();
  await expect(page.getByText('Last updated by Synthetic administrator',{exact:false})).toBeVisible();
  await page.getByRole('button',{name:'Log Expense',exact:true}).click();
  await page.getByRole('dialog',{name:'Log Expense'}).getByRole('button',{name:'Fuel',exact:true}).click();
  await page.getByLabel(/Own vehicle/).check();
  await page.getByRole('button',{name:/Car.*₹11.00/}).click();
  await page.getByLabel('Distance (km)',{exact:true}).fill('24.5');
  await expect(page.getByLabel('Calculated amount (₹)',{exact:true})).toHaveValue('269.50');
});

for (const adminOnly of [false, true]) {
test(adminOnly?'Admin approves an already submitted claim without approval routing':
  'an assigned administrator inspects a mileage claim and requests clarification', async ({page}, info)=>{
  test.skip(info.project.name==='tablet','Desktop and phone cover both review layouts');
  const bootstrap=(...flags)=>execFileSync(process.execPath,['scripts/bootstrap-local.mjs','--disposable',...flags],{
    encoding:'utf8',stdio:['ignore','pipe','pipe'],
  });
  const admin=bootstrap('--pilot-admin'), staff=bootstrap();
  const email=/^Email: (demo-([a-f0-9-]{36})@example.invalid)$/m.exec(admin);
  const claimant=/^Email: (demo-[a-f0-9-]{36}@example.invalid)$/m.exec(staff)?.[1];
  const password=/^Password: (.+)$/m.exec(admin)?.[1];
  if(!email||!claimant||!password)throw new Error('Expected disposable user accounts');
  const org=email[2],claim=randomUUID(),line=randomUUID(),unrouted=randomUUID(),policy=randomUUID();
  execFileSync('docker',['exec','-i','supabase_db_avi-salesconnect-local','psql','-X','-v','ON_ERROR_STOP=1',
    '-U','postgres','-d','postgres','-q'],{
    stdio:['pipe','pipe','pipe'],
    input:`
      begin;
      select private.provision_intake_staff('${org}',id,'Synthetic claimant',null,'${randomUUID()}')
        from auth.users where email='${claimant}';
      insert into public.resources(id,organization_id,resource_type,owner_membership_id)
        select '${claim}','${org}','expense_claim',m.id from public.memberships m
        join auth.users u on u.id=m.user_id
        where m.organization_id='${org}' and u.email='${claimant}';
      insert into private.expense_records(id,organization_id,owner_id,kind,draft,status,version,claimed,allowed,approver_id,routing_stage)
        select r.id,r.organization_id,r.owner_membership_id,'claim','{"title":"Synthetic mileage review"}',
          'Submitted',1,269.50,269.50,m.id,'manager'
        from public.resources r join public.memberships m on m.organization_id=r.organization_id
        join auth.users u on u.id=m.user_id where r.id='${claim}' and u.email='${email[1]}';
      insert into public.resources(id,organization_id,resource_type,owner_membership_id)
        select '${unrouted}',organization_id,'expense_claim',owner_membership_id from public.resources where id='${claim}';
      insert into private.expense_records(id,organization_id,owner_id,kind,draft,status,version,claimed,allowed,routing_stage)
        select '${unrouted}',organization_id,owner_id,'claim','{"title":"Synthetic unrouted claim"}',
          'Pending Routing',1,85,85,'manager' from private.expense_records where id='${claim}';
      ${adminOnly?`
      insert into private.admin_expense_workspaces values ('${org}');
      insert into private.operating_policy_versions(id,organization_id,section,revision,effective_on,settings,published_by)
        select '${policy}','${org}','expense',1,date '2026-01-01',
          jsonb_build_object('rules',private.default_expense_rules(),'routes','[]'::jsonb),m.id
          from public.memberships m join auth.users u on u.id=m.user_id
          where m.organization_id='${org}' and u.email='${email[1]}';
      update private.expense_records set status='Pending Routing',approver_id=null where id='${claim}';
      `:''}
      insert into private.expense_versions(organization_id,record_id,version,snapshot,snapshot_hash)
        values('${org}','${claim}',1,'{"lines":[{"id":"${line}","category":"MILEAGE","service_on":"2026-12-04",
          "vehicle":"FOUR_WHEELER","route_from":"Synthetic office","route_to":"Synthetic hospital","mileage":"24.5",
          "claimed":269.5,"allowed":269.5,"rule":{"calculation":"mileage","rate":"11.00"}}]}',repeat('a',64));
      ${adminOnly?`
      insert into private.expense_submitted_lines(organization_id,record_id,version,line_id,line_number,policy_id,
        category,service_on,claimed,allowance,possible_duplicate)
        values('${org}','${claim}',1,'${line}',1,'${policy}','MILEAGE',date '2026-12-04',269.50,269.50,false);
      `:''}
      commit;
    `,
  });
  await page.goto('/expenses');
  await page.getByLabel('Email',{exact:true}).fill(email[1]);
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('button',{name:'Synthetic mileage review',exact:true}).click();
  const inspector=page.getByRole('region',{name:'Receipt inspector',exact:true});
  await expect(inspector.getByText('24.5 km × ₹11.00/km = ₹269.50',{exact:true})).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(info.project.name==='phone'?1:0);
  if (adminOnly) {
    await expect(page.getByRole('button',{name:'Configure approval routes',exact:true})).toHaveCount(0);
    await page.getByRole('button',{name:/^Approve for payment/}).click();
    await expect(page.getByRole('status').filter({hasText:'Approved for Payment'})).toBeVisible();
    await expect(page.getByRole('button',{name:'Synthetic mileage review',exact:true})).toHaveCount(0);
    return;
  }
  await page.getByRole('button',{name:'Request Clarification',exact:true}).click();
  await page.getByLabel('Clarification note',{exact:true}).fill('Please confirm the synthetic return journey.');
  await page.getByRole('button',{name:'Send clarification',exact:true}).click();
  await expect(page.getByRole('button',{name:'Synthetic mileage review',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'All Team Expenses',exact:true}).click();
  await expect(page.getByText('Clarification Needed',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Synthetic unrouted claim',exact:true}).click();
  await expect(page.getByText('Approval is waiting for an eligible manager reviewer.',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:/^Approve claim/})).toHaveCount(0);
  await page.getByRole('button',{name:'Configure approval routes',exact:true}).click();
  const routes=page.getByRole('heading',{name:'Approval routes',exact:true});
  await expect(routes).toBeVisible();
  await expect(routes).toBeFocused();
  await expect(page.getByRole('button',{name:'Add approval route',exact:true})).toBeVisible();
});
}
