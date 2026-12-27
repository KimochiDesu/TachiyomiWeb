// PDFs picked on this device: kept whole in this browser, each page drawn when it's read (pdf.js, loaded only then).
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { db } from '../db';

/** The file is one row of db.pages, beside the pages of other chapters. */
export const pdfFileId = (chapterId: string) => `pdf:${chapterId}`;

export async function openPdf(file: Blob): Promise<PDFDocumentProxy> {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const base = `${location.origin}/pdfjs`;
  try {
    return await pdfjs.getDocument({ data: await file.arrayBuffer(), cMapUrl: `${base}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${base}/standard_fonts/`, wasmUrl: `${base}/wasm/` }).promise;
  } catch (e) {
    throw new Error((e as Error).name === 'PasswordException' ? 'This PDF is locked with a password: save it without one first' : "This PDF can't be read: the file may be damaged");
  }
}

/** A page as a picture, sharp enough to zoom in. */
export async function drawPdfPage(doc: PDFDocumentProxy, index: number): Promise<Blob> {
  const page = await doc.getPage(index + 1);
  const size = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(1800 / size.width, Math.sqrt(9e6 / (size.width * size.height))) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  await page.render({ canvas, viewport, background: '#fff' }).promise;
  page.cleanup();
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.92));
  canvas.width = 0; // Safari keeps the memory of a canvas for a while
  if (!blob) throw new Error("This page couldn't be drawn");
  return blob;
}

let open: { id: string; doc: Promise<PDFDocumentProxy> } | undefined;

/** The picture for `pdf-page:<chapter id>#<index>`. The PDF last read stays open. */
export async function pdfPage(ref: string): Promise<Blob> {
  const [, id, index] = ref.match(/^pdf-page:(.*)#(\d+)$/)!;
  if (open?.id !== id) {
    void open?.doc.then((d) => d.loadingTask.destroy()).catch(() => {});
    const doc = db.pages.get(pdfFileId(id)).then((f) => {
      if (!f) throw new Error('This file is no longer on this device');
      return openPdf(f.blob);
    });
    open = { id, doc };
    doc.catch(() => (open = undefined));
  }
  return drawPdfPage(await open.doc, Number(index));
}
