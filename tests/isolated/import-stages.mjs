import {chromium, expect} from '@playwright/test';
import {createServer} from 'vite';

const fixture = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {LeadImport} from './LeadImport';
const stages = [
  ['new','New Inquiry','new'],['contacted','Contacted','active'],
  ['qualified','Qualified','qualified'],['demo_requested','Demonstration Requested','qualified'],
  ['lost','Lost','lost'],['not_qualified','Closed – Not Qualified','closed'],
  ['custom_hold','Custom Hold','hold'],['won','Won','won'],
].map(([code,label,behavior])=>({kind:'stage',active:true,code,label,behavior,sort_order:1}));
window.calls=[];
const db={rpc:async(name,args)=>{
  window.calls.push({name,args});
  if(window.failOnce){window.failOnce=false;return {error:{message:'Synthetic interrupted response'}};}
  return {data:{id:'synthetic-lead'}};
}};
createRoot(document.getElementById('root')).render(<LeadImport
  db={db} organization="synthetic-org" sources={['csv']}
  staff={[{id:'synthetic-owner',name:'Synthetic representative'}]} stages={stages}
  lossReasons={[{kind:'loss',active:true,code:'price',label:'Price too high'}]}
  onSaved={()=>{}}/>);
`;
const server = await createServer({
  root:'apps/web',
  server:{host:'127.0.0.1',port:5189,strictPort:true},
  plugins:[{name:'import-stage-fixture',enforce:'pre',load(id){
    if(id.endsWith('/apps/web/src/main.tsx'))return fixture;
  }}],
});
await server.listen();
let browser;
try {
  browser = await chromium.launch({channel:'chrome',headless:true});
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(server.resolvedUrls.local[0]);
  const upload = async (nextAction='Call customer') => page.getByLabel('CSV or Excel file').setInputFiles({
    name:'synthetic.csv',mimeType:'text/csv',
    buffer:Buffer.from('prospect_name,received_at,contact_route,requirement_text,next_action\nSynthetic Clinic,2025-01-01T10:00:00+05:30,fixture@example.invalid,Synthetic warmer,'+nextAction+'\n'),
  });
  for (const stage of ['new','contacted','qualified','demo_requested','lost','not_qualified','custom_hold','won']) {
    await upload();
    try {
      await page.getByLabel('Assign leads to',{exact:true}).selectOption('synthetic-owner');
    } catch (error) {
      console.log(await page.locator('body').innerText());
      throw error;
    }
    await page.getByLabel('Initial sales stage',{exact:true}).selectOption(stage);
    if(stage==='lost'){
      await expect(page.getByRole('button',{name:/Import \d+ valid/})).toBeDisabled();
      await page.getByLabel('Lost lead reason',{exact:true}).selectOption('price');
    }
    if(stage==='not_qualified'){
      await expect(page.getByRole('button',{name:/Import \d+ valid/})).toBeDisabled();
      await page.getByLabel('Closure reason',{exact:true}).fill('Historical customer closure');
    }
    await page.getByRole('button',{name:'Import 1 valid row',exact:true}).click();
    await expect(page.getByText('1 CSV row saved or matched to your earlier import.')).toBeVisible();
    const call = await page.evaluate(()=>window.calls.at(-1));
    expect(call.args.p_input.fields.stage).toBe(stage);
    expect(call.args.p_input.fields.owner).toBe('synthetic-owner');
    if(stage==='lost')expect(call.args.p_input.fields.loss_reason).toBe('price');
    if(stage==='not_qualified')expect(call.args.p_input.fields.description).toContain('Historical customer closure');
  }
  await upload('');
  await page.getByLabel('Initial sales stage',{exact:true}).selectOption('demo_requested');
  await expect(page.getByText('Qualified leads need a next action or follow-up date.',{exact:true})).toBeVisible();
  await page.getByLabel('Initial sales stage',{exact:true}).selectOption('contacted');
  await page.evaluate(()=>{window.failOnce=true;});
  await page.getByRole('button',{name:'Import 1 valid row',exact:true}).click();
  await expect(page.getByText(/Import paused at CSV row/)).toBeVisible();
  await expect(page.getByLabel('Initial sales stage',{exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'Import 1 valid row',exact:true}).click();
  await expect(page.getByText('1 CSV row saved or matched to your earlier import.')).toBeVisible();
  const retries = await page.evaluate(()=>window.calls.slice(-2));
  expect(retries[0].args).toEqual(retries[1].args);
  console.log('PASS all stage choices, required reasons, qualified validation, and stable retry payloads');
} finally {
  await browser?.close();
  await server.close();
}
