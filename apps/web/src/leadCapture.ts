import { normalizeCardPhone, readCardFields } from './cardText.ts';
import type { CardField, CardFields } from './visitingCardModel';

export type CaptureSource = 'qr_code_scan' | 'phone_contacts';
export type ContactAddress = {
  addressLine?: string[]; city?: string; region?: string; postalCode?: string; country?: string;
};
export type PhoneContact = { name?: string[]; tel?: string[]; email?: string[]; address?: ContactAddress[] };

const limits: Partial<Record<CardField, number>> = {
  customer: 200, contact: 200, designation: 150, mobile: 30, alternate_mobile: 30,
  email: 254, website: 200, city: 120, state: 120, pincode: 20, hospital_address: 500,
};
function put(fields: CardFields, key: CardField, value?: string) {
  const clean = value?.trim().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  if (clean) fields[key] = { value: clean.slice(0, limits[key] ?? 200), confidence: 'high' };
}
function putPhones(fields: CardFields, numbers: string[]) {
  const phones = [...new Set(numbers.map(number => normalizeCardPhone(number.replace(/^tel:/i, '').split(';')[0])).filter(Boolean))];
  put(fields, 'mobile', phones[0] ?? undefined);
  put(fields, 'alternate_mobile', phones[1] ?? undefined);
}
function putAddress(fields: CardFields, address?: ContactAddress) {
  if (!address) return;
  put(fields, 'city', address.city);
  put(fields, 'state', address.region);
  put(fields, 'pincode', address.postalCode);
  put(fields, 'hospital_address', [...(address.addressLine ?? []), address.city, address.region, address.postalCode, address.country]
    .filter(Boolean).join(', '));
}
export function readPhoneContact(contact: PhoneContact): CardFields {
  const fields: CardFields = {};
  put(fields, 'contact', contact.name?.find(Boolean));
  put(fields, 'email', contact.email?.find(Boolean));
  putPhones(fields, contact.tel ?? []);
  putAddress(fields, contact.address?.[0]);
  return fields;
}

function splitEscaped(value: string, separator: string) {
  const parts = [''];
  for (const token of value.match(/\\[\s\S]|[\s\S]/g) ?? []) {
    if (token === separator) parts.push('');
    else parts[parts.length - 1] += token;
  }
  return parts;
}
const unescapeCard = (value: string) => value.replace(/\\([nN,;:\\"])/g, (_, letter: string) =>
  letter.toLowerCase() === 'n' ? '\n' : letter);

function decodeProperty(value: string, params: string) {
  if (!/ENCODING=QUOTED-PRINTABLE/i.test(params)) return value;
  const bytes: number[] = [];
  for (const token of value.match(/=[\da-f]{2}|./gi) ?? []) {
    if (/^=[\da-f]{2}$/i.test(token)) bytes.push(parseInt(token.slice(1), 16));
    else bytes.push(...new TextEncoder().encode(token));
  }
  try { return new TextDecoder(params.match(/CHARSET=([^;:]+)/i)?.[1] ?? 'utf-8').decode(Uint8Array.from(bytes)); }
  catch { return new TextDecoder().decode(Uint8Array.from(bytes)); }
}

function readStructuredCard(payload: string, mecard: boolean) {
  const vcard = payload.replace(/(ENCODING=QUOTED-PRINTABLE[^:\r\n]*:[^\r\n]*)(?:=\r?\n([^\r\n]*))+/gi,
    line => line.replace(/=\r?\n/g, '')).replace(/\r?\n[ \t]/g, '');
  const entries = new Map<string, string[]>();
  const lines = mecard ? splitEscaped(payload.slice(7), ';') : vcard.split(/\r?\n|\r/);
  for (const line of lines) {
    if (/^END:VCARD\s*$/i.test(line)) break;
    const colon = line.indexOf(':');
    if (colon < 1) continue;
    const header = line.slice(0, colon);
    const key = header.split(';')[0].split('.').at(-1)!.toUpperCase();
    const raw = decodeProperty(line.slice(colon + 1), header);
    entries.set(key, [...(entries.get(key) ?? []), raw]);
  }
  const raw = (key: string) => entries.get(key)?.find(value => value.trim());
  const first = (key: string) => unescapeCard(raw(key) ?? '');
  const parts = (key: string, separator: string) => splitEscaped(raw(key) ?? '', separator).map(unescapeCard);
  const fields: CardFields = {};
  const [family, given, middle, prefix, suffix] = parts('N', mecard ? ',' : ';');
  put(fields, 'contact', first('FN') || [prefix, given, middle, family, suffix].filter(Boolean).join(' '));
  put(fields, 'customer', mecard ? first('ORG') : parts('ORG', ';').filter(Boolean)[0]);
  put(fields, 'designation', first('TITLE'));
  putPhones(fields, (entries.get('TEL') ?? []).map(unescapeCard));
  put(fields, 'email', first('EMAIL').replace(/^mailto:/i, ''));
  const website = first('URL');
  if (website) put(fields, 'website', /^https?:\/\//i.test(website) ? website : /^www\./i.test(website) ? 'https://' + website : undefined);
  const [box, extended, street, city, region, postalCode, country] = parts('ADR', mecard ? ',' : ';');
  if (mecard && parts('ADR', ',').length < 3) put(fields, 'hospital_address', first('ADR'));
  else putAddress(fields, { addressLine: [box, extended, street], city, region, postalCode, country });
  return fields;
}

export function readLeadPayload(input: string): CardFields {
  const payload = input.replace(/^\uFEFF/, '').trim();
  const embeddedCard = payload.search(/^BEGIN:VCARD\s*$/im);
  if (embeddedCard >= 0) return readStructuredCard(payload.slice(embeddedCard), false);
  if (/^MECARD:/i.test(payload)) return readStructuredCard(payload, true);

  // Event links sometimes carry labeled fields in the query. Treat URLs as data and never fetch them.
  const url = payload.match(/https?:\/\/[^\s<>"']+/i)?.[0];
  const lines = payload.split(/\r?\n|\r/);
  const fields = readCardFields([lines.map(text => ({ text, confidence: 80 }))]);
  const keys: Record<string, CardField> = {
    name: 'contact', fullname: 'contact', contactname: 'contact', fn: 'contact', attendee: 'contact',
    hospital: 'customer', hospitalname: 'customer', institution: 'customer', organisation: 'customer', organization: 'customer',
    organisationname: 'customer', organizationname: 'customer', org: 'customer', employer: 'customer', company: 'customer',
    role: 'designation', designation: 'designation', title: 'designation', email: 'email',
    city: 'city', state: 'state', region: 'state', address: 'hospital_address', pincode: 'pincode',
  };
  const phones: string[] = [];
  const readLabel = (key: string, value: string) => {
    const canonical = key.toLowerCase().replace(/[^a-z]/g, '');
    if (/^(?:tel|telephone|phone|phonenumber|mobile|mobilenumber)$/.test(canonical)) phones.push(value);
    else if (Object.hasOwn(keys, canonical)) put(fields, keys[canonical], value);
  };
  for (const line of lines) {
    for (const part of line.split(/\s*[|;]\s*(?=[a-z][a-z _-]{1,24}\s*[:=])/i)) {
      const match = part.match(/^\s*([a-z][a-z _-]{1,24})\s*[:=]\s*(.+)$/i);
      if (match) readLabel(match[1], match[2]);
    }
  }
  if (url) {
    put(fields, 'website', url);
    try { new URL(url).searchParams.forEach((value, key) => readLabel(key, value)); } catch { /* Keep the printed text. */ }
  }
  if (phones.length) putPhones(fields, [...phones, fields.mobile?.value ?? '', fields.alternate_mobile?.value ?? '']);
  return fields;
}
