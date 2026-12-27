export type IntervalTimerPhase = 'idle' | 'running' | 'rest' | 'done';

export interface ActiveSeriesTimerStorage {
  version: 1;
  dayKey: string;
  phase: 'running' | 'rest';
  repIdx: number;
  totalReps: number;
  intervalDistM: number;
  targetMinSec: number;
  targetMaxSec: number;
  targetRestSec: number;
  splitsSec: number[];
  phaseStartedAtMs: number;
  restEndsAtMs: number | null;
  savedAtMs: number;
}

export const ACTIVE_SERIES_TIMER_STORAGE_KEY = 'plan_cnp_active_series_timer_v1';
const MAX_RESTORE_AGE_MS = 3 * 60 * 60 * 1000; // 3 hours

export function formatTimerMMSS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Pure wall-clock calculation for the series interval stopwatch.
 * Immune to browser background throttling when the mobile screen is locked.
 */
export function computeIntervalClockState(params: {
  phase: IntervalTimerPhase;
  phaseStartedAtMs: number | null;
  restEndsAtMs: number | null;
  nowMs: number;
  fallbackElapsedSec: number;
  fallbackRestLeftSec: number;
}): {
  elapsedSec: number;
  restLeftSec: number;
  restFinished: boolean;
} {
  const {
    phase,
    phaseStartedAtMs,
    restEndsAtMs,
    nowMs,
    fallbackElapsedSec,
    fallbackRestLeftSec,
  } = params;

  if (phase === 'running') {
    const elapsedSec =
      phaseStartedAtMs !== null
        ? Math.max(0, Math.floor((nowMs - phaseStartedAtMs) / 1000))
        : Math.max(0, Math.floor(fallbackElapsedSec));
    return {
      elapsedSec,
      restLeftSec: Math.max(0, Math.floor(fallbackRestLeftSec)),
      restFinished: false,
    };
  }

  if (phase === 'rest') {
    if (restEndsAtMs !== null) {
      const remainingMs = restEndsAtMs - nowMs;
      const restLeftSec = Math.max(0, Math.ceil(remainingMs / 1000));
      return {
        elapsedSec: 0,
        restLeftSec,
        restFinished: remainingMs <= 0,
      };
    }
    const safeRest = Math.max(0, Math.floor(fallbackRestLeftSec));
    return {
      elapsedSec: 0,
      restLeftSec: safeRest,
      restFinished: safeRest <= 0,
    };
  }

  return {
    elapsedSec: Math.max(0, Math.floor(fallbackElapsedSec)),
    restLeftSec: Math.max(0, Math.floor(fallbackRestLeftSec)),
    restFinished: false,
  };
}

export interface LockScreenTimerPayload {
  active: boolean;
  documentTitle: string;
  mediaTitle: string;
  mediaArtist: string;
  mediaAlbum: string;
  notificationTitle: string;
  notificationBody: string;
  notificationTag: string;
  positionState: {
    duration: number;
    playbackRate: number;
    position: number;
  };
}

export interface LockScreenSeriesInput {
  mode: 'series_running' | 'series_rest' | 'strength_rest' | 'strength_work' | 'gps_run';
  secondsValue: number; // elapsed for series_running/gps_run; remaining for countdown modes
  totalSeconds: number; // targetMaxSec or targetRestSec or workTotal
  repNumber?: number;
  totalReps?: number;
  distanceM?: number;
  targetMinSec?: number;
  targetMaxSec?: number;
  label?: string;
  paceLabel?: string;
  zoneLabel?: string;
}

/**
 * Formats live counter metadata for Media Session lock-screen widgets,
 * persistent silent notifications, and document.title.
 * Strictly guarantees 0 <= position <= duration (required by MediaSession.setPositionState).
 */
export function buildLockScreenTimerSnapshot(
  input: LockScreenSeriesInput
): LockScreenTimerPayload {
  const clock = formatTimerMMSS(input.secondsValue);

  if (input.mode === 'gps_run') {
    const distKm = ((input.distanceM ?? 0) / 1000).toFixed(2);
    const paceStr = input.paceLabel || '—/km';
    const zoneStr = input.zoneLabel ? ` · ${input.zoneLabel}` : '';
    const elapsed = Math.max(0, Math.floor(input.secondsValue));
    const safeDuration = Math.max(60, Math.floor(input.totalSeconds || 1800), elapsed + 1);

    return {
      active: true,
      documentTitle: `${distKm} km · ${paceStr} · ${clock} · Plan CNP`,
      mediaTitle: `${distKm} km · ${paceStr}${zoneStr}`,
      mediaArtist: `Tiempo ${clock} · GPS Plan CNP`,
      mediaAlbum: 'Carrera GPS en vivo',
      notificationTitle: `🏃 ${distKm} km · ${paceStr}${zoneStr}`,
      notificationBody: `Tiempo ${clock} · Avisos de ritmo cada 100 m activos`,
      notificationTag: 'plan-cnp-gps-run',
      positionState: {
        duration: safeDuration,
        playbackRate: 1,
        position: Math.min(safeDuration, elapsed),
      },
    };
  }

  if (input.mode === 'series_running') {
    const rep = Math.max(1, input.repNumber ?? 1);
    const total = Math.max(rep, input.totalReps ?? 6);
    const dist = Math.max(1, input.distanceM ?? 400);
    const minStr = formatTimerMMSS(input.targetMinSec ?? 100);
    const maxStr = formatTimerMMSS(input.targetMaxSec ?? 105);
    const elapsed = Math.max(0, Math.floor(input.secondsValue));
    const safeDuration = Math.max(1, Math.floor(input.totalSeconds || 120), elapsed + 1);
    const safePosition = Math.min(safeDuration, elapsed);

    return {
      active: true,
      documentTitle: `${clock} · Serie ${rep}/${total} · Plan CNP`,
      mediaTitle: `${clock} · Serie ${rep}/${total} (${dist} m)`,
      mediaArtist: `Objetivo ${minStr}–${maxStr} · Plan CNP`,
      mediaAlbum: 'Cronómetro de Series',
      notificationTitle: `⏱ ${clock} · Serie ${rep}/${total} (${dist} m)`,
      notificationBody: `Objetivo ${minStr}–${maxStr} · Toca para abrir el cronómetro`,
      notificationTag: 'plan-cnp-series-timer',
      positionState: {
        duration: safeDuration,
        playbackRate: 1,
        position: safePosition,
      },
    };
  }

  if (input.mode === 'series_rest') {
    const nextRep = Math.max(1, input.repNumber ?? 2);
    const total = Math.max(nextRep, input.totalReps ?? 6);
    const remaining = Math.max(0, Math.floor(input.secondsValue));
    const safeDuration = Math.max(1, Math.floor(input.totalSeconds || 90), remaining);
    const safePosition = Math.max(0, Math.min(safeDuration, safeDuration - remaining));

    return {
      active: true,
      documentTitle: `Descanso ${clock} · S${nextRep}/${total} · Plan CNP`,
      mediaTitle: `Descanso ${clock} · Sig. Serie ${nextRep}/${total}`,
      mediaArtist: 'Recuperación activa · Plan CNP',
      mediaAlbum: 'Cronómetro de Series',
      notificationTitle: `⏳ Descanso ${clock} · Siguiente Serie ${nextRep}/${total}`,
      notificationBody: 'Camina suave · Te avisaremos antes de la salida',
      notificationTag: 'plan-cnp-series-timer',
      positionState: {
        duration: safeDuration,
        playbackRate: 1,
        position: safePosition,
      },
    };
  }

  const remaining = Math.max(0, Math.floor(input.secondsValue));
  const safeDuration = Math.max(1, Math.floor(input.totalSeconds || 60), remaining);
  const safePosition = Math.max(0, Math.min(safeDuration, safeDuration - remaining));
  const titleLabel =
    input.mode === 'strength_rest'
      ? `Descanso ${clock}`
      : `${input.label || 'Serie'} · ${clock}`;
  const subtitleLabel =
    input.mode === 'strength_rest'
      ? input.label || 'Prepárate para la siguiente serie'
      : 'Entrenamiento de fuerza · Plan CNP';

  return {
    active: true,
    documentTitle: `${titleLabel} · Plan CNP`,
    mediaTitle: titleLabel,
    mediaArtist: subtitleLabel,
    mediaAlbum: 'Entrenamiento Plan CNP',
    notificationTitle: `⏱ ${titleLabel}`,
    notificationBody: subtitleLabel,
    notificationTag: 'plan-cnp-strength-timer',
    positionState: {
      duration: safeDuration,
      playbackRate: 1,
      position: safePosition,
    },
  };
}

/**
 * Generates a tiny valid PCM 8kHz mono 1-second silent WAV as a base64 data URI.
 * Used with an <audio loop> element to unlock iOS/Android Media Session lock-screen widgets
 * without shipping external media assets or producing audible noise.
 */
export function createSilentWavDataUri(durationSec = 2, sampleRate = 8000): string {
  const safeDur = Math.max(1, Math.min(5, Math.floor(durationSec)));
  const numSamples = sampleRate * safeDur;
  const dataSize = numSamples; // 8-bit unsigned mono PCM (1 byte per sample, 128 = silence)
  const buffer = new Uint8Array(44 + dataSize);
  const view = new DataView(buffer.buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      buffer[offset + i] = str.charCodeAt(i);
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = PCM
  view.setUint16(22, 1, true); // NumChannels = 1
  view.setUint32(24, sampleRate, true); // SampleRate
  view.setUint32(28, sampleRate, true); // ByteRate (8-bit mono)
  view.setUint16(32, 1, true); // BlockAlign
  view.setUint16(34, 8, true); // BitsPerSample = 8
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);
  buffer.fill(128, 44); // 128 = digital silence in 8-bit unsigned PCM

  // Encode to base64 without relying on Node-only Buffer
  let binary = '';
  for (let i = 0; i < buffer.length; i += 1) {
    binary += String.fromCharCode(buffer[i]);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(buffer).toString('base64');

  return `data:audio/wav;base64,${b64}`;
}

export function serializeActiveSeriesSession(
  session: ActiveSeriesTimerStorage
): string {
  return JSON.stringify(session);
}

export function parseActiveSeriesSession(
  raw: string | null,
  expectedDayKey: string,
  nowMs: number
): ActiveSeriesTimerStorage | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ActiveSeriesTimerStorage>;
    if (parsed.version !== 1) return null;
    if (parsed.dayKey !== expectedDayKey) return null;
    if (parsed.phase !== 'running' && parsed.phase !== 'rest') return null;
    if (
      typeof parsed.phaseStartedAtMs !== 'number' ||
      !Number.isFinite(parsed.phaseStartedAtMs)
    ) {
      return null;
    }
    if (
      typeof parsed.savedAtMs !== 'number' ||
      nowMs - parsed.savedAtMs > MAX_RESTORE_AGE_MS ||
      parsed.savedAtMs > nowMs + 60_000
    ) {
      return null;
    }
    return {
      version: 1,
      dayKey: parsed.dayKey,
      phase: parsed.phase,
      repIdx: typeof parsed.repIdx === 'number' && parsed.repIdx >= 0 ? parsed.repIdx : 0,
      totalReps:
        typeof parsed.totalReps === 'number' && parsed.totalReps > 0
          ? parsed.totalReps
          : 6,
      intervalDistM:
        typeof parsed.intervalDistM === 'number' && parsed.intervalDistM > 0
          ? parsed.intervalDistM
          : 400,
      targetMinSec:
        typeof parsed.targetMinSec === 'number' && parsed.targetMinSec > 0
          ? parsed.targetMinSec
          : 100,
      targetMaxSec:
        typeof parsed.targetMaxSec === 'number' && parsed.targetMaxSec > 0
          ? parsed.targetMaxSec
          : 105,
      targetRestSec:
        typeof parsed.targetRestSec === 'number' && parsed.targetRestSec > 0
          ? parsed.targetRestSec
          : 90,
      splitsSec: Array.isArray(parsed.splitsSec)
        ? parsed.splitsSec.filter((n): n is number => typeof n === 'number' && n > 0)
        : [],
      phaseStartedAtMs: parsed.phaseStartedAtMs,
      restEndsAtMs:
        typeof parsed.restEndsAtMs === 'number' && Number.isFinite(parsed.restEndsAtMs)
          ? parsed.restEndsAtMs
          : null,
      savedAtMs: parsed.savedAtMs,
    };
  } catch {
    return null;
  }
}
