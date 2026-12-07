import {execFileSync} from 'node:child_process';
import {expect,test} from '@playwright/test';

const routes=[
  ['/dashboard','Executive Sales & Field Operations Overview'],
  ['/users','User Management'],
  ['/customers','Customers & Partners'],
  ['/leads','Hospital & Institutional Leads'],
  ['/attendance',/^(Attendance|Attendance & Field Workforce Log)$/],
  ['/visit-planner','Visit Planner'],
  ['/field-visits','Field Visits'],
  ['/tenders','Government & Institutional Tenders'],
  ['/expenses','Travel & Expenses'],
  ['/demonstrations','Demonstrations'],
];

test('QA workspaces render without browser errors or page overflow',async({page})=>{
  test.setTimeout(90_000);
  const account=execFileSync(process.execPath,['scripts/bootstrap-local.mjs','--disposable','--pilot-admin'],{
    encoding:'utf8',stdio:['ignore','pipe','pipe'],
  });
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{
    if(message.type()!=='error')return;
    const url=message.location().url;
    errors.push(url?`${message.text()} (${new URL(url).pathname})`:message.text());
  });
  await page.goto(routes[0][0]);
  await page.getByLabel('Email',{exact:true}).fill(/^Email: (.+)$/m.exec(account)[1]);
  await page.getByLabel('Password',{exact:true}).fill(/^Password: (.+)$/m.exec(account)[1]);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.getByRole('heading',{name:routes[0][1],exact:true})).toBeVisible();
  for(const [url,title] of routes.slice(1)){
    await page.goto(url);
    await expect(page.getByRole('heading',{name:title,exact:true})).toBeVisible();
    await page.getByText(/^(Loading |Checking access)/i).first().waitFor({state:'hidden'});
    await expect(page.locator('main [role="alert"]')).toHaveCount(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),url).toBe(true);
  }
  expect(errors).toEqual([]);
});
