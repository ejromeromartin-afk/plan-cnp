import React, { useCallback, useEffect, useRef } from 'react';
import {
  appendNormalizedPoint,
  drawIncrementalPenSegment,
  drawStrokeOnContext,
  extractCoalescedPointerSamples,
  getLowLatency2DContext,
  hitTestStroke,
  renderPageAnnotations,
  roundNormCoord,
  shouldAcceptPointerForDrawing,
  type AnnotationTool,
  type PdfAnnotationStroke,
} from '../utils/pdfAnnotations';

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
  onAddStroke: (pageNumber: number, stroke: PdfAnnotationStroke) => void;
  onEraseStrokes: (pageNumber: number, strokeIds: string[]) => void;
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
  onAddStroke,
  onEraseStrokes,
  onInteractPage,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const committedBufferRef = useRef<HTMLCanvasElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const activeStrokeRef = useRef<PdfAnnotationStroke | null>(null);
  const erasedIdsDuringDragRef = useRef<Set<string>>(new Set());
  const strokesRef = useRef<PdfAnnotationStroke[]>(strokes);
  strokesRef.current = strokes;

  const interactive = isAnnotating && showAnnotations;

  const getDpr = () => {
    const raw = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    return Math.max(1, Math.min(3, Number.isFinite(raw) ? raw : 1));
  };

  const ensureMainContext = useCallback((): CanvasRenderingContext2D | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    if (!ctxRef.current) {
      ctxRef.current = getLowLatency2DContext(canvas);
    }
    return ctxRef.current;
  }, []);

  const syncCommittedBuffer = useCallback(
    (sourceStrokes: PdfAnnotationStroke[] = strokesRef.current) => {
      if (cssWidth <= 0 || cssHeight <= 0 || typeof document === 'undefined') return;
      const dpr = getDpr();
      if (!committedBufferRef.current) {
        committedBufferRef.current = document.createElement('canvas');
      }
      renderPageAnnotations(
        committedBufferRef.current,
        sourceStrokes,
        null,
        cssWidth,
        cssHeight,
        dpr,
        showAnnotations
      );
    },
    [cssWidth, cssHeight, showAnnotations]
  );

  const blitCommittedBuffer = useCallback((): CanvasRenderingContext2D | null => {
    const canvas = canvasRef.current;
    const ctx = ensureMainContext();
    if (!canvas || !ctx || cssWidth <= 0 || cssHeight <= 0) return null;

    const dpr = getDpr();
    const pixelWidth = Math.max(1, Math.floor(cssWidth * dpr));
    const pixelHeight = Math.max(1, Math.floor(cssHeight * dpr));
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
  }, [cssWidth, cssHeight, ensureMainContext, showAnnotations]);

  const redrawFull = useCallback(
    (
      sourceStrokes: PdfAnnotationStroke[] = strokesRef.current,
      inProgress: PdfAnnotationStroke | null = activeStrokeRef.current
    ) => {
      const canvas = canvasRef.current;
      if (!canvas || cssWidth <= 0 || cssHeight <= 0) return;
      const ctx = ensureMainContext();
      const dpr = getDpr();
      syncCommittedBuffer(sourceStrokes);
      renderPageAnnotations(
        canvas,
        sourceStrokes,
        inProgress,
        cssWidth,
        cssHeight,
        dpr,
        showAnnotations,
        ctx
      );
    },
    [cssWidth, cssHeight, ensureMainContext, showAnnotations, syncCommittedBuffer]
  );

  useEffect(() => {
    redrawFull(strokes, activeStrokeRef.current);
  }, [strokes, cssWidth, cssHeight, showAnnotations, redrawFull]);

  const tryEraseImperativelyAt = useCallback(
    (localX: number, localY: number, width: number, height: number): boolean => {
      if (width <= 0 || height <= 0) return false;
      const normX = roundNormCoord(localX / width);
      const normY = roundNormCoord(localY / height);
      const aspectRatio = height / Math.max(1, width);
      const current = strokesRef.current;
      let hitNew = false;

      // Scan top-most strokes first so overlapping marks erase naturally
      for (let i = current.length - 1; i >= 0; i--) {
        const stroke = current[i];
        if (erasedIdsDuringDragRef.current.has(stroke.id)) continue;
        if (hitTestStroke(stroke, normX, normY, aspectRatio)) {
          erasedIdsDuringDragRef.current.add(stroke.id);
          hitNew = true;
        }
      }

      return hitNew;
    },
    []
  );

  const renderEraserPreview = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || cssWidth <= 0 || cssHeight <= 0) return;
    const ctx = ensureMainContext();
    const dpr = getDpr();
    const remaining = strokesRef.current.filter(
      (s) => !erasedIdsDuringDragRef.current.has(s.id)
    );
    renderPageAnnotations(
      canvas,
      remaining,
      null,
      cssWidth,
      cssHeight,
      dpr,
      showAnnotations,
      ctx
    );
  }, [cssWidth, cssHeight, ensureMainContext, showAnnotations]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // Touch (finger or palm): ALWAYS ignore and NEVER call preventDefault() so native scroll & pinch-zoom work everywhere.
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

    // Stylus or desktop left mouse: prevent scroll/selection and capture pointer immediately
    e.preventDefault();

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
      erasedIdsDuringDragRef.current.clear();
      if (tryEraseImperativelyAt(localX, localY, width, height)) {
        renderEraserPreview();
      }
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
      0.0012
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

    const ctx = ensureMainContext();
    if (!ctx) return;
    const dpr = getDpr();

    if (stroke.tool === 'pen') {
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawIncrementalPenSegment(ctx, stroke, 0, cssWidth, cssHeight);
      ctx.restore();
    } else {
      const targetCtx = blitCommittedBuffer();
      if (targetCtx) {
        targetCtx.save();
        targetCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawStrokeOnContext(targetCtx, stroke, cssWidth, cssHeight);
        targetCtx.restore();
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // Touch (finger or palm): ALWAYS ignore and NEVER call preventDefault()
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

    const rect = e.currentTarget.getBoundingClientRect();
    const width = rect.width > 0 ? rect.width : cssWidth;
    const height = rect.height > 0 ? rect.height : cssHeight;
    const nativeEvent = e.nativeEvent as PointerEvent;
    const samples = extractCoalescedPointerSamples(nativeEvent);

    if (activeTool === 'eraser') {
      let anyErased = false;
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        if (tryEraseImperativelyAt(s.clientX - rect.left, s.clientY - rect.top, width, height)) {
          anyErased = true;
        }
      }
      if (anyErased) {
        renderEraserPreview();
      }
      return;
    }

    const currentStroke = activeStrokeRef.current;
    if (!currentStroke) return;

    const prevLen = currentStroke.points.length;
    let nextPoints = currentStroke.points;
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
        0.0012
      );
    }

    if (nextPoints === currentStroke.points) return;

    // Pure imperative mutation + direct 2D canvas draw: ZERO React setState calls during pointermove
    currentStroke.points = nextPoints;
    const dpr = getDpr();

    if (currentStroke.tool === 'pen') {
      const ctx = ensureMainContext();
      if (ctx) {
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawIncrementalPenSegment(ctx, currentStroke, prevLen, cssWidth, cssHeight);
        ctx.restore();
      }
    } else {
      const targetCtx = blitCommittedBuffer();
      if (targetCtx) {
        targetCtx.save();
        targetCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawStrokeOnContext(targetCtx, currentStroke, cssWidth, cssHeight);
        targetCtx.restore();
      }
    }
  };

  const finishStroke = (e: React.PointerEvent<HTMLCanvasElement>, commit: boolean) => {
    if (e.pointerType === 'touch') {
      return;
    }

    if (activePointerIdRef.current === null || e.pointerId !== activePointerIdRef.current) {
      return;
    }

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }

    activePointerIdRef.current = null;

    if (activeTool === 'eraser') {
      const erasedIds = Array.from(erasedIdsDuringDragRef.current);
      erasedIdsDuringDragRef.current.clear();
      if (commit && erasedIds.length > 0) {
        onInteractPage?.(pageNumber);
        onEraseStrokes(pageNumber, erasedIds);
      } else {
        blitCommittedBuffer();
      }
      return;
    }

    const completed = activeStrokeRef.current;
    activeStrokeRef.current = null;

    if (commit && completed && completed.points.length > 0) {
      // Commit finished stroke to React state / localStorage / Firestore ONLY on pointerup
      onInteractPage?.(pageNumber);
      onAddStroke(pageNumber, {
        ...completed,
        points: [...completed.points],
      });
    } else {
      blitCommittedBuffer();
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    finishStroke(e, true);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // Discard partial stroke cleanly if OS cancels gesture
    finishStroke(e, false);
  };

  const interactionClasses = !interactive
    ? 'pointer-events-none'
    : activeTool === 'eraser'
    ? 'pointer-events-auto cursor-cell'
    : 'pointer-events-auto cursor-crosshair';

  if (cssWidth <= 0 || cssHeight <= 0) {
    return null;
  }

  return (
    <canvas
      ref={canvasRef}
      data-testid={`pdf-annotation-canvas-${pageNumber}`}
      data-stroke-count={strokes.length}
      data-annotating={isAnnotating ? 'true' : 'false'}
      data-tool={activeTool}
      data-visible={showAnnotations ? 'true' : 'false'}
      aria-label={`Capa de anotaciones de la página ${pageNumber}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      style={{
        width: `${cssWidth}px`,
        height: `${cssHeight}px`,
        touchAction: 'pan-x pan-y pinch-zoom',
      }}
      className={`absolute inset-0 z-30 block mix-blend-multiply select-none [touch-action:pan-x_pan-y_pinch-zoom] ${interactionClasses}`}
    />
  );
};
