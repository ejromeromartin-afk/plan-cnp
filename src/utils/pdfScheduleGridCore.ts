import type { ScheduleBlock } from '../types/schedule';
import type {
  DayKey,
  WeeklyTrainingDayPlan,
  WeeklyTrainingExercise,
  WeeklyTrainingPlan,
} from '../types/training';
import {
  classifyScheduleBlockCategory,
  cleanCellTitle,
  normalizeParsedColumnSchedule,
  type NormalizedColumnScheduleResult,
  type StrictColumnScheduleBlock,
  type StrictWeeklyColumnSchedule,
} from './scheduleColumnParser.ts';
import { normalizeTimeHHMM, ORDERED_DAY_KEYS, timeToMinutes } from './scheduleUtils.ts';
import {
  DAY_FULL_LABELS,
  DAY_KEYS_ORDER,
  normalizeParsedWeeklyTrainingPlan,
  type NormalizedWeeklyTrainingResult,
} from './weeklyTrainingPlan.ts';

export interface PdfTextBoxItem {
  str: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfRectBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface ExtractedPdfScheduleGrid {
  scheduleResult: NormalizedColumnScheduleResult;
  trainingResult: NormalizedWeeklyTrainingResult | null;
  columnSummaryText: string;
  footerText: string;
  confidence: 'exact_grid' | 'none';
}

function stripAccents(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function matchDayHeader(text: string): DayKey | null {
  const norm = stripAccents(text).trim();
  const m = norm.match(
    /^(lunes|martes|miercoles|jueves|viernes|sabado|domingo)(?:\s+\d{1,2}(?:[\/\-]\d{1,2})?)?$/i
  );
  if (!m) return null;
  const word = m[1].toLowerCase();
  if (
    word === 'lunes' ||
    word === 'martes' ||
    word === 'miercoles' ||
    word === 'jueves' ||
    word === 'viernes' ||
    word === 'sabado' ||
    word === 'domingo'
  ) {
    return word;
  }
  return null;
}

function parseTimeSlotRange(text: string): { start: string; end: string } | null {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const m = clean.match(/^(\d{1,2}[:.]\d{2})\s*[-–—a]\s*(\d{1,2}[:.]\d{2})$/i);
  if (!m) return null;
  const start = normalizeTimeHHMM(m[1].replace('.', ':'), '');
  const end = normalizeTimeHHMM(m[2].replace('.', ':'), '');
  if (!start || !end) return null;
  if (timeToMinutes(end) <= timeToMinutes(start)) return null;
  return { start, end };
}

function deduplicateBoxes(boxes: PdfRectBox[], tol = 2.0): PdfRectBox[] {
  const out: PdfRectBox[] = [];
  for (const b of boxes) {
    const exists = out.some(
      (u) =>
        Math.abs(u.x1 - b.x1) <= tol &&
        Math.abs(u.y1 - b.y1) <= tol &&
        Math.abs(u.x2 - b.x2) <= tol &&
        Math.abs(u.y2 - b.y2) <= tol
    );
    if (!exists) out.push(b);
  }
  return out;
}

function joinCellTextItems(items: PdfTextBoxItem[]): string {
  if (items.length === 0) return '';
  // Group items into visual lines (y within 3.5pt), top-to-bottom (higher y first in PDF coords)
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(b.y - a.y) > 3.5) return b.y - a.y;
    return a.x - b.x;
  });

  const lines: string[] = [];
  let curLine = '';
  let curY: number | null = null;
  let lastRight = -1;

  for (const it of sorted) {
    const s = it.str.trim();
    if (!s) continue;
    if (curY !== null && Math.abs(it.y - curY) > 3.5) {
      if (curLine.trim()) lines.push(curLine.trim());
      curLine = s;
      curY = it.y;
      lastRight = it.x + it.w;
    } else {
      if (curLine && !curLine.endsWith(' ') && !s.startsWith(' ')) {
        const gap = lastRight >= 0 ? it.x - lastRight : 2;
        curLine += gap > 0.8 ? ` ${s}` : s;
      } else {
        curLine += s;
      }
      if (curY === null) curY = it.y;
      lastRight = Math.max(lastRight, it.x + it.w);
    }
  }
  if (curLine.trim()) lines.push(curLine.trim());
  return cleanCellTitle(lines.join(' '));
}

function groupTextLinesByY(items: PdfTextBoxItem[], yTol = 4.0): string[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(b.y - a.y) > yTol) return b.y - a.y;
    return a.x - b.x;
  });

  const lines: string[] = [];
  let current = '';
  let lineY: number | null = null;
  let lastRight = -1;

  for (const it of sorted) {
    const s = it.str.trim();
    if (!s) continue;
    if (lineY !== null && Math.abs(it.y - lineY) > yTol) {
      if (current.trim()) lines.push(current.trim());
      current = s;
      lineY = it.y;
      lastRight = it.x + it.w;
    } else {
      if (current && !current.endsWith(' ') && !s.startsWith(' ')) {
        const gap = lastRight >= 0 ? it.x - lastRight : 2;
        current += gap > 0.6 ? ` ${s}` : s;
      } else {
        current += s;
      }
      if (lineY === null) lineY = it.y;
      lastRight = Math.max(lastRight, it.x + it.w);
    }
  }
  if (current.trim()) lines.push(current.trim());
  return lines;
}

/**
 * Parses a compact linear training summary (e.g. Page 1 footer box
 * "Detalle lineal de entrenamientos: Lun 28: ... Mar 29 (Fuerza A): ... Mié 30 (Pistas): ... Jue 31 (Fuerza B): ... Sáb 2: ...")
 * crossed with the 7-day schedule blocks into a complete structured WeeklyTrainingPlan.
 */
export function parseLinearTrainingDetailText(
  detailText: string,
  scheduleDays: Record<DayKey, ScheduleBlock[]>
): NormalizedWeeklyTrainingResult | null {
  const normalizedText = String(detailText || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Locate day markers such as "Lun 28:", "Mar 29 (Fuerza A):", "Mié 30 (Pistas):", "Jue 31 (Fuerza B ...):", "Vie 1:", "Sáb 2:", "Dom 3:"
  const dayMarkerRe =
    /\b(Lunes|Lun\.?|Martes|Mar\.?|Mi[eé]rcoles|Mi[eé]\.?|Jueves|Jue\.?|Viernes|Vie\.?|S[aá]bado|S[aá]b\.?|Domingo|Dom\.?)(?:\s+\d{1,2})?(?:\s*\(([^)]{1,70})\))?\s*:/gi;

  interface DaySegment {
    dayKey: DayKey;
    parenTag: string;
    body: string;
  }

  const matches: Array<{ index: number; end: number; dayKey: DayKey; parenTag: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = dayMarkerRe.exec(normalizedText)) !== null) {
    const rawDay = stripAccents(m[1]).replace(/\.$/, '');
    let dayKey: DayKey | null = null;
    if (rawDay === 'lunes' || rawDay === 'lun') dayKey = 'lunes';
    else if (rawDay === 'martes' || rawDay === 'mar') dayKey = 'martes';
    else if (rawDay === 'miercoles' || rawDay === 'mie') dayKey = 'miercoles';
    else if (rawDay === 'jueves' || rawDay === 'jue') dayKey = 'jueves';
    else if (rawDay === 'viernes' || rawDay === 'vie') dayKey = 'viernes';
    else if (rawDay === 'sabado' || rawDay === 'sab') dayKey = 'sabado';
    else if (rawDay === 'domingo' || rawDay === 'dom') dayKey = 'domingo';
    if (!dayKey) continue;
    matches.push({
      index: m.index,
      end: m.index + m[0].length,
      dayKey,
      parenTag: (m[2] || '').trim(),
    });
  }

  const segmentsByDay: Partial<Record<DayKey, DaySegment>> = {};
  for (let i = 0; i < matches.length; i += 1) {
    const cur = matches[i];
    const next = matches[i + 1];
    const rawBody = normalizedText
      .slice(cur.end, next ? next.index : normalizedText.length)
      .replace(/\s*\.\s*$/, '')
      .trim();
    if (rawBody.length >= 4) {
      segmentsByDay[cur.dayKey] = {
        dayKey: cur.dayKey,
        parenTag: cur.parenTag,
        body: rawBody,
      };
    }
  }

  const hasAnyDetailSegment = Object.keys(segmentsByDay).length >= 2;
  const hasAnyScheduleEntreno = DAY_KEYS_ORDER.some((dk) =>
    (scheduleDays[dk] || []).some((b) => b.category === 'entreno')
  );
  if (!hasAnyDetailSegment && !hasAnyScheduleEntreno) {
    return null;
  }

  const parseStrengthExercisesFromLine = (body: string): WeeklyTrainingExercise[] => {
    const exercises: WeeklyTrainingExercise[] = [];
    // Split on arrows (→) which denote phases: Warmup → Rack: ... → Máquinas: ...
    const arrowParts = body
      .split(/\s*(?:→|->)\s*/)
      .map((p) => p.trim())
      .filter(Boolean);

    const pushParsedItem = (bloque: string, rawChunk: string) => {
      const chunk = rawChunk.replace(/^[,;+\s]+|[,;.\s]+$/g, '').trim();
      if (!chunk || chunk.length < 3) return;

      // Extract optional rest/note in parentheses e.g. "(2')", "(1'45\")", "(<135 lpm)"
      let descanso = '';
      let claveTecnica = '';
      const parenMatch = chunk.match(/\(([^)]+)\)\s*$/);
      let mainText = chunk;
      if (parenMatch) {
        const inside = parenMatch[1].trim();
        if (/^\d+['’]\d{0,2}["″]?$|^\d{2,3}\s*(?:s|seg|"|'')$/i.test(inside)) {
          descanso = inside;
        } else {
          claveTecnica = inside;
        }
        mainText = chunk.slice(0, parenMatch.index).trim();
      }

      // Pattern 1: "Dominadas 4×4–5", "Dominadas pausa 1\" CNP 5×4", "Face Pull 3×12–15", "Agarre 2×35–40\""
      const srMatch = mainText.match(
        /^(.+?)\s+(\d{1,2}\s*[x×]\s*\d{1,3}(?:\s*[-–]\s*\d{1,3})?(?:\s*(?:s|"|''|seg|m))?)(.*)$/i
      );
      if (srMatch && srMatch[1].trim().length >= 2) {
        const name = srMatch[1].trim();
        const seriesReps = srMatch[2].replace(/\s+/g, '');
        const extra = srMatch[3].trim();
        exercises.push({
          bloque,
          ejercicio: name,
          seriesReps,
          descanso: descanso || '1\'30"',
          claveTecnica: [extra, claveTecnica].filter(Boolean).join(' · '),
        });
        return;
      }

      // Pattern 2: Timed warmup/cooldown e.g. "15' cinta", "5' act. lumbar", "4' descarga"
      const timedMatch = mainText.match(/^(\d{1,2})\s*(?:'|’|min\.?)\s+(.+)$/i);
      if (timedMatch) {
        const rawLabel = timedMatch[2].trim();
        const capitalizedLabel = rawLabel
          ? rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1)
          : rawLabel;
        exercises.push({
          bloque,
          ejercicio: capitalizedLabel,
          seriesReps: `${timedMatch[1]} min`,
          descanso: '—',
          claveTecnica,
        });
        return;
      }

      exercises.push({
        bloque,
        ejercicio: mainText,
        seriesReps: '',
        descanso: descanso || '—',
        claveTecnica,
      });
    };

    for (let idx = 0; idx < arrowParts.length; idx += 1) {
      const part = arrowParts[idx];
      const colonMatch = part.match(/^([A-Za-zÁÉÍÓÚÑáéíóúñ\s]{2,26}):\s*(.+)$/);
      if (colonMatch) {
        const bloque = colonMatch[1].trim();
        const rest = colonMatch[2].trim();
        // Split trailing "+ Agarre 2×35–40\" + 4' descarga" cleanly
        const plusSplit = rest.split(/\s+\+\s+/);
        const commaItems = plusSplit[0]
          .split(/,(?![^()]*\))/)
          .map((s) => s.trim())
          .filter(Boolean);
        for (const item of commaItems) {
          pushParsedItem(bloque, item);
        }
        for (let p = 1; p < plusSplit.length; p += 1) {
          const extraChunk = plusSplit[p].trim();
          const subBloque = /descarga|estir|calma/i.test(extraChunk)
            ? 'Descarga'
            : /agarre|core|plancha/i.test(extraChunk)
            ? 'Core / Agarre'
            : bloque;
          pushParsedItem(subBloque, extraChunk);
        }
      } else {
        // Leading warmup/activation block joined with "+"
        const subItems = part
          .split(/\s+\+\s+/)
          .map((s) => s.trim())
          .filter(Boolean);
        for (const sub of subItems) {
          const bloque =
            idx === 0
              ? 'Calentamiento'
              : /descarga|estir|calma/i.test(sub)
              ? 'Descarga'
              : 'Principal';
          pushParsedItem(bloque, sub);
        }
      }
    }

    return exercises;
  };

  const inferLocation = (text: string, tipo: WeeklyTrainingDayPlan['tipo']): string => {
    const norm = stripAccents(text);
    if (norm.includes('paterna')) return 'Paterna';
    if (norm.includes('pistas') || norm.includes('pista')) return 'Pistas';
    if (norm.includes('turia') && norm.includes('gym')) return 'Turia / Gym';
    if (norm.includes('turia')) return 'Turia';
    if (norm.includes('gym') || norm.includes('gimnasio') || norm.includes('rack') || norm.includes('maquinas')) {
      return 'Gimnasio';
    }
    if (norm.includes('piscina') || norm.includes('sauna')) return 'Piscina / Sauna';
    if (tipo === 'Descanso') return 'Casa';
    return tipo === 'Fuerza' ? 'Gimnasio' : 'Turia / Pistas';
  };

  const pickMainIntervalMatch = (text: string): string | null => {
    const matches = Array.from(text.matchAll(/(\d+(?:\s*[-–]\s*\d+)?)\s*[x×]\s*(\d{2,4})\s*m\b/gi));
    if (matches.length === 0) return null;
    // Prefer main track intervals (longest distance, e.g. 4-5×400 m over warmup strides 3×50 m)
    matches.sort((a, b) => parseInt(b[2], 10) - parseInt(a[2], 10));
    const best = matches[0];
    return `${best[1].replace(/\s+/g, '')}×${best[2]} m`;
  };

  const extractRunSubtitle = (text: string): string => {
    const parts: string[] = [];
    const mainInterval = pickMainIntervalMatch(text);
    if (mainInterval) parts.push(mainInterval);
    const kmM = text.match(/(\d+(?:[.,]\d+)?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?\s*km)/i);
    if (kmM) parts.push(kmM[1]);
    const paceM = text.match(
      /(\d+['’]\d{2}["″]?\s*[-–]\s*\d+['’]\d{2}["″]?(?:\s*\/\s*km)?)/i
    );
    if (paceM) parts.push(paceM[1]);
    const recM = text.match(/(rec\.?\s*\d+['’]\d{2}["″]?)/i);
    if (recM) parts.push(recM[1]);
    return parts.join(' · ').slice(0, 140);
  };

  const rawPlan: Partial<Record<DayKey, Partial<WeeklyTrainingDayPlan>>> = {};

  for (const dk of DAY_KEYS_ORDER) {
    const seg = segmentsByDay[dk];
    const dayBlocks = scheduleDays[dk] || [];
    const entrenoBlock = dayBlocks.find((b) => b.category === 'entreno');
    const descansoDeportivoBlock = dayBlocks.find((b) =>
      /descanso\s+deportivo|descanso\s+total/i.test(b.title)
    );
    const horario = entrenoBlock ? `${entrenoBlock.start}-${entrenoBlock.end}` : '';
    const combined = [seg?.parenTag || '', seg?.body || '', entrenoBlock?.title || '']
      .filter(Boolean)
      .join(' ');
    const normCombined = stripAccents(combined);

    if (!seg && !entrenoBlock) {
      rawPlan[dk] = {
        tituloCorto: descansoDeportivoBlock
          ? /descanso\s+deportivo/i.test(descansoDeportivoBlock.title)
            ? 'Descanso deportivo'
            : descansoDeportivoBlock.title.slice(0, 60)
          : 'Descanso total',
        tipo: 'Descanso',
        horario: '',
        ubicacion: 'Casa',
        subtituloRitmo: descansoDeportivoBlock
          ? descansoDeportivoBlock.title
          : 'Día libre de carga física',
        descripcion: descansoDeportivoBlock
          ? `${descansoDeportivoBlock.title}. Día de recuperación y asimilación.`
          : 'Asimilación muscular y recuperación del sistema nervioso.',
        ejercicios: [],
      };
      continue;
    }

    const isStrength =
      /\b(fuerza|rack|maquinas?|dominadas|press\s+militar|press\s+pecho|remo\s+gironda|prensa|gym)\b/i.test(
        normCombined
      ) && !/\b(tirada|pistas?|400\s*m|200\s*m|\d+[.,]?\d*\s*km)\b/i.test(normCombined);

    const isRun =
      /\b(\d+(?:[.,]\d+)?\s*km|\d+\s*[x×]\s*\d{2,4}\s*m|pistas?|tirada|rodaje|paterna|series|carrera)\b/i.test(
        normCombined
      );

    if (isStrength) {
      const ejercicios = seg ? parseStrengthExercisesFromLine(seg.body) : [];
      const fuerzaTitle =
        seg?.parenTag.match(/Fuerza\s+[A-Z0-9]+/i)?.[0] ||
        entrenoBlock?.title.match(/Fuerza\s+[A-Z0-9*]+/i)?.[0] ||
        `Fuerza ${DAY_FULL_LABELS[dk]}`;
      const subNote = seg?.parenTag.includes('·')
        ? seg.parenTag.split('·').slice(1).join('·').trim()
        : '';
      const subtituloRitmo = [
        subNote,
        ejercicios.length > 0 ? `${ejercicios.length} bloques/ejercicios` : '',
      ]
        .filter(Boolean)
        .join(' · ');

      rawPlan[dk] = {
        tituloCorto: fuerzaTitle,
        tipo: 'Fuerza',
        horario,
        ubicacion: inferLocation(combined, 'Fuerza'),
        subtituloRitmo: subtituloRitmo || (entrenoBlock?.title || 'Sesión de fuerza'),
        descripcion: seg
          ? [seg.parenTag ? `${fuerzaTitle} (${seg.parenTag})` : fuerzaTitle, seg.body]
              .filter(Boolean)
              .join('\n')
          : entrenoBlock?.title || '',
        ejercicios,
      };
    } else if (isRun) {
      const isIntervals = /\b(\d+(?:\s*[-–]\s*\d+)?\s*[x×]\s*\d{2,4}\s*m|pistas?|series)\b/i.test(
        normCombined
      );
      const kmMatch = combined.match(/(\d+(?:[.,]\d+)?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?\s*km)/i);
      const mainInterval = pickMainIntervalMatch(combined);
      const tituloCorto = isIntervals && mainInterval
        ? `Pistas · ${mainInterval}`
        : normCombined.includes('paterna') && kmMatch
        ? `Paterna · ${kmMatch[1]}`
        : normCombined.includes('tirada') && kmMatch
        ? `Tirada ${kmMatch[1]}`
        : kmMatch
        ? `Carrera ${kmMatch[1]}`
        : entrenoBlock?.title.slice(0, 55) || `Carrera ${DAY_FULL_LABELS[dk]}`;

      rawPlan[dk] = {
        tituloCorto,
        tipo: 'Carrera',
        horario,
        ubicacion: inferLocation(combined, 'Carrera'),
        subtituloRitmo: extractRunSubtitle(combined) || (entrenoBlock?.title || ''),
        descripcion: seg
          ? seg.body.replace(/\s+\+\s+/g, '\n+ ')
          : entrenoBlock?.title || '',
        ejercicios: [],
      };
    } else {
      rawPlan[dk] = {
        tituloCorto: entrenoBlock?.title.slice(0, 60) || 'Recuperación activa',
        tipo: 'Recuperacion',
        horario,
        ubicacion: inferLocation(combined, 'Recuperacion'),
        subtituloRitmo: entrenoBlock?.title || '',
        descripcion: seg?.body || entrenoBlock?.title || '',
        ejercicios: [],
      };
    }
  }

  const normalized = normalizeParsedWeeklyTrainingPlan(rawPlan, scheduleDays);
  return normalized.hasTrainingPlanDetail ? normalized : null;
}

/**
 * Pure 2D geometric extractor for 7-column weekly schedule PDFs.
 * Uses exact PDF cell rectangles + text item bounding boxes so vertically merged cells
 * (rowspans like "TUTORÍA RAÚL (17:00 – 21:00)" or "Descanso total") map to exact start/end times
 * with zero cross-column bleeding.
 */
export function extractPdfScheduleFromPageGeometry(params: {
  textItems: PdfTextBoxItem[];
  boxes: PdfRectBox[];
  extraPagesText?: string;
}): ExtractedPdfScheduleGrid {
  const emptySchedule = normalizeParsedColumnSchedule({});
  const { textItems, boxes, extraPagesText = '' } = params;

  if (textItems.length < 15) {
    return {
      scheduleResult: emptySchedule,
      trainingResult: null,
      columnSummaryText: '',
      footerText: '',
      confidence: 'none',
    };
  }

  // 1. Locate the 7 day column headers aligned horizontally on the same header row
  const headerCandidates: Array<{ dayKey: DayKey; item: PdfTextBoxItem; cx: number }> = [];
  for (const item of textItems) {
    const dk = matchDayHeader(item.str);
    if (dk) {
      headerCandidates.push({ dayKey: dk, item, cx: item.x + item.w / 2 });
    }
  }

  // Cluster candidates by Y coordinate (within 8pt) and pick the row with the most distinct days (>= 5)
  let bestRow: typeof headerCandidates = [];
  for (const cand of headerCandidates) {
    const cluster = headerCandidates.filter((other) => Math.abs(other.item.y - cand.item.y) <= 8);
    const uniqueDays = new Set(cluster.map((c) => c.dayKey));
    if (uniqueDays.size > new Set(bestRow.map((c) => c.dayKey)).size) {
      bestRow = cluster;
    }
  }

  // Keep one item per distinct DayKey sorted left-to-right
  const headerByDay = new Map<DayKey, { item: PdfTextBoxItem; cx: number }>();
  for (const c of bestRow) {
    if (!headerByDay.has(c.dayKey)) {
      headerByDay.set(c.dayKey, { item: c.item, cx: c.cx });
    }
  }

  if (headerByDay.size < 5) {
    return {
      scheduleResult: emptySchedule,
      trainingResult: null,
      columnSummaryText: '',
      footerText: '',
      confidence: 'none',
    };
  }

  const orderedHeaders = Array.from(headerByDay.entries())
    .map(([dayKey, info]) => ({ dayKey, ...info }))
    .sort((a, b) => a.cx - b.cx);

  const headerY =
    orderedHeaders.reduce((acc, h) => acc + h.item.y, 0) / orderedHeaders.length;

  const uniqueBoxes = deduplicateBoxes(boxes, 2.0);

  // 2. Determine exact [x1, x2] bounds for each day column (preferring actual header cell rectangles)
  const dayColumns: Array<{ dayKey: DayKey; x1: number; x2: number; headerBottomY: number }> = [];
  for (let i = 0; i < orderedHeaders.length; i += 1) {
    const h = orderedHeaders[i];
    const matchingHeaderBox = uniqueBoxes
      .filter(
        (b) =>
          b.x1 <= h.cx + 2 &&
          b.x2 >= h.cx - 2 &&
          b.y1 <= h.item.y + 4 &&
          b.y2 >= h.item.y - 2 &&
          b.x2 - b.x1 >= 40 &&
          b.x2 - b.x1 <= 240 &&
          b.y2 - b.y1 >= 10 &&
          b.y2 - b.y1 <= 45
      )
      .sort((a, b) => (a.x2 - a.x1) - (b.x2 - b.x1))[0];

    if (matchingHeaderBox) {
      dayColumns.push({
        dayKey: h.dayKey,
        x1: matchingHeaderBox.x1,
        x2: matchingHeaderBox.x2,
        headerBottomY: matchingHeaderBox.y1,
      });
    } else {
      const prev = orderedHeaders[i - 1];
      const next = orderedHeaders[i + 1];
      const halfWidth =
        prev && next
          ? (next.cx - prev.cx) / 4
          : next
          ? (next.cx - h.cx) / 2
          : prev
          ? (h.cx - prev.cx) / 2
          : 50;
      dayColumns.push({
        dayKey: h.dayKey,
        x1: prev ? (prev.cx + h.cx) / 2 : h.cx - halfWidth,
        x2: next ? (h.cx + next.cx) / 2 : h.cx + halfWidth,
        headerBottomY: headerY - 8,
      });
    }
  }

  const firstDayX1 = Math.min(...dayColumns.map((c) => c.x1));
  const tableHeaderBottomY =
    dayColumns.reduce((acc, c) => acc + c.headerBottomY, 0) / dayColumns.length;

  // 3. Extract time-slot rows from the left "Horario" column (x < firstDayX1 + 2, y < tableHeaderBottomY)
  const rawTimeItems = textItems
    .filter((it) => it.x + it.w / 2 < firstDayX1 + 2 && it.y < tableHeaderBottomY + 2)
    .sort((a, b) => b.y - a.y);

  // Merge multi-piece time labels on the same Y line (within 3.5pt)
  const mergedTimeItems: Array<{ text: string; y: number; cx: number }> = [];
  for (const it of rawTimeItems) {
    const existing = mergedTimeItems.find((m) => Math.abs(m.y - it.y) <= 3.5);
    if (existing) {
      existing.text = `${existing.text} ${it.str.trim()}`.trim();
    } else {
      mergedTimeItems.push({ text: it.str.trim(), y: it.y, cx: it.x + it.w / 2 });
    }
  }

  interface TimeSlotRow {
    start: string;
    end: string;
    y1: number; // bottom
    y2: number; // top
    textY: number;
  }

  const parsedTimeSlots: Array<{ start: string; end: string; textY: number; cx: number }> = [];
  for (const mt of mergedTimeItems) {
    const range = parseTimeSlotRange(mt.text);
    if (range) {
      parsedTimeSlots.push({ ...range, textY: mt.y, cx: mt.cx });
    }
  }

  if (parsedTimeSlots.length < 4) {
    return {
      scheduleResult: emptySchedule,
      trainingResult: null,
      columnSummaryText: '',
      footerText: '',
      confidence: 'none',
    };
  }

  // Pair each time slot with its exact vertical cell box [y1, y2] in the Horario column
  const timeBoxes = uniqueBoxes.filter(
    (b) =>
      b.x2 <= firstDayX1 + 4 &&
      b.y2 <= tableHeaderBottomY + 3 &&
      b.x2 - b.x1 >= 30 &&
      b.y2 - b.y1 >= 8 &&
      b.y2 - b.y1 <= 120
  );

  const timeRows: TimeSlotRow[] = parsedTimeSlots.map((slot, idx) => {
    const matchingBox = timeBoxes
      .filter((b) => b.y1 <= slot.textY + 4 && b.y2 >= slot.textY - 2)
      .sort((a, b) => (a.y2 - a.y1) - (b.y2 - b.y1))[0];
    if (matchingBox) {
      return {
        start: slot.start,
        end: slot.end,
        y1: matchingBox.y1,
        y2: matchingBox.y2,
        textY: slot.textY,
      };
    }
    const prevSlot = parsedTimeSlots[idx - 1];
    const nextSlot = parsedTimeSlots[idx + 1];
    const y2 = prevSlot ? (prevSlot.textY + slot.textY) / 2 : tableHeaderBottomY;
    const y1 = nextSlot ? (slot.textY + nextSlot.textY) / 2 : slot.textY - 12;
    return { start: slot.start, end: slot.end, y1, y2, textY: slot.textY };
  });

  const tableBottomY = Math.min(...timeRows.map((r) => r.y1));

  // 4. For each day column, find all exact cell boxes spanning [tableBottomY..tableHeaderBottomY]
  const rawStrictSchedule: StrictWeeklyColumnSchedule = {
    lunes: [],
    martes: [],
    miercoles: [],
    jueves: [],
    viernes: [],
    sabado: [],
    domingo: [],
  };

  let totalMatchedCellBoxes = 0;

  for (const col of dayColumns) {
    const colWidth = col.x2 - col.x1;
    // Candidate cell rectangles strictly matching this column's X span and inside table Y range
    let colBoxes = uniqueBoxes
      .filter(
        (b) =>
          Math.abs(b.x1 - col.x1) <= 5 &&
          Math.abs(b.x2 - col.x2) <= 5 &&
          b.y2 <= tableHeaderBottomY + 3 &&
          b.y1 >= tableBottomY - 4 &&
          b.y2 - b.y1 >= 8
      )
      .sort((a, b) => b.y2 - a.y2);

    // Filter out any outer wrapper box that strictly contains >= 2 smaller non-overlapping boxes
    colBoxes = colBoxes.filter((outer) => {
      const innerCount = colBoxes.filter(
        (inner) =>
          inner !== outer &&
          inner.y1 >= outer.y1 - 1.5 &&
          inner.y2 <= outer.y2 + 1.5 &&
          (inner.y2 - inner.y1) < (outer.y2 - outer.y1) - 4
      ).length;
      return innerCount < 2;
    });

    if (colBoxes.length === 0) {
      continue;
    }

    totalMatchedCellBoxes += colBoxes.length;

    const colItems = textItems.filter((it) => {
      const cx = it.x + it.w / 2;
      return (
        cx >= col.x1 - 2 &&
        cx <= col.x2 + 2 &&
        it.w <= colWidth + 14 &&
        it.y <= tableHeaderBottomY + 2 &&
        it.y >= tableBottomY - 2
      );
    });

    const blocks: StrictColumnScheduleBlock[] = [];
    for (const box of colBoxes) {
      const cellItems = colItems.filter((it) => {
        const cy = it.y + Math.max(0, it.h) * 0.35;
        return cy >= box.y1 - 1.5 && cy <= box.y2 + 1.5;
      });
      const titulo = joinCellTextItems(cellItems);
      if (!titulo || titulo.length < 2) continue;

      // Map this cell box [y1, y2] onto every time-slot row it overlaps meaningfully (> 40% of row height)
      const overlappedRows = timeRows.filter((row) => {
        const overlap = Math.min(box.y2, row.y2) - Math.max(box.y1, row.y1);
        const rowH = Math.max(1, row.y2 - row.y1);
        return overlap >= rowH * 0.4;
      });

      if (overlappedRows.length === 0) continue;

      const inicio = overlappedRows[0].start;
      const fin = overlappedRows[overlappedRows.length - 1].end;
      const categoria = classifyScheduleBlockCategory(titulo);
      blocks.push({ inicio, fin, titulo, categoria });
    }

    rawStrictSchedule[col.dayKey] = blocks;
  }

  const scheduleResult = normalizeParsedColumnSchedule(rawStrictSchedule);

  // Extract footer / notes below the table (e.g. "Detalle lineal de entrenamientos: ...")
  const footerItems = textItems.filter(
    (it) => it.y < tableBottomY - 3 && it.y > 38 // Exclude bottom page-number footer line
  );
  const footerLines = groupTextLinesByY(footerItems, 4.5);
  const footerText = footerLines.join('\n').trim();

  const combinedTrainingSource = [footerText, extraPagesText].filter(Boolean).join('\n').trim();
  const trainingResult =
    scheduleResult.activeDays.length >= 5
      ? parseLinearTrainingDetailText(combinedTrainingSource, scheduleResult.days)
      : null;

  // Build clean column-by-column summary text (useful as clean context for Gemini on multi-page PDFs)
  const columnSummaryLines: string[] = [];
  for (const dk of ORDERED_DAY_KEYS) {
    const blocks = scheduleResult.schedule[dk];
    if (!blocks || blocks.length === 0) continue;
    columnSummaryLines.push(
      `${DAY_FULL_LABELS[dk].toUpperCase()}: ` +
        blocks.map((b) => `${b.inicio}-${b.fin} ${b.titulo}`).join(' | ')
    );
  }
  if (footerText) {
    columnSummaryLines.push(`NOTAS/DETALLE PÁGINA 1: ${footerText}`);
  }

  const isExactGrid =
    totalMatchedCellBoxes >= 20 &&
    scheduleResult.activeDays.length >= 5 &&
    scheduleResult.totalBlocks >= 15;

  return {
    scheduleResult,
    trainingResult,
    columnSummaryText: columnSummaryLines.join('\n'),
    footerText,
    confidence: isExactGrid ? 'exact_grid' : 'none',
  };
}
