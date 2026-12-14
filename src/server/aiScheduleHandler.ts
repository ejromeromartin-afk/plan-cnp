import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { extractFriendlyGeminiError } from '../utils/geminiErrorUtils.ts';
import { PRIMARY_GEMINI_MODEL } from '../utils/geminiModelPolicy.ts';
import {
  MISSING_GEMINI_KEY_ERROR_CODE,
  MISSING_GEMINI_KEY_USER_MESSAGE,
  resolveServerGeminiApiKey,
} from './geminiServerEnv.ts';
import {
  executeScheduleAiChain,
  parseScheduleJsonSafely,
} from './parseSchedulePdfHandler.ts';

export interface AiScheduleHandlerResponse {
  status: number;
  body: Record<string, unknown>;
}

const modelCooldownUntil = new Map<string, number>();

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
  prompt: string
): Promise<{ text: string; modelUsed: string }> {
  return executeScheduleAiChain(
    async (model, abortSignal) => {
      const config: Record<string, unknown> = { abortSignal };
      if (model === PRIMARY_GEMINI_MODEL) {
        config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
      }
      const result = await ai.models.generateContent({
        model,
        contents: prompt,
        config,
      });
      return (result.text ?? '').trim();
    },
    { cooldownMap: modelCooldownUntil }
  );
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
      'Devuelve ÚNICAMENTE un objeto JSON válido (sin markdown ni texto extra) con esta estructura exacta: {"summary":"Resumen breve en español","days":[{"dayKey":"lunes","blocks":[{"start":"08:00","end":"09:00","title":"...","category":"estudio","note":"..."}]}]}',
      safeSummary ? `Contexto actual del horario:\n${safeSummary}` : '',
      `Petición / dictado del opositor:\n"${safePrompt}"`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const response = await generateScheduleWithFallback(ai, prompt);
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
