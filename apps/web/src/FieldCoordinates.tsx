import { useRef, useState } from 'react';
import type { FieldDb } from './fieldModel';

type Point = { event: 'start' | 'end'; latitude: number; longitude: number; gps_accuracy_meters: number | null };

export function FieldCoordinates({ db, org, record, visit, revision }: {
  db: FieldDb; org: string; record: string; visit?: boolean; revision: number;
}) {
  const [read, setRead] = useState<{ key: string; points?: Point[]; error?: boolean }>();
  const [busy, setBusy] = useState(false);
  const open = useRef(false);
  const key = org + record + revision;
  const current = read?.key === key ? read : undefined;
  async function show() {
    if (open.current) return;
    open.current = true;
    setBusy(true);
    try {
      const result = await db.rpc('field_record_gps', { p_org: org, p_record: record });
      setRead(result.error ? { key, error: true } : { key, points: result.data as unknown as Point[] });
    } catch {
      setRead({ key, error: true });
    } finally {
      open.current = false;
      setBusy(false);
    }
  }
  if (!current?.points) return <>
    <button className="link" type="button" disabled={busy} onClick={() => void show()}>{busy?'Loading coordinates…':'Show coordinates'}</button>
    {current?.error && <p role="alert" className="muted">Coordinates could not be loaded. Try again.</p>}
  </>;
  return <div className="field-coordinates">
    {current.points.length ? current.points.map(point => {
      const coordinates = `${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}`;
      const event = point.event === 'start' ? (visit ? 'Check-in' : 'Punch in') : (visit ? 'Check-out' : 'Punch out');
      const map = new URL('https://www.google.com/maps/search/');
      map.searchParams.set('api', '1');
      map.searchParams.set('query', coordinates);
      return <p key={point.event}><strong>{event}</strong> {coordinates}
        {point.gps_accuracy_meters != null && <> (±{Math.round(point.gps_accuracy_meters)} m)</>}{' '}
        <a href={map.href} target="_blank" rel="noopener noreferrer" aria-label={`View on Map — ${event} (Google Maps)`}>View on Map</a>
      </p>;
    }) : <p role="status" className="muted">No retained coordinates for this record.</p>}
    <button className="link" type="button" onClick={() => setRead(undefined)}>Hide coordinates</button>
  </div>;
}
