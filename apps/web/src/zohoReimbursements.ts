import { utils, write } from 'xlsx';

export type Reimbursement = {
  payment_date: string;
  reference: string;
  amount: number;
  payment_mode: string | null;
  claim: string;
  employee: string;
  currency: string;
};

export const zohoExpenseHeaders = [
  'Entry Number', 'Expense Date', 'Expense Account', 'Expense Description',
  'Currency Code', 'Exchange Rate', 'Expense Amount', 'Tax Name', 'Tax Type',
  'Tax Percentage', 'Reverse Charge Tax Name', 'Reverse Charge Tax Rate',
  'Reverse Charge Tax Type', 'Destination of Supply', 'GST Treatment',
  'GST Identification Number (GSTIN)', 'Is Inclusive Tax', 'Is Billable',
  'Vendor', 'Reference#', 'Paid Through', 'Project Name', 'Mileage Rate',
  'Distance', 'Start Odometer Reading', 'End Odometer Reading', 'Mileage Unit',
  'Mileage Type', 'Employee Email', 'Expense Type', 'HSN/SAC', 'Customer Name',
  'ITC Eligibility', 'Item Exemption Code', 'Expense Reference ID',
  'Attachment ID', 'Attachment Preview ID', 'Attachment Large Preview ID',
  'Attachment Small Preview ID', 'Attachment Tiny Preview ID', 'Attachment Name',
  'Attachment Type', 'Attachment Size',
] as const;

type Header = typeof zohoExpenseHeaders[number];

export function writeZohoReimbursements(payments: Reimbursement[], expenseAccount: string, paidThrough: string): ArrayBuffer {
  const rows = payments.map((payment, index) => {
    const record: Partial<Record<Header, string | number>> = {
      'Entry Number': index + 1,
      'Expense Date': payment.payment_date,
      'Expense Account': expenseAccount,
      'Expense Description': [payment.claim, payment.employee, payment.payment_mode].filter(Boolean).join(' · '),
      'Currency Code': payment.currency,
      'Exchange Rate': 1,
      'Expense Amount': payment.amount,
      'Is Billable': 'FALSE',
      'Reference#': payment.reference,
      'Paid Through': paidThrough,
      'Mileage Type': 'NonMileage',
    };
    return zohoExpenseHeaders.map(header => record[header] ?? null);
  });

  const sheet = utils.aoa_to_sheet([[...zohoExpenseHeaders], ...rows]);
  for (let index = 0; index < rows.length; index++) sheet[`B${index + 2}`].z = '@';
  const workbook = utils.book_new();
  utils.book_append_sheet(workbook, sheet, 'sample_expense');
  return write(workbook, { bookType: 'biff8', type: 'array' }) as ArrayBuffer;
}
