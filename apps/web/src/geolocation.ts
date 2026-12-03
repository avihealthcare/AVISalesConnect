import type { Gps } from './fieldModel';

const accuracyGoal = 100;
const positionOptions = { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 };
const warmUpMs = 7_000;

type Result = { gps?: Gps; permission: 'granted' | 'denied' | 'unavailable'; message?: string };
const denied: Result = {
  permission: 'denied',
  message: 'Location is blocked. Allow Location in this site’s browser settings and enable Location Services on your device, then retry.',
};
const unavailable: Result = {
  permission: 'unavailable',
  message: 'No GPS fix yet. Enable Location Services, move near a window or outdoors, and retry.',
};

function readFix(position: GeolocationPosition): Gps | undefined {
  const { latitude, longitude, accuracy } = position.coords;
  if (![latitude, longitude, accuracy, position.timestamp].every(Number.isFinite) ||
    Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || accuracy <= 0 || accuracy > 100_000 ||
    Date.now() - position.timestamp > 180_000 || position.timestamp - Date.now() > 15_000) return;
  return { lat: latitude, lon: longitude, accuracy, captured_at: new Date(position.timestamp).toISOString() };
}

export async function getCurrentPositionRobust(onAccuracy: (meters: number) => void, signal: AbortSignal): Promise<Result> {
  if (!window.isSecureContext || !navigator.geolocation) return {
    permission: 'unavailable',
    message: 'Location needs a supported browser and the secure HTTPS SalesConnect site. Open the HTTPS link and retry.',
  };
  const geo = navigator.geolocation;
  try {
    if ((await navigator.permissions?.query({ name: 'geolocation' }))?.state === 'denied') return denied;
  } catch { /* Some Safari versions surface permission only when requesting a fix. */ }
  if (signal.aborted) return unavailable;

  return new Promise(resolve => {
    let watch: number | undefined;
    let deadline: ReturnType<typeof setTimeout>;
    let best: Gps | undefined;
    let done = false;
    let watching = false;
    const finish = (result: Result) => {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      if (watch !== undefined) geo.clearWatch(watch);
      signal.removeEventListener('abort', abort);
      resolve(result);
    };
    const abort = () => finish(unavailable);
    const finishWithBest = () => finish(best ? { gps: best, permission: 'granted' } : unavailable);
    const update = (position: GeolocationPosition) => {
      if (done) return;
      const fix = readFix(position);
      if (fix && (!best || fix.accuracy < best.accuracy)) {
        best = fix;
        onAccuracy(best.accuracy);
      }
      if (best && best.accuracy <= accuracyGoal) finishWithBest();
    };
    const warmUp = () => {
      if (done || watching) return;
      watching = true;
      clearTimeout(deadline);
      deadline = setTimeout(finishWithBest, warmUpMs);
      try {
        watch = geo.watchPosition(update, error => {
          if (error.code === 1) finish(denied);
        }, { ...positionOptions, timeout: warmUpMs });
        if (done) geo.clearWatch(watch);
      } catch {
        finishWithBest();
      }
    };
    signal.addEventListener('abort', abort, { once: true });
    // Ensure the UI can recover if the browser stalls while requesting a fix.
    deadline = setTimeout(warmUp, positionOptions.timeout);
    try {
      geo.getCurrentPosition(position => { update(position); warmUp(); }, error => {
        if (error.code === 1) finish(denied);
        else warmUp();
      }, positionOptions);
    } catch {
      finish(unavailable);
    }
  });
}
