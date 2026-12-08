import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  ExternalLink,
  Eye,
  EyeOff,
  Hand,
  Highlighter,
  Loader2,
  PenTool,
  Pencil,
  Redo2,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist/types/src/display/api';
import { usePdfAnnotations } from '../hooks/usePdfAnnotations';
import { loadPdfJs } from '../lib/pdfJsLoader';
import {
  HIGHLIGHTER_COLORS,
  HIGHLIGHTER_OPACITY,
  HIGHLIGHTER_WIDTH_NORM,
  PEN_COLORS,
  PEN_THICKNESS_VALUES,
  type AnnotationInputMode,
  type AnnotationTool,
  type PdfAnnotationStroke,
  type PenThicknessPreset,
} from '../utils/pdfAnnotations';
import { PdfAnnotationCanvasLayer } from './PdfAnnotationCanvasLayer';

interface PdfCanvasViewerProps {
  pdfBytes: Uint8Array;
  fileName: string;
  temaNum?: number | null;
  fileId?: string | null;
  isFullscreen?: boolean;
}

interface PdfPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  containerWidth: number;
  zoom: number;
  maxPageWidth: number;
  strokes: PdfAnnotationStroke[];
  isAnnotating: boolean;
  inputMode: AnnotationInputMode;
  activeTool: AnnotationTool;
  activeColor: string;
  activeWidth: number;
  activeOpacity: number;
  showAnnotations: boolean;
  onAddStroke: (pageNumber: number, stroke: PdfAnnotationStroke) => void;
  onEraseStroke: (pageNumber: number, strokeId: string) => void;
  onInteractPage: (pageNumber: number) => void;
  onBecomeVisible: (pageNumber: number) => void;
}

const PdfPageCanvas: React.FC<PdfPageCanvasProps> = ({
  pdfDoc,
  pageNumber,
  containerWidth,
  zoom,
  maxPageWidth,
  strokes,
  isAnnotating,
  inputMode,
  activeTool,
  activeColor,
  activeWidth,
  activeOpacity,
  showAnnotations,
  onAddStroke,
  onEraseStroke,
  onInteractPage,
  onBecomeVisible,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [inView, setInView] = useState(pageNumber <= 2);
  const [rendered, setRendered] = useState(false);
  const [pageRatio, setPageRatio] = useState(1.414);
  const [renderedSize, setRenderedSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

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

        const cssWidth = Math.floor(viewport.width);
        const cssHeight = Math.floor(viewport.height);

        canvas.width = Math.floor(viewport.width * outputScale);
        canvas.height = Math.floor(viewport.height * outputScale);
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;

        setRenderedSize({ width: cssWidth, height: cssHeight });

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
        {rendered && renderedSize.width > 0 && renderedSize.height > 0 && (
          <PdfAnnotationCanvasLayer
            pageNumber={pageNumber}
            cssWidth={renderedSize.width}
            cssHeight={renderedSize.height}
            strokes={strokes}
            isAnnotating={isAnnotating}
            inputMode={inputMode}
            activeTool={activeTool}
            activeColor={activeColor}
            activeWidth={activeWidth}
            activeOpacity={activeOpacity}
            showAnnotations={showAnnotations}
            onAddStroke={onAddStroke}
            onEraseStroke={onEraseStroke}
            onInteractPage={onInteractPage}
          />
        )}
        {!rendered && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#111927]/85 text-slate-300 text-xs gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
            <span>Cargando página {pageNumber}...</span>
          </div>
        )}
      </div>
      <span className="mt-1.5 text-[11px] font-mono-num text-slate-400">
        Página {pageNumber}
        {strokes.length > 0 ? ` · ${strokes.length} ${strokes.length === 1 ? 'marca' : 'marcas'}` : ''}
      </span>
    </div>
  );
};

export const PdfCanvasViewer: React.FC<PdfCanvasViewerProps> = ({
  pdfBytes,
  fileName,
  temaNum = null,
  fileId = null,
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

  // Annotation mode & toolbar state (Solo lectura by default; Solo lápiz by default when annotating)
  const [isAnnotating, setIsAnnotating] = useState(false);
  const [inputMode, setInputMode] = useState<AnnotationInputMode>('pen_only');
  const [activeTool, setActiveTool] = useState<AnnotationTool>('highlighter');
  const [highlighterColor, setHighlighterColor] = useState<string>(HIGHLIGHTER_COLORS[0].hex);
  const [penColor, setPenColor] = useState<string>(PEN_COLORS[0].hex);
  const [penThickness, setPenThickness] = useState<PenThicknessPreset>('thin');
  const [showAnnotations, setShowAnnotations] = useState(true);
  const [confirmClearPage, setConfirmClearPage] = useState<number | null>(null);

  const {
    docId,
    pages: annotationsByPage,
    addStroke,
    eraseStroke,
    clearPage,
    undoPage,
    redoPage,
    canUndoPage,
    canRedoPage,
    flushNow,
  } = usePdfAnnotations({ temaNum, fileId, fileName });

  const prevPageRef = useRef<number>(currentPage);
  useEffect(() => {
    if (prevPageRef.current !== currentPage) {
      prevPageRef.current = currentPage;
      setConfirmClearPage(null);
      flushNow();
    }
  }, [currentPage, flushNow]);

  const handlePageVisible = useCallback((pageNum: number) => {
    setCurrentPage((prev) => (prev !== pageNum ? pageNum : prev));
  }, []);

  const handleInteractPage = useCallback((pageNum: number) => {
    setCurrentPage((prev) => (prev !== pageNum ? pageNum : prev));
  }, []);

  const toggleAnnotating = () => {
    setIsAnnotating((prev) => {
      const next = !prev;
      if (next) {
        // Default to palm-rejection "Solo lápiz" whenever entering annotation mode
        setInputMode('pen_only');
        setShowAnnotations(true);
      } else {
        setConfirmClearPage(null);
        flushNow();
      }
      return next;
    });
  };

  const exitToReadOnly = () => {
    setIsAnnotating(false);
    setConfirmClearPage(null);
    flushNow();
  };

  const activeColor = activeTool === 'highlighter' ? highlighterColor : penColor;
  const activeWidth =
    activeTool === 'highlighter'
      ? HIGHLIGHTER_WIDTH_NORM
      : PEN_THICKNESS_VALUES[penThickness].width;
  const activeOpacity = activeTool === 'highlighter' ? HIGHLIGHTER_OPACITY : 0.96;

  const currentPageStrokes = annotationsByPage[String(currentPage)] ?? [];
  const totalDocStrokes = Object.values(annotationsByPage).reduce(
    (sum, list) => sum + list.length,
    0
  );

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

        <div className="flex flex-wrap items-center gap-1.5">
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

          {!parseError && (
            <>
              <button
                type="button"
                onClick={toggleAnnotating}
                aria-pressed={isAnnotating}
                aria-label={
                  isAnnotating
                    ? 'Salir de anotaciones y volver a solo lectura'
                    : 'Activar capa de lápiz y subrayado'
                }
                data-testid="pdf-annotate-toggle"
                className={`min-h-[32px] px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                  isAnnotating
                    ? 'bg-amber-400 border-amber-300 text-slate-950 hover:bg-amber-300'
                    : 'bg-[#111927] border-[#223047] text-amber-300 hover:border-amber-400/60 hover:text-amber-200'
                }`}
              >
                <Pencil className="w-3.5 h-3.5 shrink-0" />
                <span>{isAnnotating ? 'Anotando' : 'Anotar'}</span>
                {!isAnnotating && totalDocStrokes > 0 && (
                  <span className="px-1 py-0.5 rounded bg-amber-400/20 text-[10px] font-mono-num text-amber-200 leading-none">
                    {totalDocStrokes}
                  </span>
                )}
              </button>

              {!isAnnotating && totalDocStrokes > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAnnotations((v) => !v)}
                  aria-pressed={!showAnnotations}
                  aria-label={showAnnotations ? 'Ocultar mis marcas' : 'Mostrar mis marcas'}
                  title={showAnnotations ? 'Ocultar mis marcas' : 'Mostrar mis marcas'}
                  data-testid="pdf-readonly-toggle-marks-btn"
                  className="min-h-[32px] min-w-[32px] rounded-lg bg-[#111927] border border-[#223047] text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
                >
                  {showAnnotations ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5 text-amber-300" />}
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={handleDownloadPdf}
            aria-label="Descargar PDF"
            className="min-h-[32px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] text-[11px] font-semibold text-sky-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Descargar</span>
          </button>
        </div>
      </div>

      {/* Compact Responsive Annotation Toolbar */}
      {isAnnotating && !parseError && (
        <div
          data-testid="pdf-annotation-toolbar"
          data-doc-id={docId}
          data-input-mode={inputMode}
          className="w-full max-w-full overflow-x-hidden px-2.5 sm:px-3 py-1.5 bg-[#0a101c] border-b border-[#223047] flex flex-col gap-1.5 shrink-0"
        >
          <div className="flex flex-wrap items-center gap-1.5 w-full max-w-full">
            {/* Drawing Tools */}
            <div className="inline-flex items-center rounded-lg bg-[#111927] border border-[#223047] p-0.5 gap-0.5">
              <button
                type="button"
                onClick={() => setActiveTool('highlighter')}
                aria-pressed={activeTool === 'highlighter'}
                aria-label="Subrayador translúcido"
                data-testid="pdf-tool-highlighter"
                className={`min-h-[30px] px-2 rounded-md text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  activeTool === 'highlighter'
                    ? 'bg-amber-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Highlighter className="w-3.5 h-3.5 shrink-0" />
                <span>Subrayar</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTool('pen')}
                aria-pressed={activeTool === 'pen'}
                aria-label="Bolígrafo fino"
                data-testid="pdf-tool-pen"
                className={`min-h-[30px] px-2 rounded-md text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  activeTool === 'pen'
                    ? 'bg-sky-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <PenTool className="w-3.5 h-3.5 shrink-0" />
                <span>Bolígrafo</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTool('eraser')}
                aria-pressed={activeTool === 'eraser'}
                aria-label="Goma inteligente por trazo"
                data-testid="pdf-tool-eraser"
                className={`min-h-[30px] px-2 rounded-md text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  activeTool === 'eraser'
                    ? 'bg-rose-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Eraser className="w-3.5 h-3.5 shrink-0" />
                <span>Goma</span>
              </button>
            </div>

            {/* Contextual Colors & Thickness */}
            {activeTool === 'highlighter' && (
              <div className="inline-flex items-center gap-1 px-1" role="group" aria-label="Colores de subrayador">
                {HIGHLIGHTER_COLORS.map((color) => {
                  const selected = highlighterColor === color.hex;
                  return (
                    <button
                      key={color.id}
                      type="button"
                      onClick={() => setHighlighterColor(color.hex)}
                      aria-label={`Color subrayador ${color.label}`}
                      aria-pressed={selected}
                      data-testid={`pdf-color-${color.id}`}
                      className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-transform ${
                        selected ? 'ring-2 ring-white ring-offset-1 ring-offset-[#0a101c] scale-105' : 'opacity-80 hover:opacity-100'
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-full block border border-black/25 ${color.swatchClass}`}
                      />
                    </button>
                  );
                })}
              </div>
            )}

            {activeTool === 'pen' && (
              <div className="inline-flex flex-wrap items-center gap-1.5">
                <div className="inline-flex items-center gap-1 px-1" role="group" aria-label="Colores de bolígrafo">
                  {PEN_COLORS.map((color) => {
                    const selected = penColor === color.hex;
                    return (
                      <button
                        key={color.id}
                        type="button"
                        onClick={() => setPenColor(color.hex)}
                        aria-label={`Color bolígrafo ${color.label}`}
                        aria-pressed={selected}
                        data-testid={`pdf-pen-color-${color.id}`}
                        className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-transform ${
                          selected ? 'ring-2 ring-white ring-offset-1 ring-offset-[#0a101c] scale-105' : 'opacity-85 hover:opacity-100'
                        }`}
                      >
                        <span
                          className={`w-5 h-5 rounded-full block border border-white/40 ${color.swatchClass}`}
                        />
                      </button>
                    );
                  })}
                </div>
                <div className="inline-flex items-center rounded-lg bg-[#111927] border border-[#223047] p-0.5 gap-0.5" role="group" aria-label="Grosor de bolígrafo">
                  {(['thin', 'medium', 'thick'] as PenThicknessPreset[]).map((preset) => {
                    const selected = penThickness === preset;
                    const dotSize = preset === 'thin' ? 'w-1.5 h-1.5' : preset === 'medium' ? 'w-2 h-2' : 'w-2.5 h-2.5';
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setPenThickness(preset)}
                        aria-label={`Grosor ${PEN_THICKNESS_VALUES[preset].label}`}
                        aria-pressed={selected}
                        data-testid={`pdf-thickness-${preset}`}
                        className={`min-h-[28px] px-2 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                          selected
                            ? 'bg-slate-200 text-slate-950'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        <span className={`rounded-full bg-current ${dotSize}`} />
                        <span>{PEN_THICKNESS_VALUES[preset].label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {activeTool === 'eraser' && (
              <span className="text-[11px] text-slate-300 px-1">
                Toca o arrastra sobre un trazo para borrarlo entero
              </span>
            )}

            {/* Palm Rejection Input Mode & Read-only */}
            <div className="inline-flex items-center gap-1 ml-auto sm:ml-0">
              <button
                type="button"
                onClick={() => setInputMode((m) => (m === 'pen_only' ? 'all' : 'pen_only'))}
                aria-pressed={inputMode === 'all'}
                aria-label={
                  inputMode === 'pen_only'
                    ? 'Modo Solo lápiz activo. Pulsa para permitir dedo o ratón'
                    : 'Dibujo con dedo o ratón activo. Pulsa para volver a Solo lápiz'
                }
                title={
                  inputMode === 'pen_only'
                    ? 'Rechazo de palma activo: solo el lápiz dibuja; dedo y palma hacen scroll y zoom'
                    : 'Dibujo con lápiz, dedo o ratón activo'
                }
                data-testid="pdf-input-mode-toggle"
                className={`min-h-[30px] px-2 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                  inputMode === 'pen_only'
                    ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/25'
                    : 'bg-amber-400/20 border-amber-400/60 text-amber-200 hover:bg-amber-400/30'
                }`}
              >
                {inputMode === 'pen_only' ? (
                  <>
                    <PenTool className="w-3.5 h-3.5 shrink-0" />
                    <span>Solo lápiz</span>
                  </>
                ) : (
                  <>
                    <Hand className="w-3.5 h-3.5 shrink-0" />
                    <span>Permitir dedo/ratón</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={exitToReadOnly}
                aria-label="Cambiar a modo solo lectura"
                title="Desactivar dibujo y ocultar barra de anotaciones"
                data-testid="pdf-readonly-btn"
                className="min-h-[30px] px-2 rounded-lg bg-[#111927] border border-[#223047] text-[11px] font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden md:inline">Solo lectura</span>
              </button>
            </div>

            {/* Per-page Undo / Redo / Visibility / Clear */}
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                disabled={!canUndoPage(currentPage)}
                onClick={() => undoPage(currentPage)}
                aria-label={`Deshacer en página ${currentPage}`}
                title="Deshacer último trazo de esta página"
                data-testid="pdf-undo-btn"
                className="min-h-[30px] min-w-[30px] rounded-lg bg-[#111927] border border-[#223047] text-slate-200 hover:text-white disabled:opacity-35 flex items-center justify-center cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!canRedoPage(currentPage)}
                onClick={() => redoPage(currentPage)}
                aria-label={`Rehacer en página ${currentPage}`}
                title="Rehacer en esta página"
                data-testid="pdf-redo-btn"
                className="min-h-[30px] min-w-[30px] rounded-lg bg-[#111927] border border-[#223047] text-slate-200 hover:text-white disabled:opacity-35 flex items-center justify-center cursor-pointer"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowAnnotations((v) => !v)}
                aria-pressed={!showAnnotations}
                aria-label={showAnnotations ? 'Ocultar mis marcas' : 'Mostrar mis marcas'}
                title={showAnnotations ? 'Ocultar mis marcas sin borrarlas' : 'Mostrar mis marcas'}
                data-testid="pdf-toggle-marks-btn"
                className={`min-h-[30px] px-2 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                  showAnnotations
                    ? 'bg-[#111927] border-[#223047] text-slate-200 hover:text-white'
                    : 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                }`}
              >
                {showAnnotations ? <Eye className="w-3.5 h-3.5 shrink-0" /> : <EyeOff className="w-3.5 h-3.5 shrink-0" />}
                <span className="hidden sm:inline">{showAnnotations ? 'Ocultar' : 'Mostrar'}</span>
              </button>
              <button
                type="button"
                disabled={currentPageStrokes.length === 0}
                onClick={() => setConfirmClearPage(currentPage)}
                aria-label={`Limpiar anotaciones de página ${currentPage}`}
                title={`Limpiar todas las marcas de la página ${currentPage}`}
                data-testid="pdf-clear-page-btn"
                className="min-h-[30px] px-2 rounded-lg bg-[#111927] border border-[#223047] hover:border-rose-400/60 text-rose-300 hover:text-rose-200 disabled:opacity-35 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Limpiar pág.</span>
              </button>
            </div>
          </div>

          {/* Inline Confirmation for Clear Page (never window.confirm) */}
          {confirmClearPage === currentPage && currentPageStrokes.length > 0 && (
            <div
              data-testid="pdf-clear-confirm-bar"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-rose-500/10 border border-rose-400/40 px-2.5 py-1.5 text-xs text-rose-100"
            >
              <span>
                ¿Borrar las <strong>{currentPageStrokes.length}</strong>{' '}
                {currentPageStrokes.length === 1 ? 'marca' : 'marcas'} de la página {currentPage}?
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    clearPage(currentPage);
                    setConfirmClearPage(null);
                  }}
                  data-testid="pdf-confirm-clear-btn"
                  className="min-h-[28px] px-2.5 rounded-md bg-rose-500 hover:bg-rose-400 text-white text-[11px] font-bold cursor-pointer"
                >
                  Confirmar borrado
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearPage(null)}
                  data-testid="pdf-cancel-clear-btn"
                  className="min-h-[28px] px-2.5 rounded-md bg-[#111927] border border-[#223047] text-slate-200 hover:text-white text-[11px] font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </div>
      )}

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
              strokes={annotationsByPage[String(pageNum)] ?? []}
              isAnnotating={isAnnotating}
              inputMode={inputMode}
              activeTool={activeTool}
              activeColor={activeColor}
              activeWidth={activeWidth}
              activeOpacity={activeOpacity}
              showAnnotations={showAnnotations}
              onAddStroke={addStroke}
              onEraseStroke={eraseStroke}
              onInteractPage={handleInteractPage}
              onBecomeVisible={handlePageVisible}
            />
          ))}
      </div>
    </div>
  );
};
