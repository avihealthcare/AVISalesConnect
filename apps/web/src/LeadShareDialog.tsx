import { useState, type FormEvent } from 'react';
import { LeadDialog } from './LeadEditor';
import { dateTime, label, type LeadDetail, type Workspace } from './leadModel';

function leadSummary(lead: LeadDetail, workspace: Workspace) {
  const { data } = lead;
  const clean = (value?: string | null) => value?.replace(/\s+/g, ' ').trim() ?? '';
  const field = (name: string, value?: string | null) => {
    const text = clean(value);
    return text && !/^[-–—]+$/.test(text) ? `*${name}:* ${text}` : '';
  };
  const equipment = lead.products.flatMap(({ model, category, quantity }) => {
    const name = clean(model) || clean(category);
    return name ? [`• ${name}${quantity != null && quantity !== '' ? ` × ${quantity}` : ''}`] : [];
  });
  const sections = [
    ['*AVI SalesConnect Lead*', field('Lead ID', lead.number), field('Hospital / Organization', data.prospect_name),
      field('Location', [clean(data.city), clean(data.state)].filter(Boolean).join(', '))],
    [field('Contact', [clean(data.contact_person), clean(data.designation), clean(data.department)].filter(Boolean).join(', ')),
      field('Phone', data.mobile || data.alternate_mobile), field('Email', data.email)],
    [equipment.length ? '*Equipment*' : '', ...equipment, field('Requirement', data.requirement_text)],
    [field('Stage', label(workspace, 'stage', data.sales_stage)), field('Priority', data.priority),
      field('Source', label(workspace, 'source', data.source_key)), field('Assigned to', lead.owner_name || 'Unassigned'),
      field('Next action', data.next_action), field('Follow-up', dateTime(data.next_action_due_at))],
  ];
  return sections.map(lines => lines.filter(Boolean).join('\n')).filter(Boolean).join('\n\n');
}

export function LeadShareDialog({ lead, workspace, onClose }: { lead: LeadDetail; workspace: Workspace; onClose: () => void }) {
  const [message, setMessage] = useState(() => leadSummary(lead, workspace));
  const [status, setStatus] = useState('');
  const text = message.trim();

  function openWhatsApp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!text) return;
    const query = new URLSearchParams({ text });
    window.open(`https://wa.me/?${query}`, '_blank', 'noopener,noreferrer');
  }

  async function copySummary() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('Summary copied.');
    } catch {
      setStatus('Select and copy the message manually.');
    }
  }

  return <LeadDialog title="Share Lead on WhatsApp" onClose={onClose}>
    <form className="lead-form" onSubmit={openWhatsApp}>
      <label>Message preview<textarea rows={9} value={message} onChange={event => {
        setMessage(event.target.value);
        setStatus('');
      }} /></label>
      <p className="muted">Review the details, then choose who to send the message to in WhatsApp.</p>
      {status && <p role="status">{status}</p>}
      <div className="lead-form-actions">
        <button className="secondary" type="button" disabled={!text} onClick={() => void copySummary()}>Copy summary</button>
        <button type="submit" disabled={!text}>Open WhatsApp</button>
      </div>
    </form>
  </LeadDialog>;
}
