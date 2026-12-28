export const leadColumns=['prospect_name','received_at','source','external_reference','customer_type','contact','designation','department','mobile','alternate_mobile','email','missing_contact_reason','hospital_address','city','state','country','pincode','website','product_category','product_model','quantity','estimated_unit_price','requirement_text','priority','probability','budget','value','purchase_on','description','competitor','next_action','follow_up'] as const;

export async function leadTemplate(sources:string[]=['csv']){
  const {utils,write}=await import('xlsx');
  const workbook=utils.book_new();
  const sheet=utils.aoa_to_sheet([[...leadColumns]]);
  sheet['!cols']=leadColumns.map(name=>({wch:Math.max(name.length+5,24)}));
  utils.book_append_sheet(workbook,sheet,'Leads');
  const guide=utils.aoa_to_sheet([
    ['AVI SalesConnect','Enter one inquiry per row on Leads. Leave these instructions on the second sheet.'],
    ['Required','prospect_name (hospital or organisation) and received_at (past Excel date and time, IST).'],
    ['Contact','Enter mobile, alternate_mobile or email. Otherwise fill missing_contact_reason. Format phones as text.'],
    ['source','Blank defaults to csv. Available codes include '+sources.join(', ')],
    ['Import options','Leads default to New Inquiry and are assigned to the importer. Lead managers can select an assignee and any active sales stage in the import preview.'],
    ['Stage requirements','Qualified stages need a requirement or product and a next action or follow-up date. Lost stages require a loss reason. Closed stages require a closure reason.'],
    ['Product','Supply product_model with optional product_category (default Other), quantity (default 1) and estimated_unit_price.'],
    ['Priority and probability','Hot, Warm, Cold or Unqualified. Enter probability as an integer from 0 to 100.'],
    ['Amounts','Use INR numbers without currency symbols. value is expected order value.'],
    ['Dates','Use Excel dates or ISO dates. follow_up may include time. purchase_on is a date.'],
    ['Limits','Up to 250 data rows and 1 MB. Paste values only. Keep all header names unchanged.'],
    ['Example hospital','Synthetic Clinic'],['Example received_at','2026-01-10T09:30:00+05:30'],['Example email','contact@example.invalid']
  ]);
  guide['!cols']=[{wch:28},{wch:125}];
  utils.book_append_sheet(workbook,guide,'Instructions');
  return write(workbook,{type:'array',bookType:'xlsx',compression:true}) as ArrayBuffer;
}

export function applyLeadImportOptions(
  payload: ReturnType<typeof leadPayload>, owner: string,
  stage?: {code:string;behavior:string|null}, lossReason = '', closureReason = '',
): ReturnType<typeof leadPayload> {
  if (stage?.behavior === 'qualified') {
    if (!payload.fields.requirements && !payload.products.length) {
      throw Error('Qualified leads need a requirement or product.');
    }
    if (!payload.fields.next_action && !payload.fields.follow_up) {
      throw Error('Qualified leads need a next action or follow-up date.');
    }
  }
  if (stage?.behavior === 'lost' && !lossReason) throw Error('Choose a lost lead reason.');
  if (stage?.behavior === 'closed' && !closureReason.trim()) throw Error('Enter a closure reason.');
  const description = stage?.behavior === 'closed'
    ? [payload.fields.description, 'Closure reason: '+closureReason.trim()].filter(Boolean).join('\n')
    : payload.fields.description;
  if ((description?.length ?? 0) > 10000) throw Error('Shorten the closure reason or lead description.');
  return {
    ...payload,
    fields: {
      ...payload.fields,
      ...(owner ? { routing: 'manual', owner } : {}),
      ...(stage ? { stage:stage.code } : {}),
      ...(stage?.behavior === 'lost' ? {loss_reason:lossReason} : {}),
      ...(stage?.behavior === 'closed' ? {description} : {}),
    },
  };
}

export function leadPayload(read:(name:string)=>string|null,sources:string[]){
  const fields:Record<string,string|null>={stage:'new',routing:'self'};
  for(const name of leadColumns)fields[name]=read(name);
  const {prospect_name,requirement_text,product_category,product_model,quantity,estimated_unit_price,...rest}=fields;
  const source=fields.source||'csv';
  const route=read('contact_route');
  if(route){
    const key=route.includes('@')?'email':'mobile';
    if(rest[key]&&rest[key]!==route)throw Error('Resolve conflicting contact details.');
    rest[key]=route;
  }
  if(!sources.includes(source))throw Error('Choose an active source code.');
  if(!prospect_name||prospect_name.length>200)throw Error('Enter a hospital or organisation up to 200 characters.');
  for(const key of ['received_at','purchase_on','follow_up']){
    const raw=rest[key];
    if(!raw&&key!=='received_at')continue;
    const value=raw?.length===10?raw+'T00:00:00+05:30':raw;
    if(!value||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
      ||!Number.isFinite(Date.parse(value))||new Date(value.slice(0,10)).toISOString().slice(0,10)!==value.slice(0,10)
      ||key==='received_at'&&Date.parse(value)>Date.now())throw Error('Review '+key+' and use an Excel date or ISO timestamp.');
    rest[key]=key==='purchase_on'?value.slice(0,10):new Date(value).toISOString();
  }
  if(!rest.mobile&&!rest.alternate_mobile&&!rest.email&&!rest.missing_contact_reason)throw Error('Enter a contact or a missing-contact reason.');
  for(const phone of [rest.mobile,rest.alternate_mobile])if(phone&&!/^[+]?\d{7,15}$/.test(phone.replace(/[ .()-]/g,'')))throw Error('Review phone numbers.');
  if(rest.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rest.email))throw Error('Review email.');
  if(rest.priority&&!['Hot','Warm','Cold','Unqualified'].includes(rest.priority))throw Error('Review priority.');
  if(rest.probability&&!/^(100|\d{1,2})$/.test(rest.probability))throw Error('Enter probability from 0 to 100.');
  if(!product_model&&(quantity||product_category||estimated_unit_price))throw Error('Enter a product model.');
  if(quantity&&(!/^[1-9]\d*$/.test(quantity)||Number(quantity)>1000000))throw Error('Review product quantity.');
  for(const amount of [estimated_unit_price,rest.budget,rest.value])if(amount&&!/^(0|[1-9]\d{0,15})(\.\d{1,2})?$/.test(amount))throw Error('Review INR amounts.');
  for(const [name,value] of Object.entries(fields)){
    const limits:Record<string,number>={contact:200,designation:150,department:150,product_model:200,pincode:20,website:200,competitor:200,city:120,state:120,country:120,product_category:150,external_reference:150,email:254,description:10000,requirement_text:10000};
    if(value&&value.length>(limits[name]??500))throw Error('Shorten '+name+'.');
  }
  return {fields:{...rest,description:rest.description,next_action:rest.next_action,follow_up:rest.follow_up,
    mobile:rest.mobile,email:rest.email,source,customer:prospect_name,requirements:requirement_text},
    products:product_model?[{model:product_model,category:product_category||'Other',quantity:quantity||'1',estimated_unit_price}]:[]};
}
