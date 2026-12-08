import {execFileSync} from 'node:child_process';
import {expect,test} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {jsPDF} from 'jspdf';

test('registers a tender and manages draft requirements, clarifications and bid details',async({page},info)=>{
  test.setTimeout(90_000);
  const withFiles=process.env.TEST_LOCAL_FILE_EDGE==='yes'&&info.project.name==='desktop';
  const makePdf=name=>{
    const pdf=new jsPDF();
    pdf.text('Synthetic production-free tender file',20,25);
    return {name,mimeType:'application/pdf',buffer:Buffer.from(pdf.output('arraybuffer'))};
  };
  const suffix=Date.now();
  const bidReference='GEM-SYNTH-'+suffix;
  const account=execFileSync(process.execPath,['scripts/bootstrap-local.mjs','--disposable','--pilot-admin'],{
    encoding:'utf8',stdio:['ignore','pipe','pipe'],
  });
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  await page.goto('/tenders');
  await page.getByLabel('Email',{exact:true}).fill(/^Email: (.+)$/m.exec(account)[1]);
  await page.getByLabel('Password',{exact:true}).fill(/^Password: (.+)$/m.exec(account)[1]);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Government & Institutional Tenders'})).toBeVisible();
  await page.getByRole('button',{name:'Add New Tender',exact:true}).click();
  const editor=page.getByRole('dialog',{name:'Add New Tender'});
  await expect(editor.getByRole('button',{name:'Save Tender',exact:true})).toHaveCount(1);
  await expect(editor.getByRole('heading',{name:'Key Milestones & Deadlines'})).toBeVisible();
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
  await editor.getByRole('button',{name:'Save Tender',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Synthetic Neonatal Equipment Tender',exact:true})).toBeVisible();
  await expect(page).toHaveURL(/\/tenders\/[a-f0-9-]{36}$/);
  const choose=name=>page.getByRole('navigation',{name:'Tender details'}).getByRole('button',{name,exact:true}).click();
  const btn=(name,root=page)=>root.getByRole('button',{name,exact:true});
  const dialog=name=>page.getByRole('dialog',{name,exact:true});
  await expect(page.getByRole('navigation',{name:'Tender details'}).getByRole('button')).toHaveCount(8);
  await choose('Product Requirements');
  await btn('+ Add Product Requirement').click();
  const requirement=dialog('Add Product Requirement');
  await requirement.getByLabel('Product Name',{exact:true}).fill('Custom Radiant Warmer');
  await requirement.getByLabel('Quoted Model').fill('IW5000');
  await requirement.getByLabel('Quantity',{exact:true}).fill('4');
  await requirement.getByLabel('Quoted Price (₹)').fill('50000');
  await expect(requirement.locator('input[type=file]')).toHaveCount(2);
  if(withFiles){
    await requirement.getByLabel('Specifications PDF',{exact:true}).setInputFiles(makePdf('synthetic-specifications.pdf'));
    await requirement.getByLabel('Technical Compliance PDF',{exact:true}).setInputFiles(makePdf('synthetic-compliance.pdf'));
  }
  await btn('Save',requirement).click();
  const item=page.getByRole('row').filter({hasText:'Custom Radiant Warmer'});
  await expect(item).toContainText('₹50,000');
  if(withFiles){
    await btn('synthetic-specifications.pdf',item).click();
    const preview=dialog('synthetic-specifications.pdf');
    const [download]=await Promise.all([page.waitForEvent('download'),btn('Download PDF',preview).click()]);
    expect((await readFile(await download.path())).subarray(0,5).toString()).toBe('%PDF-');
    await btn('Close dialog',preview).click();
    await expect(btn('synthetic-compliance.pdf',item)).toBeVisible();
  }
  await expect(page.getByText('₹2,00,000',{exact:true})).toBeVisible();
  await btn('Edit',item).click();
  const edit=dialog('Edit Product Requirement');
  await expect(edit.getByLabel('Product Name',{exact:true})).toHaveValue('Custom Radiant Warmer');
  await edit.getByLabel('Quantity',{exact:true}).fill('3');
  await btn('Save',edit).click();
  await expect(page.getByText('₹1,50,000',{exact:true})).toBeVisible();
  await choose('Pre-Bid Clarifications');
  await btn('+ Add Clarification').click();
  const clarification=dialog('Add Pre-Bid Clarification');
  await clarification.getByLabel('Specification issue').fill('Synthetic issue');
  await clarification.getByLabel('Requested change').fill('Clarify fixture requirement');
  await clarification.getByLabel('Responsible person').fill('Synthetic Owner');
  await expect(clarification.getByLabel('Pre-Bid Letter (PDF)')).toBeVisible();
  if(withFiles)await clarification.getByLabel('Pre-Bid Letter (PDF)').setInputFiles(makePdf('synthetic-prebid.pdf'));
  await btn('Save',clarification).click();
  const prebid=page.getByRole('row').filter({hasText:'Synthetic issue'});
  await expect(prebid).toBeVisible();
  if(withFiles)await expect(btn('View / Download Pre-Bid Letter (PDF)',prebid)).toBeVisible();
  await btn('Edit',prebid).click();
  const change=dialog('Edit Pre-Bid Clarification');
  await change.getByLabel('Technical / clinical justification').fill('Updated synthetic notes');
  await btn('Save',change).click();
  await expect(prebid).toContainText('Updated synthetic notes');
  await choose('Financial Bid');
  await btn('+ Add Financial Bid').click();
  const bid=dialog('Add Financial Bid');
  await bid.getByLabel('Base Amount (₹)').fill('100000');
  await bid.getByLabel('GST / Taxes (₹)').fill('18000');
  await bid.getByRole('combobox',{name:'L1/L2/L3 Rank Status'}).selectOption('L1');
  await expect(bid.getByRole('status')).toContainText('₹1,18,000');
  if(withFiles)await bid.getByLabel('Financial Bid Document PDF').setInputFiles(makePdf('synthetic-financial-bid.pdf'));
  await btn('Save',bid).click();
  const bidRow=page.getByRole('row').filter({hasText:'₹1,18,000'});
  await expect(bidRow).toBeVisible();
  if(withFiles)await expect(btn('synthetic-financial-bid.pdf',bidRow)).toBeVisible();
  await btn('Edit',bidRow).click();
  const bidEdit=dialog('Edit Financial Bid');
  await bidEdit.getByLabel('GST / Taxes (₹)').fill('17000');
  await btn('Save',bidEdit).click();
  await btn('Delete',page.getByRole('row').filter({hasText:'₹1,17,000'})).click();
  await btn('Confirm Delete',dialog('Delete Financial Bid')).click();
  await expect(page.getByText('No financial bid recorded.',{exact:true})).toBeVisible();
  await choose('Documents');
  await page.getByText('Submission readiness and evidence review',{exact:true}).click();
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

  await page.getByRole('row',{name:new RegExp(bidReference)}).getByRole('button',{name:'Open tender'}).click();
  await choose('Product Requirements');
  await btn('Delete',item).click();
  await btn('Confirm Delete',dialog('Delete Product Requirement')).click();
  await expect(page.getByText('No product requirements recorded.',{exact:true})).toBeVisible();
  expect(errors).toEqual([]);

  await page.goto('/tasks');
  await page.getByRole('button',{name:'Upcoming',exact:true}).click();
  await expect(page.getByText('Bid submission · '+bidReference,{exact:true})).toHaveCount(2);
  await expect(page.getByText('Pre-bid meeting · '+bidReference,{exact:true})).toHaveCount(2);
});
