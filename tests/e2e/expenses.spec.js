import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

test('an employee saves a travel draft and an itemized claim across reload', async ({ page },info) => {
  test.setTimeout(60000);
  const checkFiles=process.env.TEST_LOCAL_FILE_EDGE==='yes'&&info.project.name==='desktop';
  const account = execFileSync(process.execPath, ['scripts/bootstrap-local.mjs', '--disposable',...(checkFiles?['--file-access']:[])], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  const email = /^Email: (demo-([a-f0-9-]{36})@example.invalid)$/m.exec(account);
  const password = /^Password: (.+)$/m.exec(account)?.[1];
  if (!email || !password) throw new Error('Synthetic account setup did not return sign-in details.');

  await page.goto('/');
  await page.getByLabel('Email', { exact: true }).fill(email[1]);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();

  async function openExpenses() {
    if ((page.viewportSize()?.width ?? 0) < 768) {
      await page.getByRole('navigation',{name:'Mobile navigation'}).getByRole('button',{name:'More',exact:true}).click();
      await page.getByRole('dialog',{name:'More',exact:true}).getByRole('button',{name:'Travel & Expenses',exact:true}).click();
    } else await page.getByRole('navigation', { name: 'SalesConnect' }).getByRole('button', { name: 'Travel & Expenses', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Travel & Expenses', exact: true })).toBeVisible();
  }
  await openExpenses();
  await page.getByRole('button', { name: 'Trips', exact: true }).click();
  await page.getByRole('button', { name: 'New travel request', exact: true }).click();
  await page.getByLabel('Title', { exact: true }).fill('Synthetic regional trip');
  await page.getByLabel('Destination city / region', { exact: true }).fill('Synthetic Pune');
  await page.getByLabel('Expected departure', { exact: true }).fill('2027-01-10T09:00');
  await page.getByLabel('Expected return', { exact: true }).fill('2027-01-12T18:00');
  await page.getByLabel('Geography code', { exact: true }).fill('WEST');
  await page.getByLabel('Travel type code', { exact: true }).fill('FIELD');
  await page.getByLabel('Estimated travel expense (₹)', { exact: true }).fill('500.00');
  await page.getByLabel('Business purpose', { exact: true }).fill('Synthetic demonstration');
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Synthetic regional trip' })).toBeVisible();

  await page.getByRole('dialog').getByRole('button',{name:'Close dialog'}).click();
  await page.getByRole('button', { name: 'Claims', exact: true }).click();
  await page.getByRole('button', { name: 'New claim', exact: true }).click();
  await page.getByLabel('Title', { exact: true }).fill('Synthetic expense claim');
  await expect(page.getByLabel('Upload Receipt',{exact:true})).toBeVisible();
  await expect(page.getByLabel('Camera Photo',{exact:true})).toHaveAttribute('capture','environment');
  await page.getByRole('button',{name:'Expense category',exact:true}).click();
  await page.getByRole('button',{name:'Food',exact:true}).click();
  await page.getByLabel('Expense date', { exact: true }).fill('2026-01-10');
  await page.getByLabel('Business purpose', { exact: true }).fill('Synthetic clinic lunch');
  await page.getByLabel('Geography code', { exact: true }).fill('WEST');
  await page.getByLabel('Travel type code', { exact: true }).fill('FIELD');
  await page.getByLabel('Actual amount', { exact: true }).fill('125.50');
  if(checkFiles)await page.getByLabel('Upload Receipt',{exact:true}).setInputFiles({
    name:'synthetic-receipt.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n% synthetic travel receipt\n'),
  });
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Synthetic expense claim' })).toBeVisible();
  await page.getByText(checkFiles?'Private attachments (1)':'Private attachments (0)', { exact: true }).click();
  if(checkFiles)await expect(page.getByText('synthetic-receipt.pdf · Available')).toBeVisible();
  const receiptCamera = page.getByLabel('Take Photo of Receipt');
  await expect(receiptCamera).toHaveAttribute('capture', 'environment');
  await receiptCamera.setInputFiles({ name: 'synthetic-camera.png', mimeType: 'image/png', buffer: Buffer.from('synthetic selection') });
  await expect(page.getByText('Selected synthetic-camera.png', { exact: true })).toBeVisible();
  await page.getByLabel('Add receipt').setInputFiles({
    name: 'synthetic-import.webp', mimeType: 'image/webp',
    buffer: Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64'),
  });
  await expect(page.getByText('Selected synthetic-import.webp', { exact: true })).toBeVisible();

  await page.reload();
  await openExpenses();
  await page.getByRole('button',{name:'Claims',exact:true}).click();
  await page.getByRole('button', { name: 'Synthetic expense claim', exact: true }).click();
  await page.getByRole('button', { name: 'Edit draft', exact: true }).click();
  await expect(page.getByLabel('Actual amount', { exact: true })).toHaveValue('125.50');
  if(checkFiles)await expect(page.getByRole('group',{name:'Receipt attachment'}).getByRole('button',{name:'synthetic-receipt.pdf'})).toHaveAttribute('aria-pressed','true');
  await page.getByRole('dialog').getByRole('button',{name:'Close dialog'}).click();
  await page.getByRole('button',{name:'Daily',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'Log Expense'})).toHaveCount(0);
  await page.getByRole('button',{name:'Log Expense',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Log Expense',exact:true})).toBeVisible();
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 2000;
    canvas.height = 1200;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,2000,1200);
    ctx.fillStyle='black';ctx.font='90px Arial';
    ['Synthetic Hotel','Grand Total INR 450.00'].forEach((line,i)=>ctx.fillText(line,80,200+i*180));
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.getByLabel('Receipt camera',{exact:true}).setInputFiles({
    name:'synthetic-camera.png', mimeType:'image/png', buffer:Buffer.from(image,'base64'),
  });
  await expect(page.getByText('synthetic-camera.jpg',{exact:true})).toBeVisible();
  const thumbnail = page.getByRole('img',{name:'Receipt preview',exact:true});
  await expect.poll(()=>thumbnail.evaluate(element=>element.naturalWidth)).toBe(1600);
  await expect(page.getByLabel('Amount (₹)',{exact:true})).toHaveValue('450.00',{timeout:30000});
  await page.getByRole('button',{name:'Remove receipt',exact:true}).click();
  await page.getByRole('dialog',{name:'Log Expense'}).getByRole('button',{name:'Fuel',exact:true}).click();
  await page.getByLabel(/Own vehicle/).check();
  await page.getByRole('button',{name:/Two-Wheeler/}).click();
  await page.getByLabel('Travel from',{exact:true}).fill('Synthetic office');
  await page.getByLabel('Travel to',{exact:true}).fill('Synthetic hospital');
  await page.getByLabel('Start odometer (km)').fill('100');
  await page.getByLabel('End odometer (km)').fill('124.5');
  await expect(page.getByLabel('Calculated amount (₹)',{exact:true})).toHaveValue('110.25');
  await page.getByRole('button',{name:/Car.*km/}).click();
  await expect(page.getByLabel('Calculated amount (₹)',{exact:true})).toHaveValue('245.00');
  await page.getByLabel('Business purpose / Notes',{exact:true}).fill('Synthetic mileage test');
  await page.getByRole('button',{name:'Save Draft',exact:true}).click();
  await expect(page.getByRole('button',{name:'Synthetic office → Synthetic hospital',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Meal',exact:true}).click();
  await expect(page.getByLabel('Travel to')).toHaveCount(0);
  await page.getByLabel('Vendor / Merchant',{exact:true}).fill('Synthetic standalone meal');
  await page.getByLabel('Business purpose / Notes',{exact:true}).fill('Synthetic field visit');
  await page.getByLabel('Amount (₹)',{exact:true}).fill('75.00');
  if(checkFiles){
    await page.getByLabel('Receipt camera',{exact:true}).setInputFiles({
      name:'queued-meal.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')});
    await expect(page.getByRole('button',{name:'Save Draft',exact:true})).toBeEnabled({timeout:30000});
  }
  await page.context().setOffline(true);
  await page.getByRole('button',{name:'Save Draft',exact:true}).click();
  await expect(page.getByText('Local drafts',{exact:true})).toBeVisible();
  await page.context().setOffline(false);
  await expect(page.getByRole('button',{name:'Synthetic standalone meal',exact:true})).toBeVisible();
  if(checkFiles){
    await expect(page.getByText('Local drafts',{exact:true})).toHaveCount(0);
    await expect(page.getByRole('img',{name:'Receipt',exact:true})).toBeVisible();
  }
  await page.getByRole('button',{name:'View All',exact:true}).click();
  await page.getByRole('button',{name:'Submit All Drafts for Approval',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('No published expense policy covers the service date');
  execFileSync('docker',['exec','-i','supabase_db_avi-salesconnect-local','psql','-X','-v','ON_ERROR_STOP=1',
    '-U','postgres','-d','postgres','-q'], {
    stdio:['pipe','pipe','pipe'],
    input:`insert into private.operating_policy_versions(organization_id,section,revision,effective_on,settings,published_by)
      select organization_id,'expense',1,date '2026-01-01',
        jsonb_build_object('rules',private.default_expense_rules(),'routes','[]'::jsonb),id
      from public.memberships where organization_id='${email[2]}';`,
  });
  await page.getByRole('button',{name:'Submit All Drafts for Approval',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'Submitted 1 claim'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Submit All Drafts for Approval',exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Synthetic standalone meal',exact:true})).toBeVisible();
  await expect(page.locator('.expense-workspace select')).toHaveCount(0);
  await page.getByRole('button',{name:'Reports',exact:true}).click();
  await expect(page.getByText('Total Expenses Submitted',{exact:true})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
