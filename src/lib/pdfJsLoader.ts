import pdfjsWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

type PdfJsModule = typeof import('pdfjs-dist');

let cachedPdfJsPromise: Promise<PdfJsModule> | null = null;

/**
 * Lazily loads the Safari/iOS-compatible legacy build of pdfjs-dist ONLY when
 * the user actually reads or previews a PDF. Keeping pdfjs-dist out of the main
 * entry bundle prevents iOS Safari boot crashes and dramatically speeds up app launch.
 */
export function loadPdfJs(): Promise<PdfJsModule> {
  if (!cachedPdfJsPromise) {
    cachedPdfJsPromise = (import('pdfjs-dist/legacy/build/pdf.mjs') as Promise<PdfJsModule>)
      .then((mod) => {
        if (mod.GlobalWorkerOptions && !mod.GlobalWorkerOptions.workerSrc) {
          mod.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;
        }
        return mod;
      })
      .catch((err) => {
        cachedPdfJsPromise = null;
        throw err;
      });
  }
  return cachedPdfJsPromise;
}
