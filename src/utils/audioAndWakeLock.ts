import {
  inferSafeImageMimeType,
  normalizeBase64ImagePayload,
} from './workoutScreenshotParser';

let sharedAudioCtx: AudioContext | null = null;

export function unlockAudio(enabled: boolean): void {
  if (!enabled || typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
  } catch {
    // Ignore audio context restrictions
  }
}

export function playBeep(enabled: boolean, freq = 880, dur = 0.12, vol = 0.18): void {
  if (!enabled || typeof window === 'undefined') return;
  try {
    unlockAudio(enabled);
    if (!sharedAudioCtx) return;
    const osc = sharedAudioCtx.createOscillator();
    const gain = sharedAudioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(vol, sharedAudioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, sharedAudioCtx.currentTime + dur);
    osc.connect(gain);
    gain.connect(sharedAudioCtx.destination);
    osc.start();
    osc.stop(sharedAudioCtx.currentTime + dur);
  } catch {
    // Ignore audio playback errors
  }
}

export function vibratePulse(pattern: number[] = [100, 60, 100]): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore on unsupported iOS Safari
    }
  }
}

export interface WakeLockController {
  release: () => Promise<void>;
}

export async function requestScreenWakeLock(): Promise<WakeLockController | null> {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & {
    wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
  };
  if (!nav.wakeLock) return null;
  try {
    const sentinel = await nav.wakeLock.request('screen');
    return {
      release: async () => {
        try {
          await sentinel.release();
        } catch {
          // Ignore already released sentinel
        }
      },
    };
  } catch {
    return null;
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
    reader.onload = (ev) => {
      const result = ev.target?.result;
      if (typeof result !== 'string' || !result) {
        reject(new Error('No se pudo leer la captura seleccionada.'));
        return;
      }
      resolve(result);
    };
    reader.readAsDataURL(file);
  });
}

const MAX_SAFE_BASE64_CHARS = 2_400_000;

function drawCanvasJpeg(
  source: CanvasImageSource,
  rawWidth: number,
  rawHeight: number,
  maxSide: number,
  quality: number
): { dataUrl: string; base64: string; mimeType: string } | null {
  if (!rawWidth || !rawHeight) return null;

  const encode = (limit: number, q: number) => {
    let w = rawWidth;
    let h = rawHeight;
    if (w > limit || h > limit) {
      if (w >= h) {
        h = Math.max(1, Math.round((h * limit) / w));
        w = limit;
      } else {
        w = Math.max(1, Math.round((w * limit) / h));
        h = limit;
      }
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#090e17';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', q);
    const base64 = normalizeBase64ImagePayload(dataUrl);
    if (!base64) return null;
    return { dataUrl, base64, mimeType: 'image/jpeg' };
  };

  const first = encode(maxSide, quality);
  if (!first) return null;
  if (first.base64.length <= MAX_SAFE_BASE64_CHARS) {
    return first;
  }

  return encode(Math.min(maxSide, 960), Math.min(quality, 0.68)) ?? first;
}

function decodeViaHtmlImage(
  src: string,
  maxSide: number,
  quality: number
): Promise<{ dataUrl: string; base64: string; mimeType: string } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onerror = () => resolve(null);
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        resolve(drawCanvasJpeg(img, w, h, maxSide, quality));
      } catch {
        resolve(null);
      }
    };
    img.src = src;
  });
}

/**
 * Prepares ANY workout screenshot (JPEG, PNG, WebP, HEIC/HEIF, mobile gallery photos)
 * for fast Gemini Vision upload. Compresses to JPEG via Canvas when supported, and falls
 * back safely to the raw image bytes if the browser cannot canvas-decode (e.g. HEIC on desktop/Android).
 */
export async function compressScreenshotFile(
  file: File,
  maxSide = 1200,
  quality = 0.78
): Promise<{ dataUrl: string; base64: string; mimeType: string }> {
  const inferredMime = inferSafeImageMimeType(file.name, file.type);

  // Fast path 1: createImageBitmap (handles EXIF orientation on modern iOS/Android)
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      try {
        const compressed = drawCanvasJpeg(bitmap, bitmap.width, bitmap.height, maxSide, quality);
        if (compressed) {
          return compressed;
        }
      } finally {
        bitmap.close?.();
      }
    } catch {
      // Fall through to HTML Image / FileReader path
    }
  }

  // Fast path 2: HTML Image from Object URL (low memory on mobile Safari)
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const objUrl = URL.createObjectURL(file);
    try {
      const compressed = await decodeViaHtmlImage(objUrl, maxSide, quality);
      if (compressed) {
        return compressed;
      }
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  }

  // Path 3: FileReader DataURL -> try Canvas compression, otherwise send raw base64 directly to Gemini Vision
  const rawDataUrl = await readFileAsDataUrl(file);
  const compressed = await decodeViaHtmlImage(rawDataUrl, maxSide, quality);
  if (compressed) {
    return compressed;
  }

  const rawBase64 = normalizeBase64ImagePayload(rawDataUrl);
  if (!rawBase64) {
    throw new Error('La captura seleccionada está vacía o dañada.');
  }

  return {
    dataUrl: rawDataUrl.startsWith('data:')
      ? rawDataUrl
      : `data:${inferredMime};base64,${rawBase64}`,
    base64: rawBase64,
    mimeType: inferredMime,
  };
}
