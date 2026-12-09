import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {expect,test} from '@playwright/test';
import {jsPDF} from 'jspdf';

const button=(root,name)=>root.getByRole('button',{name,exact:true});
const dialog=(page,name)=>page.getByRole('dialog',{name,exact:true});
async function signIn(page,path,admin) {
  const account=execFileSync(process.execPath,['scripts/bootstrap-local.mjs','--disposable',...(admin?['--pilot-admin']:[])],
    {encoding:'utf8',stdio:['ignore','pipe','pipe']});
  await page.goto(path);
  await page.getByLabel('Email',{exact:true}).fill(/^Email: (.+)$/m.exec(account)[1]);
  await page.getByLabel('Password',{exact:true}).fill(/^Password: (.+)$/m.exec(account)[1]);
  await button(page,'Sign in').click();
}
function watchErrors(page) {
  const errors=[];
  page.on('pageerror',message=>errors.push(message.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text()+' '+message.location().url);});
  return errors;
}
function pdf(name) {
  const document=new jsPDF();
  document.text('Synthetic catalogue PDF',20,20);
  return {name,mimeType:'application/pdf',buffer:Buffer.from(document.output('arraybuffer'))};
}
const png={name:'synthetic-product.png',mimeType:'image/png',
  buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/t54AAAAASUVORK5CYII=','base64')};
const tiff={name:'synthetic-product.tiff',mimeType:'image/tiff',buffer:Buffer.from([0x49,0x49,42,0,8,0,0,0,0,0,0,0,0,0])};

test('catalogue uploads, previews and replaces private attachments',async({page})=>{
  test.skip(process.env.TEST_LOCAL_FILE_EDGE!=='yes');
  test.setTimeout(110_000);
  const errors=watchErrors(page);
  await signIn(page,'/products',true);
  await button(page,'Add Product').click();
  const editor=dialog(page,'Add product');
  const code='SYN-ATTACH-'+Date.now();
  const name='Synthetic catalogue device '+code;
  await editor.getByLabel('Product code (SKU)').fill(code);
  await editor.getByLabel('Model number').fill('SYN-100');
  await editor.getByLabel('Product name',{exact:true}).fill(name);
  await editor.getByLabel('Category',{exact:true}).fill('Synthetic Medical Devices');
  await editor.getByLabel('Specifications PDFs').setInputFiles({...pdf('wrong.pdf'),mimeType:'image/png'});
  await expect(editor.getByRole('alert')).toContainText('Choose a PDF');
  await editor.getByLabel('Specifications PDFs').setInputFiles(pdf('synthetic-specs.pdf'));
  await editor.getByLabel('Brochure PDFs').setInputFiles([pdf('synthetic-brochure.pdf'),pdf('synthetic-brochure-two.pdf')]);
  await editor.getByLabel('Other PDF documents').setInputFiles(pdf('synthetic-manual.pdf'));
  await editor.getByLabel('Choose or drop product photos').setInputFiles([png,tiff]);
  await expect(editor.getByText('TIFF image',{exact:true})).toBeVisible();
  await button(editor,'Save').click();
  await expect(editor).toBeHidden({timeout:30_000});
  await expect(page.getByRole('heading',{name:new RegExp(name)})).toBeVisible();
  await button(page,'synthetic-specs').click();
  const preview=dialog(page,'synthetic-specs.pdf');
  await expect(preview.getByText('1 of 1')).toBeVisible();
  const downloaded=page.waitForEvent('download');
  await button(preview,'Download PDF').click();
  expect((await readFile(await (await downloaded).path())).subarray(0,5).toString()).toBe('%PDF-');
  await button(preview,'Close dialog').click();
  await button(page,'Edit Product').click();
  const edit=page.getByRole('dialog',{name:/Edit product/});
  const manual=edit.locator('.product-file-row').filter({hasText:'synthetic-manual.pdf'});
  await manual.getByLabel('Document label').fill('Synthetic service manual');
  await manual.getByLabel('Replace PDF').setInputFiles(pdf('synthetic-replacement.pdf'));
  await edit.locator('.product-file-row').filter({hasText:'synthetic-brochure-two.pdf'}).getByRole('button',{name:'Remove document'}).click();
  await edit.locator('.product-file-row').filter({hasText:'synthetic-product.tiff'}).getByRole('button',{name:'Remove photo'}).click();
  await button(edit,'Save').click();
  await expect(edit).toBeHidden({timeout:20_000});
  await button(page,'Media & Brochure').click();
  await expect(button(page,'Synthetic service manual')).toBeVisible();
  await expect(button(page,'synthetic-brochure-two')).toHaveCount(0);
  await expect(page.getByLabel('Open photo 2')).toHaveCount(0);
  await button(page,'Synthetic service manual').click();
  await expect(dialog(page,'synthetic-replacement.pdf')).toBeVisible();
  await button(dialog(page,'synthetic-replacement.pdf'),'Close dialog').click();
  await page.goto('/products');
  const card=page.locator('.product-card').filter({hasText:name});
  await expect(card.locator('img[src^="blob:"]')).toBeVisible();
  await button(card,'Brochure').click();
  await expect(dialog(page,'synthetic-brochure.pdf')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

for(const admin of [true,false]){
  test(`${admin?'Admin':'Salesperson'} CRM directory delete actions`,async({page},info)=>{
    test.setTimeout(75_000);
    const errors=watchErrors(page);
    const name='Synthetic account '+Date.now();
    await signIn(page,'/customers',admin);
    await button(page,'Add Customer').click();
    const create=dialog(page,'Add Customer');
    await create.getByLabel('Customer name',{exact:true}).fill(name);
    await create.getByLabel('City',{exact:true}).fill('Mumbai');
    await button(create,'Save customer').click();
    await expect(page.getByRole('heading',{name,exact:true})).toBeVisible();
    await page.goto('/customers');
    await expect(button(page,name)).toBeVisible();
    const customerDelete=button(page,'Delete customer '+name);
    if(admin){
      await customerDelete.click();
      const confirmation=dialog(page,'Delete customer');
      await expect(confirmation).toContainText(name);
      await button(confirmation,'Cancel').click();
      await expect(button(page,name)).toBeVisible();
      await customerDelete.click();
      await button(confirmation,'Delete customer').click();
      await expect(button(page,name)).toHaveCount(0);
    }else{
      await expect(customerDelete).toHaveCount(0);
    }
    await page.goto('/leads');
    await expect(page.getByRole('heading',{name:'Hospital & Institutional Leads'})).toBeVisible();
    if(info.project.name==='phone')await button(page,'Add New Lead').click();
    else await page.locator('summary').filter({hasText:'Add New Lead'}).click();
    await button(page,'Manual Lead Entry').click();
    const editor=dialog(page,'Add New Lead');
    const lead='Synthetic lead '+Date.now();
    await editor.getByLabel('Lead source').selectOption({label:'Company website'});
    await editor.getByLabel('Hospital / Organization Name').fill(lead);
    await editor.getByLabel('Email address').fill('synthetic@example.invalid');
    await button(editor,'Create Lead').click();
    await expect(page.getByRole('heading',{name:lead,exact:true})).toBeVisible();
    await page.goto('/leads');
    await expect(button(page,lead)).toBeVisible();
    const leadDelete=button(page,'Delete lead '+lead);
    if(admin){
      await leadDelete.click();
      const confirmation=dialog(page,'Delete Lead');
      await expect(confirmation).toContainText(lead);
      await button(confirmation,'Delete Lead').click();
      await expect(button(page,lead)).toHaveCount(0);
    }else{
      await expect(leadDelete).toHaveCount(0);
    }
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
}
