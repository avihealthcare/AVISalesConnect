import type { SupabaseClient } from '@supabase/supabase-js';
import type { ProductLibrary } from './productModel';
import {useWorkspaceRead} from './AuthContext';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { captureFields, type CardField, type CardFields, type CardMatches, type MatchInputs } from './visitingCardModel';
import type { Database, Json } from '../../../packages/domain/database.types';
import { dateTime, inputTime, label, options, priorities, readFields, readTime,
  type LeadDetail, type Product, type Workspace } from './leadModel';

export function LeadDialog({ title, children, onClose, className = '', subtitle }: { title: string; children: ReactNode; onClose: () => void; className?: string; subtitle?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => { const current = dialog.current; current?.showModal(); return () => current?.close(); }, []);
  return <dialog ref={dialog} className={`lead-dialog ${className}`} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="lead-dialog-header"><div><h2 id={titleId}>{title}</h2>{subtitle&&<p>{subtitle}</p>}</div>
      <button className="secondary lead-close" type="button" aria-label="Close dialog" onClick={onClose}>×</button>
    </div>
    {children}
  </dialog>;
}

const newProduct = (): Product => ({ category:'',model:'',quantity:'1',estimated_unit_price:'',requirements:'' });
type CardReview = {
  fields: CardFields; matches: CardMatches | undefined; checking: boolean; matchError: boolean;
  onMatchInput: (fields: MatchInputs) => void;
};
type EditorProps = {
  imports?:ReactNode;
  capture?: { fields: CardFields; source: 'qr_code_scan' | 'phone_contacts'; message: string };
  db?: SupabaseClient<Database>; organization?: string; workspace: Workspace; lead?: LeadDetail; save: (payload: Json, scanAnother?: boolean) => Promise<void>;
  onClose: () => void; busy: boolean; error: string; card?: CardReview; startProduct?:boolean;
};
export function LeadEditor(props: EditorProps) {
  return <LeadDialog className="lead-sheet" title={props.lead ? `Edit ${props.lead.number}` : 'Add New Lead'} onClose={props.onClose}>
    {props.imports}
    <LeadForm {...props}/>
  </LeadDialog>;
}

export function LeadForm({ workspace, lead, save, onClose, busy, error, card, capture, db, organization, startProduct }: EditorProps) {
  const data = lead?.data;
  const canReadCatalogue=useWorkspaceRead(organization,'products','product.read');
  const [catalogue,setCatalogue]=useState<ProductLibrary['rows']>([]);
  const [modelSearch,setModelSearch]=useState('');
  const modelList=useId();
  useEffect(()=>{
    if(lead||!db||!organization||!canReadCatalogue)return;
    let current=true;
    const timer=window.setTimeout(()=>{
      void db.rpc('product_catalogue',{p_org:organization,p_query:{status:'Active',search:modelSearch}}).then(result=>{
        if(current&&!result.error)setCatalogue((result.data as unknown as ProductLibrary).rows);
      });
    },modelSearch?150:0);
    return ()=>{current=false;window.clearTimeout(timer);};
  },[lead,db,organization,modelSearch,canReadCatalogue]);
  const [products, setProducts] = useState(() => {
    const current=lead?.products??[];
    return (startProduct&&current.length<100?[...current,newProduct()]:current).map(product=>({id:crypto.randomUUID(),product}));
  });
  const productSection=useRef<HTMLElement>(null);
  useEffect(()=>{
    if(!startProduct)return;
    const frame=requestAnimationFrame(()=>{
      const firstNewInput=productSection.current?.querySelector<HTMLInputElement>('fieldset:last-of-type input');
      if(firstNewInput){firstNewInput.focus({preventScroll:true});firstNewInput.scrollIntoView({block:'center'});}
      else productSection.current?.scrollIntoView({block:'start'});
    });
    return ()=>cancelAnimationFrame(frame);
  },[startProduct]);
  const [stage, setStage] = useState(data?.sales_stage ?? 'new');
  const [attachments, setAttachments] = useState(false);
  const behavior = workspace.catalog.find(item => item.kind === 'stage' && item.code === stage)?.behavior;
  const previousBehavior = workspace.catalog.find(item => item.kind === 'stage' && item.code === data?.sales_stage)?.behavior;
  const closed = data && (['won','lost','closed'].includes(previousBehavior ?? ''));
  const oldRoute = data && !data.mobile && !data.alternate_mobile && !data.email ? data.contact_route ?? '' : '';
  const [localError, setLocalError] = useState('');
  const hospitalInput=useRef<HTMLInputElement>(null);
  const [account, setAccount] = useState('');
  const [contactMatch, setContactMatch] = useState('');
  const value = (field: CardField, previous?: string | null) => (card?.fields ?? capture?.fields)?.[field]?.value ?? previous ?? '';
  const exactTerritory=(field:CardField)=>workspace.territories.filter(item=>
    item.name.trim().toLowerCase()===value(field).trim().toLowerCase());
  const territoryCandidates=card?.fields.territory?exactTerritory('territory'):
    [...new Map([...exactTerritory('city'),...exactTerritory('state')].map(item=>[item.id,item])).values()];
  const suggestedTerritory=territoryCandidates.length===1?territoryCandidates[0].id:'';
  const confidence = (field: CardField) => {
    const match = card?.fields[field];
    const lowTitle=field==='contact'&&card?.fields.salutation?.confidence==='low';
    return lowTitle || match?.value && match.confidence === 'low'
      ? { className: 'avi-card-low', 'aria-describedby': 'card-confidence-note' } : {};
  };
  const matchableAccounts = card?.matches?.customers.filter(item => item.can_link &&
    !workspace.accounts.some(option => option.id === item.id)) ?? [];
  const linkedContact = card?.matches?.contacts.find(person => person.id === contactMatch &&
    (!account || person.accounts.some(branch => branch.id === account)));
  const cardContact=[value('salutation'),value('contact')].filter(Boolean).join(' ');
  const preferredSource = capture?.source ?? (card ? 'visiting_card' : '');
  const captureSource = options(workspace,'source').some(item=>item.code===preferredSource) ? preferredSource : '';

  function updateProduct(id: string, field: keyof Product, value: string) {
    const editingModel=!lead&&field==='model';
    const category=editingModel ? catalogue.find(item=>item.model_number===value)?.product_category ?? '' : undefined;
    if(editingModel)setModelSearch(value);
    setProducts(current => current.map(row => row.id === id ? {
      ...row,product:{ ...row.product,[field]:value,...(category!==undefined?{category}:{}) },
    } : row));
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLocalError('');
    const values = readFields(event.currentTarget);
    if (card || capture) {
      if (card) values.linked_contact_id = linkedContact?.id ?? '';
      values.salutation = values.contact?.match(/^(Dr|Prof|Mr|Mrs|Ms|Er|Shri|Smt)\.?\s/i)?.[1] ?? '';
      values.qualifications = value('qualifications');
    }
    if (!data && !values.mobile && !values.alternate_mobile && !values.email) {
      values.missing_contact_reason = 'Contact details were not provided at intake';
    }
    if (!values.mobile && !values.alternate_mobile && !values.email && !values.missing_contact_reason) {
      setLocalError('Enter a phone number or email, or explain why contact details are missing.');
      return;
    }
    values.follow_up = readTime(values.follow_up);
    if (closed) values.stage = data.sales_stage;
    if (data?.account_id && !workspace.accounts.some(account => account.id === data.account_id)) delete values.account;
    if (lead?.territory && !workspace.territories.some(item => item.id === lead.territory)) delete values.territory;
    void save({ id:data?.id ?? null, version:data?.row_version ?? null, fields:values,
      products:products.map(({ product }) => {
        if (data) return product;
        const selected=catalogue.find(item=>item.model_number===product.model);
        return { ...product, category:selected?.product_category || product.category || 'Other' };
      }), open_documents:attachments },
      (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'another');
  }

  return (
    <form onSubmit={submit} className="lead-form" onInput={event=>{event.currentTarget.dataset.dirty="true";}} onChange={card ? event => {
      const target: EventTarget = event.target;
      if (!(target instanceof HTMLInputElement)) return;
      if (!['customer','mobile','alternate_mobile','email'].includes(target.name)) return;
      setContactMatch('');
      const {customer,mobile,alternate_mobile='',email} = readFields(event.currentTarget);
      card.onMatchInput({customer,mobile,alternate_mobile,email});
    } : undefined}>
      {capture && <p className="lead-feedback" role="status">{capture.message}</p>}
      {capture && !captureSource && <p className="muted">The capture source is unavailable. Choose an active source before saving.</p>}
      {card && <>
        <p className="muted" id="card-confidence-note">Check every detail against the card. Amber fields need a closer look.</p>
        <div aria-live="polite">
          {card.checking && <p className="muted">Checking the customer and contact directory…</p>}
          {card.matchError && <p className="muted">Directory matches are temporarily unavailable. You can still create the lead.</p>}
          {card.matches && (card.matches.customers.length > 0 || card.matches.contacts.length > 0) &&
            <div className="avi-card-matches"><strong>Existing hospital or contact found</strong>
              <p>{[...card.matches.customers,...card.matches.contacts].map(item=>item.name).join(', ')}</p>
              <p>Choose a link below or leave the fields unlinked to create a new inquiry.</p>
              {card.matches.customers.some(item=>!item.can_link) && <p>Some matching hospitals are view-only for your account.</p>}
            </div>}
        </div>
      </>}
      <section aria-labelledby="lead-inquiry-fields"><h3 id="lead-inquiry-fields">Inquiry</h3>
        <div className="lead-form-grid">
          {lead && <><label>Lead number<input value={lead?.number ?? 'Assigned when saved'} readOnly /></label>
          <label>Creation date and time<input value={data ? dateTime(data.ingested_at) : 'Recorded when saved'} readOnly /></label></>}
          <label>Lead source<select name="source" defaultValue={data?.source_key ?? captureSource} required>
            <option value="" disabled>Select a source</option>
            {options(workspace,'source',data?.source_key).map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
          </select></label>
          {lead && <label>External inquiry reference<input name="external_reference" defaultValue={data?.external_reference ?? ''} maxLength={150} /></label>}
          <label>Hospital / Organization Name<input ref={hospitalInput} name="customer" defaultValue={value('customer',data?.prospect_name)} {...confidence('customer')} required maxLength={200} autoFocus={!card} /></label>
          {lead&&<label>Customer type<select name="customer_type" defaultValue={data?.customer_type ?? ''}>
            <option value="">Select type</option>{['Hospital','Clinic','Institution','Government','Distributor','Other'].map(type => <option key={type}>{type}</option>)}
          </select></label>}
          {(lead||!!card?.matches?.customers.length||capture?.source==='phone_contacts'&&workspace.accounts.length>0)&&<label>Link a visible customer<select name="account" value={card ? account : undefined} defaultValue={card ? undefined : data?.account_id ?? ''}
            onChange={card || capture ? event=>{
              setAccount(event.target.value);setContactMatch('');
              const selected=workspace.accounts.find(item=>item.id===event.target.value);
              if(capture&&selected&&hospitalInput.current)hospitalInput.current.value=selected.name;
            } : undefined}>
            <option value="">No linked customer</option>
            {data?.account_id && !workspace.accounts.some(account => account.id === data.account_id) &&
              <option value={data.account_id}>Existing link</option>}
            {matchableAccounts.map(item=><option key={item.id} value={item.id}>{item.name}{item.city ? ` · ${item.city}` : ''}</option>)}
            {workspace.accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
          </select></label>}
          <label>City<input name="city" defaultValue={value('city',data?.city)} {...confidence('city')} maxLength={120} /></label>
          <label>State<input name="state" defaultValue={value('state',data?.state)} {...confidence('state')} maxLength={120} /></label>
          {lead&&<label>Country<input name="country" defaultValue={data?.country ?? (lead ? '' : 'India')} maxLength={120} /></label>}
          {lead?<label>Territory<select name="territory" defaultValue={lead?.territory ?? suggestedTerritory}
            {...(suggestedTerritory&&!card?.fields.territory?{className:'avi-card-low','aria-describedby':'card-confidence-note'}:confidence('territory'))}>
            <option value="">No territory</option>
            {lead?.territory && !workspace.territories.some(item => item.id === lead.territory) && <option value={lead.territory}>Existing territory</option>}
            {workspace.territories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>:suggestedTerritory?<input type="hidden" name="territory" value={suggestedTerritory}/>:null}
          {lead&&<label>Assigned salesperson<input value={lead.owner_name ?? 'Unassigned'} readOnly /></label>}

        </div>
      </section>
      <section><h3>Contacts</h3><div className="lead-form-grid">
        {card && (card.matches?.contacts.length ?? 0) > 0 && <label>Link a matching contact
          <select value={linkedContact?.id ?? ''} onChange={event=>setContactMatch(event.target.value)}>
            <option value="">No linked contact</option>
            {card.matches?.contacts.filter(person=>!account || person.accounts.some(branch=>branch.id===account)).map(person=>
              <option key={person.id} value={person.id}>{person.name}{person.accounts.length ? ` · ${person.accounts.map(item=>item.name).join(', ')}` : ''}</option>)}
          </select>
        </label>}
        <label>Contact Full Name<input name="contact" defaultValue={card || capture ? cardContact : data?.contact_person ?? ''} {...confidence('contact')} maxLength={200} /></label>
        <label>Designation<input name="designation" defaultValue={value('designation',data?.designation)} {...confidence('designation')} maxLength={150} /></label>
        <label>Mobile Number<input name="mobile" type="tel" inputMode="tel" defaultValue={value('mobile',data?.mobile ?? (oldRoute.includes('@') ? '' : oldRoute))} {...confidence('mobile')} maxLength={30} /></label>
        {(lead||!!value('alternate_mobile'))&&<label>{card||capture?'Secondary / Landline Number':'Alternate mobile number'}<input name="alternate_mobile" type="tel" defaultValue={value('alternate_mobile',data?.alternate_mobile)} {...confidence('alternate_mobile')} maxLength={30} /></label>}
        <label>Email Address<input type="email" name="email" defaultValue={value('email',data?.email ?? (oldRoute.includes('@') ? oldRoute : ''))} {...confidence('email')} maxLength={254} /></label>
        {captureFields.map(([field,title,limit])=><label key={field} className={field==='hospital_address'?'lead-span':undefined}>{title}
          {field==='hospital_address'
            ? <textarea name={field} defaultValue={value(field,data?.[field])} {...confidence(field)} maxLength={limit} rows={2}/>
            : <input name={field} defaultValue={value(field,data?.[field])} {...confidence(field)} maxLength={limit}/>}
        </label>)}
        {lead&&<label>Reason for missing contact details<input name="missing_contact_reason" defaultValue={data?.missing_contact_reason ?? ''} maxLength={500} /></label>}
      </div></section>
      <section ref={productSection}><div className="card-heading"><h3>{lead?'Products and Requirements':'Product Interest'}</h3>
        <button type="button" className="secondary" disabled={products.length >= 100} onClick={() =>
          setProducts(current => [...current,{id:crypto.randomUUID(),product:newProduct()}])}>Add product</button></div>
        {!lead&&<datalist id={modelList}>{[...new Set(catalogue.map(item=>item.model_number))].map(model=><option key={model} value={model}/>)}</datalist>}
        {products.map(({ id,product },index) => <fieldset key={id} className="lead-product">
          <legend>Product {index + 1}</legend>
          <div className="lead-form-grid">
            {lead&&<label>Product category<input value={product.category} onChange={event => updateProduct(id,'category',event.target.value)} required maxLength={150} /></label>}
            <label>Product model<input list={lead?undefined:modelList} value={product.model} onChange={event => updateProduct(id,'model',event.target.value)} required maxLength={200} /></label>
            {lead&&<><label>Required quantity<input type="number" min={1} max={1000000} value={product.quantity} onChange={event => updateProduct(id,'quantity',event.target.value)} required /></label>
            <label>Estimated unit price (INR)<input type="number" min="0" step="0.01" value={product.estimated_unit_price ?? ''} onChange={event => updateProduct(id,'estimated_unit_price',event.target.value)} /></label>
            <label className="lead-span">Product specifications<textarea value={product.requirements ?? ''} onChange={event => updateProduct(id,'requirements',event.target.value)} maxLength={4000} /></label></>}
          </div>
          <button type="button" className="secondary" onClick={() => setProducts(current => current.filter(row => row.id !== id))}>Remove product {index + 1}</button>
        </fieldset>)}
        {lead&&<label>Product specifications or requirements<textarea name="requirements" rows={2} defaultValue={data?.requirement_text ?? ''} maxLength={10000} /></label>}
      </section>
      {lead?<section><h3>Pipeline and follow-up</h3><div className="lead-form-grid">
        <label>Lead priority<select name="priority" defaultValue={data?.priority ?? 'Unqualified'}>
          {priorities.map(priority => <option key={priority}>{priority}</option>)}
        </select></label>
        <label>Current sales stage<select name="stage" value={stage} disabled={Boolean(closed)} onChange={event => setStage(event.target.value)}>
          {options(workspace,'stage',stage).map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
        </select></label>
        {behavior === 'lost' && <label>Lost lead reason<select name="loss_reason" defaultValue={data?.loss_reason ?? ''} required>
          <option value="">Choose a reason</option>{options(workspace,'loss',data?.loss_reason).map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
        </select></label>}
        <label>Probability of conversion (%)<input name="probability" type="number" min="0" max="100" defaultValue={data?.probability ?? ''} /></label>
        <label>Estimated budget (INR)<input name="budget" type="number" min="0" step=".01" defaultValue={data?.budget ?? ''} /></label>
        <label>Expected order value (INR)<input name="value" type="number" min="0" step=".01" defaultValue={data?.expected_value ?? ''} /></label>
        <label>Expected purchase date<input name="purchase_on" type="date" defaultValue={data?.expected_purchase_on ?? ''} /></label>
        <label>Next follow-up date (device time)<input name="follow_up" type="datetime-local" defaultValue={inputTime(data?.next_action_due_at)} /></label>
        {data?.next_action_due_at&&<label>Reason if rescheduling<textarea name="reschedule_reason" maxLength={1000}/></label>}
        <label>Next action<input name="next_action" defaultValue={data?.next_action ?? ''} maxLength={500} /></label>
        <label>Competitor<input name="competitor" defaultValue={data?.competitor ?? ''} maxLength={200} /></label>
        <label className="lead-span">Lead description<textarea name="description" rows={3} defaultValue={data?.description ?? ''} maxLength={10000} /></label>
        <label>Created by<input value={lead?.created_name ?? (lead ? '—' : 'Signed-in user')} readOnly /></label>
        <label>Last updated by<input value={lead?.updated_name ?? (lead ? '—' : 'Signed-in user')} readOnly /></label>
      </div></section>:<label>Notes<textarea name="description" rows={3} maxLength={10000}/></label>}
      {lead&&<label className="lead-check"><input type="checkbox" checked={attachments} onChange={event => setAttachments(event.target.checked)} />
        Attachments · open after saving</label>}
      {data && <p className="muted">Source · {label(workspace,'source',data.source_key)}</p>}
      {(error || localError) && <p role="alert" className="error">{localError || error}</p>}
      <div className="lead-form-actions"><button className="secondary" type="button" onClick={onClose}>Cancel</button>
        <button disabled={busy} type="submit">{busy ? 'Saving…' : card ? 'Save & Create Lead' : lead ? 'Save Lead' : 'Create Lead'}</button>
        {card && <button className="secondary" disabled={busy} type="submit" value="another">Save &amp; Scan Another</button>}</div>
    </form>
  );
}
