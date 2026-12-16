import React, { useEffect, useRef } from 'react';
import { Check, Minus, Move, Plus, Trash2 } from 'lucide-react';
import {
  MAX_IMAGE_WIDTH_NORM,
  MIN_IMAGE_WIDTH_NORM,
  moveImageBox,
  resizeImageBoxFromCorner,
  scaleImageBoxCentered,
  type ImageBoxRect,
  type ImageResizeCorner,
  type PdfAnnotationImage,
} from '../utils/pdfAnnotations';

export interface ActiveImageDraft {
  id: string;
  rect: ImageBoxRect;
}

interface PdfImageVisualLayerProps {
  pageNumber: number;
  cssWidth: number;
  cssHeight: number;
  images: PdfAnnotationImage[];
  showAnnotations: boolean;
  activeDraft: ActiveImageDraft | null;
}

/**
 * Passive z-20 visual layer for inserted PDF images/esquemas.
 * Placed beneath PdfAnnotationCanvasLayer (z-30, mix-blend-multiply) so the user
 * can draw pen notes and translucent highlights directly on top of inserted esquemas.
 */
export const PdfImageVisualLayer: React.FC<PdfImageVisualLayerProps> = ({
  pageNumber,
  cssWidth,
  cssHeight,
  images,
  showAnnotations,
  activeDraft,
}) => {
  if (!showAnnotations || images.length === 0 || cssWidth <= 0 || cssHeight <= 0) {
    return null;
  }

  return (
    <div
      data-testid={`pdf-images-layer-${pageNumber}`}
      data-image-count={images.length}
      className="absolute inset-0 z-20 pointer-events-none select-none overflow-hidden"
    >
      {images.map((img) => {
        const box = activeDraft && activeDraft.id === img.id ? activeDraft.rect : img;
        return (
          <img
            key={img.id}
            src={img.dataUrl}
            alt="Esquema insertado en el tema"
            draggable={false}
            data-testid={`pdf-inserted-image-${img.id}`}
            data-width-pct={Math.round(box.width * 100)}
            style={{
              left: `${box.x * cssWidth}px`,
              top: `${box.y * cssHeight}px`,
              width: `${box.width * cssWidth}px`,
              height: `${box.height * cssHeight}px`,
            }}
            className="absolute block object-fill rounded-[3px] shadow-[0_1px_4px_rgba(15,23,42,0.18)]"
          />
        );
      })}
    </div>
  );
};

interface PdfImageControlsLayerProps {
  pageNumber: number;
  cssWidth: number;
  cssHeight: number;
  images: PdfAnnotationImage[];
  isAnnotating: boolean;
  showAnnotations: boolean;
  isManagingImages: boolean;
  selectedImageId: string | null;
  activeDraft: ActiveImageDraft | null;
  onDraftChange: (draft: ActiveImageDraft | null) => void;
  onSelectImage: (imageId: string | null) => void;
  onDoneEditing: () => void;
  onUpdateImage: (
    pageNumber: number,
    imageId: string,
    patch: Partial<Pick<PdfAnnotationImage, 'x' | 'y' | 'width' | 'height' | 'naturalRatio'>>
  ) => void;
  onRemoveImage: (pageNumber: number, imageId: string) => void;
  onInteractPage: (pageNumber: number) => void;
}

const CORNERS: Array<{
  corner: ImageResizeCorner;
  label: string;
  posClass: string;
  cursorClass: string;
}> = [
  { corner: 'nw', label: 'Redimensionar esquina superior izquierda', posClass: '-top-2.5 -left-2.5', cursorClass: 'cursor-nwse-resize' },
  { corner: 'ne', label: 'Redimensionar esquina superior derecha', posClass: '-top-2.5 -right-2.5', cursorClass: 'cursor-nesw-resize' },
  { corner: 'sw', label: 'Redimensionar esquina inferior izquierda', posClass: '-bottom-2.5 -left-2.5', cursorClass: 'cursor-nesw-resize' },
  { corner: 'se', label: 'Redimensionar esquina inferior derecha', posClass: '-bottom-2.5 -right-2.5', cursorClass: 'cursor-nwse-resize' },
];

/**
 * Interactive z-40 manipulation overlay for moving, shrinking/growing, and deleting inserted images.
 * Only mounted when the user is actively positioning/resizing an image or in "Editar imágenes" mode,
 * keeping stylus drawing completely unobstructed otherwise.
 */
export const PdfImageControlsLayer: React.FC<PdfImageControlsLayerProps> = ({
  pageNumber,
  cssWidth,
  cssHeight,
  images,
  isAnnotating,
  showAnnotations,
  isManagingImages,
  selectedImageId,
  activeDraft,
  onDraftChange,
  onSelectImage,
  onDoneEditing,
  onUpdateImage,
  onRemoveImage,
  onInteractPage,
}) => {
  const dragSessionRef = useRef<{
    pointerId: number;
    mode: 'move' | 'resize';
    corner?: ImageResizeCorner;
    imageId: string;
    startClientX: number;
    startClientY: number;
    startBox: ImageBoxRect;
    latestBox: ImageBoxRect;
  } | null>(null);

  const pageAspectRatio = cssWidth > 0 && cssHeight > 0 ? cssHeight / cssWidth : 1.414;
  const selectedImg = images.find((img) => img.id === selectedImageId) ?? null;

  // Clear stale draft if image disappears
  useEffect(() => {
    if (activeDraft && !images.some((i) => i.id === activeDraft.id)) {
      onDraftChange(null);
    }
  }, [activeDraft, images, onDraftChange]);

  // Keyboard shortcuts while an image on this page is selected
  useEffect(() => {
    if (!isAnnotating || !showAnnotations || !selectedImg) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        onDoneEditing();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        onRemoveImage(pageNumber, selectedImg.id);
        onSelectImage(null);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        const shrunk = scaleImageBoxCentered(selectedImg, 0.82, pageAspectRatio);
        onUpdateImage(pageNumber, selectedImg.id, shrunk);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        const grown = scaleImageBoxCentered(selectedImg, 1.22, pageAspectRatio);
        onUpdateImage(pageNumber, selectedImg.id, grown);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isAnnotating,
    showAnnotations,
    selectedImg,
    pageAspectRatio,
    pageNumber,
    onDoneEditing,
    onRemoveImage,
    onSelectImage,
    onUpdateImage,
  ]);

  if (!isAnnotating || !showAnnotations || images.length === 0 || cssWidth <= 0 || cssHeight <= 0) {
    return null;
  }

  const hasSelectedOnThisPage = Boolean(selectedImg);
  if (!hasSelectedOnThisPage && !isManagingImages) {
    return null;
  }

  const startDrag = (
    e: React.PointerEvent<HTMLElement>,
    img: PdfAnnotationImage,
    mode: 'move' | 'resize',
    corner?: ImageResizeCorner
  ) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    onInteractPage(pageNumber);
    onSelectImage(img.id);

    const startBox: ImageBoxRect = {
      x: img.x,
      y: img.y,
      width: img.width,
      height: img.height,
      naturalRatio: img.naturalRatio,
    };

    dragSessionRef.current = {
      pointerId: e.pointerId,
      mode,
      corner,
      imageId: img.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startBox,
      latestBox: startBox,
    };
    onDraftChange({ id: img.id, rect: startBox });

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer events
    }
  };

  const handleDragMove = (e: React.PointerEvent<HTMLElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    e.stopPropagation();
    e.preventDefault();

    const dxNorm = (e.clientX - session.startClientX) / cssWidth;
    const dyNorm = (e.clientY - session.startClientY) / cssHeight;

    const nextBox =
      session.mode === 'move'
        ? moveImageBox(session.startBox, dxNorm, dyNorm, pageAspectRatio)
        : resizeImageBoxFromCorner(
            session.startBox,
            session.corner || 'se',
            dxNorm,
            dyNorm,
            pageAspectRatio
          );

    session.latestBox = nextBox;
    onDraftChange({ id: session.imageId, rect: nextBox });
  };

  const finishDrag = (e: React.PointerEvent<HTMLElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    e.stopPropagation();

    dragSessionRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }

    const finalBox = session.latestBox;
    onDraftChange(null);
    onUpdateImage(pageNumber, session.imageId, {
      x: finalBox.x,
      y: finalBox.y,
      width: finalBox.width,
      height: finalBox.height,
      naturalRatio: finalBox.naturalRatio,
    });
  };

  const handleBackdropPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Allow 1-finger pan / 2-finger pinch gestures on empty backdrop area
    if (e.pointerType === 'touch') return;
    if (e.target === e.currentTarget) {
      onDoneEditing();
    }
  };

  return (
    <div
      data-testid={`pdf-images-controls-${pageNumber}`}
      onPointerDown={handleBackdropPointerDown}
      className="absolute inset-0 z-40 select-none"
    >
      {images.map((img) => {
        const isSelected = img.id === selectedImageId;
        const box = activeDraft && activeDraft.id === img.id ? activeDraft.rect : img;
        const leftPx = box.x * cssWidth;
        const topPx = box.y * cssHeight;
        const widthPx = box.width * cssWidth;
        const heightPx = box.height * cssHeight;

        return (
          <div
            key={img.id}
            data-testid={`pdf-image-frame-${img.id}`}
            data-selected={isSelected ? 'true' : 'false'}
            style={{
              left: `${leftPx}px`,
              top: `${topPx}px`,
              width: `${widthPx}px`,
              height: `${heightPx}px`,
              touchAction: 'none',
            }}
            onPointerDown={(e) => startDrag(e, img, 'move')}
            onPointerMove={handleDragMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            className={`absolute rounded-[3px] transition-shadow ${
              isSelected
                ? 'border-2 border-sky-500 shadow-[0_0_0_2px_rgba(255,255,255,0.9),0_8px_22px_rgba(2,132,199,0.28)] cursor-move'
                : 'border-2 border-dashed border-amber-400/90 bg-amber-300/10 hover:border-sky-400 cursor-pointer'
            }`}
          >
            {!isSelected && (
              <span className="absolute -top-3 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-slate-950/90 border border-amber-400/60 text-[10px] font-semibold text-amber-200 whitespace-nowrap inline-flex items-center gap-1 pointer-events-none shadow">
                <Move className="w-2.5 h-2.5" /> Tocar para ajustar
              </span>
            )}

            {isSelected && (
              <>
                {/* 4 Aspect-Ratio-Locked Corner Resize Handles */}
                {CORNERS.map(({ corner, label, posClass, cursorClass }) => (
                  <button
                    key={corner}
                    type="button"
                    aria-label={label}
                    data-testid={`pdf-img-handle-${corner}`}
                    onPointerDown={(e) => startDrag(e, img, 'resize', corner)}
                    onPointerMove={handleDragMove}
                    onPointerUp={finishDrag}
                    onPointerCancel={finishDrag}
                    style={{ touchAction: 'none' }}
                    className={`absolute ${posClass} ${cursorClass} w-5 h-5 rounded-full bg-white border-2 border-sky-500 shadow-md flex items-center justify-center hover:scale-110 active:scale-110 transition-transform before:content-[''] before:absolute before:-inset-2`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-sky-500 pointer-events-none" />
                  </button>
                ))}
              </>
            )}
          </div>
        );
      })}

      {/* Floating Quick Action Mini-Bar positioned safely inside page bounds */}
      {selectedImg && (() => {
        const box = activeDraft && activeDraft.id === selectedImg.id ? activeDraft.rect : selectedImg;
        const leftPx = box.x * cssWidth;
        const topPx = box.y * cssHeight;
        const widthPx = box.width * cssWidth;
        const heightPx = box.height * cssHeight;
        const widthPct = Math.round(box.width * 100);
        const placeBarBelow = topPx < 54;
        const halfBarWidth = 114;
        const clampedCenterX =
          cssWidth > halfBarWidth * 2 + 16
            ? Math.max(halfBarWidth + 8, Math.min(cssWidth - halfBarWidth - 8, leftPx + widthPx / 2))
            : cssWidth / 2;
        const barTop = placeBarBelow
          ? Math.min(cssHeight - 42, topPx + heightPx + 12)
          : Math.max(6, topPx - 46);

        return (
          <div
            data-testid="pdf-img-floating-bar"
            onPointerDown={(e) => e.stopPropagation()}
            style={{
              left: `${clampedCenterX}px`,
              top: `${barTop}px`,
              transform: 'translateX(-50%)',
            }}
            className="absolute z-50 inline-flex items-center gap-1 px-1.5 py-1 rounded-xl bg-[#0d1422]/95 border border-sky-400/50 shadow-2xl whitespace-nowrap"
          >
            <button
              type="button"
              disabled={box.width <= MIN_IMAGE_WIDTH_NORM + 0.002}
              onClick={() => {
                const shrunk = scaleImageBoxCentered(selectedImg, 0.8, pageAspectRatio);
                onUpdateImage(pageNumber, selectedImg.id, shrunk);
              }}
              aria-label="Hacer imagen más pequeña"
              title="Hacer más pequeña"
              data-testid="pdf-img-shrink-btn"
              className="w-7 h-7 rounded-lg bg-[#162236] hover:bg-[#1f304c] text-slate-100 disabled:opacity-35 flex items-center justify-center cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span
              data-testid="pdf-img-size-label"
              className="px-1 text-[11px] font-mono-num font-bold text-sky-200 min-w-[36px] text-center"
            >
              {widthPct}%
            </span>
            <button
              type="button"
              disabled={box.width >= MAX_IMAGE_WIDTH_NORM - 0.005}
              onClick={() => {
                const grown = scaleImageBoxCentered(selectedImg, 1.25, pageAspectRatio);
                onUpdateImage(pageNumber, selectedImg.id, grown);
              }}
              aria-label="Hacer imagen más grande"
              title="Hacer más grande"
              data-testid="pdf-img-grow-btn"
              className="w-7 h-7 rounded-lg bg-[#162236] hover:bg-[#1f304c] text-slate-100 disabled:opacity-35 flex items-center justify-center cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>

            <span className="w-px h-4 bg-[#2a3b57] mx-0.5" aria-hidden="true" />

            <button
              type="button"
              onClick={() => {
                onRemoveImage(pageNumber, selectedImg.id);
                onSelectImage(null);
              }}
              aria-label="Eliminar imagen insertada"
              title="Eliminar imagen"
              data-testid="pdf-img-delete-btn"
              className="w-7 h-7 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 border border-rose-400/30 text-rose-300 hover:text-rose-200 flex items-center justify-center cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onDoneEditing}
              aria-label="Listo, seguir anotando con lápiz"
              title="Listo (volver al lápiz)"
              data-testid="pdf-img-done-btn"
              className="h-7 px-2 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Listo</span>
            </button>
          </div>
        );
      })()}
    </div>
  );
};
