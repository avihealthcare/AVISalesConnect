import { useEffect, useRef, useState } from 'react';
import { AviIcon } from './AviIcon';
import { Avatar } from './FieldControls';
import type { FieldEdit } from './FieldEntryEditor';
import { useLocationCapture } from './LocationCapture';
import { addDays, dateTime, gpsCondition, indiaDay, interval, saveField, timeOnly, type AttendanceStaff,
  type Entry, type FieldDb, type FieldSnapshot } from './fieldModel';
import { formatCoordinates, googleMapsLocation, toGps, type LocationResult } from './lib/geolocation';

export const attendanceTabs = { own: 'Attendance Log', team: 'Team Attendance Log', calendar: 'Monthly Calendar', corrections: 'Corrections' };
const monthLabel = new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric',timeZone:'UTC'});
const fullDay = new Intl.DateTimeFormat('en-GB',{weekday:'short',day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const modes = [['Field Work','Field Work','pin'],['Office','Office / Vasai Plant','building'],['Work From Home','WFH','home']] as const;
const weekday = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
const pageSize = 6;
const modeName = (value?: string) => modes.find(([code])=>code===value)?.[1] ?? value ?? '—';
const istTime = (value?: string|null) => value ? timeOnly(value).toUpperCase()+' IST' : '—';
const duration = (start: string|null, end: string|null, now: number) => {
  if (!start) return '—';
  const [hours,minutes] = interval(start,end ? Date.parse(end) : now).split(':');
  return hours+'h '+minutes+'m';
};
const evidenceStatus = (row: Entry) => {
  const evidence = [row.details.start_evidence,row.details.end_evidence].filter(item=>item!=null);
  if (evidence.some(item=>item.verdict==='Location Exception')) return { label:'Location Exception', tone:'warning' };
  const accuracies = evidence.flatMap(item=>item.accuracy_meters!=null&&item.verdict==='GPS captured' ? [item.accuracy_meters] : []);
  return accuracies.length && accuracies.length===evidence.length
    ? { label:`Verified (±${Math.round(Math.max(...accuracies))}m)`, tone:'success' }
    : { label:'No GPS evidence',tone:'neutral' };
};

function Badge({ children, tone='neutral' }: { children: React.ReactNode; tone?:string }) {
  return <span className="attendance-badge" data-tone={tone}>{children}</span>;
}
function Pill({children,active,onClick}:{children:React.ReactNode;active:boolean;onClick:()=>void}) {
  return <button className="secondary attendance-pill" type="button" aria-pressed={active} onClick={onClick}>{children}</button>;
}
function Workday({db,org,data,today,now,reload}:{db:FieldDb;org:string;data:FieldSnapshot;today:string;now:number;reload:()=>void}) {
  const [mode,setMode]=useState<string>('Field Work');
  const [exception,setException]=useState(false);
  const [reason,setReason]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const pending=useRef(false);
  const retry=useRef<{key:string;action:string;body:Parameters<typeof saveField>[5]}|null>(null);
  const own=data.rows.filter(row=>row.owner_id===data.actor);
  const active=own.find(row=>row.status==='Open');
  const todayRow=own.find(row=>row.planned_at&&indiaDay(row.planned_at)===today);
  const canPunch=active?data.can_update:!todayRow&&data.can_create;
  const {result,capturing,capture}=useLocationCapture(Boolean(canPunch));
  const position=result?.permission==='granted'?result.fix:undefined;
  const fix=position&&now-Date.parse(position.timestamp)<180_000?position:undefined;
  const guidance=result&&result.permission!=='granted'?result.message:
    fix&&fix.accuracy>100?'GPS accuracy is too low for verification. Refresh GPS or log an exception.':'';
  const selectedMode=active?.details.work_mode??todayRow?.details.work_mode??mode;

  async function punch() {
    if(pending.current||!canPunch||exception&&reason.trim().length<3)return;
    const action=active?'finish':'start';
    pending.current=true;
    setBusy(true);
    setError('');
    try {
      let request=retry.current;
      if(request?.action!==action) {
        let next:LocationResult|undefined=result;
        if(!exception)next=await capture();
        if(!next&&!exception)return;
        const point=toGps(next?.permission==='granted'?next.fix:undefined);
        if(!exception&&gpsCondition(point,false,undefined,data.radius)!=='GPS captured'){
          setError(next?.permission==='granted'?'GPS accuracy is too low. Try again or log a location exception.':next?.message??'');
          return;
        }
        const body={id:active?.id??null,version:active?.version??null,work_mode:selectedMode,
          gps:point??null,permission:next?.permission??'skipped',exception:exception?reason.trim():null};
        request={key:crypto.randomUUID(),action,body};
        retry.current=request;
      }
      const saved=await saveField(db,org,'attendance_session',request.action,request.key,request.body);
      if(saved.error){
        setError(saved.error.message);
        if(saved.error.code!=='')retry.current=null;
        if(saved.error.code==='PT409')reload();
        return;
      }
      retry.current=null;
      setException(false);setReason('');reload();
    } catch { setError('The workday update could not be confirmed. Retry to check the same update.'); }
    finally { pending.current=false;setBusy(false); }
  }
  return <section className="avi-data-card attendance-hero" aria-label="Today’s attendance">
    <div className="attendance-status"><Badge tone={active?'success':todayRow?'info':'neutral'}>
      {active?<><i className="attendance-live"/>Active · {modeName(selectedMode)}</>:todayRow?'✓ Workday Completed':'● Ready to Begin'}
    </Badge></div>
    <div className="attendance-clock"><small>{active?'Current shift timer':todayRow?'Recorded shift':'Shift timer'}</small>
      <strong aria-label="Elapsed working time">{interval(active?.planned_at??todayRow?.planned_at??null,
        active||!todayRow?.ended_at?now:Date.parse(todayRow.ended_at))}</strong></div>
    <div className="attendance-modes" role="group" aria-label="Work mode">
      {modes.map(([value,label,icon])=><button className="secondary attendance-pill" key={value} type="button" aria-pressed={selectedMode===value}
        aria-label={label} disabled={Boolean(active||todayRow)||busy} onClick={()=>{retry.current=null;setMode(value);}}>
        <AviIcon name={icon}/>{value==='Office'?<><span className="attendance-mode-full">{label}</span><span className="attendance-mode-short">Office / Plant</span></>:label}
      </button>)}
    </div>
    {canPunch&&<>
      <div className="attendance-telemetry" data-tone={fix&&fix.accuracy<=100?'success':guidance?'warning':'neutral'}>
        <div role="status"><AviIcon name="satellite" size={18}/><span>{capturing?'Acquiring GPS…':fix?
          <><strong>{fix.accuracy<=100?'GPS Ready':'GPS reading'} · ±{Math.round(fix.accuracy)}m</strong>
            <small>{formatCoordinates(fix.latitude,fix.longitude)}</small></>:guidance?'Location needs attention':'GPS required for this punch'}</span></div>
        {fix&&<a href={fix.googleMapsUrl} target="_blank" rel="noopener noreferrer">View Map ↗</a>}
        <button className="secondary" type="button" disabled={busy||capturing} onClick={()=>void capture()}>Refresh GPS</button>
      </div>
      {guidance&&<p className="attendance-guidance">{guidance}</p>}
      <label className="lead-check attendance-exception"><input type="checkbox" checked={exception} disabled={busy}
        onChange={event=>{setException(event.target.checked);retry.current=null;}}/>Log Location Exception</label>
      {exception&&<label className="attendance-reason">Location exception reason<input minLength={3} maxLength={500} value={reason} disabled={busy}
        onChange={event=>{setReason(event.target.value);retry.current=null;}} placeholder="e.g., No indoor location signal"/></label>}
      <button className="attendance-punch" data-stop={Boolean(active)} type="button" disabled={busy||exception&&reason.trim().length<3}
        onClick={()=>void punch()}>{busy?'Saving workday…':active?'■ Stop Workday':'▶ Start Workday'}</button>
    </>}
    {error&&<p className="error" role="alert">{error}</p>}
  </section>;
}

type Point={event:'start'|'end';latitude:number;longitude:number};
type Points = {start?:Point;end?:Point};
async function loadPoints(db:FieldDb,org:string,record:string,signal?:AbortSignal):Promise<Points> {
  const request=db.rpc('field_record_gps',{p_org:org,p_record:record});
  const result=await (signal?request.abortSignal(signal):request);
  if(result.error) throw result.error;
  const points=result.data as unknown as Point[];
  return {start:points.find(point=>point.event==='start'),end:points.find(point=>point.event==='end')};
}
function GpsMapLink({point,label}:{point?:Point;label:string}) {
  return point&&<a className="attendance-map-link" href={googleMapsLocation(point.latitude,point.longitude)} target="_blank"
    rel="noopener noreferrer" aria-label={label}>{formatCoordinates(point.latitude,point.longitude)} ↗</a>;
}
function AttendanceRow({db,org,row,person,now}:{db:FieldDb;org:string;row:Entry;person?:AttendanceStaff;now:number}) {
  const points=useAttendancePoints(db,org,row);
  const name=person?.name??row.owner_name??'Staff member';
  const status=evidenceStatus(row);
  const {start,end}=points.value??{};
  const route=start&&end?`https://www.google.com/maps/dir/${start.latitude},${start.longitude}/${end.latitude},${end.longitude}`:
    start||end?googleMapsLocation((start??end)!.latitude,(start??end)!.longitude):undefined;
  return <tr>
    <td><div className="attendance-person"><Avatar name={name}/><div><strong>{name}</strong>
      <small>{[person?.territory,person?.designation].filter(Boolean).join(' · ')}</small></div></div></td>
    <td><Badge tone={row.details.work_mode==='Office'?'success':'info'}>{modeName(row.details.work_mode)}</Badge></td>
    <td><strong>{istTime(row.planned_at)}</strong><GpsMapLink point={start} label="Start Workday on Google Maps"/></td>
    <td>{row.status==='Open'?<Badge tone="success"><i className="attendance-live"/>Active (Ongoing)</Badge>:<strong>{istTime(row.ended_at)}</strong>}
      <GpsMapLink point={end} label="Stop Workday on Google Maps"/></td>
    <td><strong className="attendance-duration">{duration(row.planned_at,row.ended_at,now)}</strong></td>
    <td><Badge tone={status.tone}>{status.label}</Badge></td>
    <td>{route?<a className="attendance-route" target="_blank" rel="noopener noreferrer" href={route}>View on Map ↗</a>:
      points.error?<button type="button" className="link" onClick={()=>void points.retry()}>Retry GPS log</button>:'—'}</td>
  </tr>;
}

function useAttendancePoints(db:FieldDb,org:string,row?:Entry) {
  const [read,setRead]=useState<{key:string;value?:Points;error?:boolean}>();
  const [attempt,retry]=useState(0);
  const id=row?.id;
  const key=org+id+row?.version;
  const hasEvidence=Boolean(row?.details.start_evidence?.accuracy_meters!=null||row?.details.end_evidence?.accuracy_meters!=null);
  useEffect(()=>{
    if(!id||!hasEvidence)return;
    const controller=new AbortController();
    void loadPoints(db,org,id,controller.signal).then(value=>{
      if(!controller.signal.aborted)setRead({key,value});
    },()=>{if(!controller.signal.aborted)setRead({key,error:true});});
    return ()=>controller.abort();
  },[db,org,id,key,hasEvidence,attempt]);
  return {...(read?.key===key?read:undefined),retry:()=>retry(value=>value+1)};
}

function PersonalLogRow({db,org,item,now,today}:{db:FieldDb;org:string;item:Day;now:number;today:string}) {
  const row=item.punch;
  const points=useAttendancePoints(db,org,row);
  const active=row?.status==='Open';
  const start=item.amendment?.start_at??row?.planned_at;
  const end=item.amendment?.end_at??row?.ended_at;
  return <li className="attendance-log-row">
    <div><h3>{item.date===today?'Today · ':item.date===addDays(today,-1)?'Yesterday · ':''}{fullDay.format(new Date(item.date+'T00:00:00Z'))}</h3>
      <div className="attendance-log-badges"><Badge tone={active?'success':undefined}>{active?'Active':item.status}</Badge>
        {item.mode&&<Badge tone="info">{modeName(item.mode)}</Badge>}</div></div>
    <div className="attendance-log-times">
      <span>Start · <strong>{istTime(start)}</strong><GpsMapLink point={points.value?.start} label="View start location on Google Maps"/></span>
      <span>Stop · <strong>{active?'In progress':istTime(end)}</strong><GpsMapLink point={points.value?.end} label="View stop location on Google Maps"/></span>
      {start&&(end||active)&&<strong className="attendance-duration">
        {duration(start,end??null,now)}</strong>}
    </div>
    {item.amendment&&<small>Approved correction</small>}
    {row&&row.details.overnight&&<small>Overnight workday</small>}
    {row&&evidenceStatus(row).tone==='warning'&&<Badge tone="warning">Location Exception</Badge>}
    {row&&['Pending Review','Rejected'].includes(row.status)&&<Badge tone="warning">{row.status}</Badge>}
    {points.error&&<button type="button" className="link" onClick={()=>void points.retry()}>Retry GPS log</button>}
  </li>;
}

type Day={date:string;punch?:Entry;mode?:string;status:string;amendment?:{requested_status:string|null;start_at:string|null;end_at:string|null}};
function csvCell(value: string|number|undefined) {
  const text=String(value??'');
  const safe=typeof value==='string'&&/^[\s]*[=+\-@]/.test(text)?"'"+text:text;
  return '"'+safe.replaceAll('"','""')+'"';
}

export function Attendance({db,org,data,view,day,today,setDay,setView,onEdit,now,isAdmin,canViewTeam,teamView,toggleTeam,reload,loading,error}:{
  db:FieldDb;org:string;data?:FieldSnapshot;view:string;day:string;today:string;setDay:(day:string)=>void;
  setView:(view:string)=>void;onEdit:(edit:FieldEdit)=>void;now:number;isAdmin:boolean;canViewTeam:boolean;teamView:boolean;
  toggleTeam:()=>void;reload:()=>void;loading:boolean;error:string;
}) {
  const [filter,setFilter]=useState('');
  const [search,setSearch]=useState('');
  const [page,setPage]=useState(1);
  const [historyLimit,showHistory]=useState(7);
  const [exporting,setExporting]=useState(false);
  const [exportError,setExportError]=useState('');
  const month=day.slice(0,7), first=month+'-01';
  const last=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).getUTCDate();
  const todayText=fullDay.format(new Date(today+'T00:00:00Z'));
  const allRows=data?.rows??[];
  const own=allRows.filter(row=>row.owner_id===data?.actor);
  const corrections=data?.corrections??[];
  const teamCorrections=corrections.filter(item=>item.member_id!==data?.actor);
  const personalCorrections=corrections.filter(item=>item.member_id===data?.actor);
  const pending=data?.attendance_pending_corrections??teamCorrections.filter(item=>item.status==='Pending').length;
  const amendments=new Map<string,NonNullable<Day['amendment']>>();
  for(const item of personalCorrections.filter(item=>item.status==='Approved')
    .sort((a,b)=>(b.decided_at??'').localeCompare(a.decided_at??''))){
    const prior=amendments.get(item.day);
    amendments.set(item.day,{requested_status:prior?.requested_status??item.requested_status,
      start_at:prior?.start_at??item.start_at,end_at:prior?.end_at??item.end_at});
  }
  const ownByDate=new Map(own.flatMap(row=>row.planned_at?[[indiaDay(row.planned_at),row] as const]:[]));
  const days=Array.from({length:last},(_,index):Day=>{
    const date=addDays(first,index);
    const punch=ownByDate.get(date);
    const amendment=amendments.get(date);
    const mode=punch?.details.work_mode;
    const status=amendment?.requested_status??(punch ? mode==='Work From Home'||mode==='On Tour'?mode:'Present':
      date<today&&Boolean(data?.attendance_since&&date>=data.attendance_since)&&![0,6].includes(new Date(date+'T00:00:00Z').getUTCDay())?'Absent':'—');
    return {date,punch,amendment,mode,status};
  });
  const teamDays=new Map<string,Set<string>>();
  if(teamView)for(const row of allRows){
    if(!row.planned_at)continue;
    const date=indiaDay(row.planned_at);
    const staff=teamDays.get(date)??new Set<string>();
    staff.add(row.owner_id);teamDays.set(date,staff);
  }
  const dailyRows=allRows.filter(row=>row.planned_at&&(indiaDay(row.planned_at)===day||
    indiaDay(row.planned_at)<day&&(row.ended_at?indiaDay(row.ended_at)>=day:row.status==='Open'&&day<=today)));
  const people=new Map((data?.attendance_staff??[]).map(person=>[person.id,person]));
  const onDuty=new Set(dailyRows.filter(row=>row.status==='Open').map(row=>row.owner_id)).size;
  const staffCount=data?.attendance_staff?.length??(data?data.team.length+1:0);
  const dailyModeCount=(value:string)=>new Set(dailyRows.filter(row=>row.details.work_mode===value).map(row=>row.owner_id)).size;
  const teamStats=[['Active on Duty',`${onDuty} / ${staffCount}`],['Field Work',dailyModeCount('Field Work')],
    ['Office / Vasai Plant',dailyModeCount('Office')],['Pending Corrections',pending]] as const;
  const personalStats=[['Present Days',days.filter(item=>['Present','Half Day'].includes(item.status)).length],
    ['Field Days',days.filter(item=>item.mode==='Field Work'&&['Present','Half Day'].includes(item.status)||item.status==='On Tour').length],
    ['WFH / Leaves',days.filter(item=>['Work From Home','Leave'].includes(item.status)).length]] as const;
  const query=search.trim().toLocaleLowerCase();
  const filtered=dailyRows.filter(row=>{
    const person=people.get(row.owner_id);
    return (!filter||row.details.work_mode===filter)&&
      [person?.name??row.owner_name,person?.territory,person?.designation].some(value=>value?.toLocaleLowerCase().includes(query));
  });
  const pages=Math.max(1,Math.ceil(filtered.length/pageSize)), currentPage=Math.min(page,pages);
  const pageStart=(currentPage-1)*pageSize;
  const visible=filtered.slice(pageStart,pageStart+pageSize);
  const log=days.filter(item=>item.punch||item.amendment||item.status==='Absent').reverse();
  const shownCorrections=teamView||data?.team.length?corrections:personalCorrections;
  const tabs=[teamView?attendanceTabs.team:attendanceTabs.own,attendanceTabs.calendar,attendanceTabs.corrections];
  const monthPicker=view!==attendanceTabs.team;

  async function exportCsv() {
    setExporting(true);setExportError('');
    try {
      const lines=[['Salesperson','Territory','Role','Work mode','Start date (IST)','Start time (IST)','Start latitude','Start longitude',
        'Start accuracy (m)','Stop date (IST)','Stop time (IST)','Stop latitude','Stop longitude','Stop accuracy (m)','Duration','GPS status','Record status']];
      for(let index=0;index<filtered.length;index+=10){
        const batch=await Promise.all(filtered.slice(index,index+10).map(async row=>{
          const person=people.get(row.owner_id);
          const {start,end}=await loadPoints(db,org,row.id);
          return [person?.name??row.owner_name??'',person?.territory??'',person?.designation??'',modeName(row.details.work_mode),
            row.planned_at?indiaDay(row.planned_at):'',istTime(row.planned_at),start?.latitude,start?.longitude,
            row.details.start_evidence?.accuracy_meters??undefined,row.ended_at?indiaDay(row.ended_at):'',istTime(row.ended_at),
            end?.latitude,end?.longitude,row.details.end_evidence?.accuracy_meters??undefined,duration(row.planned_at,row.ended_at,now),evidenceStatus(row).label,row.status]
            .map(csvCell);
        }));
        lines.push(...batch);
      }
      const url=URL.createObjectURL(new Blob(['\uFEFF',lines.map(line=>line.join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
      const anchor=document.createElement('a');anchor.href=url;anchor.download='attendance-'+day+'.csv';
      document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch { setExportError('The attendance export could not be generated. Try again.'); }
    finally { setExporting(false); }
  }

  return <div className="attendance-workspace" data-team={teamView}>
    <header className="attendance-heading">
      <div><h1>{teamView?'Attendance & Field Workforce Log':'Attendance'}</h1>
        <p>{teamView?'Real-time daily attendance, check-ins, geofencing, and shift corrections':todayText}</p></div>
      <div className="attendance-heading-actions">
        {teamView&&<><label><span className="avi-sr-only">Attendance date</span><input type="date" max={today} value={day} onChange={event=>{
          if(event.target.value){setDay(event.target.value);setPage(1);}
        }}/></label>
        <button className="secondary" type="button" onClick={()=>{setDay(today);setPage(1);}}>Today</button>
        {isAdmin&&<button className="secondary avi-with-icon" type="button" onClick={()=>void exportCsv()}
          disabled={exporting||loading||!filtered.length}><AviIcon name="download"/>{exporting?'Exporting…':'Export CSV'}</button>}</>}
        {canViewTeam&&<button className="secondary" type="button" onClick={toggleTeam}>{teamView?'My Workday':'Team Attendance'}</button>}
      </div>
    </header>
    {exportError&&<p className="error" role="alert">{exportError}</p>}
    {error&&<p role="alert" className="error">{error} <button className="link" onClick={reload}>Retry</button></p>}
    {!data&&!error&&<p role="status">Loading attendance…</p>}
    {data&&<>
      {!teamView&&<Workday {...{db,org,data,today,now,reload}}/>}
      <div className="attendance-kpis" aria-label="Attendance summary">
        {(teamView?teamStats:personalStats).map(([label,value],index)=><div className="avi-data-card" key={label}>
          <span><i data-color={index}/>{label}</span><strong>{value}</strong>
        </div>)}
      </div>
      <div className="attendance-toolbar">
        <nav aria-label="Attendance views">{tabs.map(tab=><Pill key={tab} active={view===tab} onClick={()=>setView(tab)}>{tab}
          {tab===attendanceTabs.corrections&&((teamView?pending:personalCorrections.filter(item=>item.status==='Pending').length)>0)&&
            <span className="attendance-count">{teamView?pending:personalCorrections.filter(item=>item.status==='Pending').length}</span>}
        </Pill>)}</nav>
        {teamView&&view===attendanceTabs.team?<div className="attendance-filters">
          <input type="search" aria-label="Search salesperson or territory" placeholder="Search salesperson or territory…" value={search}
            onChange={event=>{setSearch(event.target.value);setPage(1);}}/>
          <div role="group" aria-label="Filter by work mode">{[['','All Modes'],...modes.map(([value,label])=>[value,value==='Office'?'Office / Plant':label])].map(([value,label])=>
            <Pill key={value} active={filter===value} onClick={()=>{setFilter(value);setPage(1);}}>{label}</Pill>)}</div>
        </div>:monthPicker&&<label className="attendance-month-pick">Month <input type="month" value={month} onChange={event=>{
          if(event.target.value){setDay(event.target.value+'-01');showHistory(7);}
        }}/></label>}
        <button className="secondary avi-icon-button" type="button" aria-label="Refresh attendance" onClick={reload}><AviIcon name="refresh"/></button>
      </div>
      {loading&&<p className="avi-sr-only" role="status">Refreshing attendance…</p>}
      {view===attendanceTabs.team&&teamView&&<section className="avi-data-card attendance-table" aria-label="Team attendance">
        <table>
          <thead><tr>{['Salesperson','Work Mode','Start Workday (IST)','Stop Workday (IST)','Total Duration','GPS Status','Action'].map(label=>
            <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{visible.map(row=><AttendanceRow key={row.id} {...{db,org,row,now}} person={people.get(row.owner_id)}/>)}</tbody>
        </table>
        {!visible.length&&<p className="field-empty">{loading?'Loading shifts…':'No shifts match this date and filters.'}</p>}
        {visible.length>0&&<footer><span>Showing {pageStart+1}–{pageStart+visible.length} of {filtered.length} shifts</span>
          <div><button className="secondary" type="button" disabled={currentPage===1} onClick={()=>setPage(currentPage-1)}>Previous</button>
            <span aria-label="Current page">{currentPage} / {pages}</span>
            <button className="secondary" type="button" disabled={currentPage===pages} onClick={()=>setPage(currentPage+1)}>Next</button></div>
        </footer>}
      </section>}
      {view===attendanceTabs.own&&<section className="avi-data-card attendance-recent" aria-label="Recent Attendance Log">
        <header><h2>Recent Attendance Log</h2>{data.can_create&&<button className="link" onClick={()=>onEdit({action:'correction',day:day<=today?day:today})}>Request Correction</button>}</header>
        {log.length?<ul>{log.slice(0,historyLimit).map(item=><PersonalLogRow key={item.date} {...{db,org,item,now,today}}/>)}</ul>:
          <p className="field-empty">No attendance entries for this month.</p>}
        {log.length>historyLimit&&<footer><button className="secondary" type="button" onClick={()=>showHistory(value=>value+7)}>View More History</button></footer>}
      </section>}
      {view===attendanceTabs.calendar&&<section className="avi-data-card field-month" aria-label="Monthly attendance calendar">
        <h2>{monthLabel.format(new Date(first+'T00:00:00Z'))}</h2>
        <div className="field-month-grid">{weekday.map(label=><strong className="muted" key={label}>{label}</strong>)}
          {Array.from({length:(new Date(first+'T00:00:00Z').getUTCDay()+6)%7},(_,i)=><span key={i}/>)}
          {days.map(item=><div className="field-month-day" key={item.date} data-today={item.date===today}>
            {teamView?<button className="link" type="button" aria-label={`Show team attendance for ${item.date}`}
              onClick={()=>{setDay(item.date);setView(attendanceTabs.team);setPage(1);}}>{Number(item.date.slice(-2))}</button>:<strong>{Number(item.date.slice(-2))}</strong>}
            {teamView?(teamDays.get(item.date)?.size??0)>0&&<Badge tone="info">{teamDays.get(item.date)?.size} staff</Badge>:
              item.status!=='—'&&<Badge tone={item.status==='Present'?'success':item.status==='Absent'?'warning':undefined}>{item.status}</Badge>}
          </div>)}
        </div>
      </section>}
      {view===attendanceTabs.corrections&&<section className="avi-data-card attendance-recent" aria-label="Attendance corrections">
        <header><h2>Attendance Corrections</h2>{data.can_create&&<button className="secondary" type="button"
          onClick={()=>onEdit({action:'correction',day:day<=today?day:today})}>Request Correction</button>}</header>
        {!shownCorrections.length&&<p className="field-empty">No corrections for this month.</p>}
        <ul className="field-records">{shownCorrections.map(item=><li className="field-record" key={item.id}>
          <div><strong>{item.member_name} · {item.day}</strong>
            <p>{item.requested_status??'Punch time correction'} · {istTime(item.start_at)} → {istTime(item.end_at)}</p>
            <p>{item.justification}</p>{item.review&&<p>{item.review}</p>}</div>
          <div><Badge tone={item.status==='Pending'?'warning':item.status==='Approved'?'success':undefined}>{item.status}</Badge>
            {data.can_update&&!data.team_read_only&&item.member_id!==data.actor&&item.status==='Pending'&&
              <button className="secondary" type="button" onClick={()=>onEdit({action:'review',correction:item})}>Review</button>}</div>
        </li>)}</ul>
        {data.can_update&&!data.team_read_only&&allRows.some(row=>row.owner_id!==data.actor&&row.status==='Pending Review')&&
          <div className="attendance-exceptions"><h3>Attendance location exceptions</h3>
            <ul className="field-records">{allRows.filter(row=>row.owner_id!==data.actor&&row.status==='Pending Review').map(entry=>
              <li className="field-record" key={entry.id}><strong>{entry.owner_name} · {dateTime(entry.planned_at)} IST</strong>
                <button className="secondary" type="button" onClick={()=>onEdit({action:'review_location',entry})}>Review Location Exception</button></li>)}</ul>
          </div>}
      </section>}
    </>}
  </div>;
}
