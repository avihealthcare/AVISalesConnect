import {readFile} from 'node:fs/promises';
import {read,utils,write} from 'xlsx';
import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

test('staff signs in by email and saves a linked customer and lead', async ({ page }, info) => {
  test.setTimeout(65_000);
  const checkFiles = process.env.TEST_LOCAL_FILE_EDGE === 'yes' && info.project.name === 'desktop';
  const options = checkFiles ? ['--file-access'] : [];
  const account = execFileSync(process.execPath, ['scripts/bootstrap-local.mjs', '--disposable', ...options], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const email = /^Email: (.+)$/m.exec(account)?.[1];
  const password = /^Password: (.+)$/m.exec(account)?.[1];
  if (!email || !password) throw new Error('Synthetic account setup did not return sign-in details.');
  const pageErrors=[];
  page.on('pageerror',error=>pageErrors.push(error.message));

  await page.goto('/');
  await expect(page.getByRole('img',{name:'AVI Healthcare Pvt. Ltd.'})).toBeVisible();
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button',{name:'Show password'}).click();
  await expect(page.getByLabel('Password',{exact:true})).toHaveAttribute('type','text');
  await page.getByRole('button',{name:'Hide password'}).click();
  if(info.project.name==='desktop')await page.getByRole('checkbox',{name:'Remember me'}).check();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Executive Sales & Field Operations Overview' })).toBeVisible();
  const persisted=await page.evaluate(()=>Object.keys(localStorage).some(key=>/^sb-.*-auth-token$/.test(key)));
  expect(persisted).toBe(info.project.name==='desktop');
  await expect(page.getByRole('heading', { name: 'Verify your identity' })).toHaveCount(0);
  async function open(name) {
    if ((page.viewportSize()?.width ?? 0) < 768) {
      const navigation=page.getByRole('navigation',{name:'Mobile navigation'});
      if (name==='Leads') await navigation.getByRole('button',{name,exact:true}).click();
      else {
        await navigation.getByRole('button',{name:'More',exact:true}).click();
        await page.getByRole('dialog',{name:'More',exact:true}).getByRole('button',{name,exact:true}).click();
      }
    } else await page.getByRole('navigation', { name: 'SalesConnect' }).getByRole('button', { name, exact: true }).click();
  }

  await open('Customers');
  await page.getByRole('button',{name:'Add Customer',exact:true}).click();
  await page.getByLabel('Customer name', { exact: true }).fill('Synthetic Hospital');
  await page.getByLabel('City',{exact:true}).fill('Mumbai');
  await page.getByRole('button', { name: 'Save customer' }).click();
  await expect(page.getByRole('heading',{name:'Synthetic Hospital',exact:true})).toBeVisible();
  if (checkFiles) {
    await page.getByRole('button', { name: 'Documents', exact: true }).click();
    await page.getByRole('button', { name: 'Attachments', exact: true }).click();
    await page.getByLabel('Add attachment').setInputFiles({
      name: 'Synthetic.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n% synthetic browser test\n'),
    });
    await page.getByRole('button', { name: 'Upload', exact: true }).click();
    await expect(page.getByText('Attachment available.', { exact: true })).toBeVisible({timeout:20_000});
    await expect(page.getByRole('button', { name: 'Download', exact: true })).toBeVisible();
  } else {
    await expect(page.getByRole('button', { name: 'Attachments', exact: true })).toHaveCount(0);
  }
  if(info.project.name==='phone')await page.locator('.lead-back').click();
  await open('Leads');
  if(info.project.name==='phone')await page.getByRole('button',{name:'Add New Lead',exact:true}).click();
  else await page.locator('summary').filter({hasText:'Add New Lead'}).click();
  await page.getByRole('button',{name:'Manual Lead Entry'}).click();
  const editor=page.getByRole('dialog',{name:'Add New Lead'});
  await editor.getByLabel('Hospital / Organization Name').fill('Synthetic Inquiry');
  await editor.getByLabel('Lead source').selectOption('indiamart');
  await editor.getByLabel('Email Address').fill('inquiry@example.invalid');
  await editor.getByLabel('Department').fill('NICU');
  await editor.getByLabel('Website',{exact:true}).fill('https://hospital.example.invalid');
  await editor.getByLabel('Notes').fill('Synthetic referral notes');
  for (const name of ['External inquiry reference','Received at','Lead number','Next action','Probability of conversion']) {
    await expect(editor.getByLabel(name)).toHaveCount(0);
  }
  await editor.getByRole('button', { name: 'Create Lead',exact:true }).click();
  await expect(page.getByRole('heading',{name:'Synthetic Inquiry',exact:true})).toBeVisible();
  await expect(page.getByRole('link',{name:'Email',exact:true})).toHaveAttribute('href',/^mailto:inquiry@example\.invalid\?subject=/);
  await page.getByRole('button',{name:'Edit Lead',exact:true}).click();
  const edit=page.getByRole('dialog',{name:/Edit /});
  await expect(edit.getByLabel('Department')).toHaveValue('NICU');
  await expect(edit.getByLabel('Website',{exact:true})).toHaveValue('https://hospital.example.invalid');
  await edit.getByLabel('Link a visible customer').selectOption({ label: 'Synthetic Hospital' });
  await edit.getByLabel('Lead priority').selectOption('Hot');
  if (info.project.name === 'desktop') {
    await edit.getByLabel('Current sales stage').selectOption('demo_requested');
    await edit.getByLabel('Next action').fill('Confirm the demonstration date');
    await edit.getByLabel('Expected order value (INR)').fill('1250000');
    await edit.getByLabel('Product specifications or requirements').fill('Synthetic equipment requirement');
    for (const [model,quantity,price] of [['Synthetic warmer','2','2000.50'],['Synthetic monitor','3','500.00']]) {
      await edit.getByRole('button',{name:'Add product',exact:true}).click();
      const product=edit.getByRole('group',{name:model.includes('warmer')?'Product 1':'Product 2'});
      await product.getByLabel('Product category').fill('Synthetic category');
      await product.getByLabel('Product model').fill(model);
      await product.getByLabel('Required quantity').fill(quantity);
      await product.getByLabel('Estimated unit price (INR)').fill(price);
    }
  }
  await edit.getByRole('button', { name: 'Save Lead',exact:true }).click();
  await expect(edit).toHaveCount(0);
  if (info.project.name === 'desktop') {
    await expect(page.getByRole('list', { name: 'Equipment summary' })).toContainText('Synthetic monitor');
  }
  await page.evaluate(() => {
    window.open = (url, target, features) => {
      window.__aviLeadShare = { url, target, features };
      return null;
    };
  });
  await page.getByRole('button', { name: 'Share Lead', exact: true }).click();
  const share = page.getByRole('dialog', { name: 'Share Lead on WhatsApp' });
  const preview = share.getByLabel('Message preview');
  await expect(preview).toHaveValue(/Synthetic Inquiry[\s\S]+inquiry@example\.invalid[\s\S]+IndiaMART/);
  const summary = await preview.inputValue();
  expect(summary).not.toContain('Synthetic referral notes');
  if (info.project.name === 'desktop') {
    expect(summary).toContain('• Synthetic warmer × 2\n• Synthetic monitor × 3');
    expect(summary).toContain('Confirm the demonstration date');
  }
  const message = summary.replace('inquiry@example.invalid', 'Sales team & 🏥');
  await preview.fill(message);
  await share.getByRole('button', { name: 'Open WhatsApp' }).click();
  const handoff = await page.evaluate(() => window.__aviLeadShare);
  const url = new URL(handoff.url);
  expect(url.origin + url.pathname).toBe('https://wa.me/');
  expect(url.searchParams.get('text')).toBe(message);
  expect(handoff.features).toBe('noopener,noreferrer');
  await share.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page.getByRole('button', { name: 'Share Lead', exact: true })).toBeFocused();
  expect(pageErrors).toEqual([]);
  if (info.project.name === 'desktop') {
    await page.getByRole('button',{name:'Equipment & Quotes',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Equipment Requirements',exact:true}).locator('..').getByText('Synthetic warmer',{exact:true})).toBeVisible();
    await expect(page.getByRole('heading',{name:'Equipment Requirements',exact:true}).locator('..').getByText('Synthetic monitor',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Activity & Visits',exact:true}).click();
    await page.getByRole('button',{name:'Log Activity',exact:true}).click();
    await page.getByLabel('Activity type').selectOption('Call');
    await page.getByLabel('Activity summary').fill('Synthetic response to inquiry');
    await page.getByRole('button',{name:'Save Activity',exact:true}).click();
    await expect(page.getByText('Synthetic response to inquiry')).toBeVisible();
  }
  await page.getByRole('button',{name:'Back to leads',exact:false}).click();
  if (info.project.name === 'desktop') {
    await expect(page.getByRole('banner').getByRole('button',{name:'Notifications',exact:true})).toBeVisible();
    expect(await page.getByRole('banner').evaluate(element=>element.getBoundingClientRect().height)).toBe(56);
    await page.keyboard.press('Control+k');
    await expect(page.getByLabel('Search hospitals and leads')).toBeFocused();
    await expect(page.getByRole('region',{name:'Lead performance'})).toContainText('₹12.5L');
    await page.getByRole('row',{name:/Synthetic Inquiry/}).hover();
    await page.getByLabel('Actions for Synthetic Inquiry',{exact:true}).click();
    await page.getByRole('button',{name:'Schedule demo for Synthetic Inquiry'}).click();
    const demo=page.getByRole('dialog',{name:'Schedule Demo',exact:true});
    await demo.getByLabel('Demo date and time').fill('2036-12-02T14:00');
    await demo.getByLabel('Equipment or trial details').fill('Synthetic clinical demonstration');
    await demo.getByRole('button',{name:'Save Demo',exact:true}).click();
    await expect(page.getByText('Demo or trial scheduled.',{exact:true})).toBeVisible();
    await expect(page.getByRole('row',{name:/Synthetic Inquiry/})).toContainText('Demo Scheduled');
    await page.getByRole('button',{name:'Kanban',exact:true}).click();
    await expect(page.getByRole('region',{name:'Demonstration Requested'}).getByText('Synthetic Inquiry')).toBeVisible();
    await page.getByRole('button',{name:'Table',exact:true}).click();
    await page.getByText('Import / Export',{exact:true}).click();
    await page.getByRole('button',{name:'Import leads from CSV or Excel',exact:true}).click();
    await page.getByLabel('CSV or Excel file').setInputFiles({
      name: 'synthetic.csv', mimeType: 'text/csv',
      buffer: Buffer.from('prospect_name,received_at,contact_route,requirement_text\r\n' +
        'Synthetic CSV,2026-01-01T10:30:00+05:30,csv@example.invalid,"Two, quoted items"\r\n'),
    });
    await page.getByRole('button', { name: 'Import 1 valid row' }).click();
    await expect(page.getByText('1 CSV row saved or matched to your earlier import.')).toBeVisible();
    const [template]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download Excel template',exact:true}).click()]);
    const book=read(await readFile(await template.path()));
    const [columns]=utils.sheet_to_json(book.Sheets.Leads,{header:1});
    const cells={prospect_name:'Synthetic sheet clinic',received_at:'2025-01-01',mobile:'9000000111',
      product_model:'Synthetic sheet unit',quantity:'2',email:'example@example.invalid',city:'Mumbai',
      next_action:'Confirm equipment requirements'};
    utils.sheet_add_aoa(book.Sheets.Leads,[columns.map(key=>cells[key]||'')],{origin:'A2'});
    await page.getByLabel('CSV or Excel file').setInputFiles({name:'synthetic.xlsx',
      mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:write(book,{type:'buffer',bookType:'xlsx'})});
    await expect(page.getByText('Synthetic sheet clinic',{exact:true})).toBeVisible();
    await page.getByLabel('Assign leads to',{exact:true}).selectOption({index:1});
    await page.getByLabel('Initial sales stage',{exact:true}).selectOption('qualified');
    await page.getByRole('button',{name:'Import 1 valid row'}).click();
    await expect(page.getByText('1 XLSX row saved or matched to your earlier import.')).toBeVisible();
    await page.getByRole('dialog',{name:'Import leads from CSV or Excel',exact:true}).getByRole('button',{name:'Close dialog'}).click();
    await expect(page.getByRole('row',{name:/Synthetic sheet clinic/})).toContainText('Qualified');
    await expect(page.getByText('Two, quoted items')).toBeVisible();
    await page.getByRole('button',{name:'Filters',exact:true}).click();
    await page.getByRole('combobox',{name:'Source',exact:true}).selectOption('indiamart');
    await expect(page.getByText('Two, quoted items')).toHaveCount(0);
    await page.locator('summary').filter({hasText:'More Views'}).click();
    await page.getByRole('button',{name:'Split',exact:true}).click();
    const queue=page.getByRole('navigation',{name:'Leads in this view',exact:true});
    await queue.getByRole('button',{name:/Synthetic Inquiry/}).click();
    await expect(page.getByRole('heading',{name:'Synthetic Inquiry',exact:true})).toBeVisible();
    await expect(queue.getByRole('button',{name:/Synthetic Inquiry/})).toHaveAttribute('aria-current','page');
    await expect(page.locator('.lead-desktop-path [aria-current=step]')).toHaveText('Demo');

    await page.getByRole('button',{name:'Schedule Follow-up',exact:true}).click();
    const schedule=page.getByRole('dialog',{name:'Schedule Follow-up',exact:true});
    await schedule.getByLabel('Next action',{exact:true}).fill('Confirm synthetic follow-up');
    await schedule.getByLabel('Next follow-up date').fill('2036-12-01T12:00');
    await schedule.getByRole('button',{name:'Save Follow-up',exact:true}).click();
    await expect(schedule).toHaveCount(0);
    await expect(page.locator('.avi-lead-work')).toContainText('Confirm synthetic follow-up');
    await page.getByRole('button',{name:/Back to leads/}).click();
    await page.locator('summary').filter({hasText:'More Views'}).click();
    await page.getByRole('button',{name:'Save View',exact:true}).click();
    const saved=page.getByRole('dialog',{name:'Save Lead View',exact:true});
    await saved.getByLabel('View name').fill('IndiaMART split queue');
    await saved.getByRole('button',{name:'Save View',exact:true}).click();
    await page.locator('summary').filter({hasText:'IndiaMART split queue'}).click();
    await page.getByRole('button',{name:'Pin as Default',exact:true}).click();
    await page.reload();
    await open('Leads');
    await expect(page.locator('summary').filter({hasText:'IndiaMART split queue'})).toBeVisible();
    await page.locator('summary').filter({hasText:'IndiaMART split queue'}).click();
    await expect(page.getByRole('button',{name:'Split',exact:true})).toHaveAttribute('aria-pressed','true');
    await page.getByRole('button',{name:'Unpin Default',exact:true}).click();
    await page.getByRole('button',{name:'Remove Saved View',exact:true}).click();

    await page.getByRole('button',{name:'Kanban',exact:true}).click();
    const card=page.getByRole('region',{name:'Demonstration Requested',exact:true}).locator('[draggable=true]');
    const target=page.getByRole('region',{name:'Qualified',exact:true});
    const transfer=await page.evaluateHandle(()=>new DataTransfer());
    await card.dispatchEvent('dragstart',{dataTransfer:transfer});
    await target.dispatchEvent('dragover',{dataTransfer:transfer});
    await expect(target).toHaveAttribute('data-drop-target','true');
    await target.dispatchEvent('drop',{dataTransfer:transfer});
    const dragConfirm=page.getByRole('dialog',{name:'Change Sales Stage',exact:true});
    await expect(dragConfirm.getByRole('combobox',{name:'Move to stage'})).toHaveValue('qualified');
    await dragConfirm.getByRole('button',{name:'Cancel',exact:true}).click();
    await page.getByRole('button',{name:'Move Synthetic Inquiry to another stage',exact:true}).click();
    const move=page.getByRole('dialog',{name:'Change Sales Stage',exact:true});
    await move.getByLabel('Move to stage').selectOption('qualified');
    await move.getByRole('button',{name:'Update Stage',exact:true}).click();
    await page.getByRole('region',{name:'Qualified',exact:true}).getByText('Synthetic Inquiry',{exact:true}).click();
    await expect(page.locator('button').filter({hasText:/^Convert Lead$/})).toHaveCount(0);
    for(const path of ['/opportunities','/reports']) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/dashboard$/);
      await expect(page.getByRole('heading',{name:'Executive Sales & Field Operations Overview'})).toBeVisible();
    }
  }
  if(info.project.name!=='desktop')await open('Customers');
  if(info.project.name==='phone')await page.getByRole('button',{name:'Open search'}).click();
  await page.getByLabel('Search hospitals and leads').fill('Synthetic Hospital');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Search results' })).toBeVisible();
  await page.getByRole('button', { name: 'Synthetic Hospital', exact: true }).click();
  await expect(page.getByLabel('Search by name')).toHaveValue('Synthetic Hospital');
  await page.getByLabel('User profile').click();
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(page.locator('.sales-shell')).toHaveAttribute('data-theme','dark');
  await page.getByLabel('User profile').click();
  await expect(page.getByRole('button', { name: 'Switch to light mode' })).toBeVisible();
  const scrollsHorizontally = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(scrollsHorizontally).toBe(false);

  await page.reload();
  await open('Leads');
  await expect(page.getByText('Synthetic Inquiry', { exact: true })).toBeVisible();
  await page.getByLabel('User profile',{exact:true}).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('desktop list recovers from a missing response and lead controls fit narrower desktop widths', async ({page},info)=>{
  test.setTimeout(60000);
  test.skip(info.project.name!=='desktop','This test exercises the desktop presentation at multiple widths');
  const account=execFileSync(process.execPath,['scripts/bootstrap-local.mjs','--disposable','--pilot-admin'],{
    encoding:'utf8',stdio:['ignore','pipe','pipe'],
  });
  const email=/^Email: (.+)$/m.exec(account)?.[1];
  const password=/^Password: (.+)$/m.exec(account)?.[1];
  if(!email||!password)throw new Error('Expected a disposable account');
  await page.route('**/rest/v1/rpc/read_lead_management',async route=>{
    const input=route.request().postDataJSON();
    if(input.p_id){await route.continue();return;}
    await route.fulfill({status:200,contentType:'application/json',body:'null'});
  });
  await page.goto('/leads');
  await page.getByLabel('Email',{exact:true}).fill(email);
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('Unable to load leads.');
  await page.unroute('**/rest/v1/rpc/read_lead_management');
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  await expect(page.getByRole('heading',{name:'No leads match this view',exact:true})).toBeVisible();
  await page.locator('summary').filter({hasText:'Add New Lead'}).click();
  await page.getByRole('button',{name:'Manual Lead Entry',exact:true}).click();
  const editor=page.getByRole('dialog',{name:'Add New Lead',exact:true});
  const hospital='Synthetic Hospital for Desktop Layout';
  await editor.getByRole('combobox',{name:'Lead source',exact:true}).selectOption({label:'Email'});
  await editor.getByLabel('Hospital / Organization Name').fill(hospital);
  await editor.getByLabel('Email Address').fill('desktop-layout@example.invalid');
  await editor.getByRole('button',{name:'Create Lead',exact:true}).click();
  await expect(page.getByRole('heading',{name:hospital,exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath('lead-detail.png')});
  await page.getByRole('button',{name:/Back to leads/}).click();
  await page.locator('summary').filter({hasText:'Add New Lead'}).click();
  await page.getByRole('button',{name:'Manual Lead Entry',exact:true}).click();
  await editor.getByRole('combobox',{name:'Lead source',exact:true}).selectOption({label:'Email'});
  await editor.getByLabel('Hospital / Organization Name').fill('Synthetic Duplicate Hospital');
  await editor.getByLabel('Email Address').fill('desktop-layout@example.invalid');
  await editor.getByRole('button',{name:'Create Lead',exact:true}).click();
  await expect(page.getByText('1 Potential Duplicate Found',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'View Match & Merge →',exact:true}).click();
  const merge=page.getByRole('dialog',{name:'Merge Duplicate Inquiry',exact:true});
  await expect(merge.getByRole('heading',{name:'Main lead',exact:true})).toBeVisible();
  await expect(merge.getByRole('heading',{name:'Potential duplicate',exact:true})).toBeVisible();
  await merge.getByRole('button',{name:'Cancel',exact:true}).click();
  await page.getByRole('button',{name:'Dismiss duplicate alert',exact:true}).click();
  await expect(page.getByText('1 Potential Duplicate Found',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Add Product',exact:true}).click();
  const edit=page.getByRole('dialog',{name:/Edit LD-/});
  await expect(edit.getByRole('group',{name:'Product 1',exact:true}).getByLabel('Product category')).toBeFocused();
  await edit.getByRole('button',{name:'Cancel',exact:true}).click();
  const pipeline=page.getByRole('region',{name:'Sales path',exact:true});
  await expect(pipeline.locator('li')).toHaveCount(6);
  const inactiveStyle=await pipeline.getByRole('button',{name:'Contacted',exact:true})
    .evaluate(element=>({fill:getComputedStyle(element).backgroundColor,card:getComputedStyle(element.closest('header')).backgroundColor}));
  expect(inactiveStyle.fill).not.toBe(inactiveStyle.card);

  await pipeline.getByRole('button',{name:'Contacted',exact:true}).click();
  const change=page.getByRole('dialog',{name:'Change Sales Stage',exact:true});
  await expect(change.getByLabel('Move to stage')).toHaveValue('contacted');
  await change.getByRole('button',{name:'Cancel',exact:true}).click();

  const fits=selector=>page.locator(selector).evaluate(element=>element.scrollWidth<=element.clientWidth+1);
  for (const width of [1440,1024,768]) {
    await page.setViewportSize({width,height:900});
    expect(await fits('.lead-desktop-path ol')).toBe(true);
    expect(await fits('.lead-desktop-tabs')).toBe(true);
    expect(await fits('.sales-content')).toBe(true);
  }
  await page.getByRole('button',{name:/Back to leads/}).click();
  const table=page.getByRole('table');
  await expect(table.getByRole('columnheader')).toHaveCount(6);
  await page.getByRole('searchbox',{name:'Filter leads',exact:true}).fill('desktop layout');
  await expect(table.getByRole('row',{name:new RegExp(hospital)})).toBeVisible();
  expect(await fits('.avi-data-card')).toBe(true);
  await page.setViewportSize({width:1440,height:900});
  await page.screenshot({path:info.outputPath('lead-list.png')});
  await page.getByRole('button',{name:`Open lead for ${hospital}`,exact:true}).click();
  await page.getByRole('button',{name:'Schedule Visit',exact:true}).click();
  const planner=page.getByRole('dialog',{name:'Plan Visit',exact:true});
  await expect(planner.getByText(hospital,{exact:false}).first()).toBeVisible();
  await planner.getByRole('button',{name:'Cancel',exact:true}).click();
});
