import {useEffect,useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {Database} from '../../../packages/domain/database.types';
import type {Draft,ExpenseClient} from './Expenses';
import {attachmentMime} from '../../../supabase/functions/_shared/attachment-formats.js';

type State='pending'|'uploading'|'failed'|'conflict';
type Item={scope:string;key:string;fileKey:string;editKey:string;created:number;schema:1;operation:'log_expense';baseVersion:null;
  state:State;draft:Partial<Draft>;file?:File};

async function transaction<T>(run:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open('avi-expense-outbox',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('drafts',{keyPath:'key'}).createIndex('scope','scope');
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>resolve(request.result);
  });
  try{
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction('drafts','readwrite');
      const request=run(tx.objectStore('drafts'));
      tx.oncomplete=()=>resolve(request.result);
      tx.onabort=()=>reject(tx.error);
    });
  }finally{db.close();}
}
const read=(scope:string):Promise<Item[]>=>transaction(store=>store.index('scope').getAll(scope));
export async function clearExpenseQueue(allowed:string[]=[]){
  await transaction(store=>{
    const request=store.openCursor();
    request.onsuccess=()=>{
      const cursor=request.result;
      if(cursor){if(!allowed.includes(cursor.value.scope))cursor.delete();cursor.continue();}
    };
    return request;
  }).catch(()=>{});
}
export async function confirmDraftRemoval(){
  const count=await transaction(store=>store.count()).catch(()=>0);
  return !count||window.confirm('Discard '+count+' unsynced expense draft(s) and receipts? Cancel to sync or export from Daily first.');
}
export async function enqueueExpense(scope:string,draft:Partial<Draft>,file?:File,key=crypto.randomUUID() as string){
  const item:Item={scope,key,fileKey:crypto.randomUUID(),editKey:crypto.randomUUID(),schema:1,created:Date.now(),
    operation:'log_expense',baseVersion:null,state:'pending',draft,file};
  await transaction(store=>store.add(item));
  window.dispatchEvent(new Event('expense-queued'));
}

async function upload(db:ExpenseClient,org:string,item:Item){
  const run=async(action:string,key:string,data:Partial<Draft>&{record?:string;revision?:number})=>{
    const result=await db.rpc('run_expense_command',{p_org:org,p_action:action,p_key:key,p_payload:{...data,expected_member:item.scope.split('/')[1]}});
    if(result.error)throw result.error;
    if(!result.data?.id)throw Error('No draft confirmation');
    return result.data;
  };
  const parent=await run('log_expense',item.key,item.draft);
  if(!item.file)return;
  const file=item.file;
  const stage=await db.rpc('reserve_file_stage',{p_org:org,p_parent:parent.id!,p_key:item.fileKey,
    p_name:file.name,p_purpose:'receipt',p_mime:attachmentMime(file.name)!,p_size:file.size});
  if(stage.error||!stage.data)throw stage.error;
  const response=await expenseFileRequest(db,stage.data,'POST',file);
  if((await response.json()).status!=='available')throw Error('Receipt pending');
  await run('edit',item.editKey,{...item.draft,record:parent.id,revision:parent.revision,
    lines:[{...item.draft.lines![0],receipt_id:stage.data}]});
}

export function useExpenseQueue(db:SupabaseClient<Database>,organization:string,membership:string){
  const scope=organization+'/'+membership;
  const [items,setItems]=useState<Item[]>([]);
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    let stopped=false,running=false,repeat=false;
    const show=async()=>{
      const rows=await read(scope);
      if(!stopped)setItems(rows);
      return rows;
    };
    const drain=async()=>{
      const rows=await show();
      let changed=false;
      for(const item of rows.sort((a,b)=>a.created-b.created)){
        if(stopped||!navigator.onLine)break;
        if(item.state==='conflict')continue;
        const state=async(next:State)=>{
          if(stopped)return;
          const exists=await transaction(store=>{
            const request=store.get(item.key);
            request.onsuccess=()=>{if(request.result)store.put({...item,state:next});};
            return request;
          });
          if(!stopped)setItems(previous=>previous.map(row=>row.key===item.key?{...row,state:next}:row));
          return !!exists;
        };
        if(!await state('uploading'))continue;
        try{
          if(stopped)break;
          await upload(db as ExpenseClient,organization,item);
          await transaction(store=>store.delete(item.key));
          changed=true;
          if(!stopped)setItems(previous=>previous.filter(row=>row.key!==item.key));
        }catch(error){
          const code=(error as {code?:string}|null)?.code;
          await state(code==='40001'||code==='PT409'?'conflict':'failed');
          if(code==='42501'||!navigator.onLine)break;
        }
      }
      if(changed&&!stopped)setRevision(value=>value+1);
    };
    const sync=async()=>{
      if(running){repeat=true;return;}
      running=true;
      try{
        if(navigator.locks)await navigator.locks.request('avi-expense-'+scope,drain);
        else await drain();
      }catch{/* Browser storage unavailable. Saving explicitly reports this condition. */}
      finally{running=false;if(repeat&&!stopped){repeat=false;void sync();}}
    };
    void sync();
    const timer=setInterval(sync,60000);
    window.addEventListener('online',sync);
    window.addEventListener('expense-queued',sync);
    return ()=>{stopped=true;clearInterval(timer);window.removeEventListener('online',sync);window.removeEventListener('expense-queued',sync);};
  },[db,organization,scope]);
  return {items:items.filter(item=>item.scope===scope),revision,scope};
}

export async function expenseFileRequest(db:SupabaseClient<Database>,stage:string,method:'GET'|'POST',file?:File) {
  const {data}=await db.auth.getSession();
  if(!data.session)throw new Error('Sign in again before accessing attachments.');
  const endpoint=new URL('/functions/v1/private-files',import.meta.env.VITE_SUPABASE_URL);
  endpoint.searchParams.set('stage',stage);
  const response=await fetch(endpoint,{method,credentials:'omit',headers:{
    authorization:'Bearer '+data.session.access_token,apikey:import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    ...(file?{'content-type':attachmentMime(file.name)!}:{}),
  },body:file});
  if(!response.ok)throw new Error(response.status===409?'Select the original file for this attachment.':
    'The file service is unavailable or this attachment is outside your access.');
  return response;
}

