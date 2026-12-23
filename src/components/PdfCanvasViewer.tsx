import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  Download,
  Eraser,
  ExternalLink,
  Eye,
  EyeOff,
  Highlighter,
  ImagePlus,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  MoreVertical,
  Move,
  Palette,
  Pencil,
  Plus,
  Redo2,
  Sparkles,
  Trash2,
  Undo2,
  X,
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
  formatCompactPdfTitle,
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
  computeFitToWidthPageWidth,
  computePageAnchoredScrollPosition,
  computeSafeCanvasBackingScale,
  computeViewportTileRect,
  createPalmRejectionTracker,
  DEFAULT_POST_PEN_COOLDOWN_MS,
  PDF_MAX_ZOOM,
  PDF_MIN_ZOOM,
  shouldBlockTouchForPalmRejection,
  shouldUpdateViewportTile,
  stepPdfZoom,
  type PageZoomAnchor,
  type PalmRejectionTracker,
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

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

interface PdfCanvasViewerProps {
  pdfBytes: Uint8Array;
  fileName: string;
  temaNum?: number | null;
  fileId?: string | null;
  isFullscreen?: boolean;
  /** Optional compact single-line title override (e.g. from StudyPdfViewerModal) */
  headerTitle?: string;
  /** Optional back/close callback rendered as `←` at the far left of the single-row top bar */
  onBack?: () => void;
  /** External browser fullscreen state (optional; falls back to viewer-managed fullscreen) */
  isBrowserFullscreen?: boolean;
  /** External browser fullscreen toggle (optional; falls back to viewer-managed fullscreen) */
  onToggleBrowserFullscreen?: () => void;
  /** Optional topic read state & toggle exposed in compact `⋮` menu */
  isTopicRead?: boolean;
  onMarkTopicRead?: () => void;
  /** Optional AI question generator exposed in compact `⋮` menu */
  generatingAi?: boolean;
  onGenerateMoreQuestions?: () => void;
  /** Optional external Drive link exposed in compact `⋮` menu */
  driveOpenUrl?: string;
}

interface PdfPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  containerWidth: number;
  zoom: number;
  fitFullWidth: boolean;
  defaultPageRatio: number;
  strokes: PdfAnnotationStroke[];
  images: PdfAnnotationImage[];
  activeTool: AnnotationTool;
  activeColor: string;
  activeWidth: number;
  activeOpacity: number;
  showAnnotations: boolean;
  isManagingImages: boolean;
  selectedImageId: string | null;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  palmTracker: PalmRejectionTracker;
  onPenActivity: (phase: 'hover' | 'down' | 'up', pointerId?: number) => void;
  onStrokeStart: () => void;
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
    fitFullWidth,
    defaultPageRatio,
    strokes,
    images,
    activeTool,
    activeColor,
    activeWidth,
    activeOpacity,
    showAnnotations,
    isManagingImages,
    selectedImageId,
    scrollContainerRef,
    palmTracker,
    onPenActivity,
    onStrokeStart,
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

    // Deterministic synchronous CSS dimensions derived directly from container width & zoom (fit-to-width)
    const pageRatio = measuredRatio ?? defaultPageRatio;
    const basePageWidth = computeFitToWidthPageWidth(
      containerWidth,
      8,
      fitFullWidth ? undefined : 960
    );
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
    }, [pdfDoc, pageNumber, containerWidth, displayWidth, inView, pageRatio, rendered]);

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
          data-pdf-touch-surface="true"
          className="relative rounded-[2px] overflow-visible bg-white shadow-md"
          style={{
            width: `${displayWidth}px`,
            height: `${displayHeight}px`,
            touchAction: 'pan-x pan-y pinch-zoom',
          }}
        >
          <div className="relative w-full h-full rounded-[2px] overflow-hidden">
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
                  isAnnotating={true}
                  activeTool={activeTool}
                  activeColor={activeColor}
                  activeWidth={activeWidth}
                  activeOpacity={activeOpacity}
                  showAnnotations={showAnnotations}
                  scrollContainerRef={scrollContainerRef}
                  palmTracker={palmTracker}
                  onPenActivity={onPenActivity}
                  onStrokeStart={onStrokeStart}
                  onAddStroke={onAddStroke}
                  onReplaceStrokes={onReplaceStrokes}
                  onEraseStrokes={onEraseStrokes}
                  onInteractPage={onInteractPage}
                />
              </>
            )}
            {!rendered && (
              <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#111827]/85 text-slate-300 text-xs gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                <span>Pág. {pageNumber}...</span>
              </div>
            )}
          </div>
          {displayWidth > 0 && displayHeight > 0 && (
            <PdfImageControlsLayer
              pageNumber={pageNumber}
              cssWidth={displayWidth}
              cssHeight={displayHeight}
              images={images}
              isAnnotating={true}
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
  isFullscreen = true,
  headerTitle,
  onBack,
  isBrowserFullscreen,
  onToggleBrowserFullscreen,
  isTopicRead = false,
  onMarkTopicRead,
  generatingAi = false,
  onGenerateMoreQuestions,
  driveOpenUrl,
}) => {
  const viewerRootRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pagesContentRef = useRef<HTMLDivElement | null>(null);
  const palmTrackerRef = useRef<PalmRejectionTracker>(createPalmRejectionTracker());

  // Imperative automatic palm-rejection refs (zero React re-renders on pen hover/stroke)
  const penLockRef = useRef<boolean>(false);
  const penCooldownUntilRef = useRef<number>(0);
  const penReleaseTimerRef = useRef<number | null>(null);
  const activePenIdsRef = useRef<Set<number>>(new Set());

  const pendingAnchorRef = useRef<PageZoomAnchor | null>(null);
  const zoomSettlingUntilRef = useRef<number>(0);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [defaultPageRatio, setDefaultPageRatio] = useState(1.414);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const [containerWidth, setContainerWidth] = useState(() =>
    typeof window !== 'undefined' && window.innerWidth > 200 ? window.innerWidth : 760
  );
  const [loading, setLoading] = useState(true);
  const [parseError, setParseError] = useState<string | null>(null);
  const [fallbackBlobUrl, setFallbackBlobUrl] = useState<string | null>(null);

  // Ultracompact bar + Total Reading Mode + Floating Popovers
  const [isBarHidden, setIsBarHidden] = useState(false);
  const [stylePopoverOpen, setStylePopoverOpen] = useState(false);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [internalBrowserFs, setInternalBrowserFs] = useState(false);
  const floatingPopoverRef = useRef<HTMLDivElement | null>(null);

  // Persistent stylus tool preferences (always ready to draw — zero manual pen/touch mode toggles)
  const initialPrefsRef = useRef(loadAnnotationToolPrefs());
  const [activeTool, setActiveTool] = useState<AnnotationTool>('pen');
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

  const effectiveBrowserFullscreen =
    typeof isBrowserFullscreen === 'boolean' ? isBrowserFullscreen : internalBrowserFs;

  useEffect(() => {
    saveAnnotationToolPrefs({
      penColor,
      penWidth,
      highlighterColor,
      highlighterWidth,
      eraserWidth,
    });
  }, [penColor, penWidth, highlighterColor, highlighterWidth, eraserWidth]);

  // Keep internal browser fullscreen state synced when used standalone
  useEffect(() => {
    if (typeof isBrowserFullscreen === 'boolean') return;
    const onFsChange = () => {
      const doc = document as FullscreenDocument;
      setInternalBrowserFs(Boolean(doc.fullscreenElement || doc.webkitFullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, [isBrowserFullscreen]);

  const handleToggleBrowserFullscreen = useCallback(async () => {
    if (onToggleBrowserFullscreen) {
      onToggleBrowserFullscreen();
      return;
    }
    const doc = document as FullscreenDocument;
    const target = viewerRootRef.current as FullscreenElement | null;
    try {
      if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        if (doc.exitFullscreen) {
          await doc.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      } else if (target?.requestFullscreen) {
        await target.requestFullscreen();
      } else if (target?.webkitRequestFullscreen) {
        await target.webkitRequestFullscreen();
      }
    } catch {
      // Silent fallback if browser or iframe restricts Fullscreen API
    }
  }, [onToggleBrowserFullscreen]);

  const closeAllPopovers = useCallback(() => {
    setStylePopoverOpen(false);
    setZoomMenuOpen(false);
    setMoreMenuOpen(false);
    setConfirmClearPage(null);
  }, []);

  // Outside tap or Escape closes any open floating popover (stopping Escape from closing viewer when popover was open)
  useEffect(() => {
    if (!stylePopoverOpen && !zoomMenuOpen && !moreMenuOpen) return;
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (floatingPopoverRef.current?.contains(target)) return;
      const topBar = viewerRootRef.current?.querySelector('[data-testid="pdf-top-bar"]');
      if (topBar?.contains(target)) return;
      closeAllPopovers();
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeAllPopovers();
      }
    };
    window.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleKey, true);
    return () => {
      window.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleKey, true);
    };
  }, [closeAllPopovers, moreMenuOpen, stylePopoverOpen, zoomMenuOpen]);

  // =========================================================================
  // ADVANCED AUTOMATIC PALM REJECTION (Honor Pad 9 + Honor Choice Pencil)
  // 1. Immediate proximity/hover lock (`touch-action: none` imperatively)
  // 2. 700ms inter-letter/word cooldown before restoring `pan-x pan-y pinch-zoom`
  // 3. `{ passive: false }` touchstart/touchmove area filter (`radiusX/Y > 20`)
  // 4. Block Chrome/MagicOS contextmenu, selectstart & dragstart menus
  // =========================================================================
  const applyTouchActionImperative = useCallback((locked: boolean) => {
    penLockRef.current = locked;
    const root = viewerRootRef.current;
    const scrollEl = scrollContainerRef.current;
    const touchActionValue = locked ? 'none' : 'pan-x pan-y pinch-zoom';

    if (root) {
      root.setAttribute('data-pen-lock', locked ? 'true' : 'false');
      root.classList.toggle('pdf-pen-locked', locked);
    }
    if (scrollEl) {
      scrollEl.style.touchAction = touchActionValue;
      const surfaces = scrollEl.querySelectorAll<HTMLElement>('[data-pdf-touch-surface]');
      for (let i = 0; i < surfaces.length; i++) {
        surfaces[i].style.touchAction = touchActionValue;
      }
    }
  }, []);

  const scheduleCooldownReleaseCheck = useCallback(() => {
    if (penReleaseTimerRef.current !== null) {
      window.clearTimeout(penReleaseTimerRef.current);
      penReleaseTimerRef.current = null;
    }
    const remaining = Math.max(
      16,
      penCooldownUntilRef.current - Date.now() + 12
    );
    penReleaseTimerRef.current = window.setTimeout(() => {
      penReleaseTimerRef.current = null;
      if (activePenIdsRef.current.size === 0 && Date.now() >= penCooldownUntilRef.current) {
        applyTouchActionImperative(false);
      } else if (activePenIdsRef.current.size === 0) {
        scheduleCooldownReleaseCheck();
      }
    }, remaining);
  }, [applyTouchActionImperative]);

  const handlePenActivity = useCallback(
    (phase: 'hover' | 'down' | 'up' | 'leave', pointerId?: number) => {
      const now = Date.now();
      penCooldownUntilRef.current = now + DEFAULT_POST_PEN_COOLDOWN_MS;

      if (phase === 'down') {
        if (typeof pointerId === 'number') {
          activePenIdsRef.current.add(pointerId);
          palmTrackerRef.current.onPenDown(pointerId, now);
        }
        if (penReleaseTimerRef.current !== null) {
          window.clearTimeout(penReleaseTimerRef.current);
          penReleaseTimerRef.current = null;
        }
        applyTouchActionImperative(true);
        return;
      }

      if (phase === 'hover') {
        palmTrackerRef.current.onPenHover(now);
        applyTouchActionImperative(true);
        // Auto-release 700ms after the last hover signal if stylus moves away without firing pointerleave
        if (activePenIdsRef.current.size === 0) {
          scheduleCooldownReleaseCheck();
        }
        return;
      }

      if (phase === 'up') {
        if (typeof pointerId === 'number') {
          activePenIdsRef.current.delete(pointerId);
          palmTrackerRef.current.onPenUp(pointerId, now);
        } else {
          activePenIdsRef.current.clear();
        }
        applyTouchActionImperative(true);
        scheduleCooldownReleaseCheck();
        return;
      }

      // phase === 'leave'
      activePenIdsRef.current.clear();
      palmTrackerRef.current.onPenLeave(now);
      applyTouchActionImperative(true);
      scheduleCooldownReleaseCheck();
    },
    [applyTouchActionImperative, scheduleCooldownReleaseCheck]
  );

  // Attach viewer-level proximity/hover/pen capture listeners + `{ passive: false }` palm touch filters
  useEffect(() => {
    const root = viewerRootRef.current;
    const scrollEl = scrollContainerRef.current;
    if (!root || !scrollEl) return;

    const onPenEnterOrMove = (ev: PointerEvent) => {
      if (ev.pointerType !== 'pen') return;
      handlePenActivity(ev.type === 'pointerdown' ? 'down' : 'hover', ev.pointerId);
    };

    const onPenUpOrCancel = (ev: PointerEvent) => {
      if (ev.pointerType !== 'pen') return;
      handlePenActivity('up', ev.pointerId);
    };

    const onPenLeave = (ev: PointerEvent) => {
      if (ev.pointerType !== 'pen') return;
      handlePenActivity('leave', ev.pointerId);
    };

    const onTouchPalmGuard = (ev: TouchEvent) => {
      const touches: Array<{ radiusX?: number; radiusY?: number }> = [];
      for (let i = 0; i < ev.touches.length; i++) {
        const t = ev.touches[i];
        touches.push({ radiusX: t.radiusX, radiusY: t.radiusY });
      }
      if (
        shouldBlockTouchForPalmRejection({
          penLocked: penLockRef.current,
          nowMs: Date.now(),
          cooldownUntilMs: penCooldownUntilRef.current,
          touches,
        })
      ) {
        if (ev.cancelable) {
          ev.preventDefault();
        }
      }
    };

    const preventAccidentalBrowserMenu = (ev: Event) => {
      const target = ev.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      ev.preventDefault();
    };

    root.addEventListener('pointerenter', onPenEnterOrMove, { capture: true });
    root.addEventListener('pointerover', onPenEnterOrMove, { capture: true });
    root.addEventListener('pointermove', onPenEnterOrMove, { capture: true });
    root.addEventListener('pointerdown', onPenEnterOrMove, { capture: true });
    root.addEventListener('pointerleave', onPenLeave, { capture: true });
    window.addEventListener('pointerup', onPenUpOrCancel, { capture: true });
    window.addEventListener('pointercancel', onPenUpOrCancel, { capture: true });

    scrollEl.addEventListener('touchstart', onTouchPalmGuard, { passive: false });
    scrollEl.addEventListener('touchmove', onTouchPalmGuard, { passive: false });
    scrollEl.addEventListener('contextmenu', preventAccidentalBrowserMenu);
    scrollEl.addEventListener('selectstart', preventAccidentalBrowserMenu);
    scrollEl.addEventListener('dragstart', preventAccidentalBrowserMenu);

    return () => {
      root.removeEventListener('pointerenter', onPenEnterOrMove, { capture: true });
      root.removeEventListener('pointerover', onPenEnterOrMove, { capture: true });
      root.removeEventListener('pointermove', onPenEnterOrMove, { capture: true });
      root.removeEventListener('pointerdown', onPenEnterOrMove, { capture: true });
      root.removeEventListener('pointerleave', onPenLeave, { capture: true });
      window.removeEventListener('pointerup', onPenUpOrCancel, { capture: true });
      window.removeEventListener('pointercancel', onPenUpOrCancel, { capture: true });

      scrollEl.removeEventListener('touchstart', onTouchPalmGuard);
      scrollEl.removeEventListener('touchmove', onTouchPalmGuard);
      scrollEl.removeEventListener('contextmenu', preventAccidentalBrowserMenu);
      scrollEl.removeEventListener('selectstart', preventAccidentalBrowserMenu);
      scrollEl.removeEventListener('dragstart', preventAccidentalBrowserMenu);

      if (penReleaseTimerRef.current !== null) {
        window.clearTimeout(penReleaseTimerRef.current);
        penReleaseTimerRef.current = null;
      }
    };
  }, [handlePenActivity]);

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

  const handleToolButtonClick = useCallback(
    (tool: AnnotationTool) => {
      setZoomMenuOpen(false);
      setMoreMenuOpen(false);
      setShowAnnotations(true);
      setSelectedImageId(null);
      setIsManagingImages(false);
      if (activeTool === tool) {
        setStylePopoverOpen((open) => !open);
      } else {
        setActiveTool(tool);
        setStylePopoverOpen(false);
      }
    },
    [activeTool]
  );

  const handleInsertImageBlob = useCallback(
    async (blob: Blob) => {
      const pageKey = String(currentPage);
      const existing = imagesByPage[pageKey] ?? [];
      if (existing.length >= MAX_IMAGES_PER_PAGE) {
        setImageError(
          `Máximo ${MAX_IMAGES_PER_PAGE} imágenes en la página ${currentPage}.`
        );
        return;
      }

      setIsInsertingImage(true);
      setImageError(null);
      try {
        const compressed = await compressImageFileForPdf(blob);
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
        setMoreMenuOpen(false);
      } catch (err: unknown) {
        setImageError(
          err instanceof Error
            ? err.message
            : 'No se pudo insertar la imagen.'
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

  // Support Ctrl+V image paste
  useEffect(() => {
    if (parseError) return;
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
  }, [handleInsertImageBlob, parseError]);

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

  // Responsive fit-to-width observer: immediately recalculates on resize, fullscreen toggle & tablet rotation
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const next = el.clientWidth;
      if (next > 100) setContainerWidth(next);
    };
    updateWidth();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateWidth);
      ro.observe(el);
    }
    const scheduleUpdate = () => requestAnimationFrame(updateWidth);
    window.addEventListener('resize', scheduleUpdate);
    window.addEventListener('orientationchange', scheduleUpdate);
    document.addEventListener('fullscreenchange', scheduleUpdate);
    document.addEventListener('webkitfullscreenchange', scheduleUpdate);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', scheduleUpdate);
      window.removeEventListener('orientationchange', scheduleUpdate);
      document.removeEventListener('fullscreenchange', scheduleUpdate);
      document.removeEventListener('webkitfullscreenchange', scheduleUpdate);
    };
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
          // Keep default A4 ratio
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

      pendingAnchorRef.current = captureZoomAnchor(focalX, focalY);
      zoomSettlingUntilRef.current = performance.now() + 300;
      setZoom(clamped);
    },
    [captureZoomAnchor]
  );

  // Desktop Ctrl+Wheel / trackpad pinch zoom up to 800% anchored at pointer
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

  const displayTitle = headerTitle || formatCompactPdfTitle(temaNum, null, fileName);
  const pageNumbers = Array.from({ length: numPages }, (_, i) => i + 1);

  const saveTooltip =
    saveStatus === 'saving'
      ? 'Guardando anotaciones...'
      : saveStatus === 'saved_local'
      ? 'Guardado en el dispositivo'
      : 'Guardado en la nube';

  return (
    <div
      ref={viewerRootRef}
      data-testid="pdf-canvas-viewer-root"
      data-pen-lock="false"
      data-doc-id={docId}
      className="relative flex flex-col h-full w-full max-w-full overflow-hidden bg-[#111827] pdf-viewer-surface"
    >
      {/* Hidden file input for optional image insertion */}
      <input
        ref={imageFileInputRef}
        type="file"
        accept="image/*"
        onChange={handleImageFileChange}
        aria-label="Insertar imagen en el PDF"
        data-testid="pdf-image-file-input"
        className="sr-only"
      />

      {/* ULTRACOMPACT SINGLE-ROW TOP BAR (38px-42px, strictly 1 row, zero wrap) */}
      {!isBarHidden && (
        <header
          data-testid="pdf-top-bar"
          className="w-full h-[40px] max-h-[42px] py-1 px-2 bg-[#0f172a]/95 border-b border-slate-800/90 flex items-center flex-nowrap gap-1.5 overflow-x-auto pdf-scrollbar-none shrink-0"
        >
          {/* Left: Back icon + Compact 1-line Title + Discrete page ratio (3/24) */}
          <div className="flex items-center gap-1.5 min-w-0 shrink-0">
            {onBack && (
              <button
                type="button"
                onClick={() => {
                  flushNow({ forceCloud: true });
                  onBack();
                }}
                aria-label="Cerrar visor PDF"
                title="Volver (Esc)"
                data-testid="pdf-viewer-close-btn"
                className="w-7 h-7 rounded-md text-slate-200 hover:bg-slate-800 hover:text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <span
              data-testid="pdf-viewer-title"
              title={displayTitle}
              className="text-xs font-semibold text-slate-100 truncate max-w-[160px] sm:max-w-[260px] leading-none"
            >
              {displayTitle}
            </span>
            <span
              data-testid="pdf-page-indicator"
              className="text-[11px] font-mono-num text-slate-400 tabular-nums whitespace-nowrap shrink-0 leading-none"
            >
              {numPages > 0 ? currentPage : 0}/{numPages}
            </span>
          </div>

          {/* Right: Compact 28x28 Icon-Only Stylus Tools + Popover Trigger + Undo/Redo + Fullscreen + Save + Hide Bar */}
          <div className="flex items-center gap-1 ml-auto shrink-0 flex-nowrap">
            {!parseError && (
              <>
                <button
                  type="button"
                  onClick={() => handleToolButtonClick('pen')}
                  aria-pressed={activeTool === 'pen'}
                  aria-label="Lápiz"
                  title="Lápiz (pulsa de nuevo para color y grosor)"
                  data-testid="pdf-tool-pen"
                  className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                    activeTool === 'pen'
                      ? 'bg-sky-400 text-slate-950'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Pencil className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => handleToolButtonClick('highlighter')}
                  aria-pressed={activeTool === 'highlighter'}
                  aria-label="Subrayador"
                  title="Subrayador (pulsa de nuevo para color y grosor)"
                  data-testid="pdf-tool-highlighter"
                  className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                    activeTool === 'highlighter'
                      ? 'bg-amber-400 text-slate-950'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Highlighter className="w-4 h-4" />
                </button>

                {/* Active Color Dot / Thickness Popover Trigger */}
                <button
                  type="button"
                  onClick={() => {
                    setZoomMenuOpen(false);
                    setMoreMenuOpen(false);
                    setStylePopoverOpen((open) => !open);
                  }}
                  aria-expanded={stylePopoverOpen}
                  aria-label="Color y grosor"
                  title="Color y grosor"
                  data-testid="pdf-style-popover-trigger"
                  className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                    stylePopoverOpen ? 'bg-slate-700' : 'hover:bg-slate-800'
                  }`}
                >
                  {activeTool === 'eraser' ? (
                    <span className="w-3.5 h-3.5 rounded-full border-2 border-rose-400 bg-rose-400/25 block" />
                  ) : (
                    <span
                      className="w-4 h-4 rounded-full border border-white/75 block shadow-xs"
                      style={{ backgroundColor: activeColor }}
                    />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => handleToolButtonClick('eraser')}
                  aria-pressed={activeTool === 'eraser'}
                  aria-label="Goma"
                  title="Goma (pulsa de nuevo para grosor)"
                  data-testid="pdf-tool-eraser"
                  className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                    activeTool === 'eraser'
                      ? 'bg-rose-400 text-slate-950'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Eraser className="w-4 h-4" />
                </button>

                <span aria-hidden="true" className="w-px h-4 bg-slate-700/70 mx-0.5 shrink-0" />

                <button
                  type="button"
                  disabled={!canUndoPage(currentPage)}
                  onClick={() => undoPage(currentPage)}
                  aria-label="Deshacer"
                  title="Deshacer"
                  data-testid="pdf-undo-btn"
                  className="w-7 h-7 rounded-md text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-30 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                >
                  <Undo2 className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  disabled={!canRedoPage(currentPage)}
                  onClick={() => redoPage(currentPage)}
                  aria-label="Rehacer"
                  title="Rehacer"
                  data-testid="pdf-redo-btn"
                  className="w-7 h-7 rounded-md text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-30 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                >
                  <Redo2 className="w-4 h-4" />
                </button>
              </>
            )}

            {/* Compact Zoom Trigger */}
            <button
              type="button"
              onClick={() => {
                setStylePopoverOpen(false);
                setMoreMenuOpen(false);
                setZoomMenuOpen((open) => !open);
              }}
              aria-expanded={zoomMenuOpen}
              aria-label={`Zoom ${Math.round(zoom * 100)}%`}
              title="Zoom (ajustar al ancho o ampliar)"
              data-testid="pdf-zoom-value"
              className={`h-7 px-1.5 rounded-md text-[11px] font-mono-num tabular-nums whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                zoomMenuOpen
                  ? 'bg-sky-500/20 text-sky-200'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              {Math.round(zoom * 100)}%
            </button>

            {/* Browser Fullscreen Icon Button */}
            <button
              type="button"
              onClick={() => void handleToggleBrowserFullscreen()}
              aria-label={
                effectiveBrowserFullscreen
                  ? 'Salir de pantalla completa del navegador'
                  : 'Pantalla completa del navegador'
              }
              title={
                effectiveBrowserFullscreen
                  ? 'Salir de pantalla completa'
                  : 'Pantalla completa del navegador'
              }
              data-testid="pdf-fullscreen-toggle"
              className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                effectiveBrowserFullscreen
                  ? 'bg-sky-400 text-slate-950'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              {effectiveBrowserFullscreen ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>

            {/* Minimal Save Indicator (14px cloud icon, zero long status text) */}
            {!parseError && (
              <span
                data-testid="pdf-save-indicator"
                data-save-status={saveStatus}
                title={saveTooltip}
                aria-label={saveTooltip}
                className="w-5 h-7 flex items-center justify-center shrink-0"
              >
                {saveStatus === 'saving' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                ) : saveStatus === 'saved_local' ? (
                  <Cloud className="w-3.5 h-3.5 text-sky-400" />
                ) : (
                  <Cloud className="w-3.5 h-3.5 text-emerald-400" />
                )}
              </span>
            )}

            {/* Compact More Options Menu Trigger (Tema leído, +15 IA, Imagen, Limpiar pág., Descargar) */}
            <button
              type="button"
              onClick={() => {
                setStylePopoverOpen(false);
                setZoomMenuOpen(false);
                setConfirmClearPage(null);
                setMoreMenuOpen((open) => !open);
              }}
              aria-expanded={moreMenuOpen}
              aria-label="Más opciones"
              title="Más opciones"
              data-testid="pdf-more-options-btn"
              className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                moreMenuOpen
                  ? 'bg-slate-700 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <MoreVertical className="w-4 h-4" />
            </button>

            {/* Hide Top Bar (Total Reading Mode) */}
            <button
              type="button"
              onClick={() => {
                closeAllPopovers();
                setIsBarHidden(true);
              }}
              aria-label="Ocultar barra"
              title="Ocultar barra (modo lectura total)"
              data-testid="pdf-hide-toolbar-btn"
              className="w-7 h-7 rounded-md text-slate-300 hover:bg-slate-800 hover:text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <ChevronUp className="w-4 h-4" />
            </button>
          </div>
        </header>
      )}

      {/* TOTAL READING MODE: Single semi-transparent 28x28 floating button in top-right corner */}
      {isBarHidden && (
        <button
          type="button"
          onClick={() => setIsBarHidden(false)}
          aria-label="Mostrar barra superior"
          title="Mostrar barra"
          data-testid="pdf-show-toolbar-btn"
          className="absolute top-2 right-2 z-40 w-7 h-7 rounded-md bg-slate-900/85 border border-slate-700/80 text-slate-100 opacity-60 hover:opacity-100 flex items-center justify-center cursor-pointer shadow-lg transition-opacity"
        >
          <ChevronDown className="w-4 h-4" />
        </button>
      )}

      {/* FLOATING MINI POPOVERS (rendered outside overflow-x-auto bar so they NEVER clip) */}
      {!isBarHidden && (stylePopoverOpen || zoomMenuOpen || moreMenuOpen) && (
        <div ref={floatingPopoverRef} className="pointer-events-none absolute inset-x-0 top-[44px] z-50 px-2 flex justify-end">
          {/* Color & Thickness Popover */}
          {stylePopoverOpen && !parseError && (
            <div
              role="dialog"
              aria-label="Color y grosor de herramienta"
              data-testid="pdf-style-popover"
              className="pointer-events-auto w-[268px] max-w-[calc(100vw-16px)] rounded-xl bg-[#0f172a]/98 backdrop-blur-md border border-slate-700/80 shadow-2xl p-2.5 space-y-2.5"
            >
              {activeTool === 'pen' && (
                <>
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Colores de lápiz">
                    {PEN_COLORS.map((color) => {
                      const selected = penColor.toLowerCase() === color.hex.toLowerCase();
                      return (
                        <button
                          key={color.id}
                          type="button"
                          onClick={() => {
                            setPenColor(color.hex);
                            setStylePopoverOpen(false);
                          }}
                          aria-label={`Color lápiz ${color.label}`}
                          aria-pressed={selected}
                          title={color.label}
                          data-testid={`pdf-pen-color-${color.id}`}
                          className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-transform ${
                            selected ? 'ring-2 ring-white ring-offset-1 ring-offset-[#0f172a] scale-105' : 'opacity-90 hover:opacity-100'
                          }`}
                        >
                          <span className={`w-5 h-5 rounded-full block border border-white/40 ${color.swatchClass}`} />
                        </button>
                      );
                    })}
                    <label
                      title="Color personalizado"
                      className={`relative w-7 h-7 rounded-full flex items-center justify-center cursor-pointer border ${
                        isCustomPenColor ? 'ring-2 ring-white border-white/70' : 'border-slate-600 bg-slate-800'
                      }`}
                      style={isCustomPenColor ? { backgroundColor: penColor } : undefined}
                    >
                      <Palette className="w-3.5 h-3.5 text-slate-200 pointer-events-none" />
                      <input
                        type="color"
                        value={penColor}
                        onChange={(e) => setPenColor(e.target.value)}
                        aria-label="Color personalizado de lápiz"
                        data-testid="pdf-pen-color-custom"
                        className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-4 gap-1" role="group" aria-label="Grosor de lápiz">
                    {(['micro', 'thin', 'medium', 'thick'] as PenThicknessPreset[]).map((preset) => {
                      const presetWidth = PEN_THICKNESS_VALUES[preset].width;
                      const selected = Math.abs(penWidth - presetWidth) < 0.00012;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            setPenWidth(presetWidth);
                            setStylePopoverOpen(false);
                          }}
                          aria-pressed={selected}
                          data-testid={`pdf-thickness-${preset}`}
                          className={`h-7 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                            selected
                              ? 'bg-sky-400 text-slate-950'
                              : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                          }`}
                        >
                          {PEN_THICKNESS_VALUES[preset].label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={penWidth <= PEN_WIDTH_MIN}
                      onClick={() => setPenWidth((w) => clampPenWidth(w - PEN_WIDTH_STEP))}
                      aria-label="Reducir grosor"
                      className="w-6 h-6 rounded bg-slate-800 text-slate-200 disabled:opacity-35 flex items-center justify-center cursor-pointer shrink-0"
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
                      aria-label="Ajustar grosor del lápiz"
                      data-testid="pdf-tip-width-slider"
                      className="flex-1 accent-sky-400 cursor-pointer"
                    />
                    <button
                      type="button"
                      disabled={penWidth >= PEN_WIDTH_MAX}
                      onClick={() => setPenWidth((w) => clampPenWidth(w + PEN_WIDTH_STEP))}
                      aria-label="Aumentar grosor"
                      className="w-6 h-6 rounded bg-slate-800 text-slate-200 disabled:opacity-35 flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    <span className="text-[11px] font-mono-num text-sky-200 min-w-[44px] text-right whitespace-nowrap">
                      {formatTipSizeMm(penWidth)}
                    </span>
                  </div>
                </>
              )}

              {activeTool === 'highlighter' && (
                <>
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Colores de subrayador">
                    {HIGHLIGHTER_COLORS.map((color) => {
                      const selected = highlighterColor.toLowerCase() === color.hex.toLowerCase();
                      return (
                        <button
                          key={color.id}
                          type="button"
                          onClick={() => {
                            setHighlighterColor(color.hex);
                            setStylePopoverOpen(false);
                          }}
                          aria-label={`Color subrayador ${color.label}`}
                          aria-pressed={selected}
                          title={color.label}
                          data-testid={`pdf-color-${color.id}`}
                          className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-transform ${
                            selected ? 'ring-2 ring-white ring-offset-1 ring-offset-[#0f172a] scale-105' : 'opacity-90 hover:opacity-100'
                          }`}
                        >
                          <span className={`w-5 h-5 rounded-full block border border-black/25 ${color.swatchClass}`} />
                        </button>
                      );
                    })}
                    <label
                      title="Color personalizado"
                      className={`relative w-7 h-7 rounded-full flex items-center justify-center cursor-pointer border ${
                        isCustomHighlighterColor ? 'ring-2 ring-white border-white/70' : 'border-slate-600 bg-slate-800'
                      }`}
                      style={isCustomHighlighterColor ? { backgroundColor: highlighterColor } : undefined}
                    >
                      <Palette className="w-3.5 h-3.5 text-slate-200 pointer-events-none" />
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

                  <div className="grid grid-cols-3 gap-1" role="group" aria-label="Grosor de subrayador">
                    {(['thin', 'medium', 'wide'] as HighlighterThicknessPreset[]).map((preset) => {
                      const presetWidth = HIGHLIGHTER_THICKNESS_VALUES[preset].width;
                      const selected = Math.abs(highlighterWidth - presetWidth) < 0.0012;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            setHighlighterWidth(presetWidth);
                            setStylePopoverOpen(false);
                          }}
                          aria-pressed={selected}
                          data-testid={`pdf-hl-thickness-${preset}`}
                          className={`h-7 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                            selected
                              ? 'bg-amber-400 text-slate-950'
                              : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                          }`}
                        >
                          {HIGHLIGHTER_THICKNESS_VALUES[preset].label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={highlighterWidth <= HIGHLIGHTER_WIDTH_MIN}
                      onClick={() =>
                        setHighlighterWidth((w) => clampHighlighterWidth(w - HIGHLIGHTER_WIDTH_STEP))
                      }
                      aria-label="Reducir grosor del subrayador"
                      className="w-6 h-6 rounded bg-slate-800 text-slate-200 disabled:opacity-35 flex items-center justify-center cursor-pointer shrink-0"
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
                      aria-label="Ajustar grosor del subrayador"
                      data-testid="pdf-tip-width-slider"
                      className="flex-1 accent-amber-400 cursor-pointer"
                    />
                    <button
                      type="button"
                      disabled={highlighterWidth >= HIGHLIGHTER_WIDTH_MAX}
                      onClick={() =>
                        setHighlighterWidth((w) => clampHighlighterWidth(w + HIGHLIGHTER_WIDTH_STEP))
                      }
                      aria-label="Aumentar grosor del subrayador"
                      className="w-6 h-6 rounded bg-slate-800 text-slate-200 disabled:opacity-35 flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    <span className="text-[11px] font-mono-num text-amber-200 min-w-[44px] text-right whitespace-nowrap">
                      {formatTipSizeMm(highlighterWidth)}
                    </span>
                  </div>
                </>
              )}

              {activeTool === 'eraser' && (
                <>
                  <div className="grid grid-cols-3 gap-1" role="group" aria-label="Grosor de la goma">
                    {(['fine', 'medium', 'wide'] as EraserThicknessPreset[]).map((preset) => {
                      const presetWidth = ERASER_THICKNESS_VALUES[preset].width;
                      const selected = Math.abs(eraserWidth - presetWidth) < 0.0015;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            setEraserWidth(presetWidth);
                            setStylePopoverOpen(false);
                          }}
                          aria-pressed={selected}
                          data-testid={`pdf-eraser-thickness-${preset}`}
                          className={`h-7 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                            selected
                              ? 'bg-rose-400 text-slate-950'
                              : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                          }`}
                        >
                          {ERASER_THICKNESS_VALUES[preset].label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={eraserWidth <= ERASER_WIDTH_MIN}
                      onClick={() => setEraserWidth((w) => clampEraserWidth(w - ERASER_WIDTH_STEP))}
                      aria-label="Reducir punta de goma"
                      className="w-6 h-6 rounded bg-slate-800 text-slate-200 disabled:opacity-35 flex items-center justify-center cursor-pointer shrink-0"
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
                      aria-label="Ajustar tamaño de la goma"
                      data-testid="pdf-tip-width-slider"
                      className="flex-1 accent-rose-400 cursor-pointer"
                    />
                    <button
                      type="button"
                      disabled={eraserWidth >= ERASER_WIDTH_MAX}
                      onClick={() => setEraserWidth((w) => clampEraserWidth(w + ERASER_WIDTH_STEP))}
                      aria-label="Aumentar punta de goma"
                      className="w-6 h-6 rounded bg-slate-800 text-slate-200 disabled:opacity-35 flex items-center justify-center cursor-pointer shrink-0"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    <span className="text-[11px] font-mono-num text-rose-200 min-w-[44px] text-right whitespace-nowrap">
                      {formatTipSizeMm(eraserWidth)}
                    </span>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Compact Zoom Popover */}
          {zoomMenuOpen && (
            <div
              role="menu"
              aria-label="Controles de zoom"
              data-testid="pdf-zoom-menu"
              className="pointer-events-auto w-48 rounded-xl bg-[#0f172a]/98 backdrop-blur-md border border-slate-700/80 shadow-2xl p-2 space-y-1.5"
            >
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={zoom <= PDF_MIN_ZOOM}
                  onClick={() => applyZoomAnchored(stepPdfZoom(zoom, 'out'))}
                  aria-label="Reducir zoom"
                  data-testid="pdf-zoom-out"
                  className="flex-1 h-7 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-35 flex items-center justify-center cursor-pointer"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    applyZoomAnchored(1);
                    setZoomMenuOpen(false);
                  }}
                  className="px-2 h-7 rounded-md bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-sky-300 cursor-pointer whitespace-nowrap"
                >
                  Ajustar
                </button>
                <button
                  type="button"
                  disabled={zoom >= PDF_MAX_ZOOM}
                  onClick={() => applyZoomAnchored(stepPdfZoom(zoom, 'in'))}
                  aria-label="Aumentar zoom"
                  data-testid="pdf-zoom-in"
                  className="flex-1 h-7 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-35 flex items-center justify-center cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {ZOOM_MENU_PRESETS.map((preset) => {
                  const pct = Math.round(preset * 100);
                  const active = Math.abs(zoom - preset) < 0.05;
                  return (
                    <button
                      key={pct}
                      type="button"
                      role="menuitem"
                      data-testid={`pdf-zoom-preset-${pct}`}
                      onClick={() => {
                        applyZoomAnchored(preset);
                        setZoomMenuOpen(false);
                      }}
                      className={`h-7 rounded-md text-[11px] font-mono-num font-semibold cursor-pointer transition-colors ${
                        active
                          ? 'bg-sky-400 text-slate-950'
                          : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      {pct}%
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Compact More Options Popover */}
          {moreMenuOpen && (
            <div
              role="menu"
              aria-label="Opciones adicionales del PDF"
              data-testid="pdf-more-options-menu"
              className="pointer-events-auto w-56 rounded-xl bg-[#0f172a]/98 backdrop-blur-md border border-slate-700/80 shadow-2xl p-1.5 space-y-1 text-xs"
            >
              {onMarkTopicRead && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onMarkTopicRead();
                    setMoreMenuOpen(false);
                  }}
                  data-testid="pdf-modal-read-toggle"
                  className={`w-full px-2.5 py-2 rounded-lg flex items-center gap-2 text-left cursor-pointer transition-colors ${
                    isTopicRead
                      ? 'bg-emerald-500/20 text-emerald-200'
                      : 'text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>{isTopicRead ? 'Tema leído ✓ · Raúl' : 'Marcar leído · Raúl'}</span>
                </button>
              )}

              {onGenerateMoreQuestions && (
                <button
                  type="button"
                  role="menuitem"
                  disabled={generatingAi}
                  onClick={() => {
                    onGenerateMoreQuestions();
                    setMoreMenuOpen(false);
                  }}
                  data-testid="pdf-modal-ai-generate-btn"
                  className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2 text-left text-amber-200 hover:bg-slate-800 disabled:opacity-50 cursor-pointer transition-colors"
                >
                  {generatingAi ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  ) : (
                    <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                  )}
                  <span>{generatingAi ? 'Creando preguntas...' : '+15 preguntas IA'}</span>
                </button>
              )}

              {!parseError && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={isInsertingImage}
                    onClick={() => imageFileInputRef.current?.click()}
                    data-testid="pdf-tool-insert-image"
                    className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2 text-left text-slate-200 hover:bg-slate-800 disabled:opacity-50 cursor-pointer transition-colors"
                  >
                    <ImagePlus className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>Insertar imagen</span>
                  </button>

                  {currentPageImages.length > 0 && (
                    <button
                      type="button"
                      role="menuitem"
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
                        setMoreMenuOpen(false);
                      }}
                      className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2 text-left text-sky-200 hover:bg-slate-800 cursor-pointer transition-colors"
                    >
                      <Move className="w-4 h-4 text-sky-400 shrink-0" />
                      <span>Ajustar imágenes ({currentPageImages.length})</span>
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowAnnotations((v) => !v);
                      setMoreMenuOpen(false);
                    }}
                    data-testid="pdf-toggle-marks-btn"
                    className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2 text-left text-slate-200 hover:bg-slate-800 cursor-pointer transition-colors"
                  >
                    {showAnnotations ? (
                      <EyeOff className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <Eye className="w-4 h-4 text-amber-400 shrink-0" />
                    )}
                    <span>{showAnnotations ? 'Ocultar anotaciones' : 'Mostrar anotaciones'}</span>
                  </button>

                  {confirmClearPage === currentPage ? (
                    <div className="p-2 rounded-lg bg-rose-500/15 border border-rose-400/40 space-y-1.5">
                      <p className="text-[11px] text-rose-100">
                        ¿Borrar {currentPageMarksCount} marcas de pág. {currentPage}?
                      </p>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            clearPage(currentPage);
                            setConfirmClearPage(null);
                            setSelectedImageId(null);
                            setIsManagingImages(false);
                            setMoreMenuOpen(false);
                          }}
                          data-testid="pdf-confirm-clear-btn"
                          className="flex-1 h-7 rounded bg-rose-500 hover:bg-rose-400 text-white text-[11px] font-bold cursor-pointer"
                        >
                          Borrar
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearPage(null)}
                          className="flex-1 h-7 rounded bg-slate-800 text-slate-200 text-[11px] cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={currentPageMarksCount === 0}
                      onClick={() => setConfirmClearPage(currentPage)}
                      data-testid="pdf-clear-page-btn"
                      className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2 text-left text-rose-300 hover:bg-slate-800 disabled:opacity-35 cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-4 h-4 shrink-0" />
                      <span>Limpiar pág. {currentPage}</span>
                    </button>
                  )}
                </>
              )}

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  handleDownloadPdf();
                  setMoreMenuOpen(false);
                }}
                className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2 text-left text-slate-200 hover:bg-slate-800 cursor-pointer transition-colors"
              >
                <Download className="w-4 h-4 text-sky-400 shrink-0" />
                <span>Descargar PDF</span>
              </button>

              {driveOpenUrl && (
                <a
                  href={driveOpenUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  role="menuitem"
                  onClick={() => setMoreMenuOpen(false)}
                  className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2 text-left text-sky-300 hover:bg-slate-800 transition-colors"
                >
                  <ExternalLink className="w-4 h-4 shrink-0" />
                  <span>Abrir en Drive</span>
                </a>
              )}
            </div>
          )}
        </div>
      )}

      {/* Optional transient image error banner */}
      {imageError && (
        <div
          role="alert"
          className="absolute top-[46px] left-2 right-2 z-40 flex items-center justify-between gap-2 rounded-lg bg-rose-950/95 border border-rose-400/50 px-2.5 py-1.5 text-xs text-rose-100 shadow-lg"
        >
          <span>{imageError}</span>
          <button
            type="button"
            onClick={() => setImageError(null)}
            aria-label="Cerrar aviso"
            className="p-0.5 rounded hover:bg-rose-400/20 text-rose-200 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* FULL-BLEED SCROLLABLE PDF PAGES (padding: 2px 4px, max 6px page gap, native pan/pinch + imperative pen lock) */}
      <div
        ref={scrollContainerRef}
        data-testid="pdf-scroll-container"
        style={{
          padding: '2px 4px',
          touchAction: 'pan-x pan-y pinch-zoom',
        }}
        className="flex-1 overflow-auto overscroll-contain bg-[#111827] pdf-viewer-surface"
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
            className="h-full min-h-[420px] flex flex-col gap-2 p-2"
          >
            <div className="rounded-lg bg-amber-500/10 border border-amber-400/35 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-amber-200">
                Mostrando el documento con el visor nativo del navegador.
              </span>
              <div className="flex items-center gap-2 shrink-0">
                {fallbackBlobUrl && (
                  <a
                    href={fallbackBlobUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="pdf-fallback-open-tab"
                    className="h-8 px-3 rounded-lg bg-sky-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Abrir pestaña
                  </a>
                )}
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="h-8 px-3 rounded-lg bg-slate-800 border border-slate-700 text-sky-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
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
                className="flex-1 w-full min-h-[460px] rounded-lg border border-slate-800 bg-white"
              />
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
                <p className="text-sm text-rose-300 max-w-md">{parseError}</p>
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="h-9 px-4 rounded-lg bg-sky-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-4 h-4" /> Descargar PDF
                </button>
              </div>
            )}
          </div>
        )}

        {!loading && !parseError && pdfDoc && (
          <div
            ref={pagesContentRef}
            data-testid="pdf-pages-content"
            className="w-fit min-w-full flex flex-col items-center gap-1.5 origin-top-left"
          >
            {pageNumbers.map((pageNum) => (
              <PdfPageCanvas
                key={pageNum}
                pdfDoc={pdfDoc}
                pageNumber={pageNum}
                containerWidth={containerWidth}
                zoom={zoom}
                fitFullWidth={isFullscreen}
                defaultPageRatio={defaultPageRatio}
                strokes={annotationsByPage[String(pageNum)] ?? EMPTY_STROKES}
                images={imagesByPage[String(pageNum)] ?? EMPTY_IMAGES}
                activeTool={activeTool}
                activeColor={activeColor}
                activeWidth={activeWidth}
                activeOpacity={activeOpacity}
                showAnnotations={showAnnotations}
                isManagingImages={isManagingImages}
                selectedImageId={selectedImageId}
                scrollContainerRef={scrollContainerRef}
                palmTracker={palmTrackerRef.current}
                onPenActivity={handlePenActivity}
                onStrokeStart={closeAllPopovers}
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
