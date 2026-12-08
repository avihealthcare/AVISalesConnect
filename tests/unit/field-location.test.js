import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captureCurrentLocation, locationErrors } from '../../apps/web/src/lib/geolocation.ts';

function mockBrowser(context, geo) {
  const globals={window:Object.getOwnPropertyDescriptor(globalThis,'window'),navigator:Object.getOwnPropertyDescriptor(globalThis,'navigator')};
  Object.defineProperty(globalThis,'window',{value:{isSecureContext:true},configurable:true});
  Object.defineProperty(globalThis,'navigator',{value:{geolocation:geo},configurable:true});
  context.after(()=>{
    for(const [name,descriptor] of Object.entries(globals)){
      if(descriptor) Object.defineProperty(globalThis,name,descriptor);
      else delete globalThis[name];
    }
  });
}

for(const error of [2,3])test('GPS uses network fallback after high-accuracy error '+error, async context=>{
  const requests=[];
  mockBrowser(context,{getCurrentPosition(success,failure,options){
    requests.push(options);
    if(options.enableHighAccuracy) queueMicrotask(()=>failure({code:error}));
    else queueMicrotask(()=>success({coords:{latitude:19.08,longitude:72.83,accuracy:23},timestamp:Date.now()-40_000}));
  }});
  const pending=captureCurrentLocation();
  assert.deepEqual(requests,[{enableHighAccuracy:true,timeout:10_000,maximumAge:15_000}]);
  const result=await pending;
  assert.deepEqual(requests[1],{enableHighAccuracy:false,timeout:8_000,maximumAge:60_000});
  assert.equal(result.permission,'granted');
  assert.equal(result.fix.accuracy,23);
  assert.equal(result.fix.googleMapsUrl,'https://www.google.com/maps?q=19.08,72.83');
});

test('permission denial does not request again', async context=>{
  let attempts=0;
  mockBrowser(context,{getCurrentPosition(_success,fail){attempts++;fail({code:1});}});
  assert.deepEqual(await captureCurrentLocation(),{permission:'denied',message:locationErrors[1]});
  assert.equal(attempts,1);
});

test('an aborted capture ignores late callbacks and does not fall back', async context=>{
  let failure,attempts=0;
  mockBrowser(context,{getCurrentPosition(_success,fail){attempts++;failure=fail;}});
  const controller=new AbortController();
  const pending=captureCurrentLocation(controller.signal);
  controller.abort();
  failure({code:3});
  assert.deepEqual(await pending,{permission:'unavailable',message:''});
  assert.equal(attempts,1);
});

test('visit capture always starts with a fresh high-accuracy position', async context=>{
  const requests=[];
  mockBrowser(context,{getCurrentPosition(success,_failure,options){
    requests.push(options);
    success({coords:{latitude:19.08,longitude:72.83,accuracy:14},timestamp:Date.now()});
  }});
  const result=await captureCurrentLocation(undefined,'visit');
  assert.equal(result.permission,'granted');
  assert.deepEqual(requests,[{enableHighAccuracy:true,timeout:15_000,maximumAge:0}]);
});
