export type LocationFix = {
  latitude: number;
  longitude: number;
  accuracy: number;
  timestamp: string;
  googleMapsUrl: string;
};
export type LocationResult =
  | { permission: 'granted'; fix: LocationFix }
  | { permission: 'denied' | 'unavailable'; message: string };

export const locationErrors = {
  1: 'Location permission denied. Please allow Location access in your browser/phone settings.',
  2: 'Device location services unavailable. Ensure GPS/Location is turned ON.',
  3: 'Location request timed out. Tap Retry or log a Location Exception.',
} as const;

export const googleMapsLocation = (latitude: number, longitude: number) =>
  `https://www.google.com/maps?q=${latitude},${longitude}`;

export function formatCoordinates(latitude: number, longitude: number) {
  return `${Math.abs(latitude).toFixed(4)}° ${latitude < 0 ? 'S' : 'N'}, ${Math.abs(longitude).toFixed(4)}° ${longitude < 0 ? 'W' : 'E'}`;
}

export function toGps(fix: LocationFix | undefined) {
  return fix && { lat: fix.latitude, lon: fix.longitude, accuracy: fix.accuracy, captured_at: fix.timestamp };
}

export function readLocationFix(position: GeolocationPosition, maximumAge: number): LocationFix | undefined {
  const { latitude, longitude, accuracy } = position.coords;
  const age = Date.now() - position.timestamp;
  if (![latitude, longitude, accuracy, age].every(Number.isFinite) ||
    Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || accuracy < 0.01 || accuracy > 100_000 ||
    age > maximumAge || age < -15_000) return;
  return { latitude, longitude, accuracy, timestamp: new Date(position.timestamp).toISOString(),
    googleMapsUrl: googleMapsLocation(latitude, longitude) };
}

export async function queryLocationPermission() {
  try { return await navigator.permissions?.query({ name: 'geolocation' }); }
  catch { return undefined; }
}

const high = { enableHighAccuracy: true, timeout: 10_000, maximumAge: 15_000 };
const visitHigh = { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 };
const network = { enableHighAccuracy: false, timeout: 8_000, maximumAge: 60_000 };

export function captureCurrentLocation(signal?: AbortSignal, mode: 'standard'|'visit' = 'standard'): Promise<LocationResult> {
  if (typeof window === 'undefined' || !window.isSecureContext)
    return Promise.resolve({ permission: 'unavailable', message: 'Location requires the secure HTTPS SalesConnect site.' });
  const geo = navigator.geolocation;
  if (!geo) return Promise.resolve({ permission: 'unavailable', message: locationErrors[2] });

  const initial = mode==='visit'?visitHigh:high;
  return new Promise(resolve => {
    let timer: ReturnType<typeof setTimeout>;
    let attempt = 0;
    let done = false;
    function finish(result: LocationResult) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      resolve(result);
    }
    function abort() { finish({ permission: 'unavailable', message: '' }); }
    function request(options: PositionOptions) {
      const requestId = ++attempt;
      const current = () => !done && requestId === attempt;
      function failure(code: number) {
        if (!current()) return;
        clearTimeout(timer);
        if (options === initial && (code === 2 || code === 3)) request(network);
        else finish({ permission: code === 1 ? 'denied' : 'unavailable',
          message: code === 1 ? locationErrors[1] : code === 3 ? locationErrors[3] : locationErrors[2] });
      }
      timer = setTimeout(() => failure(3), options.timeout! + 500);
      try {
        geo.getCurrentPosition(position => {
          if (!current()) return;
          const fix = readLocationFix(position, Math.max(1000,options.maximumAge!));
          if (fix) finish({ permission: 'granted', fix });
          else failure(2);
        }, error => failure(error.code), options);
      } catch {
        failure(2);
      }
    }
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener('abort', abort, { once: true });
    request(initial);
  });
}
