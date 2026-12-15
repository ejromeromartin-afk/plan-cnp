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
  Highlighter,
  Loader2,
  Minus,
  Palette,
  PenTool,
  Pencil,
  Plus,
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
  clampEraserWidth,
  clampHighlighterWidth,
  clampPenWidth,
  ERASER_THICKNESS_VALUES,
  ERASER_WIDTH_MAX,
  ERASER_WIDTH_MIN,
  ERASER_WIDTH_STEP,
  formatTipSizeMm,
  HIGHLIGHTER_COLORS,
  HIGHLIGHTER_OPACITY,
  HIGHLIGHTER_THICKNESS_VALUES,
  HIGHLIGHTER_WIDTH_MAX,
  HIGHLIGHTER_WIDTH_MIN,
  HIGHLIGHTER_WIDTH_STEP,
  loadAnnotationToolPrefs,
  PEN_COLORS,
  PEN_THICKNESS_VALUES,
  PEN_WIDTH_MAX,
  PEN_WIDTH_MIN,
  PEN_WIDTH_STEP,
  saveAnnotationToolPrefs,
  type AnnotationTool,
  type EraserThicknessPreset,
  type HighlighterThicknessPreset,
  type PdfAnnotationStroke,
  type PenThicknessPreset,
} from '../utils/pdfAnnotations';
import {
  PDF_MAX_ZOOM,
  PDF_MIN_ZOOM,
  computeClampedPinchZoom,
  computePinchGeometry,
  computeSafeCanvasBackingScale,
  computeZoomedScrollPosition,
  createPalmRejectionTracker,
  stepPdfZoom,
  type PalmRejectionTracker,
  type TouchPoint,
} from '../utils/pdfTouchGestures';
import { PdfAnnotationCanvasLayer } from './PdfAnnotationCanvasLayer';

const ZOOM_MENU_PRESETS = [1, 1.5, 2.5, 4, 6, 8] as const;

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
  activeTool: AnnotationTool;
  activeColor: string;
  activeWidth: number;
  activeOpacity: number;
  showAnnotations: boolean;
  palmTracker: PalmRejectionTracker;
  onAddStroke: (pageNumber: number, stroke: PdfAnnotationStroke) => void;
  onReplaceStrokes: (pageNumber: number, nextStrokes: PdfAnnotationStroke[]) => void;
  onEraseStrokes: (pageNumber: number, strokeIds: string[]) => void;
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
  activeTool,
  activeColor,
  activeWidth,
  activeOpacity,
  showAnnotations,
  palmTracker,
  onAddStroke,
  onReplaceStrokes,
  onEraseStrokes,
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
        const rawOutputScale = Math.min(window.devicePixelRatio || 1, 2);

        const viewport = page.getViewport({ scale: cssScale });
        const outputScale = computeSafeCanvasBackingScale(
          viewport.width,
          viewport.height,
          rawOutputScale
        );
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;

        const context = canvas.getContext('2d');
        if (!context) return;

        const cssWidth = Math.floor(viewport.width);
        const cssHeight = Math.floor(viewport.height);

        canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
        canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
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
        className={`relative rounded-lg overflow-hidden bg-white shadow-xl border border-[#223047] ${
          isAnnotating ? 'touch-none' : '[touch-action:pan-x_pan-y_pinch-zoom]'
        }`}
        style={
          rendered && renderedSize.width > 0 && renderedSize.height > 0
            ? {
                width: `${renderedSize.width}px`,
                height: `${renderedSize.height}px`,
                touchAction: isAnnotating ? 'none' : 'pan-x pan-y pinch-zoom',
              }
            : {
                width: `${Math.floor(estimatedWidth)}px`,
                minHeight: `${estimatedHeight}px`,
                touchAction: isAnnotating ? 'none' : 'pan-x pan-y pinch-zoom',
              }
        }
      >
        <canvas
          ref={canvasRef}
          data-testid={`pdf-page-canvas-${pageNumber}`}
          className="relative z-0 block bg-white"
        />
        {rendered && renderedSize.width > 0 && renderedSize.height > 0 && (
          <PdfAnnotationCanvasLayer
            pageNumber={pageNumber}
            cssWidth={renderedSize.width}
            cssHeight={renderedSize.height}
            strokes={strokes}
            isAnnotating={isAnnotating}
            activeTool={activeTool}
            activeColor={activeColor}
            activeWidth={activeWidth}
            activeOpacity={activeOpacity}
            showAnnotations={showAnnotations}
            palmTracker={palmTracker}
            onAddStroke={onAddStroke}
            onReplaceStrokes={onReplaceStrokes}
            onEraseStrokes={onEraseStrokes}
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
  const pagesContentRef = useRef<HTMLDivElement | null>(null);
  const palmTrackerRef = useRef<PalmRejectionTracker>(createPalmRejectionTracker());
  const touchPointsRef = useRef<Map<number, TouchPoint>>(new Map());
  const panLastRef = useRef<{ id: number; x: number; y: number; time: number } | null>(null);
  const velocityRef = useRef<{ vx: number; vy: number }>({ vx: 0, vy: 0 });
  const inertiaRafRef = useRef<number | null>(null);
  const pinchStateRef = useRef<{
    startDistance: number;
    startZoom: number;
    lastZoom: number;
    startMidX: number;
    startMidY: number;
    lastPanDx: number;
    lastPanDy: number;
    startScrollLeft: number;
    startScrollTop: number;
    focalX: number;
    focalY: number;
    contentOriginX: number;
    contentOriginY: number;
  } | null>(null);
  const pendingScrollRef = useRef<{ scrollLeft: number; scrollTop: number } | null>(null);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const [containerWidth, setContainerWidth] = useState(760);
  const [loading, setLoading] = useState(true);
  const [parseError, setParseError] = useState<string | null>(null);
  const [fallbackBlobUrl, setFallbackBlobUrl] = useState<string | null>(null);

  // Annotation toolbar state (automatic pen vs. touch/palm detection, persisted colors & adjustable tip widths)
  const initialPrefsRef = useRef(loadAnnotationToolPrefs());
  const [isAnnotating, setIsAnnotating] = useState(false);
  const [activeTool, setActiveTool] = useState<AnnotationTool>('highlighter');
  const [highlighterColor, setHighlighterColor] = useState<string>(
    initialPrefsRef.current.highlighterColor
  );
  const [highlighterWidth, setHighlighterWidth] = useState<number>(
    initialPrefsRef.current.highlighterWidth
  );
  const [penColor, setPenColor] = useState<string>(initialPrefsRef.current.penColor);
  const [penWidth, setPenWidth] = useState<number>(initialPrefsRef.current.penWidth);
  const [eraserWidth, setEraserWidth] = useState<number>(initialPrefsRef.current.eraserWidth);
  const [showAnnotations, setShowAnnotations] = useState(true);
  const [confirmClearPage, setConfirmClearPage] = useState<number | null>(null);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const zoomMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    saveAnnotationToolPrefs({
      penColor,
      penWidth,
      highlighterColor,
      highlighterWidth,
      eraserWidth,
    });
  }, [penColor, penWidth, highlighterColor, highlighterWidth, eraserWidth]);

  useEffect(() => {
    if (!zoomMenuOpen) return;
    const handleOutside = (e: PointerEvent) => {
      if (zoomMenuRef.current && !zoomMenuRef.current.contains(e.target as Node)) {
        setZoomMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomMenuOpen(false);
    };
    window.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [zoomMenuOpen]);

  const {
    docId,
    pages: annotationsByPage,
    addStroke,
    eraseStrokes,
    replacePageStrokes,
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
      ? highlighterWidth
      : activeTool === 'eraser'
      ? eraserWidth
      : penWidth;
  const activeOpacity = activeTool === 'highlighter' ? HIGHLIGHTER_OPACITY : 1;

  const isCustomPenColor = !PEN_COLORS.some(
    (c) => c.hex.toLowerCase() === penColor.toLowerCase()
  );
  const isCustomHighlighterColor = !HIGHLIGHTER_COLORS.some(
    (c) => c.hex.toLowerCase() === highlighterColor.toLowerCase()
  );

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

  const stopInertia = useCallback(() => {
    if (inertiaRafRef.current !== null) {
      cancelAnimationFrame(inertiaRafRef.current);
      inertiaRafRef.current = null;
    }
    velocityRef.current = { vx: 0, vy: 0 };
  }, []);

  const clearPinchPreview = useCallback(() => {
    const pagesEl = pagesContentRef.current;
    if (pagesEl) {
      pagesEl.style.transform = '';
      pagesEl.style.transformOrigin = '';
      pagesEl.style.willChange = '';
    }
  }, []);

  // Apply focal-point scroll position immediately after a committed pinch zoom layout update
  useEffect(() => {
    const target = pendingScrollRef.current;
    if (!target) return;
    pendingScrollRef.current = null;
    const rafId = requestAnimationFrame(() => {
      const container = scrollContainerRef.current;
      if (!container) return;
      container.scrollLeft = target.scrollLeft;
      container.scrollTop = target.scrollTop;
    });
    return () => cancelAnimationFrame(rafId);
  }, [zoom]);

  const applyZoomAnchored = useCallback((targetZoom: number, focalX?: number, focalY?: number) => {
    const oldZoom = zoomRef.current;
    const clamped = Number(
      Math.max(PDF_MIN_ZOOM, Math.min(PDF_MAX_ZOOM, targetZoom)).toFixed(2)
    );
    if (Math.abs(clamped - oldZoom) < 0.005) return;

    const container = scrollContainerRef.current;
    if (container) {
      const fx = typeof focalX === 'number' ? focalX : container.clientWidth / 2;
      const fy = typeof focalY === 'number' ? focalY : container.clientHeight / 2;
      pendingScrollRef.current = computeZoomedScrollPosition({
        oldScrollLeft: container.scrollLeft,
        oldScrollTop: container.scrollTop,
        focalX: fx,
        focalY: fy,
        oldZoom,
        newZoom: clamped,
      });
    }
    setZoom(clamped);
  }, []);

  // Desktop Ctrl+Wheel / trackpad pinch zoom up to 800% anchored at pointer position
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleWheel = (ev: WheelEvent) => {
      if (!ev.ctrlKey && !ev.metaKey) return;
      ev.preventDefault();
      const rect = container.getBoundingClientRect();
      const factor = Math.exp(-ev.deltaY * 0.0045);
      applyZoomAnchored(zoomRef.current * factor, ev.clientX - rect.left, ev.clientY - rect.top);
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      container.removeEventListener('wheel', handleWheel);
    };
  }, [applyZoomAnchored]);

  // Prevent browser overscroll / pull-to-refresh while annotating so 1-finger pan & 2-finger pinch feel native
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || !isAnnotating) return;

    const preventNativeScroll = (ev: TouchEvent) => {
      if (ev.cancelable) {
        ev.preventDefault();
      }
    };

    container.addEventListener('touchmove', preventNativeScroll, { passive: false });
    return () => {
      container.removeEventListener('touchmove', preventNativeScroll);
    };
  }, [isAnnotating]);

  const endTouchPointer = useCallback(
    (pointerId: number, cancelled: boolean) => {
      palmTrackerRef.current.onTouchUp(pointerId);
      const hadTouch = touchPointsRef.current.delete(pointerId);
      if (!hadTouch) return;

      const ps = pinchStateRef.current;
      if (ps && touchPointsRef.current.size < 2) {
        pinchStateRef.current = null;
        clearPinchPreview();

        const finalZoom = Number(
          Math.max(PDF_MIN_ZOOM, Math.min(PDF_MAX_ZOOM, ps.lastZoom)).toFixed(2)
        );
        const anchored = computeZoomedScrollPosition({
          oldScrollLeft: Math.max(0, ps.startScrollLeft - ps.lastPanDx),
          oldScrollTop: Math.max(0, ps.startScrollTop - ps.lastPanDy),
          focalX: ps.focalX,
          focalY: ps.focalY,
          oldZoom: ps.startZoom,
          newZoom: finalZoom,
        });

        if (Math.abs(finalZoom - zoomRef.current) >= 0.01) {
          pendingScrollRef.current = anchored;
          setZoom(finalZoom);
        } else {
          const container = scrollContainerRef.current;
          if (container) {
            container.scrollLeft = anchored.scrollLeft;
            container.scrollTop = anchored.scrollTop;
          }
        }

        // Re-anchor remaining single finger so lifting one finger of a pinch never jumps scroll
        if (touchPointsRef.current.size === 1) {
          const remaining = Array.from(touchPointsRef.current.values())[0];
          panLastRef.current = {
            id: remaining.id,
            x: remaining.x,
            y: remaining.y,
            time: performance.now(),
          };
          velocityRef.current = { vx: 0, vy: 0 };
        } else {
          panLastRef.current = null;
        }
        return;
      }

      if (touchPointsRef.current.size === 0) {
        const lastPan = panLastRef.current;
        panLastRef.current = null;

        if (!cancelled && lastPan && performance.now() - lastPan.time < 100) {
          const speed = Math.hypot(velocityRef.current.vx, velocityRef.current.vy);
          if (speed > 0.8 && scrollContainerRef.current) {
            const maxSpeed = 65;
            const clampRatio = speed > maxSpeed ? maxSpeed / speed : 1;
            let vx = velocityRef.current.vx * clampRatio;
            let vy = velocityRef.current.vy * clampRatio;

            const step = () => {
              const container = scrollContainerRef.current;
              if (!container) {
                inertiaRafRef.current = null;
                return;
              }
              container.scrollLeft += vx;
              container.scrollTop += vy;
              vx *= 0.92;
              vy *= 0.92;
              if (Math.hypot(vx, vy) > 0.35) {
                inertiaRafRef.current = requestAnimationFrame(step);
              } else {
                inertiaRafRef.current = null;
              }
            };
            inertiaRafRef.current = requestAnimationFrame(step);
          }
        }
      }
    },
    [clearPinchPreview]
  );

  // Clean up touches even if a finger slides off the scroll container before lifting
  useEffect(() => {
    const onGlobalPointerEnd = (e: PointerEvent) => {
      if (e.pointerType === 'touch') {
        endTouchPointer(e.pointerId, e.type === 'pointercancel');
      } else if (e.pointerType === 'pen') {
        palmTrackerRef.current.onPenUp(e.pointerId);
      }
    };
    window.addEventListener('pointerup', onGlobalPointerEnd);
    window.addEventListener('pointercancel', onGlobalPointerEnd);
    return () => {
      window.removeEventListener('pointerup', onGlobalPointerEnd);
      window.removeEventListener('pointercancel', onGlobalPointerEnd);
      stopInertia();
    };
  }, [endTouchPointer, stopInertia]);

  // Reset transient gesture state when switching between annotating and read-only
  useEffect(() => {
    stopInertia();
    clearPinchPreview();
    touchPointsRef.current.clear();
    pinchStateRef.current = null;
    panLastRef.current = null;
    palmTrackerRef.current.reset();
  }, [isAnnotating, clearPinchPreview, stopInertia]);

  const handleScrollContainerPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'pen') {
      // Stylus just touched down: immediately reject any resting palm touches and stop scroll inertia
      stopInertia();
      if (pinchStateRef.current) {
        pinchStateRef.current = null;
        clearPinchPreview();
      }
      touchPointsRef.current.clear();
      panLastRef.current = null;
      palmTrackerRef.current.onPenDown(e.pointerId);
    }
  };

  const handleScrollContainerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isAnnotating || e.pointerType !== 'touch') return;

    stopInertia();
    if (!palmTrackerRef.current.onTouchDown(e.pointerId)) {
      return;
    }

    touchPointsRef.current.set(e.pointerId, {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
    });

    if (touchPointsRef.current.size === 1) {
      panLastRef.current = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        time: performance.now(),
      };
      velocityRef.current = { vx: 0, vy: 0 };
      return;
    }

    if (touchPointsRef.current.size === 2) {
      const container = scrollContainerRef.current;
      if (!container) return;
      const [p1, p2] = Array.from(touchPointsRef.current.values());
      const geom = computePinchGeometry(p1, p2);
      if (geom.distance < 10) return;

      const rect = container.getBoundingClientRect();
      const focalX = geom.midX - rect.left;
      const focalY = geom.midY - rect.top;
      panLastRef.current = null;
      velocityRef.current = { vx: 0, vy: 0 };
      pinchStateRef.current = {
        startDistance: geom.distance,
        startZoom: zoomRef.current,
        lastZoom: zoomRef.current,
        startMidX: geom.midX,
        startMidY: geom.midY,
        lastPanDx: 0,
        lastPanDy: 0,
        startScrollLeft: container.scrollLeft,
        startScrollTop: container.scrollTop,
        focalX,
        focalY,
        contentOriginX: container.scrollLeft + focalX,
        contentOriginY: container.scrollTop + focalY,
      };
    }
  };

  const handleScrollContainerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isAnnotating || e.pointerType !== 'touch') return;
    if (!palmTrackerRef.current.isTouchAllowedForNavigation(e.pointerId)) return;
    if (!touchPointsRef.current.has(e.pointerId)) return;

    touchPointsRef.current.set(e.pointerId, {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
    });

    const container = scrollContainerRef.current;
    if (!container) return;

    if (touchPointsRef.current.size === 2 && pinchStateRef.current) {
      const [p1, p2] = Array.from(touchPointsRef.current.values());
      const ps = pinchStateRef.current;
      const geom = computePinchGeometry(p1, p2);
      const nextZoom = computeClampedPinchZoom(
        ps.startZoom,
        ps.startDistance,
        geom.distance,
        PDF_MIN_ZOOM,
        PDF_MAX_ZOOM
      );
      ps.lastZoom = nextZoom;
      const panDx = geom.midX - ps.startMidX;
      const panDy = geom.midY - ps.startMidY;
      ps.lastPanDx = panDx;
      ps.lastPanDy = panDy;

      const pagesEl = pagesContentRef.current;
      if (pagesEl) {
        const scaleRatio = nextZoom / ps.startZoom;
        pagesEl.style.willChange = 'transform';
        pagesEl.style.transformOrigin = `${ps.contentOriginX}px ${ps.contentOriginY}px`;
        pagesEl.style.transform = `translate3d(${panDx}px, ${panDy}px, 0) scale(${scaleRatio})`;
      }
      return;
    }

    if (touchPointsRef.current.size === 1 && !pinchStateRef.current) {
      const last = panLastRef.current;
      const now = performance.now();
      if (last && last.id === e.pointerId) {
        const dx = e.clientX - last.x;
        const dy = e.clientY - last.y;
        const dt = Math.max(1, now - last.time);

        container.scrollLeft -= dx;
        container.scrollTop -= dy;

        const frameScale = 16 / dt;
        velocityRef.current = {
          vx: velocityRef.current.vx * 0.45 + -dx * frameScale * 0.55,
          vy: velocityRef.current.vy * 0.45 + -dy * frameScale * 0.55,
        };
      }
      panLastRef.current = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        time: now,
      };
    }
  };

  const handleScrollContainerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') {
      endTouchPointer(e.pointerId, false);
    }
  };

  const handleScrollContainerPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') {
      endTouchPointer(e.pointerId, true);
    }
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
          <div ref={zoomMenuRef} className="relative inline-flex items-center gap-1">
            <button
              type="button"
              disabled={zoom <= PDF_MIN_ZOOM}
              onClick={() => applyZoomAnchored(stepPdfZoom(zoom, 'out'))}
              aria-label="Reducir zoom"
              data-testid="pdf-zoom-out"
              className="min-h-[32px] min-w-[32px] rounded-lg bg-[#111927] border border-[#223047] text-slate-300 hover:text-white disabled:opacity-40 flex items-center justify-center cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoomMenuOpen((open) => !open)}
              aria-expanded={zoomMenuOpen}
              aria-haspopup="menu"
              aria-label={`Nivel de zoom ${Math.round(zoom * 100)}%, abrir accesos rápidos de zoom`}
              title="Elegir nivel de zoom rápido (hasta 800%)"
              data-testid="pdf-zoom-value"
              className={`min-h-[32px] min-w-[54px] px-2 rounded-lg border text-[11px] font-mono-num cursor-pointer transition-colors ${
                zoomMenuOpen
                  ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                  : 'bg-[#111927] border-[#223047] text-slate-200 hover:text-white'
              }`}
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              disabled={zoom >= PDF_MAX_ZOOM}
              onClick={() => applyZoomAnchored(stepPdfZoom(zoom, 'in'))}
              aria-label="Aumentar zoom"
              data-testid="pdf-zoom-in"
              className="min-h-[32px] min-w-[32px] rounded-lg bg-[#111927] border border-[#223047] text-slate-300 hover:text-white disabled:opacity-40 flex items-center justify-center cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>

            {zoomMenuOpen && (
              <div
                role="menu"
                aria-label="Niveles rápidos de zoom"
                data-testid="pdf-zoom-menu"
                className="absolute right-0 top-full mt-1.5 z-50 w-44 rounded-xl bg-[#0f1726] border border-[#2b3d5c] shadow-2xl p-1.5 grid grid-cols-2 gap-1"
              >
                {ZOOM_MENU_PRESETS.map((preset) => {
                  const pct = Math.round(preset * 100);
                  const active = Math.abs(zoom - preset) < 0.05;
                  return (
                    <button
                      key={pct}
                      type="button"
                      role="menuitem"
                      aria-pressed={active}
                      data-testid={`pdf-zoom-preset-${pct}`}
                      onClick={() => {
                        applyZoomAnchored(preset);
                        setZoomMenuOpen(false);
                      }}
                      className={`min-h-[30px] px-2 rounded-lg text-[11px] font-mono-num font-semibold cursor-pointer transition-colors ${
                        active
                          ? 'bg-sky-400 text-slate-950'
                          : 'bg-[#152033] text-slate-200 hover:bg-[#1e2d47] hover:text-white'
                      }`}
                    >
                      {pct}%
                    </button>
                  );
                })}
              </div>
            )}
          </div>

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
          className="w-full max-w-full overflow-x-hidden px-2.5 sm:px-3 py-1.5 bg-[#0a101c] border-b border-[#223047] flex flex-col gap-1.5 shrink-0"
        >
          {/* Row 1: Primary Tools + Page History Actions */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 w-full max-w-full">
            <div className="inline-flex items-center rounded-lg bg-[#111927] border border-[#223047] p-0.5 gap-0.5">
              <button
                type="button"
                onClick={() => setActiveTool('highlighter')}
                aria-pressed={activeTool === 'highlighter'}
                aria-label="Subrayador translúcido"
                data-testid="pdf-tool-highlighter"
                className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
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
                aria-label="Bolígrafo de precisión"
                data-testid="pdf-tool-pen"
                className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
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
                aria-label="Goma de precisión por punta"
                data-testid="pdf-tool-eraser"
                className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  activeTool === 'eraser'
                    ? 'bg-rose-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Eraser className="w-3.5 h-3.5 shrink-0" />
                <span>Goma</span>
              </button>
            </div>

            {/* Right controls: Read-only + Per-page Undo / Redo / Visibility / Clear */}
            <div className="inline-flex flex-wrap items-center gap-1 ml-auto">
              <button
                type="button"
                onClick={exitToReadOnly}
                aria-label="Cerrar barra de anotaciones"
                title="Cerrar barra de anotaciones"
                data-testid="pdf-readonly-btn"
                className="min-h-[30px] px-2 rounded-lg bg-[#111927] border border-[#223047] text-[11px] font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden md:inline">Solo lectura</span>
              </button>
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

          {/* Row 2: Expanded Color Palette + Adjustable Tip Control (Pen & Highlighter) */}
          {activeTool === 'highlighter' && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#1a2538] w-full max-w-full">
              {/* 8 Highlighter Colors + Custom Color */}
              <div
                className="inline-flex flex-wrap items-center gap-1"
                role="group"
                aria-label="Colores de subrayador"
              >
                {HIGHLIGHTER_COLORS.map((color) => {
                  const selected = highlighterColor.toLowerCase() === color.hex.toLowerCase();
                  return (
                    <button
                      key={color.id}
                      type="button"
                      onClick={() => setHighlighterColor(color.hex)}
                      aria-label={`Color subrayador ${color.label}`}
                      aria-pressed={selected}
                      title={color.label}
                      data-testid={`pdf-color-${color.id}`}
                      className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-transform ${
                        selected
                          ? 'ring-2 ring-white ring-offset-1 ring-offset-[#0a101c] scale-105'
                          : 'opacity-85 hover:opacity-100'
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-full block border border-black/25 ${color.swatchClass}`}
                      />
                    </button>
                  );
                })}
                <label
                  title="Elegir color personalizado de subrayador"
                  className={`relative w-7 h-7 rounded-full flex items-center justify-center cursor-pointer border transition-transform ${
                    isCustomHighlighterColor
                      ? 'ring-2 ring-white ring-offset-1 ring-offset-[#0a101c] scale-105 border-white/60'
                      : 'border-[#334663] bg-[#111927] hover:border-amber-300'
                  }`}
                  style={isCustomHighlighterColor ? { backgroundColor: highlighterColor } : undefined}
                >
                  <Palette
                    className={`w-3.5 h-3.5 pointer-events-none ${
                      isCustomHighlighterColor ? 'text-slate-950 drop-shadow-sm' : 'text-slate-300'
                    }`}
                  />
                  <input
                    type="color"
                    value={highlighterColor}
                    onChange={(e) => setHighlighterColor(e.target.value)}
                    aria-label="Color personalizado de subrayador"
                    data-testid="pdf-highlighter-color-custom"
                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                  />
                </label>
              </div>

              {/* Adjustable Highlighter Tip */}
              <div className="inline-flex flex-wrap items-center gap-1.5">
                <div
                  className="inline-flex items-center rounded-lg bg-[#111927] border border-[#223047] p-0.5 gap-0.5"
                  role="group"
                  aria-label="Grosor predefinido de subrayador"
                >
                  {(['thin', 'medium', 'wide'] as HighlighterThicknessPreset[]).map((preset) => {
                    const presetWidth = HIGHLIGHTER_THICKNESS_VALUES[preset].width;
                    const selected = Math.abs(highlighterWidth - presetWidth) < 0.0012;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setHighlighterWidth(presetWidth)}
                        aria-label={`Punta subrayador ${HIGHLIGHTER_THICKNESS_VALUES[preset].label}`}
                        aria-pressed={selected}
                        data-testid={`pdf-hl-thickness-${preset}`}
                        className={`min-h-[26px] px-2 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                          selected
                            ? 'bg-amber-400 text-slate-950'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {HIGHLIGHTER_THICKNESS_VALUES[preset].label}
                      </button>
                    );
                  })}
                </div>

                <div className="inline-flex items-center gap-1.5 rounded-lg bg-[#111927] border border-[#223047] px-2 py-1">
                  <span
                    aria-hidden="true"
                    className="w-5 h-5 rounded bg-white/95 border border-slate-600/40 flex items-center justify-center shrink-0"
                  >
                    <span
                      className="block rounded-full"
                      style={{
                        width: '14px',
                        height: `${Math.max(3, Math.min(14, Math.round(((highlighterWidth - HIGHLIGHTER_WIDTH_MIN) / (HIGHLIGHTER_WIDTH_MAX - HIGHLIGHTER_WIDTH_MIN)) * 11 + 3)))}px`,
                        backgroundColor: highlighterColor,
                        opacity: 0.85,
                      }}
                    />
                  </span>
                  <button
                    type="button"
                    disabled={highlighterWidth <= HIGHLIGHTER_WIDTH_MIN}
                    onClick={() =>
                      setHighlighterWidth((w) => clampHighlighterWidth(w - HIGHLIGHTER_WIDTH_STEP))
                    }
                    aria-label="Reducir punta del subrayador"
                    data-testid="pdf-tip-decrease"
                    className="w-6 h-6 rounded bg-[#0a101c] border border-[#223047] text-slate-200 hover:text-white disabled:opacity-35 flex items-center justify-center cursor-pointer"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <input
                    type="range"
                    min={HIGHLIGHTER_WIDTH_MIN}
                    max={HIGHLIGHTER_WIDTH_MAX}
                    step={0.001}
                    value={highlighterWidth}
                    onChange={(e) => setHighlighterWidth(clampHighlighterWidth(Number(e.target.value)))}
                    aria-label="Ajustar punta del subrayador"
                    data-testid="pdf-tip-width-slider"
                    className="w-20 sm:w-24 accent-amber-400 cursor-pointer"
                  />
                  <button
                    type="button"
                    disabled={highlighterWidth >= HIGHLIGHTER_WIDTH_MAX}
                    onClick={() =>
                      setHighlighterWidth((w) => clampHighlighterWidth(w + HIGHLIGHTER_WIDTH_STEP))
                    }
                    aria-label="Aumentar punta del subrayador"
                    data-testid="pdf-tip-increase"
                    className="w-6 h-6 rounded bg-[#0a101c] border border-[#223047] text-slate-200 hover:text-white disabled:opacity-35 flex items-center justify-center cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                  <span
                    data-testid="pdf-tip-size-label"
                    className="text-[11px] font-mono-num text-amber-200 min-w-[44px] text-right whitespace-nowrap"
                  >
                    {formatTipSizeMm(highlighterWidth)}
                  </span>
                </div>
              </div>
            </div>
          )}

          {activeTool === 'pen' && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#1a2538] w-full max-w-full">
              {/* 8 Pen Colors + Custom Color */}
              <div
                className="inline-flex flex-wrap items-center gap-1"
                role="group"
                aria-label="Colores de bolígrafo"
              >
                {PEN_COLORS.map((color) => {
                  const selected = penColor.toLowerCase() === color.hex.toLowerCase();
                  return (
                    <button
                      key={color.id}
                      type="button"
                      onClick={() => setPenColor(color.hex)}
                      aria-label={`Color bolígrafo ${color.label}`}
                      aria-pressed={selected}
                      title={color.label}
                      data-testid={`pdf-pen-color-${color.id}`}
                      className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-transform ${
                        selected
                          ? 'ring-2 ring-white ring-offset-1 ring-offset-[#0a101c] scale-105'
                          : 'opacity-85 hover:opacity-100'
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-full block border border-white/40 ${color.swatchClass}`}
                      />
                    </button>
                  );
                })}
                <label
                  title="Elegir color personalizado de bolígrafo"
                  className={`relative w-7 h-7 rounded-full flex items-center justify-center cursor-pointer border transition-transform ${
                    isCustomPenColor
                      ? 'ring-2 ring-white ring-offset-1 ring-offset-[#0a101c] scale-105 border-white/70'
                      : 'border-[#334663] bg-[#111927] hover:border-sky-300'
                  }`}
                  style={isCustomPenColor ? { backgroundColor: penColor } : undefined}
                >
                  <Palette
                    className={`w-3.5 h-3.5 pointer-events-none ${
                      isCustomPenColor ? 'text-white drop-shadow' : 'text-slate-300'
                    }`}
                  />
                  <input
                    type="color"
                    value={penColor}
                    onChange={(e) => setPenColor(e.target.value)}
                    aria-label="Color personalizado de bolígrafo"
                    data-testid="pdf-pen-color-custom"
                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                  />
                </label>
              </div>

              {/* Adjustable Pen Tip (Micro..Grueso presets + Fine continuous slider + mm readout) */}
              <div className="inline-flex flex-wrap items-center gap-1.5">
                <div
                  className="inline-flex items-center rounded-lg bg-[#111927] border border-[#223047] p-0.5 gap-0.5"
                  role="group"
                  aria-label="Grosor de bolígrafo"
                >
                  {(['micro', 'thin', 'medium', 'thick'] as PenThicknessPreset[]).map((preset) => {
                    const presetWidth = PEN_THICKNESS_VALUES[preset].width;
                    const selected = Math.abs(penWidth - presetWidth) < 0.00018;
                    const dotSize =
                      preset === 'micro'
                        ? 'w-1 h-1'
                        : preset === 'thin'
                        ? 'w-1.5 h-1.5'
                        : preset === 'medium'
                        ? 'w-2 h-2'
                        : 'w-2.5 h-2.5';
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setPenWidth(presetWidth)}
                        aria-label={`Punta ${PEN_THICKNESS_VALUES[preset].label}`}
                        aria-pressed={selected}
                        data-testid={`pdf-thickness-${preset}`}
                        className={`min-h-[26px] px-2 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                          selected
                            ? 'bg-sky-400 text-slate-950'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        <span className={`rounded-full bg-current ${dotSize}`} />
                        <span>{PEN_THICKNESS_VALUES[preset].label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="inline-flex items-center gap-1.5 rounded-lg bg-[#111927] border border-[#223047] px-2 py-1">
                  <span
                    aria-hidden="true"
                    className="w-5 h-5 rounded-full bg-white/95 border border-slate-600/40 flex items-center justify-center shrink-0"
                  >
                    <span
                      className="block rounded-full"
                      style={{
                        width: `${Math.max(2, Math.min(14, Math.round(((penWidth - PEN_WIDTH_MIN) / (PEN_WIDTH_MAX - PEN_WIDTH_MIN)) * 12 + 2)))}px`,
                        height: `${Math.max(2, Math.min(14, Math.round(((penWidth - PEN_WIDTH_MIN) / (PEN_WIDTH_MAX - PEN_WIDTH_MIN)) * 12 + 2)))}px`,
                        backgroundColor: penColor,
                      }}
                    />
                  </span>
                  <button
                    type="button"
                    disabled={penWidth <= PEN_WIDTH_MIN}
                    onClick={() => setPenWidth((w) => clampPenWidth(w - PEN_WIDTH_STEP))}
                    aria-label="Reducir punta del bolígrafo"
                    data-testid="pdf-tip-decrease"
                    className="w-6 h-6 rounded bg-[#0a101c] border border-[#223047] text-slate-200 hover:text-white disabled:opacity-35 flex items-center justify-center cursor-pointer"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <input
                    type="range"
                    min={PEN_WIDTH_MIN}
                    max={PEN_WIDTH_MAX}
                    step={0.0001}
                    value={penWidth}
                    onChange={(e) => setPenWidth(clampPenWidth(Number(e.target.value)))}
                    aria-label="Ajustar punta del bolígrafo"
                    data-testid="pdf-tip-width-slider"
                    className="w-20 sm:w-24 accent-sky-400 cursor-pointer"
                  />
                  <button
                    type="button"
                    disabled={penWidth >= PEN_WIDTH_MAX}
                    onClick={() => setPenWidth((w) => clampPenWidth(w + PEN_WIDTH_STEP))}
                    aria-label="Aumentar punta del bolígrafo"
                    data-testid="pdf-tip-increase"
                    className="w-6 h-6 rounded bg-[#0a101c] border border-[#223047] text-slate-200 hover:text-white disabled:opacity-35 flex items-center justify-center cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                  <span
                    data-testid="pdf-tip-size-label"
                    className="text-[11px] font-mono-num text-sky-200 min-w-[48px] text-right whitespace-nowrap"
                  >
                    {formatTipSizeMm(penWidth)}
                  </span>
                </div>
              </div>
            </div>
          )}

          {activeTool === 'eraser' && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#1a2538] w-full max-w-full">
              <span className="text-[11px] text-slate-300">
                Goma de precisión · borra solo donde pasa la punta
              </span>

              <div className="inline-flex flex-wrap items-center gap-1.5">
                <div
                  className="inline-flex items-center rounded-lg bg-[#111927] border border-[#223047] p-0.5 gap-0.5"
                  role="group"
                  aria-label="Tamaño de punta de la goma"
                >
                  {(['fine', 'medium', 'wide'] as EraserThicknessPreset[]).map((preset) => {
                    const presetWidth = ERASER_THICKNESS_VALUES[preset].width;
                    const selected = Math.abs(eraserWidth - presetWidth) < 0.0015;
                    const dotSize =
                      preset === 'fine'
                        ? 'w-1.5 h-1.5'
                        : preset === 'medium'
                        ? 'w-2 h-2'
                        : 'w-2.5 h-2.5';
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setEraserWidth(presetWidth)}
                        aria-label={`Punta goma ${ERASER_THICKNESS_VALUES[preset].label}`}
                        aria-pressed={selected}
                        data-testid={`pdf-eraser-thickness-${preset}`}
                        className={`min-h-[26px] px-2 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                          selected
                            ? 'bg-rose-400 text-slate-950'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        <span className={`rounded-full border border-current ${dotSize}`} />
                        <span>{ERASER_THICKNESS_VALUES[preset].label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="inline-flex items-center gap-1.5 rounded-lg bg-[#111927] border border-[#223047] px-2 py-1">
                  <span
                    aria-hidden="true"
                    className="w-5 h-5 rounded-full bg-white/95 border border-slate-600/40 flex items-center justify-center shrink-0"
                  >
                    <span
                      className="block rounded-full border-2 border-rose-500 bg-rose-400/25"
                      style={{
                        width: `${Math.max(4, Math.min(16, Math.round(((eraserWidth - ERASER_WIDTH_MIN) / (ERASER_WIDTH_MAX - ERASER_WIDTH_MIN)) * 12 + 4)))}px`,
                        height: `${Math.max(4, Math.min(16, Math.round(((eraserWidth - ERASER_WIDTH_MIN) / (ERASER_WIDTH_MAX - ERASER_WIDTH_MIN)) * 12 + 4)))}px`,
                      }}
                    />
                  </span>
                  <button
                    type="button"
                    disabled={eraserWidth <= ERASER_WIDTH_MIN}
                    onClick={() => setEraserWidth((w) => clampEraserWidth(w - ERASER_WIDTH_STEP))}
                    aria-label="Reducir punta de la goma"
                    data-testid="pdf-tip-decrease"
                    className="w-6 h-6 rounded bg-[#0a101c] border border-[#223047] text-slate-200 hover:text-white disabled:opacity-35 flex items-center justify-center cursor-pointer"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <input
                    type="range"
                    min={ERASER_WIDTH_MIN}
                    max={ERASER_WIDTH_MAX}
                    step={0.001}
                    value={eraserWidth}
                    onChange={(e) => setEraserWidth(clampEraserWidth(Number(e.target.value)))}
                    aria-label="Ajustar punta de la goma"
                    data-testid="pdf-tip-width-slider"
                    className="w-20 sm:w-24 accent-rose-400 cursor-pointer"
                  />
                  <button
                    type="button"
                    disabled={eraserWidth >= ERASER_WIDTH_MAX}
                    onClick={() => setEraserWidth((w) => clampEraserWidth(w + ERASER_WIDTH_STEP))}
                    aria-label="Aumentar punta de la goma"
                    data-testid="pdf-tip-increase"
                    className="w-6 h-6 rounded bg-[#0a101c] border border-[#223047] text-slate-200 hover:text-white disabled:opacity-35 flex items-center justify-center cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                  <span
                    data-testid="pdf-tip-size-label"
                    className="text-[11px] font-mono-num text-rose-200 min-w-[46px] text-right whitespace-nowrap"
                  >
                    {formatTipSizeMm(eraserWidth)}
                  </span>
                </div>
              </div>
            </div>
          )}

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

      {/* Scrollable Canvas Pages (dedicated 1-finger pan + 2-finger pinch-zoom in annotate mode; native in read-only) */}
      <div
        ref={scrollContainerRef}
        data-testid="pdf-scroll-container"
        onPointerDownCapture={handleScrollContainerPointerDownCapture}
        onPointerDown={handleScrollContainerPointerDown}
        onPointerMove={handleScrollContainerPointerMove}
        onPointerUp={handleScrollContainerPointerUp}
        onPointerCancel={handleScrollContainerPointerCancel}
        style={{ touchAction: isAnnotating ? 'none' : 'pan-x pan-y pinch-zoom' }}
        className={`flex-1 overflow-auto overscroll-contain bg-[#070b13] px-2.5 sm:px-3 py-4 pb-safe ${
          isAnnotating ? 'touch-none select-none' : '[touch-action:pan-x_pan-y_pinch-zoom]'
        }`}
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

        {!loading && !parseError && pdfDoc && (
          <div
            ref={pagesContentRef}
            data-testid="pdf-pages-content"
            className="w-fit min-w-full flex flex-col items-center gap-5 origin-top-left"
          >
            {pageNumbers.map((pageNum) => (
              <PdfPageCanvas
                key={pageNum}
                pdfDoc={pdfDoc}
                pageNumber={pageNum}
                containerWidth={containerWidth}
                zoom={zoom}
                maxPageWidth={maxPageWidth}
                strokes={annotationsByPage[String(pageNum)] ?? []}
                isAnnotating={isAnnotating}
                activeTool={activeTool}
                activeColor={activeColor}
                activeWidth={activeWidth}
                activeOpacity={activeOpacity}
                showAnnotations={showAnnotations}
                palmTracker={palmTrackerRef.current}
                onAddStroke={addStroke}
                onReplaceStrokes={replacePageStrokes}
                onEraseStrokes={eraseStrokes}
                onInteractPage={handleInteractPage}
                onBecomeVisible={handlePageVisible}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
