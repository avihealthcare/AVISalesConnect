import { useEffect, useMemo, useState } from 'react';
import { distanceInMeters, type Site } from './fieldModel.ts';

type Fix = {
  latitude: number; longitude: number; accuracyMeters: number; capturedAt: string; source: 'gnss' | 'network';
};
type Acquisition = { status: 'acquiring' | 'locked' | 'permission_denied' | 'timeout' | 'unavailable'; fix?: Fix };
export type VisitLocation = Omit<Acquisition, 'status' | 'fix'> & Partial<Fix> & {
  status: Acquisition['status'] | 'outside_geofence'; distanceToSiteMeters: number | null;
};

export function observeVisitPosition(geo: Geolocation, publish: (value: Acquisition) => void) {
  let running = true;
  let best: Fix | undefined;
  let watch: number | undefined;
  let coarseDone = false;
  let watchUnavailable = false;
  function stop() {
    if(!running)return;
    running = false;
    clearTimeout(deadline);
    clearTimeout(coarseDeadline);
    if (watch !== undefined) geo.clearWatch(watch);
  }
  function finish(status: Acquisition['status']) {
    if (!running) return;
    stop();
    publish({ status: status === 'permission_denied' ? status : best ? 'locked' : status,
      fix: status === 'permission_denied' ? undefined : best });
  }
  function receive(position: GeolocationPosition, source: Fix['source']) {
    if (!running) return;
    const { latitude, longitude, accuracy } = position.coords;
    const age = Date.now() - position.timestamp;
    if (![latitude,longitude,accuracy,age].every(Number.isFinite) || Math.abs(latitude)>90 ||
      Math.abs(longitude)>180 || accuracy<0.01 || accuracy>100_000 || age>30_000 || age < -15_000) return;
    const fix={latitude,longitude,accuracyMeters:accuracy,capturedAt:new Date(position.timestamp).toISOString(),source};
    if(source==='gnss'&&accuracy<=35){
      // A coarse position can come from the browser cache, even when it reports good accuracy.
      if(!best||best.source==='network'||accuracy<best.accuracyMeters)best=fix;
      finish('locked');
    } else if(!best||accuracy<best.accuracyMeters||
      (accuracy===best.accuracyMeters&&source==='gnss'&&best.source==='network')){
      best=fix;
      publish({status:'acquiring',fix:best});
    }
  }
  function endCoarse() {
    coarseDone = true;
    if (watchUnavailable) finish('unavailable');
  }
  const deadline=setTimeout(()=>finish('timeout'),10_000);
  const coarseDeadline=setTimeout(endCoarse,4_000);
  publish({status:'acquiring'});
  try {
    geo.getCurrentPosition(position=>{receive(position,'network');endCoarse();},error=>{
      if(error.code===1)finish('permission_denied');
      else endCoarse();
    },{enableHighAccuracy:false,timeout:4_000,maximumAge:30_000});
  } catch { endCoarse(); }
  if (running) {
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
  return stop;
}

export function useResilientGeolocation(site: Site | undefined, radius: number) {
  const [reading,setReading]=useState<Acquisition>({status:'acquiring'});
  const [attempt,restart]=useState(0);
  useEffect(()=>{
    const geo=window.isSecureContext && 'geolocation' in navigator && navigator.geolocation;
    if(!geo){setReading({status:'unavailable'});return;}
    let active=true;
    let stop: (()=>void) | undefined;
    let permission: PermissionStatus | undefined;
    let deniedDuringCapture=false;
    function begin() {
      if(!active||stop)return;
      deniedDuringCapture=false;
      stop=observeVisitPosition(geo as Geolocation,value=>{
        deniedDuringCapture=value.status==='permission_denied';
        setReading(value);
      });
    }
    const handlePermission=()=>{
      const state=permission?.state;
      if(state==='denied'){
        stop?.();stop=undefined;setReading({status:'permission_denied'});
      } else {
        if(state==='granted'&&deniedDuringCapture){stop?.();stop=undefined;}
        begin();
      }
    };
    setReading({status:'acquiring'});
    const fallback=setTimeout(begin,350);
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
  },[attempt]);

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
