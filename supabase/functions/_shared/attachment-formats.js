export const attachmentFormats = Object.freeze({
  pdf: 'application/pdf',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg',
  png: 'image/png', apng: 'image/apng',
  webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp',
  tif: 'image/tiff', tiff: 'image/tiff', ico: 'image/vnd.microsoft.icon',
  avif: 'image/avif', heic: 'image/heic', heif: 'image/heif',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
});

export const attachmentAccept = Object.keys(attachmentFormats).map(ext => `.${ext}`).join(',');

export function attachmentMime(name) {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return extension && Object.hasOwn(attachmentFormats, extension) ? attachmentFormats[extension] : undefined;
}
