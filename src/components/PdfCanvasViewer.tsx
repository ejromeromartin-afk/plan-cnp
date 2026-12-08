import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Loader2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist/types/src/display/api';
import { loadPdfJs } from '../lib/pdfJsLoader';

interface PdfCanvasViewerProps {
  pdfBytes: Uint8Array;
  fileName: string;
  isFullscreen?: boolean;
}

interface PdfPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  containerWidth: number;
  zoom: number;
  maxPageWidth: number;
  onBecomeVisible: (pageNumber: number) => void;
}

const PdfPageCanvas: React.FC<PdfPageCanvasProps> = ({
  pdfDoc,
  pageNumber,
  containerWidth,
  zoom,
  maxPageWidth,
  onBecomeVisible,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [inView, setInView] = useState(pageNumber <= 2);
  const [rendered, setRendered] = useState(false);
  const [pageRatio, setPageRatio] = useState(1.414);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setInView(true);
            if (entry.intersectionRatio >= 0.25) {
              onBecomeVisible(pageNumber);
            }
          }
        }
      },
      { rootMargin: '420px 0px', threshold: [0.01, 0.25, 0.6] }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [pageNumber, onBecomeVisible]);

  useEffect(() => {
    if (!inView || containerWidth <= 0) return;

    let cancelled = false;
    let renderTask: RenderTask | null = null;

    const renderPage = async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        setPageRatio(baseViewport.height / Math.max(1, baseViewport.width));

        const targetCssWidth = Math.max(240, Math.min(containerWidth - 20, maxPageWidth)) * zoom;
        const cssScale = targetCssWidth / Math.max(1, baseViewport.width);
        const outputScale = Math.min(window.devicePixelRatio || 1, 2);

        const viewport = page.getViewport({ scale: cssScale });
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;

        const context = canvas.getContext('2d');
        if (!context) return;

        canvas.width = Math.floor(viewport.width * outputScale);
        canvas.height = Math.floor(viewport.height * outputScale);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const transform =
          outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined;

        renderTask = page.render({
          canvasContext: context,
          viewport,
          transform,
          canvas,
        });

        await renderTask.promise;
        if (!cancelled) {
          setRendered(true);
        }
      } catch (err: unknown) {
        const name = (err as { name?: string })?.name;
        if (name !== 'RenderingCancelledException' && !cancelled) {
          // Ignore transient cancellations on fast zoom/scroll
        }
      }
    };

    void renderPage();

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // Ignore
        }
      }
    };
  }, [pdfDoc, pageNumber, containerWidth, zoom, maxPageWidth, inView]);

  const estimatedWidth = Math.max(240, Math.min(containerWidth - 20, maxPageWidth)) * zoom;
  const estimatedHeight = Math.round(estimatedWidth * pageRatio);

  return (
    <div
      ref={wrapperRef}
      data-pdf-page={pageNumber}
      className="mx-auto flex flex-col items-center"
    >
      <div
        className="relative rounded-lg overflow-hidden bg-white shadow-xl border border-[#223047]"
        style={
          !rendered
            ? { width: `${Math.floor(estimatedWidth)}px`, minHeight: `${estimatedHeight}px` }
            : undefined
        }
      >
        <canvas
          ref={canvasRef}
          data-testid={`pdf-page-canvas-${pageNumber}`}
          className="block bg-white"
        />
        {!rendered && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#111927]/85 text-slate-300 text-xs gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
            <span>Cargando página {pageNumber}...</span>
          </div>
        )}
      </div>
      <span className="mt-1.5 text-[11px] font-mono-num text-slate-400">
        Página {pageNumber}
      </span>
    </div>
  );
};

export const PdfCanvasViewer: React.FC<PdfCanvasViewerProps> = ({
  pdfBytes,
  fileName,
  isFullscreen = false,
}) => {
  const maxPageWidth = isFullscreen ? 1280 : 960;
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [containerWidth, setContainerWidth] = useState(760);
  const [loading, setLoading] = useState(true);
  const [parseError, setParseError] = useState<string | null>(null);
  const [fallbackBlobUrl, setFallbackBlobUrl] = useState<string | null>(null);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const next = el.clientWidth;
      if (next > 100) setContainerWidth(next);
    };
    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  useEffect(() => {
    let active = true;
    let loadedDoc: PDFDocumentProxy | null = null;
    let loadingTask: { promise: Promise<PDFDocumentProxy>; destroy: () => Promise<void> } | null =
      null;

    setLoading(true);
    setParseError(null);
    setPdfDoc(null);
    setNumPages(0);
    setCurrentPage(1);

    // Clone buffer so PDF.js worker transfer never detaches the caller's Uint8Array
    const dataCopy = new Uint8Array(pdfBytes.byteLength);
    dataCopy.set(pdfBytes);

    void loadPdfJs()
      .then((pdfjsLib) => {
        if (!active) return null;
        loadingTask = pdfjsLib.getDocument({ data: dataCopy });
        return loadingTask.promise;
      })
      .then((doc) => {
        if (!doc) return;
        if (!active) {
          void loadingTask?.destroy().catch(() => {});
          return;
        }
        loadedDoc = doc;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setParseError(
          err instanceof Error
            ? `No se pudo leer este PDF (${err.message}).`
            : 'No se pudo leer este archivo PDF.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (loadedDoc) {
        void loadedDoc.cleanup().catch(() => {});
      }
      if (loadingTask) {
        void loadingTask.destroy().catch(() => {});
      }
    };
  }, [pdfBytes]);

  useEffect(() => {
    if (!parseError) {
      setFallbackBlobUrl(null);
      return;
    }
    const copy = new Uint8Array(pdfBytes.byteLength);
    copy.set(pdfBytes);
    const blob = new Blob([copy], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    setFallbackBlobUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [parseError, pdfBytes]);

  const scrollToPage = (targetPage: number) => {
    const clamped = Math.max(1, Math.min(numPages, targetPage));
    setCurrentPage(clamped);
    const el = scrollContainerRef.current?.querySelector<HTMLElement>(
      `[data-pdf-page="${clamped}"]`
    );
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleDownloadPdf = () => {
    const copy = new Uint8Array(pdfBytes.byteLength);
    copy.set(pdfBytes);
    const blob = new Blob([copy], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName.toLowerCase().endsWith('.pdf') ? fileName : `${fileName}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const pageNumbers = Array.from({ length: numPages }, (_, i) => i + 1);

  return (
    <div className="flex flex-col h-full w-full max-w-full overflow-hidden overflow-x-hidden">
      {/* Compact PDF Toolbar */}
      <div className="w-full max-w-full px-3 py-2 bg-[#0d1422] border-b border-[#223047] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={currentPage <= 1 || numPages === 0}
            onClick={() => scrollToPage(currentPage - 1)}
            aria-label="Página anterior"
            className="min-h-[32px] min-w-[32px] rounded-lg bg-[#111927] border border-[#223047] text-slate-300 hover:text-white disabled:opacity-40 flex items-center justify-center cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span
            data-testid="pdf-page-indicator"
            className="px-2 text-xs font-mono-num text-slate-200 whitespace-nowrap"
          >
            Pág. {numPages > 0 ? currentPage : 0} / {numPages}
          </span>
          <button
            type="button"
            disabled={currentPage >= numPages || numPages === 0}
            onClick={() => scrollToPage(currentPage + 1)}
            aria-label="Página siguiente"
            className="min-h-[32px] min-w-[32px] rounded-lg bg-[#111927] border border-[#223047] text-slate-300 hover:text-white disabled:opacity-40 flex items-center justify-center cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={zoom <= 0.6}
            onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
            aria-label="Reducir zoom"
            className="min-h-[32px] min-w-[32px] rounded-lg bg-[#111927] border border-[#223047] text-slate-300 hover:text-white disabled:opacity-40 flex items-center justify-center cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            aria-label="Restablecer zoom al 100%"
            className="min-h-[32px] px-2 rounded-lg bg-[#111927] border border-[#223047] text-[11px] font-mono-num text-slate-200 hover:text-white cursor-pointer"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            disabled={zoom >= 2.2}
            onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
            aria-label="Aumentar zoom"
            className="min-h-[32px] min-w-[32px] rounded-lg bg-[#111927] border border-[#223047] text-slate-300 hover:text-white disabled:opacity-40 flex items-center justify-center cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleDownloadPdf}
            className="min-h-[32px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] text-[11px] font-semibold text-sky-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Descargar</span>
          </button>
        </div>
      </div>

      {/* Scrollable Canvas Pages */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-auto bg-[#070b13] px-2.5 sm:px-3 py-4 pb-safe space-y-5"
      >
        {loading && (
          <div className="h-full min-h-[240px] flex flex-col items-center justify-center gap-2 text-slate-300 text-xs">
            <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
            <span>Renderizando páginas del PDF...</span>
          </div>
        )}

        {!loading && parseError && (
          <div
            data-testid="pdf-native-fallback"
            className="h-full min-h-[420px] flex flex-col gap-2.5"
          >
            <div className="rounded-xl bg-amber-500/10 border border-amber-400/35 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-amber-200">
                <strong className="font-bold">Visor nativo activo:</strong> el motor PDF.js no pudo cargar este módulo, mostrando el documento directamente con el visor del navegador.
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {fallbackBlobUrl && (
                  <a
                    href={fallbackBlobUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="pdf-fallback-open-tab"
                    className="min-h-[34px] px-3 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Abrir en pestaña nueva
                  </a>
                )}
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="min-h-[34px] px-3 rounded-lg bg-[#111927] border border-[#223047] hover:border-sky-400 text-sky-300 hover:text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Descargar
                </button>
              </div>
            </div>

            {fallbackBlobUrl ? (
              <iframe
                src={fallbackBlobUrl}
                title={fileName}
                data-testid="pdf-native-fallback-iframe"
                className="flex-1 w-full min-h-[460px] rounded-xl border border-[#223047] bg-white"
              />
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
                <p className="text-sm text-rose-300 max-w-md">{parseError}</p>
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="min-h-[40px] px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-4 h-4" /> Descargar PDF para abrir en tu dispositivo
                </button>
              </div>
            )}
          </div>
        )}

        {!loading &&
          !parseError &&
          pdfDoc &&
          pageNumbers.map((pageNum) => (
            <PdfPageCanvas
              key={pageNum}
              pdfDoc={pdfDoc}
              pageNumber={pageNum}
              containerWidth={containerWidth}
              zoom={zoom}
              maxPageWidth={maxPageWidth}
              onBecomeVisible={setCurrentPage}
            />
          ))}
      </div>
    </div>
  );
};
