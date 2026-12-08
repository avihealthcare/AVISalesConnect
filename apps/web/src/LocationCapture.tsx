import { useCallback, useEffect, useRef, useState } from 'react';
import { AviIcon } from './AviIcon';
import { captureCurrentLocation, formatCoordinates, locationErrors, queryLocationPermission, type LocationResult } from './lib/geolocation';

export function useLocationCapture(auto = false, mode: 'standard'|'visit' = 'standard') {
  const controller = useRef<AbortController | null>(null);
  const [result, setResult] = useState<LocationResult>();
  const [capturing, setCapturing] = useState(false);
  const capture = useCallback(async () => {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setResult(undefined);
    setCapturing(true);
    const next = await captureCurrentLocation(request.signal,mode);
    if (request.signal.aborted) return;
    controller.current = null;
    setResult(next);
    setCapturing(false);
    return next;
  }, [mode]);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!auto) return;
    let current = true;
    let permission: PermissionStatus | undefined;
    function change() {
      if (permission?.state === 'granted' && !controller.current) void capture();
      if (permission?.state === 'denied') {
        controller.current?.abort();
        controller.current = null;
        setResult({ permission: 'denied', message: locationErrors[1] });
        setCapturing(false);
      }
    }
    void queryLocationPermission().then(status => {
      if (!current) return;
      permission = status;
      permission?.addEventListener('change', change);
      change();
    });
    return () => { current = false; permission?.removeEventListener('change', change); };
  }, [auto, capture]);
  return { result, capturing, capture };
}

export function LocationPreview({ label = 'Capture Location' }: { label?: string }) {
  const { result, capturing, capture } = useLocationCapture();
  const fix = result?.permission === 'granted' ? result.fix : undefined;
  return <div className="field-capture-preview">
    <button className="secondary avi-with-icon" type="button" disabled={capturing} onClick={() => void capture()}>
      <AviIcon name="satellite"/>{capturing ? 'Acquiring GPS…' : fix ? 'Refresh GPS' : result ? 'Retry GPS' : label}
    </button>
    {result && <p role="status">{fix ? <>
      Location preview · {formatCoordinates(fix.latitude, fix.longitude)} · ±{Math.round(fix.accuracy)}m ·{' '}
      <a href={fix.googleMapsUrl} target="_blank" rel="noopener noreferrer">View Map ↗</a>
    </> : result.permission !== 'granted' && result.message}</p>}
  </div>;
}
