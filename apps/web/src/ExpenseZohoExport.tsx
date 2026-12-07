import { ExpenseChoice } from './ExpenseChoice';
import { useRef, useState, type FormEvent } from 'react';
import type { ExpenseFormContext } from './ExpenseContext';
import type { Reimbursement } from './zohoReimbursements';

export function ExpenseZohoExport({ context, today }: { context: ExpenseFormContext; today: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const pending = useRef(false);

  async function exportBatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? '').trim();
    const [from, to, expenseAccount, paidThrough, paymentMode] = ['from', 'to', 'expense', 'paid', 'mode'].map(field);

    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (!expenseAccount || !paidThrough || expenseAccount.toLowerCase() === paidThrough.toLowerCase()) {
        throw new Error('Enter the names of two distinct accounts in Zoho Books.');
      }
      const result = await context.db.rpc('expense_reimbursement_export', {
        p_org: context.organization, p_from: from, p_to: to,
      });
      if (result.error) throw new Error(result.error.message);

      const payments = (result.data ?? []) as Reimbursement[];
      const rows = paymentMode ? payments.filter(payment => payment.payment_mode === paymentMode) : payments;
      if (!rows.length) throw new Error('No recorded reimbursements match these dates and payment mode.');
      const { writeZohoReimbursements } = await import('./zohoReimbursements');
      const blob = new Blob([writeZohoReimbursements(rows, expenseAccount, paidThrough)], { type: 'application/vnd.ms-excel' });
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = `zoho-books-reimbursements-${from}-${to}.xls`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
      setNotice(`Exported ${rows.length} recorded reimbursements.`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to export the Zoho Books workbook.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <details className="expense-content">
    <summary>Zoho Books export for recorded reimbursements</summary>
    <form className="policy-form" onSubmit={event => void exportBatch(event)}>
      <p className="muted">Use the exact account names from Zoho Books. Export separate batches when payments used different accounts.</p>
      <div className="policy-fields">
        <label>Payment date from<input type="date" name="from" defaultValue={today.slice(0, 7) + '-01'} max={today} required /></label>
        <label>Payment date through<input type="date" name="to" defaultValue={today} max={today} required /></label>
        <ExpenseChoice label="Payment mode" name="mode">
          <option value="">All payment modes</option><option>NEFT</option><option>RTGS</option><option>UPI</option><option>Payroll</option>
        </ExpenseChoice>
        <label>Expense Account<input name="expense" maxLength={120} required /></label>
        <label>Paid Through<input name="paid" maxLength={120} required /></label>
      </div>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert" className="error">{error}</p>}
      <button disabled={busy}>{busy ? 'Preparing…' : 'Export Zoho Books (.xls)'}</button>
    </form>
  </details>;
}
