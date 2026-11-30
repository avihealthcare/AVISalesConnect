import test from 'node:test';
import assert from 'node:assert/strict';
import { read, utils } from 'xlsx';
import { writeZohoReimbursements, zohoExpenseHeaders } from '../../apps/web/src/zohoReimbursements.ts';

test('recorded reimbursements export as Zoho Books BIFF8 with numeric amounts and text dates', () => {
  const bytes = new Uint8Array(writeZohoReimbursements([
    {
      payment_date: '2026-11-30', reference: '00012', amount: 1720.55, payment_mode: 'NEFT',
      claim: 'EXP-2026-NOV-SYNTH', employee: 'Synthetic Employee', currency: 'INR',
    },
    {
      payment_date: '2026-11-30', reference: '=1+1', amount: 12.50, payment_mode: null,
      claim: 'Expense <synthetic>', employee: 'Synthetic Employee', currency: 'INR',
    },
  ], 'Synthetic Travel Expense', 'Synthetic Bank'));
  assert.deepEqual([...bytes.slice(0, 8)], [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

  const workbook = read(bytes, { cellNF: true });
  assert.deepEqual(workbook.SheetNames, ['sample_expense']);
  const sheet = workbook.Sheets.sample_expense;
  const [headers, first, second] = utils.sheet_to_json(sheet, { header: 1, defval: null });
  assert.equal(headers.length, 43);
  assert.deepEqual(headers, zohoExpenseHeaders);
  assert.deepEqual(first.slice(0, 7), [
    1, '2026-11-30', 'Synthetic Travel Expense', 'EXP-2026-NOV-SYNTH · Synthetic Employee · NEFT', 'INR', 1, 1720.55,
  ]);
  assert.deepEqual(first.slice(19, 21), ['00012', 'Synthetic Bank']);
  assert.equal(second[0], 2);
  assert.equal(second[6], 12.50);
  assert.equal(second[19], '=1+1');
  assert.equal(sheet.T3.t, 's');
  assert.equal(sheet.T3.f, undefined);
  assert.equal(sheet.B2.t, 's');
  assert.equal(sheet.B2.z, '@');
  assert.ok(first.slice(7,16).every(value => value === null), 'tax and supply fields stay blank');
  assert.ok(first.slice(34).every(value => value === null), 'Zoho IDs and attachment references stay blank');
});
