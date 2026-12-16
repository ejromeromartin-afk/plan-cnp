import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  appendNormalizedPoint,
  computeAdaptiveCommitEpsilon,
  drawStrokeOnContext,
  eraseStrokesAlongSegment,
  extractCoalescedPointerSamples,
  getLowLatency2DContext,
  renderPageAnnotations,
  roundNormCoord,
  shouldAcceptPointerForDrawing,
  simplifyStrokePoints,
  type AnnotationTool,
  type PdfAnnotationStroke,
} from '../utils/pdfAnnotations';
import {
  computeSafeCanvasBackingScale,
  computeViewportTileRect,
  shouldUpdateViewportTile,
  type PalmRejectionTracker,
  type ViewportTileRect,
} from '../utils/pdfTouchGestures';

interface PdfAnnotationCanvasLayerProps {
  pageNumber: number;
  cssWidth: number;
  cssHeight: number;
  strokes: PdfAnnotationStroke[];
  isAnnotating: boolean;
  activeTool: AnnotationTool;
  activeColor: string;
  activeWidth: number;
  activeOpacity: number;
  showAnnotations: boolean;
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  palmTracker?: PalmRejectionTracker;
  onAddStroke: (pageNumber: number, stroke: PdfAnnotationStroke) => void;
  onReplaceStrokes?: (pageNumber: number, nextStrokes: PdfAnnotationStroke[]) => void;
  onEraseStrokes?: (pageNumber: number, strokeIds: string[]) => void;
  onInteractPage?: (pageNumber: number) => void;
}

export const PdfAnnotationCanvasLayer: React.FC<PdfAnnotationCanvasLayerProps> = ({
  pageNumber,
  cssWidth,
  cssHeight,
  strokes,
  isAnnotating,
  activeTool,
  activeColor,
  activeWidth,
  activeOpacity,
  showAnnotations,
  scrollContainerRef,
  palmTracker,
  onAddStroke,
  onReplaceStrokes,
  onInteractPage,
}) => {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const committedBufferRef = useRef<HTMLCanvasElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const activeStrokeRef = useRef<PdfAnnotationStroke | null>(null);
  const eraserWorkingStrokesRef = useRef<PdfAnnotationStroke[] | null>(null);
  const eraserDidChangeRef = useRef<boolean>(false);
  const lastEraserPointRef = useRef<{ x: number; y: number } | null>(null);
  const strokesRef = useRef<PdfAnnotationStroke[]>(strokes);
  strokesRef.current = strokes;

  const interactive = isAnnotating && showAnnotations;

  // Always supersample vector ink at >= 2x (up to 3x on Retina tablets) for crisp micro-writing
  const getDesiredDpr = useCallback(() => {
    const raw = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    return Math.max(2, Math.min(3, Number.isFinite(raw) ? raw : 1));
  }, []);

  const [tile, setTile] = useState<ViewportTileRect>(() => ({
    x: 0,
    y: 0,
    width: Math.max(1, Math.ceil(cssWidth)),
    height: Math.max(1, Math.ceil(cssHeight)),
    isFullPage: true,
  }));
  const tileRef = useRef<ViewportTileRect>(tile);
  tileRef.current = tile;

  const getTileBackingScale = useCallback(
    (activeTile: ViewportTileRect = tileRef.current) => {
      return computeSafeCanvasBackingScale(
        activeTile.width,
        activeTile.height,
        getDesiredDpr()
      );
    },
    [getDesiredDpr]
  );

  const measureVisibleRegion = useCallback(() => {
    const surfaceEl = surfaceRef.current;
    const scrollEl = scrollContainerRef?.current;
    if (surfaceEl && scrollEl) {
      const sRect = surfaceEl.getBoundingClientRect();
      const cRect = scrollEl.getBoundingClientRect();
      return {
        visibleLeft: cRect.left - sRect.left,
        visibleTop: cRect.top - sRect.top,
        visibleWidth: cRect.width,
        visibleHeight: cRect.height,
      };
    }
    return {
      visibleLeft: 0,
      visibleTop: 0,
      visibleWidth: cssWidth,
      visibleHeight: cssHeight,
    };
  }, [cssHeight, cssWidth, scrollContainerRef]);

  const updateViewportTile = useCallback(
    (force: boolean) => {
      if (cssWidth <= 0 || cssHeight <= 0) return;
      const desiredDpr = getDesiredDpr();
      const vis = measureVisibleRegion();

      if (
        !force &&
        !shouldUpdateViewportTile({
          currentTile: tileRef.current,
          pageWidth: cssWidth,
          pageHeight: cssHeight,
          ...vis,
          edgeBufferPx: 110,
        })
      ) {
        return;
      }

      const computed = computeViewportTileRect({
        pageWidth: cssWidth,
        pageHeight: cssHeight,
        ...vis,
        desiredDpr,
        marginPx: 320,
      });

      if (!computed) return;

      const prev = tileRef.current;
      if (
        prev.x === computed.x &&
        prev.y === computed.y &&
        prev.width === computed.width &&
        prev.height === computed.height &&
        prev.isFullPage === computed.isFullPage
      ) {
        return;
      }

      tileRef.current = computed;
      setTile(computed);
    },
    [cssHeight, cssWidth, getDesiredDpr, measureVisibleRegion]
  );

  // Recompute Retina tile whenever zoom/page size changes (plus post-scroll-anchor frame)
  useEffect(() => {
    updateViewportTile(true);
    const raf1 = requestAnimationFrame(() => updateViewportTile(true));
    const raf2 = requestAnimationFrame(() =>
      requestAnimationFrame(() => updateViewportTile(false))
    );
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [cssWidth, cssHeight, updateViewportTile]);

  // Track scroll container smoothly so deep-zoom Retina tile always covers the visible viewport
  useEffect(() => {
    const scrollEl = scrollContainerRef?.current;
    if (!scrollEl) return;

    let rafId: number | null = null;
    const onScrollOrResize = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        updateViewportTile(false);
      });
    };

    scrollEl.addEventListener('scroll', onScrollOrResize, { passive: true });
    window.addEventListener('resize', onScrollOrResize, { passive: true });
    return () => {
      scrollEl.removeEventListener('scroll', onScrollOrResize);
      window.removeEventListener('resize', onScrollOrResize);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [scrollContainerRef, updateViewportTile]);

  const ensureMainContext = useCallback((): CanvasRenderingContext2D | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    if (!ctxRef.current) {
      ctxRef.current = getLowLatency2DContext(canvas);
    }
    return ctxRef.current;
  }, []);

  const syncCommittedBuffer = useCallback(
    (
      sourceStrokes: PdfAnnotationStroke[] = strokesRef.current,
      activeTile: ViewportTileRect = tileRef.current
    ) => {
      if (cssWidth <= 0 || cssHeight <= 0 || typeof document === 'undefined') return;
      const scale = getTileBackingScale(activeTile);
      if (!committedBufferRef.current) {
        committedBufferRef.current = document.createElement('canvas');
      }
      renderPageAnnotations(
        committedBufferRef.current,
        sourceStrokes,
        null,
        cssWidth,
        cssHeight,
        scale,
        showAnnotations,
        undefined,
        activeTile
      );
    },
    [cssWidth, cssHeight, getTileBackingScale, showAnnotations]
  );

  const blitCommittedBuffer = useCallback(
    (activeTile: ViewportTileRect = tileRef.current): CanvasRenderingContext2D | null => {
      const canvas = canvasRef.current;
      const ctx = ensureMainContext();
      if (!canvas || !ctx || cssWidth <= 0 || cssHeight <= 0) return null;

      const scale = getTileBackingScale(activeTile);
      const pixelWidth = Math.max(1, Math.round(activeTile.width * scale));
      const pixelHeight = Math.max(1, Math.round(activeTile.height * scale));
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, pixelWidth, pixelHeight);
      if (showAnnotations && committedBufferRef.current) {
        ctx.drawImage(committedBufferRef.current, 0, 0, pixelWidth, pixelHeight);
      }
      ctx.restore();
      return ctx;
    },
    [cssWidth, cssHeight, ensureMainContext, getTileBackingScale, showAnnotations]
  );

  const redrawFull = useCallback(
    (
      sourceStrokes: PdfAnnotationStroke[] = strokesRef.current,
      inProgress: PdfAnnotationStroke | null = activeStrokeRef.current,
      activeTile: ViewportTileRect = tileRef.current
    ) => {
      const canvas = canvasRef.current;
      if (!canvas || cssWidth <= 0 || cssHeight <= 0) return;
      const ctx = ensureMainContext();
      const scale = getTileBackingScale(activeTile);
      syncCommittedBuffer(sourceStrokes, activeTile);
      renderPageAnnotations(
        canvas,
        sourceStrokes,
        inProgress,
        cssWidth,
        cssHeight,
        scale,
        showAnnotations,
        ctx,
        activeTile
      );
    },
    [cssWidth, cssHeight, ensureMainContext, getTileBackingScale, showAnnotations, syncCommittedBuffer]
  );

  useEffect(() => {
    redrawFull(strokes, activeStrokeRef.current, tile);
  }, [strokes, cssWidth, cssHeight, showAnnotations, tile, redrawFull]);

  // Prevent Chromium/Android browser compositor from hijacking stylus drags into scrolling/selection.
  // Pointer Events fire before Touch Events, so touch pointers still bubble cleanly to PdfCanvasViewer
  // for smooth 1-finger pan and 2-finger pinch-zoom while stylus input stays 100% uninterrupted.
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface || !interactive) return;

    const preventNativeTouch = (ev: TouchEvent) => {
      if (ev.cancelable) {
        ev.preventDefault();
      }
    };

    surface.addEventListener('touchstart', preventNativeTouch, { passive: false });
    surface.addEventListener('touchmove', preventNativeTouch, { passive: false });
    return () => {
      surface.removeEventListener('touchstart', preventNativeTouch);
      surface.removeEventListener('touchmove', preventNativeTouch);
    };
  }, [interactive]);

  const renderEraserPreview = useCallback(
    (
      workingStrokes: PdfAnnotationStroke[],
      cursorLocalX?: number,
      cursorLocalY?: number
    ) => {
      const canvas = canvasRef.current;
      if (!canvas || cssWidth <= 0 || cssHeight <= 0) return;
      const ctx = ensureMainContext();
      if (!ctx) return;
      const activeTile = tileRef.current;
      const scale = getTileBackingScale(activeTile);

      renderPageAnnotations(
        canvas,
        workingStrokes,
        null,
        cssWidth,
        cssHeight,
        scale,
        showAnnotations,
        ctx,
        activeTile
      );

      // Draw crisp circular eraser tip indicator while actively erasing
      if (typeof cursorLocalX === 'number' && typeof cursorLocalY === 'number') {
        const radiusPx = Math.max(3, (activeWidth * cssWidth) / 2);
        ctx.save();
        ctx.setTransform(scale, 0, 0, scale, -activeTile.x * scale, -activeTile.y * scale);
        ctx.beginPath();
        ctx.arc(cursorLocalX, cursorLocalY, radiusPx, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(244, 63, 94, 0.14)';
        ctx.fill();
        ctx.lineWidth = Math.max(0.85, 1.4 / Math.max(0.75, scale));
        ctx.strokeStyle = 'rgba(225, 29, 72, 0.85)';
        ctx.stroke();
        ctx.restore();
      }
    },
    [activeWidth, cssWidth, cssHeight, ensureMainContext, getTileBackingScale, showAnnotations]
  );

  const drawActiveStrokeDirect = useCallback(
    (stroke: PdfAnnotationStroke) => {
      const activeTile = tileRef.current;
      const targetCtx = blitCommittedBuffer(activeTile);
      if (!targetCtx) return;
      const scale = getTileBackingScale(activeTile);
      targetCtx.save();
      targetCtx.imageSmoothingEnabled = true;
      if ('imageSmoothingQuality' in targetCtx) {
        targetCtx.imageSmoothingQuality = 'high';
      }
      targetCtx.setTransform(scale, 0, 0, scale, -activeTile.x * scale, -activeTile.y * scale);
      drawStrokeOnContext(targetCtx, stroke, cssWidth, cssHeight);
      targetCtx.restore();
    },
    [blitCommittedBuffer, cssHeight, cssWidth, getTileBackingScale]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Touch (finger or palm): ignore drawing and let the event bubble cleanly to PdfCanvasViewer
    // for 1-finger scrolling, 2-finger pinch-zoom, and hardware-grade palm rejection.
    if (e.pointerType === 'touch') {
      return;
    }

    const hasOtherActivePointer =
      activePointerIdRef.current !== null && activePointerIdRef.current !== e.pointerId;

    if (
      !shouldAcceptPointerForDrawing(e.pointerType, interactive, {
        button: e.button,
        hasActivePenStroke: hasOtherActivePointer,
      })
    ) {
      return;
    }

    // Stylus or desktop left mouse: lock onto surface immediately
    e.preventDefault();
    e.stopPropagation();

    if (e.pointerType === 'pen') {
      palmTracker?.onPenDown(e.pointerId);
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic PointerEvents in tests or older WebViews may reject setPointerCapture
    }

    activePointerIdRef.current = e.pointerId;

    const rect = e.currentTarget.getBoundingClientRect();
    const width = rect.width > 0 ? rect.width : cssWidth;
    const height = rect.height > 0 ? rect.height : cssHeight;
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;

    if (activeTool === 'eraser') {
      const normX = roundNormCoord(localX / Math.max(1, width));
      const normY = roundNormCoord(localY / Math.max(1, height));
      const aspectRatio = height / Math.max(1, width);
      const initialStrokes = strokesRef.current;
      const res = eraseStrokesAlongSegment(
        initialStrokes,
        normX,
        normY,
        normX,
        normY,
        activeWidth,
        aspectRatio
      );
      eraserWorkingStrokesRef.current = res.strokes;
      eraserDidChangeRef.current = res.changed;
      lastEraserPointRef.current = { x: normX, y: normY };
      renderEraserPreview(res.strokes, localX, localY);
      return;
    }

    const firstPoints = appendNormalizedPoint(
      [],
      localX,
      localY,
      width,
      height,
      e.pressure,
      e.pointerType,
      { minDistPx: activeTool === 'pen' ? 0.45 : 1.6 }
    );
    const stroke: PdfAnnotationStroke = {
      id: `st_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      tool: activeTool,
      color: activeColor,
      width: activeWidth,
      opacity: activeOpacity,
      points: firstPoints,
    };
    activeStrokeRef.current = stroke;

    // Draw immediately via synchronized offscreen Retina tile blit + active stroke
    drawActiveStrokeDirect(stroke);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    // Touch (finger or palm): let event bubble untouched to PdfCanvasViewer
    if (e.pointerType === 'touch') {
      return;
    }

    if (activePointerIdRef.current === null || e.pointerId !== activePointerIdRef.current) {
      return;
    }

    if (
      !shouldAcceptPointerForDrawing(e.pointerType, interactive, {
        buttons: e.buttons,
        isMove: true,
      })
    ) {
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    const rect = e.currentTarget.getBoundingClientRect();
    const width = rect.width > 0 ? rect.width : cssWidth;
    const height = rect.height > 0 ? rect.height : cssHeight;
    const nativeEvent = e.nativeEvent as PointerEvent;
    const samples = extractCoalescedPointerSamples(nativeEvent);

    if (activeTool === 'eraser') {
      let working = eraserWorkingStrokesRef.current ?? strokesRef.current;
      const aspectRatio = height / Math.max(1, width);
      let lastPt = lastEraserPointRef.current;
      let cursorLocalX = e.clientX - rect.left;
      let cursorLocalY = e.clientY - rect.top;

      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        cursorLocalX = s.clientX - rect.left;
        cursorLocalY = s.clientY - rect.top;
        const normX = roundNormCoord(cursorLocalX / Math.max(1, width));
        const normY = roundNormCoord(cursorLocalY / Math.max(1, height));
        const fromX = lastPt ? lastPt.x : normX;
        const fromY = lastPt ? lastPt.y : normY;

        const res = eraseStrokesAlongSegment(
          working,
          fromX,
          fromY,
          normX,
          normY,
          activeWidth,
          aspectRatio
        );
        if (res.changed) {
          working = res.strokes;
          eraserDidChangeRef.current = true;
        }
        lastPt = { x: normX, y: normY };
      }

      eraserWorkingStrokesRef.current = working;
      lastEraserPointRef.current = lastPt;
      renderEraserPreview(working, cursorLocalX, cursorLocalY);
      return;
    }

    const currentStroke = activeStrokeRef.current;
    if (!currentStroke) return;

    let nextPoints = currentStroke.points;
    const minDistPx = currentStroke.tool === 'pen' ? 0.45 : 1.6;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      nextPoints = appendNormalizedPoint(
        nextPoints,
        s.clientX - rect.left,
        s.clientY - rect.top,
        width,
        height,
        s.pressure,
        s.pointerType || e.pointerType,
        { minDistPx }
      );
    }

    if (nextPoints === currentStroke.points) return;

    // Pure imperative mutation + offscreen Retina tile blit redraw: ZERO React setState calls during pointermove
    currentStroke.points = nextPoints;
    drawActiveStrokeDirect(currentStroke);
  };

  const finishStroke = (e: React.PointerEvent<HTMLDivElement>, mode: 'up' | 'cancel') => {
    if (e.pointerType === 'touch') {
      return;
    }

    if (e.pointerType === 'pen') {
      palmTracker?.onPenUp(e.pointerId);
    }

    if (activePointerIdRef.current === null || e.pointerId !== activePointerIdRef.current) {
      return;
    }

    e.stopPropagation();

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }

    activePointerIdRef.current = null;

    if (activeTool === 'eraser') {
      const working = eraserWorkingStrokesRef.current;
      const didChange = eraserDidChangeRef.current;
      eraserWorkingStrokesRef.current = null;
      eraserDidChangeRef.current = false;
      lastEraserPointRef.current = null;

      if (didChange && working) {
        // Clear cursor ring immediately with updated strokes before committing to state
        renderEraserPreview(working);
        onInteractPage?.(pageNumber);
        onReplaceStrokes?.(pageNumber, working);
      } else {
        blitCommittedBuffer();
      }
      return;
    }

    const completed = activeStrokeRef.current;
    activeStrokeRef.current = null;

    let finalPoints = completed ? completed.points : [];
    const rect = e.currentTarget.getBoundingClientRect();
    const width = rect.width > 0 ? rect.width : cssWidth;
    const height = rect.height > 0 ? rect.height : cssHeight;

    // Capture exact lift endpoint on pointerup so tiny letters, accents, commas and short ticks never clip
    if (completed && mode === 'up' && width > 0 && height > 0) {
      finalPoints = appendNormalizedPoint(
        finalPoints,
        e.clientX - rect.left,
        e.clientY - rect.top,
        width,
        height,
        e.pressure,
        e.pointerType,
        { minDistPx: 0.2 }
      );
    }

    // On pointerup commit any non-empty stroke; on pointercancel preserve real strokes (>= 2 points)
    // so accidental OS edge/gesture interrupts never erase what the user just wrote or underlined.
    const shouldCommit = Boolean(
      completed && (mode === 'up' ? finalPoints.length > 0 : finalPoints.length >= 2)
    );

    if (shouldCommit && completed) {
      const aspectRatio = height / Math.max(1, width);
      const epsilon = computeAdaptiveCommitEpsilon(completed.tool, width);
      const compactedPoints = simplifyStrokePoints(finalPoints, epsilon, aspectRatio);
      onInteractPage?.(pageNumber);
      onAddStroke(pageNumber, {
        ...completed,
        points: [...compactedPoints],
      });
    } else {
      blitCommittedBuffer();
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    finishStroke(e, 'up');
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    finishStroke(e, 'cancel');
  };

  const interactionClasses = !interactive
    ? 'pointer-events-none'
    : 'pointer-events-auto cursor-crosshair';

  if (cssWidth <= 0 || cssHeight <= 0) {
    return null;
  }

  const effectiveScale = getTileBackingScale(tile);

  return (
    <div
      ref={surfaceRef}
      data-testid={`pdf-annotation-surface-${pageNumber}`}
      aria-label={`Capa de anotaciones de la página ${pageNumber}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onContextMenu={(e) => {
        if (interactive) e.preventDefault();
      }}
      style={{
        width: `${cssWidth}px`,
        height: `${cssHeight}px`,
        touchAction: interactive ? 'none' : 'pan-x pan-y pinch-zoom',
      }}
      className={`absolute inset-0 z-30 overflow-hidden mix-blend-multiply select-none [-webkit-touch-callout:none] [-webkit-user-select:none] ${
        interactive ? 'touch-none' : '[touch-action:pan-x_pan-y_pinch-zoom]'
      } ${interactionClasses}`}
    >
      <canvas
        ref={canvasRef}
        data-testid={`pdf-annotation-canvas-${pageNumber}`}
        data-stroke-count={strokes.length}
        data-annotating={isAnnotating ? 'true' : 'false'}
        data-tool={activeTool}
        data-visible={showAnnotations ? 'true' : 'false'}
        data-tiled={tile.isFullPage ? 'false' : 'true'}
        data-backing-scale={effectiveScale.toFixed(2)}
        style={{
          left: `${tile.x}px`,
          top: `${tile.y}px`,
          width: `${tile.width}px`,
          height: `${tile.height}px`,
        }}
        className="absolute block pointer-events-none select-none"
      />
    </div>
  );
};
