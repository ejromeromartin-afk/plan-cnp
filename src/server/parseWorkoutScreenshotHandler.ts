import { GoogleGenAI, ThinkingLevel } from '@google/genai';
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
  extractJsonFromModelText,
  inferSafeImageMimeType,
  normalizeBase64ImagePayload,
  sanitizeParsedWorkout,
  type ParsedUniversalWorkout,
} from '../utils/workoutScreenshotParser.ts';
import {
  MISSING_GEMINI_KEY_ERROR_CODE,
  MISSING_GEMINI_KEY_USER_MESSAGE,
  resolveServerGeminiApiKey,
} from './geminiServerEnv.ts';

export interface WorkoutScreenshotHandlerResponse {
  status: number;
  body: Record<string, unknown>;
}

const FAST_VISION_GEMINI_MODEL = 'gemini-3.5-flash-lite';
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

function getTodayIsoServer(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseRawRequestBody(rawBody: unknown): Record<string, unknown> {
  if (typeof rawBody === 'string') {
    try {
      const parsed = JSON.parse(rawBody) as unknown;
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

/**
 * Calls fast multimodal Gemini Vision (`gemini-3.5-flash-lite` first for 2–4s latency,
 * falling back to `gemini-4-hydrogen` with ThinkingLevel.LOW) using strict per-attempt
 * AbortController timeouts so requests never hang or hit Vercel's 60s gateway limit.
 * Intentionally omits constrained `responseMimeType` / `responseSchema` on multimodal
 * requests (which currently triggers 503/hang spikes) and parses strict JSON safely.
 */
async function callGeminiWorkoutVision(
  ai: GoogleGenAI,
  imageBase64: string,
  mimeType: string,
  prompt: string
): Promise<{ text: string; modelUsed: string }> {
  const modelsToTry = buildAvailableModelChain(
    FAST_VISION_GEMINI_MODEL,
    modelCooldownUntil,
    Date.now()
  );
  let lastError: unknown = null;

  for (let mIdx = 0; mIdx < modelsToTry.length; mIdx++) {
    const model = modelsToTry[mIdx];
    const maxAttempts = mIdx === 0 ? 2 : 1;
    const timeoutMs = model === FAST_VISION_GEMINI_MODEL ? 16_000 : 18_000;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const config: Record<string, unknown> = {
          abortSignal: controller.signal,
        };
        if (model === PRIMARY_GEMINI_MODEL) {
          config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
        }

        const response = await ai.models.generateContent({
          model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType,
                  data: imageBase64,
                },
              },
              { text: prompt },
            ],
          },
          config,
        });

        const text = (response.text ?? '').trim();
        if (!text) {
          throw new Error('EMPTY_VISION_RESPONSE');
        }
        if (modelCooldownUntil.has(model)) {
          modelCooldownUntil.delete(model);
        }
        return { text, modelUsed: model };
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
          await sleep(700 * attempt);
        }
      } finally {
        clearTimeout(timer);
      }
    }
  }

  throw lastError;
}

/**
 * Shared handler for POST /api/parse-workout-screenshot (Express + Vercel Serverless).
 * Reads ANY workout screenshot from ANY fitness app (Apple Entreno, Strava, Garmin,
 * Samsung Health, Coros, Polar, Suunto, Nike Run Club, Zepp, Huawei, Hevy, Strong, etc.).
 */
export async function handleParseWorkoutScreenshot(
  rawBody: unknown
): Promise<WorkoutScreenshotHandlerResponse> {
  try {
    const body = parseRawRequestBody(rawBody);
    const rawBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
    const imageBase64 = normalizeBase64ImagePayload(rawBase64);

    if (!imageBase64) {
      return {
        status: 400,
        body: { ok: false, error: 'Falta la imagen de la captura de entrenamiento.' },
      };
    }

    if (imageBase64.length > 10_000_000) {
      return {
        status: 413,
        body: {
          ok: false,
          error: 'La imagen pesa demasiado. Prueba con otra captura o recórtala un poco.',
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

    const safeMime = inferSafeImageMimeType(
      typeof body.fileName === 'string' ? body.fileName : '',
      typeof body.mimeType === 'string' ? body.mimeType : ''
    );
    const safeNote = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';
    const todayIso =
      typeof body.todayIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.todayIso)
        ? body.todayIso
        : getTodayIsoServer();

    const prompt = [
      'Eres un analizador universal de capturas de pantalla de entrenamientos deportivos de CUALQUIER aplicación (Apple Entreno/Fitness, Strava, Garmin Connect, Samsung Health, Coros, Polar, Suunto, Nike Run Club, Zepp/Amazfit, Huawei Health, Hevy, Strong, Fitbod, GymRun, relojes deportivos, máquinas de gimnasio, piscina o notas de entreno).',
      'Extrae TODOS los datos visibles del entrenamiento y devuelve ÚNICAMENTE un objeto JSON válido sin texto adicional ni bloques markdown, con exactamente estas claves:',
      '{',
      '  "modality": "run" | "strength" | "recovery",',
      '  "appSource": "Nombre de la app si se reconoce o cadena vacía",',
      '  "activityType": "Tipo de actividad en español (ej. Carrera exterior, Entrenamiento de fuerza, Natación)",',
      '  "date": "YYYY-MM-DD si aparece fecha visible o cadena vacía",',
      '  "title": "Título corto descriptivo en español",',
      '  "location": "Ubicación si aparece o cadena vacía",',
      '  "durationSec": 0,',
      '  "distanceKm": 0,',
      '  "avgPaceSecPerKm": 0,',
      '  "cadenceSpm": 0,',
      '  "avgHr": 0,',
      '  "maxHr": 0,',
      '  "activeKcal": 0,',
      '  "elevationGainM": 0,',
      '  "pullupsTotal": 0,',
      '  "totalSets": 0,',
      '  "exercisesSummary": [],',
      '  "splits": [],',
      '  "summaryNote": "Resumen breve en 1 frase en español"',
      '}',
      'Reglas:',
      '- modality: "run" para carrera/running/series/cinta/trail/ciclismo; "strength" para fuerza/gimnasio/pesas/calistenia/dominadas/HIIT/CrossFit/funcional; "recovery" para natación/piscina/sauna/movilidad/estiramientos/yoga/caminata.',
      `- Hoy es ${todayIso}. Si la fecha no muestra año, usa ${todayIso.slice(0, 4)}. Si no hay fecha visible, usa "".`,
      '- Convierte tiempos (HH:MM:SS o MM:SS) a segundos enteros en durationSec.',
      '- Convierte distancia en metros a km (ej. 1500m -> 1.5) y millas a km (* 1.60934).',
      '- Convierte ritmo (ej. 5:15/km) a segundos por km enteros en avgPaceSecPerKm (ej. 315).',
      '- Si es fuerza/gimnasio, lista ejercicios con series/reps/peso en exercisesSummary (ej. "Press banca 4x8 @ 70kg"), suma totalSets y cuenta pullupsTotal si hay dominadas.',
      '- Si un campo numérico no aparece, devuelve 0. Si una lista no aparece, devuelve [].',
      safeNote ? `Nota adicional del atleta: "${safeNote}".` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const { text, modelUsed } = await callGeminiWorkoutVision(ai, imageBase64, safeMime, prompt);
    const rawJson = extractJsonFromModelText(text);
    const parsed: ParsedUniversalWorkout = sanitizeParsedWorkout(rawJson, todayIso);

    return {
      status: 200,
      body: {
        ok: true,
        modelUsed,
        data: parsed,
      },
    };
  } catch (err: unknown) {
    const friendly = extractFriendlyGeminiError(
      err,
      'No se pudo leer la captura de entrenamiento. Inténtalo de nuevo.'
    );
    console.error(
      'Error in handleParseWorkoutScreenshot:',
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

/**
 * Backwards-compatible wrapper for POST /api/parse-apple-run (Express + Vercel Serverless).
 */
export async function handleParseAppleRun(
  rawBody: unknown
): Promise<WorkoutScreenshotHandlerResponse> {
  const result = await handleParseWorkoutScreenshot(rawBody);
  if (result.status !== 200 || !result.body.ok || !result.body.data) {
    return result;
  }

  const universal = result.body.data as ParsedUniversalWorkout;
  return {
    status: 200,
    body: {
      ok: true,
      modelUsed: result.body.modelUsed,
      data: {
        date: universal.date,
        title: universal.title,
        distanceKm: universal.distanceKm,
        durationSec: universal.durationSec,
        avgPaceSecPerKm: universal.avgPaceSecPerKm,
        cadenceSpm: universal.cadenceSpm,
        avgHr: universal.avgHr,
        activeKcal: universal.activeKcal,
        splits: universal.splits,
        summaryNote: universal.summaryNote,
      },
      universal,
    },
  };
}
