import { createWorker, OEM, PSM, type Worker } from 'tesseract.js';
import { readCardFields, type CardLine } from './cardText';

function recognitionScore(lines: CardLine[]) {
  const fields = readCardFields([lines]);
  return lines.reduce((score, line) => score + Math.max(0, line.confidence - 45) *
    Math.min(45, (line.text.match(/[a-z0-9]/gi) ?? []).length) / 100, 0) +
    Object.values(fields).reduce((score, field) => score + (field.confidence === 'high' ? 18 : field.confidence === 'medium' ? 9 : 2), 0) +
    (fields.contact ? 28 : 0) + (fields.customer ? 28 : 0);
}

async function readSide(worker: Worker, image: HTMLCanvasElement, isStopped: () => boolean) {
  let best: CardLine[] = [];
  let bestScore = -1;
  // Read the original pixels and all quarter turns, independent of photo aspect ratio.
  const canvas = document.createElement('canvas');
  for (const turn of [0, 1, 3, 2]) {
    if (isStopped()) throw new Error('OCR stopped');
    canvas.width = turn % 2 ? image.height : image.width;
    canvas.height = turn % 2 ? image.width : image.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('OCR image preparation failed');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate(turn * Math.PI / 2);
    context.drawImage(image, -image.width / 2, -image.height / 2);
    const { data } = await worker.recognize(canvas, {}, { blocks: true });
    const lines = (data.blocks ?? []).flatMap(block => block.paragraphs.flatMap(paragraph =>
      paragraph.lines.map(line => ({ text: line.text, confidence: line.confidence, height: line.bbox.y1 - line.bbox.y0 }))));
    const score = recognitionScore(lines);
    if (score > bestScore) { bestScore = score; best = lines; }
    // A recognized name, organization and reply route are reliable evidence of orientation.
    const fields = readCardFields([lines]);
    if ([fields.customer,fields.contact,fields.email??fields.mobile].every(field=>field?.confidence==='high')) return lines;
  }
  return best;
}

export async function extractCardFields(sides: HTMLCanvasElement[], onSide: (side: number, total: number) => void, receipt=false) {
  const assets = new URL('/card-ocr/', window.location.origin);
  let worker: Worker | undefined;
  let stopped = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const failed = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => reject(new Error('OCR timed out')), 90_000);
  });
  const extract = async () => {
    const started = await createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: new URL('worker.min.js', assets).href,
      corePath: new URL('tesseract-core-lstm.wasm.js', assets).href,
      langPath: assets.href,
      workerBlobURL: false,
      errorHandler: () => undefined,
    });
    if (stopped) {
      await started.terminate();
      throw new Error('OCR stopped');
    }
    worker = started;
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    if(receipt){
      await worker.setParameters({tessedit_pageseg_mode:PSM.AUTO});
      return {fields:readCardFields([]),rawText:(await worker.recognize(sides[0])).data.text};
    }
    const lines = [];
    for (const [index, side] of sides.entries()) {
      onSide(index + 1, sides.length);
      lines.push(await readSide(worker, side, () => stopped));
    }
    return { fields:readCardFields(lines), rawText:lines.map(side=>side.map(line=>line.text.trim()).join('\n')).join('\n\n') };
  };
  try {
    return await Promise.race([extract(), failed]);
  } finally {
    stopped = true;
    clearTimeout(timeout);
    await worker?.terminate();
  }
}
