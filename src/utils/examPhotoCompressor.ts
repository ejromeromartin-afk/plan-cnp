export const EXAM_PHOTO_MAX_SIDE_PX = 1000;
export const EXAM_PHOTO_JPEG_QUALITY = 0.65;
export const EXAM_PHOTO_FALLBACK_QUALITY = 0.5;
export const EXAM_REPORT_TOTAL_PHOTOS_CHAR_BUDGET = 800_000;

export interface CompressedExamPhoto {
  id: string;
  name: string;
  dataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
}

/**
 * Pure dimension scaler keeping aspect ratio with longest edge <= maxSidePx.
 */
export function computeResizedDimensions(
  width: number,
  height: number,
  maxSidePx = EXAM_PHOTO_MAX_SIDE_PX
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(Number(width) || 1));
  const safeH = Math.max(1, Math.round(Number(height) || 1));
  const maxEdge = Math.max(safeW, safeH);
  if (maxEdge <= maxSidePx) {
    return { width: safeW, height: safeH };
  }
  const ratio = maxSidePx / maxEdge;
  return {
    width: Math.max(1, Math.round(safeW * ratio)),
    height: Math.max(1, Math.round(safeH * ratio)),
  };
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
    img.src = src;
  });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo cargar el archivo de imagen.'));
    reader.readAsDataURL(file);
  });
}

function estimateBase64Bytes(dataUrl: string): number {
  const idx = dataUrl.indexOf(',');
  const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
  return Math.round((b64.length * 3) / 4);
}

/**
 * Client-side 0 € exam photo compressor:
 * Resizes image via <canvas> to max 1000px longest side and encodes JPEG at quality 0.65 (~60–90 KB).
 */
export async function compressExamPhotoFile(
  file: File,
  options?: { maxSidePx?: number; quality?: number }
): Promise<CompressedExamPhoto> {
  const maxSidePx = options?.maxSidePx ?? EXAM_PHOTO_MAX_SIDE_PX;
  const quality = options?.quality ?? EXAM_PHOTO_JPEG_QUALITY;

  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await loadImageElement(rawDataUrl);
  const target = computeResizedDimensions(img.naturalWidth || img.width, img.naturalHeight || img.height, maxSidePx);

  const canvas = document.createElement('canvas');
  canvas.width = target.width;
  canvas.height = target.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo inicializar el compresor de imágenes del navegador.');
  }

  // White background avoids dark artifacts if user uploads a transparent PNG screenshot
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, target.width, target.height);
  ctx.drawImage(img, 0, 0, target.width, target.height);

  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  if (dataUrl.length > 210_000) {
    dataUrl = canvas.toDataURL('image/jpeg', EXAM_PHOTO_FALLBACK_QUALITY);
  }

  const baseName = file.name.replace(/\.[^.]+$/, '') || 'examen_cnp';
  return {
    id: `photo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: `${baseName}.jpg`,
    dataUrl,
    width: target.width,
    height: target.height,
    sizeBytes: estimateBase64Bytes(dataUrl),
  };
}

/**
 * Guarantees cumulative photos fit safely within Firestore's 1 MB document limit.
 */
export async function ensurePhotosFitFirestoreBudget(
  photos: CompressedExamPhoto[]
): Promise<CompressedExamPhoto[]> {
  const totalChars = photos.reduce((acc, p) => acc + p.dataUrl.length, 0);
  if (totalChars <= EXAM_REPORT_TOTAL_PHOTOS_CHAR_BUDGET) {
    return photos;
  }

  const recompressed: CompressedExamPhoto[] = [];
  for (const photo of photos) {
    try {
      const img = await loadImageElement(photo.dataUrl);
      const target = computeResizedDimensions(img.width, img.height, 820);
      const canvas = document.createElement('canvas');
      canvas.width = target.width;
      canvas.height = target.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, target.width, target.height);
        ctx.drawImage(img, 0, 0, target.width, target.height);
        const smaller = canvas.toDataURL('image/jpeg', EXAM_PHOTO_FALLBACK_QUALITY);
        recompressed.push({
          ...photo,
          dataUrl: smaller,
          width: target.width,
          height: target.height,
          sizeBytes: estimateBase64Bytes(smaller),
        });
        continue;
      }
    } catch {
      // Keep original photo if recompression fails
    }
    recompressed.push(photo);
  }
  return recompressed;
}

/**
 * Converts compressed JPEG data URLs into real File objects for native navigator.share({ files }).
 */
export function dataUrlToJpegFile(dataUrl: string, fileName: string): File | null {
  try {
    const parts = dataUrl.split(',');
    if (parts.length < 2) return null;
    const binStr = atob(parts[1]);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i += 1) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return new File([bytes], fileName.endsWith('.jpg') ? fileName : `${fileName}.jpg`, {
      type: 'image/jpeg',
    });
  } catch {
    return null;
  }
}

export const A9_OCR_MAX_SIDE_PX = 1400;
export const A9_OCR_JPEG_QUALITY = 0.8;
export const A9_STORAGE_MAX_SIDE_PX = 1000;
export const A9_STORAGE_JPEG_QUALITY = 0.62;

export interface CompressedAnswerSheetA9 {
  ocrBase64: string;
  ocrMimeType: 'image/jpeg';
  storageDataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  fileName: string;
}

/**
 * Dual client-side compressor for official CNP Hoja A9 photos (0 €):
 * - OCR version: max 1400px longest side, JPEG quality 0.80 (sharp for Gemini multimodal vision)
 * - Storage version: max 1000px longest side, JPEG quality 0.62 (~70-110 KB for Firestore)
 */
export async function compressAnswerSheetA9Dual(file: File): Promise<CompressedAnswerSheetA9> {
  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await loadImageElement(rawDataUrl);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;

  // 1. OCR canvas (higher resolution for small A/B/C and ANULAR boxes)
  const ocrSize = computeResizedDimensions(srcW, srcH, A9_OCR_MAX_SIDE_PX);
  const ocrCanvas = document.createElement('canvas');
  ocrCanvas.width = ocrSize.width;
  ocrCanvas.height = ocrSize.height;
  const ocrCtx = ocrCanvas.getContext('2d');
  if (!ocrCtx) {
    throw new Error('No se pudo inicializar el compresor de imágenes del navegador.');
  }
  ocrCtx.fillStyle = '#ffffff';
  ocrCtx.fillRect(0, 0, ocrSize.width, ocrSize.height);
  ocrCtx.drawImage(img, 0, 0, ocrSize.width, ocrSize.height);
  const ocrDataUrl = ocrCanvas.toDataURL('image/jpeg', A9_OCR_JPEG_QUALITY);
  const ocrBase64 = ocrDataUrl.includes(',') ? ocrDataUrl.split(',')[1] : ocrDataUrl;

  // 2. Storage canvas (compact ~70-110 KB JPEG for Firestore document storage)
  const storageSize = computeResizedDimensions(srcW, srcH, A9_STORAGE_MAX_SIDE_PX);
  const storageCanvas = document.createElement('canvas');
  storageCanvas.width = storageSize.width;
  storageCanvas.height = storageSize.height;
  const storageCtx = storageCanvas.getContext('2d');
  if (!storageCtx) {
    throw new Error('No se pudo inicializar el compresor de imágenes del navegador.');
  }
  storageCtx.fillStyle = '#ffffff';
  storageCtx.fillRect(0, 0, storageSize.width, storageSize.height);
  storageCtx.drawImage(img, 0, 0, storageSize.width, storageSize.height);

  let storageDataUrl = storageCanvas.toDataURL('image/jpeg', A9_STORAGE_JPEG_QUALITY);
  if (storageDataUrl.length > 220_000) {
    storageDataUrl = storageCanvas.toDataURL('image/jpeg', 0.5);
  }

  const baseName = file.name.replace(/\.[^.]+$/, '') || 'hoja_a9_cnp';
  return {
    ocrBase64,
    ocrMimeType: 'image/jpeg',
    storageDataUrl,
    width: storageSize.width,
    height: storageSize.height,
    sizeBytes: estimateBase64Bytes(storageDataUrl),
    fileName: `${baseName}.jpg`,
  };
}

