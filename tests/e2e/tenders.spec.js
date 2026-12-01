import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {expect,test} from '@playwright/test';
import {read,utils} from 'xlsx';

test('registers a tender with catalogue lines, compliance, pricing and task reminders',async({page})=>{
  test.setTimeout(90_000);
  const suffix=Date.now();
  const productName='Synthetic IW5000 '+suffix;
  const bidReference='GEM-SYNTH-'+suffix;
  const account=execFileSync(process.execPath,['scripts/bootstrap-local.mjs','--disposable','--pilot-admin'],{
    encoding:'utf8',stdio:['ignore','pipe','pipe'],
  });
  await page.goto('/products');
  await page.getByLabel('Email',{exact:true}).fill(/^Email: (.+)$/m.exec(account)[1]);
  await page.getByLabel('Password',{exact:true}).fill(/^Password: (.+)$/m.exec(account)[1]);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('button',{name:'Add Product',exact:true}).click();
  const productEditor=page.getByRole('dialog',{name:'Add product'});
  await productEditor.getByLabel('Product name').fill(productName);
  await productEditor.getByLabel('Product code').fill('SYN-TENDER-'+suffix);
  await productEditor.getByLabel('Model number').fill('SYN-IW5000');
  await productEditor.getByRole('combobox',{name:'Category',exact:true}).fill('Neonatal Warmers');
  await productEditor.getByLabel('Technical summary').fill('Synthetic manufacturer specification');
  await productEditor.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.getByRole('heading',{name:productName,exact:true})).toBeVisible();

  await page.goto('/tenders');
  await expect(page.getByRole('heading',{name:'Government & Institutional Tenders'})).toBeVisible();
  await page.getByRole('button',{name:'Add New Tender',exact:true}).click();
  const editor=page.getByRole('dialog',{name:'Add New Tender'});
  await editor.getByLabel('Procuring authority').fill('Synthetic Medical Procurement Board');
  await editor.getByLabel('Bid reference').fill(bidReference);
  await editor.getByLabel('Tender title').fill('Synthetic Neonatal Equipment Tender');
  await editor.getByLabel('State',{exact:true}).fill('Maharashtra');
  await editor.getByLabel('Priority').selectOption('High');
  const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date());
  const after=count=>new Date(Date.parse(day+'T00:00:00Z')+count*86_400_000).toISOString().slice(0,10)+'T12:00';
  await editor.getByLabel('Submission deadline',{exact:true}).fill(after(9));
  await editor.getByLabel('Pre-bid meeting').fill(after(6));
  await editor.getByLabel('Estimated tender value (₹)').fill('1250000');
  await editor.getByRole('button',{name:'Save tender',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Synthetic Neonatal Equipment Tender',exact:true})).toBeVisible();
  await expect(page).toHaveURL(/\/tenders\/[a-f0-9-]{36}$/);
  await expect(page.getByRole('navigation',{name:'Tender details'}).getByRole('button')).toHaveCount(14);
  await page.getByRole('button',{name:'Product Requirements',exact:true}).click();
  await page.getByRole('button',{name:'Add Product Line',exact:true}).click();
  await page.getByLabel('AVI catalogue model').selectOption({label:productName});
  await page.getByLabel('Required quantity').fill('4');
  await page.getByLabel('Unit estimated price (₹)').fill('50000');
  await page.getByRole('button',{name:'Add Product Line',exact:true}).last().click();
  await expect(page.getByRole('row',{name:/Neonatal Warmers.*Synthetic IW5000/})).toContainText('₹2,00,000');

  await page.getByRole('button',{name:'Technical Compliance',exact:true}).click();
  await page.getByText('Add or update compliance rows',{exact:true}).click();
  await page.getByRole('combobox',{name:'Product line',exact:true}).selectOption({label:productName+' × 4'});
  await page.getByRole('button',{name:'Fill offered specification from catalogue'}).click();
  await expect(page.getByLabel('Offered specification')).toHaveValue('Synthetic manufacturer specification');
  await page.getByRole('button',{name:'Paste CSV',exact:true}).click();
  await page.getByRole('combobox',{name:'Product line',exact:true}).selectOption({label:productName+' × 4'});
  await page.getByLabel('CSV rows').fill('01,Temperature monitoring,Continuous,Continuous,Complied,,Synthetic only');
  await page.getByRole('button',{name:'Save compliance'}).click();
  await expect(page.getByRole('row',{name:/Temperature monitoring/})).toContainText('Complied');
  const [excel]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Export Excel',exact:true}).click()]);
  const workbook=read(await readFile(await excel.path()));
  expect(utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]],{header:1})[1]).toContain('Temperature monitoring');
  const [pdf]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Export Branded PDF',exact:true}).click()]);
  expect((await readFile(await pdf.path())).subarray(0,5).toString()).toBe('%PDF-');

  await page.getByRole('button',{name:'Financial Bid',exact:true}).click();
  await page.getByRole('button',{name:'Save financial bid',exact:true}).click();
  await page.getByLabel('Base price').fill('100000');
  await page.getByLabel('GST',{exact:true}).fill('18000');
  await page.getByRole('button',{name:'Save financial bid',exact:true}).last().click();
  await expect(page.getByText('₹1,18,000',{exact:true})).toBeVisible();

  await page.getByRole('button',{name:'Eligibility Checklist',exact:true}).click();
  await expect(page.getByText('Manufacturing Licence (CDSCO MD-5/MD-9)',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Back to tender register'}).click();
  await page.getByLabel('Search tenders').fill('IW5000');
  await expect(page.getByRole('row',{name:new RegExp(bidReference)})).toContainText('High');
  await page.getByRole('combobox',{name:'State',exact:true}).selectOption('Maharashtra');
  await expect(page.getByRole('row',{name:new RegExp(bidReference)})).toBeVisible();
  const overflow=await page.evaluate(()=>{
    if(document.documentElement.scrollWidth<=window.innerWidth)return [];
    return [...document.querySelectorAll('body *')].filter(element=>!element.closest('.table-scroll')&&
      element.getBoundingClientRect().right>window.innerWidth+1)
      .slice(0,8).map(element=>[element.tagName,element.className,Math.round(element.getBoundingClientRect().right)]);
  });
  expect(overflow).toEqual([]);

  await page.goto('/tasks');
  await page.getByRole('button',{name:'Upcoming Tasks'}).click();
  await expect(page.getByText('Bid submission · '+bidReference,{exact:true})).toHaveCount(2);
  await expect(page.getByText('Pre-bid meeting · '+bidReference,{exact:true})).toHaveCount(2);
});
