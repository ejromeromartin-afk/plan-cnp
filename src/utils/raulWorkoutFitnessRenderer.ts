import type { BodyStatus } from '../types/training';
import {
  buildAppleSplitRows,
  buildTelemetryWaveSeries,
  computeTotalKcal,
  describeEffortRpe,
  extractNoteTelemetry,
  formatAppleDateEs,
  formatAppleHMS,
  formatAppleKm,
  formatApplePace,
  resolveSourceLabel,
  type WorkoutFitnessCardInput,
} from './workoutFitnessCard';

const APPLE_BG = '#000000';
const APPLE_CARD = '#1C1C1E';
const APPLE_DIVIDER = '#2C2C2E';
const APPLE_TEXT = '#FFFFFF';
const APPLE_LABEL = '#E5E5EA';
const APPLE_MUTED = '#8E8E93';
const APPLE_DIM = '#636366';

const COLOR_YELLOW = '#FFD60A';
const COLOR_CYAN = '#38D4FF';
const COLOR_PINK = '#FF2D55';
const COLOR_RED = '#FF3B30';
const COLOR_LIME = '#A4FA20';
const COLOR_MINT = '#4FE3C1';
const COLOR_PURPLE = '#A78BFA';
const COLOR_PURPLE_BG = '#322653';
const COLOR_RING_MOVE = '#FA114F';
const COLOR_RING_EXERCISE = '#92E82A';
const COLOR_RING_STAND = '#00D8FF';

const SANS_FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", system-ui, sans-serif';
const NUM_FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Rounded", ui-sans-serif, system-ui, sans-serif';

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function truncate(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let s = text;
  while (s.length > 3 && ctx.measureText(`${s}…`).width > maxW) {
    s = s.slice(0, -1);
  }
  return `${s}…`;
}

function drawActivityBadge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  modality: WorkoutFitnessCardInput['modality']
) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#1E2A0B';
  ctx.fill();

  ctx.strokeStyle = COLOR_LIME;
  ctx.fillStyle = COLOR_LIME;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (modality === 'run') {
    // Crisp Apple Fitness-inspired runner icon
    ctx.beginPath();
    ctx.arc(cx + 8, cy - 22, 8.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.lineWidth = 7.5;
    // Torso
    ctx.beginPath();
    ctx.moveTo(cx + 4, cy - 9);
    ctx.lineTo(cx - 4, cy + 8);
    ctx.stroke();

    // Front & back arms
    ctx.lineWidth = 6.2;
    ctx.beginPath();
    ctx.moveTo(cx + 3, cy - 6);
    ctx.lineTo(cx + 17, cy - 1);
    ctx.lineTo(cx + 22, cy - 9);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx + 1, cy - 6);
    ctx.lineTo(cx - 14, cy - 3);
    ctx.lineTo(cx - 19, cy + 5);
    ctx.stroke();

    // Striding legs
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(cx - 3, cy + 8);
    ctx.lineTo(cx + 12, cy + 16);
    ctx.lineTo(cx + 7, cy + 31);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx - 4, cy + 8);
    ctx.lineTo(cx - 16, cy + 20);
    ctx.lineTo(cx - 25, cy + 17);
    ctx.stroke();
  } else if (modality === 'strength') {
    // Crisp dumbbell icon
    ctx.translate(cx, cy);
    ctx.rotate(-Math.PI / 6);
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(-22, 0);
    ctx.lineTo(22, 0);
    ctx.stroke();
    roundRect(ctx, -30, -15, 9, 30, 4);
    ctx.fill();
    roundRect(ctx, -20, -10, 6, 20, 3);
    ctx.fill();
    roundRect(ctx, 21, -15, 9, 30, 4);
    ctx.fill();
    roundRect(ctx, 14, -10, 6, 20, 3);
    ctx.fill();
  } else {
    // Crisp swimming / recovery wave icon
    ctx.beginPath();
    ctx.arc(cx + 12, cy - 14, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(cx - 18, cy + 2);
    ctx.quadraticCurveTo(cx - 4, cy - 10, cx + 10, cy + 2);
    ctx.stroke();
    ctx.lineWidth = 5;
    for (const dy of [14, 25]) {
      ctx.beginPath();
      ctx.moveTo(cx - 24, cy + dy);
      ctx.quadraticCurveTo(cx - 12, cy + dy - 6, cx, cy + dy);
      ctx.quadraticCurveTo(cx + 12, cy + dy + 6, cx + 24, cy + dy);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawActivityRings(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  movePct: number,
  exercisePct: number,
  standPct: number
) {
  const rings = [
    { r: 46, color: COLOR_RING_MOVE, track: 'rgba(250, 17, 79, 0.24)', pct: movePct },
    { r: 31, color: COLOR_RING_EXERCISE, track: 'rgba(146, 232, 42, 0.24)', pct: exercisePct },
    { r: 16, color: COLOR_RING_STAND, track: 'rgba(0, 216, 255, 0.24)', pct: standPct },
  ];

  ctx.save();
  ctx.lineWidth = 11.5;
  ctx.lineCap = 'round';
  const start = -Math.PI / 2;

  for (const ring of rings) {
    ctx.beginPath();
    ctx.arc(cx, cy, ring.r, 0, Math.PI * 2);
    ctx.strokeStyle = ring.track;
    ctx.stroke();

    const clamped = Math.max(0.18, Math.min(0.96, ring.pct));
    ctx.beginPath();
    ctx.arc(cx, cy, ring.r, start, start + Math.PI * 2 * clamped);
    ctx.strokeStyle = ring.color;
    ctx.stroke();
  }
  ctx.restore();
}

function drawWatchIcon(ctx: CanvasRenderingContext2D, x: number, y: number, color: string) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.8;
  roundRect(ctx, x + 3, y - 9, 10, 4, 1.5);
  ctx.fill();
  roundRect(ctx, x + 3, y + 7, 10, 4, 1.5);
  ctx.fill();
  roundRect(ctx, x, y - 6, 16, 14, 4);
  ctx.stroke();
  ctx.restore();
}

function drawValueWithUnit(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  valueText: string,
  unitText: string,
  color: string,
  maxWidth: number
) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  ctx.font = `700 40px ${NUM_FONT}`;
  const mainW = ctx.measureText(valueText).width;
  if (!unitText) {
    ctx.fillText(truncate(ctx, valueText, maxWidth), x, y);
    ctx.restore();
    return;
  }

  ctx.font = `700 26px ${NUM_FONT}`;
  const unitW = ctx.measureText(` ${unitText}`).width;

  if (mainW + unitW <= maxWidth) {
    ctx.font = `700 40px ${NUM_FONT}`;
    ctx.fillText(valueText, x, y);
    ctx.font = `700 26px ${NUM_FONT}`;
    ctx.fillText(` ${unitText}`, x + mainW, y);
  } else {
    ctx.font = `700 32px ${NUM_FONT}`;
    ctx.fillText(truncate(ctx, `${valueText} ${unitText}`, maxWidth), x, y);
  }
  ctx.restore();
}

function jointStatusStyle(status: BodyStatus): { text: string; color: string } {
  if (status === 'pain') return { text: 'DOLOR', color: COLOR_RED };
  if (status === 'caution') return { text: 'MOLESTIA', color: COLOR_YELLOW };
  return { text: 'OK', color: COLOR_LIME };
}

function drawEffortBars(ctx: CanvasRenderingContext2D, rightX: number, bottomY: number, activeBars: number) {
  const barW = 10;
  const gap = 5;
  const heights = [14, 22, 31, 40];
  const startX = rightX - (barW * 4 + gap * 3);
  for (let i = 0; i < 4; i++) {
    const h = heights[i];
    roundRect(ctx, startX + i * (barW + gap), bottomY - h, barW, h, 3);
    ctx.fillStyle = i < activeBars ? COLOR_PURPLE : '#34343A';
    ctx.fill();
  }
}

function drawWaveformSubchart(
  ctx: CanvasRenderingContext2D,
  opts: {
    x: number;
    y: number;
    w: number;
    h: number;
    title: string;
    avgLabel: string;
    rangeLabel?: string;
    color: string;
    style: 'bars' | 'dots';
    series: number[];
    endTimeLabel: string;
  }
) {
  const { x, y, w, h, title, avgLabel, rangeLabel, color, style, series, endTimeLabel } = opts;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `600 24px ${SANS_FONT}`;
  ctx.fillStyle = APPLE_TEXT;
  ctx.fillText(title, x, y + 26);
  const titleW = ctx.measureText(title).width;
  ctx.fillStyle = APPLE_MUTED;
  ctx.fillText(' ›', x + titleW + 2, y + 26);

  ctx.font = `500 21px ${NUM_FONT}`;
  ctx.fillStyle = color;
  ctx.fillText(avgLabel, x, y + 56);

  if (rangeLabel) {
    ctx.textAlign = 'right';
    ctx.font = `500 19px ${NUM_FONT}`;
    ctx.fillStyle = APPLE_MUTED;
    ctx.fillText(rangeLabel, x + w, y + 56);
    ctx.textAlign = 'left';
  }

  const plotTop = y + 74;
  const plotBottom = y + h - 30;
  const plotH = Math.max(40, plotBottom - plotTop);

  // Subtle dashed horizontal reference baseline
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, plotBottom + 2);
  ctx.lineTo(x + w, plotBottom + 2);
  ctx.stroke();
  ctx.restore();

  const count = series.length;
  if (style === 'bars') {
    const step = w / count;
    const barW = Math.max(4, Math.min(7, step * 0.56));
    ctx.fillStyle = color;
    for (let i = 0; i < count; i++) {
      const barH = Math.max(6, Math.round(series[i] * plotH));
      const bx = x + i * step + (step - barW) / 2;
      const by = plotBottom - barH;
      roundRect(ctx, bx, by, barW, barH, barW / 2);
      ctx.fill();
    }
  } else {
    const step = w / Math.max(1, count - 1);
    ctx.fillStyle = color;
    for (let i = 0; i < count; i++) {
      const dx = x + i * step;
      const dy = plotBottom - series[i] * plotH;
      ctx.beginPath();
      ctx.arc(dx, dy, 4.3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Axis timestamps (0:00:00 -> duration)
  ctx.font = `500 17px ${NUM_FONT}`;
  ctx.fillStyle = APPLE_DIM;
  ctx.textAlign = 'left';
  ctx.fillText('0:00:00', x, y + h - 6);
  ctx.textAlign = 'right';
  ctx.fillText(endTimeLabel, x + w, y + h - 6);
  ctx.textAlign = 'left';
}

interface MetricCell {
  label: string;
  value: string;
  unit: string;
  color: string;
}

/**
 * Renders a vertical OLED Apple Fitness / Apple Entreno style workout summary PNG
 * matching the user's attached reference for sending directly to Raúl via WhatsApp.
 */
export async function renderAppleFitnessWorkoutCard(
  input: WorkoutFitnessCardInput,
  fileName: string
): Promise<{ dataUrl: string; blob: Blob; file: File } | null> {
  if (typeof document === 'undefined') return null;

  const isRun = input.modality === 'run';
  const isStrength = input.modality === 'strength';
  const noteMeta = extractNoteTelemetry(input.notes);
  const durationSec =
    typeof input.durationSec === 'number' && input.durationSec > 0
      ? Math.round(input.durationSec)
      : Math.max(60, Math.round((input.durationMin || 1) * 60));
  const durationText = formatAppleHMS(durationSec);
  const elapsedText = formatAppleHMS(durationSec + Math.min(240, Math.round(durationSec * 0.05)));
  const activeKcal = Math.max(0, Math.round(input.activeKcal || 0));
  const totalKcal = computeTotalKcal(activeKcal, durationSec);
  const avgHr = Math.max(0, Math.round(input.avgHr || 0));
  const maxHr = Math.max(avgHr, Math.round(input.maxHr || noteMeta.maxHr || (avgHr > 0 ? avgHr + 12 : 0)));
  const minHr = avgHr > 0 ? Math.max(85, avgHr - Math.min(54, Math.round(avgHr * 0.3))) : 0;
  const cadenceSpm = Math.max(0, Math.round(input.cadenceSpm || 0));
  const elevationGainM = Math.max(0, Math.round(input.elevationGainM || noteMeta.elevationGainM || 0));
  const effort = describeEffortRpe(input.effortRpe);
  const sourceLabel = resolveSourceLabel(input.source, input.appSource, input.notes);
  const shoulder = jointStatusStyle(input.shoulderStatus);
  const lumbar = jointStatusStyle(input.lumbarStatus);

  const splitRows = isRun
    ? buildAppleSplitRows({
        splits: input.splits,
        avgPaceSecPerKm: input.avgPaceSecPerKm,
        avgHr,
        cadenceSpm,
      })
    : [];

  const exercisesList = isStrength
    ? (input.exercisesSummary && input.exercisesSummary.length > 0
        ? input.exercisesSummary
        : noteMeta.exercises.length > 0
          ? noteMeta.exercises
          : (input.splits || []).filter(Boolean)
      ).slice(0, 6)
    : [];

  // Build 4 rows × 2 columns of Apple Fitness color-coded metrics
  const metricRows: Array<[MetricCell, MetricCell]> = isRun
    ? [
        [
          { label: 'Duración', value: durationText, unit: '', color: COLOR_YELLOW },
          { label: 'Tiempo transcurrido', value: elapsedText, unit: '', color: COLOR_YELLOW },
        ],
        [
          { label: 'Distancia', value: formatAppleKm(input.distanceKm).replace(' KM', ''), unit: 'KM', color: COLOR_CYAN },
          {
            label: 'Ritmo medio',
            value: input.avgPaceSecPerKm > 0 ? formatApplePace(input.avgPaceSecPerKm).replace(' /KM', '') : '—',
            unit: input.avgPaceSecPerKm > 0 ? '/KM' : '',
            color: COLOR_CYAN,
          },
        ],
        [
          { label: 'Calorías activas', value: `${activeKcal}`, unit: 'CAL', color: COLOR_PINK },
          { label: 'Total de calorías', value: `${totalKcal}`, unit: 'CAL', color: COLOR_PINK },
        ],
        [
          {
            label: 'Frecuencia cardiaca media',
            value: avgHr > 0 ? `${avgHr}` : '—',
            unit: avgHr > 0 ? 'LPM' : '',
            color: COLOR_RED,
          },
          cadenceSpm > 0
            ? { label: 'Cadencia media', value: `${cadenceSpm}`, unit: 'PPM', color: COLOR_MINT }
            : elevationGainM > 0
              ? { label: 'Desnivel', value: `${elevationGainM}`, unit: 'M', color: COLOR_LIME }
              : { label: 'Hombro / Lumbar', value: `${shoulder.text} / ${lumbar.text}`, unit: '', color: shoulder.color },
        ],
      ]
    : isStrength
      ? [
          [
            { label: 'Duración', value: durationText, unit: '', color: COLOR_YELLOW },
            { label: 'Series completadas', value: `${input.totalSets}`, unit: 'SERIES', color: COLOR_CYAN },
          ],
          [
            { label: 'Dominadas limpias', value: `${input.pullupsTotal}`, unit: 'REPS', color: COLOR_LIME },
            {
              label: 'Frecuencia cardiaca media',
              value: avgHr > 0 ? `${avgHr}` : '—',
              unit: avgHr > 0 ? 'LPM' : '',
              color: COLOR_RED,
            },
          ],
          [
            { label: 'Calorías activas', value: `${activeKcal}`, unit: 'CAL', color: COLOR_PINK },
            { label: 'Total de calorías', value: `${totalKcal}`, unit: 'CAL', color: COLOR_PINK },
          ],
          [
            { label: 'Hombro derecho', value: shoulder.text, unit: '', color: shoulder.color },
            { label: 'Zona lumbar', value: lumbar.text, unit: '', color: lumbar.color },
          ],
        ]
      : [
          [
            { label: 'Duración', value: durationText, unit: '', color: COLOR_YELLOW },
            input.distanceKm > 0
              ? { label: 'Distancia', value: formatAppleKm(input.distanceKm).replace(' KM', ''), unit: 'KM', color: COLOR_CYAN }
              : { label: 'Tipo', value: 'Descarga', unit: '', color: COLOR_CYAN },
          ],
          [
            { label: 'Calorías activas', value: `${activeKcal}`, unit: 'CAL', color: COLOR_PINK },
            { label: 'Total de calorías', value: `${totalKcal}`, unit: 'CAL', color: COLOR_PINK },
          ],
          [
            {
              label: 'Frecuencia cardiaca media',
              value: avgHr > 0 ? `${avgHr}` : '—',
              unit: avgHr > 0 ? 'LPM' : '',
              color: COLOR_RED,
            },
            { label: 'Hombro / Lumbar', value: `${shoulder.text} / ${lumbar.text}`, unit: '', color: COLOR_LIME },
          ],
        ];

  // Add extra row for elevation if run has BOTH cadence & elevation
  if (isRun && cadenceSpm > 0 && elevationGainM > 0) {
    metricRows.push([
      { label: 'Desnivel', value: `${elevationGainM}`, unit: 'M', color: COLOR_LIME },
      { label: 'Hombro / Lumbar', value: `${shoulder.text} / ${lumbar.text}`, unit: '', color: shoulder.color },
    ]);
  }

  // Determine which telemetry subcharts to render
  const subcharts: Array<{
    title: string;
    avgLabel: string;
    rangeLabel?: string;
    color: string;
    style: 'bars' | 'dots';
    series: number[];
  }> = [];

  const seed = Math.max(1, Math.round(durationSec / 17) + activeKcal);
  const splitPaces = splitRows.map((r) => r.paceSec).filter((s) => s > 0);

  if (isRun) {
    const minSplit = splitPaces.length >= 2 ? Math.min(...splitPaces) : 0;
    const maxSplit = splitPaces.length >= 2 ? Math.max(...splitPaces) : 0;
    const paceRange =
      minSplit > 0 && maxSplit > 0
        ? `${formatApplePace(maxSplit).replace(' /KM', '')}–${formatApplePace(minSplit)}`
        : undefined;

    subcharts.push({
      title: 'Ritmo',
      avgLabel:
        input.avgPaceSecPerKm > 0
          ? `Promedio: ${formatApplePace(input.avgPaceSecPerKm)}`
          : `Distancia: ${formatAppleKm(input.distanceKm)}`,
      rangeLabel: paceRange,
      color: COLOR_CYAN,
      style: 'bars',
      series: buildTelemetryWaveSeries(62, seed, 'pace', splitPaces),
    });

    if (avgHr > 0) {
      subcharts.push({
        title: 'Frecuencia cardiaca',
        avgLabel: `Promedio: ${avgHr} LPM`,
        rangeLabel: `${minHr}–${maxHr} LPM`,
        color: COLOR_RED,
        style: 'dots',
        series: buildTelemetryWaveSeries(62, seed + 7, 'hr'),
      });
    }

    if (cadenceSpm > 0) {
      subcharts.push({
        title: 'Cadencia',
        avgLabel: `Promedio: ${cadenceSpm} PPM`,
        rangeLabel: `${Math.max(140, cadenceSpm - 10)}–${cadenceSpm + 8} PPM`,
        color: COLOR_LIME,
        style: 'bars',
        series: buildTelemetryWaveSeries(62, seed + 13, 'cadence'),
      });
    }
  } else if (isStrength) {
    subcharts.push({
      title: 'Intensidad por series',
      avgLabel: `${input.totalSets} series · ${input.pullupsTotal} dominadas`,
      rangeLabel: `RPE ${effort.rpe}/10`,
      color: COLOR_CYAN,
      style: 'bars',
      series: buildTelemetryWaveSeries(56, seed, 'strength'),
    });
    if (avgHr > 0) {
      subcharts.push({
        title: 'Frecuencia cardiaca',
        avgLabel: `Promedio: ${avgHr} LPM`,
        rangeLabel: `${minHr}–${maxHr} LPM`,
        color: COLOR_RED,
        style: 'dots',
        series: buildTelemetryWaveSeries(56, seed + 5, 'hr'),
      });
    }
  } else {
    subcharts.push({
      title: 'Ritmo de recuperación',
      avgLabel: `${input.durationMin} min · ~${activeKcal} CAL`,
      rangeLabel: `RPE ${effort.rpe}/10`,
      color: COLOR_MINT,
      style: 'bars',
      series: buildTelemetryWaveSeries(52, seed, 'cadence'),
    });
    if (avgHr > 0) {
      subcharts.push({
        title: 'Frecuencia cardiaca',
        avgLabel: `Promedio: ${avgHr} LPM`,
        rangeLabel: `${minHr}–${maxHr} LPM`,
        color: COLOR_RED,
        style: 'dots',
        series: buildTelemetryWaveSeries(52, seed + 5, 'hr'),
      });
    }
  }

  // Clean concise human notes only (strip metadata already rendered in metrics/charts/exercises)
  const cleanNote = String(input.notes || '')
    .split(/\s*·\s*|\n+/)
    .map((seg) => seg.trim())
    .filter(
      (seg) =>
        seg.length > 0 &&
        !/^App\s*:/i.test(seg) &&
        !/^Desnivel\s*\+?\s*\d+/i.test(seg) &&
        !/^FC\s*m[aá]x\s*:/i.test(seg) &&
        !/^Ejercicios\s*:/i.test(seg)
    )
    .join(' · ')
    .slice(0, 140);

  // Compute exact dynamic height so layout is balanced and never clips
  const width = 1080;
  const padX = 40;
  const cardW = width - padX * 2;
  const headerH = 264;
  const detailsTitleH = 74;
  const metricRowH = 104;
  const effortRowH = 108;
  const detailsCardH = metricRows.length * metricRowH + effortRowH;
  const subchartH = 186;
  const chartsCardH = subcharts.length > 0 ? subcharts.length * subchartH + 28 : 0;
  const splitsSectionH = splitRows.length > 0 ? 58 + 46 + splitRows.length * 52 + 22 : 0;
  const exercisesSectionH =
    splitRows.length === 0 && exercisesList.length > 0 ? 58 + exercisesList.length * 46 + 26 : 0;
  const noteSectionH = cleanNote ? 92 : 0;
  const footerH = 82;

  const height =
    headerH +
    detailsTitleH +
    detailsCardH +
    (chartsCardH > 0 ? 28 + chartsCardH : 0) +
    (splitsSectionH > 0 ? 30 + splitsSectionH : 0) +
    (exercisesSectionH > 0 ? 30 + exercisesSectionH : 0) +
    (noteSectionH > 0 ? 22 + noteSectionH : 0) +
    footerH;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // 1. Pure OLED Black Background
  ctx.fillStyle = APPLE_BG;
  ctx.fillRect(0, 0, width, height);

  // 2. Top Date Header ("lun, 14 dic")
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `600 28px ${SANS_FONT}`;
  ctx.fillStyle = APPLE_TEXT;
  ctx.fillText(formatAppleDateEs(input.date), width / 2, 56);
  ctx.textAlign = 'left';

  // 3. Hero Row: Lime Activity Badge + Title/Meta + Activity Rings + PLAN CNP badge
  drawActivityBadge(ctx, padX + 64, 152, 56, input.modality);

  const heroTextX = padX + 144;
  const heroTextMaxW = 620;
  ctx.font = `700 35px ${SANS_FONT}`;
  ctx.fillStyle = APPLE_TEXT;
  ctx.fillText(truncate(ctx, input.title || 'Entrenamiento', heroTextMaxW), heroTextX, 126);

  ctx.font = `500 22px ${SANS_FONT}`;
  ctx.fillStyle = APPLE_MUTED;
  ctx.fillText(`${durationText} · RPE ${effort.rpe}/10`, heroTextX, 160);

  if (input.location && input.location.trim()) {
    ctx.fillText(truncate(ctx, `➤  ${input.location.trim()}`, heroTextMaxW), heroTextX, 192);
  }

  const deviceY = input.location && input.location.trim() ? 224 : 194;
  drawWatchIcon(ctx, heroTextX, deviceY - 7, APPLE_MUTED);
  ctx.fillStyle = APPLE_MUTED;
  ctx.fillText(truncate(ctx, sourceLabel, heroTextMaxW - 28), heroTextX + 26, deviceY);

  // Top-right Activity Rings + PLAN CNP pill
  const ringsCx = width - padX - 66;
  const ringsCy = 142;
  const movePct = Math.min(0.95, Math.max(0.45, activeKcal / 480));
  const exercisePct = Math.min(0.95, Math.max(0.45, durationSec / 2400));
  const standPct = Math.min(0.92, Math.max(0.55, effort.rpe / 10));
  drawActivityRings(ctx, ringsCx, ringsCy, movePct, exercisePct, standPct);

  const pillW = 148;
  const pillH = 26;
  const pillX = ringsCx - pillW / 2;
  const pillY = 204;
  roundRect(ctx, pillX, pillY, pillW, pillH, 7);
  ctx.fillStyle = '#111C2C';
  ctx.fill();
  ctx.strokeStyle = '#1F334D';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.font = `700 13px ${SANS_FONT}`;
  ctx.fillStyle = '#38BDF8';
  ctx.fillText('PLAN CNP', ringsCx, pillY + 18);
  ctx.textAlign = 'left';

  // 4. Section 1: "Detalles del entreno ›"
  let cursorY = headerH;
  ctx.font = `700 31px ${SANS_FONT}`;
  ctx.fillStyle = APPLE_TEXT;
  const detHeading = 'Detalles del entreno';
  ctx.fillText(detHeading, padX + 4, cursorY + 28);
  const detW = ctx.measureText(detHeading).width;
  ctx.fillStyle = APPLE_MUTED;
  ctx.fillText(' ›', padX + 4 + detW, cursorY + 28);

  ctx.font = `500 22px ${SANS_FONT}`;
  ctx.fillStyle = APPLE_MUTED;
  const subKind = isRun
    ? 'Resumen de carrera'
    : isStrength
      ? 'Resumen de fuerza'
      : 'Resumen de recuperación';
  ctx.fillText(subKind, padX + 4, cursorY + 58);

  cursorY += detailsTitleH;

  // Metrics Card Container
  roundRect(ctx, padX, cursorY, cardW, detailsCardH, 24);
  ctx.fillStyle = APPLE_CARD;
  ctx.fill();

  const col1X = padX + 28;
  const col2X = padX + Math.round(cardW * 0.51);
  const colW = Math.round(cardW * 0.44);

  metricRows.forEach(([leftCell, rightCell], rIdx) => {
    const rowTop = cursorY + rIdx * metricRowH;

    // Left metric
    ctx.font = `500 21px ${SANS_FONT}`;
    ctx.fillStyle = APPLE_LABEL;
    ctx.fillText(truncate(ctx, leftCell.label, colW), col1X, rowTop + 34);
    drawValueWithUnit(ctx, col1X, rowTop + 82, leftCell.value, leftCell.unit, leftCell.color, colW);

    // Right metric
    ctx.font = `500 21px ${SANS_FONT}`;
    ctx.fillStyle = APPLE_LABEL;
    ctx.fillText(truncate(ctx, rightCell.label, colW), col2X, rowTop + 34);
    drawValueWithUnit(ctx, col2X, rowTop + 82, rightCell.value, rightCell.unit, rightCell.color, colW);

    // Hairline horizontal divider
    ctx.strokeStyle = APPLE_DIVIDER;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(padX + 26, rowTop + metricRowH);
    ctx.lineTo(padX + cardW - 26, rowTop + metricRowH);
    ctx.stroke();
  });

  // Bottom Row inside Details Card: Esfuerzo (RPE)
  const effortTop = cursorY + metricRows.length * metricRowH;
  ctx.font = `500 21px ${SANS_FONT}`;
  ctx.fillStyle = APPLE_LABEL;
  ctx.fillText('Esfuerzo', col1X, effortTop + 34);

  // Purple RPE badge circle
  const badgeCx = col1X + 20;
  const badgeCy = effortTop + 72;
  ctx.beginPath();
  ctx.arc(badgeCx, badgeCy, 19, 0, Math.PI * 2);
  ctx.fillStyle = COLOR_PURPLE_BG;
  ctx.fill();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 22px ${NUM_FONT}`;
  ctx.fillStyle = COLOR_PURPLE;
  ctx.fillText(`${effort.rpe}`, badgeCx, badgeCy + 1);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  ctx.font = `700 36px ${SANS_FONT}`;
  ctx.fillStyle = COLOR_PURPLE;
  ctx.fillText(effort.label, col1X + 52, effortTop + 84);

  drawEffortBars(ctx, padX + cardW - 30, effortTop + 86, effort.activeBars);

  cursorY += detailsCardH;

  // 5. Section 2: Telemetry Graphs Card (Ritmo / FC / Cadencia or Fuerza)
  if (chartsCardH > 0) {
    cursorY += 28;
    roundRect(ctx, padX, cursorY, cardW, chartsCardH, 24);
    ctx.fillStyle = APPLE_CARD;
    ctx.fill();

    subcharts.forEach((sc, idx) => {
      const sy = cursorY + 14 + idx * subchartH;
      drawWaveformSubchart(ctx, {
        x: padX + 26,
        y: sy,
        w: cardW - 52,
        h: subchartH - 12,
        title: sc.title,
        avgLabel: sc.avgLabel,
        rangeLabel: sc.rangeLabel,
        color: sc.color,
        style: sc.style,
        series: sc.series,
        endTimeLabel: durationText,
      });

      if (idx < subcharts.length - 1) {
        ctx.strokeStyle = APPLE_DIVIDER;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(padX + 26, sy + subchartH - 4);
        ctx.lineTo(padX + cardW - 26, sy + subchartH - 4);
        ctx.stroke();
      }
    });

    cursorY += chartsCardH;
  }

  // 6. Section 3A: Parciales (1 km) Table (for Runs with splits)
  if (splitRows.length > 0) {
    cursorY += 30;
    ctx.font = `700 31px ${SANS_FONT}`;
    ctx.fillStyle = APPLE_TEXT;
    const spHeading = 'Parciales (1 km)';
    ctx.fillText(spHeading, padX + 4, cursorY + 30);
    const spW = ctx.measureText(spHeading).width;
    ctx.fillStyle = APPLE_MUTED;
    ctx.fillText(' ›', padX + 4 + spW, cursorY + 30);

    const tableTop = cursorY + 52;
    const tableH = 46 + splitRows.length * 52 + 16;
    roundRect(ctx, padX, tableTop, cardW, tableH, 24);
    ctx.fillStyle = APPLE_CARD;
    ctx.fill();

    const cols = {
      km: padX + 28,
      time: padX + 164,
      pace: padX + 372,
      hr: padX + 616,
      extra: padX + 826,
    };

    // Table header
    ctx.font = `600 18px ${SANS_FONT}`;
    ctx.fillStyle = APPLE_MUTED;
    ctx.fillText('KM', cols.km, tableTop + 32);
    ctx.fillText('Tiempo', cols.time, tableTop + 32);
    ctx.fillText('Ritmo', cols.pace, tableTop + 32);
    ctx.fillText('Frec. cardiaca', cols.hr, tableTop + 32);
    ctx.fillText(cadenceSpm > 0 ? 'Cadencia' : 'Estado', cols.extra, tableTop + 32);

    splitRows.forEach((row, idx) => {
      const ry = tableTop + 46 + idx * 52;
      ctx.strokeStyle = APPLE_DIVIDER;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(padX + 26, ry);
      ctx.lineTo(padX + cardW - 26, ry);
      ctx.stroke();

      const textY = ry + 34;
      ctx.font = `600 24px ${NUM_FONT}`;
      ctx.fillStyle = '#AEAEB2';
      ctx.fillText(row.kmLabel, cols.km, textY);

      ctx.fillStyle = COLOR_YELLOW;
      ctx.fillText(row.timeText, cols.time, textY);

      ctx.fillStyle = COLOR_CYAN;
      ctx.fillText(row.paceText, cols.pace, textY);

      ctx.fillStyle = COLOR_RED;
      ctx.fillText(row.hrText, cols.hr, textY);

      ctx.fillStyle = COLOR_LIME;
      ctx.fillText(row.extraText, cols.extra, textY);
    });

    cursorY = tableTop + tableH;
  } else if (exercisesList.length > 0) {
    // 6B: Ejercicios realizados table for Strength workouts
    cursorY += 30;
    ctx.font = `700 31px ${SANS_FONT}`;
    ctx.fillStyle = APPLE_TEXT;
    const exHeading = 'Ejercicios realizados';
    ctx.fillText(exHeading, padX + 4, cursorY + 30);
    const exW = ctx.measureText(exHeading).width;
    ctx.fillStyle = APPLE_MUTED;
    ctx.fillText(' ›', padX + 4 + exW, cursorY + 30);

    const tableTop = cursorY + 52;
    const tableH = exercisesList.length * 46 + 24;
    roundRect(ctx, padX, tableTop, cardW, tableH, 24);
    ctx.fillStyle = APPLE_CARD;
    ctx.fill();

    exercisesList.forEach((ex, idx) => {
      const ry = tableTop + 14 + idx * 46;
      if (idx > 0) {
        ctx.strokeStyle = APPLE_DIVIDER;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(padX + 26, ry - 8);
        ctx.lineTo(padX + cardW - 26, ry - 8);
        ctx.stroke();
      }
      ctx.font = `700 20px ${NUM_FONT}`;
      ctx.fillStyle = COLOR_LIME;
      ctx.fillText(`${idx + 1}.`, padX + 28, ry + 22);

      ctx.font = `500 22px ${SANS_FONT}`;
      ctx.fillStyle = APPLE_TEXT;
      ctx.fillText(truncate(ctx, ex, cardW - 96), padX + 68, ry + 22);
    });

    cursorY = tableTop + tableH;
  }

  // 7. Optional Compact Notes Card
  if (cleanNote) {
    cursorY += 22;
    roundRect(ctx, padX, cursorY, cardW, 74, 20);
    ctx.fillStyle = APPLE_CARD;
    ctx.fill();
    ctx.font = `600 17px ${SANS_FONT}`;
    ctx.fillStyle = APPLE_MUTED;
    ctx.fillText('Notas del entrenamiento', padX + 26, cursorY + 28);
    ctx.font = `500 20px ${SANS_FONT}`;
    ctx.fillStyle = APPLE_LABEL;
    ctx.fillText(truncate(ctx, cleanNote, cardW - 52), padX + 26, cursorY + 56);
    cursorY += 74;
  }

  // 8. Bottom Footer ("Registrado con Plan CNP · Entreno de <Nombre>")
  const footerY = height - 30;
  drawWatchIcon(ctx, padX + 10, footerY - 7, APPLE_MUTED);
  ctx.font = `500 22px ${SANS_FONT}`;
  ctx.fillStyle = APPLE_MUTED;
  const shortAthlete = (input.athleteName || 'Edu').trim().split(/\s+/)[0] || 'Edu';
  ctx.fillText(
    truncate(ctx, `Registrado con ${sourceLabel} · Entreno de ${shortAthlete}`, cardW - 40),
    padX + 36,
    footerY
  );

  const dataUrl = canvas.toDataURL('image/png');
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png')
  );
  if (!blob) return null;

  const safeName = fileName.endsWith('.png') ? fileName : `${fileName}.png`;
  const file = new File([blob], safeName, { type: 'image/png' });
  return { dataUrl, blob, file };
}
