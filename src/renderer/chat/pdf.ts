import { GlobalWorkerOptions, getDocument } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

const MAX_PAGES = 20;
const PAGE_SIDE = 1568;

GlobalWorkerOptions.workerSrc = workerUrl;

export async function pdfPages(name: string, bytes: Uint8Array) {
  const task = getDocument({ data: bytes.slice() });
  try {
    const document = await task.promise.catch(() => {
      throw new Error(`${name} could not be read.`);
    });
    if (document.numPages > MAX_PAGES)
      throw new Error(`${name} has ${document.numPages} pages. Attach a PDF with ${MAX_PAGES} pages or fewer.`);
    const pages: Uint8Array[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const natural = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: PAGE_SIDE / Math.max(natural.width, natural.height) });
      const canvas = window.document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!png) throw new Error("The page could not be drawn.");
      pages.push(new Uint8Array(await png.arrayBuffer()));
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
