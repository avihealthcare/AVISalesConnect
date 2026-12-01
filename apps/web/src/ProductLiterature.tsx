import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../../../packages/domain/database.types';

interface Literature { product_name:string; document_name:string; url:string; expires_at:string }

export function ProductLiterature({db,token}:{db:SupabaseClient<Database>;token:string}) {
  const [result,setResult]=useState<Literature|null>();
  useEffect(()=>{
    let active=true;
    void db.rpc('redeem_product_literature',{p_token:token}).then(response=>{
      if(active)setResult(response.error?null:response.data as unknown as Literature|null);
    });
    return ()=>{active=false;};
  },[db,token]);
  return <main className="layout"><section className="card" aria-labelledby="literature-title">
    <p className="eyebrow">AVI Healthcare Pvt. Ltd.</p>
    <h1 id="literature-title">{result?.product_name??'Product literature'}</h1>
    {result===undefined?<p role="status">Checking the share link…</p>:result?<>
      <p>{result.document_name}</p><a className="link" href={result.url} target="_blank" rel="noopener noreferrer">Open approved document</a>
    </>:<p role="status">This literature link is unavailable or has expired.</p>}
  </section></main>;
}
