export async function decodeCaptureImage(file: File, maxDimension=2000) {
  const load = async (blob: Blob) => {
    const url = URL.createObjectURL(blob);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      return image;
    } finally { URL.revokeObjectURL(url); }
  };
  function rasterize(image: CanvasImageSource, width: number, height: number) {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, maxDimension / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image previews are unavailable in this browser.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
  async function oriented(blob: Blob) {
    if (typeof createImageBitmap === 'function') {
      try {
        const image = await createImageBitmap(blob, { imageOrientation: 'from-image' });
        try { return rasterize(image, image.width, image.height); }
        finally { image.close(); }
      } catch { /* Native image decode is also EXIF-aware on iOS. */ }
    }
    const image = await load(blob);
    return rasterize(image, image.naturalWidth, image.naturalHeight);
  }
  try { return await oriented(file); }
  catch (error) {
    if (!/hei[cf]/i.test(file.type) && !/\.hei[cf]$/i.test(file.name)) throw error;
    const { heicTo } = await import('heic-to/csp');
    return oriented(await heicTo({ blob:file, type:'image/jpeg', quality:0.94 }));
  }
}
