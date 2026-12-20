import {test} from 'node:test';
import assert from 'node:assert/strict';
import {monthlyExpense,receiptFields} from '../../apps/web/src/expenseHelpers.ts';
import {leadTemplate,leadPayload,leadColumns} from '../../apps/web/src/leadSheet.ts';
import {readLeadWorkbook} from '../../apps/web/src/spreadsheets.ts';
test('guided workbook round trips with valid and invalid contact and product fields',async()=>{
  const book=await readLeadWorkbook(await leadTemplate());
  assert.deepEqual(book.data,[leadColumns]);
  const parse=extra=>leadPayload(key=>({prospect_name:'Synthetic clinic',received_at:'2025-12-10',email:'test@example.invalid',...extra})[key]||null,['csv']);
  assert.equal(parse({product_model:'Example'}).products[0].quantity,'1');
  assert.throws(()=>parse({quantity:'2'}),/model/);
  assert.throws(()=>parse({received_at:'2025-02-29'}),/received_at/);
  assert.throws(()=>parse({email:'bad'}),/email/);
  assert.throws(()=>parse({source:'inactive'}),/source/);
});
test('Indian receipt totals and dates stay editable and avoid subtotal and invalid dates',()=>{
  assert.deepEqual(receiptFields('Synthetic Hotel\nDate 18/12/2026\nSubtotal 990\nGrand Total INR 1,188.50'),{amount:'1188.50',day:'2026-12-18',vendor:'Synthetic Hotel'});
  assert.equal(receiptFields('31-02-2026').day,'');
});
test('monthly bill summary is by service month, excludes drafts and other members and uses final approved amounts',()=>{
  const row={kind:'claim',owner_id:'self',draft:{},status:'Submitted',versions:[{snapshot:{lines:[
    {id:'a',service_on:'2026-12-11',claimed:200,allowed:180},{service_on:'2026-11-30',claimed:10,allowed:5}]}}]};
  assert.deepEqual(monthlyExpense([row,{...row,owner_id:'other'},{...row,status:'Draft'},
    {...row,status:'Reimbursed',final_allowances:[{id:'a',amount:160}]}],'self','2026-12-20'),{approved:160,pending:200});
});
