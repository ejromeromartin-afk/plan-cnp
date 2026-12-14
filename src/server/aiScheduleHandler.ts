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
  MISSING_GEMINI_KEY_ERROR_CODE,
  MISSING_GEMINI_KEY_USER_MESSAGE,
  resolveServerGeminiApiKey,
} from './geminiServerEnv.ts';
import { parseScheduleJsonSafely } from './parseSchedulePdfHandler.ts';

export interface AiScheduleHandlerResponse {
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

async function generateScheduleWithFallback(
  ai: GoogleGenAI,
  prompt: string,
  responseSchema: Record<string, unknown>
): Promise<{ text: string; modelUsed: string }> {
  const modelsToTry = buildAvailableModelChain(undefined, modelCooldownUntil, Date.now());
  let lastError: unknown = null;

  for (let mIdx = 0; mIdx < modelsToTry.length; mIdx += 1) {
    const model = modelsToTry[mIdx];
    const maxAttempts = mIdx === 0 ? 2 : 1;
    const config: Record<string, unknown> = {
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
          contents: prompt,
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

/**
 * Shared server-side handler for `/api/ai-schedule`.
 * Used by both Express (`server.ts`) and Vercel serverless (`api/ai-schedule.ts`).
 */
export async function handleAiSchedule(rawBody: unknown): Promise<AiScheduleHandlerResponse> {
  try {
    const bodyObj =
      typeof rawBody === 'string'
        ? (JSON.parse(rawBody) as Record<string, unknown>)
        : ((rawBody as Record<string, unknown> | null | undefined) ?? {});

    const { userPrompt, currentWeekSummary, scope, targetDayKey } = bodyObj;
    const safePrompt = typeof userPrompt === 'string' ? userPrompt.trim().slice(0, 1200) : '';
    if (!safePrompt) {
      return {
        status: 400,
        body: {
          ok: false,
          error:
            'Cuéntale a Gemini cómo quieres organizar tu horario o qué imprevistos tienes.',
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

    const validDayKeys = [
      'lunes',
      'martes',
      'miercoles',
      'jueves',
      'viernes',
      'sabado',
      'domingo',
    ];
    const normalizedTargetDay =
      typeof targetDayKey === 'string' ? targetDayKey.toLowerCase().trim() : '';
    const isSingleDay = scope === 'day' && validDayKeys.includes(normalizedTargetDay);

    const safeSummary =
      typeof currentWeekSummary === 'string' ? currentWeekSummary.slice(0, 2800) : '';

    const prompt = [
      'Eres el preparador integral de un opositor a Policía Nacional (Escala Básica BOE 2026) que combina Entrenamiento (Carrera Turia Lun/Mié/Vie, Fuerza Nou Mestalla Mar/Jue, Piscina Sáb, Descanso Dom), Nutrición (comidas) y Estudio (Temario Edupol 45 temas + simulacros).',
      'El opositor puede haber dictado esta petición por voz en lenguaje natural: interpreta fielmente sus preferencias, turnos laborales, citas, cansancio, días donde quiere reforzar estudio o cambiar entrenamientos, y reorganiza tanto las sesiones de estudio como los entrenamientos para que sean 100% realistas y equilibrados.',
      'REGLA DE DURACIONES OBLIGATORIA: cada bloque de "estudio" dura 1 hora (60 min, divide sesiones largas en bloques de 1 h), cada bloque de "entreno" dura 1 hora (60 min), cada "comida" dura 1 hora (60 min), cada "trayecto" dura 30 min y cada "ducha" dura 30 min.',
      isSingleDay
        ? `ALCANCE: Modifica ÚNICAMENTE el horario del día "${normalizedTargetDay}". Devuelve en "days" un array con EXACTAMENTE 1 elemento cuyo dayKey sea "${normalizedTargetDay}" y entre 6 y 16 bloques cronológicos en formato HH:MM.`
        : 'ALCANCE: Construye el horario completo para los 7 días (lunes, martes, miercoles, jueves, viernes, sabado, domingo) respetando al 100% lo que ha pedido, manteniendo intactos los días que no pida cambiar.',
      'Cada bloque debe usar formato HH:MM (ej. "07:00" a "08:00") y categoría exacta: "entreno", "estudio", "comida", "trayecto", "ducha", "personal" o "descanso".',
      safeSummary ? `Contexto actual del horario:\n${safeSummary}` : '',
      `Petición / dictado del opositor:\n"${safePrompt}"`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        summary: {
          type: Type.STRING,
          description: isSingleDay
            ? 'Resumen claro en español (1-3 frases) explicando cómo has ajustado ese día.'
            : 'Resumen claro en español (2-4 frases) explicando cómo has organizado su semana.',
        },
        days: {
          type: Type.ARRAY,
          description: isSingleDay
            ? `Array con 1 elemento para dayKey="${normalizedTargetDay}".`
            : 'Lista de los 7 días de la semana.',
          items: {
            type: Type.OBJECT,
            properties: {
              dayKey: {
                type: Type.STRING,
                description:
                  'Exactamente uno de: lunes, martes, miercoles, jueves, viernes, sabado, domingo',
              },
              blocks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    start: { type: Type.STRING, description: 'Hora inicio HH:MM' },
                    end: { type: Type.STRING, description: 'Hora fin HH:MM' },
                    title: { type: Type.STRING, description: 'Título claro de la actividad' },
                    category: {
                      type: Type.STRING,
                      description:
                        'Uno de: entreno, estudio, comida, trayecto, ducha, personal, descanso',
                    },
                    note: { type: Type.STRING, description: 'Detalle práctico corto' },
                  },
                  required: ['start', 'end', 'title', 'category', 'note'],
                },
              },
            },
            required: ['dayKey', 'blocks'],
          },
        },
      },
      required: ['summary', 'days'],
    };

    const response = await generateScheduleWithFallback(ai, prompt, responseSchema);
    const raw = response.text;
    if (!raw) {
      return {
        status: 502,
        body: {
          ok: false,
          error: 'Gemini no pudo generar el horario en este momento.',
        },
      };
    }

    const parsed = parseScheduleJsonSafely(raw);
    return {
      status: 200,
      body: {
        ok: true,
        data: parsed,
      },
    };
  } catch (err: unknown) {
    const friendly = extractFriendlyGeminiError(err, 'Error generando el horario con Gemini.');
    console.error('Error in /api/ai-schedule:', err instanceof Error ? err.message : err);
    return {
      status: friendly.status,
      body: {
        ok: false,
        error: friendly.message,
      },
    };
  }
}
