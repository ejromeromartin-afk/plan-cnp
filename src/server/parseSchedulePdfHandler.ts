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
import { normalizeParsedColumnSchedule } from '../utils/scheduleColumnParser.ts';
import { normalizeParsedWeeklyTrainingPlan } from '../utils/weeklyTrainingPlan.ts';
import {
  MISSING_GEMINI_KEY_ERROR_CODE,
  MISSING_GEMINI_KEY_USER_MESSAGE,
  resolveServerGeminiApiKey,
} from './geminiServerEnv.ts';

export interface SchedulePdfHandlerResponse {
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

/**
 * Safely parses JSON returned by Gemini even if wrapped in ```json fences
 * or preceded/followed by stray prose.
 */
export function parseScheduleJsonSafely(rawText: string): Record<string, unknown> {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    throw new Error('EMPTY_JSON_RESPONSE');
  }

  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const direct = JSON.parse(unfenced) as unknown;
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // Fall through to outermost object extraction
  }

  const firstBrace = unfenced.indexOf('{');
  const lastBrace = unfenced.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const sliced = unfenced.slice(firstBrace, lastBrace + 1);
    const parsed = JSON.parse(sliced) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  }

  throw new Error('INVALID_SCHEDULE_JSON_OBJECT');
}

async function generateMultimodalWithFallback(
  ai: GoogleGenAI,
  parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }>
): Promise<{ text: string; modelUsed: string }> {
  const modelsToTry = buildAvailableModelChain(undefined, modelCooldownUntil, Date.now());
  let lastError: unknown = null;

  for (let mIdx = 0; mIdx < modelsToTry.length; mIdx += 1) {
    const model = modelsToTry[mIdx];
    const maxAttempts = mIdx === 0 ? 2 : 1;
    const timeoutMs = mIdx === 0 ? 45_000 : 25_000;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const config: Record<string, unknown> = {
          responseMimeType: 'application/json',
          abortSignal: controller.signal,
        };
        if (model === PRIMARY_GEMINI_MODEL) {
          config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
        }

        const result = await ai.models.generateContent({
          model,
          contents: { parts },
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
      } finally {
        clearTimeout(timer);
      }
    }
  }

  throw lastError;
}

/**
 * Shared server-side handler for `/api/parse-schedule-pdf`.
 * Used by both Express (`server.ts`) and Vercel serverless (`api/parse-schedule-pdf.ts`).
 */
export async function handleParseSchedulePdf(
  rawBody: unknown
): Promise<SchedulePdfHandlerResponse> {
  try {
    const bodyObj =
      typeof rawBody === 'string'
        ? (JSON.parse(rawBody) as Record<string, unknown>)
        : ((rawBody as Record<string, unknown> | null | undefined) ?? {});

    const { pdfBase64, pageImages, fileName, extractedTextHint } = bodyObj;
    const hasPdf = typeof pdfBase64 === 'string' && pdfBase64.length >= 64;
    const validImages = Array.isArray(pageImages)
      ? pageImages
          .filter((img): img is string => typeof img === 'string' && img.length >= 64)
          .slice(0, 16)
      : [];

    if (!hasPdf && validImages.length === 0) {
      return {
        status: 400,
        body: {
          ok: false,
          error: 'Falta el PDF o las páginas renderizadas para analizar.',
        },
      };
    }

    if (hasPdf && pdfBase64.length > 22_000_000) {
      return {
        status: 413,
        body: {
          ok: false,
          error: 'El PDF supera el límite permitido para envío directo.',
        },
      };
    }

    const totalImgLen = validImages.reduce((acc, s) => acc + s.length, 0);
    if (totalImgLen > 22_000_000) {
      return {
        status: 413,
        body: {
          ok: false,
          error: 'Las páginas del PDF superan el tamaño máximo permitido.',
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

    const safeName =
      typeof fileName === 'string' ? fileName.trim().slice(0, 140) : 'horario.pdf';
    const safeHint =
      typeof extractedTextHint === 'string' ? extractedTextHint.trim().slice(0, 14000) : '';

    const prompt = [
      'Eres un extractor visual experto de horarios semanales y planes de entrenamiento diario para un opositor de Policía Nacional (CNP).',
      `Analiza TODAS LAS PÁGINAS del PDF adjunto ("${safeName}") y extrae en la MISMA respuesta JSON dos bloques: "horarioSemanal" y "planEntrenoSemanal".`,
      '',
      'BLOQUE 1 — horarioSemanal (página 1 / tabla semanal de 7 columnas):',
      '1. Lee la tabla semanal COLUMNA POR COLUMNA de forma independiente (lunes, martes, miercoles, jueves, viernes, sabado, domingo). NUNCA mezcles texto de dos columnas.',
      '2. Si una celda tiene varias líneas de texto (ej. "Trayecto\\nCasa → Biblioteca" o "Biblioteca\\nEstudio Tema 14"), únelas limpiamente en "titulo" respetando flechas (→).',
      '3. Fija "inicio" y "fin" en formato 24h "HH:MM" según la columna de horas.',
      '4. Ignora páginas en blanco, cabeceras repetidas y pies de página.',
      '5. Asigna "categoria" exclusivamente entre: "Estudio", "Entreno", "Trayecto", "Comida" o "Descanso":',
      '   - "Trayecto": Trayecto o →',
      '   - "Entreno": Correr, Rodaje, Tirada, Series, Turia, Gym, Fuerza, Pistas, Sauna o Piscina',
      '   - "Comida": Desayuno, Comida, Merienda, Cena o Café',
      '   - "Descanso": Descanso, Ducha, Pausa, Tiempo Libre, Ocio o Desconexión',
      '   - "Estudio": Biblioteca, Tema, Test, Simulacro, Corregir, Psicos, Repaso, Revisión u Organización',
      '',
      'BLOQUE 2 — planEntrenoSemanal (páginas 2–4+ "DETALLE DE ENTRENAMIENTO DIARIO" cruzado con la tabla de página 1):',
      '1. Recorre TODAS las páginas del PDF buscando secciones de entrenamiento diario (Lunes a Domingo), tablas de ejercicios de Fuerza, detalles de Rodaje/Tirada/Series, Sauna/Piscina y Descanso.',
      '2. Para CADA UNO de los 7 días (lunes, martes, miercoles, jueves, viernes, sabado, domingo), rellena:',
      '   - "tituloCorto": resumen breve y fiel para el botón del día (ej. "Rodaje 5 km", "Fuerza A", "Series 6×200m", "Fuerza B", "Tirada 7.5–8 km", "Sauna y Piscina", "Descanso total").',
      '   - "tipo": exactamente uno de "Carrera", "Fuerza", "Recuperacion", "Descanso".',
      '   - "horario": franja horaria del entreno cruzada con la página 1 (ej. "16:00-17:00", o "" si es descanso).',
      '   - "ubicacion": lugar exacto (ej. "Turia", "Gym", "Pistas", "Activa Club Nou Mestalla", "Casa").',
      '   - "subtituloRitmo": resumen de ritmo, tiempos o foco principal (ej. "5\'50\\"-6\'00\\"/km · 30 min", "50\\"-54\\" · Rec. 2\'00\\"", "Tirón + Dominadas + Core").',
      '   - "descripcion": texto completo fiel del PDF con calentamiento, bloque principal, ritmos, recuperaciones y vuelta a la calma (usa saltos de línea \\n para separar bloques).',
      '   - "ejercicios": array estructurado para días de Fuerza (o si hay ejercicios en tabla). Extrae TODAS las filas de las tablas del PDF (Calentamiento, Activación, Fuerza 1.º–4.º, Circuito, Descarga) sin omitir ningún ejercicio: { bloque, ejercicio, seriesReps, descanso, claveTecnica }. Para días sin tabla de ejercicios (Carrera, Recuperacion, Descanso), devuelve [].',
      '3. NO inventes ejercicios ni sesiones antiguas que no figuren en este PDF. Si el PDF solo trae la página 1 sin detalle de páginas 2+, rellena planEntrenoSemanal fielmente solo con lo que indique la fila de entreno de la página 1.',
      '4. Devuelve ÚNICAMENTE un objeto JSON válido con esta estructura exacta (sin markdown ni texto extra):',
      '{"horarioSemanal":{"lunes":[{"inicio":"HH:MM","fin":"HH:MM","titulo":"...","categoria":"Estudio|Entreno|Trayecto|Comida|Descanso"}],"martes":[],"miercoles":[],"jueves":[],"viernes":[],"sabado":[],"domingo":[]},"planEntrenoSemanal":{"lunes":{"tituloCorto":"","tipo":"Carrera|Fuerza|Recuperacion|Descanso","horario":"","ubicacion":"","subtituloRitmo":"","descripcion":"","ejercicios":[{"bloque":"","ejercicio":"","seriesReps":"","descanso":"","claveTecnica":""}]},"martes":{},"miercoles":{},"jueves":{},"viernes":{},"sabado":{},"domingo":{}}}',
      safeHint
        ? `Referencia secundaria de texto extraído de todas las páginas (úsala como apoyo ortográfico y para no perder cifras ni tablas): ${safeHint}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    const parts: Array<
      { inlineData: { mimeType: string; data: string } } | { text: string }
    > = [];

    if (hasPdf) {
      parts.push({
        inlineData: {
          mimeType: 'application/pdf',
          data: pdfBase64,
        },
      });
    } else {
      for (const imgBase64 of validImages) {
        parts.push({
          inlineData: {
            mimeType: 'image/jpeg',
            data: imgBase64,
          },
        });
      }
    }
    parts.push({ text: prompt });

    const response = await generateMultimodalWithFallback(ai, parts);

    const raw = response.text;
    if (!raw) {
      return {
        status: 502,
        body: {
          ok: false,
          error: 'Gemini no devolvió ningún bloque horario del PDF.',
        },
      };
    }

    const parsed = parseScheduleJsonSafely(raw);
    const rawSchedule = parsed.horarioSemanal ?? parsed;
    const normalizedSchedule = normalizeParsedColumnSchedule(rawSchedule);
    const normalizedTraining = normalizeParsedWeeklyTrainingPlan(
      parsed.planEntrenoSemanal,
      normalizedSchedule.days
    );

    return {
      status: 200,
      body: {
        ok: true,
        data: {
          ...normalizedSchedule,
          planEntrenoSemanal: normalizedTraining.plan,
          hasTrainingPlanDetail: normalizedTraining.hasTrainingPlanDetail,
          activeTrainingDaysCount: normalizedTraining.activeTrainingDaysCount,
          totalExercisesCount: normalizedTraining.totalExercisesCount,
          modelUsed: response.modelUsed,
        },
      },
    };
  } catch (err: unknown) {
    const friendly = extractFriendlyGeminiError(
      err,
      'Error analizando visualmente el PDF de horario.'
    );
    console.error(
      'Error in /api/parse-schedule-pdf:',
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
