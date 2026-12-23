import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  appendNormalizedPoint,
  computeAdaptiveCommitEpsilon,
  drawIncrementalPenSegment,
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
  onPenActivity?: (phase: 'hover' | 'down' | 'up', pointerId?: number) => void;
  onStrokeStart?: () => void;
  onAddStroke: (pageNumber: number, stroke: PdfAnnotationStroke) => void;
  onReplaceStrokes?: (pageNumber: number, nextStrokes: PdfAnnotationStroke[]) => void;
  onEraseStrokes?: (pageNumber: number, strokeIds: string[]) => void;
  onInteractPage?: (pageNumber: number) => void;
}

export const PdfAnnotationCanvasLayer: React.FC<PdfAnnotationCanvasLayerProps> = React.memo(
  ({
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
    onPenActivity,
    onStrokeStart,
    onAddStroke,
    onReplaceStrokes,
    onInteractPage,
  }) => {
    const surfaceRef = useRef<HTMLDivElement | null>(null);
    const committedCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const committedCtxRef = useRef<CanvasRenderingContext2D | null>(null);
    const liveCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const liveCtxRef = useRef<CanvasRenderingContext2D | null>(null);

    const activePointerIdRef = useRef<number | null>(null);
    const activePointerTypeRef = useRef<string | null>(null);
    const activeStrokeRef = useRef<PdfAnnotationStroke | null>(null);
    const lastDrawnPenIdxRef = useRef<number>(-1);
    const pendingLiveClearRef = useRef<boolean>(false);
    const liveRafRef = useRef<number | null>(null);
    const eraserRafRef = useRef<number | null>(null);

    const eraserWorkingStrokesRef = useRef<PdfAnnotationStroke[] | null>(null);
    const eraserDidChangeRef = useRef<boolean>(false);
    const lastEraserPointRef = useRef<{ x: number; y: number } | null>(null);
    const lastEraserCursorRef = useRef<{ x: number; y: number } | null>(null);

    const strokesRef = useRef<PdfAnnotationStroke[]>(strokes);
    strokesRef.current = strokes;

    const cssWidthRef = useRef<number>(cssWidth);
    cssWidthRef.current = cssWidth;
    const cssHeightRef = useRef<number>(cssHeight);
    cssHeightRef.current = cssHeight;
    const activeToolRef = useRef<AnnotationTool>(activeTool);
    activeToolRef.current = activeTool;
    const activeWidthRef = useRef<number>(activeWidth);
    activeWidthRef.current = activeWidth;

    const interactive = isAnnotating && showAnnotations;

    // Supersample vector ink at >= 2x (up to 3x on Retina tablets) for crisp micro-writing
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
        // Never resize/shift tile mid-stroke; wait until pen lifts so live ink stays rock-steady
        if (activePointerIdRef.current !== null) return;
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

    // Recompute Retina tile whenever zoom/page size changes (plus post-anchor frame)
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

    const ensureCommittedContext = useCallback((): CanvasRenderingContext2D | null => {
      const canvas = committedCanvasRef.current;
      if (!canvas) return null;
      if (!committedCtxRef.current) {
        committedCtxRef.current = canvas.getContext('2d');
      }
      return committedCtxRef.current;
    }, []);

    const ensureLiveContext = useCallback(
      (activeTile: ViewportTileRect = tileRef.current): {
        canvas: HTMLCanvasElement;
        ctx: CanvasRenderingContext2D;
        scale: number;
      } | null => {
        const canvas = liveCanvasRef.current;
        if (!canvas || cssWidthRef.current <= 0 || cssHeightRef.current <= 0) return null;
        if (!liveCtxRef.current) {
          liveCtxRef.current = getLowLatency2DContext(canvas);
        }
        const ctx = liveCtxRef.current;
        if (!ctx) return null;

        const scale = getTileBackingScale(activeTile);
        const pixelWidth = Math.max(1, Math.round(activeTile.width * scale));
        const pixelHeight = Math.max(1, Math.round(activeTile.height * scale));
        if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
          canvas.width = pixelWidth;
          canvas.height = pixelHeight;
        }
        return { canvas, ctx, scale };
      },
      [getTileBackingScale]
    );

    const clearLiveCanvas = useCallback(() => {
      if (liveRafRef.current !== null) {
        cancelAnimationFrame(liveRafRef.current);
        liveRafRef.current = null;
      }
      const canvas = liveCanvasRef.current;
      const ctx = liveCtxRef.current;
      if (!canvas || !ctx) return;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    }, []);

    const drawStrokeImperativelyOnCommitted = useCallback(
      (stroke: PdfAnnotationStroke) => {
        const canvas = committedCanvasRef.current;
        const ctx = ensureCommittedContext();
        if (!canvas || !ctx || cssWidthRef.current <= 0 || cssHeightRef.current <= 0) return;
        const activeTile = tileRef.current;
        const scale = getTileBackingScale(activeTile);
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        if ('imageSmoothingQuality' in ctx) {
          ctx.imageSmoothingQuality = 'high';
        }
        ctx.setTransform(scale, 0, 0, scale, -activeTile.x * scale, -activeTile.y * scale);
        drawStrokeOnContext(ctx, stroke, cssWidthRef.current, cssHeightRef.current);
        ctx.restore();
      },
      [ensureCommittedContext, getTileBackingScale]
    );

    const redrawCommitted = useCallback(
      (
        sourceStrokes: PdfAnnotationStroke[] = strokesRef.current,
        activeTile: ViewportTileRect = tileRef.current
      ) => {
        const canvas = committedCanvasRef.current;
        if (!canvas || cssWidth <= 0 || cssHeight <= 0) return;
        const ctx = ensureCommittedContext();
        const scale = getTileBackingScale(activeTile);
        renderPageAnnotations(
          canvas,
          sourceStrokes,
          null,
          cssWidth,
          cssHeight,
          scale,
          showAnnotations,
          ctx,
          activeTile
        );
      },
      [cssWidth, cssHeight, ensureCommittedContext, getTileBackingScale, showAnnotations]
    );

    // Synchronously repaint committed strokes BEFORE browser paint and clear the live handoff frame
    // so lifting the pen NEVER flickers or drops a frame!
    useLayoutEffect(() => {
      redrawCommitted(strokes, tile);
      if (pendingLiveClearRef.current && activeStrokeRef.current === null) {
        clearLiveCanvas();
        pendingLiveClearRef.current = false;
      } else if (activeStrokeRef.current) {
        const live = ensureLiveContext(tile);
        if (live) {
          const { canvas, ctx, scale } = live;
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.imageSmoothingEnabled = true;
          if ('imageSmoothingQuality' in ctx) {
            ctx.imageSmoothingQuality = 'high';
          }
          ctx.setTransform(scale, 0, 0, scale, -tile.x * scale, -tile.y * scale);
          drawStrokeOnContext(ctx, activeStrokeRef.current, cssWidth, cssHeight);
          ctx.restore();
          lastDrawnPenIdxRef.current = activeStrokeRef.current.points.length - 1;
        }
      }
    }, [strokes, cssWidth, cssHeight, showAnnotations, tile, redrawCommitted, clearLiveCanvas, ensureLiveContext]);

    // Cancel pending rAFs on unmount
    useEffect(() => {
      return () => {
        if (liveRafRef.current !== null) cancelAnimationFrame(liveRafRef.current);
        if (eraserRafRef.current !== null) cancelAnimationFrame(eraserRafRef.current);
      };
    }, []);

    const paintLiveHighlighterStroke = useCallback(
      (stroke: PdfAnnotationStroke) => {
        const activeTile = tileRef.current;
        const live = ensureLiveContext(activeTile);
        if (!live) return;
        const { canvas, ctx, scale } = live;
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.imageSmoothingEnabled = true;
        if ('imageSmoothingQuality' in ctx) {
          ctx.imageSmoothingQuality = 'high';
        }
        ctx.setTransform(scale, 0, 0, scale, -activeTile.x * scale, -activeTile.y * scale);
        drawStrokeOnContext(ctx, stroke, cssWidthRef.current, cssHeightRef.current);
        ctx.restore();
      },
      [ensureLiveContext]
    );

    const scheduleLiveHighlighterPaint = useCallback(
      (stroke: PdfAnnotationStroke) => {
        if (liveRafRef.current !== null) return;
        liveRafRef.current = requestAnimationFrame(() => {
          liveRafRef.current = null;
          if (activeStrokeRef.current === stroke) {
            paintLiveHighlighterStroke(stroke);
          }
        });
      },
      [paintLiveHighlighterStroke]
    );

    const paintLivePenIncremental = useCallback(
      (stroke: PdfAnnotationStroke, fromPointIndex: number, clearFirst: boolean) => {
        const activeTile = tileRef.current;
        const live = ensureLiveContext(activeTile);
        if (!live) return;
        const { canvas, ctx, scale } = live;
        ctx.save();
        if (clearFirst) {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
        ctx.imageSmoothingEnabled = true;
        if ('imageSmoothingQuality' in ctx) {
          ctx.imageSmoothingQuality = 'high';
        }
        ctx.setTransform(scale, 0, 0, scale, -activeTile.x * scale, -activeTile.y * scale);
        drawIncrementalPenSegment(
          ctx,
          stroke,
          fromPointIndex,
          cssWidthRef.current,
          cssHeightRef.current
        );
        ctx.restore();
        lastDrawnPenIdxRef.current = stroke.points.length - 1;
      },
      [ensureLiveContext]
    );

    const renderEraserPreview = useCallback(
      (
        workingStrokes: PdfAnnotationStroke[],
        cursorLocalX?: number,
        cursorLocalY?: number
      ) => {
        const activeTile = tileRef.current;
        const canvas = committedCanvasRef.current;
        if (canvas && cssWidthRef.current > 0 && cssHeightRef.current > 0) {
          const ctx = ensureCommittedContext();
          const scale = getTileBackingScale(activeTile);
          renderPageAnnotations(
            canvas,
            workingStrokes,
            null,
            cssWidthRef.current,
            cssHeightRef.current,
            scale,
            showAnnotations,
            ctx,
            activeTile
          );
        }

        const live = ensureLiveContext(activeTile);
        if (!live) return;
        const { canvas: liveCanvas, ctx: liveCtx, scale } = live;
        liveCtx.save();
        liveCtx.setTransform(1, 0, 0, 1, 0, 0);
        liveCtx.clearRect(0, 0, liveCanvas.width, liveCanvas.height);

        if (typeof cursorLocalX === 'number' && typeof cursorLocalY === 'number') {
          const radiusPx = Math.max(3, (activeWidthRef.current * cssWidthRef.current) / 2);
          liveCtx.setTransform(scale, 0, 0, scale, -activeTile.x * scale, -activeTile.y * scale);
          liveCtx.beginPath();
          liveCtx.arc(cursorLocalX, cursorLocalY, radiusPx, 0, Math.PI * 2);
          liveCtx.fillStyle = 'rgba(244, 63, 94, 0.14)';
          liveCtx.fill();
          liveCtx.lineWidth = Math.max(0.85, 1.4 / Math.max(0.75, scale));
          liveCtx.strokeStyle = 'rgba(225, 29, 72, 0.85)';
          liveCtx.stroke();
        }
        liveCtx.restore();
      },
      [ensureCommittedContext, ensureLiveContext, getTileBackingScale, showAnnotations]
    );

    const scheduleEraserPreview = useCallback(() => {
      if (eraserRafRef.current !== null) return;
      eraserRafRef.current = requestAnimationFrame(() => {
        eraserRafRef.current = null;
        const working = eraserWorkingStrokesRef.current;
        if (!working) return;
        const cursor = lastEraserCursorRef.current;
        renderEraserPreview(working, cursor?.x, cursor?.y);
      });
    }, [renderEraserPreview]);

    const finalizeActiveStroke = useCallback(
      (
        mode: 'up' | 'cancel' | 'discard',
        endpoint?: { clientX: number; clientY: number; pressure: number; pointerType: string }
      ) => {
        const prevId = activePointerIdRef.current;
        const prevType = activePointerTypeRef.current;
        if (prevId === null) return;

        if (surfaceRef.current) {
          try {
            if (surfaceRef.current.hasPointerCapture(prevId)) {
              surfaceRef.current.releasePointerCapture(prevId);
            }
          } catch {
            // Ignore
          }
        }

        if (prevType === 'pen') {
          palmTracker?.onPenUp(prevId);
          onPenActivity?.('up', prevId);
        }

        activePointerIdRef.current = null;
        activePointerTypeRef.current = null;
        lastDrawnPenIdxRef.current = -1;

        if (liveRafRef.current !== null) {
          cancelAnimationFrame(liveRafRef.current);
          liveRafRef.current = null;
        }
        if (eraserRafRef.current !== null) {
          cancelAnimationFrame(eraserRafRef.current);
          eraserRafRef.current = null;
        }

        if (activeToolRef.current === 'eraser') {
          const working = eraserWorkingStrokesRef.current;
          const didChange = eraserDidChangeRef.current;
          eraserWorkingStrokesRef.current = null;
          eraserDidChangeRef.current = false;
          lastEraserPointRef.current = null;
          lastEraserCursorRef.current = null;
          clearLiveCanvas();

          if (mode !== 'discard' && didChange && working) {
            renderEraserPreview(working);
            onInteractPage?.(pageNumber);
            onReplaceStrokes?.(pageNumber, working);
          } else {
            redrawCommitted(strokesRef.current, tileRef.current);
          }
          return;
        }

        const completed = activeStrokeRef.current;
        activeStrokeRef.current = null;

        if (!completed || mode === 'discard') {
          pendingLiveClearRef.current = false;
          clearLiveCanvas();
          return;
        }

        let finalPoints = completed.points;
        const surface = surfaceRef.current;
        const rect = surface?.getBoundingClientRect();
        const width = rect && rect.width > 0 ? rect.width : cssWidthRef.current;
        const height = rect && rect.height > 0 ? rect.height : cssHeightRef.current;

        if (endpoint && mode === 'up' && rect && width > 0 && height > 0) {
          finalPoints = appendNormalizedPoint(
            finalPoints,
            endpoint.clientX - rect.left,
            endpoint.clientY - rect.top,
            width,
            height,
            endpoint.pressure,
            endpoint.pointerType,
            { minDistPx: 0.2 }
          );
        }

        const shouldCommit =
          mode === 'up' ? finalPoints.length > 0 : finalPoints.length >= 2;

        if (shouldCommit) {
          const aspectRatio = height / Math.max(1, width);
          const epsilon = computeAdaptiveCommitEpsilon(completed.tool, width);
          const compactedPoints = simplifyStrokePoints(finalPoints, epsilon, aspectRatio);
          const committedStroke: PdfAnnotationStroke = {
            ...completed,
            points: [...compactedPoints],
          };

          paintLiveHighlighterStroke(committedStroke);
          pendingLiveClearRef.current = true;

          onInteractPage?.(pageNumber);
          onAddStroke(pageNumber, committedStroke);
        } else {
          pendingLiveClearRef.current = false;
          clearLiveCanvas();
        }
      },
      [
        clearLiveCanvas,
        onAddStroke,
        onInteractPage,
        onPenActivity,
        onReplaceStrokes,
        pageNumber,
        paintLiveHighlighterStroke,
        palmTracker,
        redrawCommitted,
        renderEraserPreview,
      ]
    );

    // Safety net: finalize cleanly if pointerup/cancel fires off-surface or window blurs
    useEffect(() => {
      if (!interactive) return;

      const onWindowPointerEnd = (ev: PointerEvent) => {
        if (activePointerIdRef.current === null || ev.pointerId !== activePointerIdRef.current) {
          return;
        }
        finalizeActiveStroke(ev.type === 'pointercancel' ? 'cancel' : 'up', {
          clientX: ev.clientX,
          clientY: ev.clientY,
          pressure: ev.pressure,
          pointerType: ev.pointerType,
        });
      };

      const onWindowBlur = () => {
        if (activePointerIdRef.current !== null) {
          finalizeActiveStroke('cancel');
        }
      };

      window.addEventListener('pointerup', onWindowPointerEnd);
      window.addEventListener('pointercancel', onWindowPointerEnd);
      window.addEventListener('blur', onWindowBlur);
      return () => {
        window.removeEventListener('pointerup', onWindowPointerEnd);
        window.removeEventListener('pointercancel', onWindowPointerEnd);
        window.removeEventListener('blur', onWindowBlur);
      };
    }, [finalizeActiveStroke, interactive]);

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!interactive) return;

      // Strict drawing isolation: ALWAYS ignore touch (finger/palm never draws)
      if (e.pointerType === 'touch') {
        return;
      }

      // Auto-recovery from any stale unclosed pointerId
      if (activePointerIdRef.current !== null && activePointerIdRef.current !== e.pointerId) {
        if (e.pointerType === 'pen' || e.pointerType === 'mouse') {
          finalizeActiveStroke('up');
        } else {
          return;
        }
      }

      if (
        !shouldAcceptPointerForDrawing(e.pointerType, interactive, {
          button: e.button,
        })
      ) {
        return;
      }

      // Close any open tool/color popover immediately when writing starts
      onStrokeStart?.();

      if (pendingLiveClearRef.current) {
        pendingLiveClearRef.current = false;
        const latestCommitted = strokesRef.current[strokesRef.current.length - 1];
        if (latestCommitted) {
          drawStrokeImperativelyOnCommitted(latestCommitted);
        }
        clearLiveCanvas();
      }

      e.preventDefault();
      e.stopPropagation();

      if (e.pointerType === 'pen') {
        palmTracker?.onPenDown(e.pointerId);
        onPenActivity?.('down', e.pointerId);
      }

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic PointerEvents in tests or older WebViews may reject setPointerCapture
      }

      activePointerIdRef.current = e.pointerId;
      activePointerTypeRef.current = e.pointerType;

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
        lastEraserCursorRef.current = { x: localX, y: localY };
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
        { minDistPx: activeTool === 'pen' ? 0.45 : 1.5 }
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

      if (activeTool === 'pen') {
        paintLivePenIncremental(stroke, 0, true);
      } else {
        paintLiveHighlighterStroke(stroke);
      }
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'pen' && activePointerIdRef.current === null) {
        palmTracker?.onPenHover();
        onPenActivity?.('hover', e.pointerId);
        return;
      }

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
        lastEraserCursorRef.current = { x: cursorLocalX, y: cursorLocalY };
        scheduleEraserPreview();
        return;
      }

      const currentStroke = activeStrokeRef.current;
      if (!currentStroke) return;

      const prevCount = currentStroke.points.length;
      let nextPoints = currentStroke.points;
      const minDistPx = currentStroke.tool === 'pen' ? 0.45 : 1.5;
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

      currentStroke.points = nextPoints;

      if (currentStroke.tool === 'pen') {
        const fromIdx = Math.max(1, lastDrawnPenIdxRef.current + 1, prevCount);
        paintLivePenIncremental(currentStroke, fromIdx, false);
      } else {
        scheduleLiveHighlighterPaint(currentStroke);
      }
    };

    const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'touch') {
        return;
      }
      if (e.pointerType === 'pen' && activePointerIdRef.current !== e.pointerId) {
        palmTracker?.onPenUp(e.pointerId);
        onPenActivity?.('up', e.pointerId);
        return;
      }
      if (activePointerIdRef.current === null || e.pointerId !== activePointerIdRef.current) {
        return;
      }
      e.stopPropagation();
      finalizeActiveStroke('up', {
        clientX: e.clientX,
        clientY: e.clientY,
        pressure: e.pressure,
        pointerType: e.pointerType,
      });
    };

    const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'touch') {
        return;
      }
      if (e.pointerType === 'pen' && activePointerIdRef.current !== e.pointerId) {
        palmTracker?.onPenUp(e.pointerId);
        onPenActivity?.('up', e.pointerId);
        return;
      }
      if (activePointerIdRef.current === null || e.pointerId !== activePointerIdRef.current) {
        return;
      }
      e.stopPropagation();
      finalizeActiveStroke('cancel');
    };

    const interactionClasses = !interactive
      ? 'pointer-events-none'
      : 'pointer-events-auto cursor-crosshair';

    if (cssWidth <= 0 || cssHeight <= 0) {
      return null;
    }

    const effectiveScale = getTileBackingScale(tile);
    const tileCanvasStyle: React.CSSProperties = {
      left: `${tile.x}px`,
      top: `${tile.y}px`,
      width: `${tile.width}px`,
      height: `${tile.height}px`,
    };

    return (
      <div
        ref={surfaceRef}
        data-testid={`pdf-annotation-surface-${pageNumber}`}
        data-pdf-touch-surface="true"
        aria-label={`Capa de anotaciones de la página ${pageNumber}`}
        onPointerEnter={(e) => {
          if (e.pointerType === 'pen') {
            palmTracker?.onPenHover();
            onPenActivity?.('hover', e.pointerId);
          }
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onContextMenu={(e) => e.preventDefault()}
        onDragStart={(e) => e.preventDefault()}
        style={{
          width: `${cssWidth}px`,
          height: `${cssHeight}px`,
          touchAction: 'pan-x pan-y pinch-zoom',
        }}
        className={`absolute inset-0 z-30 overflow-hidden pdf-viewer-surface ${interactionClasses}`}
      >
        {/* Layer 1: Committed strokes (always strictly above PDF & text/annotation layers) */}
        <canvas
          ref={committedCanvasRef}
          data-testid={`pdf-annotation-canvas-${pageNumber}`}
          data-stroke-count={strokes.length}
          data-annotating={isAnnotating ? 'true' : 'false'}
          data-tool={activeTool}
          data-visible={showAnnotations ? 'true' : 'false'}
          data-tiled={tile.isFullPage ? 'false' : 'true'}
          data-backing-scale={effectiveScale.toFixed(2)}
          style={tileCanvasStyle}
          className="absolute block pointer-events-none select-none mix-blend-multiply"
        />
        {/* Layer 2: Ultra-low-latency desynchronized live stroke overlay */}
        <canvas
          ref={liveCanvasRef}
          data-testid={`pdf-annotation-live-canvas-${pageNumber}`}
          style={tileCanvasStyle}
          className="absolute block pointer-events-none select-none mix-blend-multiply"
        />
      </div>
    );
  }
);

PdfAnnotationCanvasLayer.displayName = 'PdfAnnotationCanvasLayer';
