export const captureActions = [
  ['scan', 'Scan Visiting Card', 'camera'],
  ['qr', 'Scan QR Code', 'qr'],
  ['contacts', 'Import from Phone Contacts', 'users'],
  ['manual', 'Manual Lead Entry', 'add'],
] as const;
export type LeadCaptureAction = typeof captureActions[number][0];

