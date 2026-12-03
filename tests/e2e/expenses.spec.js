import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

test('an employee saves a travel draft and an itemized claim across reload', async ({ page },info) => {
  const checkFiles=process.env.TEST_LOCAL_FILE_EDGE==='yes'&&info.project.name==='desktop';
  const account = execFileSync(process.execPath, ['scripts/bootstrap-local.mjs', '--disposable',...(checkFiles?['--file-access']:[])], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  const email = /^Email: (.+)$/m.exec(account)?.[1];
  const password = /^Password: (.+)$/m.exec(account)?.[1];
  if (!email || !password) throw new Error('Synthetic account setup did not return sign-in details.');

  await page.goto('/');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();

  async function openExpenses() {
    if ((page.viewportSize()?.width ?? 0) < 768) {
      await page.getByRole('navigation',{name:'Mobile navigation'}).getByRole('button',{name:'More',exact:true}).click();
      await page.getByRole('dialog',{name:'More',exact:true}).getByRole('button',{name:'Travel & Expenses',exact:true}).click();
    } else await page.getByRole('navigation', { name: 'SalesConnect' }).getByRole('button', { name: 'Travel & Expenses', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Travel & expenses', exact: true })).toBeVisible();
  }
  await openExpenses();
  await page.getByRole('button', { name: 'Travel Requests', exact: true }).click();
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

  await page.getByRole('button', { name: 'My claims', exact: true }).click();
  await page.getByRole('button', { name: 'New claim', exact: true }).click();
  await page.getByLabel('Title', { exact: true }).fill('Synthetic expense claim');
  await expect(page.getByLabel('Upload Receipt',{exact:true})).toBeVisible();
  await expect(page.getByLabel('Camera Photo',{exact:true})).toHaveAttribute('capture','environment');
  await page.getByRole('combobox', { name:'Expense category', exact:true }).selectOption('FOOD');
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
  await page.getByRole('button', { name: 'Synthetic expense claim', exact: true }).click();
  await page.getByRole('button', { name: 'Edit draft', exact: true }).click();
  await expect(page.getByLabel('Actual amount', { exact: true })).toHaveValue('125.50');
  if(checkFiles)await expect(page.getByLabel('Receipt attachment').locator('option:checked')).toHaveText('synthetic-receipt.pdf');
  await page.getByRole('button',{name:'Expense Entries',exact:true}).click();
  await page.getByRole('button',{name:'Log expense',exact:true}).click();
  await page.getByLabel('Title',{exact:true}).fill('Synthetic standalone meal');
  await page.getByRole('combobox',{name:'Expense category',exact:true}).selectOption('FOOD');
  await page.getByLabel('Business purpose',{exact:true}).fill('Synthetic field visit');
  await page.getByLabel('Geography code',{exact:true}).fill('WEST');
  await page.getByLabel('Travel type code',{exact:true}).fill('FIELD');
  await page.getByLabel('Actual amount',{exact:true}).fill('75.00');
  await page.getByRole('button',{name:'Save draft',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Synthetic standalone meal',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Group into a claim',exact:true}).click();
  await page.getByRole('combobox',{name:'Claim frequency',exact:true}).selectOption('Monthly');
  await page.getByRole('checkbox',{name:/Synthetic standalone meal/}).check();
  await page.getByRole('button',{name:'Create grouped claim'}).click();
  await expect(page.getByRole('heading',{name:/EXP-[0-9]{4}-[A-Z]{3}-[A-F0-9]{8}/})).toBeVisible();
  await page.getByRole('button',{name:'Dashboard & Reports',exact:true}).click();
  await expect(page.getByText('Total Expenses Submitted',{exact:true})).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
