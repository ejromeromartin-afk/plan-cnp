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

export const FAST_SCHEDULE_GEMINI_MODEL = 'gemini-3.5-flash-lite';

function stripTrailingJsonCommas(jsonText: string): string {
  return jsonText.replace(/,\s*([}\]])/g, '$1');
}

function tryParseJsonObject(candidate: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(candidate) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    try {
      const cleaned = stripTrailingJsonCommas(candidate);
      const parsed = JSON.parse(cleaned) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Safely parses JSON returned by Gemini even if wrapped in ```json fences,
 * preceded/followed by stray prose, or containing minor trailing commas.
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

  const direct = tryParseJsonObject(unfenced);
  if (direct) {
    return direct;
  }

  const firstBrace = unfenced.indexOf('{');
  const lastBrace = unfenced.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const sliced = unfenced.slice(firstBrace, lastBrace + 1);
    const extracted = tryParseJsonObject(sliced);
    if (extracted) {
      return extracted;
    }
  }

  throw new Error('INVALID_SCHEDULE_JSON_OBJECT');
}

export interface ScheduleModelAttemptPlan {
  model: string;
  maxAttempts: number;
  timeoutMs: number;
}

/**
 * Builds the fast schedule-extraction model plan:
 * 1) `gemini-3.5-flash-lite` first (2–5s multimodal latency, avoids `gemini-4-hydrogen` 503/high-demand spikes)
 *    with up to 3 attempts + short exponential backoff.
 * 2) `gemini-4-hydrogen` (ThinkingLevel.LOW) as fallback within Vercel's 60s budget.
 */
export function buildScheduleModelPlan(
  cooldownMap: ReadonlyMap<string, number> = modelCooldownUntil,
  nowMs: number = Date.now()
): ScheduleModelAttemptPlan[] {
  const ordered = buildAvailableModelChain(FAST_SCHEDULE_GEMINI_MODEL, cooldownMap, nowMs);
  return ordered.map((model, idx) => ({
    model,
    maxAttempts: idx === 0 ? 3 : 1,
    timeoutMs: model === FAST_SCHEDULE_GEMINI_MODEL ? 18_000 : 20_000,
  }));
}

export async function executeScheduleAiChain(
  invokeModel: (
    model: string,
    abortSignal: AbortSignal
  ) => Promise<string>,
  options?: {
    cooldownMap?: Map<string, number>;
    waitFn?: (ms: number) => Promise<void>;
    nowFn?: () => number;
  }
): Promise<{ text: string; modelUsed: string }> {
  const cooldownMap = options?.cooldownMap ?? modelCooldownUntil;
  const waitFn = options?.waitFn ?? sleep;
  const nowFn = options?.nowFn ?? Date.now;
  const plan = buildScheduleModelPlan(cooldownMap, nowFn());
  let lastError: unknown = null;

  for (const step of plan) {
    for (let attempt = 1; attempt <= step.maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), step.timeoutMs);
      try {
        const text = (await invokeModel(step.model, controller.signal)).trim();
        if (!text) {
          throw new Error('EMPTY_JSON_RESPONSE');
        }
        if (cooldownMap.has(step.model)) {
          cooldownMap.delete(step.model);
        }
        return {
          text,
          modelUsed: step.model,
        };
      } catch (err) {
        lastError = err;
        const transient = isTransientGeminiError(err);
        const canFallback = shouldFallbackToNextModel(err);
        const cooldownMs = computeModelCooldownMs(err);

        if (cooldownMs > 0) {
          cooldownMap.set(step.model, nowFn() + cooldownMs);
        }

        if (!canFallback) {
          throw err;
        }

        if (cooldownMs > 0 || !transient) {
          break;
        }

        if (attempt < step.maxAttempts) {
          await waitFn(900 * attempt);
        }
      } finally {
        clearTimeout(timer);
      }
    }
  }

  throw lastError;
}

async function generateMultimodalWithFallback(
  ai: GoogleGenAI,
  parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }>
): Promise<{ text: string; modelUsed: string }> {
  return executeScheduleAiChain(async (model, abortSignal) => {
    // Intentionally omit `responseMimeType: 'application/json'` because constrained JSON decoding
    // currently triggers 503 UNAVAILABLE spikes on Gemini multimodal endpoints; the prompt enforces
    // strict JSON and `parseScheduleJsonSafely` validates/parses the response reliably.
    const config: Record<string, unknown> = {
      abortSignal,
    };
    if (model === PRIMARY_GEMINI_MODEL) {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }

    const result = await ai.models.generateContent({
      model,
      contents: { parts },
      config,
    });
    return (result.text ?? '').trim();
  });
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

    const { pdfBase64, pageImages, fileName, extractedTextHint, exactGridSchedule } = bodyObj;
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
      '1. Lee la tabla semanal COLUMNA POR COLUMNA de forma estrictamente independiente (lunes, martes, miercoles, jueves, viernes, sabado, domingo). NUNCA copies ni mezcles celdas de columnas vecinas (por ejemplo, si Martes–Viernes tienen "Ducha" a las 17:30-18:00 pero Lunes tiene una celda combinada de 17:00 a 21:00, Lunes NO tiene Ducha).',
      '2. CELDAS COMBINADAS VERTICALES (rowspan): sigue exactamente el borde superior y el borde inferior de cada celda dentro de su columna y crúzalos con la columna izquierda "Horario". Si el texto está centrado verticalmente dentro de una celda alta que abarca varias filas, "inicio" es la hora de inicio de la PRIMERA fila abarcada y "fin" es la hora de fin de la ÚLTIMA fila abarcada. Si el propio título indica el rango horario (ej. "TUTORÍA RAÚL (17:00 – 21:00)"), respeta exactamente "inicio": "17:00" y "fin": "21:00".',
      '3. Si una celda tiene varias líneas de texto (ej. "Trayecto\\nCasa → Biblioteca" o "PATERNA · 4,5–5 km\\n6\'00\\"-6\'15\\" + ducha/merienda"), únelas limpiamente en "titulo" respetando flechas (→).',
      '4. Fija "inicio" y "fin" en formato 24h "HH:MM" según la columna de horas. Ignora cabeceras repetidas y pies de página.',
      '5. Asigna "categoria" exclusivamente entre: "Estudio", "Entreno", "Trayecto", "Comida" o "Descanso":',
      '   - "Trayecto": Trayecto o flecha →',
      '   - "Descanso": Descanso, Descanso total, Descanso deportivo, Ducha, Pausa, Tiempo Libre, Ocio o Desconexión',
      '   - "Entreno": Correr, Rodaje, Tirada, km, Series, 400 m, Turia, Paterna, Gym, Fuerza, Pistas, Sauna o Piscina (salvo "Descanso deportivo")',
      '   - "Comida": Desayuno, Comida, Merienda, Cena o Café',
      '   - "Estudio": Biblioteca, Tema, Test, Simulacro, Corregir, Corrección, Psicos, Repaso, Repasar fallos, Tutoría, Estudiar u Organización',
      '',
      'BLOQUE 2 — planEntrenoSemanal (recuadro "Detalle lineal de entrenamientos" al pie de la página 1 Y/O páginas 2–4+ "DETALLE DE ENTRENAMIENTO DIARIO", cruzado con la tabla de página 1):',
      '1. Revisa TANTO los recuadros/notas de detalle al pie de la página 1 (ej. "Detalle lineal de entrenamientos: Lun 28: ... Mar 29 (Fuerza A): ... Mié 30 (Pistas): ... Jue 31 (Fuerza B): ... Sáb 2: ...") COMO las páginas 2+ buscando sesiones de carrera, tablas o listas de ejercicios de Fuerza (Rack, Máquinas, Core/Agarre, Calentamiento, Descarga), Sauna/Piscina y Descanso.',
      '2. Para CADA UNO de los 7 días (lunes, martes, miercoles, jueves, viernes, sabado, domingo), rellena:',
      '   - "tituloCorto": resumen breve y fiel para el botón del día (ej. "Paterna · 4,5–5 km", "Fuerza A", "Pistas · 4–5×400 m", "Fuerza B", "Descanso deportivo", "Tirada 6,5–7 km", "Descanso total").',
      '   - "tipo": exactamente uno de "Carrera", "Fuerza", "Recuperacion", "Descanso". Nota: si un día combina tirada/carrera en km + sauna/piscina, su tipo es "Carrera". Si indica "DESCANSO DEPORTIVO", su tipo es "Descanso".',
      '   - "horario": franja horaria exacta del entreno cruzada con la página 1 (ej. "15:30-17:00", "16:00-17:00", "10:30-12:00", o "" si es descanso).',
      '   - "ubicacion": lugar exacto (ej. "Paterna", "Turia", "Gimnasio", "Pistas", "Turia / Gym", "Casa").',
      '   - "subtituloRitmo": resumen de distancia, ritmo, tiempos o foco principal (ej. "4,5–5 km · 6\'00\\"-6\'15\\"/km", "4–5×400 m · 1\'42\\"-1\'46\\" · Rec. 2\'30\\"", "15\' cinta + Rack + Máquinas").',
      '   - "descripcion": texto completo fiel del PDF con calentamiento, bloque principal, ritmos, pulso, cadencia, recuperaciones y vuelta a la calma (usa saltos de línea \\n para separar bloques).',
      '   - "ejercicios": array estructurado para días de Fuerza (tanto si vienen en tabla como en línea tipo "Rack: Dominadas 4×4–5 (2\'), Press militar barra 3×6–8 (1\'45\\") → Máquinas: Remo pecho 3×10..."). Extrae TODOS los ejercicios sin omitir ninguno: { bloque, ejercicio, seriesReps, descanso, claveTecnica }. Para días sin ejercicios de fuerza (Carrera, Recuperacion, Descanso), devuelve [].',
      '3. NO inventes ejercicios ni sesiones antiguas que no figuren en este PDF.',
      '4. Devuelve ÚNICAMENTE un objeto JSON válido con esta estructura exacta (sin markdown ni texto extra):',
      '{"horarioSemanal":{"lunes":[{"inicio":"HH:MM","fin":"HH:MM","titulo":"...","categoria":"Estudio|Entreno|Trayecto|Comida|Descanso"}],"martes":[],"miercoles":[],"jueves":[],"viernes":[],"sabado":[],"domingo":[]},"planEntrenoSemanal":{"lunes":{"tituloCorto":"","tipo":"Carrera|Fuerza|Recuperacion|Descanso","horario":"","ubicacion":"","subtituloRitmo":"","descripcion":"","ejercicios":[{"bloque":"","ejercicio":"","seriesReps":"","descanso":"","claveTecnica":""}]},"martes":{},"miercoles":{},"jueves":{},"viernes":{},"sabado":{},"domingo":{}}}',
      safeHint
        ? `Referencia estructurada por columnas extraída del PDF (respetar estos horarios exactos por día y usar para cruzar el plan de entreno):\n${safeHint}`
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
    const exactGridNormalized =
      exactGridSchedule && typeof exactGridSchedule === 'object'
        ? normalizeParsedColumnSchedule(exactGridSchedule)
        : null;
    const rawSchedule = parsed.horarioSemanal ?? parsed;
    const normalizedSchedule =
      exactGridNormalized &&
      exactGridNormalized.activeDays.length >= 5 &&
      exactGridNormalized.totalBlocks >= 15
        ? exactGridNormalized
        : normalizeParsedColumnSchedule(rawSchedule);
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
