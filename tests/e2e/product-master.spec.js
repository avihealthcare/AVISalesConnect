import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {expect,test} from '@playwright/test';
import {read,utils} from 'xlsx';

test('catalogue imports products, shows priced slabs and prepares a revocable brochure link',async({page,browser,baseURL},testInfo)=>{
  test.setTimeout(90_000);
  page.setDefaultTimeout(10_000);
  const suffix=testInfo.project.name+'-'+Date.now();
  const sku='SYN-'+suffix;
  const productName='Synthetic Product '+suffix;
  const listName='Synthetic Hospital Rates '+suffix;
  const account=execFileSync(process.execPath,['scripts/bootstrap-local.mjs','--disposable','--pilot-admin'],{
    encoding:'utf8',stdio:['ignore','pipe','pipe'],
  });
  await page.goto('/products');
  await page.getByLabel('Email',{exact:true}).fill(/^Email: (.+)$/m.exec(account)[1]);
  await page.getByLabel('Password',{exact:true}).fill(/^Password: (.+)$/m.exec(account)[1]);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Product Catalogue',exact:true})).toBeVisible();
  const sidebar=page.getByRole('navigation',{name:'SalesConnect',exact:true});
  for (const name of ['Quotations','Installed Equipment','Sales Targets','Sales Orders','Opportunities','Reports']) {
    await expect(sidebar.getByRole('button',{name,exact:true})).toHaveCount(0);
  }
  for(const path of ['/opportunities/saved','/reports']){
    await page.goto(path);
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole('heading',{name:'Executive Sales & Field Operations Overview'})).toBeVisible();
  }
  const customerName='Synthetic Demo Hospital '+suffix;
  await page.goto('/customers');
  await page.getByRole('button',{name:'Add Customer',exact:true}).click();
  await page.getByLabel('Customer name',{exact:true}).fill(customerName);
  await page.getByLabel('City',{exact:true}).fill('Mumbai');
  await page.getByRole('button',{name:'Save customer',exact:true}).click();
  await expect(page.getByRole('heading',{name:customerName,exact:true})).toBeVisible();
  await page.goto('/products');
  await page.getByText('Import / Export',{exact:true}).click();
  await page.getByRole('button',{name:'Import CSV or Excel'}).click();
  await page.getByLabel('CSV or Excel file').setInputFiles({
    name:'synthetic-products.csv',mimeType:'text/csv',
    buffer:Buffer.from('product_code,product_name,product_category,model_number,standard_selling_price,min_authorised_selling_price,gst_rate,hsn_code\n'+sku+','+productName+',Neonatal Warmers,SYN-A,300,200,12,00189099'),
  });
  await page.getByRole('button',{name:'Import products',exact:true}).click();
  await expect(page.getByText('1 product saved.')).toBeVisible();
  await page.getByRole('button',{name:'Table',exact:true}).click();
  await expect(page.getByRole('columnheader',{name:'Minimum price'})).toBeVisible();
  await page.getByRole('button',{name:'Price Lists',exact:true}).click();
  await page.getByRole('button',{name:'Add price list',exact:true}).click();
  const list=page.getByRole('dialog',{name:'Add price list'});
  await list.getByLabel('Price list name').fill(listName);
  await list.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'Price Lists'}).getByText(listName,{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Close dialog'}).click();

  await page.getByRole('row').filter({hasText:productName}).getByRole('button',{name:'View Details',exact:true}).click();
  await page.getByRole('button',{name:'Edit Product',exact:true}).click();
  const editor=page.getByRole('dialog',{name:/Edit product/});
  await editor.getByRole('button',{name:'Add document'}).click();
  await editor.getByLabel('Document title').fill('Synthetic approved brochure');
  await editor.getByLabel('HTTPS document URL').fill('https://example.invalid/synthetic.pdf');
  await editor.getByLabel('Approved for sharing').check();
  await editor.getByRole('button',{name:'Save',exact:true}).click();
  await page.getByRole('button',{name:'Pricing & Slabs',exact:true}).click();
  await page.getByRole('button',{name:'Add Quantity Slab'}).click();
  const tier=page.getByRole('dialog',{name:'Add quantity slab'});
  await tier.getByLabel('Price list').selectOption({label:listName+' · INR'});
  await tier.getByLabel('Unit price').fill('250');
  await tier.getByLabel('Effective from').fill('2026-01-01');
  await tier.getByRole('button',{name:'Save',exact:true}).click();
  await expect(page.getByText(/₹250\.00 per unit/)).toBeVisible();
  await page.getByRole('button',{name:'Share literature',exact:true}).click();
  const share=page.getByRole('dialog',{name:'Share Product Literature'});
  await share.getByLabel('Recipient email').fill('synthetic@example.invalid');
  await share.getByRole('button',{name:'Prepare share'}).click();
  const href=await share.getByRole('link',{name:'Open email draft'}).getAttribute('href');
  const shared=decodeURIComponent(href).match(/\/literature\/([0-9a-f]{64})/)[0];
  const external=await browser.newPage();
  await external.goto(new URL(shared,baseURL).href);
  await expect(external.getByRole('link',{name:'Open approved document'})).toHaveAttribute('href','https://example.invalid/synthetic.pdf');
  await external.close();
  await share.getByRole('button',{name:'Close dialog'}).click();
  await page.getByRole('button',{name:'Product Catalogue',exact:false}).filter({hasText:'←'}).click();
  await page.getByRole('combobox',{name:'Price List',exact:true}).selectOption({label:listName});
  await expect(page.getByRole('row').filter({hasText:productName})).toContainText('₹250.00');
  const priceHeader=page.getByRole('columnheader',{name:'Price',exact:true});
  await priceHeader.getByRole('button').click();
  await expect(page.locator('th[aria-sort="ascending"]')).toContainText('Price');
  await page.getByRole('button',{name:'Grid',exact:true}).click();
  await expect(page.getByText('From ₹250.00')).toBeVisible();
  await expect(page.getByRole('link',{name:'Brochure',exact:true})).toHaveAttribute('href','https://example.invalid/synthetic.pdf');
  const transfer=page.getByText('Import / Export',{exact:true});
  if(!await page.getByRole('button',{name:'Export Excel'}).isVisible())await transfer.click();
  const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Export Excel'}).click()]);
  const workbook=read(await readFile(await download.path()));
  const rows=utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]],{header:1});
  expect(rows.find(row=>row[0]===sku)).toContain('00189099');
  await page.getByLabel('User profile').click();
  await page.getByRole('button',{name:'Switch to dark mode',exact:true}).click();
  await expect(page.locator('.sales-shell')).toHaveAttribute('data-theme','dark');
  await page.getByRole('button',{name:'View Specs',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Commercial & Tax Details'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth)).toBe(false);
  await page.getByRole('button',{name:'Request Demo',exact:true}).click();
  const request=page.getByRole('dialog',{name:'Request Demonstration',exact:true});
  await expect(request.locator('select[name=product_id] option:checked')).toHaveText(productName);
  await expect(request.getByLabel('Customer site')).toHaveCount(0);
  await request.getByLabel('Hospital or customer').selectOption({label:customerName});
  await expect(request.getByText(/Expected return:/)).toBeVisible();
  await request.getByLabel('Purpose / Clinical Objective').fill('Synthetic neonatal demonstration');
  await request.getByRole('button',{name:'Submit Request',exact:true}).click();
  await expect(page).toHaveURL(/\/demonstrations\/[a-f0-9-]+$/);
  await expect(page.getByRole('heading',{name:customerName,exact:true})).toBeVisible();
  await expect(page.getByRole('list',{name:'Demonstration lifecycle'}).locator('[aria-current="step"]')).toContainText('Approval Pending');
  await expect(page.getByRole('heading',{name:'Activity Timeline'})).toBeVisible();
  await page.getByRole('button',{name:'← All demonstrations',exact:true}).click();
  await page.getByLabel('Filter equipment or model').selectOption({label:productName});
  const pipelineRow=page.getByRole('row').filter({hasText:customerName});
  await expect(pipelineRow).toContainText('Approval Pending');
  await expect(pipelineRow.getByRole('button',{name:'Approve',exact:true})).toHaveCount(0);
  await expect(pipelineRow.getByRole('button',{name:'View Details',exact:true})).toBeVisible();
});
