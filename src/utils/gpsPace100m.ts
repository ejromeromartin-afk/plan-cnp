import { formatPaceSpoken, type PaceTrend } from './voiceCoach';

export type PaceZoneStatus = 'above' | 'on_target' | 'below';

export interface TargetPaceBand {
  minSecPerKm: number; // faster bound (lower sec/km)
  maxSecPerKm: number; // slower bound (higher sec/km)
}

export interface Gps100mSplitEntry {
  markNumber: number; // 1 = 100m, 2 = 200m, ...
  metersMark: number; // 100, 200, 300...
  splitSec: number; // seconds for this 100m segment (1 decimal)
  paceSecPerKm: number; // equivalent sec/km for this 100m segment
  cumulativeSec: number;
  status: PaceZoneStatus;
  deltaSecPerKm: number; // positive = faster than min; negative = slower than max; 0 = in zone
  badgeLabel: string;
  spokenText: string;
  trend: PaceTrend;
}

export interface GpsTargetPreset {
  id: string;
  label: string;
  shortLabel: string;
  band: TargetPaceBand;
}

export const GPS_TARGET_PRESETS: GpsTargetPreset[] = [
  {
    id: 'test_1000m',
    label: "Test 1.000 m (3'20\"/km)",
    shortLabel: "1.000 m · 3'20\"",
    band: { minSecPerKm: 197, maxSecPerKm: 203 },
  },
  {
    id: 'series_400m',
    label: "Series rápidas (4'10\"–4'20\"/km)",
    shortLabel: "Series · 4'15\"",
    band: { minSecPerKm: 250, maxSecPerKm: 260 },
  },
  {
    id: 'tempo',
    label: "Ritmo controlado (4'40\"–4'50\"/km)",
    shortLabel: "Tempo · 4'45\"",
    band: { minSecPerKm: 280, maxSecPerKm: 290 },
  },
  {
    id: 'rodaje',
    label: "Rodaje aeróbico (5'15\"–5'35\"/km)",
    shortLabel: "Rodaje · 5'25\"",
    band: { minSecPerKm: 315, maxSecPerKm: 335 },
  },
];

export function formatSecPerKmShort(secPerKm: number): string {
  const safe = Math.max(60, Math.round(secPerKm));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}'${String(secs).padStart(2, '0')}"`;
}

export function formatTargetPaceBandLabel(band: TargetPaceBand): string {
  const minS = Math.round(band.minSecPerKm);
  const maxS = Math.round(band.maxSecPerKm);
  if (Math.abs(maxS - minS) <= 6) {
    const mid = Math.round((minS + maxS) / 2);
    return `${formatSecPerKmShort(mid)}/km`;
  }
  return `${formatSecPerKmShort(minS)}–${formatSecPerKmShort(maxS)}/km`;
}

/**
 * Parses a plan target pace label (e.g. "4'10\"–4'22\"/km", "5:15-5:30/km", "< 3'20\"/km")
 * into a strict sec/km [minSecPerKm, maxSecPerKm] zone.
 */
export function parseTargetPaceBandSecPerKm(
  label?: string | null,
  fallback: TargetPaceBand = { minSecPerKm: 290, maxSecPerKm: 315 }
): TargetPaceBand {
  if (!label || !label.trim()) return fallback;
  const matches = Array.from(
    label.matchAll(/(\d{1,2})\s*['’:]\s*(\d{2})/g)
  ).map((m) => Number(m[1]) * 60 + Number(m[2]));

  const valid = matches.filter((sec) => sec >= 120 && sec <= 720);
  if (valid.length >= 2) {
    const lo = Math.min(valid[0], valid[1]);
    const hi = Math.max(valid[0], valid[1]);
    return { minSecPerKm: lo, maxSecPerKm: hi };
  }
  if (valid.length === 1) {
    const center = valid[0];
    return {
      minSecPerKm: Math.max(120, center - 3),
      maxSecPerKm: Math.min(720, center + 3),
    };
  }
  return fallback;
}

/**
 * Converts a series target (e.g. 100-105s for 400m) into an equivalent sec/km band.
 */
export function buildSeriesTargetPaceBand(
  targetMinSec: number,
  targetMaxSec: number,
  intervalDistM: number
): TargetPaceBand {
  const safeDistM = Math.max(50, intervalDistM);
  const minSecPerKm = Math.max(120, Math.round((targetMinSec / safeDistM) * 1000));
  const maxSecPerKm = Math.max(
    minSecPerKm + 2,
    Math.round((targetMaxSec / safeDistM) * 1000)
  );
  return { minSecPerKm, maxSecPerKm };
}

/**
 * Shifts both bounds of a target pace band by deltaSec (e.g. -5s faster or +5s slower).
 */
export function shiftTargetPaceBand(
  band: TargetPaceBand,
  deltaSec: number
): TargetPaceBand {
  const minSecPerKm = Math.max(150, Math.min(600, band.minSecPerKm + deltaSec));
  const spread = Math.max(4, band.maxSecPerKm - band.minSecPerKm);
  const maxSecPerKm = Math.max(minSecPerKm + 4, Math.min(660, minSecPerKm + spread));
  return { minSecPerKm, maxSecPerKm };
}

/**
 * Filters noisy mobile GPS jumps before adding to cumulative distance.
 * Rejects poor accuracy (> 35m), micro-jitter (< 3m), and impossible teleports (> 9.8 m/s).
 */
export function acceptGpsPositionDelta(params: {
  accuracyM: number;
  deltaMeters: number;
  deltaSec: number;
}): boolean {
  const { accuracyM, deltaMeters, deltaSec } = params;
  if (!Number.isFinite(accuracyM) || accuracyM > 35) return false;
  if (!Number.isFinite(deltaMeters) || deltaMeters < 3 || deltaMeters > 180) return false;
  if (deltaSec > 0.25) {
    const speedMs = deltaMeters / deltaSec;
    if (speedMs > 9.8) return false; // ~1'42"/km world-record sprint ceiling
  }
  return true;
}

/**
 * Compares any pace (sec/km) against a target band.
 * - 'above' = faster than target ("por encima del ritmo objetivo")
 * - 'on_target' = inside target band ("en objetivo")
 * - 'below' = slower than target ("por debajo del ritmo objetivo")
 */
export function evaluatePaceZone(
  paceSecPerKm: number,
  target: TargetPaceBand
): {
  status: PaceZoneStatus;
  deltaSecPerKm: number;
  badgeLabel: string;
  trend: PaceTrend;
} {
  const safePace = Math.max(120, Math.min(900, Math.round(paceSecPerKm)));
  if (safePace < target.minSecPerKm) {
    const fasterBy = target.minSecPerKm - safePace;
    return {
      status: 'above',
      deltaSecPerKm: fasterBy,
      badgeLabel: `Por encima · +${fasterBy}"/km`,
      trend: 'faster',
    };
  }
  if (safePace > target.maxSecPerKm) {
    const slowerBy = safePace - target.maxSecPerKm;
    return {
      status: 'below',
      deltaSecPerKm: -slowerBy,
      badgeLabel: `Por debajo · -${slowerBy}"/km`,
      trend: 'slower',
    };
  }
  return {
    status: 'on_target',
    deltaSecPerKm: 0,
    badgeLabel: 'En objetivo',
    trend: 'steady',
  };
}

/**
 * Evaluates a completed 100 m mark and produces a crisp Spanish voice announcement
 * stating meters covered, equivalent pace/km, and whether the runner is above,
 * on target, or below the target pace.
 */
export function evaluate100mSplit(params: {
  markNumber: number; // 1 for 100m, 2 for 200m, ...
  deltaMeters: number;
  deltaSec: number;
  cumulativeSec: number;
  target: TargetPaceBand;
  seriesLabel?: string;
}): Gps100mSplitEntry {
  const { markNumber, deltaMeters, deltaSec, cumulativeSec, target, seriesLabel } = params;
  const metersMark = markNumber * 100;
  const safeDist = Math.max(30, deltaMeters);
  const safeSec = Math.max(5, deltaSec);
  const paceSecPerKm = Math.max(
    120,
    Math.min(900, Math.round((safeSec / safeDist) * 1000))
  );
  const split100mSec = Number(((safeSec / safeDist) * 100).toFixed(1));
  const zone = evaluatePaceZone(paceSecPerKm, target);

  const distSpoken =
    metersMark % 1000 === 0
      ? `${metersMark / 1000 === 1 ? 'Un kilómetro' : `${metersMark / 1000} kilómetros`}`
      : `${metersMark} metros`;
  const paceSpoken = formatPaceSpoken(paceSecPerKm);

  let verdictSpoken = 'Vas en objetivo, mantén este ritmo.';
  if (zone.status === 'above') {
    const s = Math.abs(zone.deltaSecPerKm);
    verdictSpoken = `Vas por encima del objetivo, ${s} ${s === 1 ? 'segundo' : 'segundos'} más rápido, regula un poco.`;
  } else if (zone.status === 'below') {
    const s = Math.abs(zone.deltaSecPerKm);
    verdictSpoken = `Vas por debajo del objetivo, ${s} ${s === 1 ? 'segundo' : 'segundos'} más lento, aprieta un punto.`;
  }

  const prefix = seriesLabel ? `${seriesLabel}, ${distSpoken}` : distSpoken;
  const spokenText = `${prefix}. Ritmo ${paceSpoken}. ${verdictSpoken}`;

  return {
    markNumber,
    metersMark,
    splitSec: split100mSec,
    paceSecPerKm,
    cumulativeSec: Math.round(cumulativeSec),
    status: zone.status,
    deltaSecPerKm: zone.deltaSecPerKm,
    badgeLabel: zone.badgeLabel,
    spokenText,
    trend: zone.trend,
  };
}
