import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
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
  ImagePlus,
  Loader2,
  Lock,
  Minus,
  Move,
  Palette,
  PenTool,
  Pencil,
  Plus,
  Redo2,
  Trash2,
  Undo2,
  Unlock,
  X,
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
  compressImageFileForPdf,
  createCenteredImagePlacement,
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
  MAX_IMAGES_PER_PAGE,
  PEN_COLORS,
  PEN_THICKNESS_VALUES,
  PEN_WIDTH_MAX,
  PEN_WIDTH_MIN,
  PEN_WIDTH_STEP,
  saveAnnotationToolPrefs,
  type AnnotationTool,
  type EraserThicknessPreset,
  type HighlighterThicknessPreset,
  type PdfAnnotationImage,
  type PdfAnnotationStroke,
  type PenThicknessPreset,
} from '../utils/pdfAnnotations';
import {
  PDF_MAX_ZOOM,
  PDF_MIN_ZOOM,
  computeClampedPinchZoom,
  computePageAnchoredScrollPosition,
  computePinchGeometry,
  computeSafeCanvasBackingScale,
  computeViewportTileRect,
  createPalmRejectionTracker,
  isLikelyPalmContact,
  shouldUpdateViewportTile,
  stepPdfZoom,
  type PageZoomAnchor,
  type PalmRejectionTracker,
  type TouchPoint,
  type ViewportTileRect,
} from '../utils/pdfTouchGestures';
import { PdfAnnotationCanvasLayer } from './PdfAnnotationCanvasLayer';
import {
  PdfImageControlsLayer,
  PdfImageVisualLayer,
  type ActiveImageDraft,
} from './PdfImageAnnotationsLayer';

const ZOOM_MENU_PRESETS = [1, 1.5, 2.5, 4, 6, 8] as const;
const EMPTY_STROKES: PdfAnnotationStroke[] = [];
const EMPTY_IMAGES: PdfAnnotationImage[] = [];
const PAN_DEADZONE_PX = 10;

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
  defaultPageRatio: number;
  strokes: PdfAnnotationStroke[];
  images: PdfAnnotationImage[];
  isAnnotating: boolean;
  allowTouchDrawing: boolean;
  activeTool: AnnotationTool;
  activeColor: string;
  activeWidth: number;
  activeOpacity: number;
  showAnnotations: boolean;
  isManagingImages: boolean;
  selectedImageId: string | null;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  palmTracker: PalmRejectionTracker;
  onAddStroke: (pageNumber: number, stroke: PdfAnnotationStroke) => void;
  onReplaceStrokes: (pageNumber: number, nextStrokes: PdfAnnotationStroke[]) => void;
  onEraseStrokes: (pageNumber: number, strokeIds: string[]) => void;
  onSelectImage: (imageId: string | null) => void;
  onDoneEditingImages: () => void;
  onUpdateImage: (
    pageNumber: number,
    imageId: string,
    patch: Partial<Pick<PdfAnnotationImage, 'x' | 'y' | 'width' | 'height' | 'naturalRatio'>>
  ) => void;
  onRemoveImage: (pageNumber: number, imageId: string) => void;
  onInteractPage: (pageNumber: number) => void;
  onBecomeVisible: (pageNumber: number) => void;
}

const PdfPageCanvas: React.FC<PdfPageCanvasProps> = React.memo(
  ({
    pdfDoc,
    pageNumber,
    containerWidth,
    zoom,
    maxPageWidth,
    defaultPageRatio,
    strokes,
    images,
    isAnnotating,
    allowTouchDrawing,
    activeTool,
    activeColor,
    activeWidth,
    activeOpacity,
    showAnnotations,
    isManagingImages,
    selectedImageId,
    scrollContainerRef,
    palmTracker,
    onAddStroke,
    onReplaceStrokes,
    onEraseStrokes,
    onSelectImage,
    onDoneEditingImages,
    onUpdateImage,
    onRemoveImage,
    onInteractPage,
    onBecomeVisible,
  }) => {
    const wrapperRef = useRef<HTMLDivElement | null>(null);
    const pageBoxRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const detailCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const baseCssScaleRef = useRef<number>(1);
    const [inView, setInView] = useState(pageNumber <= 2);
    const [rendered, setRendered] = useState(false);
    const [measuredRatio, setMeasuredRatio] = useState<number | null>(null);
    const [activeImageDraft, setActiveImageDraft] = useState<ActiveImageDraft | null>(null);
    const [detailTile, setDetailTile] = useState<ViewportTileRect | null>(null);
    const detailTileRef = useRef<ViewportTileRect | null>(null);
    detailTileRef.current = detailTile;
    const [committedDetailState, setCommittedDetailState] = useState<{
      tile: ViewportTileRect;
      scale: number;
      zoomKey: number;
    } | null>(null);

    // Deterministic synchronous CSS dimensions derived directly from zoom & aspect ratio:
    // Eliminates async layout races where page heights change AFTER zoom scroll anchoring!
    const pageRatio = measuredRatio ?? defaultPageRatio;
    const basePageWidth = Math.max(240, Math.min(Math.max(240, containerWidth - 20), maxPageWidth));
    const displayWidth = Math.max(240, Math.floor(basePageWidth * zoom));
    const displayHeight = Math.max(240, Math.floor(displayWidth * pageRatio));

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

    // Base full-page PDF render (canvas CSS stretches synchronously via w-full h-full while
    // crisp backing pixels render smoothly behind it without shifting layout!)
    useEffect(() => {
      if (!inView || containerWidth <= 0) return;

      let cancelled = false;
      let renderTask: RenderTask | null = null;

      const renderPage = async () => {
        try {
          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled) return;

          const baseViewport = page.getViewport({ scale: 1 });
          const exactRatio = baseViewport.height / Math.max(1, baseViewport.width);
          if (Math.abs(exactRatio - pageRatio) > 0.002) {
            setMeasuredRatio(exactRatio);
          }

          const cssScale = displayWidth / Math.max(1, baseViewport.width);
          baseCssScaleRef.current = cssScale;

          const rawOutputScale = Math.max(2, Math.min(window.devicePixelRatio || 1, 2.5));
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

          const pixelW = Math.max(1, Math.floor(viewport.width * outputScale));
          const pixelH = Math.max(1, Math.floor(viewport.height * outputScale));

          // Render to an offscreen canvas when already rendered so zooming never flashes a blank white page
          const targetCanvas = rendered ? document.createElement('canvas') : canvas;
          targetCanvas.width = pixelW;
          targetCanvas.height = pixelH;
          const targetCtx = targetCanvas.getContext('2d');
          if (!targetCtx) return;

          const transform =
            outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined;

          renderTask = page.render({
            canvasContext: targetCtx,
            viewport,
            transform,
            canvas: targetCanvas,
          });

          await renderTask.promise;
          if (cancelled) return;

          if (targetCanvas !== canvas) {
            canvas.width = pixelW;
            canvas.height = pixelH;
            context.setTransform(1, 0, 0, 1, 0, 0);
            context.clearRect(0, 0, pixelW, pixelH);
            context.drawImage(targetCanvas, 0, 0);
          }

          setRendered(true);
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
    }, [pdfDoc, pageNumber, containerWidth, displayWidth, inView, pageRatio]);

    // Determine whether deep zoom needs a Retina PDF detail tile over the visible viewport
    const desiredDetailDpr = Math.max(
      2,
      Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 2, 2.5)
    );
    const needsDetailTile =
      rendered &&
      displayWidth > 0 &&
      displayHeight > 0 &&
      computeSafeCanvasBackingScale(displayWidth, displayHeight, desiredDetailDpr) <
        desiredDetailDpr - 0.08;

    const refreshDetailTile = useCallback(
      (force: boolean) => {
        if (!needsDetailTile) {
          if (detailTileRef.current !== null) {
            detailTileRef.current = null;
            setDetailTile(null);
            setCommittedDetailState(null);
          }
          return;
        }

        const pageBox = pageBoxRef.current;
        const scrollEl = scrollContainerRef.current;
        if (!pageBox || !scrollEl) return;

        const pRect = pageBox.getBoundingClientRect();
        const cRect = scrollEl.getBoundingClientRect();
        const vis = {
          visibleLeft: cRect.left - pRect.left,
          visibleTop: cRect.top - pRect.top,
          visibleWidth: cRect.width,
          visibleHeight: cRect.height,
        };

        if (
          !force &&
          !shouldUpdateViewportTile({
            currentTile: detailTileRef.current,
            pageWidth: displayWidth,
            pageHeight: displayHeight,
            ...vis,
            edgeBufferPx: 100,
          })
        ) {
          return;
        }

        const nextTile = computeViewportTileRect({
          pageWidth: displayWidth,
          pageHeight: displayHeight,
          ...vis,
          desiredDpr: desiredDetailDpr,
          marginPx: 260,
        });

        const prev = detailTileRef.current;
        if (
          (!prev && !nextTile) ||
          (prev &&
            nextTile &&
            prev.x === nextTile.x &&
            prev.y === nextTile.y &&
            prev.width === nextTile.width &&
            prev.height === nextTile.height)
        ) {
          return;
        }

        detailTileRef.current = nextTile;
        setDetailTile(nextTile);
      },
      [desiredDetailDpr, displayHeight, displayWidth, needsDetailTile, scrollContainerRef]
    );

    // Sync Retina PDF detail tile on zoom/size change and scroll
    useEffect(() => {
      if (!needsDetailTile) {
        detailTileRef.current = null;
        setDetailTile(null);
        setCommittedDetailState(null);
        return;
      }

      refreshDetailTile(true);
      const raf1 = requestAnimationFrame(() => refreshDetailTile(true));
      const raf2 = requestAnimationFrame(() =>
        requestAnimationFrame(() => refreshDetailTile(false))
      );

      const scrollEl = scrollContainerRef.current;
      let scrollTimer: number | null = null;
      const onScrollOrResize = () => {
        if (scrollTimer !== null) window.clearTimeout(scrollTimer);
        scrollTimer = window.setTimeout(() => {
          scrollTimer = null;
          refreshDetailTile(false);
        }, 45);
      };

      scrollEl?.addEventListener('scroll', onScrollOrResize, { passive: true });
      window.addEventListener('resize', onScrollOrResize, { passive: true });

      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
        if (scrollTimer !== null) window.clearTimeout(scrollTimer);
        scrollEl?.removeEventListener('scroll', onScrollOrResize);
        window.removeEventListener('resize', onScrollOrResize);
      };
    }, [needsDetailTile, refreshDetailTile, scrollContainerRef, zoom]);

    // Render crisp 2x–2.5x Retina PDF detail tile into an offscreen buffer and swap atomically
    useEffect(() => {
      if (!needsDetailTile || !detailTile || detailTile.isFullPage) return;

      let cancelled = false;
      let renderTask: RenderTask | null = null;

      const renderDetailTile = async () => {
        try {
          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled) return;

          const baseViewport = page.getViewport({ scale: 1 });
          const cssScale = displayWidth / Math.max(1, baseViewport.width);
          baseCssScaleRef.current = cssScale;
          const viewport = page.getViewport({ scale: cssScale });
          const tileScale = computeSafeCanvasBackingScale(
            detailTile.width,
            detailTile.height,
            desiredDetailDpr
          );

          const offscreen = document.createElement('canvas');
          offscreen.width = Math.max(1, Math.round(detailTile.width * tileScale));
          offscreen.height = Math.max(1, Math.round(detailTile.height * tileScale));
          const offCtx = offscreen.getContext('2d');
          if (!offCtx) return;

          offCtx.fillStyle = '#ffffff';
          offCtx.fillRect(0, 0, offscreen.width, offscreen.height);

          renderTask = page.render({
            canvasContext: offCtx,
            viewport,
            transform: [
              tileScale,
              0,
              0,
              tileScale,
              -detailTile.x * tileScale,
              -detailTile.y * tileScale,
            ],
            canvas: offscreen,
          });

          await renderTask.promise;
          if (cancelled) return;

          const targetCanvas = detailCanvasRef.current;
          if (!targetCanvas) return;
          targetCanvas.width = offscreen.width;
          targetCanvas.height = offscreen.height;
          const targetCtx = targetCanvas.getContext('2d');
          if (!targetCtx) return;
          targetCtx.setTransform(1, 0, 0, 1, 0, 0);
          targetCtx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
          targetCtx.drawImage(offscreen, 0, 0);

          setCommittedDetailState({ tile: detailTile, scale: tileScale, zoomKey: zoom });
        } catch (err: unknown) {
          const name = (err as { name?: string })?.name;
          if (name !== 'RenderingCancelledException' && !cancelled) {
            // Ignore transient cancellations during fast scroll/zoom
          }
        }
      };

      void renderDetailTile();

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
    }, [desiredDetailDpr, detailTile, displayWidth, needsDetailTile, pageNumber, pdfDoc, zoom]);

    const detailMatchesZoom =
      committedDetailState !== null && Math.abs(committedDetailState.zoomKey - zoom) < 0.001;

    return (
      <div
        ref={wrapperRef}
        data-pdf-page={pageNumber}
        className="mx-auto flex flex-col items-center"
      >
        <div
          ref={pageBoxRef}
          data-pdf-page-box={pageNumber}
          className={`relative rounded-lg overflow-visible bg-white shadow-xl border border-[#223047] ${
            isAnnotating ? 'touch-none' : '[touch-action:pan-x_pan-y_pinch-zoom]'
          }`}
          style={{
            width: `${displayWidth}px`,
            height: `${displayHeight}px`,
            touchAction: isAnnotating ? 'none' : 'pan-x pan-y pinch-zoom',
          }}
        >
          <div className="relative w-full h-full rounded-lg overflow-hidden">
            <canvas
              ref={canvasRef}
              data-testid={`pdf-page-canvas-${pageNumber}`}
              className="relative z-0 block w-full h-full bg-white"
            />
            {needsDetailTile && (
              <canvas
                ref={detailCanvasRef}
                data-testid={`pdf-page-detail-canvas-${pageNumber}`}
                data-backing-scale={
                  detailMatchesZoom && committedDetailState
                    ? committedDetailState.scale.toFixed(2)
                    : '0.00'
                }
                style={
                  detailMatchesZoom && committedDetailState
                    ? {
                        left: `${committedDetailState.tile.x}px`,
                        top: `${committedDetailState.tile.y}px`,
                        width: `${committedDetailState.tile.width}px`,
                        height: `${committedDetailState.tile.height}px`,
                      }
                    : { left: 0, top: 0, width: 0, height: 0 }
                }
                className={`absolute z-10 block pointer-events-none bg-white ${
                  detailMatchesZoom ? 'opacity-100' : 'opacity-0'
                }`}
              />
            )}
            {displayWidth > 0 && displayHeight > 0 && (
              <>
                <PdfImageVisualLayer
                  pageNumber={pageNumber}
                  cssWidth={displayWidth}
                  cssHeight={displayHeight}
                  images={images}
                  showAnnotations={showAnnotations}
                  activeDraft={activeImageDraft}
                />
                <PdfAnnotationCanvasLayer
                  pageNumber={pageNumber}
                  cssWidth={displayWidth}
                  cssHeight={displayHeight}
                  strokes={strokes}
                  isAnnotating={isAnnotating}
                  allowTouchDrawing={allowTouchDrawing}
                  activeTool={activeTool}
                  activeColor={activeColor}
                  activeWidth={activeWidth}
                  activeOpacity={activeOpacity}
                  showAnnotations={showAnnotations}
                  scrollContainerRef={scrollContainerRef}
                  palmTracker={palmTracker}
                  onAddStroke={onAddStroke}
                  onReplaceStrokes={onReplaceStrokes}
                  onEraseStrokes={onEraseStrokes}
                  onInteractPage={onInteractPage}
                />
              </>
            )}
            {!rendered && (
              <div className="absolute inset-0 flex items-center justify-center bg-[#111927]/85 text-slate-300 text-xs gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                <span>Cargando página {pageNumber}...</span>
              </div>
            )}
          </div>
          {displayWidth > 0 && displayHeight > 0 && (
            <PdfImageControlsLayer
              pageNumber={pageNumber}
              cssWidth={displayWidth}
              cssHeight={displayHeight}
              images={images}
              isAnnotating={isAnnotating}
              showAnnotations={showAnnotations}
              isManagingImages={isManagingImages}
              selectedImageId={selectedImageId}
              activeDraft={activeImageDraft}
              onDraftChange={setActiveImageDraft}
              onSelectImage={onSelectImage}
              onDoneEditing={onDoneEditingImages}
              onUpdateImage={onUpdateImage}
              onRemoveImage={onRemoveImage}
              onInteractPage={onInteractPage}
            />
          )}
        </div>
        <span className="mt-1.5 text-[11px] font-mono-num text-slate-400">
          Página {pageNumber}
          {strokes.length > 0
            ? ` · ${strokes.length} ${strokes.length === 1 ? 'marca' : 'marcas'}`
            : ''}
          {images.length > 0
            ? ` · ${images.length} ${images.length === 1 ? 'imagen' : 'imágenes'}`
            : ''}
        </span>
      </div>
    );
  }
);

PdfPageCanvas.displayName = 'PdfPageCanvas';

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
  const panLastRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    x: number;
    y: number;
    time: number;
    engaged: boolean;
  } | null>(null);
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
    anchor: PageZoomAnchor | null;
  } | null>(null);
  const pendingAnchorRef = useRef<PageZoomAnchor | null>(null);
  const zoomSettlingUntilRef = useRef<number>(0);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [defaultPageRatio, setDefaultPageRatio] = useState(1.414);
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
  const [isScrollLocked, setIsScrollLocked] = useState(false);
  const isScrollLockedRef = useRef(isScrollLocked);
  isScrollLockedRef.current = isScrollLocked;
  const [allowTouchDrawing, setAllowTouchDrawing] = useState(false);
  const allowTouchDrawingRef = useRef(allowTouchDrawing);
  allowTouchDrawingRef.current = allowTouchDrawing;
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
  const [selectedImageId, setSelectedImageId] = useState<string | null>(null);
  const [isManagingImages, setIsManagingImages] = useState(false);
  const [isInsertingImage, setIsInsertingImage] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const imageFileInputRef = useRef<HTMLInputElement | null>(null);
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
    imagesByPage,
    saveStatus,
    addStroke,
    eraseStrokes,
    replacePageStrokes,
    addImage,
    updateImage,
    removeImage,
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
      flushNow({ forceCloud: false });
    }
  }, [currentPage, flushNow]);

  const handlePageVisible = useCallback((pageNum: number) => {
    // Ignore transient IntersectionObserver events right while zoom is anchoring
    if (performance.now() < zoomSettlingUntilRef.current) return;
    setCurrentPage((prev) => (prev !== pageNum ? pageNum : prev));
  }, []);

  const handleInteractPage = useCallback((pageNum: number) => {
    setCurrentPage((prev) => (prev !== pageNum ? pageNum : prev));
  }, []);

  const handleDoneEditingImages = useCallback(() => {
    setSelectedImageId(null);
    setIsManagingImages(false);
  }, []);

  const selectDrawingTool = useCallback((tool: AnnotationTool) => {
    setActiveTool(tool);
    setSelectedImageId(null);
    setIsManagingImages(false);
  }, []);

  const toggleAnnotating = () => {
    setIsAnnotating((prev) => {
      const next = !prev;
      if (next) {
        setShowAnnotations(true);
      } else {
        setIsScrollLocked(false);
        setConfirmClearPage(null);
        setSelectedImageId(null);
        setIsManagingImages(false);
        setImageError(null);
        flushNow({ forceCloud: true });
      }
      return next;
    });
  };

  const exitToReadOnly = () => {
    setIsAnnotating(false);
    setIsScrollLocked(false);
    setConfirmClearPage(null);
    setSelectedImageId(null);
    setIsManagingImages(false);
    setImageError(null);
    flushNow({ forceCloud: true });
  };

  const handleInsertImageBlob = useCallback(
    async (blob: Blob) => {
      const pageKey = String(currentPage);
      const existing = imagesByPage[pageKey] ?? [];
      if (existing.length >= MAX_IMAGES_PER_PAGE) {
        setImageError(
          `Máximo ${MAX_IMAGES_PER_PAGE} imágenes en la página ${currentPage}. Elimina alguna para añadir otra.`
        );
        return;
      }

      setIsInsertingImage(true);
      setImageError(null);
      try {
        const compressed = await compressImageFileForPdf(blob);

        // Compute page aspect ratio and visible viewport center on current page
        let pageAspectRatio = 1.414;
        let visibleCenter: { x: number; y: number } | undefined;
        const scrollEl = scrollContainerRef.current;
        const canvasEl = scrollEl?.querySelector<HTMLCanvasElement>(
          `[data-testid="pdf-page-canvas-${currentPage}"]`
        );
        if (scrollEl && canvasEl) {
          const pRect = canvasEl.getBoundingClientRect();
          const cRect = scrollEl.getBoundingClientRect();
          if (pRect.width > 40 && pRect.height > 40) {
            pageAspectRatio = pRect.height / pRect.width;
            const visLeft = Math.max(pRect.left, cRect.left);
            const visRight = Math.min(pRect.right, cRect.right);
            const visTop = Math.max(pRect.top, cRect.top);
            const visBottom = Math.min(pRect.bottom, cRect.bottom);
            if (visRight > visLeft && visBottom > visTop) {
              visibleCenter = {
                x: ((visLeft + visRight) / 2 - pRect.left) / pRect.width,
                y: ((visTop + visBottom) / 2 - pRect.top) / pRect.height,
              };
            }
          }
        }

        const box = createCenteredImagePlacement(
          compressed.naturalWidth,
          compressed.naturalHeight,
          pageAspectRatio,
          visibleCenter
        );
        const newImage: PdfAnnotationImage = {
          id: `img_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          dataUrl: compressed.dataUrl,
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          naturalRatio: box.naturalRatio,
        };

        setShowAnnotations(true);
        addImage(currentPage, newImage);
        setSelectedImageId(newImage.id);
        setIsManagingImages(false);
      } catch (err: unknown) {
        setImageError(
          err instanceof Error
            ? err.message
            : 'No se pudo insertar la imagen. Prueba con PNG, JPG o WebP.'
        );
      } finally {
        setIsInsertingImage(false);
      }
    },
    [addImage, currentPage, imagesByPage]
  );

  const handleImageFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      void handleInsertImageBlob(file);
    },
    [handleInsertImageBlob]
  );

  // Support direct Ctrl+V / clipboard image paste while annotating
  useEffect(() => {
    if (!isAnnotating || parseError) return;
    const handlePaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const blob = items[i].getAsFile();
          if (blob) {
            e.preventDefault();
            void handleInsertImageBlob(blob);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [handleInsertImageBlob, isAnnotating, parseError]);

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
  const currentPageImages = imagesByPage[String(currentPage)] ?? [];
  const currentPageMarksCount = currentPageStrokes.length + currentPageImages.length;
  const totalDocStrokes = Object.values(annotationsByPage).reduce(
    (sum, list) => sum + list.length,
    0
  );
  const totalDocImages = Object.values(imagesByPage).reduce(
    (sum, list) => sum + list.length,
    0
  );
  const totalDocMarks = totalDocStrokes + totalDocImages;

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
      .then(async (doc) => {
        if (!doc) return;
        if (!active) {
          void loadingTask?.destroy().catch(() => {});
          return;
        }
        try {
          const firstPage = await doc.getPage(1);
          const vp = firstPage.getViewport({ scale: 1 });
          const ratio = vp.height / Math.max(1, vp.width);
          if (active && Number.isFinite(ratio) && ratio > 0.3 && ratio < 4) {
            setDefaultPageRatio(ratio);
          }
        } catch {
          // Keep default A4 aspect ratio if first page probe fails
        }
        if (!active) return;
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

  const captureZoomAnchor = useCallback(
    (focalX?: number, focalY?: number): PageZoomAnchor | null => {
      const container = scrollContainerRef.current;
      if (!container) return null;

      const cRect = container.getBoundingClientRect();
      if (cRect.width <= 0 || cRect.height <= 0) return null;

      const fx = typeof focalX === 'number' && Number.isFinite(focalX) ? focalX : cRect.width / 2;
      const fy = typeof focalY === 'number' && Number.isFinite(focalY) ? focalY : cRect.height / 2;
      const focalClientX = cRect.left + fx;
      const focalClientY = cRect.top + fy;

      const pageBoxes = container.querySelectorAll<HTMLElement>('[data-pdf-page-box]');
      let bestEl: HTMLElement | null = null;
      let bestDist = Infinity;

      for (let i = 0; i < pageBoxes.length; i++) {
        const el = pageBoxes[i];
        const pRect = el.getBoundingClientRect();
        if (pRect.width <= 0 || pRect.height <= 0) continue;
        if (focalClientY >= pRect.top && focalClientY <= pRect.bottom) {
          bestEl = el;
          bestDist = 0;
          break;
        }
        const dist =
          focalClientY < pRect.top ? pRect.top - focalClientY : focalClientY - pRect.bottom;
        if (dist < bestDist) {
          bestDist = dist;
          bestEl = el;
        }
      }

      if (!bestEl) return null;
      const pageNumber = Number(bestEl.getAttribute('data-pdf-page-box'));
      if (!Number.isFinite(pageNumber) || pageNumber < 1) return null;

      const pRect = bestEl.getBoundingClientRect();
      const normX = Math.max(-0.5, Math.min(1.5, (focalClientX - pRect.left) / pRect.width));
      const normY = Math.max(-0.5, Math.min(1.5, (focalClientY - pRect.top) / pRect.height));

      return { pageNumber, normX, normY, focalX: fx, focalY: fy };
    },
    []
  );

  // Synchronously reposition scroll BEFORE browser paint right after zoom resizes page boxes!
  // Guarantees 0.0px centering snap and 0.0px vertical drift on multi-page PDFs at 60%–800% zoom.
  useLayoutEffect(() => {
    const anchor = pendingAnchorRef.current;
    if (!anchor) return;
    pendingAnchorRef.current = null;

    const container = scrollContainerRef.current;
    if (!container) return;

    const pageBox = container.querySelector<HTMLElement>(
      `[data-pdf-page-box="${anchor.pageNumber}"]`
    );
    if (!pageBox) return;

    const cRect = container.getBoundingClientRect();
    const pRect = pageBox.getBoundingClientRect();
    const pageOffsetLeftInScroll = container.scrollLeft + (pRect.left - cRect.left);
    const pageOffsetTopInScroll = container.scrollTop + (pRect.top - cRect.top);

    const nextPos = computePageAnchoredScrollPosition({
      pageOffsetLeftInScroll,
      pageOffsetTopInScroll,
      pageWidth: pRect.width,
      pageHeight: pRect.height,
      normX: anchor.normX,
      normY: anchor.normY,
      focalX: anchor.focalX,
      focalY: anchor.focalY,
      maxScrollLeft: container.scrollWidth - container.clientWidth,
      maxScrollTop: container.scrollHeight - container.clientHeight,
    });

    container.scrollLeft = nextPos.scrollLeft;
    container.scrollTop = nextPos.scrollTop;
  }, [zoom]);

  const applyZoomAnchored = useCallback(
    (targetZoom: number, focalX?: number, focalY?: number) => {
      const oldZoom = zoomRef.current;
      const clamped = Number(
        Math.max(PDF_MIN_ZOOM, Math.min(PDF_MAX_ZOOM, targetZoom)).toFixed(2)
      );
      if (Math.abs(clamped - oldZoom) < 0.005) return;

      stopInertia();
      pendingAnchorRef.current = captureZoomAnchor(focalX, focalY);
      zoomSettlingUntilRef.current = performance.now() + 300;
      setZoom(clamped);
    },
    [captureZoomAnchor, stopInertia]
  );

  // Desktop Ctrl+Wheel / trackpad pinch zoom up to 800% anchored at pointer position
  // (plus wheel lock when user activates "Fijar página" while annotating)
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleWheel = (ev: WheelEvent) => {
      if (isScrollLockedRef.current) {
        ev.preventDefault();
        return;
      }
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
        const adjustedAnchor: PageZoomAnchor | null = ps.anchor
          ? {
              ...ps.anchor,
              focalX: ps.anchor.focalX + ps.lastPanDx,
              focalY: ps.anchor.focalY + ps.lastPanDy,
            }
          : null;

        if (Math.abs(finalZoom - zoomRef.current) >= 0.01) {
          pendingAnchorRef.current = adjustedAnchor;
          zoomSettlingUntilRef.current = performance.now() + 300;
          setZoom(finalZoom);
        } else if (adjustedAnchor && scrollContainerRef.current) {
          const container = scrollContainerRef.current;
          const pageBox = container.querySelector<HTMLElement>(
            `[data-pdf-page-box="${adjustedAnchor.pageNumber}"]`
          );
          if (pageBox) {
            const cRect = container.getBoundingClientRect();
            const pRect = pageBox.getBoundingClientRect();
            const pos = computePageAnchoredScrollPosition({
              pageOffsetLeftInScroll: container.scrollLeft + (pRect.left - cRect.left),
              pageOffsetTopInScroll: container.scrollTop + (pRect.top - cRect.top),
              pageWidth: pRect.width,
              pageHeight: pRect.height,
              normX: adjustedAnchor.normX,
              normY: adjustedAnchor.normY,
              focalX: adjustedAnchor.focalX,
              focalY: adjustedAnchor.focalY,
              maxScrollLeft: container.scrollWidth - container.clientWidth,
              maxScrollTop: container.scrollHeight - container.clientHeight,
            });
            container.scrollLeft = pos.scrollLeft;
            container.scrollTop = pos.scrollTop;
          }
        }

        // Re-anchor remaining single finger so lifting one finger of a pinch never jumps scroll
        if (touchPointsRef.current.size === 1 && !allowTouchDrawingRef.current) {
          const remaining = Array.from(touchPointsRef.current.values())[0];
          panLastRef.current = {
            id: remaining.id,
            startX: remaining.x,
            startY: remaining.y,
            x: remaining.x,
            y: remaining.y,
            time: performance.now(),
            engaged: false,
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

        if (
          !cancelled &&
          !isScrollLockedRef.current &&
          !allowTouchDrawingRef.current &&
          !palmTrackerRef.current.isInPenCooldown() &&
          lastPan &&
          lastPan.engaged &&
          performance.now() - lastPan.time < 90
        ) {
          const speed = Math.hypot(velocityRef.current.vx, velocityRef.current.vy);
          if (speed > 1.2 && scrollContainerRef.current) {
            const maxSpeed = 55;
            const clampRatio = speed > maxSpeed ? maxSpeed / speed : 1;
            let vx = velocityRef.current.vx * clampRatio;
            let vy = velocityRef.current.vy * clampRatio;

            const step = () => {
              const container = scrollContainerRef.current;
              if (
                !container ||
                isScrollLockedRef.current ||
                palmTrackerRef.current.isInPenCooldown()
              ) {
                inertiaRafRef.current = null;
                return;
              }
              container.scrollLeft += vx;
              container.scrollTop += vy;
              vx *= 0.91;
              vy *= 0.91;
              if (Math.hypot(vx, vy) > 0.4) {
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

  // Reset transient gesture state when switching between annotating, lock, or touch-draw modes
  useEffect(() => {
    stopInertia();
    clearPinchPreview();
    touchPointsRef.current.clear();
    pinchStateRef.current = null;
    panLastRef.current = null;
    palmTrackerRef.current.reset();
  }, [isAnnotating, isScrollLocked, allowTouchDrawing, clearPinchPreview, stopInertia]);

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

  const handleScrollContainerPointerMoveCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'pen') {
      // Stylus hovering or moving: immediately stop inertia and suppress resting palm contacts
      stopInertia();
      if (!palmTrackerRef.current.isPenActive()) {
        palmTrackerRef.current.onPenHover();
      }
    }
  };

  const handleScrollContainerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isAnnotating || e.pointerType !== 'touch') return;
    if (isScrollLockedRef.current) return;
    if (isLikelyPalmContact(e.width, e.height)) return;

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
      // When "Dedo" touch-drawing is ON, 1-finger touch draws on the canvas (2 fingers pan & pinch-zoom!)
      if (allowTouchDrawingRef.current) {
        panLastRef.current = null;
        velocityRef.current = { vx: 0, vy: 0 };
        return;
      }
      panLastRef.current = {
        id: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        time: performance.now(),
        engaged: false,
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
        anchor: captureZoomAnchor(focalX, focalY),
      };
    }
  };

  const handleScrollContainerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isAnnotating || e.pointerType !== 'touch') return;
    if (isScrollLockedRef.current) return;
    if (isLikelyPalmContact(e.width, e.height)) return;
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

    if (
      touchPointsRef.current.size === 1 &&
      !pinchStateRef.current &&
      !allowTouchDrawingRef.current
    ) {
      const last = panLastRef.current;
      const now = performance.now();
      if (last && last.id === e.pointerId) {
        if (!last.engaged) {
          const totalDist = Math.hypot(e.clientX - last.startX, e.clientY - last.startY);
          if (totalDist < PAN_DEADZONE_PX) {
            return;
          }
          last.engaged = true;
          last.x = e.clientX;
          last.y = e.clientY;
          last.time = now;
          return;
        }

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
        last.x = e.clientX;
        last.y = e.clientY;
        last.time = now;
      }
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
                {!isAnnotating && totalDocMarks > 0 && (
                  <span className="px-1 py-0.5 rounded bg-amber-400/20 text-[10px] font-mono-num text-amber-200 leading-none">
                    {totalDocMarks}
                  </span>
                )}
              </button>

              {!isAnnotating && totalDocMarks > 0 && (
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
          data-save-status={saveStatus}
          className="w-full max-w-full overflow-x-hidden px-2.5 sm:px-3 py-1.5 bg-[#0a101c] border-b border-[#223047] flex flex-col gap-1.5 shrink-0"
        >
          {/* Row 1: Primary Tools + Image Insert + Page History Actions */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 w-full max-w-full">
            <div className="inline-flex flex-wrap items-center gap-1.5">
              <div className="inline-flex items-center rounded-lg bg-[#111927] border border-[#223047] p-0.5 gap-0.5">
                <button
                  type="button"
                  onClick={() => selectDrawingTool('highlighter')}
                  aria-pressed={activeTool === 'highlighter' && !isManagingImages && !selectedImageId}
                  aria-label="Subrayador translúcido"
                  data-testid="pdf-tool-highlighter"
                  className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                    activeTool === 'highlighter' && !isManagingImages && !selectedImageId
                      ? 'bg-amber-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Highlighter className="w-3.5 h-3.5 shrink-0" />
                  <span>Subrayar</span>
                </button>
                <button
                  type="button"
                  onClick={() => selectDrawingTool('pen')}
                  aria-pressed={activeTool === 'pen' && !isManagingImages && !selectedImageId}
                  aria-label="Bolígrafo de precisión"
                  data-testid="pdf-tool-pen"
                  className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                    activeTool === 'pen' && !isManagingImages && !selectedImageId
                      ? 'bg-sky-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <PenTool className="w-3.5 h-3.5 shrink-0" />
                  <span>Bolígrafo</span>
                </button>
                <button
                  type="button"
                  onClick={() => selectDrawingTool('eraser')}
                  aria-pressed={activeTool === 'eraser' && !isManagingImages && !selectedImageId}
                  aria-label="Goma de precisión por punta"
                  data-testid="pdf-tool-eraser"
                  className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                    activeTool === 'eraser' && !isManagingImages && !selectedImageId
                      ? 'bg-rose-400 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Eraser className="w-3.5 h-3.5 shrink-0" />
                  <span>Goma</span>
                </button>
              </div>

              <input
                ref={imageFileInputRef}
                type="file"
                accept="image/*"
                onChange={handleImageFileChange}
                aria-label="Seleccionar imagen o esquema para insertar en el PDF"
                data-testid="pdf-image-file-input"
                className="sr-only"
              />
              <button
                type="button"
                disabled={isInsertingImage}
                onClick={() => imageFileInputRef.current?.click()}
                aria-label="Insertar imagen o esquema en el PDF"
                title="Insertar imagen o esquema (también puedes pegar con Ctrl+V)"
                data-testid="pdf-tool-insert-image"
                className="min-h-[30px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] hover:border-emerald-400/70 text-emerald-300 hover:text-emerald-200 disabled:opacity-50 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
              >
                {isInsertingImage ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <ImagePlus className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>Imagen</span>
              </button>

              {currentPageImages.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (isManagingImages || selectedImageId) {
                      handleDoneEditingImages();
                    } else {
                      setShowAnnotations(true);
                      setIsManagingImages(true);
                      if (currentPageImages.length === 1) {
                        setSelectedImageId(currentPageImages[0].id);
                      }
                    }
                  }}
                  aria-pressed={isManagingImages || Boolean(selectedImageId)}
                  aria-label="Mover o cambiar tamaño de imágenes en esta página"
                  title="Mover, encoger o eliminar imágenes insertadas"
                  data-testid="pdf-edit-images-btn"
                  className={`min-h-[30px] px-2 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                    isManagingImages || selectedImageId
                      ? 'bg-sky-400 border-sky-300 text-slate-950'
                      : 'bg-[#111927] border-[#223047] text-sky-300 hover:border-sky-400/60'
                  }`}
                >
                  <Move className="w-3.5 h-3.5 shrink-0" />
                  <span>Ajustar ({currentPageImages.length})</span>
                </button>
              )}
            </div>

            {/* Right controls: Page Lock + Touch Draw + Read-only + Per-page Undo / Redo / Visibility / Clear */}
            <div className="inline-flex flex-wrap items-center gap-1 ml-auto">
              <button
                type="button"
                onClick={() => setIsScrollLocked((v) => !v)}
                aria-pressed={isScrollLocked}
                aria-label={
                  isScrollLocked
                    ? 'Desbloquear desplazamiento de la página'
                    : 'Fijar página para escribir sin que se mueva'
                }
                title={
                  isScrollLocked
                    ? 'Página fija (pulsa para volver a desplazar con el dedo)'
                    : 'Fijar página para que no se mueva ni se descoloque al escribir'
                }
                data-testid="pdf-lock-scroll-btn"
                className={`min-h-[30px] px-2 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                  isScrollLocked
                    ? 'bg-emerald-400 border-emerald-300 text-slate-950'
                    : 'bg-[#111927] border-[#223047] text-slate-200 hover:border-emerald-400/60 hover:text-white'
                }`}
              >
                {isScrollLocked ? (
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Unlock className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{isScrollLocked ? 'Fija' : 'Fijar'}</span>
              </button>
              <button
                type="button"
                onClick={() => setAllowTouchDrawing((v) => !v)}
                aria-pressed={allowTouchDrawing}
                aria-label={
                  allowTouchDrawing
                    ? 'Volver a modo solo lápiz (palma bloqueada)'
                    : 'Permitir escribir o subrayar también con el dedo'
                }
                title={
                  allowTouchDrawing
                    ? 'Dedo activado (1 dedo escribe, 2 dedos mueven/zoom)'
                    : 'Solo lápiz (el dedo mueve la página; activa si usas lápiz pasivo o dedo)'
                }
                data-testid="pdf-touch-draw-btn"
                className={`min-h-[30px] px-2 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                  allowTouchDrawing
                    ? 'bg-sky-400/25 border-sky-400 text-sky-200'
                    : 'bg-[#111927] border-[#223047] text-slate-300 hover:text-white'
                }`}
              >
                <Hand className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">{allowTouchDrawing ? 'Dedo sí' : 'Solo lápiz'}</span>
              </button>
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
                title="Deshacer último cambio de esta página"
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
                disabled={currentPageMarksCount === 0}
                onClick={() => setConfirmClearPage(currentPage)}
                aria-label={`Limpiar anotaciones de página ${currentPage}`}
                title={`Limpiar todas las marcas e imágenes de la página ${currentPage}`}
                data-testid="pdf-clear-page-btn"
                className="min-h-[30px] px-2 rounded-lg bg-[#111927] border border-[#223047] hover:border-rose-400/60 text-rose-300 hover:text-rose-200 disabled:opacity-35 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Limpiar pág.</span>
              </button>
            </div>
          </div>

          {imageError && (
            <div
              role="alert"
              data-testid="pdf-image-error-banner"
              className="flex items-center justify-between gap-2 rounded-lg bg-rose-500/15 border border-rose-400/40 px-2.5 py-1.5 text-xs text-rose-100"
            >
              <span>{imageError}</span>
              <button
                type="button"
                onClick={() => setImageError(null)}
                aria-label="Cerrar aviso de imagen"
                className="p-0.5 rounded hover:bg-rose-400/20 text-rose-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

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
                    const selected = Math.abs(penWidth - presetWidth) < 0.00012;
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
                    step={0.00005}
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
          {confirmClearPage === currentPage && currentPageMarksCount > 0 && (
            <div
              data-testid="pdf-clear-confirm-bar"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-rose-500/10 border border-rose-400/40 px-2.5 py-1.5 text-xs text-rose-100"
            >
              <span>
                ¿Borrar las <strong>{currentPageMarksCount}</strong>{' '}
                {currentPageMarksCount === 1 ? 'anotación' : 'anotaciones'} de la página {currentPage}?
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    clearPage(currentPage);
                    setConfirmClearPage(null);
                    setSelectedImageId(null);
                    setIsManagingImages(false);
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
        data-scroll-locked={isScrollLocked ? 'true' : 'false'}
        onPointerDownCapture={handleScrollContainerPointerDownCapture}
        onPointerMoveCapture={handleScrollContainerPointerMoveCapture}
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
                defaultPageRatio={defaultPageRatio}
                strokes={annotationsByPage[String(pageNum)] ?? EMPTY_STROKES}
                images={imagesByPage[String(pageNum)] ?? EMPTY_IMAGES}
                isAnnotating={isAnnotating}
                allowTouchDrawing={allowTouchDrawing}
                activeTool={activeTool}
                activeColor={activeColor}
                activeWidth={activeWidth}
                activeOpacity={activeOpacity}
                showAnnotations={showAnnotations}
                isManagingImages={isManagingImages}
                selectedImageId={selectedImageId}
                scrollContainerRef={scrollContainerRef}
                palmTracker={palmTrackerRef.current}
                onAddStroke={addStroke}
                onReplaceStrokes={replacePageStrokes}
                onEraseStrokes={eraseStrokes}
                onSelectImage={setSelectedImageId}
                onDoneEditingImages={handleDoneEditingImages}
                onUpdateImage={updateImage}
                onRemoveImage={removeImage}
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
