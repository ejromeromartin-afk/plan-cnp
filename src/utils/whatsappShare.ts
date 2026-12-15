import type { PsicoHistoryRecord } from '../data/psicosData';
import type { StudyHistoryRecord, StudyQuestion } from '../types/study';
import type { BodyStatus, BodyWeightEntry, WorkoutLog } from '../types/training';
import type { RaulLineChartPoint, RaulReportCardData } from './raulReportCard';
import type { ScheduleAdherenceMetrics } from './scheduleMetrics';
import {
  formatCompactAnswersForWhatsApp,
  type StudyQuizShareDetail,
} from './studyQuizReportPdf';
import { formatClock, formatPace } from './trainingMath';

export interface WhatsAppSharePayload {
  kind:
    | 'workout'
    | 'study'
    | 'topic_read'
    | 'psicos'
    | 'weight'
    | 'daily_summary'
    | 'weekly_summary'
    | 'monthly_summary';
  title: string;
  message: string;
  whatsappUrl: string;
  chartCard: RaulReportCardData;
  /** Full test questions + user's answers + duda flags to attach as PDF for Raúl */
  studyQuizDetail?: StudyQuizShareDetail;
}

export function buildWhatsAppUrl(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

function formatBodyStatusEs(status: BodyStatus): string {
  if (status === 'pain') return 'DOLOR';
  if (status === 'caution') return 'Molestia leve';
  return 'OK';
}

export interface StudyWhatsAppExtras {
  wrongTopicsSummary?: Array<{ tema: number; count: number; title?: string }>;
  questions?: StudyQuestion[];
  answers?: Array<number | null>;
  dudas?: boolean[];
}

function formatDurationMinSecEs(totalSec: number): string {
  const safe = Math.max(0, Math.round(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function formatWorkoutWhatsAppMessage(
  athleteName: string,
  log: Pick<
    WorkoutLog,
    | 'modality'
    | 'title'
    | 'date'
    | 'durationMin'
    | 'distanceKm'
    | 'avgPaceSecPerKm'
    | 'pullupsTotal'
    | 'totalSets'
    | 'effortRpe'
    | 'shoulderStatus'
    | 'lumbarStatus'
    | 'notes'
    | 'estimatedKcalBurn'
  > &
    Partial<
      Pick<
        WorkoutLog,
        'location' | 'cadenceSpm' | 'avgHr' | 'splits' | 'sensations' | 'source'
      >
    > & {
      durationSec?: number;
      maxHr?: number;
      elevationGainM?: number;
      appSource?: string;
      exercisesSummary?: string[];
    },
  coachUrl?: string
): WhatsAppSharePayload {
  const isRun = log.modality === 'run';
  const isStrength = log.modality === 'strength';
  const paceStr = log.avgPaceSecPerKm > 0 ? formatPace(log.avgPaceSecPerKm) : '—';
  const kcal =
    log.estimatedKcalBurn || Math.round(log.durationMin * (isRun ? 9 : isStrength ? 6 : 4));

  const lines: string[] = [
    `Hola Raúl, acabo de completar el entrenamiento de hoy (${log.date}):`,
    `• Sesión: ${log.title}${log.location?.trim() ? ` (${log.location.trim()})` : ''}`,
  ];

  if (isRun) {
    lines.push(
      `• Carrera: ${log.distanceKm.toFixed(2)} km · Ritmo medio ${paceStr} · Duración ${log.durationMin} min · Gasto est. ${kcal} kcal`
    );
    const runExtraMetrics: string[] = [];
    if (log.avgHr && log.avgHr > 0) runExtraMetrics.push(`FC media ${log.avgHr} ppm`);
    if (log.cadenceSpm && log.cadenceSpm > 0) {
      runExtraMetrics.push(`Cadencia ${log.cadenceSpm} spm`);
    }
    if (log.totalSets > 0) runExtraMetrics.push(`${log.totalSets} series/bloques`);
    if (runExtraMetrics.length > 0) {
      lines.push(`• Métricas carrera: ${runExtraMetrics.join(' · ')}`);
    }
    const cleanSplits = (log.splits || []).map((s) => s.trim()).filter(Boolean);
    if (cleanSplits.length > 0) {
      lines.push(`• Parciales: ${cleanSplits.slice(0, 12).join(' | ')}`);
    }
  } else if (isStrength) {
    lines.push(
      `• Fuerza: ${log.durationMin} min · ${log.totalSets} series · ${log.pullupsTotal} dominadas · Gasto est. ${kcal} kcal`
    );
    const cleanSplits = (log.splits || []).map((s) => s.trim()).filter(Boolean);
    if (cleanSplits.length > 0) {
      lines.push(`• Ejercicios / series: ${cleanSplits.slice(0, 10).join(' · ')}`);
    }
  } else {
    lines.push(`• Recuperación activa: ${log.durationMin} min · Gasto est. ${kcal} kcal`);
  }

  lines.push(
    `• Sensaciones: RPE ${log.effortRpe}/10 · Hombro: ${formatBodyStatusEs(
      log.shoulderStatus
    )} · Zona lumbar: ${formatBodyStatusEs(log.lumbarStatus)}`
  );

  const cleanSensations = (log.sensations || []).map((s) => s.trim()).filter(Boolean);
  if (cleanSensations.length > 0) {
    lines.push(`• Etiquetas: ${cleanSensations.join(', ')}`);
  }

  if (log.notes.trim()) {
    lines.push(`• Detalles / notas: ${log.notes.trim().slice(0, 600)}`);
  }
  if (coachUrl) {
    lines.push(`Panel en vivo: ${coachUrl}`);
  }

  const message = lines.join('\n');
  const hasAlert = log.shoulderStatus !== 'ok' || log.lumbarStatus !== 'ok';

  const chartCard: RaulReportCardData = {
    kind: 'workout',
    badge: isRun ? 'Carrera completada' : isStrength ? 'Fuerza completada' : 'Recuperación',
    title: log.title,
    subtitle: `${log.durationMin} min · Esfuerzo RPE ${log.effortRpe}/10${
      log.location?.trim() ? ` · ${log.location.trim()}` : ''
    }`,
    dateLabel: log.date,
    athleteName,
    accent: isRun ? 'emerald' : 'sky',
    headlineValue: isRun
      ? `${log.distanceKm.toFixed(2)} km`
      : isStrength
      ? `${log.pullupsTotal} dom.`
      : `${log.durationMin} min`,
    headlineLabel: isRun
      ? `Ritmo ${paceStr}`
      : isStrength
      ? `${log.totalSets} series completadas`
      : 'Descarga activa',
    statusTag: {
      text: hasAlert ? 'REVISAR MOLESTIA ARTICULAR' : 'ARTICULACIONES OK',
      tone: hasAlert ? 'amber' : 'emerald',
    },
    metrics: isRun
      ? [
          { label: 'Distancia', value: `${log.distanceKm.toFixed(2)} km`, tone: 'emerald' },
          { label: 'Ritmo medio', value: paceStr, tone: 'sky' },
          {
            label: log.avgHr && log.avgHr > 0 ? 'FC / Duración' : 'Duración',
            value:
              log.avgHr && log.avgHr > 0
                ? `${log.avgHr} ppm`
                : `${log.durationMin} min`,
            sub: log.avgHr && log.avgHr > 0 ? `${log.durationMin} min` : undefined,
            tone: 'slate',
          },
          {
            label: 'Gasto est.',
            value: `${kcal} kcal`,
            sub: log.cadenceSpm && log.cadenceSpm > 0 ? `${log.cadenceSpm} spm` : undefined,
            tone: 'amber',
          },
        ]
      : [
          { label: 'Dominadas', value: `${log.pullupsTotal}`, sub: 'reps totales', tone: 'sky' },
          { label: 'Series', value: `${log.totalSets}`, sub: 'completadas', tone: 'emerald' },
          { label: 'Duración', value: `${log.durationMin} min`, tone: 'slate' },
          {
            label: 'Gasto est.',
            value: `${kcal} kcal`,
            tone: 'amber',
          },
        ],
    bars: [
      {
        label: 'Esfuerzo percibido (RPE)',
        value: log.effortRpe,
        max: 10,
        valueLabel: `${log.effortRpe}/10`,
        tone: log.effortRpe >= 9 ? 'amber' : isRun ? 'emerald' : 'sky',
      },
      ...(isRun
        ? [
            {
              label: 'Volumen de sesión',
              value: Math.min(12, Math.max(0.5, log.distanceKm)),
              max: 12,
              valueLabel: `${log.distanceKm.toFixed(2)} km`,
              tone: 'emerald' as const,
            },
          ]
        : [
            {
              label: 'Volumen de series',
              value: Math.min(24, Math.max(1, log.totalSets)),
              max: 24,
              valueLabel: `${log.totalSets} series`,
              tone: 'sky' as const,
            },
          ]),
    ],
    joints: {
      shoulder: log.shoulderStatus,
      lumbar: log.lumbarStatus,
      rpe: log.effortRpe,
    },
    footerNote: log.notes.trim()
      ? `Nota: ${log.notes.trim().slice(0, 95)}`
      : 'Reporte de entrenamiento · Plan CNP para Raúl',
    fileName: `entreno-raul-${log.date}.png`,
    workoutFitness: {
      modality: log.modality,
      title: log.title,
      date: log.date,
      athleteName,
      location: log.location,
      source: log.source,
      appSource: log.appSource,
      durationMin: log.durationMin,
      durationSec: log.durationSec,
      distanceKm: log.distanceKm,
      avgPaceSecPerKm: log.avgPaceSecPerKm,
      cadenceSpm: log.cadenceSpm,
      avgHr: log.avgHr,
      maxHr: log.maxHr,
      activeKcal: kcal,
      elevationGainM: log.elevationGainM,
      pullupsTotal: log.pullupsTotal,
      totalSets: log.totalSets,
      effortRpe: log.effortRpe,
      shoulderStatus: log.shoulderStatus,
      lumbarStatus: log.lumbarStatus,
      splits: log.splits,
      exercisesSummary: log.exercisesSummary,
      sensations: log.sensations,
      notes: log.notes,
    },
  };

  return {
    kind: 'workout',
    title: 'Enviar entrenamiento a Raúl',
    message,
    whatsappUrl: buildWhatsAppUrl(message),
    chartCard,
  };
}

export function formatStudyWhatsAppMessage(
  athleteName: string,
  rec: Pick<
    StudyHistoryRecord,
    'label' | 'mode' | 'score' | 'correct' | 'wrong' | 'blank' | 'total' | 'date'
  > &
    Partial<
      Pick<
        StudyHistoryRecord,
        'timeSpent' | 'dudaCount' | 'dudaRight' | 'dudaWrong' | 'scoreNoDudas' | 'blockStats'
      >
    >,
  _cutoff = 5,
  coachUrl?: string,
  extras?: StudyWhatsAppExtras
): WhatsAppSharePayload {
  const isStrong = rec.score >= 5;
  const dateShort = rec.date.slice(0, 10);
  const accPct = rec.total > 0 ? Math.round((rec.correct / rec.total) * 100) : 0;
  const answered = rec.correct + rec.wrong;
  const precisionPct = answered > 0 ? Math.round((rec.correct / answered) * 100) : 0;
  const timeTxt =
    typeof rec.timeSpent === 'number' && rec.timeSpent > 0
      ? formatDurationMinSecEs(rec.timeSpent)
      : null;

  const lines = [
    `Hola Raúl, acabo de terminar un test de estudio (${dateShort}):`,
    `• Prueba: ${rec.label} (${rec.mode === 'simulacro' ? 'Simulacro oficial' : 'Modo Estudio'})`,
    `• Nota neta: ${rec.score.toFixed(2)} / 10${timeTxt ? ` · Tiempo: ${timeTxt}` : ''}`,
    `• Desglose (${rec.total} preg.): ${rec.correct} aciertos · ${rec.wrong} fallos (−0,5) · ${rec.blank} en blanco`,
    `• Precisión: ${precisionPct}% sobre respondidas (${accPct}% sobre el total)`,
  ];

  if (typeof rec.dudaCount === 'number' && rec.dudaCount > 0) {
    const dudaRight = rec.dudaRight ?? 0;
    const dudaWrong = rec.dudaWrong ?? 0;
    const scoreNoDudas = rec.scoreNoDudas ?? rec.score;
    const delta = Number((rec.score - scoreNoDudas).toFixed(2));
    lines.push(
      `• Dudosas (${rec.dudaCount}): ${dudaRight} acertadas · ${dudaWrong} falladas · Nota sin arriesgar: ${scoreNoDudas.toFixed(
        2
      )} (${delta >= 0 ? `+${delta.toFixed(2)}` : delta.toFixed(2)} pts)`
    );
  } else if (rec.dudaCount === 0) {
    lines.push('• Dudosas: 0 marcadas');
  }

  if (rec.blockStats) {
    const activeBlocks = (['A', 'B', 'C'] as const)
      .map((blk) => {
        const st = rec.blockStats?.[blk];
        if (!st || st.t === 0) return null;
        const pct = Math.round((st.c / st.t) * 100);
        return `B${blk}: ${st.c}/${st.t} (${st.w}F, ${st.b}B · ${pct}%)`;
      })
      .filter((x): x is string => Boolean(x));
    if (activeBlocks.length > 0) {
      lines.push(`• Bloques BOE: ${activeBlocks.join(' | ')}`);
    }
  }

  if (extras?.wrongTopicsSummary && extras.wrongTopicsSummary.length > 0) {
    const topicsStr = extras.wrongTopicsSummary
      .slice(0, 6)
      .map((item) => `T${item.tema} (${item.count}F)`)
      .join(', ');
    lines.push(`• Temas con fallos: ${topicsStr}`);
  }

  let studyQuizDetail: StudyQuizShareDetail | undefined;
  if (extras?.questions && extras.questions.length > 0 && extras.answers) {
    const dudasArr = extras.dudas || extras.questions.map(() => false);
    const compactAnswers = formatCompactAnswersForWhatsApp(
      extras.questions,
      extras.answers,
      dudasArr,
      50
    );
    if (compactAnswers) {
      lines.push(`• Respuestas (${extras.questions.length} preg.): ${compactAnswers}`);
    }
    lines.push('• Adjunto PDF completo del test con todas las preguntas y mis respuestas.');
    studyQuizDetail = {
      athleteName,
      record: {
        date: rec.date,
        label: rec.label,
        mode: rec.mode,
        total: rec.total,
        correct: rec.correct,
        wrong: rec.wrong,
        blank: rec.blank,
        score: rec.score,
        scoreNoDudas: rec.scoreNoDudas ?? rec.score,
        dudaCount: rec.dudaCount ?? 0,
        dudaRight: rec.dudaRight ?? 0,
        dudaWrong: rec.dudaWrong ?? 0,
        timeSpent: rec.timeSpent ?? 0,
        blockStats: rec.blockStats ?? {
          A: { c: 0, w: 0, b: 0, t: 0 },
          B: { c: 0, w: 0, b: 0, t: 0 },
          C: { c: 0, w: 0, b: 0, t: 0 },
        },
      },
      questions: extras.questions,
      answers: extras.answers,
      dudas: dudasArr,
    };
  }

  if (coachUrl) {
    lines.push(`Panel en vivo: ${coachUrl}`);
  }
  const message = lines.join('\n');

  const subtitleParts = [`${rec.total} preguntas`, 'Escala 0–10'];
  if (timeTxt) subtitleParts.push(`Tiempo ${timeTxt}`);
  if (typeof rec.dudaCount === 'number' && rec.dudaCount > 0) {
    subtitleParts.push(`${rec.dudaCount} dudosas`);
  }

  const chartCard: RaulReportCardData = {
    kind: 'study',
    badge: rec.mode === 'simulacro' ? 'Simulacro CNP' : 'Test de Estudio',
    title: rec.label,
    subtitle: subtitleParts.join(' · '),
    dateLabel: dateShort,
    athleteName,
    accent: isStrong ? 'emerald' : 'amber',
    headlineValue: rec.score.toFixed(2),
    headlineLabel: 'NOTA / 10',
    statusTag: {
      text: `${rec.score.toFixed(2)} / 10 · ${precisionPct}% PRECISIÓN`,
      tone: isStrong ? 'emerald' : 'amber',
    },
    metrics: [
      { label: 'Nota neta', value: `${rec.score.toFixed(2)}`, sub: 'sobre 10', tone: isStrong ? 'emerald' : 'amber' },
      { label: 'Aciertos', value: `${rec.correct}/${rec.total}`, sub: `${accPct}%`, tone: 'emerald' },
      { label: 'Fallos', value: `${rec.wrong}`, sub: 'penalizan 0,50', tone: rec.wrong > 0 ? 'rose' : 'slate' },
      {
        label: typeof rec.dudaCount === 'number' && rec.dudaCount > 0 ? 'Dudosas' : 'En blanco',
        value:
          typeof rec.dudaCount === 'number' && rec.dudaCount > 0
            ? `${rec.dudaCount}`
            : `${rec.blank}`,
        sub:
          typeof rec.dudaCount === 'number' && rec.dudaCount > 0
            ? `${rec.dudaRight ?? 0} ok · ${rec.dudaWrong ?? 0}F · ${rec.blank}B`
            : 'sin penalizar',
        tone: typeof rec.dudaCount === 'number' && rec.dudaCount > 0 ? 'amber' : 'slate',
      },
    ],
    bars: [
      {
        label: 'Nota vs 10,00',
        value: Math.max(0, rec.score),
        max: 10,
        valueLabel: `${rec.score.toFixed(2)} / 10`,
        tone: isStrong ? 'emerald' : 'amber',
      },
      {
        label: 'Aciertos',
        value: rec.correct,
        max: Math.max(1, rec.total),
        valueLabel: `${rec.correct} (${accPct}%)`,
        tone: 'emerald',
      },
      {
        label: 'Fallos',
        value: rec.wrong,
        max: Math.max(1, rec.total),
        valueLabel: `${rec.wrong}`,
        tone: 'rose',
      },
      ...(typeof rec.dudaCount === 'number' && rec.dudaCount > 0
        ? [
            {
              label: 'Dudosas (Clic Crítico)',
              value: rec.dudaRight ?? 0,
              max: Math.max(1, rec.dudaCount),
              valueLabel: `${rec.dudaRight ?? 0}/${rec.dudaCount} ok`,
              tone: 'amber' as const,
            },
          ]
        : []),
    ],
    footerNote:
      typeof rec.dudaCount === 'number' && rec.dudaCount > 0
        ? `Sin dudosas: ${(rec.scoreNoDudas ?? rec.score).toFixed(2)} · Plan CNP para Raúl`
        : 'Escala 0–10 · Plan CNP para Raúl',
    fileName: `test-estudio-raul-${dateShort}.png`,
  };

  return {
    kind: 'study',
    title: studyQuizDetail
      ? 'Enviar test con respuestas a Raúl'
      : 'Enviar resultado de estudio a Raúl',
    message,
    whatsappUrl: buildWhatsAppUrl(message),
    chartCard,
    studyQuizDetail,
  };
}

export function formatTopicReadWhatsAppMessage(
  athleteName: string,
  temaNum: number,
  temaTitle: string,
  dateIso: string,
  coachUrl?: string
): WhatsAppSharePayload {
  const lines = [
    `Hola Raúl, acabo de leer y repasar el tema de hoy (${dateIso}):`,
    `• Tema ${temaNum}: ${temaTitle}`,
    `• Registrado en la Curva del Olvido y listo para test de repaso.`,
  ];
  if (coachUrl) {
    lines.push(`Panel en vivo: ${coachUrl}`);
  }
  const message = lines.join('\n');

  const chartCard: RaulReportCardData = {
    kind: 'topic_read',
    badge: 'Tema estudiado',
    title: `Tema ${temaNum} · ${temaTitle}`,
    subtitle: 'Lectura y estudio completado · Curva del Olvido actualizada',
    dateLabel: dateIso,
    athleteName,
    accent: 'sky',
    headlineValue: `T${temaNum}`,
    headlineLabel: 'COMPLETADO',
    statusTag: {
      text: 'TEMA LEÍDO Y REGISTRADO',
      tone: 'emerald',
    },
    metrics: [
      { label: 'Tema', value: `Tema ${temaNum}`, sub: 'Temario Oficial', tone: 'sky' },
      { label: 'Estado', value: 'Leído', sub: 'Sesión cerrada', tone: 'emerald' },
      { label: 'Fecha', value: dateIso.slice(5), sub: dateIso.slice(0, 4), tone: 'slate' },
    ],
    bars: [
      {
        label: 'Retención estimada tras lectura',
        value: 92,
        max: 100,
        valueLabel: '92%',
        tone: 'emerald',
      },
    ],
    footerNote: 'Lectura completada · Plan CNP para Raúl',
    fileName: `tema-${temaNum}-raul-${dateIso}.png`,
  };

  return {
    kind: 'topic_read',
    title: `Enviar Tema ${temaNum} leído a Raúl`,
    message,
    whatsappUrl: buildWhatsAppUrl(message),
    chartCard,
  };
}

export function formatPsicoWhatsAppMessage(
  athleteName: string,
  rec: PsicoHistoryRecord,
  _cutoff = 5,
  coachUrl?: string
): WhatsAppSharePayload {
  const isStrong = rec.score >= 5;
  const dateShort = rec.date.slice(0, 10);
  const mins = Math.floor(rec.timeSpentSec / 60);
  const secs = rec.timeSpentSec % 60;
  const timeTxt = `${mins}m ${String(secs).padStart(2, '0')}s`;
  const accPct = rec.total > 0 ? Math.round((rec.correct / rec.total) * 100) : 0;

  const answered = rec.correct + rec.wrong;
  const precisionPct = answered > 0 ? Math.round((rec.correct / answered) * 100) : 0;

  const lines = [
    `Hola Raúl, acabo de terminar un psicotécnico (${dateShort}):`,
    `• Prueba: ${rec.label}`,
    `• Nota neta: ${rec.score.toFixed(2)} / 10 · Tiempo: ${timeTxt}`,
    `• Desglose (${rec.total} preg.): ${rec.correct} aciertos · ${rec.wrong} fallos (−0,33) · ${rec.blank} en blanco`,
    `• Precisión: ${precisionPct}% sobre respondidas (${accPct}% sobre el total)`,
  ];
  if (coachUrl) {
    lines.push(`Panel en vivo: ${coachUrl}`);
  }
  const message = lines.join('\n');

  const chartCard: RaulReportCardData = {
    kind: 'psicos',
    badge: 'Psicotécnico CNP',
    title: rec.label,
    subtitle: `Fórmula oficial 4 opciones (-0,33) · Tiempo ${timeTxt}`,
    dateLabel: dateShort,
    athleteName,
    accent: isStrong ? 'emerald' : 'amber',
    headlineValue: rec.score.toFixed(2),
    headlineLabel: 'NOTA / 10',
    statusTag: {
      text: `${rec.score.toFixed(2)} / 10 · ${accPct}% PRECISIÓN`,
      tone: isStrong ? 'emerald' : 'amber',
    },
    metrics: [
      { label: 'Nota', value: rec.score.toFixed(2), sub: 'sobre 10', tone: isStrong ? 'emerald' : 'amber' },
      { label: 'Aciertos', value: `${rec.correct}/${rec.total}`, sub: `${accPct}%`, tone: 'emerald' },
      { label: 'Fallos', value: `${rec.wrong}`, sub: 'restan 1/3', tone: rec.wrong > 0 ? 'rose' : 'slate' },
      { label: 'Tiempo', value: timeTxt, sub: 'cronometrado', tone: 'sky' },
    ],
    bars: [
      {
        label: 'Puntuación psicotécnica',
        value: Math.max(0, rec.score),
        max: 10,
        valueLabel: `${rec.score.toFixed(2)} / 10`,
        tone: isStrong ? 'emerald' : 'amber',
      },
      {
        label: 'Precisión',
        value: rec.correct,
        max: Math.max(1, rec.total),
        valueLabel: `${accPct}%`,
        tone: 'sky',
      },
    ],
    footerNote: 'Psicotécnicos Escala Básica · Plan CNP para Raúl',
    fileName: `psicos-raul-${dateShort}.png`,
  };

  return {
    kind: 'psicos',
    title: 'Enviar psicotécnico a Raúl',
    message,
    whatsappUrl: buildWhatsAppUrl(message),
    chartCard,
  };
}

function buildChronologicalWeightPoints(
  allWeights: Array<Pick<BodyWeightEntry, 'date' | 'weightKg'>>,
  latestDateIso?: string,
  latestWeightKg?: number
): Array<{ date: string; label: string; value: number }> {
  const map = new Map<string, number>();
  for (const w of allWeights) {
    if (w && w.date && Number.isFinite(w.weightKg)) {
      map.set(w.date, Number(w.weightKg.toFixed(1)));
    }
  }
  if (latestDateIso && typeof latestWeightKg === 'number' && Number.isFinite(latestWeightKg)) {
    map.set(latestDateIso, Number(latestWeightKg.toFixed(1)));
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, value]) => ({
      date,
      label: `${date.slice(8, 10)}/${date.slice(5, 7)}`,
      value,
    }));
}

export function formatWeightWhatsAppMessage(
  athleteName: string,
  weightKg: number,
  targetWeightKg: number,
  dateIso: string,
  note?: string,
  coachUrl?: string,
  allWeights: Array<Pick<BodyWeightEntry, 'date' | 'weightKg'>> = []
): WhatsAppSharePayload {
  const chrono = buildChronologicalWeightPoints(allWeights, dateIso, weightKg);
  const startWeight = chrono.length > 0 ? chrono[0].value : weightKg;
  const totalDelta = Number((weightKg - startWeight).toFixed(1));
  const prevWeight = chrono.length >= 2 ? chrono[chrono.length - 2].value : null;
  const prevDelta = prevWeight !== null ? Number((weightKg - prevWeight).toFixed(1)) : null;

  const deltaToTarget = Number((weightKg - targetWeightKg).toFixed(1));
  const deltaTargetLabel =
    deltaToTarget > 0
      ? `Faltan ${deltaToTarget.toFixed(1)} kg para meta`
      : 'Peso objetivo logrado';
  const totalDeltaText =
    chrono.length >= 2
      ? `${totalDelta > 0 ? '+' : ''}${totalDelta.toFixed(1)} kg desde inicio (${startWeight.toFixed(1)} kg)`
      : 'Primer registro en histórico';

  const lines = [
    `Hola Raúl, te paso mi pesaje en ayunas (${dateIso}):`,
    `• Peso hoy: ${weightKg.toFixed(1)} kg (Objetivo ${targetWeightKg.toFixed(1)} kg · ${deltaTargetLabel})`,
    `• Progreso total (${chrono.length} pesaje${chrono.length === 1 ? '' : 's'}): ${totalDeltaText}`,
  ];
  if (prevDelta !== null) {
    lines.push(
      `• Cambio vs pesaje anterior: ${prevDelta > 0 ? '+' : ''}${prevDelta.toFixed(1)} kg`
    );
  }
  if (note?.trim()) {
    lines.push(`• Nota: ${note.trim().slice(0, 140)}`);
  }
  if (coachUrl) {
    lines.push(`Panel en vivo: ${coachUrl}`);
  }
  const message = lines.join('\n');

  const chartPoints: RaulLineChartPoint[] = chrono.map((p) => ({
    label: p.label,
    value: p.value,
  }));

  const chartCard: RaulReportCardData = {
    kind: 'weight',
    badge: 'Evolución de Peso',
    title: `${weightKg.toFixed(1)} kg · Progreso completo`,
    subtitle: `${totalDeltaText} · ${deltaTargetLabel}`,
    dateLabel: dateIso,
    athleteName,
    accent: deltaToTarget <= 0 || totalDelta < 0 ? 'emerald' : 'amber',
    headlineValue: `${weightKg.toFixed(1)} kg`,
    headlineLabel:
      chrono.length >= 2
        ? `${totalDelta > 0 ? '+' : ''}${totalDelta.toFixed(1)} kg acum.`
        : deltaTargetLabel,
    metrics: [
      { label: 'Peso hoy', value: `${weightKg.toFixed(1)} kg`, sub: dateIso, tone: 'emerald' },
      {
        label: 'Acumulado',
        value: chrono.length >= 2 ? `${totalDelta > 0 ? '+' : ''}${totalDelta.toFixed(1)} kg` : '—',
        sub: `Inicio ${startWeight.toFixed(1)} kg`,
        tone: totalDelta <= 0 ? 'emerald' : 'amber',
      },
      {
        label: 'Últ. cambio',
        value: prevDelta !== null ? `${prevDelta > 0 ? '+' : ''}${prevDelta.toFixed(1)} kg` : '—',
        sub: `${chrono.length} pesajes`,
        tone: prevDelta !== null && prevDelta <= 0 ? 'sky' : 'amber',
      },
      {
        label: 'Meta CNP',
        value: `${targetWeightKg.toFixed(1)} kg`,
        sub: deltaToTarget > 0 ? `Faltan ${deltaToTarget.toFixed(1)} kg` : 'Cumplida',
        tone: deltaToTarget <= 0 ? 'emerald' : 'slate',
      },
    ],
    lineChart: {
      title: `Evolución de todos los pesajes (${chrono.length} registro${chrono.length === 1 ? '' : 's'})`,
      subtitle:
        chrono.length >= 2
          ? `${startWeight.toFixed(1)} → ${weightKg.toFixed(1)} kg (${totalDelta > 0 ? '+' : ''}${totalDelta.toFixed(1)} kg)`
          : `${weightKg.toFixed(1)} kg`,
      points: chartPoints,
      targetValue: targetWeightKg,
      targetLabel: `Meta ${targetWeightKg.toFixed(1)} kg`,
      unit: 'kg',
      accent: 'emerald',
    },
    footerNote: note?.trim()
      ? `Nota: ${note.trim().slice(0, 95)}`
      : 'Evolución completa de pesajes · Plan CNP para Raúl',
    fileName: `peso-progreso-raul-${dateIso}.png`,
  };

  return {
    kind: 'weight',
    title: 'Enviar evolución de peso a Raúl',
    message,
    whatsappUrl: buildWhatsAppUrl(message),
    chartCard,
  };
}

export function formatDailySummaryWhatsAppMessage(input: {
  athleteName: string;
  dateIso: string;
  projected1000mSec: number;
  target1000mSec: number;
  currentPullupsMax: number;
  targetPullups: number;
  currentWeightKg: number;
  targetWeightKg: number;
  todayKcal: number;
  targetKcal: number;
  todayProt: number;
  targetProt: number;
  studyAvgScore: number;
  studyCutoff: number;
  studyTestsCount: number;
  scheduleMetrics: ScheduleAdherenceMetrics;
  coachUrl?: string;
}): WhatsAppSharePayload {
  const dailyDetail = input.scheduleMetrics.dailyDetail;
  const horarioTxt =
    dailyDetail.elapsedTotal > 0
      ? `Hoy hasta ${dailyDetail.nowHHMM}: ${dailyDetail.elapsedPct}% (${dailyDetail.elapsedDone}/${dailyDetail.elapsedTotal} bloques · ${input.scheduleMetrics.daily.completedHours}h/${input.scheduleMetrics.daily.plannedHours}h)`
      : `Hoy: ${input.scheduleMetrics.daily.done}/${input.scheduleMetrics.daily.total} bloques`;

  const lines = [
    `Hola Raúl, te paso el resumen DIARIO (${input.dateIso}):`,
    `• Horario: ${horarioTxt}`,
    `• Físico: 1.000 m proy. ${formatClock(input.projected1000mSec)} (Obj ${formatClock(input.target1000mSec)}) · Dominadas ${input.currentPullupsMax}/${input.targetPullups}`,
    `• Peso & Nutrición hoy: ${input.currentWeightKg.toFixed(1)} kg (Obj ${input.targetWeightKg.toFixed(1)} kg) · ${input.todayKcal}/${input.targetKcal} kcal · ${input.todayProt}/${input.targetProt} g prot`,
    `• Estudio Edupol: ${
      input.studyTestsCount > 0
        ? `Media ${input.studyAvgScore.toFixed(2)} / 10 (${input.studyTestsCount} tests)`
        : 'Sin tests registrados aún'
    }`,
  ];
  if (input.coachUrl) {
    lines.push(`Panel en vivo: ${input.coachUrl}`);
  }
  const message = lines.join('\n');

  const chartCard: RaulReportCardData = {
    kind: 'daily_summary',
    badge: 'Resumen diario CNP',
    title: `Balance del día · ${input.athleteName}`,
    subtitle: `Horario hasta ${dailyDetail.nowHHMM}: ${dailyDetail.elapsedPct}% · ${input.scheduleMetrics.daily.completedHours}h cumplidas`,
    dateLabel: input.dateIso,
    athleteName: input.athleteName,
    accent: 'sky',
    headlineValue: `${dailyDetail.elapsedPct}%`,
    headlineLabel: `HOY (${dailyDetail.nowHHMM})`,
    metrics: [
      {
        label: '1.000 m proy.',
        value: formatClock(input.projected1000mSec),
        sub: `Obj ${formatClock(input.target1000mSec)}`,
        tone: 'emerald',
      },
      {
        label: 'Dominadas',
        value: `${input.currentPullupsMax}/${input.targetPullups}`,
        sub: 'máximo actual',
        tone: 'sky',
      },
      {
        label: 'Peso hoy',
        value: `${input.currentWeightKg.toFixed(1)} kg`,
        sub: `Obj ${input.targetWeightKg.toFixed(1)} kg`,
        tone: 'amber',
      },
      {
        label: 'Media estudio',
        value: input.studyTestsCount > 0 ? `${input.studyAvgScore.toFixed(2)} / 10` : '— / 10',
        sub: `${input.studyTestsCount} tests`,
        tone: input.studyTestsCount > 0 && input.studyAvgScore >= 5 ? 'emerald' : 'sky',
      },
    ],
    bars: [
      {
        label: `Cumplimiento horario (hasta ${dailyDetail.nowHHMM})`,
        value: dailyDetail.elapsedPct,
        max: 100,
        valueLabel: `${dailyDetail.elapsedDone}/${dailyDetail.elapsedTotal} (${dailyDetail.elapsedPct}%)`,
        tone: 'sky',
      },
      {
        label: 'Calorías hoy vs objetivo',
        value: input.todayKcal,
        max: Math.max(1, input.targetKcal),
        valueLabel: `${input.todayKcal}/${input.targetKcal} kcal`,
        tone: 'amber',
      },
      {
        label: 'Proteína hoy vs objetivo',
        value: input.todayProt,
        max: Math.max(1, input.targetProt),
        valueLabel: `${input.todayProt}/${input.targetProt} g`,
        tone: 'emerald',
      },
    ],
    footerNote: 'Resumen diario · Plan CNP para Raúl',
    fileName: `resumen-diario-raul-${input.dateIso}.png`,
  };

  return {
    kind: 'daily_summary',
    title: 'Enviar resumen diario a Raúl',
    message,
    whatsappUrl: buildWhatsAppUrl(message),
    chartCard,
  };
}

export interface PeriodSummaryInput {
  period: 'semanal' | 'mensual';
  athleteName: string;
  dateIso: string;
  daysWindow: number;
  workoutsCount: number;
  runKm: number;
  strengthSessions: number;
  pullupsTotal: number;
  totalMinutes: number;
  projected1000mSec: number;
  target1000mSec: number;
  currentWeightKg: number;
  targetWeightKg: number;
  allWeights: Array<Pick<BodyWeightEntry, 'date' | 'weightKg'>>;
  studyAvgScore: number;
  studyCutoff: number;
  studySimulacrosCount: number;
  periodSimulacrosCount: number;
  scheduleMetrics: ScheduleAdherenceMetrics;
  coachUrl?: string;
}

function buildPeriodSummaryWhatsAppMessage(input: PeriodSummaryInput): WhatsAppSharePayload {
  const isWeekly = input.period === 'semanal';
  const periodMetric = isWeekly ? input.scheduleMetrics.weekly : input.scheduleMetrics.monthly;
  const chronoWeights = buildChronologicalWeightPoints(input.allWeights);
  const startWeight = chronoWeights.length > 0 ? chronoWeights[0].value : input.currentWeightKg;
  const totalWeightDelta = Number((input.currentWeightKg - startWeight).toFixed(1));
  const totalHours = Number((input.totalMinutes / 60).toFixed(1));

  const scheduleLine = periodMetric.hasData
    ? `${periodMetric.pct}% rigor (${periodMetric.done} hechos / ${periodMetric.missed} fallados en ${periodMetric.activeDays}d · ${periodMetric.completedHours}h)`
    : `Sin días registrados aún en estos ${input.daysWindow} días`;

  const lines = [
    `Hola Raúl, te paso el resumen ${isWeekly ? 'SEMANAL (7 días)' : 'MENSUAL (30 días)'} (${input.dateIso}):`,
    `• Entrenamiento: ${input.workoutsCount} sesiones (${input.runKm.toFixed(1)} km carrera · ${input.strengthSessions} fuerza · ${input.pullupsTotal} dom. · ${totalHours} h)`,
    `• Proyección 1.000 m: ${formatClock(input.projected1000mSec)} (Obj ${formatClock(input.target1000mSec)})`,
    `• Peso: ${input.currentWeightKg.toFixed(1)} kg (Obj ${input.targetWeightKg.toFixed(1)} kg · ${totalWeightDelta > 0 ? '+' : ''}${totalWeightDelta.toFixed(1)} kg desde inicio)`,
    `• Cumplimiento horario: ${scheduleLine}`,
    `• Estudio Edupol: ${
      input.studySimulacrosCount > 0
        ? `Media ${input.studyAvgScore.toFixed(2)} / 10 (${input.periodSimulacrosCount} en el periodo · ${input.studySimulacrosCount} totales)`
        : 'Sin tests registrados aún'
    }`,
  ];
  if (input.coachUrl) {
    lines.push(`Panel en vivo: ${input.coachUrl}`);
  }
  const message = lines.join('\n');

  const chartCard: RaulReportCardData = {
    kind: isWeekly ? 'weekly_summary' : 'monthly_summary',
    badge: isWeekly ? 'Resumen semanal (7d)' : 'Resumen mensual (30d)',
    title: `Balance ${isWeekly ? 'semanal' : 'mensual'} · ${input.athleteName}`,
    subtitle: `${input.workoutsCount} entrenos (${input.runKm.toFixed(1)} km) · Horario ${
      periodMetric.hasData ? `${periodMetric.pct}%` : 'sin datos'
    } · Racha ${input.scheduleMetrics.streakDays}d`,
    dateLabel: input.dateIso,
    athleteName: input.athleteName,
    accent: isWeekly ? 'emerald' : 'amber',
    headlineValue: periodMetric.hasData ? `${periodMetric.pct}%` : `${input.workoutsCount} ses.`,
    headlineLabel: periodMetric.hasData
      ? `HORARIO ${isWeekly ? '7D' : '30D'}`
      : `ENTRENOS ${isWeekly ? '7D' : '30D'}`,
    metrics: [
      {
        label: isWeekly ? 'Carrera 7d' : 'Carrera 30d',
        value: `${input.runKm.toFixed(1)} km`,
        sub: `${input.workoutsCount} sesiones (${totalHours}h)`,
        tone: 'emerald',
      },
      {
        label: 'Peso actual',
        value: `${input.currentWeightKg.toFixed(1)} kg`,
        sub:
          chronoWeights.length >= 2
            ? `${totalWeightDelta > 0 ? '+' : ''}${totalWeightDelta.toFixed(1)} kg total`
            : `Obj ${input.targetWeightKg.toFixed(1)} kg`,
        tone: totalWeightDelta <= 0 ? 'emerald' : 'amber',
      },
      {
        label: 'Horario rigor',
        value: periodMetric.hasData ? `${periodMetric.pct}%` : '—',
        sub: `${periodMetric.done} hechos · ${periodMetric.activeDays}d`,
        tone: 'sky',
      },
      {
        label: 'Media estudio',
        value: input.studySimulacrosCount > 0 ? `${input.studyAvgScore.toFixed(2)} / 10` : '— / 10',
        sub: `${input.periodSimulacrosCount} tests (${isWeekly ? '7d' : '30d'})`,
        tone:
          input.studySimulacrosCount > 0 && input.studyAvgScore >= 5
            ? 'emerald'
            : 'sky',
      },
    ],
    lineChart:
      chronoWeights.length > 0
        ? {
            title: `Curva de peso acumulada (${chronoWeights.length} pesajes)`,
            subtitle:
              chronoWeights.length >= 2
                ? `${startWeight.toFixed(1)} → ${input.currentWeightKg.toFixed(1)} kg`
                : `${input.currentWeightKg.toFixed(1)} kg`,
            points: chronoWeights.map((p) => ({ label: p.label, value: p.value })),
            targetValue: input.targetWeightKg,
            targetLabel: `Meta ${input.targetWeightKg.toFixed(1)} kg`,
            unit: 'kg',
            accent: isWeekly ? 'emerald' : 'amber',
          }
        : undefined,
    bars: [
      {
        label: `Cumplimiento horario evaluado (${isWeekly ? '7 días' : '30 días'})`,
        value: periodMetric.pct,
        max: 100,
        valueLabel: periodMetric.hasData
          ? `${periodMetric.done}/${periodMetric.evaluated} (${periodMetric.pct}%)`
          : 'Sin registros',
        tone: 'sky',
      },
      {
        label: 'Nota media de estudio',
        value: Math.max(0, input.studyAvgScore),
        max: 10,
        valueLabel:
          input.studySimulacrosCount > 0 ? `${input.studyAvgScore.toFixed(2)} / 10` : '— / 10',
        tone:
          input.studySimulacrosCount > 0 && input.studyAvgScore >= 5
            ? 'emerald'
            : 'sky',
      },
    ],
    footerNote: `Resumen ${input.period} · Plan CNP para Raúl`,
    fileName: `resumen-${input.period}-raul-${input.dateIso}.png`,
  };

  return {
    kind: isWeekly ? 'weekly_summary' : 'monthly_summary',
    title: isWeekly ? 'Enviar resumen semanal a Raúl' : 'Enviar resumen mensual a Raúl',
    message,
    whatsappUrl: buildWhatsAppUrl(message),
    chartCard,
  };
}

export function formatWeeklySummaryWhatsAppMessage(
  input: Omit<PeriodSummaryInput, 'period' | 'daysWindow'>
): WhatsAppSharePayload {
  return buildPeriodSummaryWhatsAppMessage({ ...input, period: 'semanal', daysWindow: 7 });
}

export function formatMonthlySummaryWhatsAppMessage(
  input: Omit<PeriodSummaryInput, 'period' | 'daysWindow'>
): WhatsAppSharePayload {
  return buildPeriodSummaryWhatsAppMessage({ ...input, period: 'mensual', daysWindow: 30 });
}
