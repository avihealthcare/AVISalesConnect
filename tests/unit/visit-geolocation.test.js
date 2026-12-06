import assert from 'node:assert/strict';
import test from 'node:test';
import { distanceInMeters } from '../../apps/web/src/fieldModel.ts';
import { observeVisitPosition } from '../../apps/web/src/useResilientGeolocation.ts';

function fixture() {
  const calls = { cleared:[], states:[] };
  const geolocation = {
    getCurrentPosition(success,error,options) { calls.coarse=success;calls.coarseError=error;calls.coarseOptions=options; },
    watchPosition(success,error,options) { calls.watch=success;calls.watchError=error;calls.watchOptions=options;return 0; },
    clearWatch(id) { calls.cleared.push(id); },
  };
  return { calls, stop:observeVisitPosition(geolocation,state=>calls.states.push(state)) };
}
const point = (accuracy, age=0) => ({ coords:{latitude:19,longitude:72,accuracy}, timestamp:Date.now()-age });

test('visit GPS starts with coarse acquisition, adds refinement after 1.5 seconds and locks at 35 m', context => {
  context.mock.timers.enable({apis:['setTimeout']});
  const { calls,stop }=fixture();
  assert.deepEqual(calls.coarseOptions,{enableHighAccuracy:false,timeout:4000,maximumAge:30000});
  assert.equal(calls.watchOptions,undefined);
  context.mock.timers.tick(1500);
  assert.deepEqual(calls.watchOptions,{enableHighAccuracy:true,timeout:12000,maximumAge:0});
  calls.coarse(point(85));
  calls.watch(point(120));
  assert.equal(calls.states.at(-1).fix.accuracyMeters,85);
  calls.watch(point(85));
  assert.equal(calls.states.at(-1).fix.source,'gnss');
  calls.watch(point(35));
  assert.equal(calls.states.at(-1).status,'locked');
  assert.deepEqual(calls.cleared,[0]);
  calls.watch(point(10));
  stop();
  assert.deepEqual(calls.cleared,[0]);
  assert.equal(calls.states.at(-1).fix.accuracyMeters,35);
});

test('visit GPS caps acquisition at ten seconds, retaining the best valid fix', context => {
  context.mock.timers.enable({apis:['setTimeout']});
  const { calls }=fixture();
  calls.coarse(point(82));
  context.mock.timers.tick(1500);
  calls.watch(point(12,31000));
  calls.watch(point(64));
  context.mock.timers.tick(8499);
  assert.equal(calls.states.at(-1).status,'acquiring');
  context.mock.timers.tick(1);
  assert.equal(calls.states.at(-1).status,'locked');
  assert.equal(calls.states.at(-1).fix.accuracyMeters,64);
  assert.deepEqual(calls.cleared,[0]);
});

test('failure, timeout and closing suppress stale GPS callbacks', context => {
  context.mock.timers.enable({apis:['setTimeout']});
  const denied=fixture();
  denied.calls.coarseError({code:1});
  assert.equal(denied.calls.states.at(-1).status,'permission_denied');
  assert.deepEqual(denied.calls.cleared,[]);
  const timeout=fixture();
  context.mock.timers.tick(10000);
  assert.equal(timeout.calls.states.at(-1).status,'timeout');
  const closed=fixture();
  context.mock.timers.tick(1500);
  closed.stop();
  closed.calls.watch(point(5));
  context.mock.timers.tick(10000);
  assert.equal(closed.calls.states.at(-1).status,'acquiring');
  assert.deepEqual(closed.calls.cleared,[0]);
  assert.equal(Math.round(distanceInMeters(0,0,0,0.005)),556);
});

test('a precise cached position does not preempt a fresh watch fix on refresh', context => {
  context.mock.timers.enable({apis:['setTimeout']});
  const {calls}=fixture();
  calls.coarse(point(14,5000));
  assert.equal(calls.states.at(-1).status,'acquiring');
  context.mock.timers.tick(1500);
  const refreshed=point(16);
  refreshed.coords.latitude=19.009;
  calls.watch(refreshed);
  assert.equal(calls.states.at(-1).fix.latitude,19.009);
  assert.equal(calls.states.at(-1).fix.source,'gnss');
  assert.deepEqual(calls.cleared,[0]);
});

test('a browser permission prompt does not consume the GPS refinement window', context => {
  context.mock.timers.enable({apis:['setTimeout']});
  const states=[];
  let watch;
  const cleared=[];
  const stop=observeVisitPosition({
    getCurrentPosition(){},
    watchPosition(callback){watch=callback;return 7;},
    clearWatch(id){cleared.push(id);},
  },reading=>states.push(reading),true);
  context.mock.timers.tick(15_000);
  assert.equal(states.at(-1).status,'awaiting_permission');
  assert.deepEqual(cleared,[]);
  stop.startTimers();
  assert.equal(states.at(-1).status,'acquiring');
  context.mock.timers.tick(1500);
  watch(point(14));
  assert.equal(states.at(-1).status,'locked');
  assert.deepEqual(cleared,[7]);
});

test('a fresh network fix can remain the most accurate reading', context => {
  context.mock.timers.enable({apis:['setTimeout']});
  const {calls}=fixture();
  calls.coarse(point(12));
  context.mock.timers.tick(1500);
  calls.watch(point(25));
  assert.equal(calls.states.at(-1).status,'locked');
  assert.equal(calls.states.at(-1).fix.accuracyMeters,12);
  assert.deepEqual(calls.cleared,[0]);
});
