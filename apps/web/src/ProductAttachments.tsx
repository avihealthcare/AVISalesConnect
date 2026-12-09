import { lazy, Suspense, useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../../packages/domain/database.types';
import { attachmentMime } from '../../../supabase/functions/_shared/attachment-formats.js';
import { AviIcon } from './AviIcon';
import { LeadDialog } from './LeadEditor';
import { downloadFile } from './spreadsheets';
import type { ProductAttachment } from './productModel';

const PdfPreview=lazy(()=>import('./TenderPdfPreview').then(module=>({default:module.TenderPdfPreview})));
export type CatalogueDb = SupabaseClient<Database>;
export const pdfAccept='.pdf,application/pdf';
export const photoAccept='.jpg,.jpeg,.png,.tif,.tiff,image/jpeg,image/png,image/tiff';

export function catalogueFileMime(file:File,photo:boolean) {
  const mime=attachmentMime(file.name);
  const extensionAllowed=photo?/\.(jpe?g|png|tiff?)$/i.test(file.name):/\.pdf$/i.test(file.name);
  if(!mime||!extensionAllowed||(file.type&&file.type!==mime)||file.size<1||file.size>26_214_400){
    throw new Error(photo?'Choose a JPG, PNG or TIFF up to 25 MB.':'Choose a PDF up to 25 MB.');
  }
  return mime;
}

async function catalogueFile(db:CatalogueDb,id:string,file?:File,mime?:string) {
  const {data}=await db.auth.getSession();
  if(!data.session)throw new Error('Sign in again to access this file.');
  const url=new URL('/functions/v1/private-files',import.meta.env.VITE_SUPABASE_URL);
  url.searchParams.set('stage',id);
  const response=await fetch(url,{
    method:file?'POST':'GET',body:file,credentials:'omit',
    headers:{authorization:'Bearer '+data.session.access_token,apikey:import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      ...(file&&mime?{'content-type':mime}:{})},
  });
  if(!response.ok)throw new Error(response.status===422?'The file contents do not match the selected format.':'Unable to access the attachment. Try again.');
  return response;
}

type Transfer = { key:string; stage?:string; complete?:boolean };
export async function uploadCatalogueFile(db:CatalogueDb,organization:string,product:string,file:File,photo:boolean,transfer:Transfer) {
  const mime=catalogueFileMime(file,photo);
  if(!transfer.stage){
    const result=await db.rpc('reserve_file_stage',{p_org:organization,p_parent:product,p_key:transfer.key,p_name:file.name,
      p_purpose:'business_document',p_mime:mime,p_size:file.size});
    if(result.error||!result.data)throw new Error(result.error?.message??'Unable to reserve this upload.');
    transfer.stage=result.data;
  }
  if(!transfer.complete){
    const result=await (await catalogueFile(db,transfer.stage,file,mime)).json() as {status:string};
    if(result.status!=='available')throw new Error('File validation is pending. Retry to finish saving.');
    transfer.complete=true;
  }
  return {file_id:transfer.stage,file_name:file.name,mime,url:null};
}

export function CatalogueImage({db,attachment,file,alt,className}:{db:CatalogueDb;attachment:ProductAttachment;file?:File;alt:string;className?:string}) {
  const [preview,setPreview]=useState<{source:File|string;url:string}>();
  const [failed,setFailed]=useState(false);
  const [anchor,setAnchor]=useState<HTMLSpanElement|null>(null);
  const tiff=(file?.name??attachment.file_name??attachment.url??'').match(/\.tiff?(?:[?#].*)?$/i);
  useEffect(()=>{
    if(tiff||(!file&&!attachment.file_id))return;
    let live=true, url:string|undefined;
    const source=file??attachment.file_id!;
    const setUrl=(blob:Blob)=>{
      if(live){url=URL.createObjectURL(blob);setPreview({source,url});}
    };
    const load=()=>{
      if(file)setUrl(file);
      else void catalogueFile(db,attachment.file_id!).then(response=>response.blob()).then(setUrl).catch(()=>{if(live)setPreview(undefined);});
    };
    const observer=!file&&anchor&&typeof IntersectionObserver!=='undefined'?new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){observer?.disconnect();load();}
    },{rootMargin:'120px'}):null;
    if(observer&&anchor)observer.observe(anchor);
    else if(file||anchor)load();
    return ()=>{
      live=false;observer?.disconnect();
      const retiredUrl=url;
      if(retiredUrl)window.setTimeout(()=>URL.revokeObjectURL(retiredUrl),5000);
    };
  },[db,attachment.file_id,file,tiff?.[0],anchor]);
  const url=file||attachment.file_id?preview?.source===(file??attachment.file_id)?preview?.url:undefined:attachment.url;
  if(tiff)return <span className="product-file-fallback"><AviIcon name="camera" size={25}/>TIFF image</span>;
  if(url&&!failed)return <span className="product-image-frame" ref={setAnchor}>
    <img className={className} src={url} alt={alt} loading={file||attachment.file_id?undefined:"lazy"} referrerPolicy="no-referrer" onError={()=>setFailed(true)}/>
  </span>;
  return <span ref={setAnchor} className="product-photo-placeholder" aria-label={alt}><AviIcon name="presentation" size={31}/></span>;
}

export function CatalogueFile({db,attachment,label,file}:{db:CatalogueDb;attachment:ProductAttachment;label:string;file?:File}) {
  const [preview,setPreview]=useState<Blob>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  if(!file&&!attachment.file_id)return attachment.url?<a href={attachment.url} target="_blank" rel="noopener noreferrer">{label}</a>:null;
  async function open() {
    setBusy(true);setError('');
    try {setPreview(file??await (await catalogueFile(db,attachment.file_id!)).blob());}
    catch(failure){setError(failure instanceof Error?failure.message:'Unable to open the attachment.');}
    finally{setBusy(false);}
  }
  return <><button className="link avi-with-icon" type="button" onClick={()=>void open()} disabled={busy}><AviIcon name="receipt"/>
    {busy?'Opening…':label}</button>{error&&<small className="error" role="alert">{error}</small>}
    {preview&&<LeadDialog className="tender-preview-dialog" title={file?.name??attachment.file_name??label} onClose={()=>setPreview(undefined)}>
      <Suspense fallback={<p role="status">Loading PDF…</p>}><PdfPreview file={preview}/></Suspense>
      <button type="button" className="secondary" onClick={()=>void preview.arrayBuffer().then(bytes=>
        downloadFile(new Uint8Array(bytes),'application/pdf',file?.name??attachment.file_name??'attachment.pdf'))}>Download PDF</button>
    </LeadDialog>}</>;
}

export function CatalogueImageDownload({db,attachment}:{db:CatalogueDb;attachment:ProductAttachment}) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  if(!attachment.file_id)return attachment.url?<a href={attachment.url} target="_blank" rel="noopener noreferrer">Open original</a>:null;
  async function download() {
    setBusy(true);setError('');
    try {
      const blob=await (await catalogueFile(db,attachment.file_id!)).blob();
      const url=URL.createObjectURL(blob);
      const link=window.document.createElement('a');link.href=url;link.download=attachment.file_name??'product-image';link.click();
      window.setTimeout(()=>URL.revokeObjectURL(url),30_000);
    }catch(failure){setError(failure instanceof Error?failure.message:'Unable to download photo.');}
    finally{setBusy(false);}
  }
  return <><button className="secondary" type="button" disabled={busy} onClick={()=>void download()}>{busy?'Downloading…':'Download photo'}</button>
    {error&&<small className="error" role="alert">{error}</small>}</>;
}
