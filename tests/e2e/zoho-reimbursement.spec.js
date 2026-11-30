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
  await page.getByRole('button', { name: 'Assigned reviews', exact: true }).click();
  await page.getByText('Zoho Books export for recorded reimbursements', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Payment mode', exact: true }).selectOption('NEFT');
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
});
