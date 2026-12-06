import { useLayoutEffect, useRef } from 'react';
import { AviIcon } from './AviIcon';
import { addDays, indiaDay, localInstant, timeOnly } from './fieldModel';

export function PriorityPicker({value,onChange}:{value:string;onChange:(value:string)=>void}) {
  return <fieldset className="visit-priority"><legend>Priority</legend><div className="visit-segments">
    {['Low','Medium','High'].map(priority=><button className="secondary" type="button" key={priority}
      aria-pressed={value===priority} data-priority={priority} onClick={()=>onChange(priority)}>
      <span aria-hidden="true"/>{priority}
    </button>)}
  </div></fieldset>;
}

export function AutoNotes({label,value,onChange,maxLength,placeholder,id}:{label:string;value:string;
  onChange:(value:string)=>void;maxLength:number;placeholder?:string;id?:string}) {
  const input=useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(()=>{
    if(!input.current)return;
    input.current.style.height='auto';
    input.current.style.height=Math.min(Math.max(input.current.scrollHeight+2,60),176)+'px';
  },[value]);
  return <label>{label}<textarea id={id} rows={2} ref={input} value={value} maxLength={maxLength}
    placeholder={placeholder} onChange={event=>onChange(event.target.value)}/></label>;
}

export function ScheduleFields({day,time,onDay,onTime,duration,onDuration}:{
  day:string;time:string;onDay:(value:string)=>void;onTime:(value:string)=>void;duration?:number;onDuration?:(value:number)=>void;
}) {
  const today=indiaDay();
  const tomorrow=addDays(today,1);
  const weekday=new Date(tomorrow+'T00:00:00Z').getUTCDay();
  const nextWorkingDay=addDays(tomorrow,weekday===6?2:weekday===0?1:0);
  const start=Date.parse(localInstant(day&&time?day+'T'+time:''));
  const end=duration&&Number.isFinite(start)?new Date(start+duration*60_000):undefined;
  const durationOptions:{minutes:number;label:string}[]=[
    {minutes:30,label:'30m'},{minutes:45,label:'45m'},{minutes:60,label:'1 hr'},{minutes:120,label:'2 hrs'},
  ];
  if(duration&&!durationOptions.some(option=>option.minutes===duration)){
    durationOptions.unshift({minutes:duration,label:duration+'m'});
  }
  return <fieldset className={duration?'field-schedule field-schedule-card':'field-schedule'}>
    <legend>{duration&&<AviIcon name="calendar"/>}{duration?'Schedule & Duration (IST)':'Due Date & Time (IST)'}</legend>
    <div className="visit-chips"><div aria-label="Quick dates" role="group">
      {[['Today',today],['Tomorrow',tomorrow],['Next Working Day',nextWorkingDay]].map(([label,date],index,choices)=>
        <button type="button" className="secondary" key={label}
          aria-pressed={day===date&&choices.findIndex(choice=>choice[1]===date)===index}
          onClick={()=>onDay(date)}>{label}</button>)}
    </div></div>
    <div className="field-schedule-inputs">
      <label>Date (IST)<input type="date" value={day} required onChange={event=>onDay(event.target.value)}/></label>
      <label>{duration?'Start Time (IST)':'Time (IST)'}<input type="time" value={time} required onChange={event=>onTime(event.target.value)}/></label>
    </div>
    {duration&&onDuration&&<fieldset className="visit-chips"><legend>Duration</legend><div>
      {durationOptions.map(option=><button type="button" className="secondary" key={option.minutes}
        aria-pressed={duration===option.minutes} onClick={()=>onDuration(option.minutes)}>{option.label}</button>)}
    </div></fieldset>}
    {end&&<small className="field-schedule-end"><AviIcon name="clock" size={14}/>Ends at {timeOnly(end.toISOString()).toUpperCase()} IST{indiaDay(end)!==day?' the next day':''}</small>}
  </fieldset>;
}

export function Avatar({name}:{name:string}) {
  return <span className="field-avatar" aria-hidden="true">{name.trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toUpperCase()}</span>;
}
