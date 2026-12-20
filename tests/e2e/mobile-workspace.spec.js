import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';

async function signIn(page) {
  const account = execFileSync(process.execPath, ['scripts/bootstrap-local.mjs','--disposable','--pilot-admin'], {
    encoding:'utf8', stdio:['ignore','pipe','pipe'],
  });
  await page.goto('/dashboard');
  await page.getByLabel('Email',{exact:true}).fill(/^Email: (.+)$/m.exec(account)[1]);
  await page.getByLabel('Password',{exact:true}).fill(/^Password: (.+)$/m.exec(account)[1]);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Executive Sales & Field Operations Overview'})).toBeVisible();
}

test('route changes and repeated auth events preserve workspace state and hydrate cached access', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  let accessRequests = 0;
  page.on('request',request=>{
    if(new URL(request.url()).pathname.endsWith('/rpc/workspace_access')) accessRequests++;
  });
  await signIn(page);
  expect(accessRequests).toBe(1);
  const nav=page.getByRole('navigation',{name:'SalesConnect',exact:true});
  await nav.getByRole('button',{name:'Leads',exact:true}).click();
  const search=page.getByPlaceholder('Search hospitals, leads, equipment...');
  await search.fill('Synthetic retained draft');
  await page.evaluate(()=>{
    const storageKey=Object.keys(sessionStorage).find(key=>key.endsWith('-auth-token'));
    const session=JSON.parse(sessionStorage.getItem(storageKey));
    window.testAuthBroadcast=new BroadcastChannel(storageKey);
    for(const event of ['TOKEN_REFRESHED','SIGNED_IN']) window.testAuthBroadcast.postMessage({event,session});
    window.dispatchEvent(new Event('focus'));
  });
  await expect(search).toHaveValue('Synthetic retained draft');
  await nav.getByRole('button',{name:'Customers',exact:true}).click();
  await nav.getByRole('button',{name:'Leads',exact:true}).click();
  expect(accessRequests).toBe(1);
  let release;
  const pause=new Promise(resolve=>{release=resolve;});
  await page.route('**/rpc/workspace_access',async route=>{await pause;await route.continue();});
  try {
    await page.reload();
    await expect(page.getByRole('heading',{name:'Hospital & Institutional Leads'})).toBeVisible();
    await expect(page.getByText('Checking access…',{exact:true})).toHaveCount(0);
  } finally {
    release();
  }
  await page.getByLabel('User profile').click();
  await page.getByRole('button',{name:'Sign out',exact:true}).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(await page.evaluate(()=>Object.keys(sessionStorage).filter(key=>key.startsWith('avi-access-v1:')))).toEqual([]);
});

test('mobile tabs, More and quick actions open the existing permitted forms', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone');
  await signIn(page);
  const nav=page.getByRole('navigation',{name:'Mobile navigation'});
  for(const tab of ['Home','Leads','Visits','Tasks','More']) await expect(nav.getByRole('button',{name:tab,exact:true})).toBeVisible();
  await expect(page.getByRole('navigation',{name:'SalesConnect',exact:true})).toBeHidden();
  await nav.getByRole('button',{name:'More',exact:true}).click();
  const more=page.getByRole('dialog',{name:'More',exact:true});
  for(const name of ['Customers','Attendance','Visit Planner','Tenders','Travel & Expenses','Demonstrations','Product Catalogue','User Management']) {
    await expect(more.getByRole('button',{name,exact:true})).toBeVisible();
  }
  await more.getByRole('button',{name:'Close menu'}).click();
  await page.getByLabel('User profile').click();
  await page.getByRole('button',{name:'Switch to dark mode'}).click();
  await expect(page.locator('.sales-shell')).toHaveAttribute('data-theme','dark');
  const actions=page.getByRole('region',{name:'Quick actions'});
  await expect(actions.getByRole('button',{name:'Attendance'})).toBeVisible();
  await actions.getByRole('button',{name:'Add Lead',exact:true}).click();
  for(const name of ['Scan Visiting Card','Scan QR Code','Import from Phone Contacts','Manual Lead Entry'])
    await expect(page.getByRole('dialog',{name:'Add Lead',exact:true}).getByRole('button',{name,exact:true})).toBeVisible();
  await page.getByRole('dialog',{name:'Add Lead',exact:true}).getByRole('button',{name:'Manual Lead Entry'}).click();
  const lead=page.getByRole('dialog',{name:'Add New Lead',exact:true});
  await expect(lead).toBeVisible();
  const hospital=lead.getByLabel('Hospital / Organization Name');
  expect(await hospital.evaluate(control=>getComputedStyle(control).fontSize)).toBe('16px');
  expect(await hospital.evaluate(control=>control.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  await lead.getByRole('button',{name:'Cancel',exact:true}).click();
  await nav.getByRole('button',{name:'Home',exact:true}).click();
  for(const [action,title] of [['Check In','Check In to Visit'],['Add Hospital','Add Customer'],['Add Contact','Add Contact'],['Schedule Follow-up','Create Task']]) {
    await page.getByRole('button',{name:'Open quick actions'}).click();
    await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:action,exact:true}).click();
    const editor=page.getByRole('dialog',{name:title,exact:true});
    await expect(editor).toBeVisible();
    await editor.getByRole('button',{name:'Close dialog'}).click();
    await nav.getByRole('button',{name:'Home',exact:true}).click();
  }
  await page.getByRole('button',{name:'Open quick actions'}).click();
  await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Submit Expense',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Log Expense',exact:true})).toBeVisible();
  await expect(page.getByLabel('Receipt camera')).toHaveAttribute('capture','environment');
});

test('Leads uses stacked cards, live search, capture review and linked visit check-in on phones', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone');
  await page.addInitScript(() => {
    Object.defineProperty(window, 'BarcodeDetector', { value: undefined, configurable: true });
  });
  await page.setViewportSize({width:375,height:812});
  await signIn(page);
  await page.getByRole('navigation',{name:'Mobile navigation'}).getByRole('button',{name:'Leads',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Hospital & Institutional Leads'})).toBeVisible();
  const search=page.getByRole('dialog',{name:'Search'}).getByRole('searchbox');
  const fab=page.getByRole('button',{name:'Add New Lead',exact:true});
  const openSearch=page.getByRole('button',{name:'Open search'});
  await expect(openSearch).toBeVisible();
  await fab.click();
  const actions=page.getByRole('dialog',{name:'Add New Lead',exact:true});
  for (const name of ['Scan Visiting Card','Scan QR Code','Import from Phone Contacts','Manual Lead Entry']) {
    await expect(actions.getByRole('button',{name,exact:true})).toBeVisible();
  }
  await actions.getByRole('button',{name:'Scan QR Code',exact:true}).click();
  await page.getByLabel('Upload QR image').setInputFiles('tests/e2e/fixtures/synthetic-lead-qr.png');
  const editor=page.getByRole('dialog',{name:'Add New Lead',exact:true});
  await expect(editor.getByRole('status')).toContainText('QR code scanned');
  await expect(editor.getByLabel('Lead source')).toHaveValue('qr_code_scan');
  await expect(editor.getByLabel('Contact Full Name')).toHaveValue('Sunder Lal');
  await expect(editor.getByLabel('Mobile Number')).toHaveValue('+919000000001');
  await expect(editor.getByLabel('Hospital / Organization Name')).toHaveValue('Synthetic QR Hospital');
  await editor.getByRole('button',{name:'Add product',exact:true}).click();
  await editor.getByLabel('Product model').fill('Synthetic Radiant Warmer');
  await editor.getByRole('button',{name:'Create Lead',exact:true}).click();
  await expect(page.locator('.phone-record-header')).toBeVisible();
  await expect(page.locator('.mobile-tabs')).toBeHidden();
  await expect(fab).toBeHidden();
  await expect(page.locator('.phone-path li')).toHaveText(['Inquiry','Demo','Quote','Won']);
  for(const width of [375,390,430]){
    await page.setViewportSize({width,height:812});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
  }
  await page.screenshot({path:info.outputPath('detail.png')});
  await page.getByRole('button',{name:/Back to leads/}).click();

  const card=page.getByRole('article').filter({hasText:'Synthetic QR Hospital'});
  await expect(card).toContainText('Synthetic Radiant Warmer × 1');
  await expect(card).toContainText('QR Code Scan');
  await expect(card.getByRole('link',{name:'Call',exact:true})).toHaveAttribute('href','tel:+919000000001');
  await expect(card.getByRole('link',{name:'WhatsApp',exact:true})).toHaveAttribute('href',/^https:\/\/wa\.me\/919000000001\?text=.*AVI%20Healthcare/);
  for (const width of [375,390,430,767]) {
    await page.setViewportSize({width,height:812});
    await expect(card).toBeVisible();
    await expect(page.locator('.lead-mobile-card')).toHaveCount(1);
    expect(await card.boundingBox()).toMatchObject({x:12});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
    expect(await page.locator('.avi-kpis').evaluate(el=>[...el.children].every(card=>card.scrollWidth<=card.clientWidth+1))).toBe(true);
    await expect(page.locator('.lead-pagination')).toHaveCount(0);
  }
  await openSearch.click();
  await expect(search).toBeFocused();
  await search.fill('no results for this phrase');
  await search.press('Enter');
  await expect(page.getByText('No leads match this view')).toBeVisible();
  await openSearch.click();
  await search.fill('Synthetic Radiant Warmer');
  await search.press('Enter');
  await expect(card).toBeVisible();
  await page.getByRole('button',{name:'Filters'}).click();
  const filters=page.getByRole('dialog',{name:'Filters & Views',exact:true});
  await filters.getByRole('combobox',{name:'Stage',exact:true}).selectOption('qualified');
  await filters.getByRole('button',{name:'Kanban',exact:true}).click();
  await filters.getByRole('button',{name:'Show Leads',exact:true}).click();
  await expect(page.getByRole('button',{name:'Filters 1'})).toBeVisible();
  await expect(page.getByText('No leads match this view')).toBeVisible();
  await page.getByRole('button',{name:'Filters 1'}).click();
  await filters.getByRole('button',{name:'Clear Filters',exact:true}).click();
  await filters.getByRole('button',{name:'Show Leads',exact:true}).click();
  await expect(card).toBeVisible();

  await page.setViewportSize({width:768,height:900});
  await expect(page.getByRole('button',{name:'Kanban',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('region',{name:'New Inquiry'})).toContainText('Synthetic QR Hospital');
  await page.getByRole('button',{name:'Table',exact:true}).click();
  await expect(page.getByRole('row',{name:/Synthetic QR Hospital/})).toBeVisible();
  await page.locator('summary').filter({hasText:'More Views'}).click();
  await page.getByRole('button',{name:'Split',exact:true}).click();
  await expect(page.getByRole('navigation',{name:'Leads in this view'})).toContainText('Synthetic QR Hospital');
  await page.setViewportSize({width:390,height:844});

  const mobileNav=page.getByRole('navigation',{name:'Mobile navigation'});
  await mobileNav.getByRole('button',{name:'Visits',exact:true}).click();
  await page.getByRole('button',{name:'Check In to Visit',exact:true}).click();
  const visit=page.getByRole('dialog',{name:'Check In to Visit',exact:true});
  await visit.getByRole('button',{name:'Active Lead',exact:true}).click();
  await visit.getByRole('combobox',{name:'Find an active lead',exact:true}).fill('Synthetic QR Hospital');
  await visit.getByRole('option',{name:/Synthetic QR Hospital/}).click();
  await expect(visit.getByRole('group',{name:'Linked Lead',exact:true})).toContainText(/LD-/);
  await visit.getByRole('button',{name:'Cancel',exact:true}).click();
  await mobileNav.getByRole('button',{name:'Leads',exact:true}).click();
  await card.getByRole('button',{name:'Log Visit',exact:true}).click();
  await expect(visit).toContainText('Synthetic QR Hospital');
  await expect(visit.getByRole('group',{name:'Linked Lead',exact:true})).toContainText(/LD-/);
  await expect(visit.getByRole('button',{name:'Lead Follow-up',exact:true})).toHaveAttribute('aria-pressed','true');
  await visit.getByLabel('Log Location Exception').check();
  await visit.getByLabel('Location exception reason').fill('Synthetic indoor check-in');
  await visit.getByRole('button',{name:'Confirm Check-In',exact:true}).click();
  await expect(visit).toBeHidden();
  await expect(page.locator('.sales-content')).toContainText('Synthetic QR Hospital');
});

test('Phone Contacts supports native selection and the vCard fallback', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone');
  await signIn(page);
  await page.getByRole('navigation',{name:'Mobile navigation'}).getByRole('button',{name:'Leads',exact:true}).click();
  const add=page.getByRole('button',{name:'Add New Lead',exact:true});
  async function contacts() {
    await add.click();
    await page.getByRole('button',{name:'Import from Phone Contacts',exact:true}).click();
  }
  const dialog=page.getByRole('dialog',{name:'Import from Phone Contacts',exact:true});
  const editor=page.getByRole('dialog',{name:'Add New Lead',exact:true});
  await page.evaluate(()=>Object.defineProperty(navigator,'contacts',{
    value:undefined, configurable:true,
  }));
  await contacts();
  await dialog.getByLabel('Upload Contact Card (.vcf)').setInputFiles({
    name:'synthetic.vcf',mimeType:'text/vcard',buffer:Buffer.from(
      'BEGIN:VCARD\nVERSION:3.0\nFN:Synthetic Person\nTEL:9000000001\nADR:;;1 Test Road;Palwal;Haryana;121102;India\nEND:VCARD'),
  });
  await expect(editor.getByLabel('Lead source')).toHaveValue('phone_contacts');
  await expect(editor.getByLabel('Contact Full Name')).toHaveValue('Synthetic Person');
  await expect(editor.getByLabel('City')).toHaveValue('Palwal');
  await expect(editor.getByLabel('Hospital / Organization Name')).toHaveValue('');
  await editor.getByRole('button',{name:'Close dialog'}).click();
  await page.evaluate(()=>Object.defineProperty(navigator,'contacts',{
    configurable:true,value:{
      select:(properties,options)=> {
        if(properties.join()!=='name,tel,email,address'||options.multiple!==false) throw new Error('Unexpected picker options');
        return Promise.resolve([{name:['Synthetic Selected Contact'],tel:['9000000002'],email:['selected@example.invalid']}]);
      },
    },
  }));
  await contacts();
  await dialog.getByRole('button',{name:'Choose a phone contact'}).click();
  await expect(editor.getByLabel('Contact Full Name')).toHaveValue('Synthetic Selected Contact');
  await expect(editor.getByLabel('Email Address')).toHaveValue('selected@example.invalid');
});

test('QR viewfinder requests the rear camera and releases its stream after decoding', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone');
  await signIn(page);
  const { readFileSync }=await import('node:fs');
  const qr=readFileSync('tests/e2e/fixtures/synthetic-lead-qr.png').toString('base64');
  await page.evaluate(qrImage=>{
    Object.defineProperty(window,'BarcodeDetector',{value:undefined,configurable:true});
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async options=>{
      if(options.video.facingMode.ideal!=='environment'||options.audio!==false)throw new Error('Expected the rear camera');
      const image=new Image();
      image.src='data:image/png;base64,'+qrImage;
      await image.decode();
      const canvas=document.createElement('canvas');
      canvas.width=image.width;
      canvas.height=image.height;
      const stream=canvas.captureStream(10);
      canvas.getContext('2d').drawImage(image,0,0);
      window.syntheticCameraTrack=stream.getVideoTracks()[0];
      return stream;
    }});
  },qr);
  await page.getByRole('navigation',{name:'Mobile navigation'}).getByRole('button',{name:'Leads',exact:true}).click();
  await page.getByRole('button',{name:'Add New Lead',exact:true}).click();
  await page.getByRole('button',{name:'Scan QR Code',exact:true}).click();
  await page.getByRole('button',{name:'Open camera',exact:true}).click();
  const editor=page.getByRole('dialog',{name:'Add New Lead',exact:true});
  await expect(editor.getByLabel('Contact Full Name')).toHaveValue('Sunder Lal');
  expect(await page.evaluate(()=>window.syntheticCameraTrack.readyState)).toBe('ended');
});

test('visit check-in resumes after permission changes and supports provisional exceptions', async ({page},info) => {
  test.skip(info.project.name!=='phone');
  await page.addInitScript(()=>{
    const permission=Object.assign(new EventTarget(),{state:'denied'});
    window.visitPermission=permission;
    window.visitCleared=[];
    window.visitWatchCalls=0;
    Object.defineProperty(navigator.permissions,'query',{value:async()=>permission,configurable:true});
    navigator.geolocation.getCurrentPosition=(success,error,options)=>{
      success({timestamp:Date.now(),coords:{latitude:19.08,longitude:72.83,accuracy:options.enableHighAccuracy?18:85}});
    };
    navigator.geolocation.watchPosition=(success,error,options)=>{
      if(!options.enableHighAccuracy)throw new Error('Expected a refining request');
      window.visitWatchCalls++;
      window.emitVisitFix=(accuracy)=>success({timestamp:Date.now(),coords:{latitude:19.08,longitude:72.83,accuracy}});
      return window.visitWatchCalls;
    };
    navigator.geolocation.clearWatch=id=>window.visitCleared.push(id);
  });
  await signIn(page);
  await page.goto('/field-visits');
  await page.getByRole('button',{name:'Check In to Visit',exact:true}).click();
  const visit=page.getByRole('dialog',{name:'Check In to Visit',exact:true});
  const gps=visit.getByRole('region',{name:'Location evidence',exact:true});
  await expect(gps.getByRole('status')).toContainText('Location permission denied');
  expect(await page.evaluate(()=>window.visitWatchCalls)).toBe(0);
  await page.evaluate(()=>{window.visitPermission.state='granted';window.visitPermission.dispatchEvent(new Event('change'));});
  await expect(gps.getByRole('status')).toContainText('Capturing GPS location');
  await expect.poll(()=>page.evaluate(()=>window.visitWatchCalls)).toBe(1);
  await page.evaluate(()=>window.emitVisitFix(14));
  await expect(gps.getByRole('status')).toContainText('GPS captured · ±14m accuracy');
  expect(await page.evaluate(()=>window.visitCleared)).toEqual([1]);
  await visit.getByRole('button',{name:'Refresh GPS',exact:true}).click();
  await expect(gps.getByRole('status')).toContainText('GPS captured · ±18m accuracy');
  await visit.getByRole('button',{name:'Cancel',exact:true}).click();
  await page.getByRole('button',{name:'Check In to Visit',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.visitWatchCalls)).toBe(2);
  await visit.getByRole('button',{name:'Cancel',exact:true}).click();
  expect(await page.evaluate(()=>window.visitCleared)).toEqual([1,2]);

  await page.evaluate(()=>{window.visitPermission.state='denied';});
  await page.getByRole('button',{name:'Check In to Visit',exact:true}).click();
  await visit.getByRole('button',{name:'+ New Provisional',exact:true}).click();
  await visit.getByLabel('Hospital / Organisation Name').fill('Synthetic Basement Hospital');
  await expect(gps.getByRole('status')).toContainText('Location permission denied');
  await visit.getByLabel('Log Location Exception').check();
  await expect(visit.getByLabel('Location exception reason (optional)')).toHaveValue('');
  await visit.getByRole('button',{name:'Confirm Check-In',exact:true}).click();
  await expect(page.getByRole('row').filter({hasText:'Synthetic Basement Hospital'})).toContainText('Synthetic Basement Hospital');
});

test('mobile layout keeps tabs reachable and a single action above navigation',async ({page},info)=>{
  test.skip(info.project.name!=='phone');
  test.setTimeout(90000);
  await signIn(page);
  const nav=page.locator('.mobile-tabs');
  const fab=page.locator(':is(.field-create,.mobile-quick-fab,.lead-mobile-fab,.expense-quick-cta):visible');
  for(const [url,title] of [['dashboard','Dashboard'],['field-visits','Visits'],['visit-planner','Visit Planner'],['tasks','Tasks'],['leads','Leads']]){
    await page.goto('/'+url);
    await expect(page.locator('.phone-title')).toHaveText(title);
    await expect(fab).toHaveCount(1);
    for(const width of [375,390,414,430]){
      await page.setViewportSize({width,height:812});
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
      const rect=await fab.boundingBox();
      expect(rect.y+rect.height).toBeLessThan((await nav.boundingBox()).y);
      expect(rect.x+rect.width).toBe(width-16);
      expect(await page.locator('.avi-global-bar').evaluate(el=>el.offsetHeight)).toBe(56);
      for(const strip of await page.locator('.field-pills,.lead-mobile-filters,.planner-strip:visible').all()){
        expect(await strip.evaluate(el=>{
          const items=[...el.querySelectorAll('button')];
          el.scrollLeft=el.scrollWidth;
          const fits=items.every(item=>item.offsetTop===items[0].offsetTop&&item.scrollWidth<=item.clientWidth+1)
            &&items.at(-1).getBoundingClientRect().right<=el.getBoundingClientRect().right+1;
          el.scrollLeft=0;
          return fits;
        }),url+' '+width).toBe(true);
      }
      if(width===375)await page.screenshot({path:info.outputPath(url+'.png')});
    }
    await page.getByRole('button',{name:'Open search'}).click();
    await expect(page.getByRole('searchbox',{name:'Search hospitals and leads'})).toBeFocused();
    await expect(nav).toBeHidden();
    await page.getByRole('button',{name:'Close search'}).click();
  }
  await page.setViewportSize({width:375,height:812});
  await fab.click();
  await page.getByRole('button',{name:'Manual Lead Entry'}).click();
  await expect(nav).toBeHidden();
  await expect(fab).toHaveCount(0);
  const sheet=page.locator('.lead-sheet');
  await expect(sheet.getByText('Scan Card',{exact:true})).toBeVisible();
  await expect(sheet.getByText('Create Lead',{exact:true})).toBeInViewport();
  expect((await sheet.getByLabel('City',{exact:true}).boundingBox()).y).toBe((await sheet.getByLabel('State',{exact:true}).boundingBox()).y);
  await page.screenshot({path:info.outputPath('entry.png')});
});

test('mobile Load more retains the previous page and resets on a new filter',async({page},info)=>{
  test.skip(info.project.name!=='phone');
  await signIn(page);
  // Supply a synthetic second page without creating 26 records for each browser run.
  await page.route('**/rpc/read_lead_management',async route=>{
    const query=route.request().postDataJSON()?.p_query;
    if(query?.offset==null||query.view!=='all')return route.continue();
    const response=await route.fetch();
    const json=await response.json();
    json.total=26;
    json.rows=Array.from({length:query.offset?1:25},(_,index)=>{
      const id=query.offset+index+1;
      return {id:String(id),number:'LD-'+id,customer:'Synthetic clinic '+id,stage:'new',source:'indiamart',updated_at:new Date().toISOString()};
    });
    await route.fulfill({response,json});
  });
  await page.goto('/leads');
  const cards=page.locator('.lead-mobile-card');
  await expect(cards).toHaveCount(25);
  await page.getByRole('button',{name:'Load more'}).click();
  await expect(cards).toHaveCount(26);
  await expect(cards.first()).toContainText('Synthetic clinic 1');
  await expect(cards.last()).toContainText('Synthetic clinic 26');
  await expect(page.getByRole('button',{name:'Load more'})).toHaveCount(0);
  await page.getByRole('button',{name:'My Leads',exact:true}).click();
  await expect(cards).toHaveCount(0);
  await expect(page.getByText('No leads match this view')).toBeVisible();
});
