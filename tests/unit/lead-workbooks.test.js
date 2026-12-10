import test from 'node:test';
import assert from 'node:assert/strict';
import {utils,write} from 'xlsx';
import {readLeadWorkbook} from '../../apps/web/src/spreadsheets.ts';

test('lead workbook preview reads legacy and current Excel files and flags formulas',async()=>{
  for(const bookType of ['biff8','xlsx']){
    const book=utils.book_new();
    const sheet=utils.aoa_to_sheet([
      ['prospect_name','received_at','contact_route'],
      ['Synthetic hospital','2026-01-01T10:00:00+05:30','+919000000001'],
    ]);
    utils.book_append_sheet(book,sheet,'Leads');
    const parsed=await readLeadWorkbook(write(book,{type:'array',bookType}));
    assert.deepEqual(parsed.data,[['prospect_name','received_at','contact_route'],
      ['Synthetic hospital','2026-01-01T10:00:00+05:30','+919000000001']]);
  }
  const book=utils.book_new();
  const serial=(Date.UTC(2026,0,1,10)-Date.UTC(1899,11,30))/86_400_000;
  const sheet=utils.aoa_to_sheet([['prospect_name','received_at'],['Example',serial]]);
  sheet.A2={t:'s',v:'Cached name',f:'"Cached name"'};
  sheet.B2.z='yyyy-mm-dd hh:mm:ss';
  utils.book_append_sheet(book,sheet,'Leads');
  const {data,formulas}=await readLeadWorkbook(write(book,{type:'array',bookType:'xlsx'}));
  assert.equal(data[1][1],'2026-01-01T10:00:00+05:30');
  assert.deepEqual([...formulas],[1]);
});

test('IndiaMART workbooks map a full inquiry sheet, reconcile supplemental rows, and retain different call notes', async () => {
  const {indiaMartHeaders,readIndiaMartWorkbook} = await import('../../apps/web/src/indiaMartImport.ts');
  const book=utils.book_new();
  const source=['17.10.2026','\u200B919000000001','Synthetic contact','Synthetic warmer','Mumbai, Maharashtra, India',
    '', 'synthetic@example.invalid','Follow-up: Requested brochure'];
  const second=[...source];
  second[7]='Follow-up: Requested updated pricing';
  const leads=Array.from({length: 361},(_,i)=>['2025-07-21','+919100000001','Contact '+i,'Synthetic ventilator',
    'Pune, Maharashtra','Synthetic Hospital','', '']);
  const excelDate=(Date.UTC(2025,6,20)-Date.UTC(1899,11,30))/86_400_000;
  const numeric=[...leads[0]];
  numeric[0]=excelDate;
  const invalid=[...source];invalid[0]='31.02.2025';
  source[0]='17.10.2025';
  second[0]=source[0];
  const main=utils.aoa_to_sheet([['INDIAMART'],[...indiaMartHeaders],source,second,...leads,numeric,invalid]);
  const formula=[...source];formula[0]='2025-06-01';
  utils.sheet_add_aoa(main,[formula],{origin:-1});
  const formulaRow=utils.decode_range(main['!ref']).e.r+1;
  main['H'+formulaRow]={t:'s',v:'Cached untrusted value',f:'"Cached untrusted value"'};
  utils.book_append_sheet(book,main,'Inquiries');
  const supplemental=[...source];
  supplemental[5]='Synthetic supplier';
  utils.book_append_sheet(book,utils.aoa_to_sheet([[...indiaMartHeaders],supplemental]),'Supplement');
  const bytes=write(book,{type:'array',bookType:'xlsx'});
  const prepared=await readIndiaMartWorkbook(bytes);
  assert.equal(prepared.leads.length,364);
  assert.equal(prepared.supplements,1);
  assert.deepEqual(prepared.issues.map(issue=>issue.message),['Enter a past inquiry date.','Replace formulas with their values.']);
  const [first,later]=prepared.leads;
  assert.equal(first.received,'2025-10-16T18:30:00.000Z');
  assert.equal(prepared.leads.at(-1).received,'2025-07-19T18:30:00.000Z');
  assert.equal(first.phone,'+919000000001');
  assert.equal(first.contact,'Synthetic contact');
  assert.equal(first.product,'Synthetic warmer');
  assert.equal(first.company,'Synthetic supplier');
  assert.deepEqual([first.city,first.state,first.country],['Mumbai','Maharashtra','India']);
  assert.equal(first.note,source[7]);
  assert.equal(later.note,second[7]);
  assert.equal(first.matchingInquiry,true);
  assert.notEqual(first.reference,later.reference);
  assert.equal((await readIndiaMartWorkbook(bytes)).leads[0].reference,first.reference);
});
