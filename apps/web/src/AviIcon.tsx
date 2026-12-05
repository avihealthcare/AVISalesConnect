const paths = {
  pulse: 'M2 12h5l3-7 4 14 3-7h5',
  qr: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4m-7 4h3m4-7v1m0 5v1',
  message: 'M21 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-3.8-.9L4 21l1.7-4.5A8.5 8.5 0 1 1 21 11.5ZM8.5 12h8',

  home: 'M3 11l9-8 9 8v9h-6v-6H9v6H3z',
  pin: 'M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 0 1 16 0Zm-5 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  tasks: 'M20 12v8H4V4h11M8 11l4 4 9-10',
  more: 'M4 12h1m6 0h1m6 0h1',
  search: 'M21 21l-4.4-4.4M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',
  sidebar: 'M4 5h16v14H4zM9 5v14m6-11 3 3-3 3',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0',
  moon: 'M20 15a8.5 8.5 0 0 1-11-11 8.5 8.5 0 1 0 11 11Z',
  sun: 'M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4m0-12.8L17 7M7 17l-1.4 1.4M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  chevron: 'm6 9 6 6 6-6',
  gear: 'm9 3-.7 2.1-1.6 1L4.6 6 3 8.6l1.5 1.8v2.1L3 14.4 4.6 17l2.2-.1 1.6 1 .7 2.1h5.8l.7-2.1 1.6-1 2.2.1 1.6-2.6-1.5-1.9v-2.1L21 8.6 19.4 6l-2.2.1-1.6-1-.7-2.1H9Zm6 8.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  filter: 'M3 5h18l-7 8v5l-4 2v-7L3 5Z',
  refresh: 'M20 7v5h-5M4 17v-5h5m-4-2a7 7 0 0 1 11.5-4.5L20 9M4 15l3.5 3.5A7 7 0 0 0 19 14',
  table: 'M4 5h16v14H4zM4 10h16M4 15h16',
  kanban: 'M4 5h4v14H4zM10 5h4v10h-4zM16 5h4v12h-4z',
  split: 'M4 5h16v14H4zM10 5v14',
  add: 'M12 5v14M5 12h14',
  calendar: 'M4 6h16v14H4zM8 4v4m8-4v4M4 10h16',
  camera: 'M4 7h4l2-3h4l2 3h4v13H4zM15.5 13a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z',
  upload: 'M12 16V4M7 9l5-5 5 5M4 16v4h16v-4',
  building: 'M3 21h18M6 21V4h10v17m0-11h3v11M9 8h1m2 0h1M9 12h1m2 0h1M9 16h1m2 0h1',
  gavel: 'm8 4 7 7-3 3-7-7 3-3Zm7 7 3-3-7-7-3 3m2 8-7 7 2 2 7-7m2 7h8',
  receipt: 'M6 3l2 2 2-2 2 2 2-2 2 2 2-2v18l-2-2-2 2-2-2-2 2-2-2-2 2V3Zm3 6h6m-6 4h6m-6 4h4',
  presentation: 'M3 4h18v13H3zM9 21l3-4 3 4M5 11h3l2-4 3 7 2-3h4',
  call: 'M7 4 4 6c0 7 7 14 14 14l2-3-4-3-2 2c-3-1-5-3-6-6l2-2-3-4Z',
  eye: 'M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  'eye-off': 'm3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 6.2C10.6 6.1 11.3 6 12 6c6.4 0 10 6 10 6a19 19 0 0 1-3 3.4M6.2 7.9A19 19 0 0 0 2 12s3.6 6 10 6a11 11 0 0 0 3.8-.7',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-4M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm3-4a4 4 0 0 1 0 8',
  chart: 'M3 3v18h18M7 14l4-4 4 3 6-7',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-10-6v6l4 2',
} as const;

export function AviIcon({ name,size=16 }: { name:keyof typeof paths;size?:number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>;
}
