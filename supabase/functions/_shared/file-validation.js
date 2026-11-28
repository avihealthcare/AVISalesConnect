// Preliminary byte/type/size check for a future trusted upload worker.
// A matching signature is not malware scanning or proof of a safe file.
const MIB = 1024 * 1024;
const signatures = [
  { mime: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] },
  { mime: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
];

const zipMime = 'application/zip';
const wordMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const excelMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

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
export function inspectUpload({ bytes, declaredMime, purpose }) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('File bytes are required');
  const maxBytes = limitForPurpose(purpose);
  if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) throw new Error('File size is not allowed');
  const detected = signatures.find(({ bytes: signature }) => signature.every((byte, i) => bytes[i] === byte));
  const archive = purpose === 'tender_document' && [zipMime,wordMime,excelMime].includes(declaredMime)
    && validTenderArchive(bytes, declaredMime);
  if ((!detected || detected.mime !== declaredMime) && !archive) throw new Error('File type does not match an allowed signature');
  return { detectedMime: declaredMime, sizeBytes: bytes.byteLength, scanStatus: 'pending' };
}

function limitForPurpose(purpose) {
  if (purpose !== 'receipt' && purpose !== 'business_document' && purpose !== 'tender_document') throw new Error('Unsupported file purpose');
  return (purpose === 'receipt' ? 10 : purpose === 'tender_document' ? 50 : 25) * MIB;
}

/** Read only the reserved number of bytes before handing a bounded buffer to quarantine. */
export async function readReservedUpload({ stream, declaredMime, declaredSize, purpose }) {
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

    const inspection = inspectUpload({ bytes, declaredMime, purpose });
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
