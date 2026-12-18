import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  extractFriendlyGeminiError,
  isTransientGeminiError,
} from '../utils/geminiErrorUtils.ts';
import {
  buildAvailableModelChain,
  computeModelCooldownMs,
  PRIMARY_GEMINI_MODEL,
  shouldFallbackToNextModel,
} from '../utils/geminiModelPolicy.ts';
import {
  detectExpired2026Provision,
  evaluateSingleValidOptionRule,
  isOrthographyOrGrammarQuestion,
  normalizeImportTypography,
  preCleanOption,
  preCleanStem,
  preserveOriginalOrthographyOptions,
} from '../utils/importAuditPipeline.ts';
import {
  parseReauditResultsJson,
  splitBatchInHalf,
} from '../utils/reauditJsonParser.ts';
import {
  enforceDependentOptionRule,
  normalizeStudyBlock,
} from '../utils/studyQuestionV2.ts';
import { TEMARIO } from '../data/studyData.ts';
import {
  MISSING_GEMINI_KEY_ERROR_CODE,
  MISSING_GEMINI_KEY_USER_MESSAGE,
  resolveServerGeminiApiKey,
} from './geminiServerEnv.ts';

const COMPACT_TEMARIO_INDEX = TEMARIO.map((t) => `T${t.num}: ${t.titulo}`).join(' | ');

interface InputBankQuestion {
  id: string;
  bloque: 'TEORIA' | 'INGLES' | 'PSICOTECNICOS';
  tema: number | null;
  enunciado: string;
  opciones: [
    { texto: string; esCorrecta: boolean },
    { texto: string; esCorrecta: boolean },
    { texto: string; esCorrecta: boolean },
  ];
  storedCorrecta: 0 | 1 | 2;
  permitirBarajado: boolean;
  retroalimentacion: string;
  actualizadaBOE: boolean;
  origen: string;
}

interface RawReauditResult {
  id?: string;
  bloque?: string;
  tema?: number | null;
  enunciado?: string;
  opcionA?: string;
  opcionB?: string;
  opcionC?: string;
  analisisOpciones?: string;
  cumpleEnunciadoA?: boolean;
  cumpleEnunciadoB?: boolean;
  cumpleEnunciadoC?: boolean;
  correcta?: number;
  claveCorregida?: boolean;
  motivoCambioClave?: string;
  textoActualizado?: boolean;
  motivoActualizacion?: string;
  actualizadaBOE?: boolean;
  notaActualizacion?: string;
  anulable?: boolean;
  motivoAnulable?: string;
  retroalimentacion?: string;
}

export interface ReauditHandlerResponse {
  status: number;
  body: Record<string, unknown>;
}

const modelCooldownUntil = new Map<string, number>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createGeminiClient(): GoogleGenAI | null {
  const { apiKey } = resolveServerGeminiApiKey();
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function generateReauditWithFallback(
  ai: GoogleGenAI,
  contents: string,
  responseSchema: Record<string, unknown>
): Promise<{ text: string; modelUsed: string }> {
  const modelsToTry = buildAvailableModelChain(undefined, modelCooldownUntil, Date.now());
  let lastError: unknown = null;

  for (let mIdx = 0; mIdx < modelsToTry.length; mIdx += 1) {
    const model = modelsToTry[mIdx];
    const maxAttempts = mIdx === 0 ? 2 : 1;
    const config: Record<string, unknown> = {
      maxOutputTokens: 16384,
      responseMimeType: 'application/json',
      responseSchema,
    };
    if (model === PRIMARY_GEMINI_MODEL) {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const result = await ai.models.generateContent({
          model,
          contents,
          config,
        });
        if (modelCooldownUntil.has(model)) {
          modelCooldownUntil.delete(model);
        }
        return {
          text: (result.text ?? '').trim(),
          modelUsed: model,
        };
      } catch (err) {
        lastError = err;
        const transient = isTransientGeminiError(err);
        const canFallback = shouldFallbackToNextModel(err);
        const cooldownMs = computeModelCooldownMs(err);

        if (cooldownMs > 0) {
          modelCooldownUntil.set(model, Date.now() + cooldownMs);
        }

        if (!canFallback) {
          throw err;
        }

        if (cooldownMs > 0 || !transient) {
          break;
        }

        if (attempt < maxAttempts) {
          await sleep(800 * attempt);
        }
      }
    }
  }

  throw lastError;
}

function buildReauditPrompt(chunk: InputBankQuestion[]): string {
  return [
    'Eres un auditor experto integral de la oposición a Policía Nacional (Escala Básica, 45 temas oficiales, convocatoria 2026).',
    'Vas a RE-AUDITAR preguntas YA GUARDADAS en el banco del opositor. Tu misión es detectar errores de clave, erratas graves, normativa desfasada en 2026 o preguntas anulables SIN inventar cambios innecesarios.',
    '',
    'CRITERIOS POR ÁREA DEL TEMARIO (45 TEMAS — NO SOLO BOE):',
    '- BLOQUE A · CIENCIAS JURÍDICAS (Temas 1–26): contrastar con la literalidad vigente en el BOE 2026 citando ley y artículo exacto (RD 207/2024, Orden INT/859/2023, RD 1155/2024, LO 1/2025 Tribunales de Instancia, RD 726/2020, LO 7/2021, art. 54 Ley 40/2015, art. 23.3 LO 7/2021 vs LO 3/2018, art. 5 LO 2/1986, art. 4.2 LO 1/2004, art. 53 LO 4/2000, CE, CP, LECrim, TREBEP, LO 4/2015).',
    '- BLOQUE B · CIENCIAS SOCIALES (Temas 27–37): contrastar con doctrina consolidada y organismos de referencia (ONU, INE, OMS, autores del temario de Sociología, Geografía, Criminología, Drogodependencias, Desarrollo Sostenible) SIN exigir ni inventar artículos del BOE.',
    '- BLOQUE C · TÉCNICO-CIENTÍFICAS Y LENGUA (Temas 36–45): contrastar con sus fuentes oficiales (RAE/NGLE/OLE en Gramática y Ortografía, RGV y RGC RD 1428/2003 arts. 67 y 70, Reglamento de Armas RD 137/1993 y RD 726/2020, estándares OSI/TCP-IP, ciberseguridad y técnica policial).',
    '',
    'REGLAS ESTRICTAS DE RESOLUCIÓN INDEPENDIENTE DESDE CERO:',
    '1) NO DES POR BUENA la opción marcada actualmente (storedCorrecta). Evalúa opcionA, opcionB y opcionC POR SEPARADO en "analisisOpciones" (muy breve, 1 frase) y rellena "cumpleEnunciadoA", "cumpleEnunciadoB" y "cumpleEnunciadoC".',
    '2) ANULABLE OBLIGATORIA: marca anulable=true si:',
    '   - 0 opciones cumplen lo que exige el enunciado (ej. pide la incorrecta y las tres son verdaderas).',
    '   - Más de 1 opción (2 o 3) cumple lo que exige el enunciado.',
    '   - Depende de un plazo legal ya vencido en 2026 (ej. Disposición Adicional 8ª de la Ley 20/2022 de Memoria Democrática, cerrada en octubre de 2025).',
    '   - Falta un texto, imagen o supuesto imprescindible para responder.',
    '3) CLAVE_CORREGIDA: si exactamente 1 opción cumple el enunciado y NO coincide con storedCorrecta, marca claveCorregida=true, pon correcta en el índice real (0, 1 o 2) y explica el error en motivoCambioClave + retroalimentacion.',
    '4) ACTUALIZADA: si el enunciado o alguna opción tiene una errata grave o normativa/dato desfasado en 2026 (y tiene arreglo directo), marca textoActualizado=true, ofrece la redacción corregida en enunciado/opcionA/opcionB/opcionC y explica qué cambió en motivoActualizacion (pon actualizadaBOE=true solo si hubo actualización normativa BOE 2026). Si NO necesita cambios de redacción (textoActualizado=false), deja enunciado, opcionA, opcionB y opcionC como cadena vacía "" para ahorrar tokens.',
    '5) PROTECCIÓN ABSOLUTA DE ORTOGRAFÍA/GRAMÁTICA: si la pregunta evalúa ortografía, acentuación, grafía, tildes o léxico (ej. "correctamente escrita", "incorrectamente escrita", "error ortográfico", "acentuada", "palabra llana", Temas 36–37), PROHIBIDO corregir faltas intencionadas que forman parte del ejercicio (deja textoActualizado=false).',
    '6) COMPROBACIÓN OBLIGATORIA DE TEMA (1–45): muchas preguntas de simulacros vienen mal etiquetadas (p. ej. preguntas de Código Civil T1, LECrim T21, TREBEP T6 o DGP T8 metidas por error en T10). Comprueba SIEMPRE el tema real según los 45 temas oficiales y devuelve el número correcto en "tema" (1..45 para TEORIA, null para INGLES/PSICOTECNICOS). Si cambias el tema, indícalo brevemente en notaActualizacion.',
    '7) Sé CONCISO (1-2 frases máximo en analisisOpciones y retroalimentacion) y devuelve exactamente un objeto por cada "id" de entrada sin omitir ninguno.',
    '',
    `ÍNDICE OFICIAL 45 TEMAS CNP: ${COMPACT_TEMARIO_INDEX}`,
    '',
    'LOTE DE PREGUNTAS EXISTENTES A RE-AUDITAR (JSON):',
    JSON.stringify(
      chunk.map((q) => ({
        id: q.id,
        bloque: q.bloque,
        tema: q.tema,
        enunciado: q.enunciado,
        opcionA: q.opciones[0].texto,
        opcionB: q.opciones[1].texto,
        opcionC: q.opciones[2].texto,
        storedCorrecta: q.storedCorrecta,
        retroalimentacionActual: q.retroalimentacion.slice(0, 220),
      }))
    ),
  ].join('\n');
}

const REAUDIT_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    results: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          bloque: { type: Type.STRING },
          tema: { type: Type.INTEGER, nullable: true },
          enunciado: { type: Type.STRING },
          opcionA: { type: Type.STRING },
          opcionB: { type: Type.STRING },
          opcionC: { type: Type.STRING },
          analisisOpciones: { type: Type.STRING },
          cumpleEnunciadoA: { type: Type.BOOLEAN },
          cumpleEnunciadoB: { type: Type.BOOLEAN },
          cumpleEnunciadoC: { type: Type.BOOLEAN },
          correcta: { type: Type.INTEGER },
          claveCorregida: { type: Type.BOOLEAN },
          motivoCambioClave: { type: Type.STRING },
          textoActualizado: { type: Type.BOOLEAN },
          motivoActualizacion: { type: Type.STRING },
          actualizadaBOE: { type: Type.BOOLEAN },
          notaActualizacion: { type: Type.STRING },
          anulable: { type: Type.BOOLEAN },
          motivoAnulable: { type: Type.STRING },
          retroalimentacion: { type: Type.STRING },
        },
        required: [
          'id',
          'bloque',
          'analisisOpciones',
          'cumpleEnunciadoA',
          'cumpleEnunciadoB',
          'cumpleEnunciadoC',
          'correcta',
          'claveCorregida',
          'textoActualizado',
          'actualizadaBOE',
          'anulable',
          'retroalimentacion',
        ],
      },
    },
  },
  required: ['results'],
};

/**
 * Shared server-side handler for `/api/study/reaudit-bank-batch`.
 * Used by both Express (`server.ts`) and the Vercel serverless function (`api/study/reaudit-bank-batch.ts`).
 */
export async function handleReauditBankBatch(rawBody: unknown): Promise<ReauditHandlerResponse> {
  try {
    const bodyObj =
      typeof rawBody === 'string'
        ? (JSON.parse(rawBody) as { questions?: unknown })
        : (rawBody as { questions?: unknown } | null | undefined);
    const questions = bodyObj?.questions;

    if (!Array.isArray(questions) || questions.length === 0) {
      return {
        status: 400,
        body: { ok: false, error: 'Se requiere un lote de preguntas existentes para re-auditar.' },
      };
    }

    const ai = createGeminiClient();
    if (!ai) {
      return {
        status: 503,
        body: {
          ok: false,
          errorCode: MISSING_GEMINI_KEY_ERROR_CODE,
          error: MISSING_GEMINI_KEY_USER_MESSAGE,
        },
      };
    }

    const batchInput: InputBankQuestion[] = [];
    for (let i = 0; i < Math.min(questions.length, 15); i += 1) {
      const rawQ = questions[i] as Record<string, unknown> | null;
      if (!rawQ || typeof rawQ !== 'object') continue;
      const id = typeof rawQ.id === 'string' && rawQ.id.trim() ? rawQ.id.trim() : '';
      const enunciado = typeof rawQ.enunciado === 'string' ? rawQ.enunciado.trim() : '';
      const rawOpts = Array.isArray(rawQ.opciones) ? rawQ.opciones : [];
      if (!id || enunciado.length < 5 || rawOpts.length !== 3) continue;

      const mappedOpts = rawOpts.map((o) => {
        if (o && typeof o === 'object') {
          const obj = o as Record<string, unknown>;
          return {
            texto: String(obj.texto || '').trim(),
            esCorrecta: Boolean(obj.esCorrecta),
          };
        }
        return { texto: String(o || '').trim(), esCorrecta: false };
      }) as [
        { texto: string; esCorrecta: boolean },
        { texto: string; esCorrecta: boolean },
        { texto: string; esCorrecta: boolean },
      ];
      if (mappedOpts.some((o) => !o.texto)) continue;

      const storedIdx = mappedOpts.findIndex((o) => o.esCorrecta);
      const storedCorrecta: 0 | 1 | 2 = storedIdx === 1 ? 1 : storedIdx === 2 ? 2 : 0;
      const bloque = normalizeStudyBlock(rawQ.bloque, 'TEORIA');
      const tema =
        bloque === 'TEORIA' &&
        typeof rawQ.tema === 'number' &&
        Number.isFinite(rawQ.tema) &&
        rawQ.tema >= 1 &&
        rawQ.tema <= 45
          ? Math.round(rawQ.tema)
          : bloque === 'TEORIA'
            ? 1
            : null;

      batchInput.push({
        id,
        bloque,
        tema,
        enunciado,
        opciones: mappedOpts,
        storedCorrecta,
        permitirBarajado: rawQ.permitirBarajado !== false,
        retroalimentacion: typeof rawQ.retroalimentacion === 'string' ? rawQ.retroalimentacion : '',
        actualizadaBOE: Boolean(rawQ.actualizadaBOE),
        origen: typeof rawQ.origen === 'string' && rawQ.origen.trim() ? rawQ.origen.trim() : 'Banco',
      });
    }

    if (batchInput.length === 0) {
      return {
        status: 400,
        body: { ok: false, error: 'Ninguna pregunta del lote tiene formato válido v2.' },
      };
    }

    const inputById = new Map<string, InputBankQuestion>();
    batchInput.forEach((q) => inputById.set(q.id, q));

    const executeReauditChunk = async (
      chunk: InputBankQuestion[],
      depth: number
    ): Promise<{ results: RawReauditResult[]; modelUsed: string }> => {
      try {
        const response = await generateReauditWithFallback(
          ai,
          buildReauditPrompt(chunk),
          REAUDIT_RESPONSE_SCHEMA
        );
        const results = parseReauditResultsJson<RawReauditResult>(response.text);
        return {
          results,
          modelUsed: response.modelUsed || PRIMARY_GEMINI_MODEL,
        };
      } catch (chunkErr) {
        const canSplit =
          chunk.length >= 4 && depth < 2 && shouldFallbackToNextModel(chunkErr);
        if (canSplit) {
          const [left, right] = splitBatchInHalf(chunk);
          const leftRes = await executeReauditChunk(left, depth + 1);
          await sleep(350);
          const rightRes = await executeReauditChunk(right, depth + 1);
          return {
            results: [...leftRes.results, ...rightRes.results],
            modelUsed: rightRes.modelUsed || leftRes.modelUsed,
          };
        }
        throw chunkErr;
      }
    };

    const { results: rawResults, modelUsed } = await executeReauditChunk(batchInput, 0);
    if (rawResults.length === 0) {
      return {
        status: 502,
        body: { ok: false, error: 'Gemini no devolvió resultados para este lote de re-auditoría.' },
      };
    }

    const auditedItems = rawResults
      .map((item, idx) => {
        const orig = (item.id && inputById.get(item.id)) || batchInput[idx];
        if (!orig) return null;

        const bloque = normalizeStudyBlock(item.bloque, orig.bloque);
        const tema =
          bloque === 'TEORIA'
            ? typeof item.tema === 'number' &&
              Number.isFinite(item.tema) &&
              item.tema >= 1 &&
              item.tema <= 45
              ? Math.round(item.tema)
              : orig.tema ?? 1
            : null;

        const preserveOrthography = isOrthographyOrGrammarQuestion(orig.enunciado, tema ?? orig.tema);
        const baseCorrecta: 0 | 1 | 2 =
          item.correcta === 1 ? 1 : item.correcta === 2 ? 2 : item.correcta === 0 ? 0 : orig.storedCorrecta;

        const singleRule = evaluateSingleValidOptionRule({
          cumpleA: item.cumpleEnunciadoA,
          cumpleB: item.cumpleEnunciadoB,
          cumpleC: item.cumpleEnunciadoC,
          analisisOpciones: item.analisisOpciones,
          currentAnulable: Boolean(item.anulable),
          currentMotivo: item.motivoAnulable,
          currentCorrecta: baseCorrecta,
        });

        const textUpdated = Boolean(item.textoActualizado);
        const nextStem = textUpdated
          ? preCleanStem(item.enunciado || orig.enunciado).text || orig.enunciado
          : orig.enunciado;

        let nextOpts: [
          { texto: string; esCorrecta: boolean },
          { texto: string; esCorrecta: boolean },
          { texto: string; esCorrecta: boolean },
        ] = [
          {
            texto: textUpdated
              ? preCleanOption(item.opcionA || orig.opciones[0].texto, { preserveOrthography }).text ||
                orig.opciones[0].texto
              : orig.opciones[0].texto,
            esCorrecta: singleRule.correcta === 0,
          },
          {
            texto: textUpdated
              ? preCleanOption(item.opcionB || orig.opciones[1].texto, { preserveOrthography }).text ||
                orig.opciones[1].texto
              : orig.opciones[1].texto,
            esCorrecta: singleRule.correcta === 1,
          },
          {
            texto: textUpdated
              ? preCleanOption(item.opcionC || orig.opciones[2].texto, { preserveOrthography }).text ||
                orig.opciones[2].texto
              : orig.opciones[2].texto,
            esCorrecta: singleRule.correcta === 2,
          },
        ];

        if (preserveOrthography) {
          nextOpts = preserveOriginalOrthographyOptions({
            enunciado: orig.enunciado,
            tema: tema ?? orig.tema,
            originalOptions: [
              orig.opciones[0].texto,
              orig.opciones[1].texto,
              orig.opciones[2].texto,
            ],
            auditedOptions: nextOpts,
          }).opciones;
        }

        const enforced = enforceDependentOptionRule(nextOpts, orig.permitirBarajado);
        const expiredReason = detectExpired2026Provision(nextStem, [
          enforced.opciones[0].texto,
          enforced.opciones[1].texto,
          enforced.opciones[2].texto,
        ]);
        const anulable = singleRule.anulable || Boolean(expiredReason);
        const finalCorrectIdx = enforced.opciones.findIndex((o) => o.esCorrecta);
        const claveCorregida =
          !anulable &&
          (Boolean(item.claveCorregida) || (finalCorrectIdx !== -1 && finalCorrectIdx !== orig.storedCorrecta));

        return {
          id: orig.id,
          bloque,
          tema,
          enunciado: nextStem.slice(0, 1000),
          opciones: enforced.opciones,
          permitirBarajado: enforced.permitirBarajado,
          retroalimentacion: normalizeImportTypography(
            item.retroalimentacion || orig.retroalimentacion || ''
          ).slice(0, 1500),
          actualizadaBOE: Boolean(item.actualizadaBOE),
          notaActualizacion:
            item.notaActualizacion && item.notaActualizacion.trim()
              ? normalizeImportTypography(item.notaActualizacion).slice(0, 500)
              : undefined,
          claveCorregida,
          motivoCambioClave: claveCorregida
            ? normalizeImportTypography(item.motivoCambioClave || '').slice(0, 450)
            : undefined,
          textoActualizado: !anulable && textUpdated,
          motivoActualizacion:
            !anulable && textUpdated
              ? normalizeImportTypography(item.motivoActualizacion || item.notaActualizacion || '').slice(0, 450)
              : undefined,
          anulable,
          motivoAnulable: anulable
            ? normalizeImportTypography(
                singleRule.motivoAnulable ||
                  expiredReason ||
                  'Pregunta anulable: sin solución única o normativa/plazo vencido.'
              ).slice(0, 450)
            : undefined,
          cumpleEnunciadoA: item.cumpleEnunciadoA,
          cumpleEnunciadoB: item.cumpleEnunciadoB,
          cumpleEnunciadoC: item.cumpleEnunciadoC,
          analisisOpciones: item.analisisOpciones
            ? normalizeImportTypography(item.analisisOpciones).slice(0, 500)
            : undefined,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    return {
      status: 200,
      body: {
        ok: true,
        data: {
          items: auditedItems,
          modelUsed,
        },
      },
    };
  } catch (err: unknown) {
    const friendly = extractFriendlyGeminiError(
      err,
      'Error ejecutando la re-auditoría del banco con Gemini.'
    );
    console.error(
      'Error in /api/study/reaudit-bank-batch:',
      err instanceof Error ? err.message : err
    );
    return {
      status: friendly.status,
      body: {
        ok: false,
        error: friendly.message,
      },
    };
  }
}
