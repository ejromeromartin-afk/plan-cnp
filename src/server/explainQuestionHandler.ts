import { GoogleGenAI } from '@google/genai';
import { TEMARIO } from '../data/studyData.ts';
import { extractFriendlyGeminiError } from '../utils/geminiErrorUtils.ts';
import {
  computeQuestionExplanationKey,
  normalizeOptionLetter,
  parseAiExplanationPayload,
  type CachedQuestionExplanation,
  type OptionLetter,
} from '../utils/studyAiExplanation.ts';
import {
  MISSING_GEMINI_KEY_ERROR_CODE,
  MISSING_GEMINI_KEY_USER_MESSAGE,
  resolveServerGeminiApiKey,
} from './geminiServerEnv.ts';

export interface ExplainQuestionHandlerResult {
  status: number;
  body: {
    ok: boolean;
    data?: CachedQuestionExplanation & {
      // Backwards-compatible aliases
      explicacion: string;
      referencia: string;
      regla_memoria: string;
    };
    error?: string;
    errorCode?: string;
  };
}

export const EXPLAIN_MODELS = ['gemini-3.5-flash-lite', 'gemini-helium'] as const;
const FAST_MODEL_TIMEOUT_MS = 18_000;
const FALLBACK_MODEL_TIMEOUT_MS = 25_000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Timeout (${timeoutMs}ms) esperando respuesta de ${label}`));
    }, timeoutMs);
    promise.then(
      (val) => {
        if (timer) clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export function normalizeExplainRequestBody(rawBody: unknown): Record<string, unknown> {
  if (typeof rawBody === 'string') {
    const trimmed = rawBody.trim();
    if (!trimmed) return {};
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  if (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)) {
    return rawBody as Record<string, unknown>;
  }
  return {};
}

// In-memory 10-minute server cache (avoids duplicate Gemini calls across rapid retries)
const serverCache = new Map<string, { expiresAt: number; payload: CachedQuestionExplanation }>();
const SERVER_CACHE_TTL_MS = 10 * 60 * 1000;
const SERVER_CACHE_MAX = 100;

function createGeminiClient(): GoogleGenAI | null {
  const { apiKey } = resolveServerGeminiApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function buildTopicContext(tema: number | null, bloque?: string): string {
  if (tema !== null && Number.isInteger(tema) && tema >= 1 && tema <= 45) {
    const info = TEMARIO.find((t) => t.num === tema);
    if (info) {
      return `Tema ${info.num} (Bloque ${info.bloque}): ${info.titulo} [${info.norm}]`;
    }
    return `Tema ${tema} de la Oposición Policía Nacional (Escala Básica)`;
  }
  if (bloque === 'INGLES') return 'Bloque Inglés · Oposición Policía Nacional (Escala Básica)';
  if (bloque === 'PSICOTECNICOS') return 'Psicotécnicos · Oposición Policía Nacional (Escala Básica)';
  return 'Temario Oficial de 45 temas de Policía Nacional (Escala Básica)';
}

function getSystemInstruction(): string {
  return [
    'Eres profesor titular experto de los 45 temas oficiales de la Oposición a Policía Nacional (Escala Básica, España).',
    'Dominas con rigor tanto el Bloque A (Ciencias Jurídicas: Constitución, Derecho Penal, Procesal, Extranjería, LO 2/1986, LO 4/2015, PRL, Protección de Datos, Unión Europea, AGE, Función Pública) como el Bloque B (Ciencias Sociales: Derechos Humanos, Globalización, Autores y Teorías Sociológicas, Criminología, Drogodependencias, Desarrollo Sostenible, Gramática y Ortografía RAE) y el Bloque C (Técnico-Científicas: Sistemas Operativos, Redes Informáticas, Ciberseguridad, Inteligencia, Armas de Fuego, Vehículo Prioritario y Seguridad Vial).',
    'NO te limites a citar el BOE cuando el tema sea de ciencias sociales, autores, informática, armas, ortografía/gramática o seguridad vial: cita siempre la fuente exacta que corresponda (ley y artículo exacto, autor/teoría, regla RAE, estándar técnico, calibre/mecanismo o norma de tráfico).',
    'Responde SIEMPRE en español claro, directo, didáctico y orientado a examen tipo test de 3 opciones (A, B, C).',
    'En whyOptionWrong debes explicar con precisión POR QUÉ cada opción incorrecta es falsa y cuál es la trampa o confusión típica de examen que lleva a marcarla (deja cadena vacía "" para la letra que sí es correcta).',
  ].join('\n');
}

const EXPLANATION_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    whyCorrect: {
      type: 'string',
      description:
        'Justificación precisa de por qué la opción oficial es correcta (2 a 4 frases), citando norma y artículo exacto, o autor, teoría, regla ortográfica o dato técnico del temario CNP.',
    },
    whyOptionWrong: {
      type: 'object',
      properties: {
        A: {
          type: 'string',
          description:
            'Si A es falsa, explica directamente por qué es incorrecta y qué trampa/confusión habitual provoca marcarla. Si A es la correcta, devuelve "".',
        },
        B: {
          type: 'string',
          description:
            'Si B es falsa, explica directamente por qué es incorrecta y qué trampa/confusión habitual provoca marcarla. Si B es la correcta, devuelve "".',
        },
        C: {
          type: 'string',
          description:
            'Si C es falsa, explica directamente por qué es incorrecta y qué trampa/confusión habitual provoca marcarla. Si C es la correcta, devuelve "".',
        },
      },
      required: ['A', 'B', 'C'],
    },
    reference: {
      type: 'string',
      description:
        'Referencia concreta del temario CNP: artículo y ley exacta, autor/teoría sociológica, regla RAE, capa/protocolo informático o norma técnica.',
    },
    blankHint: {
      type: 'string',
      description:
        'Una frase directa con el dato clave que permite descartar distractores o asegurar la respuesta correcta en examen si el opositor dudó o la dejó en blanco.',
    },
    examTip: {
      type: 'string',
      description:
        'Regla rápida, palabra clave o mnemotecnia corta (1 frase) para no volver a fallar esta pregunta.',
    },
  },
  required: ['whyCorrect', 'whyOptionWrong', 'reference', 'blankHint', 'examTip'],
} as const;

export async function handleExplainQuestion(
  rawBody: unknown
): Promise<ExplainQuestionHandlerResult> {
  try {
    const body = normalizeExplainRequestBody(rawBody);
    const safeEnunciado = typeof body.enunciado === 'string' ? body.enunciado.trim().slice(0, 900) : '';
    const safeOpciones = Array.isArray(body.opciones)
      ? body.opciones.slice(0, 3).map((o) => String(o || '').trim().slice(0, 400))
      : [];

    const correctLetter: OptionLetter | null =
      normalizeOptionLetter(body.correcta) ?? normalizeOptionLetter(body.correctOption);

    if (!safeEnunciado || safeOpciones.length !== 3 || !correctLetter) {
      return {
        status: 400,
        body: {
          ok: false,
          error: 'Datos de la pregunta incompletos para generar la explicación IA.',
        },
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

    const rawTema = Number(body.tema);
    const safeTema =
      body.tema !== null && body.tema !== undefined && Number.isFinite(rawTema) && rawTema >= 1 && rawTema <= 45
        ? Math.round(rawTema)
        : null;
    const safeBloque = typeof body.bloque === 'string' ? body.bloque.trim().toUpperCase() : undefined;
    const safeRef = typeof body.ref === 'string' ? body.ref.trim().slice(0, 240) : '';
    const userAnswer = normalizeOptionLetter(body.userAnswer);
    const questionId = typeof body.questionId === 'string' ? body.questionId.trim().slice(0, 80) : undefined;

    const questionKey = computeQuestionExplanationKey({
      id: questionId,
      enunciado: safeEnunciado,
      opciones: safeOpciones.map((texto, idx) => ({
        texto,
        esCorrecta: ['A', 'B', 'C'][idx] === correctLetter,
      })),
      correctOption: correctLetter,
    });

    const cached = serverCache.get(questionKey);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        status: 200,
        body: {
          ok: true,
          data: {
            ...cached.payload,
            explicacion: cached.payload.whyCorrect,
            referencia: cached.payload.reference,
            regla_memoria: cached.payload.examTip,
          },
        },
      };
    }

    const topicContext = buildTopicContext(safeTema, safeBloque);
    const prompt = [
      `Contexto del temario: ${topicContext}`,
      `Enunciado: ${safeEnunciado}`,
      `A) ${safeOpciones[0]}`,
      `B) ${safeOpciones[1]}`,
      `C) ${safeOpciones[2]}`,
      `Respuesta correcta oficial: ${correctLetter}`,
      userAnswer
        ? `Respuesta que marcó el alumno en este intento: ${userAnswer}${
            userAnswer === correctLetter ? ' (ACIERTO)' : ' (FALLO — explica muy claramente por qué esta opción es incorrecta y qué trampa encierra)'
          }`
        : 'Respuesta del alumno en este intento: EN BLANCO (incluye un blankHint claro para asegurarla).',
      safeRef ? `Nota/referencia existente en el banco: ${safeRef}` : '',
      'Genera el análisis completo de las 3 opciones en JSON estricto siguiendo el esquema.',
    ]
      .filter(Boolean)
      .join('\n');

    let lastError: unknown = null;
    let outputText = '';
    let modelUsed: string = EXPLAIN_MODELS[0];

    for (const model of EXPLAIN_MODELS) {
      const maxAttempts = model === 'gemini-3.5-flash-lite' ? 2 : 1;
      const timeoutMs =
        model === 'gemini-3.5-flash-lite' ? FAST_MODEL_TIMEOUT_MS : FALLBACK_MODEL_TIMEOUT_MS;

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          const interaction = await withTimeout(
            ai.interactions.create({
              model,
              input: prompt,
              system_instruction: getSystemInstruction(),
              generation_config: {
                thinking_level: 'minimal',
              },
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: EXPLANATION_RESPONSE_SCHEMA,
              },
              store: false,
            }),
            timeoutMs,
            model
          );
          outputText = (interaction.output_text ?? '').trim();
          modelUsed = model;
          if (outputText) break;
        } catch (err) {
          lastError = err;
          const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
          if (
            msg.includes('api_key_invalid') ||
            msg.includes('permission_denied') ||
            msg.includes('401') ||
            msg.includes('403')
          ) {
            throw err;
          }
          const isTransient =
            msg.includes('503') ||
            msg.includes('429') ||
            msg.includes('unavailable') ||
            msg.includes('overloaded') ||
            msg.includes('timeout');
          if (!isTransient || attempt >= maxAttempts) {
            break;
          }
          await new Promise((r) => setTimeout(r, 450 * attempt));
        }
      }
      if (outputText) break;
    }

    if (!outputText) {
      if (lastError) throw lastError;
      return {
        status: 502,
        body: {
          ok: false,
          error: 'Gemini no devolvió contenido para esta pregunta. Pulsa «Reintentar».',
        },
      };
    }

    const parsed = parseAiExplanationPayload({
      rawText: outputText,
      questionKey,
      correctOption: correctLetter,
      fallbackReference: safeRef || topicContext,
      modelUsed,
    });

    if (serverCache.size >= SERVER_CACHE_MAX) {
      const oldestKey = serverCache.keys().next().value;
      if (oldestKey) serverCache.delete(oldestKey);
    }
    serverCache.set(questionKey, {
      expiresAt: Date.now() + SERVER_CACHE_TTL_MS,
      payload: parsed,
    });

    return {
      status: 200,
      body: {
        ok: true,
        data: {
          ...parsed,
          explicacion: parsed.whyCorrect,
          referencia: parsed.reference,
          regla_memoria: parsed.examTip,
        },
      },
    };
  } catch (err: unknown) {
    const friendly = extractFriendlyGeminiError(
      err,
      'No se pudo generar la explicación con Gemini IA. Reinténtalo en unos segundos.'
    );
    console.error('[explainQuestionHandler] error:', err instanceof Error ? err.message : err);
    return {
      status: friendly.status,
      body: {
        ok: false,
        error: friendly.message,
      },
    };
  }
}
