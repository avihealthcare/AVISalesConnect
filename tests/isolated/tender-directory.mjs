import {chromium,expect} from '@playwright/test';
import {createServer} from 'vite';
const fixture=`
import React from 'react';
import {createRoot} from 'react-dom/client';
import {Tenders} from '/src/Tenders.tsx';
import '/src/style.css';
const common={authority:'Synthetic Procurement Board',portal:'GeM',reference:'SYNTH-BID',title:'Infant warmer',geography:'Maharashtra',stage:'Identified',priority:'Medium',owner_name:'Synthetic Executive',salesperson_name:'Synthetic Rep',estimate:'39438219.16',source_timezone:'Asia/Kolkata',products:[{model:'IW4000',quantity:6}],participation_mode:'Direct'};
const records=[
 {...common,id:'1',internal_id:'AVI-TND-SYN-001',reference:'SYNTH-001',deadline:'2026-12-30T18:30:00Z',participation_mode:'Authorized Dealer',authorized_dealer_name:'Synthetic Dealer'},
 {...common,id:'2',internal_id:'AVI-TND-SYN-002',reference:'SYNTH-002',title:'Ventilator',deadline:'2026-12-31T18:29:00Z',priority:'High',estimate:'44000'},
 {...common,id:'3',internal_id:'AVI-TND-SYN-003',reference:'SYNTH-003',title:'CPAP',deadline:'2026-12-31T18:30:00Z',geography:'Gujarat',stage:'Awarded',estimate:null},
];
const finance=!location.search.includes('restricted');
window.calls=[];
const db={rpc:async(name,args)=>{window.calls.push([name,args]);return {data:{records,can_register:true,can_view_tender_financials:finance,owners:[],choices:{customers:[],products:[],salespeople:[]},metrics:{active:2,pipeline:'39482219.16',l1:0,awarded:1,decided:1,deadlines:2,exposure:'0'},securities:[]}}}};
createRoot(document.getElementById('root')).render(<div className="sales-shell" data-theme="light"><aside className="sales-sidebar"/><main className="sales-main"><div className="sales-content"><Tenders db={db} organization="synthetic-org" membership="synthetic-member" navigate={id=>{window.opened=id;}}/></div></main></div>);
`;
process.env.VITE_SUPABASE_URL='http://127.0.0.1:5189';
process.env.VITE_SUPABASE_PUBLISHABLE_KEY='synthetic';
const server=await createServer({root:'apps/web',server:{host:'127.0.0.1',port:5189,strictPort:true},
 plugins:[{name:'isolated-tender-directory',enforce:'pre',load(id){if(id.endsWith('/apps/web/src/main.tsx'))return fixture;}}]});
await server.listen();
let browser;
try {
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1660,height:970}});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0]);
  const button=name=>page.getByRole('button',{name,exact:true});
  const rows=page.locator('.tender-directory-table tbody tr');
  await expect(rows).toHaveCount(3);
  await expect(page.getByRole('navigation',{name:'Breadcrumb'})).toContainText(/Dashboard\s*\/\s*Sales\s*\/\s*Tenders/);
  await expect(page.locator('.tender-kpi')).toHaveCount(4);
  await expect(page.getByLabel('Priority',{exact:true})).toBeHidden();
  await button('Filters').click();
  await page.getByLabel('Priority',{exact:true}).selectOption('High');
  await page.getByLabel('State',{exact:true}).selectOption('Maharashtra');
  await expect(button('Filters (2)')).toBeVisible();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('SYNTH-002');
  await button('Done').click();
  await button('Clear Priority filter').click();
  await expect(rows).toHaveCount(2);
  await button('Clear all').click();
  await expect(rows).toHaveCount(3);
  await button('Date Range').click();
  await page.getByLabel('Submission deadline from').fill('2026-12-31');
  await page.getByLabel('Submission deadline to').fill('2026-12-31');
  await expect(rows).toHaveCount(2);
  await expect(rows.last()).toContainText('SYNTH-002');
  await button('Done').click();
  await button('Clear date range').click();
  await page.getByLabel('Sort by').selectOption('estimate');
  await expect(rows.first()).toContainText('SYNTH-002');
  await button('↑ Ascending').click();
  await expect(rows.first()).toContainText('SYNTH-001');
  await expect(rows.last()).toContainText('SYNTH-003');
  await page.getByLabel('Search tenders').fill('Synthetic Dealer');
  await expect(rows).toHaveCount(1);
  await button('Board').click();
  await expect(page.locator('.tender-board-card')).toHaveCount(1);
  await expect(page.locator('.tender-board-card')).toContainText('Authorized Dealer: Synthetic Dealer');
  await button('Open tender').click();
  expect(await page.evaluate(()=>window.opened)).toBe('1');
  await button('Table').click();
  await button('Clear all').click();
  await button('Refresh tenders').click();
  await expect.poll(()=>page.evaluate(()=>window.calls.length)).toBe(2);
  for(const width of [1660,1366,1024,768,390]){
    await page.setViewportSize({width,height:900});
    const layout=await page.evaluate(()=>{
      const card=document.querySelector('.tender-directory'), scroll=document.querySelector('.tender-table-scroll'), action=document.querySelector('td.tender-sticky-action');
      const before=action.getBoundingClientRect().right;
      scroll.scrollLeft=scroll.scrollWidth;
      return {page:document.documentElement.scrollWidth,viewport:innerWidth,card:card.getBoundingClientRect().right,actionBefore:before,actionAfter:action.getBoundingClientRect().right,scrollRight:scroll.getBoundingClientRect().right,tableOverflows:scroll.scrollWidth>scroll.clientWidth};
    });
    expect(layout.page).toBeLessThanOrEqual(layout.viewport+1);
    expect(layout.card).toBeLessThanOrEqual(layout.viewport+1);
    expect(layout.actionBefore).toBeLessThanOrEqual(layout.scrollRight+1);
    expect(layout.actionAfter).toBeLessThanOrEqual(layout.scrollRight+1);
    if(width<=1366)expect(layout.tableOverflows).toBe(true);
    await button('Filters').click();
    await expect(page.getByLabel('Participation / Authorized Dealer')).toBeVisible();
    await page.getByLabel('Participation / Authorized Dealer').selectOption('dealer:Synthetic Dealer');
    await expect(rows).toHaveCount(1);
    await button('Done').click();
    await button('Clear all').click();
    await button('Board').click();
    await expect(page.locator('.tender-board-card')).toHaveCount(3);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
    await button('Table').click();
  }
  await page.goto(server.resolvedUrls.local[0]+'?restricted');
  await expect(rows).toHaveCount(3);
  await expect(page.locator('.tender-kpi').nth(1)).toContainText('••••••••');
  await expect(page.getByLabel('Sort by').locator('option[value=estimate]')).toHaveCount(0);
  await button('Board').click();
  await expect(page.locator('.tender-board-card').first()).toContainText('••••••••');
  expect(errors).toEqual([]);
  console.log('PASS synthetic tender directory: responsive containment, sticky actions, filters, IST dates, sort, board, refresh, navigation callback and financial masking');
}finally{await browser?.close();await server.close();}
