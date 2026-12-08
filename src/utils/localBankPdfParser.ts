import { matchFilenameToTema } from './driveTopicMatcher';
import { resolveFallbackTema, type RawBankPdfQuestion } from './bankPdfImport';

export interface LocalBankPdfParseResult {
  questions: RawBankPdfQuestion[];
  detectedTema: number;
  hasAnswerKey: boolean;
  answerKeyMatches: number;
}

type OptionLetter = 'A' | 'B' | 'C' | 'D';

interface AnswerKeyEntry {
  letter: OptionLetter;
  exp?: string;
}

const ANSWER_KEY_HEADING_RE =
  /^(?:plantilla\s+de\s+respuestas|hoja\s+de\s+respuestas|solucionario|soluciones(?:\s+del\s+test)?|respuestas\s+correctas|clave\s+de\s+respuestas|correcci[oó]n(?:\s+del\s+test)?|respuestas)\b[:.\-\s]*$/i;

const PAGE_NOISE_RE =
  /^(?:p[aá]gina\s+\d+(?:\s*(?:de|\/)\s*\d+)?|page\s+\d+(?:\s*(?:of|\/)\s*\d+)?|\d{1,3}\s*\/\s*\d{1,3}|www\.[a-z0-9.-]+\.[a-z]{2,}|©.*)$/i;

function normalizeInputText(raw: string): string {
  return String(raw || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'");
}

function detectTemaFromHeaderText(text: string): number | null {
  const head = text.slice(0, 2200);
  const patterns = [
    /\btema\s*n?[º°.]?\s*0?(\d{1,2})\b/i,
    /\btest\s+(?:del\s+)?tema\s*0?(\d{1,2})\b/i,
    /\bT\.?\s*0?(\d{1,2})\s*[-–—:.]/,
  ];
  for (const re of patterns) {
    const m = head.match(re);
    if (m) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n >= 1 && n <= 45) {
        return n;
      }
    }
  }
  return null;
}

/**
 * Splits lines that put multiple options on the same line, e.g.:
 * "a) Opción uno   b) Opción dos   c) Opción tres"
 * or "a) 4 horas. b) 6 horas. c) 24 horas."
 */
function expandInlineOptions(lines: string[]): string[] {
  const out: string[] = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      out.push('');
      continue;
    }

    const startsWithOption = /^(?:[*✓✔]|\[[xX✓]\])?\s*(?:\([a-dA-D]\)|[a-dA-D]\s*(?:\.-|[.)\-]))\s*\S/.test(
      line
    );
    const hasSpacedOpts =
      /(?:^|\s{2,})(?:[*✓✔]|\[[xX✓]\])?\s*(?:\([aA]\)|[aA][).\-])\s*\S+.*\s{2,}(?:[*✓✔]|\[[xX✓]\])?\s*(?:\([bB]\)|[bB][).\-])\s*\S+/.test(
        line
      );
    const hasSingleSpaceABC =
      startsWithOption &&
      /\s+(?:[*✓✔]|\[[xX✓]\])?\s*(?:\([bB]\)|[bB][)])\s*\S+/.test(line) &&
      /\s+(?:[*✓✔]|\[[xX✓]\])?\s*(?:\([cC]\)|[cC][)])\s*\S+/.test(line);
    const hasStemPlusInlineABC =
      !startsWithOption &&
      /\s+(?:[*✓✔]|\[[xX✓]\])?\s*(?:\([aA]\)|[aA][)])\s*\S+/.test(line) &&
      /\s+(?:[*✓✔]|\[[xX✓]\])?\s*(?:\([bB]\)|[bB][)])\s*\S+/.test(line) &&
      /\s+(?:[*✓✔]|\[[xX✓]\])?\s*(?:\([cC]\)|[cC][)])\s*\S+/.test(line);

    if (hasSpacedOpts) {
      const parts = line.split(/\s{2,}(?=(?:[*✓✔]|\[[xX✓]\])?\s*(?:\([a-dA-D]\)|[a-dA-D][).\-])\s*\S)/);
      for (const p of parts) {
        if (p.trim()) out.push(p.trim());
      }
    } else if (hasSingleSpaceABC) {
      const parts = line.split(/\s+(?=(?:[*✓✔]|\[[xX✓]\])?\s*(?:\([b-dB-D]\)|[b-dB-D][)])\s*\S)/);
      for (const p of parts) {
        if (p.trim()) out.push(p.trim());
      }
    } else if (hasStemPlusInlineABC) {
      const parts = line.split(/\s+(?=(?:[*✓✔]|\[[xX✓]\])?\s*(?:\([a-dA-D]\)|[a-dA-D][)])\s*\S)/);
      for (const p of parts) {
        if (p.trim()) out.push(p.trim());
      }
    } else {
      out.push(line);
    }
  }
  return out;
}

function parseAnswerKeyFromLines(lines: string[]): Map<number, AnswerKeyEntry> {
  const map = new Map<number, AnswerKeyEntry>();

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || PAGE_NOISE_RE.test(line)) continue;

    // Case 1: Single line with explanation, e.g. "1. B - Art. 14 CE" or "1) c (Constitución)"
    const detailed = line.match(
      /^(?:pregunta\s*)?(\d{1,3})\s*(?:[.)\-:]|\.-)\s*([a-dA-D])(?:\s*[).])?\s*(?:[-–—:(]\s*(.+))?$/i
    );
    if (detailed && detailed[3] && !/^\d{1,3}\s*[.)\-:]\s*[a-dA-D]\b/.test(detailed[3])) {
      const num = Number(detailed[1]);
      const letter = detailed[2].toUpperCase() as OptionLetter;
      if (num >= 1 && num <= 500) {
        map.set(num, {
          letter,
          exp: detailed[3].replace(/\)$/, '').trim(),
        });
        continue;
      }
    }

    // Case 2: One or more compact pairs on the same line: "1-A  2-C  3. B  4) A" or "1 A  2 B"
    const pairRegex =
      /(?:^|[\s|,;])(?:p(?:reg(?:unta)?)?\.?\s*)?(\d{1,3})\s*(?:[.)\-:=]|\.-|\s+)\s*([a-dA-D])(?=[)\s|,;.]|$)/gi;
    let m: RegExpExecArray | null;
    while ((m = pairRegex.exec(line)) !== null) {
      const num = Number(m[1]);
      const letter = m[2].toUpperCase() as OptionLetter;
      if (num >= 1 && num <= 500 && !map.has(num)) {
        map.set(num, { letter });
      }
    }
  }

  return map;
}

function isPureAnswerKeyLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  const stripped = trimmed
    .replace(
      /(?:p(?:reg(?:unta)?)?\.?\s*)?\d{1,3}\s*(?:[.)\-:=]|\.-|\s+)\s*[a-dA-D](?:\))?/gi,
      ''
    )
    .replace(/[\s|,;.\-–—/]+/g, '');
  return stripped.length === 0 && /\d/.test(trimmed) && /[a-dA-D]/.test(trimmed);
}

function splitBodyAndAnswerKey(lines: string[]): {
  bodyLines: string[];
  answerKey: Map<number, AnswerKeyEntry>;
} {
  // 1. Check explicit heading (prefer last occurrence near end of document)
  let headingIdx = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (ANSWER_KEY_HEADING_RE.test(lines[i].trim())) {
      headingIdx = i;
      break;
    }
  }

  if (headingIdx >= 0) {
    const bodyLines = lines.slice(0, headingIdx);
    const keyLines = lines.slice(headingIdx + 1);
    const keyMap = parseAnswerKeyFromLines(keyLines);
    if (keyMap.size > 0) {
      return { bodyLines, answerKey: keyMap };
    }
  }

  // 2. Check trailing block of pure answer-key lines (at least 2 pairs)
  let tailStart = lines.length;
  let pureCount = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line || PAGE_NOISE_RE.test(line)) {
      continue;
    }
    if (isPureAnswerKeyLine(line)) {
      tailStart = i;
      pureCount += 1;
    } else {
      break;
    }
  }

  if (pureCount >= 1) {
    const candidateMap = parseAnswerKeyFromLines(lines.slice(tailStart));
    if (candidateMap.size >= 2) {
      return {
        bodyLines: lines.slice(0, tailStart),
        answerKey: candidateMap,
      };
    }
  }

  return {
    bodyLines: lines,
    answerKey: new Map(),
  };
}

function cleanOptionMarker(rawText: string): { text: string; markedCorrect: boolean } {
  let text = rawText.trim();
  let markedCorrect = false;

  if (/^[*✓✔]\s*/.test(text) || /^\[[xX✓]\]\s*/.test(text)) {
    markedCorrect = true;
    text = text.replace(/^(?:[*✓✔]|\[[xX✓]\])\s*/, '').trim();
  }

  if (/\s*(?:\(correcta\)|\[correcta\]|\*\*|[*✓✔])$/i.test(text)) {
    markedCorrect = true;
    text = text.replace(/\s*(?:\(correcta\)|\[correcta\]|\*\*|[*✓✔])$/i, '').trim();
  }

  return { text, markedCorrect };
}

interface DraftQuestion {
  num: number;
  stemLines: string[];
  options: Partial<Record<OptionLetter, string>>;
  markedCorrect: OptionLetter | null;
  ref: string;
  expLines: string[];
}

// Matches "1. Texto", "1.Texto", "1.- Texto", "1) Texto", "Pregunta 1: Texto", "Pregunta nº 1", or standalone "1." / "Pregunta 1"
const QUESTION_START_RE =
  /^(?:(?:pregunta|preg\.?|n[º°]\.?)\s*(?:n[º°]\.?\s*)?)?(\d{1,3})\s*(?:\.-|[.)\-:])?\s*(.*)$/i;

const STANDALONE_QUESTION_NUM_RE =
  /^(?:(?:pregunta|preg\.?|n[º°]\.?)\s*(?:n[º°]\.?\s*)?(\d{1,3})\s*(?:\.-|[.)\-:])?|(\d{1,3})\s*(?:\.-|[.)\-:]))$/i;

// Matches "a) Texto", "a)Texto", "(a) Texto", "A. Texto", "a.- Texto", "*b) Texto", "a- Texto"
const OPTION_START_RE =
  /^([*✓✔]|\[[xX✓]\])?\s*(?:\(([a-dA-D])\)|([a-dA-D])\s*(?:\.-|[.)\-]))\s*(.+)$/;

const INLINE_ANSWER_RE =
  /^(?:respuesta(?:\s+correcta)?|soluci[oó]n|correcta|sol\.?)\s*[:=\-]\s*(?:opci[oó]n\s+)?([a-dA-D])(?:\s*[).])?(?:\s*[-–—:.]\s*(.+))?$/i;

const INLINE_EXP_RE = /^(?:explicaci[oó]n|justificaci[oó]n|comentario|nota|retroalimentaci[oó]n)\s*[:\-]\s*(.+)$/i;
const INLINE_REF_RE = /^(?:ref(?:erencia)?|normativa|base\s+legal|art[ií]culo)\s*[:\-]\s*(.+)$/i;

function letterToIdx(letter: OptionLetter): number {
  if (letter === 'B') return 1;
  if (letter === 'C') return 2;
  if (letter === 'D') return 3;
  return 0;
}

function matchOptionLine(
  line: string
): { letter: OptionLetter; text: string; markedCorrect: boolean } | null {
  const m = line.match(OPTION_START_RE);
  if (!m) return null;
  const leadingMark = Boolean(m[1]);
  const letter = (m[2] || m[3]).toUpperCase() as OptionLetter;
  const cleaned = cleanOptionMarker(m[4]);
  if (!cleaned.text) return null;
  return {
    letter,
    text: cleaned.text,
    markedCorrect: leadingMark || cleaned.markedCorrect,
  };
}

/**
 * Fallback cluster parser for test PDFs whose question numbers were stripped or rendered as bullets/icons.
 * Finds every sequential A -> B -> C option block and uses the preceding non-option lines as the stem.
 */
function parseUnnumberedOptionClusters(
  bodyLines: string[],
  answerKey: Map<number, AnswerKeyEntry>
): DraftQuestion[] {
  const drafts: DraftQuestion[] = [];
  let pendingStem: string[] = [];
  let active: DraftQuestion | null = null;
  let activeOpt: OptionLetter | null = null;
  let qCounter = 0;

  const commitActive = () => {
    if (active && active.options.A && active.options.B && active.options.C) {
      drafts.push(active);
    }
    active = null;
    activeOpt = null;
  };

  for (const rawLine of bodyLines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (active) {
      const ans = line.match(INLINE_ANSWER_RE);
      if (ans) {
        active.markedCorrect = ans[1].toUpperCase() as OptionLetter;
        if (ans[2]?.trim()) active.expLines.push(ans[2].trim());
        activeOpt = null;
        continue;
      }
      const exp = line.match(INLINE_EXP_RE);
      if (exp) {
        active.expLines.push(exp[1].trim());
        activeOpt = null;
        continue;
      }
      const ref = line.match(INLINE_REF_RE);
      if (ref) {
        active.ref = ref[1].trim();
        activeOpt = null;
        continue;
      }
    }

    const opt = matchOptionLine(line);
    if (opt) {
      if (opt.letter === 'A') {
        commitActive();
        if (pendingStem.length > 0) {
          qCounter += 1;
          active = {
            num: qCounter,
            stemLines: pendingStem.slice(-4),
            options: { A: opt.text },
            markedCorrect: opt.markedCorrect ? 'A' : null,
            ref: '',
            expLines: [],
          };
          activeOpt = 'A';
          pendingStem = [];
        }
        continue;
      }
      if (active && !active.options[opt.letter]) {
        active.options[opt.letter] = opt.text;
        if (opt.markedCorrect) active.markedCorrect = opt.letter;
        activeOpt = opt.letter;
        continue;
      }
    }

    if (active && active.options.A && active.options.B && active.options.C) {
      // Starting a new question stem after option C/D
      commitActive();
      pendingStem = [line.replace(/^\d{1,3}\s*(?:\.-|[.)\-:])?\s*/, '').trim() || line];
    } else if (active && activeOpt) {
      const cleaned = cleanOptionMarker(line);
      active.options[activeOpt] = `${active.options[activeOpt] || ''} ${cleaned.text}`.trim();
      if (cleaned.markedCorrect) active.markedCorrect = activeOpt;
    } else {
      pendingStem.push(line.replace(/^\d{1,3}\s*(?:\.-|[.)\-:])?\s*/, '').trim() || line);
      if (pendingStem.length > 5) {
        pendingStem = pendingStem.slice(-5);
      }
    }
  }

  commitActive();

  // Attach answerKey by sequential index if present
  if (answerKey.size > 0) {
    for (const d of drafts) {
      const entry = answerKey.get(d.num);
      if (entry && !d.markedCorrect) {
        d.markedCorrect = entry.letter;
      }
    }
  }

  return drafts;
}

/**
 * Deterministic, 100% local parser for selectable-text Spanish CNP / Edupol / Jurispol / Depol test PDFs.
 * Zero network calls, zero AI credits, works offline on tablet/iPhone.
 */
export function parseTestQuestionsFromPdfText(params: {
  text: string;
  fileName: string;
  temaOverride?: number | null;
}): LocalBankPdfParseResult {
  const normalized = normalizeInputText(params.text);
  const fileTema = matchFilenameToTema(params.fileName);
  const headerTema = detectTemaFromHeaderText(normalized);
  const detectedTema =
    typeof params.temaOverride === 'number' &&
    Number.isFinite(params.temaOverride) &&
    params.temaOverride >= 1 &&
    params.temaOverride <= 45
      ? Math.round(params.temaOverride)
      : fileTema ?? headerTema ?? resolveFallbackTema(params.temaOverride, params.fileName);

  const rawLines = normalized.split('\n').filter((line) => !PAGE_NOISE_RE.test(line.trim()));
  const expanded = expandInlineOptions(rawLines);
  const { bodyLines, answerKey } = splitBodyAndAnswerKey(expanded);

  const drafts: DraftQuestion[] = [];
  let current: DraftQuestion | null = null;
  let activeOption: OptionLetter | null = null;
  let inExplanation = false;

  const flushCurrent = () => {
    if (current) {
      drafts.push(current);
      current = null;
      activeOption = null;
      inExplanation = false;
    }
  };

  for (const rawLine of bodyLines) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    // Check inline answer / ref / explanation lines inside current question
    if (current) {
      const ansMatch = line.match(INLINE_ANSWER_RE);
      if (ansMatch) {
        current.markedCorrect = ansMatch[1].toUpperCase() as OptionLetter;
        if (ansMatch[2]?.trim()) {
          current.expLines.push(ansMatch[2].trim());
        }
        activeOption = null;
        inExplanation = true;
        continue;
      }

      const refMatch = line.match(INLINE_REF_RE);
      if (refMatch) {
        current.ref = refMatch[1].trim();
        activeOption = null;
        continue;
      }

      const expMatch = line.match(INLINE_EXP_RE);
      if (expMatch) {
        current.expLines.push(expMatch[1].trim());
        activeOption = null;
        inExplanation = true;
        continue;
      }
    }

    // Check option line (a), b), c), d) / (a) / A. / a.-) when inside a question
    if (current) {
      const opt = matchOptionLine(line);
      if (opt && !current.options[opt.letter]) {
        current.options[opt.letter] = opt.text;
        if (opt.markedCorrect) {
          current.markedCorrect = opt.letter;
        }
        activeOption = opt.letter;
        inExplanation = false;
        continue;
      }
    }

    // Check standalone question number header line ("1.", "1.-", "Pregunta 1", "Pregunta nº 1")
    const standaloneNum = line.match(STANDALONE_QUESTION_NUM_RE);
    if (standaloneNum) {
      const qNum = Number(standaloneNum[1] || standaloneNum[2]);
      const hasEnoughOptionsInCurrent =
        current !== null && Boolean(current.options.A && current.options.B && current.options.C);
      if (
        qNum >= 1 &&
        qNum <= 500 &&
        (current === null || hasEnoughOptionsInCurrent || qNum === current.num + 1)
      ) {
        flushCurrent();
        current = {
          num: qNum,
          stemLines: [],
          options: {},
          markedCorrect: null,
          ref: '',
          expLines: [],
        };
        continue;
      }
    }

    // Check numbered question start with inline stem text ("1. ¿Cuál...", "1.¿Cuál...", "1 ¿Cuál...")
    const qMatch = line.match(QUESTION_START_RE);
    if (qMatch) {
      const qNum = Number(qMatch[1]);
      const rest = (qMatch[2] || '').trim();
      const hasDelimiter =
        /^(?:(?:pregunta|preg\.?|n[º°]\.?)\s*(?:n[º°]\.?\s*)?)?\d{1,3}\s*(?:\.-|[.)\-:])/i.test(
          line
        );
      const hasQuestionWord = /^(?:¿|¡|[A-ZÁÉÍÓÚÑ])/.test(rest);
      const hasEnoughOptionsInCurrent =
        current !== null &&
        Boolean(current.options.A && current.options.B && current.options.C);

      const isLikelyNewQuestion =
        qNum >= 1 &&
        qNum <= 500 &&
        rest.length >= 6 &&
        (hasDelimiter || hasQuestionWord) &&
        (current === null || hasEnoughOptionsInCurrent || qNum === current.num + 1);

      if (isLikelyNewQuestion) {
        flushCurrent();
        current = {
          num: qNum,
          stemLines: [rest],
          options: {},
          markedCorrect: null,
          ref: '',
          expLines: [],
        };
        continue;
      }
    }

    // Continuation line
    if (current) {
      if (inExplanation) {
        current.expLines.push(line);
      } else if (activeOption) {
        const cleaned = cleanOptionMarker(line);
        current.options[activeOption] = `${current.options[activeOption] || ''} ${cleaned.text}`.trim();
        if (cleaned.markedCorrect) {
          current.markedCorrect = activeOption;
        }
      } else {
        current.stemLines.push(line);
      }
    }
  }

  flushCurrent();

  const validNumbered = drafts.filter(
    (d) =>
      d.stemLines.join(' ').trim().length >= 10 &&
      Boolean(d.options.A && d.options.B && d.options.C)
  );

  // Fallback to unnumbered option-cluster parser if numbered pass found 0 valid questions
  const effectiveDrafts =
    validNumbered.length > 0 ? validNumbered : parseUnnumberedOptionClusters(bodyLines, answerKey);

  const questions: RawBankPdfQuestion[] = [];
  let answerKeyMatches = 0;

  for (const draft of effectiveDrafts) {
    const enunciado = draft.stemLines.join(' ').replace(/\s+/g, ' ').trim();
    const optA = (draft.options.A || '').replace(/\s+/g, ' ').trim();
    const optB = (draft.options.B || '').replace(/\s+/g, ' ').trim();
    const optC = (draft.options.C || '').replace(/\s+/g, ' ').trim();
    const optD = (draft.options.D || '').replace(/\s+/g, ' ').trim();

    if (enunciado.length < 10 || !optA || !optB || !optC) {
      continue;
    }

    const keyEntry = answerKey.get(draft.num);
    if (keyEntry) {
      answerKeyMatches += 1;
    }

    const correctLetter: OptionLetter = draft.markedCorrect ?? keyEntry?.letter ?? 'A';
    const finalA = optA;
    const finalB = optB;
    let finalC = optC;
    let correctaIdx: 0 | 1 | 2 = 0;

    if (correctLetter === 'D' && optD) {
      finalC = optD;
      correctaIdx = 2;
    } else {
      const idx = letterToIdx(correctLetter);
      correctaIdx = idx === 1 ? 1 : idx === 2 ? 2 : 0;
    }

    const expParts = [...draft.expLines];
    if (keyEntry?.exp) {
      expParts.push(keyEntry.exp);
    }

    questions.push({
      tema: detectedTema,
      enunciado,
      opcionA: finalA,
      opcionB: finalB,
      opcionC: finalC,
      correcta: correctaIdx,
      ref: draft.ref,
      exp: expParts.join(' ').replace(/\s+/g, ' ').trim(),
    });
  }

  return {
    questions,
    detectedTema,
    hasAnswerKey: answerKey.size > 0,
    answerKeyMatches,
  };
}
