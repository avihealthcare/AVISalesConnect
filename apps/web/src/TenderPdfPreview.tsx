import {useEffect,useRef,useState} from 'react';

export function TenderPdfPreview({file}:{file:Blob}) {
  const canvas=useRef<HTMLCanvasElement>(null);
  const [page,setPage]=useState(1);
  const [count,setCount]=useState(0);
  const [zoom,setZoom]=useState(1);
  const [error,setError]=useState(false);
  useEffect(()=>{
    let current=true;
    let destroy:(()=>void)|undefined;
    void (async()=>{
      try {
        const [pdfjs,worker,data]=await Promise.all([
          import('pdfjs-dist/legacy/build/pdf.mjs'),
          import('pdfjs-dist/legacy/build/pdf.worker.mjs?url'),
          file.arrayBuffer(),
        ]);
        if(!current)return;
        pdfjs.GlobalWorkerOptions.workerSrc=worker.default;
        const loading=pdfjs.getDocument({data:new Uint8Array(data),enableXfa:false,
          useWasm:false,stopAtErrors:true,maxImageSize:20_000_000});
        destroy=()=>{void loading.destroy().catch(()=>{});};
        const pdf=await loading.promise;
        if(!current||!canvas.current)return;
        setCount(pdf.numPages);
        const pdfPage=await pdf.getPage(page);
        if(!current||!canvas.current)return;
        const viewport=pdfPage.getViewport({scale:zoom});
        const output=canvas.current;
        output.width=Math.ceil(viewport.width);output.height=Math.ceil(viewport.height);
        await pdfPage.render({canvas:output,viewport}).promise;
      }catch{if(current)setError(true);}
    })();
    return ()=>{current=false;destroy?.();};
  },[file,page,zoom]);
  return <>
    {error?<p role="alert">This PDF could not be previewed. Download the attachment to read it.</p>:<>
      <div className="lead-actions tender-preview-tools">
        <button type="button" className="secondary" disabled={page<=1||!count} onClick={()=>setPage(value=>value-1)}>Previous page</button>
        <span aria-live="polite">{count?page+' of '+count:'Loading PDF…'}</span>
        <button type="button" className="secondary" disabled={page>=count} onClick={()=>setPage(value=>value+1)}>Next page</button>
        <button type="button" className="secondary" disabled={zoom>=2} onClick={()=>setZoom(value=>value+.25)}>Zoom in</button>
        <button type="button" className="secondary" disabled={zoom<=.75} onClick={()=>setZoom(value=>value-.25)}>Zoom out</button>
      </div>
      <div className="tender-preview"><canvas ref={canvas} aria-label={'PDF page '+page}/></div>
    </>}
  </>;
}
