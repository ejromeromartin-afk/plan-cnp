import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  appendNormalizedPoint,
  hitTestStroke,
  renderPageAnnotations,
  roundNormCoord,
  shouldAcceptPointerForDrawing,
  type AnnotationInputMode,
  type AnnotationTool,
  type PdfAnnotationStroke,
} from '../utils/pdfAnnotations';

interface PdfAnnotationCanvasLayerProps {
  pageNumber: number;
  cssWidth: number;
  cssHeight: number;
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
  onInteractPage?: (pageNumber: number) => void;
}

export const PdfAnnotationCanvasLayer: React.FC<PdfAnnotationCanvasLayerProps> = ({
  pageNumber,
  cssWidth,
  cssHeight,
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
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const activeStrokeRef = useRef<PdfAnnotationStroke | null>(null);
  const erasedIdsDuringDragRef = useRef<Set<string>>(new Set());
  const strokesRef = useRef<PdfAnnotationStroke[]>(strokes);
  strokesRef.current = strokes;

  const [isDrawingNow, setIsDrawingNow] = useState(false);

  const redraw = useCallback(
    (inProgress: PdfAnnotationStroke | null = activeStrokeRef.current) => {
      const canvas = canvasRef.current;
      if (!canvas || cssWidth <= 0 || cssHeight <= 0) return;
      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      renderPageAnnotations(
        canvas,
        strokesRef.current,
        inProgress,
        cssWidth,
        cssHeight,
        dpr,
        showAnnotations
      );
    },
    [cssWidth, cssHeight, showAnnotations]
  );

  useEffect(() => {
    redraw(activeStrokeRef.current);
  }, [strokes, cssWidth, cssHeight, showAnnotations, redraw]);

  const tryEraseAt = useCallback(
    (localX: number, localY: number) => {
      if (cssWidth <= 0 || cssHeight <= 0) return;
      const normX = roundNormCoord(localX / cssWidth);
      const normY = roundNormCoord(localY / cssHeight);
      const aspectRatio = cssHeight / Math.max(1, cssWidth);
      const current = strokesRef.current;

      // Scan top-most strokes first so overlapping marks erase naturally
      for (let i = current.length - 1; i >= 0; i--) {
        const stroke = current[i];
        if (erasedIdsDuringDragRef.current.has(stroke.id)) continue;
        if (hitTestStroke(stroke, normX, normY, aspectRatio)) {
          erasedIdsDuringDragRef.current.add(stroke.id);
          onEraseStroke(pageNumber, stroke.id);
        }
      }
    },
    [cssWidth, cssHeight, onEraseStroke, pageNumber]
  );

  const getLocalCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      width: rect.width > 0 ? rect.width : cssWidth,
      height: rect.height > 0 ? rect.height : cssHeight,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!shouldAcceptPointerForDrawing(e.pointerType, inputMode, isAnnotating)) {
      // Palm / finger rejection in pen_only mode: do NOT preventDefault so native scroll/zoom works!
      return;
    }

    // For mouse input, require primary left button
    if (e.pointerType === 'mouse' && e.button !== 0) {
      return;
    }

    // Ignore secondary simultaneous pointers while an active stroke is in progress
    if (activePointerIdRef.current !== null && activePointerIdRef.current !== e.pointerId) {
      return;
    }

    e.preventDefault();
    onInteractPage?.(pageNumber);

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Some synthetic PointerEvents in tests or older WebViews do not allow setPointerCapture
    }

    activePointerIdRef.current = e.pointerId;
    setIsDrawingNow(true);

    const { x, y, width, height } = getLocalCoords(e);

    if (activeTool === 'eraser') {
      erasedIdsDuringDragRef.current.clear();
      tryEraseAt(x, y);
      return;
    }

    const firstPoints = appendNormalizedPoint([], x, y, width, height, e.pressure, e.pointerType);
    const stroke: PdfAnnotationStroke = {
      id: `st_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      tool: activeTool,
      color: activeColor,
      width: activeWidth,
      opacity: activeOpacity,
      points: firstPoints,
    };
    activeStrokeRef.current = stroke;
    redraw(stroke);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current === null || e.pointerId !== activePointerIdRef.current) {
      return;
    }
    if (!shouldAcceptPointerForDrawing(e.pointerType, inputMode, isAnnotating)) {
      return;
    }

    e.preventDefault();
    const { x, y, width, height } = getLocalCoords(e);

    if (activeTool === 'eraser') {
      tryEraseAt(x, y);
      return;
    }

    const currentStroke = activeStrokeRef.current;
    if (!currentStroke) return;

    const nextPoints = appendNormalizedPoint(
      currentStroke.points,
      x,
      y,
      width,
      height,
      e.pressure,
      e.pointerType
    );

    if (nextPoints !== currentStroke.points) {
      const updated: PdfAnnotationStroke = { ...currentStroke, points: nextPoints };
      activeStrokeRef.current = updated;
      redraw(updated);
    }
  };

  const finishStroke = (e: React.PointerEvent<HTMLCanvasElement>, commit: boolean) => {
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
    setIsDrawingNow(false);
    erasedIdsDuringDragRef.current.clear();

    const completed = activeStrokeRef.current;
    activeStrokeRef.current = null;

    if (commit && completed && completed.points.length > 0) {
      onAddStroke(pageNumber, completed);
    } else {
      redraw(null);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    finishStroke(e, true);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // Discard partial stroke cleanly if OS cancels gesture (e.g., palm/system swipe)
    finishStroke(e, false);
  };

  const cursorClass = !isAnnotating
    ? 'pointer-events-none'
    : activeTool === 'eraser'
    ? 'cursor-cell'
    : 'cursor-crosshair';

  // In pen_only mode keep native pan/pinch touch-action so fingers/palms scroll & zoom effortlessly.
  // In "Permitir dedo/ratón" mode (or while actively drawing), apply touch-action: none so painting never scrolls the page.
  const touchActionClass =
    isAnnotating && (inputMode === 'all' || isDrawingNow) ? 'touch-none' : 'touch-auto';

  if (cssWidth <= 0 || cssHeight <= 0) {
    return null;
  }

  return (
    <canvas
      ref={canvasRef}
      data-testid={`pdf-annotation-canvas-${pageNumber}`}
      data-stroke-count={strokes.length}
      data-annotating={isAnnotating ? 'true' : 'false'}
      data-input-mode={inputMode}
      data-tool={activeTool}
      data-visible={showAnnotations ? 'true' : 'false'}
      aria-label={`Capa de anotaciones de la página ${pageNumber}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      style={{ width: `${cssWidth}px`, height: `${cssHeight}px` }}
      className={`absolute inset-0 block mix-blend-multiply select-none ${cursorClass} ${touchActionClass}`}
    />
  );
};
