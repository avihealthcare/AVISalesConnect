import {useEffect,useState} from 'react';
import {dateTime,type FieldDb} from './fieldModel';

type Position={id:string;name:string;planned_at:string;lat:number;lon:number;hospital_lat:string|null;hospital_lon:string|null};
export function VisitMap({db,org,day,member}:{db:FieldDb;org:string;day:string;member?:string}) {
  const [records,setRecords]=useState<Position[]>();
  const [error,setError]=useState(false);
  const [selected,setSelected]=useState('');
  const [zoom,setZoom]=useState(1);
  const [streets,setStreets]=useState(false);
  useEffect(()=>{
    let active=true;
    setRecords(undefined);setError(false);setSelected('');setZoom(1);setStreets(false);
    void db.rpc('field_review_map',{p_org:org,p_day:day,...(member?{p_member:member}:{})}).then(result=>{
      if(!active)return;
      setError(Boolean(result.error));
      if(!result.error)setRecords(result.data as unknown as Position[]);
    });
    return ()=>{active=false;};
  },[db,org,day,member]);
  if(error)return <p role="alert" className="error">Visit locations could not be loaded.</p>;
  if(!records)return <p role="status">Loading visit locations…</p>;
  if(!records.length)return <p className="field-empty">No retained GPS check-ins for this date.</p>;
  const record=records.find(row=>row.id===selected)??records[0];
  const hospital=record.hospital_lat!==null&&record.hospital_lon!==null
    ? {lat:Number(record.hospital_lat),lon:Number(record.hospital_lon)} : undefined;
  const validHospital=hospital&&Number.isFinite(hospital.lat)&&Number.isFinite(hospital.lon)&&
    Math.abs(hospital.lat)<=90&&Math.abs(hospital.lon)<=180?hospital:undefined;
  const lat=Number(record.lat),lon=Number(record.lon);
  const midLat=(lat+(validHospital?.lat??lat))/2, midLon=(lon+(validHospital?.lon??lon))/2;
  const longitudinalScale=Math.max(.1,Math.cos(midLat*Math.PI/180));
  const spread=Math.max(.001,Math.abs(lat-midLat),Math.abs(lon-midLon)*longitudinalScale);
  // The tile window is centred on the registered hospital. Employee points never affect tile requests.
  const tileZoom=zoom>1.5?17:zoom<.75?14:16;
  const tileCount=2**tileZoom;
  const tilePoint=(y:number,x:number)=>{
    const angle=Math.min(85.0511,Math.max(-85.0511,y))*Math.PI/180;
    return [(x+180)/360*tileCount,(1-Math.asinh(Math.tan(angle))/Math.PI)/2*tileCount];
  };
  const streetCenter=streets&&validHospital?tilePoint(validHospital.lat,validHospital.lon):undefined;
  const point=(y:number,x:number)=>{
    if(streetCenter){
      const [tileX,tileY]=tilePoint(y,x);
      return [300+(tileX-streetCenter[0])*256,135+(tileY-streetCenter[1])*256];
    }
    return [300+(x-midLon)*longitudinalScale*100/spread*zoom,135-(y-midLat)*100/spread*zoom];
  };
  const tiles=streetCenter?[-1,0,1].flatMap(dx=>[-1,0,1].map(dy=>[Math.floor(streetCenter[0])+dx,Math.floor(streetCenter[1])+dy])
    .filter(([x,y])=>x>=0&&y>=0&&x<tileCount&&y<tileCount)):[];
  const [px,py]=point(lat,lon);
  const [hx,hy]=validHospital?point(validHospital.lat,validHospital.lon):[px,py];
  return <section className="avi-visit-map" aria-label="Visit location map">
    <div className="lead-actions">
      <label>Check-in<select value={record.id} onChange={event=>{setSelected(event.target.value);setZoom(1);}}>
        {records.map(row=><option key={row.id} value={row.id}>{row.name} · {dateTime(row.planned_at)}</option>)}
      </select></label>
      <button type="button" className="secondary" aria-label="Zoom in" onClick={()=>setZoom(value=>Math.min(4,value+0.25))}>+</button>
      <button type="button" className="secondary" aria-label="Zoom out" onClick={()=>setZoom(value=>Math.max(.25,value-0.25))}>−</button>
      <button type="button" className="secondary" onClick={()=>{setZoom(1);setStreets(false);}}>Fit pins</button>
      {validHospital&&<button type="button" className="secondary" aria-pressed={streets} onClick={()=>{setZoom(1);setStreets(value=>!value);}}>Street map</button>}
    </div>
    <svg viewBox="0 0 600 270" role="img" aria-label={'Check-in and registered hospital positions for '+record.name}>
      <path className="grid" d="M0 45h600M0 90h600M0 135h600M0 180h600M0 225h600M100 0v270M200 0v270M300 0v270M400 0v270M500 0v270"/>
      {streetCenter&&tiles.map(([x,y])=><image key={x+':'+y} href={`https://tile.openstreetmap.org/${tileZoom}/${x}/${y}.png`}
        x={300+(x-streetCenter[0])*256} y={135+(y-streetCenter[1])*256} width={256} height={256}/>)}
      {validHospital&&<><path className="grid" d={`M${px} ${py}L${hx} ${hy}`}/><circle cx={hx} cy={hy} r="11" fill="#bd7417"/></>}
      <circle cx={px} cy={py} r={validHospital&&px===hx&&py===hy?6:8} fill="#0a6fb6"/>
      <text x="555" y="30" fill="currentColor">N ↑</text>
    </svg>
    {streetCenter&&<p className="muted"><a className="link" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>
      {(px<0||px>600||py<0||py>270)&&<> · Check-in lies outside this street view. Zoom out or turn off Street map to compare both pins.</>}</p>}
    <p><span className="check-in-key">●</span> Employee check-in {validHospital&&<> <span className="hospital-key">●</span> Registered hospital</>}</p>
    {validHospital?<a className="link" target="_blank" rel="noopener noreferrer"
      href={`https://www.openstreetmap.org/?mlat=${validHospital.lat}&mlon=${validHospital.lon}#map=16/${validHospital.lat}/${validHospital.lon}`}>Open hospital on OpenStreetMap</a>:
      <p className="muted">This hospital has no registered coordinates.</p>}
  </section>;
}
