import {execFileSync} from 'node:child_process';
import {expect,test} from '@playwright/test';

test('task and visit dialogs keep inputs and actions on screen',async({page})=>{
  const account=execFileSync(process.execPath,['scripts/bootstrap-local.mjs','--disposable','--pilot-admin'],{
    encoding:'utf8',stdio:['ignore','pipe','pipe'],
  });
  await page.goto('/tasks');
  await page.getByLabel('Email',{exact:true}).fill(/^Email: (.+)$/m.exec(account)[1]);
  await page.getByLabel('Password',{exact:true}).fill(/^Password: (.+)$/m.exec(account)[1]);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Follow-ups and Tasks',exact:true})).toBeVisible();

  const viewport=page.viewportSize();
  for(const [route,title,firstControl,notes] of [
    ['/tasks','Create Task','Task Title','Notes / Description'],
    ['/field-visits','Check In to Visit','Find a customer','Preparation Notes / Checklist'],
    ['/visit-planner','Plan Visit','Find a customer','Preparation Notes / Checklist'],
  ]) {
    await page.goto(route);
    await page.getByRole('button',{name:title,exact:true}).click();
    const dialog=page.getByRole('dialog',{name:title,exact:true});
    const close=dialog.getByRole('button',{name:'Close dialog'});
    const submit=dialog.locator('button[type="submit"]');
    await expect(dialog.getByLabel(firstControl,{exact:true})).toBeInViewport({ratio:0.9});
    await expect(submit).toBeInViewport({ratio:0.9});
    await page.setViewportSize({...viewport,height:520});
    await expect(dialog).toHaveJSProperty('open',true);
    await dialog.evaluate(element=>{element.scrollTop=element.scrollHeight;});
    const notesField=dialog.getByRole('textbox',{name:notes,exact:true});
    await expect(notesField).toBeInViewport({ratio:0.9});
    await expect(close).toBeInViewport({ratio:0.9});
    await expect(submit).toBeInViewport({ratio:0.9});
    const position=await notesField.evaluate(element=>{
      const notes=element.getBoundingClientRect();
      const dialog=element.closest('dialog');
      return {
        notesTop:notes.top,
        notesBottom:notes.bottom,
        headerBottom:dialog.querySelector('.lead-dialog-header').getBoundingClientRect().bottom,
        footerTop:dialog.querySelector('.visit-check-footer').getBoundingClientRect().top,
      };
    });
    expect(position.notesTop).toBeGreaterThanOrEqual(position.headerBottom);
    expect(position.notesBottom).toBeLessThanOrEqual(position.footerTop);
    await close.click();
    await page.setViewportSize(viewport);
  }
});

test('field team completes attendance, planned visit, DSR and follow-up with event-only GPS',async({page,context},info)=>{
  test.setTimeout(90_000);
  page.setDefaultTimeout(10_000);
  const account=execFileSync(process.execPath,['scripts/bootstrap-local.mjs','--disposable','--pilot-admin'],{
    encoding:'utf8',stdio:['ignore','pipe','pipe'],
  });
  const email=/^Email: (.+)$/m.exec(account)[1];
  const password=/^Password: (.+)$/m.exec(account)[1];
  const at='http://127.0.0.1:5173';
  const hospital='Synthetic Field Hospital';
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date());
  const tomorrow=new Date(Date.parse(today+'T00:00:00Z')+86_400_000).toISOString().slice(0,10);
  await context.grantPermissions(['geolocation'],{origin:at});
  await context.setGeolocation({latitude:19.076,longitude:72.8777,accuracy:16});
  await page.addInitScript(()=>{
    window.gpsRequests=0;
    const point=navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
    window.gpsWatchStopped=0;
    navigator.geolocation.getCurrentPosition=(success,error,options)=>{
      window.gpsRequests++;
      if(location.pathname==='/attendance'&&window.gpsRequests===1){
        return point(value=>success({timestamp:value.timestamp,coords:{
          latitude:value.coords.latitude,longitude:value.coords.longitude,accuracy:220,
        }}),error,options);
      }
      return point(success,error,options);
    };
    navigator.geolocation.watchPosition=success=>{
      setTimeout(()=>success({timestamp:Date.now(),coords:{latitude:window.visitOutside?19.084:19.076,longitude:72.8777,accuracy:16}}),150);
      return 918;
    };
    navigator.geolocation.clearWatch=id=>{if(id===918)window.gpsWatchStopped++;};
  });
  await page.goto('/attendance');
  await page.getByLabel('Email',{exact:true}).fill(email);
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Attendance',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Start Working Day'}).click();
  let dialog=page.getByRole('dialog');
  await expect(dialog.getByRole('button',{name:'Start Working Day',exact:true})).toBeDisabled();
  expect(await page.evaluate(()=>window.gpsRequests)).toBe(0);
  await dialog.getByRole('button',{name:'Capture Location'}).click();
  await expect(dialog.getByRole('status')).toContainText('±16 m');
  expect(await page.evaluate(()=>window.gpsRequests)).toBe(1);
  expect(await page.evaluate(()=>window.gpsWatchStopped)).toBe(1);
  await dialog.getByRole('button',{name:'Start Working Day',exact:true}).click();
  await page.getByRole('button',{name:'End Working Day',exact:true}).click();
  await dialog.getByLabel('Log Location Exception').check();
  await expect(dialog.getByRole('button',{name:'End Working Day',exact:true})).toBeDisabled();
  await dialog.getByLabel('Location exception reason').fill('Office GPS signal unavailable');
  await dialog.getByRole('button',{name:'End Working Day',exact:true}).click();
  await expect(page.getByText('Workday ended')).toBeVisible();
  await page.getByRole('button',{name:'Attendance Log',exact:true}).click();
  await page.getByRole('button',{name:'Show coordinates',exact:true}).click();
  await expect(page.getByRole('link',{name:/View on Map.*Punch in/})).toHaveAttribute('href',/19.076000.*72.877700/);
  await page.getByRole('button',{name:'Request Correction'}).click();
  const yesterday=new Date(Date.parse(today+'T00:00:00Z')-86_400_000).toISOString().slice(0,10);
  await dialog.getByLabel('Attendance date').fill(yesterday);
  await dialog.getByLabel('Requested punch-in (IST)').fill('09:00');
  await dialog.getByLabel('Requested punch-out (IST)').fill('17:00');
  await dialog.getByLabel('Requested status').selectOption('Work From Home');
  await dialog.getByLabel('Justification').fill('Worked remotely after the customer call');
  await dialog.getByRole('button',{name:'Request Correction',exact:true}).click();
  await page.getByRole('button',{name:'My Corrections'}).click();
  await expect(page.getByText('Worked remotely after the customer call')).toBeVisible();

  await page.goto('/customers');
  await page.getByRole('button',{name:'Add Customer',exact:true}).click();
  await dialog.getByLabel('Customer name',{exact:true}).fill(hospital);
  await dialog.getByLabel('Main telephone number',{exact:true}).fill('9000000009');
  await dialog.getByLabel('Latitude',{exact:true}).fill('19.077');
  await dialog.getByLabel('Longitude',{exact:true}).fill('72.8777');
  await dialog.getByRole('button',{name:'Save customer'}).click();
  await expect(page.getByRole('heading',{name:hospital,exact:true})).toBeVisible();
  await page.getByRole('button',{name:'+ Add Site',exact:true}).click();
  await dialog.getByLabel('Site name').fill('North campus');
  await dialog.getByLabel('Address',{exact:true}).fill('1 Synthetic Road');
  await dialog.getByLabel('Site latitude').fill('19.076');
  await dialog.getByLabel('Site longitude').fill('72.8777');
  await dialog.getByRole('button',{name:'Save site',exact:true}).click();
  await expect(dialog).toBeHidden();

  await page.goto('/field-visits');
  await page.getByRole('button',{name:'Check In to Visit',exact:true}).click();
  await expect(dialog.locator('select')).toHaveCount(0);
  await dialog.getByRole('combobox',{name:'Find a customer',exact:true}).fill('9000000009');
  await expect(dialog.getByRole('option',{name:hospital})).toBeVisible();
  await dialog.getByRole('combobox',{name:'Find a customer',exact:true}).press('ArrowDown');
  await dialog.getByRole('combobox',{name:'Find a customer',exact:true}).press('Enter');
  const branch=dialog.getByRole('button',{name:'North campus'});
  const locationStatus=dialog.getByRole('region',{name:'Location evidence'}).getByRole('status');
  await expect(branch).toHaveAttribute('aria-pressed','true');
  await expect(locationStatus).toContainText('0m from hospital site');
  await branch.click();
  await expect(locationStatus).toContainText('111m from hospital site');
  await branch.click();
  await expect(locationStatus).toContainText('0m from hospital site');
  if(info.project.name==='phone'){
    const footer=await dialog.getByRole('button',{name:'Confirm Check-In'}).boundingBox();
    const gpsRegion=dialog.getByRole('region',{name:'Location evidence'});
    await gpsRegion.scrollIntoViewIfNeeded();
    const gpsCard=await gpsRegion.boundingBox();
    expect(footer.y+footer.height).toBeLessThanOrEqual(page.viewportSize().height);
    expect(gpsCard.y+gpsCard.height).toBeLessThan(footer.y);
  }
  await dialog.getByRole('button',{name:'+ Add Contact',exact:true}).click();
  await dialog.getByLabel('Name',{exact:true}).fill('Synthetic Visit Contact');
  await dialog.getByRole('button',{name:'Save Contact',exact:true}).click();
  await expect(dialog.getByRole('button',{name:'Synthetic Visit Contact'})).toHaveAttribute('aria-pressed','true');
  await dialog.getByRole('button',{name:'Product Demo',exact:true}).click();
  await dialog.getByRole('button',{name:'High',exact:true}).click();
  await dialog.getByRole('button',{name:'+ Demo Unit',exact:true}).click();
  await expect(dialog.getByLabel('Preparation Notes')).toHaveValue('• Demo Unit');
  await context.setGeolocation({latitude:19.084,longitude:72.8777,accuracy:16});
  await page.evaluate(()=>{window.visitOutside=true;});
  await dialog.getByRole('region',{name:'Location evidence'}).getByRole('button',{name:'Refresh',exact:true}).click();
  await expect(dialog.getByRole('region',{name:'Location evidence'}).getByRole('status')).toContainText('500m limit');
  await expect(dialog.getByRole('button',{name:'Confirm Check-In',exact:true})).toBeDisabled();
  await dialog.getByLabel('Log Location Exception').check();
  await expect(dialog.getByRole('button',{name:'Confirm Check-In',exact:true})).toBeEnabled();
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();

  await context.setGeolocation({latitude:19.076,longitude:72.8777,accuracy:16});
  await page.goto('/visit-planner');
  await page.getByRole('button',{name:/Plan visit on/}).filter({visible:true}).first().click();
  await expect(dialog.locator('select')).toHaveCount(0);
  await expect(dialog.getByLabel('Date (IST)',{exact:true})).not.toHaveValue('');
  await dialog.getByRole('button',{name:'Today',exact:true}).click();
  await expect(dialog.getByLabel('Date (IST)',{exact:true})).toHaveValue(today);
  await dialog.getByRole('combobox',{name:'Find a customer',exact:true}).fill(hospital);
  await dialog.getByRole('option',{name:hospital}).click();
  await expect(dialog.getByRole('button',{name:'North campus',exact:true})).toHaveAttribute('aria-pressed','true');
  await dialog.getByRole('button',{name:'Synthetic Visit Contact',exact:true}).click();
  await dialog.getByRole('button',{name:'Lead Follow-up',exact:true}).click();
  await dialog.getByLabel('Start Time (IST)',{exact:true}).fill('23:45');
  await dialog.getByRole('button',{name:'45m',exact:true}).click();
  await expect(dialog.getByText(/Ends at .* IST the next day/)).toBeVisible();
  await dialog.getByLabel('Start Time (IST)',{exact:true}).fill('10:00');
  await dialog.getByRole('button',{name:'Schedule Visit',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'Visit scheduled.'})).toBeVisible();
  await page.getByRole('button',{name:'Today',exact:true}).click();
  await page.getByRole('button',{name:'Check In →',exact:true}).filter({visible:true}).click();
  await expect(page).toHaveURL(/\/field-visits\//);
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('select')).toHaveCount(0);
  await expect(dialog.getByRole('button',{name:'Synthetic Visit Contact',exact:true})).toHaveAttribute('aria-pressed','true');
  const gps=dialog.getByRole('region',{name:'Location evidence',exact:true});
  await expect(gps.getByRole('status')).toContainText('GPS Locked');
  await expect(gps.getByRole('status')).toContainText('0m from hospital site');
  expect(await page.evaluate(()=>window.gpsRequests)).toBe(1);
  await dialog.getByRole('button',{name:'Confirm Check-In',exact:true}).click();
  await expect(page.getByRole('row').filter({hasText:hospital}).filter({hasText:'Active'})).toBeVisible();
  if(info.project.name==='phone'){
    await page.getByRole('button',{name:'Open quick actions'}).click();
    await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Record Visit',exact:true}).click();
  } else await page.getByRole('row').filter({hasText:hospital}).filter({hasText:'Active'}).getByRole('button',{name:'Check Out',exact:true}).click();
  await context.setGeolocation({latitude:19.1,longitude:72.9,accuracy:16});
  await dialog.getByRole('button',{name:'Capture Location'}).click();
  await expect(dialog.getByRole('status')).toContainText('Outside check-in radius');
  await dialog.getByLabel('Log Location Exception').check();
  await dialog.getByLabel('Location exception reason').fill('Meeting was at the off-site admin building');
  await dialog.getByRole('radio',{name:'Quotation Requested',exact:true}).check();
  await dialog.getByLabel('Next action',{exact:true}).fill('Send equipment specification');
  await dialog.getByLabel('Next follow-up date and time (IST)').fill(tomorrow+'T10:00');
  await dialog.getByLabel('Create New Lead from Visit').check();
  await dialog.getByRole('button',{name:'Check Out & Complete Report',exact:true}).click();
  await expect(page.getByText('Visit report saved.')).toBeVisible();
  const expenseShortcut = await page.getByRole('link', { name: '+ Log Expense' }).getAttribute('href');
  expect(expenseShortcut).toMatch(/^\/expenses\?visit=[a-f0-9-]{36}$/);
  await page.getByRole('button',{name:'Daily Sales Reports (DSR)',exact:true}).click();
  const report=page.getByRole('region',{name:'Daily Sales Report'});
  await expect(report).toContainText('1 of 1');
  await expect(report).toContainText(hospital);
  await expect(report.getByText('Visits with location exceptions').locator('..')).toContainText('1');
  await page.getByRole('button',{name:'Map View',exact:true}).click();
  await expect(page.getByRole('img',{name:/Check-in and registered hospital positions/})).toBeVisible();
  await page.goto('/field-visits');
  await page.getByRole('button',{name:'Check In to Visit',exact:true}).click();
  await dialog.getByRole('combobox',{name:'Find a customer',exact:true}).fill(hospital);
  await dialog.getByRole('option',{name:hospital}).click();
  const linkedLead=dialog.getByRole('group',{name:'Linked Lead',exact:true});
  await linkedLead.getByRole('button',{name:'+ Link Lead',exact:true}).click();
  await linkedLead.getByRole('button',{name:/LD-.*Synthetic Field Hospital/}).click();
  await expect(linkedLead.getByRole('button',{name:'Remove linked lead'})).toBeVisible();
  await linkedLead.getByRole('button',{name:'Remove linked lead'}).click();
  await expect(linkedLead.getByRole('group',{name:'Active leads for this customer'})).toBeVisible();
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();

  await page.goto('/customers');
  await page.getByRole('button',{name:hospital,exact:true}).click();
  await expect(page.getByRole('region',{name:'Upcoming Tasks'})).toContainText('Send equipment specification');
  await page.getByRole('button',{name:'Field Visits',exact:true}).last().click();
  await expect(page.getByRole('region',{name:'Visit History'})).toContainText('Quotation Requested');
  await page.goto('/tasks');
  const shell=page.locator('.sales-shell');
  if(await shell.getAttribute('data-theme')==='light'){
    await page.getByLabel('User profile').click();
    await page.getByRole('button',{name:'Switch to dark mode'}).click();
  }
  await expect(shell).toHaveAttribute('data-theme','dark');
  await page.getByRole('button',{name:'Upcoming',exact:true}).click();
  const followup=page.getByRole('listitem').filter({hasText:'Send equipment specification'});
  await expect(followup).toHaveCount(1);
  await followup.getByRole('button',{name:'Reschedule',exact:true}).click();
  await dialog.getByLabel('Time (IST)',{exact:true}).fill('11:00');
  await dialog.getByLabel('Reschedule reason').fill('Customer is available one hour later');
  await dialog.getByRole('button',{name:'Reschedule',exact:true}).click();
  await followup.getByText('Task history').click();
  await expect(followup).toContainText('Customer is available one hour later');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await page.getByRole('button',{name:'Create Task',exact:true}).click();
  await expect(dialog.locator('select')).toHaveCount(0);
  await expect(dialog.getByRole('button',{name:'Me',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(dialog.getByRole('button',{name:'Medium',exact:true})).toHaveAttribute('aria-pressed','true');
  await dialog.getByLabel('Task Title').fill('Synthetic proposal follow-up');
  await dialog.getByRole('button',{name:'Quote / Proposal',exact:true}).click();
  await dialog.getByLabel('Search linked records').fill(hospital);
  await dialog.getByRole('button',{name:hospital,exact:true}).click();
  await dialog.getByRole('button',{name:'Tomorrow',exact:true}).click();
  await dialog.getByRole('button',{name:'Create Task',exact:true}).click();
  await page.getByRole('searchbox',{name:'Search tasks'}).fill('proposal follow-up');
  const createdTask=page.getByRole('listitem').filter({hasText:'Synthetic proposal follow-up'});
  await expect(createdTask).toContainText(hospital);
  await createdTask.getByRole('button',{name:'Start',exact:true}).click();
  await expect(createdTask).toContainText('In Progress');
  await createdTask.getByRole('button',{name:'Complete Synthetic proposal follow-up'}).click();
  await dialog.getByLabel('Completion notes').fill('Synthetic quote confirmed. No further action needed.');
  await dialog.getByRole('button',{name:'Complete Task',exact:true}).click();
  await page.getByRole('button',{name:'Completed',exact:true}).click();
  await expect(createdTask).toContainText('Completed');
  await page.goto(expenseShortcut);
  await expect(page.getByRole('heading',{name:'Log expense',exact:true})).toBeVisible();
  await expect(page.getByText('Add Related Record (1)',{exact:true})).toBeVisible();
});
