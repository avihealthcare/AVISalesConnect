import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../../packages/domain/database.types';
import { AviIcon } from './AviIcon';
import { ProductDemoRequest } from './DemonstrationForms';
import { LeadDialog } from './LeadEditor';
import { CatalogueFile, CatalogueImage, CatalogueImageDownload } from './ProductAttachments';
import { ProductEditor, type ProductEdit, type ProductSave } from './ProductEditor';
import { exportProductRows, price, readProducts, videoSource, type Product, type ProductAction,
  type PriceList, type PriceTier, type ProductDetails, type ProductDocument, type ProductLibrary, type ProductPayload } from './productModel';
import { downloadFile, downloadWorkbook } from './spreadsheets';

type Db = SupabaseClient<Database>;
type Props = { db: Db; organization: string; selectedId?: string; navigate: (id?: string)=>void; openDemo?:(id:string)=>void };
type Tab = 'Overview & Specs' | 'Pricing & Slabs' | 'Media & Brochure' | 'Demo Video';
type Overlay = 'lists'|'import'|'request-demo'|{ share: Product; document?: ProductDocument }|{ photo: Product; index: number }|{ video: Product };
const tabs: Tab[] = ['Overview & Specs','Pricing & Slabs','Media & Brochure','Demo Video'];
const availableDocs=(product:Product)=>product.status==='Active'?product.documents.filter(doc=>doc.is_approved_for_sharing&&doc.url):[];
const sortColumns=[['name','Product'],['sku','SKU / Model'],['category','Category'],['gst','GST'],['price','Price'],['status','Status']] as const;
type ProductSort=typeof sortColumns[number][0];
const cataloguePrice=(product:Product)=>price(product.starting_price??product.standard_selling_price,product.starting_currency??product.currency);
const csvValue=(value:string)=>'"'+(/^[\t\r\n]|^\s*[=+\-@]/.test(value)?"'"+value:value).replace(/"/g,'""')+'"';

function ProductStatus({product}:{product:Product}) {
  return <span className={'demo-badge product-status '+(product.status==='Active'?'good':'neutral')} title={product.status}>
    {product.status==='Active'?'Active':'Inactive'}</span>;
}

function ProductPhoto({db,product,index}:{db:Db;product:Product;index?:number}) {
  const photo=index===undefined?(product.photographs.find(item=>item.primary)??product.photographs[0]):product.photographs[index];
  return photo?<CatalogueImage db={db} attachment={photo} alt={photo.alt||product.product_name}/>
    :<div className="product-photo-placeholder" aria-label="No product photograph"><AviIcon name="presentation" size={36}/></div>;
}

export function ProductCatalogue({db,organization,selectedId,navigate,openDemo}:Props) {
  const [library,setLibrary]=useState<ProductLibrary>();
  const [detail,setDetail]=useState<ProductDetails>();
  const [query,setQuery]=useState({search:'',category:'',status:'',gst:'',price_list:'',offset:0,sort:'name' as ProductSort,direction:'asc' as 'asc'|'desc'});
  const [layout,setLayout]=useState<'Grid'|'Table'>('Grid');
  const [tab,setTab]=useState<Tab>(tabs[0]);
  const [problem,setProblem]=useState('');
  const [notice,setNotice]=useState('');
  useEffect(()=>{
    if(!notice)return;
    const timeout=window.setTimeout(()=>setNotice(''),6500);
    return ()=>window.clearTimeout(timeout);
  },[notice]);
  const [fetching,setFetching]=useState(false);
  const [revision,reload]=useState(0);
  const [overlay,setOverlay]=useState<Overlay>();
  const [editing,setEditing]=useState<ProductEdit>();
  const [exporting,setExporting]=useState(false);
  const receipt=useRef<{body:string;key:string}|undefined>(undefined);
  const inFlight=useRef(false);

  useEffect(()=>{
    let current=true;
    setProblem('');setFetching(true);
    const delay=window.setTimeout(()=>{
      void db.rpc('product_catalogue',{p_org:organization,p_query:query}).then(result=>{
        if(!current)return;
        setFetching(false);
        if(result.error)setProblem(result.error.message);
        else setLibrary(result.data as unknown as ProductLibrary);
      });
    },query.search?180:0);
    return ()=>{current=false;window.clearTimeout(delay);};
  },[db,organization,query,revision]);

  useEffect(()=>{
    if(!selectedId)return;
    let current=true;
    setProblem('');
    void db.rpc('product_catalogue',{p_org:organization,p_id:selectedId}).then(result=>{
      if(!current)return;
      if(result.error)setProblem(result.error.message);
      else setDetail(result.data as unknown as ProductDetails);
    });
    return ()=>{current=false;};
  },[db,organization,selectedId,revision]);

  async function run(action:ProductAction,payload:ProductPayload) {
    if(inFlight.current) throw new Error('A catalogue update is already in progress.');
    const body=JSON.stringify([action,payload]);
    if(receipt.current?.body!==body)receipt.current={body,key:crypto.randomUUID()};
    inFlight.current=true;
    try {
      const result=await db.rpc('product_command',{p_org:organization,p_action:action,p_key:receipt.current.key,p_input:payload});
      if(result.error)throw new Error(result.error.message);
      receipt.current=undefined;
      return result.data;
    } finally {inFlight.current=false;}
  }

  const save:ProductSave=async(action,payload)=>{
    const result=await run(action,payload) as {id?:string;imported?:number};
    reload(n=>n+1);
    if(action==='save_product'&&result.id){open(result.id);setNotice('Product saved.');}
    if(action==='import')setNotice(result.imported===1?'1 product saved.':result.imported+' products saved.');
    return result;
  };
  function open(id?:string) {
    setTab(tabs[0]);setOverlay(undefined);navigate(id);
  }
  async function exportFile(format:'csv'|'xlsx') {
    if(exporting)return;
    setExporting(true);setProblem('');
    try {
      const data=await run('export',{}) as unknown as Product[];
      const rows=exportProductRows(data);
      if(format==='xlsx') await downloadWorkbook(rows,'Product Master','avi-product-catalogue.xlsx');
      else downloadFile('\uFEFF'+rows.map(row=>row.map(csvValue).join(',')).join('\r\n'),'text/csv;charset=utf-8','avi-product-catalogue.csv');
    } catch(error){setProblem(error instanceof Error?error.message:'Export could not be prepared.');}
    finally{setExporting(false);}
  }
  const current=detail?.product.id===selectedId?detail:undefined;
  const selected=current?.product;
  const admin=library?.flags.admin;
  const searchFilter=(key:'search'|'category'|'status'|'gst'|'price_list',value:string)=>setQuery(current=>({...current,[key]:value,offset:0}));

  function sortBy(sort:ProductSort){
    setQuery(current=>({...current,sort,direction:current.sort===sort&&current.direction==='asc'?'desc':'asc',offset:0}));
  }

  return <section className="demo-workspace product-workspace" aria-label="Product Catalogue">
    {problem&&<p role="alert" className="error">{problem}</p>}
    {notice&&<p role="status" className="lead-feedback avi-upload-toast">{notice}</p>}
    {selectedId?<>
      <button type="button" className="link demo-back" onClick={()=>open()}>← Product Catalogue</button>
      {current&&selected?<ProductDetail db={db} key={selected.id} canRequest={Boolean(openDemo)&&selected.status==='Active'} detail={current} tab={tab} setTab={setTab} edit={setEditing} show={setOverlay}/>
        :!problem&&<p role="status">Loading product…</p>}
    </>:<>
      <header className="demo-page-title">
        <div><h1>Product Catalogue</h1><p className="muted">Equipment, technical specifications and approved sales literature</p></div>
        {admin&&<div className="demo-controls">
          <button className="secondary" onClick={()=>setOverlay('lists')}>Price Lists</button>
          <details className="product-transfer"><summary>Import / Export</summary><div>
            <button className="secondary" onClick={()=>setOverlay('import')}>Import CSV or Excel</button>
            <button className="secondary" disabled={exporting} onClick={()=>void exportFile('csv')}>Export CSV</button>
            <button className="secondary" disabled={exporting} onClick={()=>void exportFile('xlsx')}>Export Excel</button>
            <button className="secondary" onClick={()=>void downloadWorkbook(exportProductRows([]),'Product Master','avi-product-template.xlsx')}>Download template</button>
          </div></details>
          <button onClick={()=>setEditing({kind:'product'})}><AviIcon name="add"/> Add Product</button>
        </div>}
      </header>
      <section className="product-results">
        <div className="demo-panel demo-toolbar product-filters">
          <label className="catalogue-search"><AviIcon name="search"/><input type="search" aria-label="Search products" placeholder="Search product, SKU or model…" value={query.search} onChange={e=>searchFilter('search',e.target.value)}/></label>
          <label>Category<select value={query.category} onChange={e=>searchFilter('category',e.target.value)}>
            <option value="">All categories</option>{library?.categories.map(item=><option key={item}>{item}</option>)}</select></label>
          <label>Status<select value={query.status} onChange={e=>searchFilter('status',e.target.value)}>
            <option value="">All statuses</option><option>Active</option><option value="Discontinued">Inactive</option></select></label>
          <label>GST Rate<select value={query.gst} onChange={e=>searchFilter('gst',e.target.value)}>
            <option value="">All GST rates</option>{[0,5,12,18].map(item=><option key={item} value={item}>{item}%</option>)}</select></label>
          <label>Price List<select value={query.price_list} onChange={e=>searchFilter('price_list',e.target.value)}>
            <option value="">Standard selling price</option>{library?.price_lists.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <div className="product-segment" aria-label="Product view">{(['Grid','Table'] as const).map(item=><button key={item} className="secondary"
            type="button" aria-pressed={layout===item} onClick={()=>setLayout(item)}><AviIcon name={item==='Grid'?'split':'table'}/> {item}</button>)}</div>
        </div>
        {fetching&&!library&&<p className="demo-empty muted" role="status">Loading catalogue…</p>}
        {library&&(!library.rows.length?<p className="demo-empty muted">No products match this view.</p>
          :layout==='Grid'?<div className="product-grid">
            {library.rows.map(product=><article className="product-card" key={product.id}>
              <button className="product-photo" type="button" onClick={()=>open(product.id)} aria-label={'View '+product.product_name}><ProductPhoto db={db} product={product}/></button>
              <div className="product-card-body">
                <span className="demo-badge info">{product.product_category}</span>
                <h2 className="product-name">{product.product_name}</h2>
                <small className="muted">{product.product_code} · {product.model_number}</small>
                <div className="product-card-footer"><ProductStatus product={product}/>
                  <strong>{query.price_list?'From ':''}{cataloguePrice(product)}</strong></div>
                <div className="product-card-actions">
                  <button className="secondary" type="button" onClick={()=>open(product.id)}>View Specs</button>
                  {product.documents.find(document=>document.kind==='Brochure')&&<CatalogueFile db={db}
                    attachment={product.documents.find(document=>document.kind==='Brochure')!} label="Brochure"/>}
                </div>
              </div>
            </article>)}
          </div>:<div className="demo-panel table-scroll"><table className="lead-table demo-table product-table">
            <thead><tr>{sortColumns.map(([key,label])=><th scope="col" key={key}
              aria-sort={query.sort===key?(query.direction==='asc'?'ascending':'descending'):'none'}>
              <button className="link" type="button" onClick={()=>sortBy(key)}>{label}{query.sort===key&&(query.direction==='asc'?' ↑':' ↓')}</button>
            </th>)}
              {library.flags.can_view_min_selling_price&&<th scope="col">Minimum price</th>}<th scope="col">Actions</th></tr></thead>
            <tbody>{library.rows.map(product=><tr key={product.id}>
              <td><div className="product-table-title"><span className="product-thumb"><ProductPhoto db={db} product={product}/></span><strong>{product.product_name}</strong></div></td>
              <td>{product.product_code}<small>{product.model_number}</small></td><td>{product.product_category}</td><td>{product.gst_rate==null?'—':product.gst_rate+'%'}</td>
              <td>{cataloguePrice(product)}</td><td><ProductStatus product={product}/></td>
              {library.flags.can_view_min_selling_price&&<td>{price(product.min_authorised_selling_price,product.currency)}</td>}
              <td><button className="secondary" type="button" onClick={()=>open(product.id)}>View Details</button></td>
            </tr>)}</tbody></table></div>)}
        {library&&library.total>30&&<div className="demo-toolbar product-pagination">
          <span>{query.offset+1}–{Math.min(query.offset+30,library.total)} of {library.total}</span>
          <button className="secondary" disabled={query.offset===0||fetching} onClick={()=>setQuery({...query,offset:query.offset-30})}>Previous</button>
          <button className="secondary" disabled={query.offset+30>=library.total||fetching} onClick={()=>setQuery({...query,offset:query.offset+30})}>Next</button>
        </div>}
      </section>
    </>}
    {overlay==='request-demo'&&selected&&openDemo&&<ProductDemoRequest db={db} organization={organization} product={selected.id}
      close={()=>setOverlay(undefined)} created={id=>{setOverlay(undefined);openDemo(id);}}/>}
    {overlay==='lists'&&!editing&&library&&<LeadDialog title="Price Lists" onClose={()=>setOverlay(undefined)}>
      <button onClick={()=>setEditing({kind:'list'})}>Add price list</button>
      <ul className="records">{library.price_lists.map(item=><li key={item.id}><strong>{item.name}</strong>
        <p>{item.kind} · {item.currency} · {item.active?'Active':'Inactive'}</p>
        <button className="secondary" onClick={()=>setEditing({kind:'list',list:item})}>Edit</button>
      </li>)}</ul>
    </LeadDialog>}
    {overlay==='import'&&<CatalogueImport save={save} close={()=>setOverlay(undefined)}/>}
    {typeof overlay==='object'&&'share' in overlay&&<ProductShare db={db} organization={organization} product={overlay.share}
      selectedDocument={overlay.document} share={payload=>run('share',payload)} close={()=>setOverlay(undefined)}/>}
    {typeof overlay==='object'&&'photo' in overlay&&<PhotoGallery db={db} product={overlay.photo} first={overlay.index} close={()=>setOverlay(undefined)}/>}
    {typeof overlay==='object'&&'video' in overlay&&<VideoPlayer product={overlay.video} close={()=>setOverlay(undefined)}/>}
    {editing&&library&&<ProductEditor db={db} organization={organization} prepare={async(action,payload)=>{const result=await run(action,payload);reload(value=>value+1);return result;}} entry={editing} lists={library.price_lists} save={save} close={()=>setEditing(undefined)}/>}
  </section>;
}

function ProductDetail({db,detail,tab,setTab,edit,show,canRequest}:{db:Db;canRequest:boolean;detail:ProductDetails;tab:Tab;setTab:(tab:Tab)=>void;edit:(entry:ProductEdit)=>void;show:(overlay:Overlay)=>void}) {
  const {product,flags,price_lists:lists,tiers}=detail;
  const facts=[['SKU',product.product_code],['Model',product.model_number],['Category',product.product_category],['HSN code',product.hsn_code],
    ['GST rate',product.gst_rate==null?null:product.gst_rate+'%'],['Warranty',product.warranty_months==null?null:product.warranty_months+' months'],
    ['Warranty terms',product.warranty_terms]] as [string,string|null][];
  const share=flags.can_share_product_docs&&availableDocs(product).length>0;
  const [photoIndex,setPhotoIndex]=useState(()=>Math.max(0,product.photographs.findIndex(item=>item.primary)));
  const selectedPhoto=Math.min(photoIndex,product.photographs.length-1);
  const preferred=product.technical_specifications.filter(item=>/^(format|power|certifications?)$/i.test(item.name));
  const highlights=(preferred.length?preferred:product.technical_specifications).slice(0,3);
  return <section className="product-detail">
    <div className="product-hero">
      <section className="demo-panel product-hero-media" aria-label="Product images">
        {selectedPhoto>=0?<button className="product-photo" onClick={()=>show({photo:product,index:selectedPhoto})} aria-label="Enlarge product photo">
          <ProductPhoto db={db} product={product} index={selectedPhoto}/></button>:<div className="product-photo"><ProductPhoto db={db} product={product}/></div>}
        {product.photographs.length>1&&<div className="product-thumbnails">{product.photographs.map((item,index)=>
          <button type="button" className="secondary" key={index} aria-label={'Show product photo '+(index+1)} aria-pressed={index===selectedPhoto}
            onClick={()=>setPhotoIndex(index)}><CatalogueImage db={db} attachment={item} alt=""/></button>)}</div>}
      </section>
      <header className="demo-panel product-hero-content">
        <span className="demo-badge info">{product.product_category}</span>
        <div className="product-heading"><h1>{product.product_name}</h1><ProductStatus product={product}/></div>
        <p className="muted">{product.product_code} · {product.model_number}</p>
        {product.description&&<p className="product-spec-text">{product.description}</p>}
        {!!highlights.length&&<Facts facts={highlights.map(item=>[item.name,item.value])}/>}
        <div className="demo-controls">
          {flags.admin&&<button className="secondary" onClick={()=>edit({kind:'product',product})}>Edit Product</button>}
          {canRequest&&<button onClick={()=>show('request-demo')}><AviIcon name="calendar"/> Request Demo</button>}
          {share&&<button className="secondary" onClick={()=>show({share:product})}>Share literature</button>}
        </div>
      </header>
    </div>
    <nav aria-label="Product detail tabs" className="demo-tabs">{tabs.map(name=><button key={name} type="button" aria-current={name===tab?'page':undefined}
      onClick={()=>setTab(name)}>{name}</button>)}</nav>
    <div className={tab==='Overview & Specs'?'product-spec-cards':'demo-panel demo-section'}>
      {tab==='Overview & Specs'&&<>
        <section className="demo-panel demo-section product-commercial"><h2>Commercial &amp; Tax Details</h2><Facts facts={facts}/></section>
        <section className="demo-panel demo-section"><h2>Technical Specifications</h2>
          {product.documents.filter(document=>document.kind==='Technical Specifications').map(document=>
            <div key={document.id}><CatalogueFile db={db} attachment={document} label={document.name}/></div>)}
          {product.specifications_summary&&<TechnicalSummary text={product.specifications_summary}/>}
          {product.technical_specifications.length?<div className="table-scroll"><table className="lead-table demo-table product-spec-table">
            <thead><tr><th scope="col">Parameter</th><th scope="col">Specification Value</th></tr></thead>
            <tbody>{product.technical_specifications.map((item,index)=><tr key={index}><th scope="row">{item.name}</th><td>{item.value}</td></tr>)}</tbody>
          </table></div>:<div className="product-spec-empty"><p className="muted">No specification rows recorded.</p>
            {flags.admin&&<button className="secondary" onClick={()=>edit({kind:'product',product,startSpecifications:true})}>+ Add Specifications</button>}</div>}
        </section>
      </>}
      {tab==='Pricing & Slabs'&&<>
        <Facts facts={[
          ['List price',price(product.standard_selling_price,product.currency)],
          ...(flags.can_view_min_selling_price?[['Minimum authorised selling price',price(product.min_authorised_selling_price,product.currency)] as [string,string]]:[]),
        ]}/>
        {!!tiers.length&&<PricePreview lists={lists} tiers={tiers}/>}
        <div className="card-heading"><h2>Quantity slabs</h2>{flags.admin&&<button className="secondary" disabled={!lists.length}
          onClick={()=>edit({kind:'tier',product})}>Add Quantity Slab</button>}</div>
        {tiers.length?<div className="table-scroll"><table className="lead-table demo-table">
          <thead><tr><th scope="col">Price list</th><th scope="col">Quantity</th><th scope="col">Unit price</th><th scope="col">Discount</th>
            <th scope="col">Effective dates</th>{flags.admin&&<th scope="col">Actions</th>}</tr></thead><tbody>
          {tiers.map(item=>{const list=lists.find(row=>row.id===item.price_list_id);return list&&<tr key={item.id}>
            <td>{list.name}</td><td>{item.max_quantity==null?item.min_quantity+'+':item.min_quantity+'–'+item.max_quantity}</td>
            <td>{price(item.unit_price,list.currency)}</td><td>{item.discount_percentage}%</td>
            <td>{item.effective_from} → {item.effective_to??'Open-ended'}</td>
            {flags.admin&&<td><button className="secondary" onClick={()=>edit({kind:'tier',product,tier:item})}>Edit</button></td>}
          </tr>;})}</tbody></table></div>:<p className="muted">No visible quantity slabs for this product.</p>}
      </>}
      {tab==='Media & Brochure'&&<>
        <h2>Photo gallery</h2>{product.photographs.length?<div className="product-gallery">
          {product.photographs.map((photo,index)=><button key={index} className="product-photo" onClick={()=>show({photo:product,index})}
            aria-label={'Open photo '+(index+1)}><CatalogueImage db={db} attachment={photo} alt={photo.alt||product.product_name}/></button>)}
        </div>:<p className="muted">No photographs added.</p>}
        <h2>Brochures and documents</h2>{product.documents.length?<ul className="records">{product.documents.map(document=><li key={document.id}>
          <CatalogueFile db={db} attachment={document} label={document.name}/>
          <p>{document.kind} · {document.file_id?(document.is_approved_for_sharing?'Visible to catalogue users':'Admin only'):(document.is_approved_for_sharing?'Approved for sharing':'Draft')}</p>
          {share&&document.url&&document.is_approved_for_sharing&&<button className="secondary" onClick={()=>show({share:product,document})}>Share document</button>}
        </li>)}</ul>:<p className="muted">No available documents.</p>}
        {!!detail.activity?.length&&<><h2>Share activity</h2><ul className="records">{detail.activity.map((event,index)=><li key={index}>
          Prepared {event.channel} share · {new Date(event.occurred_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})}
        </li>)}</ul></>}
      </>}
      {tab==='Demo Video'&&<>{product.demo_video_url?<button type="button" onClick={()=>show({video:product})}>Play demonstration video</button>
        :<p className="muted">No demonstration video linked.</p>}</>}
    </div>
  </section>;
}

function Facts({facts}:{facts:[string,ReactNode][]}) {
  return <dl className="lead-facts demo-facts">{facts.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value===''?'—':value??'—'}</dd></div>)}</dl>;
}
function TechnicalSummary({text}:{text:string}) {
  return <div className="product-spec-text">{text.split(/\n\s*\n/).map((block,index)=>{
    const rows=block.split('\n');
    if(rows.every(row=>/^\s*[-*] /.test(row)))return <ul key={index}>{rows.map((row,i)=><li key={i}>{row.replace(/^\s*[-*] /,'')}</li>)}</ul>;
    if(rows.length===1&&/^#{1,3} /.test(block))return <h3 key={index}>{block.replace(/^#{1,3} /,'')}</h3>;
    return <p key={index}>{block.split(/\*\*([^*]+)\*\*/).map((part,i)=>i%2?<strong key={i}>{part}</strong>:part)}</p>;
  })}</div>;
}
function PricePreview({lists,tiers}:{lists:PriceList[];tiers:PriceTier[]}) {
  const choices=lists.filter(item=>item.active&&tiers.some(row=>row.price_list_id===item.id));
  const [selected,setSelected]=useState('');
  const [quantity,setQuantity]=useState('1');
  const [date,setDate]=useState(()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata'}).format(new Date()));
  const list=choices.find(item=>item.id===selected)??choices[0];
  if(!list)return null;
  const count=Number(quantity);
  const match=Number.isInteger(count)&&count>0&&date?tiers.find(row=>row.price_list_id===list.id
    &&row.min_quantity<=count&&(row.max_quantity==null||count<=row.max_quantity)
    &&row.effective_from<=date&&(row.effective_to==null||date<=row.effective_to)):undefined;
  const unit=match?Math.round(match.unit_price*(100-match.discount_percentage))/100:null;
  return <fieldset className="product-repeat product-quote"><legend>Price preview</legend><div className="product-entry-row">
    <label>Price list<select value={list.id} onChange={event=>setSelected(event.target.value)}>
      {choices.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    <label>Quantity<input type="number" min={1} max={1000000} value={quantity} onChange={event=>setQuantity(event.target.value)}/></label>
    <label>Effective date<input type="date" value={date} onChange={event=>setDate(event.target.value)}/></label>
  </div><output>{unit===null?'No slab covers this quantity and date.':price(unit,list.currency)+' per unit · '+price(unit*count,list.currency)+' before tax'}</output></fieldset>;
}
function PhotoGallery({db,product,first,close}:{db:Db;product:Product;first:number;close:()=>void}) {
  const [index,select]=useState(first);const image=product.photographs[index];
  return <LeadDialog title={product.product_name+' · Photos'} onClose={close}>
    <CatalogueImage key={index} db={db} attachment={image} className="product-full-media" alt={image.alt||product.product_name}/>
    <CatalogueImageDownload db={db} attachment={image}/>
    <div className="demo-controls"><button className="secondary" disabled={index===0} onClick={()=>select(index-1)}>Previous photo</button>
      <span>{index+1} of {product.photographs.length}</span><button className="secondary" disabled={index+1>=product.photographs.length} onClick={()=>select(index+1)}>Next photo</button></div>
  </LeadDialog>;
}
function VideoPlayer({product,close}:{product:Product;close:()=>void}) {
  const media=videoSource(product.demo_video_url!);
  return <LeadDialog title={product.product_name+' · Demo Video'} onClose={close}>
    {media.kind==='embed'?<iframe className="product-player" title="Equipment demonstration video" src={media.url}
      allow="fullscreen; picture-in-picture; encrypted-media" allowFullScreen referrerPolicy="strict-origin-when-cross-origin"/>
      :media.kind==='video'?<video className="product-player" src={media.url} controls preload="metadata"/>
        :<a href={media.url} target="_blank" rel="noopener noreferrer">Open demonstration video</a>}
  </LeadDialog>;
}

interface ShareContact { id:string; name:string; customer:string|null;phone:string|null;email:string|null }
function ProductShare({db,organization,product,selectedDocument,share,close}:{
  db:Db;organization:string;product:Product;selectedDocument?:ProductDocument;
  share:(payload:ProductPayload)=>Promise<unknown>;close:()=>void;
}) {
  const docs=availableDocs(product);
  const [contact,setContact]=useState<ShareContact>();
  const [contacts,setContacts]=useState<ShareContact[]>([]);
  const [query,setQuery]=useState('');
  const [channel,setChannel]=useState<'Email'|'WhatsApp'>('Email');
  const [recipient,setRecipient]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [ready,setReady]=useState<{href:string;expires:string}>();
  useEffect(()=>{
    let current=true;
    const timer=window.setTimeout(()=>void db.rpc('product_share_contacts',{p_org:organization,p_search:query}).then(result=>{
      if(current&&!result.error)setContacts(result.data as unknown as ShareContact[]);
    }),query?200:0);
    return ()=>{current=false;window.clearTimeout(timer);};
  },[db,organization,query]);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(busy)return;
    const values=new FormData(event.currentTarget);
    const clean=channel==='WhatsApp'?recipient.replace(/[^\d]/g,''):recipient.trim();
    const phone=clean.length===10?'91'+clean:clean.startsWith('00')?clean.slice(2):clean;
    if(channel==='WhatsApp'?!/^[1-9]\d{7,14}$/.test(phone):!/^[^\s@,?&\r\n]+@[^\s@,?&\r\n]+\.[^\s@,?&\r\n]+$/.test(clean)){
      setError(channel==='WhatsApp'?'Enter a mobile number with country code.':'Enter a valid recipient email.');return;
    }
    setBusy(true);setError('');setReady(undefined);
    try{
      const result=await share({product_id:product.id,document_id:String(values.get('document')),channel,contact_id:contact?.id??null}) as {token:string;expires_at:string};
      const link=new URL('/literature/'+result.token,window.location.origin).href;
      const message=String(values.get('message')).trim()+'\n\nApproved literature: '+link;
      const encode=encodeURIComponent;
      setReady({href:channel==='WhatsApp'?'https://wa.me/'+phone+'?text='+encode(message)
        :'mailto:'+encode(clean).replace(/%40/g,'@')+'?subject='+encode(String(values.get('subject')))+'&body='+encode(message),expires:new Date(result.expires_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})});
    }catch(error){setError(error instanceof Error?error.message:'Unable to prepare literature.');}
    finally{setBusy(false);}
  }
  return <LeadDialog title="Share Product Literature" onClose={()=>{if(!busy)close();}}>
    <form className="lead-form" onSubmit={submit} onChange={()=>setReady(undefined)}>
      <label>Channel<select value={channel} onChange={e=>{const next=e.target.value as 'Email'|'WhatsApp';setChannel(next);setRecipient(next==='Email'?contact?.email??'':contact?.phone??'');}}><option>Email</option><option>WhatsApp</option></select></label>
      <label>Find customer contact<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Contact or organisation"/></label>
      <label>Customer contact<select value={contact?.id??''} onChange={e=>{const found=contacts.find(item=>item.id===e.target.value);setContact(found);
        setRecipient(channel==='Email'?found?.email??'':found?.phone??'');}}><option value="">Enter recipient manually</option>
        {contact&&!contacts.some(item=>item.id===contact.id)&&<option value={contact.id}>{contact.name}</option>}
        {contacts.map(item=><option key={item.id} value={item.id}>{item.name}{item.customer?' · '+item.customer:''}</option>)}</select></label>
      <label>{channel==='Email'?'Recipient email':'Recipient WhatsApp number'}<input required type={channel==='Email'?'email':'tel'} value={recipient} onChange={e=>setRecipient(e.target.value)}/></label>
      <label className="lead-span">Approved document<select name="document" required defaultValue={selectedDocument?.id??docs.find(item=>item.kind==='Brochure')?.id}>
        {docs.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label className="lead-span">Subject<input name="subject" required maxLength={160} defaultValue={product.product_name+' · AVI Healthcare'}/></label>
      <label className="lead-span">Message<textarea required name="message" rows={5} maxLength={2000}
        defaultValue={[product.product_name,product.description.slice(0,900),product.demo_video_url?'Demo video: '+product.demo_video_url:''].filter(Boolean).join('\n\n')}/></label>
      {error&&<p className="lead-span error" role="alert">{error}</p>}
      {ready?<p className="lead-span" role="status"><a href={ready.href} target={channel==='WhatsApp'?'_blank':undefined} rel="noopener noreferrer">Open {channel==='Email'?'email draft':'WhatsApp'}</a>
        <small> · Link available until {ready.expires} IST</small></p>:<button type="submit" disabled={busy||!docs.length}>{busy?'Preparing…':'Prepare share'}</button>}
    </form>
  </LeadDialog>;
}

function CatalogueImport({save,close}:{save:ProductSave;close:()=>void}) {
  const [rows,setRows]=useState<ProductPayload[]>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  return <LeadDialog title="Import catalogue" onClose={()=>{if(!busy)close();}}>
    <p>Import up to 250 rows per file. Existing SKUs are updated.</p>
    <label>CSV or Excel file<input type="file" accept=".csv,.xls,.xlsx" disabled={busy} onChange={event=>{
      const file=event.target.files?.[0];setRows(undefined);setError('');if(!file)return;
      setBusy(true);void readProducts(file).then(setRows,error=>setError(error.message)).finally(()=>setBusy(false));
    }}/></label>
    {rows&&<p role="status">{rows.length} products ready · {rows.slice(0,5).map(row=>String(row.product_code)).join(', ')}</p>}
    {error&&<p role="alert" className="error">{error}</p>}
    <button type="button" disabled={busy||!rows} onClick={()=>{if(!rows||busy)return;setBusy(true);setError('');
      void save('import',{rows}).then(close,error=>setError(error.message)).finally(()=>setBusy(false));}}>
      {busy?'Processing…':'Import products'}</button>
  </LeadDialog>;
}
