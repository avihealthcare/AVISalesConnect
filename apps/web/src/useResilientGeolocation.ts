import { useEffect, useMemo, useState } from 'react';
import { distanceInMeters, type Site } from './fieldModel.ts';

type Fix = {
  latitude: number; longitude: number; accuracyMeters: number; capturedAt: string; source: 'gnss' | 'network';
};
type Acquisition = { status: 'awaiting_permission' | 'acquiring' | 'locked' | 'permission_denied' | 'timeout' | 'unavailable'; fix?: Fix };
export type VisitLocation = Omit<Acquisition, 'status' | 'fix'> & Partial<Fix> & {
  status: Acquisition['status'] | 'outside_geofence'; distanceToSiteMeters: number | null;
};

export function observeVisitPosition(geo: Geolocation, publish: (value: Acquisition) => void, waitForPermission=false) {
  let running = true;
  let best: Fix | undefined;
  let watch: number | undefined;
  let coarseDone = false;
  let watchUnavailable = false;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let coarseDeadline: ReturnType<typeof setTimeout> | undefined;
  let refinement: ReturnType<typeof setTimeout> | undefined;
  const startedAt=Date.now();

  function stop() {
    if(!running)return;
    running=false;
    clearTimeout(deadline);
    clearTimeout(coarseDeadline);
    clearTimeout(refinement);
    if(watch!==undefined)geo.clearWatch(watch);
  }
  function finish(status: Acquisition['status']) {
    if(!running)return;
    stop();
    publish({ status:status==='permission_denied'?status:best?'locked':status,
      fix:status==='permission_denied'?undefined:best });
  }
  function receive(position: GeolocationPosition, source: Fix['source']) {
    if(!running)return;
    startTimers();
    const {latitude,longitude,accuracy}=position.coords;
    const age=Date.now()-position.timestamp;
    if(![latitude,longitude,accuracy,age].every(Number.isFinite)||Math.abs(latitude)>90||
      Math.abs(longitude)>180||accuracy<0.01||accuracy>100_000||age>30_000||age < -15_000)return;
    const fix={latitude,longitude,accuracyMeters:accuracy,capturedAt:new Date(position.timestamp).toISOString(),source};
    const cached=source==='network'&&position.timestamp<startedAt-1500;
    const bestCached=best?.source==='network'&&Date.parse(best.capturedAt)<startedAt-1500;
    // Keep cached network coordinates as a fallback until a fresh fix is available.
    if(!best||(bestCached&&!cached)||(bestCached===cached&&(
      accuracy<best.accuracyMeters||accuracy===best.accuracyMeters&&source==='gnss'&&best.source==='network'))){
      best=fix;
      publish({status:'acquiring',fix:best});
    }
    if(source==='gnss'&&accuracy<=35)finish('locked');
  }
  function endCoarse() {
    coarseDone=true;
    if(watchUnavailable)finish('unavailable');
  }
  function startWatch() {
    if(!running)return;
    try {
      watch=geo.watchPosition(position=>receive(position,'gnss'),error=>{
        if(error.code===1)finish('permission_denied');
        else if(error.code===2){watchUnavailable=true;if(coarseDone)finish('unavailable');}
      },{enableHighAccuracy:true,timeout:12_000,maximumAge:0});
      if(!running)geo.clearWatch(watch);
    } catch {
      watchUnavailable=true;
      if(coarseDone)finish('unavailable');
    }
  }
  function startTimers() {
    if(!running||deadline!==undefined)return;
    deadline=setTimeout(()=>finish('timeout'),10_000);
    refinement=setTimeout(startWatch,1500);
    if(!coarseDone)coarseDeadline=setTimeout(endCoarse,4_000);
    publish({status:'acquiring',fix:best});
  }
  if(waitForPermission)publish({status:'awaiting_permission'});
  else startTimers();
  try {
    geo.getCurrentPosition(position=>{receive(position,'network');endCoarse();},error=>{
      if(error.code===1)finish('permission_denied');
      else {startTimers();endCoarse();}
    },{enableHighAccuracy:false,timeout:4_000,maximumAge:30_000});
  } catch {startTimers();endCoarse();}
  return Object.assign(stop,{startTimers});
}

export function useResilientGeolocation(site: Site | undefined, radius: number, enabled=true) {
  const [reading,setReading]=useState<Acquisition>({status:'acquiring'});
  const [attempt,restart]=useState(0);
  useEffect(()=>{
    if(!enabled)return;
    const geo=window.isSecureContext && 'geolocation' in navigator && navigator.geolocation;
    if(!geo){setReading({status:'unavailable'});return;}
    let active=true;
    let stop: ReturnType<typeof observeVisitPosition> | undefined;
    let permission: PermissionStatus | undefined;
    let deniedDuringCapture=false;
    function begin(waitForPermission=false) {
      if(!active||stop)return;
      deniedDuringCapture=false;
      stop=observeVisitPosition(geo as Geolocation,value=>{
        deniedDuringCapture=value.status==='permission_denied';
        setReading(value);
      },waitForPermission);
    }
    const handlePermission=()=>{
      const state=permission?.state;
      if(state==='denied'){
        stop?.();stop=undefined;setReading({status:'permission_denied'});
      } else {
        if(state==='granted'&&deniedDuringCapture){stop?.();stop=undefined;}
        begin(state==='prompt');
        if(state==='granted')stop?.startTimers();
      }
    };
    setReading({status:'acquiring'});
    const fallback=setTimeout(()=>begin(),350);
    void (async ()=>{
      try { permission=await navigator.permissions?.query({name:'geolocation'}); } catch { /* Safari may only report permission through capture. */ }
      if(!active)return;
      clearTimeout(fallback);
      permission?.addEventListener('change',handlePermission);
      handlePermission();
    })();
    return ()=>{
      active=false;clearTimeout(fallback);stop?.();
      permission?.removeEventListener('change',handlePermission);
    };
  },[attempt,enabled]);

  useEffect(()=>{
    if(reading.status!=='locked'||!reading.fix)return;
    const timer=setTimeout(()=>setReading(current=>current===reading?{status:'timeout'}:current),
      Math.max(0,Date.parse(reading.fix.capturedAt)+180_000-Date.now()));
    return ()=>clearTimeout(timer);
  },[reading]);

  const telemetry=useMemo<VisitLocation>(()=>{
    const fix=reading.fix;
    const distance=fix&&site?.lat!=null&&site.lon!=null
      ? distanceInMeters(fix.latitude,fix.longitude,site.lat,site.lon) : null;
    return {...fix,distanceToSiteMeters:distance,
      status:reading.status==='locked'&&distance!==null&&distance>radius?'outside_geofence':reading.status};
  },[reading,site,radius]);
  return {telemetry,retry:()=>restart(value=>value+1)};
}
