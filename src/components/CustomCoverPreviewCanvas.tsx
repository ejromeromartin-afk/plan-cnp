import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { loadPdfJs } from '../lib/pdfJsLoader';
import { A4_HEIGHT_PT, A4_WIDTH_PT } from '../utils/officialA9Layout';
import {
  computeCoverEmbedRect,
  resolveCustomCoverTitle,
  sanitizeCustomCoverStamp,
  type CustomCoverStampConfig,
} from '../utils/customCoverPdf';

interface CustomCoverPreviewCanvasProps {
  pdfBytes: Uint8Array;
  examCode: string;
  simNumber: number;
  stamp: CustomCoverStampConfig;
  onChangeYPercent?: (nextYPercent: number) => void;
}

export const CustomCoverPreviewCanvas: React.FC<CustomCoverPreviewCanvasProps> = ({
  pdfBytes,
  examCode,
  simNumber,
  stamp,
  onChangeYPercent,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rendering, setRendering] = useState(true);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(420);
  const [dragging, setDragging] = useState(false);

  const safeStamp = sanitizeCustomCoverStamp(stamp);
  const stampedTitle = resolveCustomCoverTitle(examCode, simNumber, safeStamp.titlePrefix);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setContainerWidth(w);
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: { promise: Promise<any>; destroy: () => Promise<void> } | null = null;

    const renderPage1 = async () => {
      setRendering(true);
      setRenderError(null);
      try {
        const pdfjs = await loadPdfJs();
        // Copy bytes because pdf.js transfers the ArrayBuffer to its worker
        const bytesCopy = new Uint8Array(pdfBytes.byteLength);
        bytesCopy.set(pdfBytes);

        loadingTask = pdfjs.getDocument({ data: bytesCopy });
        const doc = await loadingTask.promise;
        if (cancelled) return;

        const page = await doc.getPage(1);
        if (cancelled) return;

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        // Render onto a crisp A4-proportioned offscreen surface matching computeCoverEmbedRect
        const baseViewport = page.getViewport({ scale: 1 });
        const fitRect = computeCoverEmbedRect(
          baseViewport.width,
          baseViewport.height,
          A4_WIDTH_PT,
          A4_HEIGHT_PT
        );

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const targetCssW = Math.max(320, Math.round(containerRef.current?.clientWidth || 440));
        const scaleToA4Css = targetCssW / A4_WIDTH_PT;
        const canvasW = Math.round(A4_WIDTH_PT * scaleToA4Css * dpr);
        const canvasH = Math.round(A4_HEIGHT_PT * scaleToA4Css * dpr);

        canvas.width = canvasW;
        canvas.height = canvasH;

        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvasW, canvasH);

        // Render PDF page into an offscreen canvas at exact fitted pixel size, then blit centered
        const pdfRenderScale = fitRect.scale * scaleToA4Css * dpr;
        const pageViewport = page.getViewport({ scale: pdfRenderScale });
        const offscreen = document.createElement('canvas');
        offscreen.width = Math.max(1, Math.round(pageViewport.width));
        offscreen.height = Math.max(1, Math.round(pageViewport.height));
        const offCtx = offscreen.getContext('2d');
        if (offCtx) {
          offCtx.fillStyle = '#ffffff';
          offCtx.fillRect(0, 0, offscreen.width, offscreen.height);
          await page.render({ canvasContext: offCtx, viewport: pageViewport, canvas: offscreen }).promise;
          if (cancelled) return;
          const destX = Math.round(fitRect.x * scaleToA4Css * dpr);
          // PDF y is bottom-up; since it's centered symmetrically, top offset equals bottom offset
          const destY = Math.round(fitRect.y * scaleToA4Css * dpr);
          ctx.drawImage(offscreen, destX, destY, offscreen.width, offscreen.height);
        }
        ctx.restore();
      } catch (err) {
        if (!cancelled) {
          console.error('[CustomCoverPreviewCanvas] render error:', err);
          setRenderError('No se pudo previsualizar la portada, pero se incrustará al generar el PDF.');
        }
      } finally {
        if (!cancelled) setRendering(false);
        if (loadingTask) {
          void loadingTask.destroy().catch(() => undefined);
        }
      }
    };

    void renderPage1();
    return () => {
      cancelled = true;
      if (loadingTask) {
        void loadingTask.destroy().catch(() => undefined);
      }
    };
  }, [pdfBytes]);

  const updateYFromClientY = (clientY: number) => {
    if (!onChangeYPercent || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.height <= 0) return;
    const pct = ((clientY - rect.top) / rect.height) * 100;
    const clamped = Math.max(8, Math.min(92, Math.round(pct)));
    onChangeYPercent(clamped);
  };

  // Exact proportional font size matching pdf-lib A4_WIDTH_PT
  const previewFontPx = Math.max(8, (safeStamp.fontSize / A4_WIDTH_PT) * containerWidth);

  return (
    <div
      ref={containerRef}
      data-testid="custom-cover-preview-stage"
      onPointerDown={(e) => {
        if (!onChangeYPercent) return;
        setDragging(true);
        (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
        updateYFromClientY(e.clientY);
      }}
      onPointerMove={(e) => {
        if (!dragging) return;
        updateYFromClientY(e.clientY);
      }}
      onPointerUp={(e) => {
        if (!dragging) return;
        setDragging(false);
        if ((e.currentTarget as HTMLDivElement).hasPointerCapture(e.pointerId)) {
          (e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId);
        }
      }}
      onPointerCancel={() => setDragging(false)}
      className={`relative w-full aspect-[210/297] bg-white rounded-lg shadow-2xl overflow-hidden border border-slate-700 select-none ${
        onChangeYPercent ? 'cursor-ns-resize touch-none' : ''
      }`}
    >
      <canvas
        ref={canvasRef}
        data-testid="custom-cover-pdf-canvas"
        className="w-full h-full block"
      />

      {rendering && (
        <div className="absolute inset-0 bg-white/85 flex items-center justify-center gap-2 text-xs font-semibold text-slate-700">
          <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
          Cargando portada PDF...
        </div>
      )}

      {renderError && (
        <div className="absolute inset-x-4 top-4 rounded-lg bg-amber-50 border border-amber-300 px-3 py-2 text-[11px] text-amber-900">
          {renderError}
        </div>
      )}

      {/* Exact live simulacro name stamp overlay matching pdf-lib positioning */}
      <div
        data-testid="custom-cover-live-title"
        style={{
          top: `${safeStamp.yPercent}%`,
          fontSize: `${previewFontPx}px`,
        }}
        className="pointer-events-none absolute inset-x-4 -translate-y-1/2 text-center font-serif font-bold text-[#0f0f0f] leading-none tracking-normal truncate"
      >
        {stampedTitle}
      </div>

      {/* Subtle alignment hairline only while dragging */}
      {dragging && (
        <div
          style={{ top: `${safeStamp.yPercent}%` }}
          className="pointer-events-none absolute inset-x-0 border-t border-dashed border-sky-500/80"
        />
      )}
    </div>
  );
};
