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

test('field team completes attendance, planned visit, DSR and follow-up with event-only GPS',async({page},info)=>{
  test.setTimeout(90_000);
  page.setDefaultTimeout(10_000);
  const account=execFileSync(process.execPath,['scripts/bootstrap-local.mjs','--disposable','--pilot-admin'],{
    encoding:'utf8',stdio:['ignore','pipe','pipe'],
  });
  const email=/^Email: (.+)$/m.exec(account)[1];
  const password=/^Password: (.+)$/m.exec(account)[1];
  const hospital='Synthetic Field Hospital';
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date());
  const tomorrow=new Date(Date.parse(today+'T00:00:00Z')+86_400_000).toISOString().slice(0,10);
  await page.addInitScript(()=>{
    window.gpsAttempts=[];
    const permission=Object.assign(new EventTarget(),{state:'granted'});
    Object.defineProperty(navigator.permissions,'query',{value:async()=>permission,configurable:true});
    navigator.geolocation.getCurrentPosition=(success,error,options)=>{
      window.gpsAttempts.push(options.enableHighAccuracy);
      if(window.fixtureGpsUnavailable)return queueMicrotask(()=>error({code:3}));
      if(location.pathname==='/attendance'&&options.enableHighAccuracy){
        return queueMicrotask(()=>error({code:3}));
      }
      const visitPoint=window.fixturePosition??{latitude:19.076,longitude:72.8777};
      queueMicrotask(()=>success({timestamp:Date.now(),coords:{...visitPoint,accuracy:16}}));
    };
    navigator.geolocation.watchPosition=success=>{
      setTimeout(()=>success({timestamp:Date.now(),coords:{latitude:window.visitOutside?19.084:19.076,longitude:72.8777,accuracy:16}}),150);
      return 918;
    };
    navigator.geolocation.clearWatch=()=>{};
  });
  await page.goto('/attendance');
  await page.getByLabel('Email',{exact:true}).fill(email);
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  const team=page.getByRole('heading',{name:'Attendance & Field Workforce Log',exact:true});
  if(info.project.name!=='phone'){
    await expect(team).toBeVisible();
    await page.getByRole('button',{name:'My Workday',exact:true}).click();
  }
  await expect(page.getByRole('heading',{name:'Attendance',exact:true})).toBeVisible();
  const hero=page.getByRole('region',{name:'Today’s attendance'});
  await expect(hero.locator('select')).toHaveCount(0);
  await expect(hero.getByRole('status')).toContainText('GPS Ready · ±16m');
  expect(await page.evaluate(()=>window.gpsAttempts)).toEqual([true,false]);
  await hero.getByRole('button',{name:/Start Workday/}).click();
  await expect(hero.getByText('Active · Field Work')).toBeVisible();
  if(info.project.name==='phone')await page.screenshot({path:info.outputPath('workday.png')});
  await hero.getByRole('button',{name:/Stop Workday/}).click();
  await expect(hero.getByText('Workday Completed')).toBeVisible();
  expect(await page.evaluate(()=>window.gpsAttempts)).toEqual([true,false,true,false,true,false]);
  const log=page.getByRole('region',{name:'Recent Attendance Log'});
  await expect(log.getByRole('link',{name:'View start location on Google Maps'})).toHaveAttribute('href',/19.076,72.8777/);
  await expect(log.getByRole('link',{name:'View stop location on Google Maps'})).toBeVisible();
  if(info.project.name!=='phone'){
    await page.getByRole('button',{name:'Team Attendance',exact:true}).click();
    const table=page.getByRole('region',{name:'Team attendance',exact:true});
    await expect(table.getByRole('columnheader')).toHaveCount(7);
    await expect(table.getByRole('link',{name:'View on Map ↗'})).toHaveAttribute('href',/maps\/dir\/19.076,72.8777\/19.076,72.8777/);
    await page.screenshot({path:info.outputPath('team-attendance.png')});
    await page.getByRole('button',{name:'Office / Plant',exact:true}).click();
    await expect(table.getByText('No shifts match this date and filters.')).toBeVisible();
    await page.getByRole('button',{name:'All Modes',exact:true}).click();
    const download=page.waitForEvent('download');
    await page.getByRole('button',{name:'Export CSV',exact:true}).click();
    expect((await download).suggestedFilename()).toBe('attendance-'+today+'.csv');
    await page.getByRole('button',{name:'My Workday',exact:true}).click();
  }
  await page.getByRole('button',{name:'Request Correction'}).click();
  const dialog=page.getByRole('dialog');
  const yesterday=new Date(Date.parse(today+'T00:00:00Z')-86_400_000).toISOString().slice(0,10);
  await dialog.getByLabel('Attendance date').fill(yesterday);
  await dialog.getByLabel('Requested punch-in (IST)').fill('09:00');
  await dialog.getByLabel('Requested punch-out (IST)').fill('17:00');
  await dialog.getByRole('radio',{name:'Work From Home',exact:true}).check();
  await dialog.getByLabel('Justification').fill('Worked remotely after the customer call');
  await dialog.getByRole('button',{name:'Request Correction',exact:true}).click();
  await page.getByRole('button',{name:/^Corrections/}).click();
  await expect(page.getByText('Worked remotely after the customer call')).toBeVisible();

  await page.goto('/customers');
  await page.getByRole('button',{name:'Add Customer',exact:true}).click();
  await dialog.getByLabel('Customer name',{exact:true}).fill(hospital);
  await dialog.getByLabel('Main telephone number',{exact:true}).fill('9000000009');
  await dialog.getByLabel('Latitude',{exact:true}).fill('19.077');
  await dialog.getByLabel('Longitude',{exact:true}).fill('72.8777');
  await dialog.getByRole('button',{name:'Save customer'}).click();
  await expect(page.getByRole('heading',{name:hospital,exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Sites / Branches',exact:true})).toHaveCount(0);
  await expect(page.getByRole('heading',{name:'Facility Metrics',exact:true})).toBeVisible();

  await page.goto('/field-visits');
  await page.getByRole('button',{name:'Check In to Visit',exact:true}).click();
  await expect(dialog.locator('select')).toHaveCount(0);
  await dialog.getByRole('combobox',{name:'Find a customer',exact:true}).fill('9000000009');
  await expect(dialog.getByRole('option',{name:hospital})).toBeVisible();
  await dialog.getByRole('combobox',{name:'Find a customer',exact:true}).press('ArrowDown');
  await dialog.getByRole('combobox',{name:'Find a customer',exact:true}).press('Enter');
  const locationStatus=dialog.getByRole('region',{name:'Location evidence'}).getByRole('status');
  await expect(locationStatus).toContainText('GPS captured');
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
  await page.evaluate(()=>{window.visitOutside=true;window.fixturePosition={latitude:19.084,longitude:72.8777};});
  await dialog.getByRole('region',{name:'Location evidence'}).getByRole('button',{name:'Refresh GPS',exact:true}).click();
  await expect(locationStatus).toContainText('19.0840° N');
  await expect(dialog.getByRole('button',{name:'Confirm Check-In',exact:true})).toBeEnabled();
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();

  await page.goto('/visit-planner');
  await page.getByRole('button',{name:/Plan visit on/}).filter({visible:true}).first().click();
  await expect(dialog.locator('select')).toHaveCount(0);
  await expect(dialog.getByLabel('Date (IST)',{exact:true})).not.toHaveValue('');
  await dialog.getByRole('button',{name:'Today',exact:true}).click();
  await expect(dialog.getByLabel('Date (IST)',{exact:true})).toHaveValue(today);
  await dialog.getByRole('combobox',{name:'Find a customer',exact:true}).fill(hospital);
  await dialog.getByRole('option',{name:hospital}).click();
  await dialog.getByRole('button',{name:'Synthetic Visit Contact',exact:true}).click();
  await dialog.getByRole('button',{name:'Lead Follow-up',exact:true}).click();
  await dialog.getByLabel('Start Time (IST)',{exact:true}).fill('23:45');
  await dialog.getByRole('button',{name:'45m',exact:true}).click();
  await expect(dialog.getByText(/Ends at .* IST the next day/)).toBeVisible();
  await dialog.getByLabel('Start Time (IST)',{exact:true}).fill('10:00');
  await dialog.getByRole('button',{name:'Check Current Location',exact:true}).click();
  await expect(dialog.getByRole('link',{name:'View Map ↗'})).toHaveAttribute('href',/19.076,72.8777/);
  await dialog.getByRole('button',{name:'Schedule Visit',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'Visit scheduled.'})).toBeVisible();
  await page.getByRole('button',{name:'Today',exact:true}).click();
  await page.getByRole('button',{name:'Check In →',exact:true}).filter({visible:true}).click();
  await expect(page).toHaveURL(/\/field-visits\//);
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('select')).toHaveCount(0);
  await expect(dialog.getByRole('button',{name:'Synthetic Visit Contact',exact:true})).toHaveAttribute('aria-pressed','true');
  const gps=dialog.getByRole('region',{name:'Location evidence',exact:true});
  await expect(gps.getByRole('status')).toContainText('GPS captured');
  const highBefore=await page.evaluate(()=>window.gpsAttempts.filter(Boolean).length);
  await dialog.getByRole('button',{name:'Confirm Check-In',exact:true}).click();
  await expect(page.getByRole('row').filter({hasText:hospital}).filter({hasText:'Active'})).toBeVisible();
  expect(await page.evaluate(()=>window.gpsAttempts.filter(Boolean).length)).toBe(highBefore+1);
  if(info.project.name==='phone'){
    await page.getByRole('button',{name:'Open quick actions'}).click();
    await page.getByRole('dialog',{name:'Quick actions'}).getByRole('button',{name:'Record Visit',exact:true}).click();
  } else await page.getByRole('row').filter({hasText:hospital}).filter({hasText:'Active'}).getByRole('button',{name:'Check Out',exact:true}).click();
  await page.evaluate(()=>{window.fixturePosition={latitude:19.1,longitude:72.9};});
  await expect(dialog.locator('form').first().locator('[required]:not([name=outcome])')).toHaveCount(0);
  await dialog.getByRole('button',{name:'Capture Location'}).click();
  await expect(dialog.getByRole('status')).toContainText('19.1000° N');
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
  await expect(report.getByText('Visits with location exceptions').locator('..')).toContainText('0');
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
  await expect(page.getByRole('heading',{name:'Quick Log Expense',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Remove link',exact:true})).toBeVisible();
  await page.evaluate(()=>{window.fixturePosition={latitude:19.1,longitude:72.9};});
  const quick=page.getByRole('region',{name:'Quick Log Expense'});
  await quick.getByRole('button',{name:'Capture Location',exact:true}).click();
  await expect(quick.getByRole('link',{name:'View Map ↗'})).toHaveAttribute('href',/19.1,72.9/);
  if(info.project.name==='desktop'){
    await page.goto('/field-visits');
    await page.getByRole('button',{name:'Check In to Visit',exact:true}).click();
    await dialog.getByRole('button',{name:'+ New Provisional',exact:true}).click();
    const provisional='Synthetic checkout without GPS';
    await dialog.getByLabel('Hospital / Organisation Name').fill(provisional);
    await dialog.getByRole('button',{name:'Confirm Check-In',exact:true}).click();
    const visit=page.getByRole('row').filter({hasText:provisional}).filter({hasText:'Active'});
    await expect(visit).toBeVisible();
    await page.evaluate(()=>{window.fixtureGpsUnavailable=true;});
    await visit.getByRole('button',{name:'Check Out',exact:true}).click();
    await expect(dialog.getByRole('status')).toContainText('Location request timed out');
    await expect(dialog.getByRole('button',{name:'Retry GPS',exact:true})).toBeEnabled();
    await dialog.getByRole('radio',{name:'No Decision',exact:true}).check();
    await dialog.getByRole('button',{name:'Check Out & Complete Report',exact:true}).click();
    await expect(page.getByText('Visit report saved.')).toBeVisible();
  }
});
