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

async function callGeminiWorkoutVision(
  ai: GoogleGenAI,
  imageBase64: string,
  mimeType: string,
  prompt: string
): Promise<{ text: string; modelUsed: string }> {
  const modelsToTry = buildAvailableModelChain(undefined, modelCooldownUntil, Date.now());
  let lastError: unknown = null;

  for (let mIdx = 0; mIdx < modelsToTry.length; mIdx++) {
    const model = modelsToTry[mIdx];
    const maxAttempts = mIdx === 0 ? 2 : 1;

    const config: Record<string, unknown> = {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          modality: {
            type: Type.STRING,
            description:
              'Modalidad principal del entrenamiento: "run" (carrera/running/series/trail/cinta/bici/cardio distancia), "strength" (fuerza/gimnasio/pesas/calistenia/dominadas/HIIT/CrossFit/funcional/core), o "recovery" (natación/piscina/sauna/estiramientos/movilidad/yoga/caminata suave/recuperación).',
          },
          appSource: {
            type: Type.STRING,
            description:
              'Nombre de la app o reloj visible si se reconoce (ej. Apple Entreno, Strava, Garmin Connect, Samsung Health, Coros, Polar, Suunto, Nike Run Club, Zepp, Huawei Health, Hevy, Strong, Fitbod, GymRun) o cadena vacía.',
          },
          activityType: {
            type: Type.STRING,
            description:
              'Tipo exacto de actividad en español (ej. Carrera exterior, Entrenamiento de fuerza, Natación en piscina, Ciclismo, HIIT, Caminata).',
          },
          date: {
            type: Type.STRING,
            description:
              'Fecha del entrenamiento en formato YYYY-MM-DD si aparece visible; si no aparece el año usa el año actual; si no hay fecha devuelve cadena vacía.',
          },
          title: {
            type: Type.STRING,
            description:
              'Título corto y claro en español del entrenamiento (ej. Carrera 7,2 km · Strava, Fuerza Torso · Hevy, Piscina 1.500 m).',
          },
          location: {
            type: Type.STRING,
            description: 'Ubicación o lugar si aparece en la captura, o cadena vacía.',
          },
          durationSec: {
            type: Type.INTEGER,
            description:
              'Duración total del entrenamiento en segundos (convierte HH:MM:SS o MM:SS a segundos exactos; 0 si no aparece).',
          },
          distanceKm: {
            type: Type.NUMBER,
            description:
              'Distancia total en kilómetros (si está en metros divídela entre 1000; si está en millas multiplica por 1.60934; 0 si no aplica).',
          },
          avgPaceSecPerKm: {
            type: Type.INTEGER,
            description:
              'Ritmo medio en segundos por kilómetro (ej. 5:15/km = 315; 0 si no aplica o no aparece).',
          },
          cadenceSpm: {
            type: Type.INTEGER,
            description: 'Cadencia media en pasos por minuto (ppm/spm) o 0 si no aparece.',
          },
          avgHr: {
            type: Type.INTEGER,
            description: 'Frecuencia cardíaca media en lpm/bpm o 0 si no aparece.',
          },
          maxHr: {
            type: Type.INTEGER,
            description: 'Frecuencia cardíaca máxima en lpm/bpm o 0 si no aparece.',
          },
          activeKcal: {
            type: Type.INTEGER,
            description: 'Calorías activas o totales quemadas (kcal) o 0 si no aparece.',
          },
          elevationGainM: {
            type: Type.INTEGER,
            description: 'Desnivel positivo en metros o 0 si no aparece.',
          },
          pullupsTotal: {
            type: Type.INTEGER,
            description: 'Total de dominadas realizadas si aparecen en la captura, o 0.',
          },
          totalSets: {
            type: Type.INTEGER,
            description: 'Número total de series completadas si es fuerza/gimnasio, o 0.',
          },
          exercisesSummary: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description:
              'Lista breve de ejercicios con series/reps/peso si es una captura de gimnasio o fuerza (ej. "Press banca 4x8 @ 70kg"), o array vacío.',
          },
          splits: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description:
              'Lista de parciales por km/vuelta en formato corto (ej. "5\'12\\""), o array vacío.',
          },
          summaryNote: {
            type: Type.STRING,
            description:
              'Resumen técnico en 1 frase corta en español con los datos más relevantes que no quepan en los campos numéricos.',
          },
        },
        required: [
          'modality',
          'appSource',
          'activityType',
          'date',
          'title',
          'location',
          'durationSec',
          'distanceKm',
          'avgPaceSecPerKm',
          'cadenceSpm',
          'avgHr',
          'maxHr',
          'activeKcal',
          'elevationGainM',
          'pullupsTotal',
          'totalSets',
          'exercisesSummary',
          'splits',
          'summaryNote',
        ],
      },
    };

    if (model === PRIMARY_GEMINI_MODEL) {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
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
    const body =
      rawBody && typeof rawBody === 'object' ? (rawBody as Record<string, unknown>) : {};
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
      'Extrae con precisión TODOS los datos visibles del entrenamiento en la captura.',
      'Clasifica correctamente modality: "run" para carrera/running/series/cinta/trail/ciclismo, "strength" para gimnasio/pesas/fuerza/calistenia/dominadas/HIIT/CrossFit/funcional, "recovery" para natación/piscina/sauna/movilidad/estiramientos/yoga/caminata.',
      'Si un campo numérico no aparece en la captura, devuelve 0. Si una lista no aparece, devuelve [].',
      `Hoy es ${todayIso}. Si la captura muestra día y mes sin año (ej. "12 may" o "Ayer"), resuelve la fecha en formato YYYY-MM-DD usando el año actual (${todayIso.slice(0, 4)}). Si no hay fecha visible, devuelve cadena vacía.`,
      'Convierte tiempos como "42:18" o "1:05:10" a segundos totales en durationSec.',
      'Convierte ritmos como "4:52 /km" o "5\'10\\"" a segundos por km en avgPaceSecPerKm.',
      'Si es un entrenamiento de fuerza con ejercicios listados, incluye cada ejercicio con series/reps/peso en exercisesSummary y suma totalSets (y pullupsTotal si aparecen dominadas).',
      safeNote ? `Nota adicional del atleta: "${safeNote}".` : '',
    ]
      .filter(Boolean)
      .join(' ');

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
