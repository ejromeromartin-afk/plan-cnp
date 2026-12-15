import type { BodyStatus } from '../types/training';
import type { WorkoutFitnessCardInput } from './workoutFitnessCard';
import { renderAppleFitnessWorkoutCard } from './raulWorkoutFitnessRenderer';

export interface RaulMetricBox {
  label: string;
  value: string;
  sub?: string;
  tone?: 'sky' | 'emerald' | 'amber' | 'rose' | 'slate';
}

export interface RaulBarItem {
  label: string;
  value: number;
  max: number;
  valueLabel: string;
  tone?: 'sky' | 'emerald' | 'amber' | 'rose';
}

export interface RaulLineChartPoint {
  label: string;
  value: number;
}

export interface RaulLineChartConfig {
  title: string;
  subtitle?: string;
  points: RaulLineChartPoint[];
  targetValue?: number;
  targetLabel?: string;
  unit: string;
  accent?: 'sky' | 'emerald' | 'amber';
}

export interface RaulReportCardData {
  kind:
    | 'workout'
    | 'study'
    | 'topic_read'
    | 'psicos'
    | 'weight'
    | 'daily_summary'
    | 'weekly_summary'
    | 'monthly_summary';
  badge: string;
  title: string;
  subtitle: string;
  dateLabel: string;
  athleteName: string;
  accent: 'sky' | 'emerald' | 'amber' | 'rose';
  headlineValue?: string;
  headlineLabel?: string;
  statusTag?: {
    text: string;
    tone: 'emerald' | 'amber' | 'rose' | 'sky';
  };
  metrics: RaulMetricBox[];
  bars?: RaulBarItem[];
  lineChart?: RaulLineChartConfig;
  joints?: {
    shoulder: BodyStatus;
    lumbar: BodyStatus;
    rpe?: number;
  };
  footerNote?: string;
  fileName: string;
  /** When present on workout cards, renders the vertical Apple Fitness-style dark summary PNG */
  workoutFitness?: WorkoutFitnessCardInput;
}

export interface RenderedRaulCard {
  dataUrl: string;
  blob: Blob;
  file: File;
}

const TONE_HEX: Record<'sky' | 'emerald' | 'amber' | 'rose' | 'slate', string> = {
  sky: '#38bdf8',
  emerald: '#34d399',
  amber: '#fbbf24',
  rose: '#fb7185',
  slate: '#94a3b8',
};

const TONE_BG: Record<'sky' | 'emerald' | 'amber' | 'rose' | 'slate', string> = {
  sky: 'rgba(56, 189, 248, 0.14)',
  emerald: 'rgba(52, 211, 153, 0.15)',
  amber: 'rgba(251, 191, 36, 0.16)',
  rose: 'rgba(251, 113, 133, 0.16)',
  slate: 'rgba(148, 163, 184, 0.14)',
};

function statusTone(s: BodyStatus): 'emerald' | 'amber' | 'rose' {
  if (s === 'pain') return 'rose';
  if (s === 'caution') return 'amber';
  return 'emerald';
}

function statusText(s: BodyStatus): string {
  if (s === 'pain') return 'DOLOR';
  if (s === 'caution') return 'MOLESTIA';
  return 'OK';
}

function drawRoundedRect(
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

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 3 && ctx.measureText(`${cut}…`).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut}…`;
}

function drawLineChartPanel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  cfg: RaulLineChartConfig
) {
  drawRoundedRect(ctx, x, y, w, h, 18);
  ctx.fillStyle = '#090e17';
  ctx.fill();
  ctx.strokeStyle = '#223047';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const accentHex = TONE_HEX[cfg.accent || 'emerald'];

  // Panel header
  ctx.font = '700 15px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#e2e8f0';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(truncateText(ctx, cfg.title, w * 0.6), x + 20, y + 24);

  if (cfg.subtitle) {
    ctx.textAlign = 'right';
    ctx.font = '700 14px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = accentHex;
    ctx.fillText(truncateText(ctx, cfg.subtitle, w * 0.36), x + w - 20, y + 24);
    ctx.textAlign = 'left';
  }

  const pts = cfg.points;
  if (pts.length === 0) return;

  const plotL = x + 66;
  const plotR = x + w - 26;
  const plotT = y + 50;
  const plotB = y + h - 34;
  const plotW = Math.max(40, plotR - plotL);
  const plotH = Math.max(40, plotB - plotT);

  const allVals = pts.map((p) => p.value);
  if (typeof cfg.targetValue === 'number') allVals.push(cfg.targetValue);
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const pad = Math.max(0.8, (rawMax - rawMin) * 0.18);
  const minV = rawMin - pad;
  const maxV = rawMax + pad;
  const span = Math.max(1, maxV - minV);

  const toX = (i: number) =>
    pts.length === 1 ? plotL + plotW / 2 : plotL + (i / (pts.length - 1)) * plotW;
  const toY = (v: number) => plotB - ((v - minV) / span) * plotH;

  // Horizontal grid lines (top, mid, bottom)
  ctx.strokeStyle = '#182438';
  ctx.lineWidth = 1;
  [0, 0.5, 1].forEach((frac) => {
    const gy = plotT + frac * plotH;
    const val = maxV - frac * span;
    ctx.beginPath();
    ctx.moveTo(plotL, gy);
    ctx.lineTo(plotR, gy);
    ctx.stroke();

    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'right';
    ctx.fillText(`${val.toFixed(1)}`, plotL - 8, gy);
  });
  ctx.textAlign = 'left';

  // Target dashed line
  if (typeof cfg.targetValue === 'number') {
    const ty = toY(cfg.targetValue);
    ctx.save();
    ctx.setLineDash([7, 5]);
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.72)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(plotL, ty);
    ctx.lineTo(plotR, ty);
    ctx.stroke();
    ctx.restore();

    if (cfg.targetLabel) {
      ctx.font = '700 11px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#34d399';
      ctx.textAlign = 'right';
      ctx.fillText(cfg.targetLabel, plotR - 4, Math.max(plotT + 10, ty - 10));
      ctx.textAlign = 'left';
    }
  }

  const coords = pts.map((p, idx) => ({
    x: toX(idx),
    y: toY(p.value),
    label: p.label,
    value: p.value,
  }));

  // Gradient area fill under polyline
  if (coords.length > 1) {
    const areaGrad = ctx.createLinearGradient(0, plotT, 0, plotB);
    areaGrad.addColorStop(0, cfg.accent === 'amber' ? 'rgba(251, 191, 36, 0.25)' : 'rgba(52, 211, 153, 0.28)');
    areaGrad.addColorStop(1, 'rgba(9, 14, 23, 0.01)');
    ctx.beginPath();
    ctx.moveTo(coords[0].x, plotB);
    coords.forEach((c) => ctx.lineTo(c.x, c.y));
    ctx.lineTo(coords[coords.length - 1].x, plotB);
    ctx.closePath();
    ctx.fillStyle = areaGrad;
    ctx.fill();

    // Polyline stroke
    ctx.beginPath();
    coords.forEach((c, i) => {
      if (i === 0) ctx.moveTo(c.x, c.y);
      else ctx.lineTo(c.x, c.y);
    });
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 3.2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  // Decide which labels to show so dense series stay readable
  const step = coords.length <= 8 ? 1 : Math.ceil(coords.length / 7);

  coords.forEach((c, idx) => {
    const isFirst = idx === 0;
    const isLast = idx === coords.length - 1;
    const showLabel = isFirst || isLast || idx % step === 0;

    // Dot
    ctx.beginPath();
    ctx.arc(c.x, c.y, isLast ? 6.5 : 4.5, 0, Math.PI * 2);
    ctx.fillStyle = isLast ? '#ffffff' : accentHex;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = isLast ? accentHex : '#090e17';
    ctx.stroke();

    if (showLabel) {
      // Value label above dot
      ctx.font = `${isLast ? '800' : '700'} 12px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.fillStyle = isLast ? '#ffffff' : '#cbd5e1';
      ctx.textAlign = 'center';
      const labelY = c.y - 14 < plotT + 4 ? c.y + 16 : c.y - 14;
      ctx.fillText(`${c.value.toFixed(1)}`, c.x, labelY);

      // Date label on X axis
      ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = isLast ? accentHex : '#94a3b8';
      ctx.fillText(c.label, c.x, plotB + 17);
    }
  });
  ctx.textAlign = 'left';
}

export async function renderRaulReportCard(
  data: RaulReportCardData
): Promise<RenderedRaulCard | null> {
  if (typeof document === 'undefined') return null;
  if (data.workoutFitness) {
    return renderAppleFitnessWorkoutCard(data.workoutFitness, data.fileName);
  }
  const width = 1080;
  const hasLineChart = Boolean(data.lineChart && data.lineChart.points.length > 0);
  const height = hasLineChart ? 760 : 680;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const accentHex = TONE_HEX[data.accent];

  // Background gradient
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#070c16');
  bg.addColorStop(0.55, '#0c1424');
  bg.addColorStop(1, '#08101e');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Subtle top accent glow bar
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, width, 8);

  // Subtle outer frame
  drawRoundedRect(ctx, 28, 28, width - 56, height - 56, 26);
  ctx.fillStyle = '#0f1728';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#1f2e48';
  ctx.stroke();

  // Header row: Brand + Badge + Date
  ctx.font = '700 17px system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
  const badgeText = data.badge.toUpperCase();
  const badgeW = Math.min(360, Math.max(190, Math.ceil(ctx.measureText(badgeText).width + 34)));
  drawRoundedRect(ctx, 56, 54, badgeW, 38, 10);
  ctx.fillStyle = TONE_BG[data.accent];
  ctx.fill();
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = accentHex;
  ctx.textBaseline = 'middle';
  ctx.fillText(truncateText(ctx, badgeText, badgeW - 28), 72, 74);

  // Right header: Athlete + Date
  ctx.textAlign = 'right';
  ctx.font = '600 17px system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(`PLAN CNP · ${data.athleteName} · ${data.dateLabel}`, width - 58, 74);
  ctx.textAlign = 'left';

  // Title & subtitle
  ctx.font = '800 36px system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillStyle = '#f8fafc';
  const titleMaxW = data.headlineValue ? 680 : width - 120;
  ctx.fillText(truncateText(ctx, data.title, titleMaxW), 56, 134);

  ctx.font = '500 20px system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(truncateText(ctx, data.subtitle, titleMaxW), 56, 174);

  // Optional right headline KPI box
  if (data.headlineValue) {
    const boxX = width - 296;
    const boxY = 104;
    const boxW = 240;
    const boxH = 98;
    drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 18);
    ctx.fillStyle = '#090e17';
    ctx.fill();
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.font = '800 40px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = accentHex;
    ctx.fillText(data.headlineValue, boxX + boxW / 2, boxY + 42);

    if (data.headlineLabel) {
      ctx.font = '600 15px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(truncateText(ctx, data.headlineLabel, boxW - 20), boxX + boxW / 2, boxY + 78);
    }
    ctx.textAlign = 'left';
  }

  // Optional status tag pill next to subtitle
  if (data.statusTag) {
    const tagTone = data.statusTag.tone;
    ctx.font = '700 15px system-ui, -apple-system, sans-serif';
    const tw = Math.min(320, ctx.measureText(data.statusTag.text).width + 28);
    drawRoundedRect(ctx, 56, 198, tw, 32, 9);
    ctx.fillStyle = TONE_BG[tagTone];
    ctx.fill();
    ctx.strokeStyle = TONE_HEX[tagTone];
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = TONE_HEX[tagTone];
    ctx.fillText(data.statusTag.text, 70, 215);
  }

  // Metrics Grid (up to 4 cards)
  const metricsTop = data.statusTag ? 248 : 216;
  const metrics = data.metrics.slice(0, 4);
  if (metrics.length > 0) {
    const gap = 18;
    const totalW = width - 112;
    const cardW = (totalW - gap * (metrics.length - 1)) / metrics.length;
    const cardH = 112;

    metrics.forEach((m, idx) => {
      const cx = 56 + idx * (cardW + gap);
      drawRoundedRect(ctx, cx, metricsTop, cardW, cardH, 16);
      ctx.fillStyle = '#090e17';
      ctx.fill();
      ctx.strokeStyle = '#223047';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.font = '700 14px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(truncateText(ctx, m.label.toUpperCase(), cardW - 28), cx + 16, metricsTop + 26);

      ctx.font = '800 30px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = TONE_HEX[m.tone || 'sky'];
      ctx.fillText(truncateText(ctx, m.value, cardW - 28), cx + 16, metricsTop + 64);

      if (m.sub) {
        ctx.font = '500 14px system-ui, -apple-system, sans-serif';
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText(truncateText(ctx, m.sub, cardW - 28), cx + 16, metricsTop + 94);
      }
    });
  }

  let cursorY = metricsTop + 132;

  // Optional Chronological Line/Area Chart (e.g. ALL weigh-ins evolution!)
  if (data.lineChart && data.lineChart.points.length > 0) {
    const barsCount = data.bars?.length || 0;
    const chartH = barsCount > 0 ? 225 : 290;
    drawLineChartPanel(ctx, 56, cursorY, width - 112, chartH, data.lineChart);
    cursorY += chartH + 16;
  }

  // Visual Chart Bars section
  const bars = data.bars?.slice(0, hasLineChart ? 2 : 4) || [];
  if (bars.length > 0) {
    const panelH = Math.max(92, bars.length * 36 + 26);
    drawRoundedRect(ctx, 56, cursorY, width - 112, panelH, 18);
    ctx.fillStyle = '#090e17';
    ctx.fill();
    ctx.strokeStyle = '#223047';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    bars.forEach((b, i) => {
      const rowY = cursorY + 24 + i * 34;
      const pct = b.max > 0 ? Math.max(0.03, Math.min(1, b.value / b.max)) : 0;
      const tone = TONE_HEX[b.tone || 'sky'];

      ctx.font = '600 15px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(truncateText(ctx, b.label, 220), 76, rowY + 8);

      const barX = 308;
      const barW = 540;
      const barH = 14;
      drawRoundedRect(ctx, barX, rowY + 1, barW, barH, 7);
      ctx.fillStyle = '#182438';
      ctx.fill();

      drawRoundedRect(ctx, barX, rowY + 1, Math.max(14, Math.round(barW * pct)), barH, 7);
      ctx.fillStyle = tone;
      ctx.fill();

      ctx.textAlign = 'right';
      ctx.font = '700 15px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = tone;
      ctx.fillText(b.valueLabel, width - 76, rowY + 8);
      ctx.textAlign = 'left';
    });

    cursorY += panelH + 16;
  }

  // Joint Health Strip (Hombro + Lumbar + RPE) when provided
  if (data.joints) {
    const jointY = Math.min(cursorY, height - 146);
    const items: Array<{ label: string; value: string; tone: 'emerald' | 'amber' | 'rose' | 'sky' }> = [
      {
        label: 'HOMBRO',
        value: statusText(data.joints.shoulder),
        tone: statusTone(data.joints.shoulder),
      },
      {
        label: 'ZONA LUMBAR',
        value: statusText(data.joints.lumbar),
        tone: statusTone(data.joints.lumbar),
      },
    ];
    if (typeof data.joints.rpe === 'number') {
      items.push({
        label: 'ESFUERZO RPE',
        value: `${data.joints.rpe}/10`,
        tone: data.joints.rpe >= 9 ? 'amber' : 'sky',
      });
    }

    const gap = 16;
    const totalW = width - 112;
    const pillW = (totalW - gap * (items.length - 1)) / items.length;
    items.forEach((it, idx) => {
      const px = 56 + idx * (pillW + gap);
      drawRoundedRect(ctx, px, jointY, pillW, 56, 14);
      ctx.fillStyle = TONE_BG[it.tone];
      ctx.fill();
      ctx.strokeStyle = TONE_HEX[it.tone];
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.font = '700 13px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(it.label, px + 18, jointY + 28);

      ctx.textAlign = 'right';
      ctx.font = '800 18px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = TONE_HEX[it.tone];
      ctx.fillText(it.value, px + pillW - 18, jointY + 28);
      ctx.textAlign = 'left';
    });
  }

  // Footer strip
  ctx.font = '500 15px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#64748b';
  const footer =
    data.footerNote || 'Reporte generado desde Plan CNP · Policía Nacional Escala Básica';
  ctx.fillText(truncateText(ctx, footer, width - 130), 56, height - 54);

  const dataUrl = canvas.toDataURL('image/png');
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png')
  );
  if (!blob) return null;

  const safeName = data.fileName.endsWith('.png') ? data.fileName : `${data.fileName}.png`;
  const file = new File([blob], safeName, { type: 'image/png' });
  return { dataUrl, blob, file };
}
