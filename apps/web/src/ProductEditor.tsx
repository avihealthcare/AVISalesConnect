import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { LeadDialog } from './LeadEditor';
import { CatalogueFile, CatalogueImage, catalogueFileMime, pdfAccept, photoAccept, uploadCatalogueFile, type CatalogueDb } from './ProductAttachments';
import type { Photograph, PriceList, PriceTier, Product, ProductAction, ProductDocument, ProductPayload, Specification } from './productModel';

export type ProductSave = (action: ProductAction, payload: ProductPayload) => Promise<unknown>;
export type ProductEdit = { kind: 'product'; product?: Product; startSpecifications?:boolean } | { kind: 'list'; list?: PriceList }
  | { kind: 'tier'; product: Product; tier?: PriceTier };
type Props = { db:CatalogueDb; organization:string; prepare:ProductSave; entry: ProductEdit; lists: PriceList[]; save: ProductSave; close: () => void };
const categories = ['Neonatal Radiant Warmers','Premature Baby Incubators','LED Phototherapy Units',
  'ICU & Neonatal Ventilators','Bubble CPAP Systems','Resuscitation & Monitoring','Accessories & Consumables'];
const kinds = ['Hospital','Distributor','Government','Export','Other'];
const docsKinds = ['Brochure','Technical Specifications','Datasheet','Manual','Certification','Other'];

const collect = (form: HTMLFormElement): ProductPayload =>
  Object.fromEntries(Array.from([...new FormData(form)].filter(([,value])=>typeof value==='string'), ([name,value]) => [name,String(value).trim()]));

export function ProductEditor({entry,lists,save,close,db,organization,prepare}:Props) {
  if(entry.kind==='product') return <EditProduct {...{db,organization,prepare}} product={entry.product} startSpecifications={entry.startSpecifications} save={save} close={close}/>;
  if(entry.kind==='list') return <EditList list={entry.list} save={save} close={close}/>;
  return <EditTier product={entry.product} tier={entry.tier} lists={lists} save={save} close={close}/>;
}

function EditorForm({title,close,onSave,children}: {
  title:string;close:()=>void;onSave:(values:ProductPayload)=>Promise<unknown>;children:ReactNode;
}) {
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(saving)return;
    setSaving(true);setError('');
    try { await onSave(collect(event.currentTarget));close(); }
    catch(failure){setError(failure instanceof Error ? failure.message : 'Unable to save. Try again.');}
    finally {setSaving(false);}
  }
  return <LeadDialog className="product-editor" title={title} onClose={()=>{if(!saving)close();}}>
    <form className="lead-form" onSubmit={submit}>
      <fieldset className="lead-span product-editor-fields" disabled={saving}>{children}</fieldset>
      {saving&&<p className="lead-span product-upload-status" role="status"><span className="product-upload-spinner"/>Saving and validating attachments…</p>}
      {error&&<p className="lead-span error avi-upload-alert" role="alert">{error}</p>}
      <div className="lead-span demo-form-actions"><button className="secondary" type="button" onClick={close} disabled={saving}>Cancel</button>
        <button type="submit" disabled={saving}>{saving?'Saving…':'Save'}</button></div>
    </form>
  </LeadDialog>;
}

function selectOptions(values:readonly string[]) {
  return values.map(value=><option key={value} value={value}>{value}</option>);
}
function CurrencySelect({value}:{value?:string}) {
  return <label>Currency<select name="currency" defaultValue={value??'INR'}><option value="INR">INR ₹</option><option value="USD">USD $</option></select></label>;
}
type PendingPhoto=Photograph&{key:string;file?:File};
type PendingDocument=ProductDocument&{file?:File};

function EditProduct({product,save,close,startSpecifications,db,organization,prepare}:{
  product?:Product;startSpecifications?:boolean;save:ProductSave;close:()=>void;
  db:CatalogueDb;organization:string;prepare:ProductSave;
}) {
  const [specs,setSpecs]=useState<Specification[]>(startSpecifications?[{name:'',value:''}]:product?.technical_specifications??[]);
  const [photos,setPhotos]=useState<PendingPhoto[]>(()=>product?.photographs.map(row=>({...row,key:crypto.randomUUID()}))??[]);
  const [documents,setDocuments]=useState<PendingDocument[]>(product?.documents??[]);
  const [fileError,setFileError]=useState('');
  const [draftSaved,setDraftSaved]=useState(false);
  const draft=useRef<{id:string;version:number}|undefined>(undefined);
  const transfers=useRef(new WeakMap<File,{key:string;stage?:string;complete?:boolean}>());
  const setSpec=(index:number,key:keyof Specification,value:string)=>setSpecs(items=>items.map((row,i)=>i===index?{...row,[key]:value}:row));
  const setDocument=(id:string,changes:Partial<PendingDocument>)=>setDocuments(items=>items.map(row=>row.id===id?{...row,...changes}:row));
  const defaultValue=(key:keyof Product)=>String(product?.[key]??'');
  function checkFiles(files:File[],photo:boolean) {
    setFileError('');
    try {files.forEach(file=>catalogueFileMime(file,photo));return true;}
    catch(failure){setFileError(failure instanceof Error?failure.message:'Choose a supported file.');return false;}
  }
  function addPhotos(files:File[]) {
    if(!files.length||!checkFiles(files,true))return;
    if(photos.length+files.length>15){setFileError('Choose up to 15 product photographs.');return;}
    setPhotos(items=>[...items,...files.map((file,index)=>({file,key:crypto.randomUUID(),url:null,alt:'',
      primary:index===0&&!items.some(item=>item.primary)}))]);
  }
  function addDocuments(files:File[],kind:string) {
    if(!files.length||!checkFiles(files,false))return;
    if(documents.length+files.length>30){setFileError('Choose up to 30 PDF documents.');return;}
    setDocuments(items=>[...items,...files.map(file=>({file,id:crypto.randomUUID(),name:file.name.replace(/\.pdf$/i,'').slice(0,150),kind,url:null,
      is_approved_for_sharing:true}))]);
  }
  async function submit(values:ProductPayload) {
    const fields={...values,technical_specifications:specs.map(row=>({...row}))};
    if(!product&&!draft.current&&[...photos,...documents].some(row=>row.file)){
      const created=await prepare('save_product',fields) as {id:string};
      draft.current={id:created.id,version:1};setDraftSaved(true);
    }
    const existing=product??draft.current;
    async function send(file:File,photo:boolean) {
      let transfer=transfers.current.get(file);
      if(!transfer){transfer={key:crypto.randomUUID()};transfers.current.set(file,transfer);}
      return uploadCatalogueFile(db,organization,existing!.id,file,photo,transfer);
    }
    const photographPayload=[];
    for(const {file,key,...row} of photos){
      photographPayload.push(file?{...row,...await send(file,true)}:row);
    }
    const documentPayload=[];
    for(const {file,...row} of documents){
      documentPayload.push(file?{...row,...await send(file,false)}:row);
    }
    return save('save_product',{...fields,id:existing?.id??null,version:existing?.version??null,
      photographs:photographPayload,documents:documentPayload});
  }
  return <EditorForm title={product?'Edit product · '+product.product_code:'Add product'} close={close} onSave={submit}>
    {draftSaved&&<p className="lead-span muted">The product record is saved. Retry here to finish its attachments if an upload fails.</p>}
    <label>Product code (SKU)<input name="product_code" required maxLength={100} defaultValue={defaultValue('product_code')}/></label>
    <label>Model number<input name="model_number" required maxLength={150} defaultValue={defaultValue('model_number')}/></label>
    <label>Product name<input name="product_name" required maxLength={200} defaultValue={defaultValue('product_name')}/></label>
    <label>Category<input name="product_category" list="product-categories" required maxLength={150} defaultValue={defaultValue('product_category')}/></label>
    <datalist id="product-categories">{selectOptions(categories)}</datalist>
    <label className="lead-span">Clinical overview<textarea name="description" rows={3} maxLength={8000} defaultValue={defaultValue('description')}/></label>
    <label>HSN code<input name="hsn_code" inputMode="numeric" pattern="[0-9]{8}" maxLength={8} defaultValue={defaultValue('hsn_code')}/></label>
    <label>GST rate<select name="gst_rate" defaultValue={defaultValue('gst_rate')}><option value="">Not specified</option>
      {[0,5,12,18].map(rate=><option key={rate} value={rate}>{rate}%</option>)}</select></label>
    <CurrencySelect value={product?.currency}/>
    <label>Status<select name="status" defaultValue={product?.status??'Active'}>{selectOptions(['Active','Discontinued'])}</select></label>
    <label>List price<input name="standard_selling_price" type="number" min={0} step=".01" defaultValue={defaultValue('standard_selling_price')}/></label>
    <label>Minimum authorised selling price<input name="min_authorised_selling_price" type="number" min={0} step=".01"
      defaultValue={defaultValue('min_authorised_selling_price')}/></label>
    <label>Warranty months<input name="warranty_months" type="number" min={0} max={600} defaultValue={defaultValue('warranty_months')}/></label>
    <label>Warranty terms<input name="warranty_terms" maxLength={4000} defaultValue={defaultValue('warranty_terms')}/></label>
    <div className="lead-span">
      <label>Technical summary<textarea name="specifications_summary" rows={4} maxLength={16000} aria-describedby="product-summary-help"
        defaultValue={defaultValue('specifications_summary')}/></label>
      <small id="product-summary-help">Use ## for headings, - for bullets, and **bold** for emphasis.</small>
    </div>
    <fieldset className="lead-span product-repeat"><legend>Technical specifications</legend>
      {specs.map((row,i)=><div key={i} className="product-entry-row">
        <label>Specification<input autoFocus={startSpecifications&&i===0} required value={row.name} maxLength={150} onChange={e=>setSpec(i,'name',e.target.value)}/></label>
        <label>Offered value<input required value={row.value} maxLength={1500} onChange={e=>setSpec(i,'value',e.target.value)}/></label>
        <button type="button" className="secondary" onClick={()=>setSpecs(items=>items.filter((_,j)=>i!==j))}>Remove spec</button>
      </div>)}
      <button type="button" className="secondary" disabled={specs.length===100} onClick={()=>setSpecs(items=>[...items,{name:'',value:''}])}>Add specification</button>
    </fieldset>
    <fieldset className="lead-span product-repeat"><legend>Product photographs</legend>
      <div className="tender-drop" onDragOver={event=>event.preventDefault()} onDrop={event=>{
        event.preventDefault();
        if(!event.currentTarget.closest('fieldset:disabled'))addPhotos(Array.from(event.dataTransfer.files));
      }}>
        <label>Choose or drop product photos<input type="file" multiple accept={photoAccept}
          onChange={event=>{addPhotos(Array.from(event.target.files??[]));event.target.value='';}}/></label>
        <small className="muted">JPG, PNG or TIFF · up to 25 MB each</small>
      </div>
      {photos.map((row,i)=><div key={row.key} className="product-entry-row product-file-row">
        <div className="product-attachment-thumb"><CatalogueImage db={db} attachment={row} file={row.file} alt={row.alt||'Product photo '+(i+1)}/></div>
        <label>Photo description<input value={row.alt} maxLength={150}
          onChange={e=>{const alt=e.target.value;setPhotos(items=>items.map(item=>item.key===row.key?{...item,alt}:item));}}/></label>
        <label className="lead-check"><input type="radio" checked={row.primary}
          onChange={()=>setPhotos(items=>items.map(item=>({...item,primary:item.key===row.key})))}/>Primary cover</label>
        <button type="button" className="secondary" onClick={()=>setPhotos(items=>items.filter(item=>item.key!==row.key)
          .map((item,j)=>row.primary&&j===0?{...item,primary:true}:item))}>Remove photo</button>
        <small>{row.file?.name??row.file_name}</small>
      </div>)}
    </fieldset>
    <fieldset className="lead-span product-repeat"><legend>Brochures and documents</legend>
      <div className="product-upload-pickers">
        {[['Technical Specifications','Specifications PDFs'],['Brochure','Brochure PDFs'],['Other','Other PDF documents']].map(([kind,label])=>
          <label key={kind}>{label}<input type="file" multiple accept={pdfAccept}
            onChange={event=>{addDocuments(Array.from(event.target.files??[]),kind);event.target.value='';}}/></label>)}
      </div>
      {documents.map(row=><div key={row.id} className="product-entry-row product-file-row">
        <div><CatalogueFile db={db} attachment={row} file={row.file} label={row.file?.name??row.file_name??row.name}/></div>
        <label>Document label<input required value={row.name} maxLength={150} onChange={e=>setDocument(row.id,{name:e.target.value})}/></label>
        <label>Document type<select value={row.kind} onChange={e=>setDocument(row.id,{kind:e.target.value})}>{selectOptions(docsKinds)}</select></label>
        <label className="lead-check"><input type="checkbox" checked={row.is_approved_for_sharing}
          onChange={e=>setDocument(row.id,{is_approved_for_sharing:e.target.checked})}/>
          {row.file||row.file_id?'Visible to catalogue users':'Approved for sharing'}</label>
        <label>Replace PDF<input type="file" accept={pdfAccept} onChange={event=>{
          const file=event.target.files?.[0];if(file&&checkFiles([file],false))setDocument(row.id,{file});event.target.value='';
        }}/></label>
        <button type="button" className="secondary" onClick={()=>setDocuments(items=>items.filter(item=>row.id!==item.id))}>Remove document</button>
      </div>)}
    </fieldset>
    {fileError&&<p className="error lead-span avi-upload-alert" role="alert">{fileError}</p>}
    <label className="lead-span">Demo video URL<input type="url" name="demo_video_url" defaultValue={defaultValue('demo_video_url')}/></label>
  </EditorForm>;
}

function EditList({list,save,close}:{list?:PriceList;save:ProductSave;close:()=>void}) {
  return <EditorForm title={list?'Edit price list':'Add price list'} close={close} onSave={values=>
    save('save_list',{...values,id:list?.id??null,version:list?.version??null,active:values.active==='on'})}>
    <label>Price list name<input required maxLength={150} name="name" defaultValue={list?.name}/></label>
    <label>Audience<select name="kind" defaultValue={list?.kind}>{selectOptions(kinds)}</select></label>
    <CurrencySelect value={list?.currency}/>
    <label className="lead-check"><input name="active" type="checkbox" defaultChecked={list?.active??true}/>Active</label>
  </EditorForm>;
}
function EditTier({product,tier,lists,save,close}:{product:Product;tier?:PriceTier;lists:PriceList[];save:ProductSave;close:()=>void}) {
  return <EditorForm title={tier?'Edit quantity slab':'Add quantity slab'} close={close}
    onSave={values=>save('save_tier',{...values,id:tier?.id??null,version:tier?.version??null,product_id:product.id})}>
    <label>Price list<select name="price_list_id" required defaultValue={tier?.price_list_id??''}><option value="">Choose a price list</option>
      {lists.map(row=><option key={row.id} value={row.id}>{row.name} · {row.currency}</option>)}</select></label>
    <label>Unit price<input name="unit_price" type="number" min={0} step=".01" required defaultValue={tier?.unit_price}/></label>
    <label>Minimum quantity<input name="min_quantity" type="number" min={1} max={1000000} required defaultValue={tier?.min_quantity??1}/></label>
    <label>Maximum quantity<input name="max_quantity" type="number" min={1} max={1000000}
      placeholder="Leave blank for no maximum" defaultValue={tier?.max_quantity??''}/></label>
    <label>Discount (%)<input name="discount_percentage" type="number" min={0} max={100} step=".01" defaultValue={tier?.discount_percentage??0}/></label>
    <label>Effective from<input name="effective_from" type="date" required defaultValue={tier?.effective_from}/></label>
    <label>Effective through<input name="effective_to" type="date" defaultValue={tier?.effective_to??''}/></label>
  </EditorForm>;
}
