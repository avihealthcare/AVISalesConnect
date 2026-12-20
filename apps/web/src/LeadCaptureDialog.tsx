import { useEffect, useRef, useState } from 'react';
import { decodeCaptureImage } from './captureImage';
import { LeadDialog } from './LeadEditor';
import { readLeadPayload, readPhoneContact, type PhoneContact } from './leadCapture';
import { cardAccept, cardFileLimit, type CardFields } from './visitingCardModel';

export {captureActions,type LeadCaptureAction} from './leadCaptureOptions';

type Props = { close: () => void; review: (fields: CardFields, message: string) => void };
type Detector = { detect(source: HTMLCanvasElement): Promise<{ rawValue: string }[]> };
type DetectorConstructor = { new(options: { formats: string[] }): Detector };
type ContactPicker = {
  select(properties: string[], options: { multiple: boolean }): Promise<PhoneContact[]>;
  getProperties?(): Promise<string[]>;
};
const contactProperties = ['name', 'tel', 'email', 'address'];

export function QRScanner({ close, review }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const reader = useRef<Promise<(source: CanvasImageSource, width: number, height: number) => Promise<string | undefined>> | undefined>(undefined);
  const onResult = useRef(review);
  onResult.current = review;
  const closed = useRef(false);
  const [camera, setCamera] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    closed.current = false;
    return () => { closed.current = true; };
  }, []);

  function read() {
    reader.current ??= (async () => {
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Image decoding is unavailable.');
      const BarcodeDetector = (window as Window & { BarcodeDetector?: DetectorConstructor }).BarcodeDetector;
      let detector: Detector | undefined;
      try { if (BarcodeDetector) detector = new BarcodeDetector({ formats: ['qr_code'] }); } catch { /* Use jsQR. */ }
      const { default: jsQR } = await import('jsqr');
      return async (source: CanvasImageSource, width: number, height: number) => {
        const scale = Math.min(1, 1500 / Math.max(width, height));
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        context.drawImage(source, 0, 0, canvas.width, canvas.height);
        if (detector) {
          try {
            const result = await detector.detect(canvas);
            if (result[0]?.rawValue) return result[0].rawValue;
          } catch { detector = undefined; }
        }
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
        return jsQR(pixels.data, pixels.width, pixels.height)?.data;
      };
    })();
    return reader.current;
  }

  function parsed(payload: string) {
    const fields = readLeadPayload(payload);
    const descriptions: [keyof CardFields, string][] = [
      ['customer','organisation'], ['contact','contact name'], ['designation','designation'],
      ['mobile','phone'], ['email','email'], ['city','city'], ['state','state'],
      ['hospital_address','address'], ['website','website'],
    ];
    const found = descriptions.filter(([field]) => fields[field]?.value).map(([, name]) => name);
    onResult.current(fields, found.length ? `QR code scanned. Review the ${found.join(', ')}.`
      : 'QR code scanned. No contact fields were found. Enter the lead details below.');
  }

  useEffect(() => {
    if (!camera) return;
    let active = true;
    let stream: MediaStream | undefined;
    let timer: number | undefined;
    const view = video.current!;
    function stop() {
      active = false;
      window.clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
      view.srcObject = null;
    }
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
        if (!active) { stop(); return; }
        view.srcObject = stream;
        await view.play();
        const decode = await read();
        if (!active) return;
        setCameraReady(true);
        const frame = async () => {
          if (!active) return;
          try {
            const payload = view.videoWidth ? await decode(view, view.videoWidth, view.videoHeight) : undefined;
            if (!active) return;
            if (payload) { stop(); parsed(payload); return; }
            timer = window.setTimeout(() => void frame(), 220);
          } catch {
            if (active) { stop(); setCamera(false); setError('Could not read the camera. Try uploading a QR image.'); }
          }
        };
        void frame();
      } catch {
        if (active) { stop(); setCamera(false); setError('Camera access is unavailable. Allow camera access or upload a QR image.'); }
      }
    }
    void start();
    return stop;
  }, [camera]);

  async function upload(file: File) {
    setCamera(false); setError('');
    if (file.size > cardFileLimit) { setError('Choose an image smaller than 10 MB.'); return; }
    setUploading(true);
    try {
      const image = await decodeCaptureImage(file);
      const decode = await read();
      const payload = await decode(image, image.width, image.height);
      if (closed.current) return;
      if (payload) parsed(payload);
      else setError('No QR code found. Choose a clear image with the full code visible.');
    } catch {
      if (!closed.current) setError('Could not read this image. Try a JPG or PNG.');
    } finally {
      if (!closed.current) setUploading(false);
    }
  }

  return <LeadDialog title="Scan QR Code" onClose={close}>
    <div className="lead-form lead-capture">
      {camera ? <><div className="lead-qr-view"><video ref={video} autoPlay playsInline muted aria-label="QR camera preview" /></div>
        <p role="status">{cameraReady ? 'Place the full QR code inside the frame.' : 'Starting camera…'}</p>
        <button className="secondary" type="button" onClick={() => setCamera(false)}>Stop camera</button></>
        : <button type="button" disabled={uploading} onClick={() => { setError(''); setCameraReady(false); setCamera(true); }}>Open camera</button>}
      <label>Upload QR image<input type="file" accept={cardAccept} disabled={uploading} onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void upload(file);
      }} /></label>
      {uploading && <p role="status">Reading QR image…</p>}
      {error && <p role="alert" className="error">{error}</p>}
    </div>
  </LeadDialog>;
}

export function PhoneContacts({ close, review }: Props) {
  const picker = (navigator as Navigator & { contacts?: ContactPicker }).contacts;
  const [properties, setProperties] = useState(contactProperties);
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    if (picker?.getProperties) void picker.getProperties().then(supported => {
      if (mounted.current) setProperties(contactProperties.filter(property => supported.includes(property)));
    }).catch(() => undefined);
    return () => { mounted.current = false; };
  }, [picker]);
  const hint = 'Review the contact details, then choose or enter the hospital and add any equipment interest.';
  function parse(text: string, vcard = false) {
    const fields = readLeadPayload(text);
    if ((vcard && !/^\s*(?:\uFEFF)?BEGIN:VCARD\b/i.test(text)) || !Object.keys(fields).length) {
      setError('No contact details found. Use a .vcf contact card or paste labeled details.'); return;
    }
    review(fields, hint);
  }
  async function choose() {
    if (!picker?.select || busy) return;
    setBusy(true); setError('');
    try {
      const [contact] = await picker.select(properties, { multiple: false });
      if (!mounted.current || !contact) return;
      const fields = readPhoneContact(contact);
      if (Object.keys(fields).length) review(fields, hint);
      else setError('The contact shared no usable details. Choose another contact or enter the details below.');
    } catch (failure) {
      if (mounted.current && !(failure instanceof DOMException && failure.name === 'AbortError')) {
        setError('Phone contacts could not open. Upload a contact card or enter the details below.');
      }
    } finally { if (mounted.current) setBusy(false); }
  }
  return <LeadDialog title="Import from Phone Contacts" onClose={close}>
    <div className="lead-form lead-capture">
      {picker?.select && properties.length > 0
        ? <button type="button" disabled={busy} onClick={() => void choose()}>Choose a phone contact</button>
        : <p className="muted">This browser cannot open the phone contact picker. Copy a contact from Contacts and paste below, or share a contact card.</p>}
      {navigator.clipboard?.readText&&<button type="button" className="secondary" disabled={busy} onClick={async()=>{
        setError('');setBusy(true);
        try{
          const text=await navigator.clipboard.readText();
          if(mounted.current)parse(text.slice(0,8000));
        }catch{setError('Clipboard unavailable. Paste contact details below.');}
        finally{if(mounted.current)setBusy(false);}
      }}>Paste copied contact</button>}
      <details open={!picker?.select}><summary>Other ways to add a contact</summary>
      <label>Upload Contact Card (.vcf)<input type="file" accept=".vcf,text/vcard,text/x-vcard" disabled={busy}
        onChange={async event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          setError('');
          if (file.size > 256 * 1024) { setError('Choose a contact card smaller than 256 KB.'); return; }
          setBusy(true);
          try { const content = await file.text(); if (mounted.current) parse(content, true); }
          catch { if (mounted.current) setError('The contact card could not be read.'); }
          finally { if (mounted.current) setBusy(false); }
        }} /></label>
      <label>Quick Paste<textarea rows={4} maxLength={8000} value={paste} onChange={event => setPaste(event.target.value)}
        placeholder={'Name: …\nPhone: …\nEmail: …'} /></label>
      <div className="lead-form-actions">
        <button type="button" className="secondary" disabled={busy} onClick={() => review({}, hint)}>Manual Lead Entry</button>
        <button type="button" disabled={busy || !paste.trim()} onClick={() => parse(paste)}>Review pasted details</button>
      </div></details>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  </LeadDialog>;
}
