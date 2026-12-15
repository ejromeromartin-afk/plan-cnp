import React, { useMemo, useState } from 'react';
import {
  Brain,
  CalendarDays,
  CheckCircle2,
  Clock,
  Layers,
  Play,
  PlusCircle,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { TEMARIO } from '../data/studyData';
import {
  buildDecayCurveSamples,
  previewHistoricalRetention,
  RETENTION_REVIEW_THRESHOLD,
  type ForgettingCurveDataset,
  type TopicRetentionPoint,
} from '../utils/forgettingCurve';
import { addDaysIso } from '../utils/scheduleMetrics';
import { getTodayISO } from '../utils/trainingMath';

interface StudyForgettingCurveCardProps {
  dataset: ForgettingCurveDataset;
  todayTopicNum: number;
  todayIso?: string;
  onPracticeTopic: (temaNum: number) => void;
  onMarkTopicReviewed: (temaNum: number) => void;
  onRegisterHistoricalTopics?: (params: {
    topicNums: number[];
    studiedDateIso: string;
    reviewsCount: number;
  }) => void;
  onRemoveTopic?: (temaNum: number) => void;
  onResetToZero?: () => void;
}

const STATUS_STYLE: Record<
  TopicRetentionPoint['status'],
  { dotFill: string; textClass: string; label: string }
> = {
  urgente: {
    dotFill: '#fb7185',
    textClass: 'text-rose-400',
    label: 'Repasar hoy',
  },
  pronto: {
    dotFill: '#fbbf24',
    textClass: 'text-amber-300',
    label: 'Repasar pronto',
  },
  fresco: {
    dotFill: '#34d399',
    textClass: 'text-emerald-400',
    label: 'Memoria fresca',
  },
};

const SOURCE_LABEL_ES: Record<TopicRetentionPoint['lastSource'], string> = {
  horario: 'Horario semanal',
  test: 'Test',
  pdf: 'PDF temario',
  manual: 'Repaso manual',
  tema_leido: 'Tema leído',
};

function formatDaysAgoEs(days: number): string {
  if (days < 0.5) return 'Hoy';
  if (days < 1.5) return 'Hace 1 día';
  return `Hace ${Math.round(days)} días`;
}

function formatNextReviewEs(point: TopicRetentionPoint): string {
  if (point.scheduledNextLabel) {
    return `En horario: ${point.scheduledNextLabel}`;
  }
  if (point.retentionPct < RETENTION_REVIEW_THRESHOLD || point.daysUntilThreshold <= 0) {
    return 'Toca repasar ya';
  }
  const d = Math.max(1, Math.ceil(point.daysUntilThreshold));
  return d === 1 ? 'Repasar mañana' : `Repasar en ${d} d`;
}

export const StudyForgettingCurveCard: React.FC<StudyForgettingCurveCardProps> = ({
  dataset,
  todayTopicNum,
  todayIso,
  onPracticeTopic,
  onMarkTopicReviewed,
  onRegisterHistoricalTopics,
  onRemoveTopic,
  onResetToZero,
}) => {
  const resolvedTodayIso = todayIso || getTodayISO();
  const [selectedTema, setSelectedTema] = useState<number | null>(null);
  const [manualTema, setManualTema] = useState<number>(todayTopicNum);
  const [multiMode, setMultiMode] = useState<boolean>(false);
  const [selectedMultiTemas, setSelectedMultiTemas] = useState<number[]>([]);
  const [studiedDateIso, setStudiedDateIso] = useState<string>(resolvedTodayIso);
  const [reviewsCount, setReviewsCount] = useState<number>(1);

  const selectedPoint = useMemo(() => {
    if (dataset.topics.length === 0) return null;
    if (selectedTema !== null) {
      const exact = dataset.topics.find((t) => t.tema === selectedTema);
      if (exact) return exact;
    }
    return dataset.topics[0];
  }, [dataset.topics, selectedTema]);

  const historicalPreview = useMemo(
    () =>
      previewHistoricalRetention({
        studiedDateIso,
        reviewsCount,
        accuracy: 0.85,
      }),
    [studiedDateIso, reviewsCount]
  );

  const quickDatePresets = useMemo(
    () => [
      { label: 'Hoy', iso: resolvedTodayIso },
      { label: 'Ayer', iso: addDaysIso(resolvedTodayIso, -1) },
      { label: 'Hace 3 d', iso: addDaysIso(resolvedTodayIso, -3) },
      { label: 'Hace 7 d', iso: addDaysIso(resolvedTodayIso, -7) },
      { label: 'Hace 14 d', iso: addDaysIso(resolvedTodayIso, -14) },
    ],
    [resolvedTodayIso]
  );

  const toggleMultiTema = (num: number) => {
    setSelectedMultiTemas((prev) =>
      prev.includes(num) ? prev.filter((n) => n !== num) : [...prev, num].sort((a, b) => a - b)
    );
  };

  const handleSubmitHistoricalStudy = () => {
    const targetTopics = multiMode ? selectedMultiTemas : [manualTema];
    if (targetTopics.length === 0) return;

    if (onRegisterHistoricalTopics) {
      onRegisterHistoricalTopics({
        topicNums: targetTopics,
        studiedDateIso: studiedDateIso || resolvedTodayIso,
        reviewsCount,
      });
    } else {
      targetTopics.forEach((n) => onMarkTopicReviewed(n));
    }

    setSelectedTema(targetTopics[0]);
    if (multiMode) {
      setSelectedMultiTemas([]);
    }
  };

  // SVG chart coordinates (responsive 640x210 viewBox)
  const W = 640;
  const H = 216;
  const padL = 46;
  const padR = 18;
  const padT = 28;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxDay = 30;

  const toX = (day: number) => padL + (Math.min(maxDay, Math.max(0, day)) / maxDay) * plotW;
  const toY = (pct: number) => padT + (1 - Math.min(100, Math.max(0, pct)) / 100) * plotH;

  const baselinePolyline = useMemo(
    () =>
      dataset.baselineCurve
        .map((pt) => `${toX(pt.day).toFixed(1)},${toY(pt.retentionPct).toFixed(1)}`)
        .join(' '),
    [dataset.baselineCurve]
  );

  const selectedCurvePolyline = useMemo(() => {
    if (!selectedPoint) return '';
    const samples = buildDecayCurveSamples(selectedPoint.stabilityDays, maxDay);
    return samples
      .map((pt) => `${toX(pt.day).toFixed(1)},${toY(pt.retentionPct).toFixed(1)}`)
      .join(' ');
  }, [selectedPoint]);

  const thresholdY = toY(RETENTION_REVIEW_THRESHOLD);
  const xTicks = [0, 3, 7, 14, 21, 30];
  const yTicks = [100, 70, 40, 10];

  return (
    <section
      aria-label="Curva del olvido y repasos espaciados"
      data-testid="forgetting-curve-card"
      className="rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-5"
    >
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-sky-400 font-bold uppercase tracking-wider">
            <Brain className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Curva del olvido · Repaso espaciado Ebbinghaus</span>
          </div>
          <h2 className="font-display text-2xl font-bold text-white leading-tight">
            Retención por temas leídos o evaluados
          </h2>
          <p className="text-xs text-slate-400">
            Parte de <strong className="text-slate-200">0 / 45</strong> y registra automáticamente solo los temas que <strong className="text-slate-200">marques como leídos</strong> o sobre los que <strong className="text-slate-200">realices tests</strong>.
          </p>
        </div>

        {/* Clean Unboxed KPI Summary + Reset to 0 */}
        <div className="flex flex-wrap items-center gap-4 text-xs shrink-0">
          <div>
            <div className="text-[11px] text-slate-400">Temas activos</div>
            <div data-testid="forgetting-active-count" className="font-mono-num text-lg font-bold text-white">
              {dataset.topics.length}
              <span className="text-xs font-normal text-slate-500"> / 45</span>
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Urgentes</div>
            <div className="font-mono-num text-lg font-bold text-rose-400">
              {dataset.urgentCount}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-400">Retención media</div>
            <div className="font-mono-num text-lg font-bold text-sky-400">
              {dataset.topics.length > 0 ? `${dataset.avgRetentionPct}%` : '—'}
            </div>
          </div>
          {onResetToZero && dataset.topics.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectedTema(null);
                onResetToZero();
              }}
              data-testid="forgetting-reset-btn"
              className="min-h-[34px] px-2.5 rounded-lg bg-[#090e17] border border-[#223047] hover:border-rose-400/60 text-slate-300 hover:text-rose-300 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Poner a 0
            </button>
          )}
        </div>
      </div>

      {/* Interactive SVG Ebbinghaus Curve */}
      <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3 sm:p-4 space-y-2.5">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-48 sm:h-56 block select-none"
          role="img"
          aria-label="Gráfica de la curva del olvido según días sin repasar"
        >
          <defs>
            <linearGradient id="cnp-curve-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Risk zone below 65% */}
          <rect
            x={padL}
            y={toY(65)}
            width={plotW}
            height={toY(0) - toY(65)}
            fill="rgba(244, 63, 94, 0.06)"
          />

          {/* Horizontal grid lines */}
          {yTicks.map((pct) => {
            const y = toY(pct);
            return (
              <g key={pct}>
                <line
                  x1={padL}
                  y1={y}
                  x2={W - padR}
                  y2={y}
                  stroke={pct === RETENTION_REVIEW_THRESHOLD ? '#f59e0b' : '#1e293b'}
                  strokeWidth={pct === RETENTION_REVIEW_THRESHOLD ? '1.3' : '1'}
                  strokeDasharray={pct === RETENTION_REVIEW_THRESHOLD ? '5,4' : undefined}
                />
                <text
                  x={padL - 7}
                  y={y + 3.5}
                  textAnchor="end"
                  fill={pct === RETENTION_REVIEW_THRESHOLD ? '#fbbf24' : '#64748b'}
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                  fontWeight={pct === RETENTION_REVIEW_THRESHOLD ? '700' : '500'}
                >
                  {pct}%
                </text>
              </g>
            );
          })}

          {/* Vertical day grid markers */}
          {xTicks.map((d) => {
            const x = toX(d);
            return (
              <g key={d}>
                <line
                  x1={x}
                  y1={padT}
                  x2={x}
                  y2={H - padB}
                  stroke="#172033"
                  strokeWidth="1"
                />
                <text
                  x={x}
                  y={H - 12}
                  textAnchor="middle"
                  fill="#64748b"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {d === 0 ? 'Hoy' : `${d}d`}
                </text>
              </g>
            );
          })}

          {/* Threshold label */}
          <text
            x={W - padR - 4}
            y={thresholdY - 5}
            textAnchor="end"
            fill="#fbbf24"
            fontSize="9.5"
            fontWeight="700"
          >
            Umbral óptimo de repaso (70%)
          </text>

          {/* Shaded baseline area */}
          <polygon
            points={`${toX(0)},${toY(0)} ${baselinePolyline} ${toX(maxDay)},${toY(0)}`}
            fill="url(#cnp-curve-fill)"
          />

          {/* Baseline average forgetting curve */}
          <polyline
            fill="none"
            stroke="#38bdf8"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={baselinePolyline}
          />

          {/* Selected topic's personalized stability curve */}
          {selectedPoint && selectedCurvePolyline && (
            <polyline
              fill="none"
              stroke={STATUS_STYLE[selectedPoint.status].dotFill}
              strokeWidth="2"
              strokeDasharray="4,3"
              opacity="0.9"
              points={selectedCurvePolyline}
            />
          )}

          {/* Plotted topic markers (with anti-overlap staggering for same-day topics) */}
          {(() => {
            const placed: Array<{ x: number; y: number }> = [];
            return dataset.topics.map((pt) => {
              const cx = toX(pt.daysElapsed);
              const cy = toY(pt.retentionPct);
              const nearbyCount = placed.filter(
                (p) => Math.abs(p.x - cx) < 22 && Math.abs(p.y - cy) < 16
              ).length;
              placed.push({ x: cx, y: cy });

              const labelY =
                nearbyCount % 2 === 1
                  ? cy + 16
                  : cy - 9 - Math.floor(nearbyCount / 2) * 11;
              const labelX =
                nearbyCount >= 2 ? cx + (nearbyCount % 2 === 0 ? 12 : -12) : cx;

              const isSelected = selectedPoint?.tema === pt.tema;
              const style = STATUS_STYLE[pt.status];
              return (
                <g
                  key={pt.tema}
                  role="button"
                  tabIndex={0}
                  aria-label={`Tema ${pt.tema}: ${pt.retentionPct}% retención, ${formatDaysAgoEs(pt.daysElapsed)}`}
                  onClick={() => setSelectedTema(pt.tema)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedTema(pt.tema);
                    }
                  }}
                  style={{ cursor: 'pointer' }}
                >
                  {isSelected && (
                    <circle
                      cx={cx}
                      cy={cy}
                      r="11"
                      fill={style.dotFill}
                      fillOpacity="0.22"
                      stroke={style.dotFill}
                      strokeWidth="1.4"
                    />
                  )}
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isSelected ? '6.5' : '5'}
                    fill={style.dotFill}
                    stroke="#090e17"
                    strokeWidth="1.8"
                  />
                  <text
                    x={labelX}
                    y={labelY}
                    textAnchor="middle"
                    fill={isSelected ? '#ffffff' : '#cbd5e1'}
                    fontSize={isSelected ? '10.5' : '9'}
                    fontFamily="JetBrains Mono, monospace"
                    fontWeight="700"
                  >
                    T{pt.tema}
                  </text>
                </g>
              );
            });
          })()}
        </svg>

        {/* Legend & Selected Topic Inspector */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#1c283d] text-[11px] text-slate-400">
          <div className="flex flex-wrap items-center gap-3">
            <span>Eje X: días desde último repaso</span>
            <span aria-hidden="true">·</span>
            <span className="text-rose-400 font-semibold">&lt;65% Urgente</span>
            <span className="text-amber-300 font-semibold">65–81% Pronto</span>
            <span className="text-emerald-400 font-semibold">≥82% Fresco</span>
          </div>
          {selectedPoint && (
            <div className="flex flex-wrap items-center gap-2 font-mono-num text-slate-200">
              <span>
                <strong className="text-white">T{selectedPoint.tema}</strong> ·{' '}
                <span className={STATUS_STYLE[selectedPoint.status].textClass}>
                  {selectedPoint.retentionPct}%
                </span>{' '}
                · {selectedPoint.touches} repaso(s) · {SOURCE_LABEL_ES[selectedPoint.lastSource]} · Estabilidad {selectedPoint.stabilityDays}d
              </span>
              {onRemoveTopic && (
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedPoint.tema;
                    setSelectedTema(null);
                    onRemoveTopic(target);
                  }}
                  aria-label={`Quitar Tema ${selectedPoint.tema} de la curva`}
                  className="font-sans px-2 py-0.5 rounded-md bg-[#111927] border border-[#223047] hover:border-rose-400/60 text-[10px] font-semibold text-slate-300 hover:text-rose-300 inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                  <span>Quitar</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Quick Manual Topic Logger + Priority Review Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Priority Topics to Review */}
        <div className="lg:col-span-8 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-bold uppercase tracking-wider text-slate-400">
              Cola de repaso por prioridad
            </span>
            {dataset.topics.length > 0 && (
              <span className="text-[11px] text-slate-400">
                Ordenado del más olvidado al más reciente
              </span>
            )}
          </div>

          {dataset.topics.length === 0 ? (
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-4 text-xs text-slate-300 space-y-1.5">
              <p className="font-semibold text-white">
                Curva iniciada a 0 / 45 temas.
              </p>
              <p className="text-slate-400 leading-relaxed">
                Cada vez que marques un tema como leído o termines un test sobre él, entrará automáticamente aquí para avisarte cuándo toca repasarlo.
              </p>
            </div>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {dataset.topics.map((pt) => {
                const st = STATUS_STYLE[pt.status];
                const isSel = selectedPoint?.tema === pt.tema;
                return (
                  <div
                    key={pt.tema}
                    data-testid={`forgetting-topic-row-${pt.tema}`}
                    onClick={() => setSelectedTema(pt.tema)}
                    className={`rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-colors cursor-pointer ${
                      isSel
                        ? 'bg-sky-500/10 border-sky-400/60'
                        : 'bg-[#090e17] border-[#223047] hover:border-slate-500'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono-num font-bold text-white">
                          Tema {pt.tema}
                        </span>
                        <span className="text-slate-500">·</span>
                        <span className={`font-mono-num font-bold ${st.textClass}`}>
                          {pt.retentionPct}% retención
                        </span>
                        <span className="text-slate-500">·</span>
                        <span className="text-[11px] text-slate-400 inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          {formatDaysAgoEs(pt.daysElapsed)} · {SOURCE_LABEL_ES[pt.lastSource]} ·{' '}
                          <span className={pt.scheduledNextLabel ? 'text-sky-300 font-semibold' : ''}>
                            {formatNextReviewEs(pt)}
                          </span>
                        </span>
                      </div>
                      <p className="text-xs text-slate-300 truncate">{pt.titulo}</p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onMarkTopicReviewed(pt.tema);
                        }}
                        title="Marcar tema como repasado hoy para subir su retención al 100%"
                        className="min-h-[34px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] hover:border-emerald-400 text-emerald-300 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="w-3 h-3" aria-hidden="true" />
                        Repasado
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onPracticeTopic(pt.tema);
                        }}
                        className="min-h-[34px] px-3 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Play className="w-3 h-3" aria-hidden="true" />
                        Test
                      </button>
                      {onRemoveTopic && (
                        <button
                          type="button"
                          data-testid={`forgetting-remove-topic-${pt.tema}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (selectedTema === pt.tema) setSelectedTema(null);
                            onRemoveTopic(pt.tema);
                          }}
                          aria-label={`Quitar Tema ${pt.tema} de la curva del olvido`}
                          title="Quitar este tema de la curva del olvido"
                          className="min-h-[34px] min-w-[34px] px-2 rounded-lg bg-[#111927] border border-[#223047] hover:border-rose-400/60 text-slate-400 hover:text-rose-300 inline-flex items-center justify-center cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Historical & Today Topic Study Logger */}
        <div
          data-testid="forgetting-historical-form"
          className="lg:col-span-4 rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-0.5">
              <div className="text-xs font-bold text-white flex items-center gap-1.5">
                <PlusCircle className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                Registrar temas estudiados
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Añade temas estudiados hoy o en días anteriores para que entren en la curva con su desgaste real.
              </p>
            </div>
          </div>

          {/* Single vs Multi-topic Mode Toggle */}
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#111927] border border-[#223047]">
            <button
              type="button"
              onClick={() => setMultiMode(false)}
              className={`min-h-[32px] rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                !multiMode
                  ? 'bg-sky-400 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              1 tema
            </button>
            <button
              type="button"
              onClick={() => setMultiMode(true)}
              className={`min-h-[32px] rounded-lg text-[11px] font-bold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                multiMode
                  ? 'bg-sky-400 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Layers className="w-3 h-3" aria-hidden="true" />
              Varios ({selectedMultiTemas.length})
            </button>
          </div>

          {!multiMode ? (
            <div className="space-y-1">
              <label htmlFor="forgetting-manual-tema" className="block text-[11px] font-semibold text-slate-300">
                Tema
              </label>
              <select
                id="forgetting-manual-tema"
                value={manualTema}
                onChange={(e) => setManualTema(Number(e.target.value))}
                className="w-full min-h-[38px] rounded-xl bg-[#111927] border border-[#223047] px-3 text-xs font-semibold text-white outline-none focus:border-emerald-400 cursor-pointer"
              >
                {TEMARIO.map((t) => (
                  <option key={t.num} value={t.num}>
                    T{t.num} · {t.titulo.slice(0, 34)}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-300">
                  Elige temas ({selectedMultiTemas.length} seleccionados)
                </span>
                {selectedMultiTemas.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedMultiTemas([])}
                    className="text-rose-300 hover:text-rose-200 font-semibold cursor-pointer"
                  >
                    Limpiar
                  </button>
                )}
              </div>
              <div className="grid grid-cols-5 sm:grid-cols-9 lg:grid-cols-5 gap-1 max-h-36 overflow-y-auto pr-1">
                {TEMARIO.map((t) => {
                  const picked = selectedMultiTemas.includes(t.num);
                  return (
                    <button
                      key={t.num}
                      type="button"
                      aria-pressed={picked}
                      title={`Tema ${t.num} · ${t.titulo}`}
                      onClick={() => toggleMultiTema(t.num)}
                      className={`min-h-[30px] rounded-lg border font-mono-num text-[11px] font-bold transition-colors cursor-pointer ${
                        picked
                          ? 'bg-emerald-400 border-emerald-300 text-slate-950'
                          : 'bg-[#111927] border-[#223047] text-slate-300 hover:border-sky-400/60'
                      }`}
                    >
                      T{t.num}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Study Date Picker + Quick Past Presets */}
          <div className="space-y-1.5">
            <label
              htmlFor="forgetting-studied-date"
              className="text-[11px] font-semibold text-slate-300 flex items-center gap-1.5"
            >
              <CalendarDays className="w-3.5 h-3.5 text-sky-400 shrink-0" aria-hidden="true" />
              ¿Cuándo lo estudiaste?
            </label>
            <input
              id="forgetting-studied-date"
              data-testid="forgetting-studied-date"
              type="date"
              max={resolvedTodayIso}
              value={studiedDateIso}
              onChange={(e) => setStudiedDateIso(e.target.value || resolvedTodayIso)}
              className="w-full min-h-[38px] rounded-xl bg-[#111927] border border-[#223047] px-3 text-xs font-mono-num font-semibold text-white outline-none focus:border-sky-400"
            />
            <div className="flex flex-wrap gap-1">
              {quickDatePresets.map((preset) => {
                const active = studiedDateIso === preset.iso;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setStudiedDateIso(preset.iso)}
                    className={`px-2 py-1 rounded-lg border text-[10px] font-bold transition-colors cursor-pointer ${
                      active
                        ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                        : 'bg-[#111927] border-[#223047] text-slate-400 hover:text-slate-200 hover:border-slate-500'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Review Pass Count Selector */}
          <div className="space-y-1">
            <div className="text-[11px] font-semibold text-slate-300">
              Vueltas / repasos acumulados
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {[
                { count: 1, label: '1ª vuelta' },
                { count: 2, label: '2 vueltas' },
                { count: 3, label: '3+ vueltas' },
              ].map((opt) => (
                <button
                  key={opt.count}
                  type="button"
                  onClick={() => setReviewsCount(opt.count)}
                  className={`min-h-[32px] rounded-lg border text-[11px] font-bold transition-colors cursor-pointer ${
                    reviewsCount === opt.count
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                      : 'bg-[#111927] border-[#223047] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Live Retention Preview */}
          <div
            data-testid="forgetting-historical-preview"
            className="rounded-lg bg-[#111927] border border-[#223047] px-3 py-2 flex items-center justify-between gap-2 text-[11px]"
          >
            <span className="text-slate-400">
              Entrará ({formatDaysAgoEs(historicalPreview.daysElapsed)}):
            </span>
            <span className={`font-mono-num font-bold ${STATUS_STYLE[historicalPreview.status].textClass}`}>
              {historicalPreview.retentionPct}% · {STATUS_STYLE[historicalPreview.status].label}
            </span>
          </div>

          <button
            type="button"
            disabled={multiMode && selectedMultiTemas.length === 0}
            onClick={handleSubmitHistoricalStudy}
            data-testid="forgetting-log-topic-btn"
            className="w-full min-h-[40px] px-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-45 disabled:cursor-not-allowed text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            {multiMode
              ? selectedMultiTemas.length > 0
                ? `Guardar ${selectedMultiTemas.length} tema(s) en la curva`
                : 'Selecciona al menos 1 tema'
              : studiedDateIso === resolvedTodayIso
              ? `Registrar T${manualTema} estudiado hoy`
              : `Registrar T${manualTema} (${studiedDateIso})`}
          </button>
        </div>
      </div>
    </section>
  );
};
