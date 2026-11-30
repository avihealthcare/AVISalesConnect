// Verify file format and size in the trusted upload worker.
const MIB = 1024 * 1024;
const signatures = [
  { mime: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  { mime: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  { mime: 'image/apng', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: 'image/gif', bytes: [71, 73, 70, 56, 55, 97] },
  { mime: 'image/gif', bytes: [71, 73, 70, 56, 57, 97] },
  { mime: 'image/bmp', bytes: [0x42, 0x4d] },
  { mime: 'image/tiff', bytes: [0x49, 0x49, 0x2a, 0] },
  { mime: 'image/tiff', bytes: [0x4d, 0x4d, 0, 0x2a] },
  { mime: 'image/vnd.microsoft.icon', bytes: [0, 0, 1, 0] },
];

const zipMime = 'application/zip';
const wordMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const excelMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function validWebp(bytes) {
  if (bytes.length < 20) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = 0x52494646;
  const webp = 0x57454250;
  if (view.getUint32(0) !== riff || view.getUint32(8) !== webp || view.getUint32(4, true) !== bytes.length - 8) return false;
  const type = String.fromCharCode(...bytes.subarray(12, 16));
  const chunkSize = view.getUint32(16, true);
  if (20 + chunkSize + (chunkSize % 2) > bytes.length) return false;
  switch (type) {
    case 'VP8 ': return chunkSize >= 10 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a;
    case 'VP8L': return chunkSize >= 5 && bytes[20] === 0x2f;
    case 'VP8X': return chunkSize === 10 && bytes.length > 30;
    default: return false;
  }
}

function validModernImage(bytes, mime) {
  if (bytes.length < 24 || String.fromCharCode(...bytes.subarray(4, 8)) !== 'ftyp') return false;
  const end = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  if (end < 16 || end > Math.min(bytes.length, 4096) || end % 4) return false;
  const brands = new Set([String.fromCharCode(...bytes.subarray(8, 12))]);
  for (let offset = 16; offset < end; offset += 4) {
    brands.add(String.fromCharCode(...bytes.subarray(offset, offset + 4)));
  }
  if (brands.has('avif') || brands.has('avis')) return mime === 'image/avif';
  if (['heic', 'heix', 'hevc', 'hevx', 'heis', 'heim'].some(brand => brands.has(brand))) {
    return mime === 'image/heic' || mime === 'image/heif';
  }
  return mime === 'image/heif' && (brands.has('mif1') || brands.has('msf1'));
}

/** Validate container boundaries and OOXML identity without expanding the archive. */
function validTenderArchive(bytes, mime) {
  if (bytes.length < 22) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x04034b50) return false;
  const decoder = new TextDecoder();
  let end = bytes.length - 22;
  const lower = Math.max(0, end - 65535);
  while (end >= lower && (view.getUint32(end, true) !== 0x06054b50 ||
    end + 22 + view.getUint16(end + 20, true) !== bytes.length)) end--;
  if (end < lower) return false;
  const count = view.getUint16(end + 10, true);
  if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true) ||
    view.getUint16(end + 8, true) !== count || count < 1 || count > 1000) return false;
  let cursor = view.getUint32(end + 16, true);
  if (cursor + view.getUint32(end + 12, true) !== end) return false;
  const names = new Set();
  let expanded = 0;
  for (let entry = 0; entry < count; entry++) {
    if (cursor + 46 > end || view.getUint32(cursor, true) !== 0x02014b50) return false;
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compressed = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extra = view.getUint16(cursor + 30, true);
    const comment = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const next = cursor + 46 + nameLength + extra + comment;
    expanded += view.getUint32(cursor + 24, true);
    if (flags & 1 || ![0,8].includes(method) || next > end || expanded > 200 * MIB ||
      localOffset + 30 > cursor || view.getUint32(localOffset, true) !== 0x04034b50) return false;
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localName = decoder.decode(bytes.subarray(localOffset + 30, localOffset + 30 + localNameLength));
    if (!name || name !== localName || name.startsWith('/') || name.includes('\\') || name.includes('\0')
      || name.split('/').includes('..') || names.has(name) ||
      localOffset + 30 + localNameLength + view.getUint16(localOffset + 28, true) + compressed > cursor) return false;
    names.add(name);
    cursor = next;
  }
  if (cursor !== end) return false;
  if (mime === zipMime) return true;
  return names.has('[Content_Types].xml') && (mime === wordMime ? names.has('word/document.xml') : names.has('xl/workbook.xml'))
    && ![...names].some(name => name.toLowerCase().endsWith('vbaproject.bin'));
}

/** Only call in a trusted server after enforcing a streaming input size limit. */
export function inspectUpload({ bytes, declaredMime, purpose, legacy = false }) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('File bytes are required');
  const maxBytes = limitForPurpose(purpose);
  if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) throw new Error('File size is not allowed');
  const detected = signatures.some(({ mime, bytes: signature }) => mime === declaredMime && signature.every((byte, i) => bytes[i] === byte));
  const archive = ([wordMime,excelMime].includes(declaredMime) || legacy && purpose === 'tender_document' && declaredMime === zipMime)
    && validTenderArchive(bytes, declaredMime);
  const webp = declaredMime === 'image/webp' && validWebp(bytes);
  const modern = ['image/avif','image/heic','image/heif'].includes(declaredMime) && validModernImage(bytes, declaredMime);
  if (!detected && !archive && !webp && !modern) throw new Error('File type does not match an allowed signature');
  return { detectedMime: declaredMime, sizeBytes: bytes.byteLength };
}

function limitForPurpose(purpose) {
  if (purpose !== 'receipt' && purpose !== 'business_document' && purpose !== 'tender_document') throw new Error('Unsupported file purpose');
  return (purpose === 'receipt' ? 10 : purpose === 'tender_document' ? 50 : 25) * MIB;
}

/** Read only the reserved number of bytes before handing a bounded buffer to quarantine. */
export async function readReservedUpload({ stream, declaredMime, declaredSize, purpose, legacy = false }) {
  const reader = stream.getReader();
  try {
    if (!Number.isSafeInteger(declaredSize) || declaredSize < 1 || declaredSize > limitForPurpose(purpose)) {
      throw new Error('File size is not allowed');
    }
    const bytes = new Uint8Array(declaredSize);
    let offset = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array)) throw new TypeError('File bytes are required');
      if (value.byteLength > bytes.byteLength - offset) {
        throw new Error('File size does not match the reservation');
      }
      bytes.set(value, offset);
      offset += value.byteLength;
    }
    if (offset !== declaredSize) throw new Error('File size does not match the reservation');

    const inspection = inspectUpload({ bytes, declaredMime, purpose, legacy });
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    return { ...inspection, bytes, sha256 };
  } catch (error) {
    // Start cancellation without waiting for a producer that may never acknowledge it.
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
