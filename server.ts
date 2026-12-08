import 'dotenv/config';
import express from 'express';
import { createServer as createHttpServer } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  extractFriendlyGeminiError,
  isTransientGeminiError,
} from './src/utils/geminiErrorUtils.ts';
import {
  buildAvailableModelChain,
  computeModelCooldownMs,
  FALLBACK_GEMINI_MODELS,
  PRIMARY_GEMINI_MODEL,
  shouldFallbackToNextModel,
} from './src/utils/geminiModelPolicy.ts';
import { normalizeParsedColumnSchedule } from './src/utils/scheduleColumnParser.ts';
import { normalizeParsedWeeklyTrainingPlan } from './src/utils/weeklyTrainingPlan.ts';
import {
  detectExpired2026Provision,
  evaluateSingleValidOptionRule,
  isOrthographyOrGrammarQuestion,
  normalizeImportTypography,
  preCleanCandidateQuestion,
  preCleanOption,
  preCleanStem,
  preserveOriginalOrthographyOptions,
  type AuditedImportItemPayload,
  type PreCleanedCandidate,
} from './src/utils/importAuditPipeline.ts';
import {
  enforceDependentOptionRule,
  normalizeStudyBlock,
} from './src/utils/studyQuestionV2.ts';
import {
  parseReauditResultsJson,
  splitBatchInHalf,
} from './src/utils/reauditJsonParser.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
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

const PRIMARY_TEXT_MODEL = PRIMARY_GEMINI_MODEL;
const FALLBACK_TEXT_MODEL = FALLBACK_GEMINI_MODELS[0];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Lightweight 5-minute TTL cache for identical text prompts (prevents burning quota on repeated clicks)
const AI_CACHE_TTL_MS = 5 * 60 * 1000;
const AI_CACHE_MAX_ENTRIES = 60;
const aiResponseCache = new Map<string, { expiresAt: number; payload: unknown }>();

function getCachedAiResponse<T>(key: string): T | null {
  const entry = aiResponseCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    aiResponseCache.delete(key);
    return null;
  }
  return entry.payload as T;
}

function setCachedAiResponse(key: string, payload: unknown): void {
  if (aiResponseCache.size >= AI_CACHE_MAX_ENTRIES) {
    const oldestKey = aiResponseCache.keys().next().value;
    if (oldestKey) aiResponseCache.delete(oldestKey);
  }
  aiResponseCache.set(key, { expiresAt: Date.now() + AI_CACHE_TTL_MS, payload });
}

// Per-model cooldown tracker (epoch ms) so quota-exhausted models (e.g. 20 req/day Free Tier)
// are bypassed immediately for their retryDelay window instead of failing repeatedly on every request.
const modelCooldownUntil = new Map<string, number>();

type GenerateContentResultWithModel = Awaited<
  ReturnType<GoogleGenAI['models']['generateContent']>
> & {
  _modelUsed?: string;
};

/**
 * Calls Gemini 4 Hydrogen first (with ThinkingLevel.LOW) and automatically falls back
 * to stable models (gemini-3.1-flash-lite -> gemini-2.5-flash) if the primary model
 * fails or hits rate/quota limits. Models that hit 429/quota or 404 enter an automatic
 * cooldown so subsequent calls route directly to healthy fallback models with zero 429 spam.
 * Only invalid API key (401/403) fails fast.
 */
async function generateContentWithRetry(
  ai: GoogleGenAI,
  request: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'> & {
    model?: string;
  }
): Promise<GenerateContentResultWithModel> {
  const { model: explicitModel, ...sdkRequest } = request;
  const modelsToTry = buildAvailableModelChain(explicitModel, modelCooldownUntil, Date.now());

  let lastError: unknown = null;

  for (let mIdx = 0; mIdx < modelsToTry.length; mIdx++) {
    const model = modelsToTry[mIdx];
    const hasNextFallback = mIdx < modelsToTry.length - 1;
    const maxAttempts = mIdx === 0 ? 2 : 1;
    const baseConfig = sdkRequest.config ?? {};
    const effectiveConfig =
      model === PRIMARY_TEXT_MODEL && !baseConfig.thinkingConfig
        ? { ...baseConfig, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
        : baseConfig;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const result = (await ai.models.generateContent({
          ...sdkRequest,
          model,
          config: effectiveConfig,
        })) as GenerateContentResultWithModel;
        result._modelUsed = model;
        // Clear any stale cooldown if the model succeeded on recovery
        if (modelCooldownUntil.has(model)) {
          modelCooldownUntil.delete(model);
        }
        return result;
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

        // If a cooldown applies (e.g. 429 daily quota / 429 rate limit / 404) or error is non-transient,
        // skip retries on this model and jump straight to the next fallback model cleanly.
        if (cooldownMs > 0 || !transient) {
          if (hasNextFallback) {
            const nextModel = modelsToTry[mIdx + 1];
            const cooldownLabel =
              cooldownMs >= 60_000
                ? `${Math.round(cooldownMs / 60_000)}m`
                : cooldownMs > 0
                  ? `${Math.round(cooldownMs / 1000)}s`
                  : '0s';
            console.info(
              `[Gemini] ${model} unavailable (cooldown ${cooldownLabel}); switching seamlessly to ${nextModel}.`
            );
          }
          break;
        }

        if (attempt < maxAttempts) {
          await sleep(800 * attempt);
        } else if (hasNextFallback) {
          console.info(
            `[Gemini] ${model} transient failure after ${maxAttempts} attempts; switching to ${modelsToTry[mIdx + 1]}.`
          );
        }
      }
    }
  }

  throw lastError;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  // Prevent Safari iOS / tablet browsers from caching dynamic API responses
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

  app.get('/api/health', async (req, res) => {
    const ai = getGeminiClient();
    const activeChain = buildAvailableModelChain(undefined, modelCooldownUntil, Date.now());
    const base = {
      ok: true,
      geminiConfigured: Boolean(ai),
      primaryModel: PRIMARY_TEXT_MODEL,
      activeModel: activeChain[0] || PRIMARY_TEXT_MODEL,
      fallbackModel: FALLBACK_TEXT_MODEL,
    };

    if (req.query.probe === '1') {
      if (!ai) {
        res.status(503).json({ ...base, probeOk: false, error: 'GEMINI_API_KEY no configurada' });
        return;
      }
      const started = Date.now();
      try {
        const probeResp = await generateContentWithRetry(ai, {
          contents: 'Responde únicamente con la palabra OK.',
          config: { maxOutputTokens: 16 },
        });
        res.json({
          ...base,
          probeOk: true,
          modelUsed: probeResp._modelUsed || PRIMARY_TEXT_MODEL,
          reply: (probeResp.text ?? '').trim().slice(0, 40),
          latencyMs: Date.now() - started,
        });
      } catch (err) {
        const friendly = extractFriendlyGeminiError(err, 'Error verificando modelo Gemini.');
        res.status(friendly.status).json({
          ...base,
          probeOk: false,
          error: friendly.message,
          latencyMs: Date.now() - started,
        });
      }
      return;
    }

    res.json(base);
  });

  // Free-tier Gemini Vision extraction for Apple Watch / Apple Fitness running screenshots
  app.post('/api/parse-apple-run', async (req, res) => {
    try {
      const { imageBase64, mimeType, note } = req.body ?? {};
      if (!imageBase64 || typeof imageBase64 !== 'string') {
        res.status(400).json({ error: 'Falta la imagen en formato base64.' });
        return;
      }
      if (imageBase64.length > 8_000_000) {
        res.status(413).json({ error: 'La imagen es demasiado grande. Comprímela antes de enviar.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'No se encontró GEMINI_API_KEY en el servidor. Configúrala en Settings > Secrets.',
        });
        return;
      }

      const allowedMimes = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'];
      const safeMime =
        typeof mimeType === 'string' && allowedMimes.includes(mimeType)
          ? mimeType
          : 'image/jpeg';

      const safeNote = typeof note === 'string' ? note.trim().slice(0, 300) : '';

      const prompt = [
        'Eres un analizador de capturas de pantalla de entrenamiento de carrera (Apple Fitness / Apple Entreno / Apple Watch / Strava).',
        'Extrae exactamente los datos visibles en la captura del entrenamiento de carrera.',
        'Si un dato no aparece en la captura, devuelve 0 para campos numéricos o array vacío para parciales.',
        'Para la fecha usa formato YYYY-MM-DD (si no se ve el año, asume 2026; si no se ve la fecha, devuelve cadena vacía).',
        'Para splits devuelve cada parcial por kilómetro en formato corto como "5\'30\\"".',
        safeNote ? `Nota adicional del atleta: "${safeNote}".` : '',
      ]
        .filter(Boolean)
        .join(' ');

      const response = await generateContentWithRetry(ai, {
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: safeMime,
                data: imageBase64,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              date: {
                type: Type.STRING,
                description: 'Fecha en formato YYYY-MM-DD o cadena vacía si no aparece.',
              },
              title: {
                type: Type.STRING,
                description: 'Título corto descriptivo de la carrera en español (ej. Rodaje Turia 7 km).',
              },
              distanceKm: {
                type: Type.NUMBER,
                description: 'Distancia total en kilómetros (ej. 7.02).',
              },
              durationSec: {
                type: Type.INTEGER,
                description: 'Tiempo total de la sesión en segundos.',
              },
              avgPaceSecPerKm: {
                type: Type.INTEGER,
                description: 'Ritmo medio en segundos por kilómetro (ej. 5:30/km = 330).',
              },
              cadenceSpm: {
                type: Type.INTEGER,
                description: 'Cadencia media en pasos por minuto (ppm) o 0 si no aparece.',
              },
              avgHr: {
                type: Type.INTEGER,
                description: 'Frecuencia cardíaca media (lpm) o 0 si no aparece.',
              },
              activeKcal: {
                type: Type.INTEGER,
                description: 'Calorías activas mostradas por Apple Watch o 0 si no aparece.',
              },
              splits: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Lista de parciales por km en formato M\'SS".',
              },
              summaryNote: {
                type: Type.STRING,
                description: 'Resumen técnico breve en 1 frase en español sobre la progresión de ritmos.',
              },
            },
            required: [
              'date',
              'title',
              'distanceKm',
              'durationSec',
              'avgPaceSecPerKm',
              'cadenceSpm',
              'avgHr',
              'activeKcal',
              'splits',
              'summaryNote',
            ],
          },
        },
      });

      const raw = (response.text ?? '').trim();
      if (!raw) {
        res.status(502).json({ error: 'Gemini no devolvió datos legibles de la captura.' });
        return;
      }

      const parsed = JSON.parse(raw);
      res.json({ ok: true, data: parsed });
    } catch (err: unknown) {
      const friendly = extractFriendlyGeminiError(err, 'Error al procesar la captura.');
      console.error('Error in /api/parse-apple-run:', err instanceof Error ? err.message : err);
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  // Free-tier Gemini Vision analysis for Nutrition Plate Scanner (Plan Déficit 2.150 kcal)
  app.post('/api/analyze-plate', async (req, res) => {
    try {
      const { imageBase64, mimeType, note, targetKcal, targetProteinG } = req.body ?? {};
      if (!imageBase64 || typeof imageBase64 !== 'string') {
        res.status(400).json({ error: 'Falta la foto del plato en formato base64.' });
        return;
      }
      if (imageBase64.length > 8_000_000) {
        res.status(413).json({ error: 'La imagen es demasiado grande. Comprímela antes de enviar.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'No se encontró GEMINI_API_KEY en el servidor. Configúrala en Settings > Secrets.',
        });
        return;
      }

      const allowedMimes = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'];
      const safeMime =
        typeof mimeType === 'string' && allowedMimes.includes(mimeType)
          ? mimeType
          : 'image/jpeg';
      const safeNote = typeof note === 'string' ? note.trim().slice(0, 300) : '';
      const safeTargetKcal = Number.isFinite(Number(targetKcal)) ? Math.round(Number(targetKcal)) : 2150;
      const safeTargetProt = Number.isFinite(Number(targetProteinG)) ? Math.round(Number(targetProteinG)) : 150;

      const prompt = [
        `Eres un nutricionista deportivo experto asesorando a un opositor en déficit calórico (${safeTargetKcal} kcal/día y ${safeTargetProt} g proteína/día).`,
        'Analiza esta foto de comida con rigor y estima calorías y macronutrientes totales de la ración visible.',
        'Desglosa los ingredientes detectados con su peso aproximado en gramos y su estimación de kcal y proteína.',
        'Da un consejo práctico y directo de 1-2 frases en español adaptado a su objetivo de déficit.',
        safeNote ? `Nota adicional del usuario: "${safeNote}".` : '',
      ]
        .filter(Boolean)
        .join(' ');

      const response = await generateContentWithRetry(ai, {
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: safeMime,
                data: imageBase64,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              nombre_plato: {
                type: Type.STRING,
                description: 'Nombre claro y descriptivo del plato en español.',
              },
              calorias: {
                type: Type.INTEGER,
                description: 'Calorías totales estimadas (kcal).',
              },
              proteina_g: {
                type: Type.INTEGER,
                description: 'Proteínas totales estimadas en gramos.',
              },
              hidratos_g: {
                type: Type.INTEGER,
                description: 'Hidratos de carbono totales estimados en gramos.',
              },
              grasas_g: {
                type: Type.INTEGER,
                description: 'Grasas totales estimadas en gramos.',
              },
              ingredientes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    nombre: { type: Type.STRING },
                    peso_g: { type: Type.INTEGER },
                    kcal: { type: Type.INTEGER },
                    prot_g: { type: Type.INTEGER },
                  },
                  required: ['nombre', 'peso_g', 'kcal', 'prot_g'],
                },
                description: 'Lista de ingredientes detectados con peso aproximado y macros.',
              },
              consejo_deficit: {
                type: Type.STRING,
                description: 'Consejo breve en español para ajustar el resto del día en déficit calórico.',
              },
            },
            required: [
              'nombre_plato',
              'calorias',
              'proteina_g',
              'hidratos_g',
              'grasas_g',
              'ingredientes',
              'consejo_deficit',
            ],
          },
        },
      });

      const raw = (response.text ?? '').trim();
      if (!raw) {
        res.status(502).json({ error: 'Gemini no devolvió un análisis legible para este plato.' });
        return;
      }

      const parsed = JSON.parse(raw);
      res.json({ ok: true, data: parsed });
    } catch (err: unknown) {
      const friendly = extractFriendlyGeminiError(err, 'Error al analizar el plato.');
      console.error('Error in /api/analyze-plate:', err instanceof Error ? err.message : err);
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  // Free-tier Gemini AI Food & Meal Search (Nutrición -> Menú -> Extras y escaneos)
  app.post('/api/ai-food-search', async (req, res) => {
    try {
      const { query, targetKcal, targetProteinG } = req.body ?? {};
      const safeQuery = typeof query === 'string' ? query.trim().slice(0, 300) : '';
      if (!safeQuery) {
        res.status(400).json({ error: 'Escribe qué alimento o comida quieres buscar.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'No se encontró GEMINI_API_KEY en el servidor. Configúrala en Settings > Secrets.',
        });
        return;
      }

      const safeTargetKcal = Number.isFinite(Number(targetKcal)) ? Math.round(Number(targetKcal)) : 2150;
      const safeTargetProt = Number.isFinite(Number(targetProteinG)) ? Math.round(Number(targetProteinG)) : 150;

      const prompt = [
        `Eres un nutricionista deportivo experto ayudando a un opositor a Policía Nacional en déficit calórico (${safeTargetKcal} kcal/día, ${safeTargetProt} g proteína/día).`,
        `El usuario ha escrito este alimento, ración o comida fuera de menú: "${safeQuery}".`,
        'Calcula sus calorías y macronutrientes realistas (estándar nutricional español/BEDCA/USDA).',
        'Devuelve entre 1 y 3 opciones prácticas en "items":',
        '- La primera opción DEBE corresponder exactamente a lo que escribió el usuario con su cantidad/ración estimada.',
        '- Si la búsqueda es genérica (sin gramos), añade 1 o 2 opciones de tamaño de ración útil (ej. ración pequeña/mediana o 100 g).',
        '- Si ya indicó cantidades exactas o varios ingredientes juntos, devuelve el plato completo combinado como primera opción.',
      ].join('\n');

      const cacheKey = `food:${safeQuery.toLowerCase()}:${safeTargetKcal}:${safeTargetProt}`;
      const cached = getCachedAiResponse<{ items: unknown[] }>(cacheKey);
      if (cached) {
        res.json({ ok: true, data: cached });
        return;
      }

      const response = await generateContentWithRetry(ai, {
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              items: {
                type: Type.ARRAY,
                description: 'Lista de 1 a 3 resultados nutricionales precisos.',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    nombre: {
                      type: Type.STRING,
                      description: 'Nombre claro en español del alimento o plato.',
                    },
                    porcion: {
                      type: Type.STRING,
                      description: 'Tamaño de ración (ej. "1 unidad (120 g)", "2 tostadas + café").',
                    },
                    kcal: { type: Type.INTEGER, description: 'Calorías totales estimadas (kcal).' },
                    proteina_g: { type: Type.INTEGER, description: 'Proteínas en gramos.' },
                    hidratos_g: { type: Type.INTEGER, description: 'Carbohidratos en gramos.' },
                    grasas_g: { type: Type.INTEGER, description: 'Grasas en gramos.' },
                    nota: {
                      type: Type.STRING,
                      description: 'Nota práctica muy corta (máx. 80 caracteres).',
                    },
                  },
                  required: ['nombre', 'porcion', 'kcal', 'proteina_g', 'hidratos_g', 'grasas_g', 'nota'],
                },
              },
            },
            required: ['items'],
          },
        },
      });

      const raw = (response.text ?? '').trim();
      if (!raw) {
        res.status(502).json({ error: 'Gemini no devolvió datos nutricionales para esta búsqueda.' });
        return;
      }

      const parsed = JSON.parse(raw) as {
        items?: Array<{
          nombre?: string;
          porcion?: string;
          kcal?: number;
          proteina_g?: number;
          hidratos_g?: number;
          grasas_g?: number;
          nota?: string;
        }>;
      };

      const sanitized = (parsed.items || [])
        .filter((it) => it && typeof it.nombre === 'string' && it.nombre.trim().length > 0)
        .slice(0, 4)
        .map((it) => ({
          nombre: String(it.nombre || '').trim().slice(0, 90),
          porcion: String(it.porcion || '1 ración').trim().slice(0, 60),
          kcal: Math.max(0, Math.min(4000, Math.round(Number(it.kcal) || 0))),
          proteina_g: Math.max(0, Math.min(300, Math.round(Number(it.proteina_g) || 0))),
          hidratos_g: Math.max(0, Math.min(500, Math.round(Number(it.hidratos_g) || 0))),
          grasas_g: Math.max(0, Math.min(300, Math.round(Number(it.grasas_g) || 0))),
          nota: String(it.nota || '').trim().slice(0, 120),
        }));

      if (sanitized.length === 0) {
        res.status(502).json({ error: 'No se pudieron calcular macros para esa búsqueda.' });
        return;
      }

      const payload = { items: sanitized };
      setCachedAiResponse(cacheKey, payload);
      res.json({ ok: true, data: payload });
    } catch (err: unknown) {
      const friendly = extractFriendlyGeminiError(err, 'Error buscando macros con Gemini IA.');
      console.error('Error in /api/ai-food-search:', err instanceof Error ? err.message : err);
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  // Free-tier Gemini Schedule Optimizer (supports both single-day and full-week scopes)
  app.post('/api/ai-schedule', async (req, res) => {
    try {
      const { userPrompt, currentWeekSummary, scope, targetDayKey } = req.body ?? {};
      const safePrompt = typeof userPrompt === 'string' ? userPrompt.trim().slice(0, 1200) : '';
      if (!safePrompt) {
        res.status(400).json({ error: 'Cuéntale a Gemini cómo quieres organizar tu horario o qué imprevistos tienes.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'No se encontró GEMINI_API_KEY en el servidor. Configúrala en Settings > Secrets.',
        });
        return;
      }

      const validDayKeys = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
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

      const scheduleCacheKey = `sched:${isSingleDay ? normalizedTargetDay : 'week'}:${safePrompt.toLowerCase()}:${safeSummary.slice(0, 400)}`;
      const cachedSchedule = getCachedAiResponse<Record<string, unknown>>(scheduleCacheKey);
      if (cachedSchedule) {
        res.json({ ok: true, data: cachedSchedule });
        return;
      }

      const response = await generateContentWithRetry(ai, {
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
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
                      description: 'Exactamente uno de: lunes, martes, miercoles, jueves, viernes, sabado, domingo',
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
                            description: 'Uno de: entreno, estudio, comida, trayecto, ducha, personal, descanso',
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
          },
        },
      });

      const raw = (response.text ?? '').trim();
      if (!raw) {
        res.status(502).json({ error: 'Gemini no pudo generar el horario en este momento.' });
        return;
      }

      const parsed = JSON.parse(raw);
      setCachedAiResponse(scheduleCacheKey, parsed);
      res.json({ ok: true, data: parsed });
    } catch (err: unknown) {
      const friendly = extractFriendlyGeminiError(err, 'Error generando el horario con Gemini.');
      console.error('Error in /api/ai-schedule:', err instanceof Error ? err.message : err);
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  // Free-tier Gemini Auto-Quiz Generator from Google Drive PDFs (TEMARIO EDUPOL) or local PDF
  app.post('/api/drive/generate-questions', async (req, res) => {
    try {
      const { fileId, fileName, tema, temaTitle, count, existingStems, pdfBase64 } = req.body ?? {};
      const safeCount = Math.max(5, Math.min(25, Math.round(Number(count) || 15)));
      const safeTema = Math.max(1, Math.min(45, Math.round(Number(tema) || 1)));
      const safeFileName = typeof fileName === 'string' ? fileName.trim().slice(0, 140) : `Tema ${safeTema}.pdf`;
      const safeTemaTitle = typeof temaTitle === 'string' ? temaTitle.trim().slice(0, 160) : '';

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'No se encontró GEMINI_API_KEY en el servidor. Configúrala en Settings > Secrets.',
        });
        return;
      }

      let base64Data = '';

      if (typeof pdfBase64 === 'string' && pdfBase64.length > 0) {
        if (pdfBase64.length > 22_000_000) {
          res.status(413).json({ error: 'El archivo PDF supera el límite de 16 MB.' });
          return;
        }
        base64Data = pdfBase64;
      } else {
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
          res.status(401).json({ error: 'Conecta Google Drive primero para leer tus PDFs.' });
          return;
        }
        if (typeof fileId !== 'string' || !/^[a-zA-Z0-9_-]{5,128}$/.test(fileId)) {
          res.status(400).json({ error: 'Identificador de archivo de Google Drive inválido.' });
          return;
        }

        // Strict allowlisted Google Drive endpoint (no arbitrary URLs)
        const driveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
        const driveRes = await fetch(driveUrl, {
          headers: { Authorization: authHeader },
        });
        if (driveRes.status === 401 || driveRes.status === 403) {
          res.status(401).json({ error: 'Tu sesión de Google Drive ha expirado. Vuelve a conectar Google Drive.' });
          return;
        }
        if (!driveRes.ok) {
          res.status(502).json({ error: `No se pudo leer el PDF desde Google Drive (${driveRes.status}).` });
          return;
        }
        const arrayBuf = await driveRes.arrayBuffer();
        if (arrayBuf.byteLength > 18 * 1024 * 1024) {
          res.status(413).json({ error: 'El PDF de Drive supera los 18 MB permitidos para análisis automático.' });
          return;
        }
        base64Data = Buffer.from(arrayBuf).toString('base64');
      }

      const avoidList = Array.isArray(existingStems)
        ? existingStems
            .filter((s): s is string => typeof s === 'string')
            .slice(0, 40)
            .map((s) => `- ${s.slice(0, 120)}`)
            .join('\n')
        : '';

      const prompt = [
        `Eres un preparador experto de oposiciones a Policía Nacional (Escala Básica, BOE 2026) redactando preguntas tipo test oficiales de la Dirección General de la Policía (DGP).`,
        `Lee rigurosamente el PDF adjunto ("${safeFileName}", Tema ${safeTema}${safeTemaTitle ? ` — ${safeTemaTitle}` : ''}) y crea exactamente ${safeCount} preguntas INÉDITAS, rigurosas y variadas basadas exclusivamente en el contenido del documento.`,
        'Reglas estrictas de formato DGP:',
        '- Exactamente 3 opciones (A, B, C) por pregunta, plausibles y precisas (evita opciones absurdas).',
        '- Incluye preguntas de artículos concretos, plazos, competencias, definiciones y supuestos trampa frecuentes en el examen oficial.',
        '- Indica el índice correcto (0 = A, 1 = B, 2 = C), distribuyendo de forma equilibrada entre 0, 1 y 2.',
        '- Incluye referencia legal exacta del PDF en "ref" (ej. "Art. 17.2 CE", "LO 2/1986 art. 5") y una explicación clara en "exp" (1-2 frases).',
        avoidList ? `NO repitas ni parafrasees estas preguntas ya existentes en el banco:\n${avoidList}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const response = await generateContentWithRetry(ai, {
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: base64Data,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    enunciado: { type: Type.STRING, description: 'Pregunta clara estilo examen oficial DGP.' },
                    opcionA: { type: Type.STRING },
                    opcionB: { type: Type.STRING },
                    opcionC: { type: Type.STRING },
                    correcta: { type: Type.INTEGER, description: '0 para A, 1 para B, 2 para C' },
                    ref: { type: Type.STRING, description: 'Artículo, ley o epígrafe exacto del PDF' },
                    exp: { type: Type.STRING, description: 'Explicación breve justificando la respuesta correcta.' },
                  },
                  required: ['enunciado', 'opcionA', 'opcionB', 'opcionC', 'correcta', 'ref', 'exp'],
                },
              },
            },
            required: ['questions'],
          },
        },
      });

      const raw = (response.text ?? '').trim();
      if (!raw) {
        res.status(502).json({ error: 'Gemini no devolvió preguntas para este PDF.' });
        return;
      }

      const parsed = JSON.parse(raw) as {
        questions?: Array<{
          enunciado: string;
          opcionA: string;
          opcionB: string;
          opcionC: string;
          correcta: number;
          ref: string;
          exp: string;
        }>;
      };

      const sanitized = (parsed.questions || [])
        .filter(
          (q) =>
            q &&
            typeof q.enunciado === 'string' &&
            q.enunciado.trim().length >= 8 &&
            typeof q.opcionA === 'string' &&
            typeof q.opcionB === 'string' &&
            typeof q.opcionC === 'string'
        )
        .map((q) => ({
          tema: safeTema,
          enunciado: q.enunciado.trim().slice(0, 950),
          opciones: [
            q.opcionA.trim().slice(0, 380),
            q.opcionB.trim().slice(0, 380),
            q.opcionC.trim().slice(0, 380),
          ] as [string, string, string],
          correcta: (q.correcta === 1 ? 1 : q.correcta === 2 ? 2 : 0) as 0 | 1 | 2,
          ref: String(q.ref || '').trim().slice(0, 150),
          exp: String(q.exp || '').trim().slice(0, 1100),
          fuente: `Drive IA · T${safeTema}`,
        }));

      res.json({ ok: true, data: { questions: sanitized } });
    } catch (err: unknown) {
      const friendly = extractFriendlyGeminiError(err, 'Error generando preguntas desde el PDF.');
      console.error('Error in /api/drive/generate-questions:', err instanceof Error ? err.message : err);
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  const BOE_2026_AUDIT_PROMPT_RULES = [
    'Eres un auditor jurídico experto en oposiciones a Policía Nacional (Escala Básica, BOE 2026, 45 temas oficiales).',
    '',
    'FASE 1 — LIMPIEZA Y NORMALIZACIÓN (CON PROTECCIÓN ABSOLUTA DE ORTOGRAFÍA/GRAMÁTICA):',
    '- Elimina cualquier marca de respuesta colada en las opciones: (X), (x), [X], *, ✓, ✔ o similares.',
    '- Elimina cabeceras, pies de página, marcas de agua y restos de academias pegados a enunciados u opciones (DEPOL, GEOPOL, JURISPOL, EBPOL, ZETAPOL, ACOPOL, PROVANCE, RESERVADOS TODOS LOS DERECHOS, SIMULACRO..., números de página sueltos, URLs o correos).',
    '- Normaliza tipografía en preguntas jurídicas/técnicas: elimina numeración/guiones sobrantes al inicio (ej. "2. - " -> texto limpio), corrige erratas evidentes de OCR y contradicciones de nombre de persona dentro de un mismo supuesto práctico, y normaliza los huecos de texto a ______ en línea.',
    '- PROHIBIDO CORREGIR FALTAS EN PREGUNTAS DE ORTOGRAFÍA, ACENTUACIÓN, GRAMÁTICA O LÉXICO: si una pregunta evalúa ortografía, acentuación, grafía, tildes o léxico (ej. "correctamente escrita", "incorrectamente escrita", "error ortográfico", "acentuada", "palabra llana/aguda/esdrújula", "tilde diacrítica", "grafía", Temas 36–37), RESPETA Y COPIA LITERALMENTE la grafía, letras y tildes exactas de las opciones originales del PDF. JAMÁS corrijas faltas intencionadas ni tildes incorrectas que forman parte del ejercicio (quita solo prefijos a)/b)/c), marcas (X)/* o restos de academia).',
    '',
    'FASE 2 — AUDITORÍA JURÍDICA OBLIGATORIA (5 COMPROBACIONES ESTRICTAS POR PREGUNTA):',
    '1) Clasificación estricta (Esquema v2):',
    '   - bloque: "TEORIA" | "INGLES" | "PSICOTECNICOS".',
    '   - Ortografía (Tema 36) y Gramática (Tema 37) SIEMPRE van en bloque "TEORIA" con tema 36 o 37.',
    '   - Inglés va en bloque "INGLES" con tema = null. Psicotécnicos van en bloque "PSICOTECNICOS" con tema = null.',
    '   - Para bloque "TEORIA", asigna el tema oficial BOE 2026 entre 1 y 45:',
    '     T1 El Derecho/Código Civil · T2 CE I · T3 CE II · T4 Unión Europea · T5 AGE · T6 Funcionarios/TREBEP · T7 Ministerio del Interior (RD 207/2024) · T8 DGP (Orden INT/859/2023) · T9 LO 2/1986 y LO 9/2015 / LO 4/2010 · T10 Extranjería I (LO 4/2000, RD 1155/2024) · T11 Extranjería II (infracciones/expulsión) · T12 Protección Internacional · T13 Seguridad Privada · T14 Infraestructuras Críticas · T15 LO 4/2015 Seguridad Ciudadana · T16 Derecho Penal Parte General · T17 Derecho Penal Parte Especial (homicidio, lesiones, libertad, patrimonio...) · T18 Delitos contra la Administración/Justicia/Orden Público · T19 Derecho Procesal Penal (LECrim, LO 1/2025 Tribunales de Instancia) · T20 Violencia de Género/Doméstica · T21 Estatuto de la Víctima · T22 PRL · T23 Marco normativo básico PRL · T24 Protección de Datos (LO 7/2021, RGPD, LOPDGDD) · T25 Derechos Humanos · T26 Globalización · T27 Actitudes y valores · T28 Principios éticos · T29 Inmigración · T30 Geografía humana · T31 Seguridad · T32 Drogodependencias · T33 Desarrollo sostenible · T34 Gramática/Comunicación (si aplica) · T35 Contabilidad/Ortografía previa -> USA T36 Ortografía y T37 Gramática española · T38 Informática básica · T39 Redes informáticas · T40 Ciberdelincuencia/Seguridad informática · T41 Armas (RD 137/1993 y RD 726/2020) · T42 Planimetría/Topografía · T43 Energía/Electricidad · T44 Electrónica · T45 Vehículos prioritarios/Seguridad vial.',
    '2) Validación estricta de respuesta única (OBLIGATORIO EVALUAR a), b) Y c) POR SEPARADO):',
    '   - ANTES de dar el visto bueno o fijar "correcta", evalúa la veracidad jurídica/técnica de opcionA, opcionB y opcionC POR SEPARADO en "analisisOpciones" y asigna booleano a "cumpleEnunciadoA", "cumpleEnunciadoB" y "cumpleEnunciadoC" (true si esa opción concreta cumple lo exigido por el enunciado: verdadera si pide la correcta; incorrecta/falsa si pide la incorrecta).',
    '   - Si MÁS DE UNA opción es jurídicamente correcta/cumple el enunciado (ej. dos literales ciertos del mismo artículo constitucional o legal -> 2 o 3 true), o NINGUNA cumple lo que exige el enunciado (ej. pide señalar la incorrecta y las tres están jurídicamente bien -> 0 true), o falta contexto/imagen/texto, MÁRCALA OBLIGATORIAMENTE como anulable: true y explica con exactitud el defecto en motivoAnulable.',
    '   - Solo cuando EXACTAMENTE UNA opción (1 true y 2 false) satisface el enunciado la pregunta puede tener anulable: false.',
    '3) Control de vigencia temporal (2026) y actualización normativa BOE 2026 con literalidad extrema:',
    '   - VIGENCIA TEMPORAL EN 2026: Marca obligatoriamente como anulable: true cualquier pregunta basada en plazos legales, ventanas temporales o disposiciones transitorias YA VENCIDOS en 2026 — especialmente la Disposición Adicional 8ª de la Ley 20/2022 de Memoria Democrática (plazo de solicitud de nacionalidad cerrado definitivamente en octubre de 2025).',
    '   - Verifica y ACTUALIZA activamente el enunciado, las opciones y la solución si están desfasados frente a la normativa vigente en 2026 (cuando exista actualización directa sin destruir la pregunta):',
    '     * RD 207/2024 (Estructura Ministerio del Interior: DG de Coordinación y Estudios, CITCO como Punto Nacional de Contacto ORA, etc.)',
    '     * Orden INT/859/2023 (Estructura y funciones de la Dirección General de la Policía - DGP)',
    '     * RD 1155/2024 (Nuevo Reglamento de Extranjería vigente, que deroga el RD 557/2011)',
    '     * LO 1/2025 (Eficiencia del Servicio Público de Justicia: Tribunales de Instancia y sus Secciones en sustitución de los antiguos Juzgados unipersonales)',
    '     * RD 726/2020 (Modificación Reglamento de Armas)',
    '     * LO 7/2021 (Protección de Datos Personales en el ámbito penal/policial)',
    '     * LO 4/2015, Código Penal vigente, LECrim vigente, TREBEP (RDL 5/2015) y LO 4/2010.',
    '   - EXTREMA LA LITERALIDAD EN ESTAS LEYES CLAVE (verifica palabra por palabra y artículo exacto antes de validar o corregir):',
    '     * Art. 54 Ley 40/2015 (LRJSP): principios de organización y funcionamiento de la AGE (descentralización funcional, desconcentración funcional y territorial, economía, suficiencia y adecuación estricta de los medios a los fines institucionales, simplicidad, claridad y proximidad a los ciudadanos, etc.) — no confundir con el art. 3 Ley 40/2015.',
    '     * Arts. 67 y 70 del Reglamento General de Circulación (RD 1428/2003, RGC): art. 67 regula vehículos prioritarios en servicio urgente (prioridad de paso, señales luminosas/acústicas, posibilidad de omitir acústicas si no entraña peligro, obligación de respetar órdenes de agentes); art. 70 regula vehículos NO prioritarios en servicio de urgencia (advertidor acústico/emergencia/pañuelo, obligados a respetar normas de circulación).',
    '     * Art. 23.3 LO 7/2021 frente a LO 3/2018 (LOPDGDD): en tratamientos policiales/penales rige la LO 7/2021 (restricción/aplazamiento motivado de información o derechos del art. 23.3 LO 7/2021, tutela ante la autoridad de protección de datos y régimen propio; NO confundir sus plazos ni excepciones con la LO 3/2018 ni el RGPD).',
    '     * Art. 5 LO 2/1986 (LOFCS): literalidad exacta de los 6 principios básicos de actuación (adecuación al ordenamiento jurídico, relaciones con la comunidad —congruencia, oportunidad y proporcionalidad en el uso de medios y armas—, tratamiento de detenidos, dedicación profesional, secreto profesional y responsabilidad).',
    '     * Art. 4.2 LO 1/2004 (Violencia de Género): literalidad exacta de los principios/objetivos educativos asignados a cada etapa (Educación Infantil, Primaria, ESO, Bachillerato y FP, Educación para personas adultas y Universidades).',
    '     * Art. 53 LO 4/2000 (Extranjería): infracciones GRAVES (distinguir exactamente de las leves del art. 52 y muy graves del art. 54, en coherencia con el RD 1155/2024).',
    '   - Si actualizaste la pregunta por cambio normativo, marca actualizadaBOE: true y detalla exactamente qué se actualizó en notaActualizacion (citando la norma 2026). Si la pregunta ya estaba conforme al BOE 2026 sin cambios normativos, pon actualizadaBOE: false y notaActualizacion: "".',
    '4) Resolución jurídica independiente:',
    '   - Resuelve jurídicamente CADA pregunta desde cero sin fiarte ciegamente de la plantilla/clave del PDF.',
    '   - Marca correcta = 0 (opcionA), 1 (opcionB) o 2 (opcionC) coincidiendo con la ÚNICA opción cuyo cumpleEnunciado sea true.',
    '   - Redacta retroalimentacion (1-3 frases) citando ley y artículo exactos (o regla gramatical/ortográfica/lógica).',
    '   - Si el PDF aportaba una clave original (pdfOriginalCorrecta: 0, 1 o 2) y tu resolución independiente da una opción distinta, marca respuestaCorregida: true y explica el error de la clave del PDF en motivoCambioRespuesta.',
    '5) Opciones dependientes:',
    '   - Si una opción dice "Todas son correctas", "Ambas son correctas", "Ninguna es correcta", "A y B son correctas" o similar, colócala en opcionC.',
  ].join('\n');

  const AUDITED_QUESTION_ITEM_SCHEMA = {
    type: Type.OBJECT,
    properties: {
      tempId: { type: Type.STRING, description: 'Identificador de entrada si se proporcionó, o q_1, q_2...' },
      bloque: {
        type: Type.STRING,
        description: 'Exactamente "TEORIA", "INGLES" o "PSICOTECNICOS" (Ortografía/Gramática van en "TEORIA").',
      },
      tema: {
        type: Type.INTEGER,
        nullable: true,
        description: 'Entero 1-45 SOLO si bloque es "TEORIA". null si bloque es "INGLES" o "PSICOTECNICOS".',
      },
      enunciado: { type: Type.STRING, description: 'Enunciado limpio, normalizado y actualizado al BOE 2026.' },
      opcionA: { type: Type.STRING, description: 'Opción A limpia sin prefijo "a)" ni marcas (X). En preguntas de ortografía/léxico, copiar grafía y tildes LITERALES del PDF.' },
      opcionB: { type: Type.STRING, description: 'Opción B limpia sin prefijo "b)" ni marcas (X). En preguntas de ortografía/léxico, copiar grafía y tildes LITERALES del PDF.' },
      opcionC: { type: Type.STRING, description: 'Opción C limpia sin prefijo "c)" ni marcas (X). En preguntas de ortografía/léxico, copiar grafía y tildes LITERALES del PDF.' },
      analisisOpciones: {
        type: Type.STRING,
        description: 'Evaluación individual breve de a), b) y c) por separado antes de fijar correcta/anulable.',
      },
      cumpleEnunciadoA: {
        type: Type.BOOLEAN,
        description: 'true si opcionA cumple jurídicamente/técnicamente lo exigido por el enunciado; false si no lo cumple.',
      },
      cumpleEnunciadoB: {
        type: Type.BOOLEAN,
        description: 'true si opcionB cumple jurídicamente/técnicamente lo exigido por el enunciado; false si no lo cumple.',
      },
      cumpleEnunciadoC: {
        type: Type.BOOLEAN,
        description: 'true si opcionC cumple jurídicamente/técnicamente lo exigido por el enunciado; false si no lo cumple.',
      },
      correcta: { type: Type.INTEGER, description: '0 para A, 1 para B, 2 para C (resolución independiente).' },
      pdfOriginalCorrecta: {
        type: Type.INTEGER,
        nullable: true,
        description: 'Clave original que venía marcada en el PDF (0, 1 o 2), o null si no había clave.',
      },
      retroalimentacion: {
        type: Type.STRING,
        description: 'Justificación jurídica concisa citando ley y artículo exactos vigentes en 2026.',
      },
      actualizadaBOE: {
        type: Type.BOOLEAN,
        description: 'true SOLO si se modificó enunciado, opciones o respuesta por actualización normativa BOE 2026.',
      },
      notaActualizacion: {
        type: Type.STRING,
        description: 'Detalle del cambio normativo aplicado (vacío si actualizadaBOE es false).',
      },
      anulable: {
        type: Type.BOOLEAN,
        description: 'true OBLIGATORIO si 0 o más de 1 opciones cumplen el enunciado, si se basa en un plazo legal vencido en 2026 (ej. DA 8ª LMD), o si es ambigua/incompleta.',
      },
      motivoAnulable: {
        type: Type.STRING,
        description: 'Motivo técnico concreto si anulable es true (vacío si es válida).',
      },
      respuestaCorregida: {
        type: Type.BOOLEAN,
        description: 'true si la resolución jurídica independiente difiere de pdfOriginalCorrecta.',
      },
      motivoCambioRespuesta: {
        type: Type.STRING,
        description: 'Explicación del cambio respecto a la clave del PDF (vacío si no cambió).',
      },
    },
    required: [
      'tempId',
      'bloque',
      'enunciado',
      'opcionA',
      'opcionB',
      'opcionC',
      'analisisOpciones',
      'cumpleEnunciadoA',
      'cumpleEnunciadoB',
      'cumpleEnunciadoC',
      'correcta',
      'retroalimentacion',
      'actualizadaBOE',
      'notaActualizacion',
      'anulable',
      'motivoAnulable',
      'respuestaCorregida',
      'motivoCambioRespuesta',
    ],
  };

  interface RawGeminiAuditedItem {
    tempId?: string;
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
    pdfOriginalCorrecta?: number | null;
    retroalimentacion?: string;
    actualizadaBOE?: boolean;
    notaActualizacion?: string;
    anulable?: boolean;
    motivoAnulable?: string;
    respuestaCorregida?: boolean;
    motivoCambioRespuesta?: string;
  }

  function mapRawAuditedItemToPayload(
    raw: RawGeminiAuditedItem,
    opts: {
      index: number;
      explicitTema: number | null;
      defaultOrigen: string;
      sourceCandidate?: PreCleanedCandidate;
    }
  ): AuditedImportItemPayload | null {
    if (!raw || typeof raw.enunciado !== 'string') return null;

    const bloque = normalizeStudyBlock(raw.bloque, opts.sourceCandidate?.bloqueHint || 'TEORIA');
    const rawTemaNum =
      opts.explicitTema ??
      (typeof raw.tema === 'number' && Number.isFinite(raw.tema) && raw.tema >= 1 && raw.tema <= 45
        ? Math.round(raw.tema)
        : opts.sourceCandidate?.temaHint ?? null);
    const tema = bloque === 'TEORIA' ? (rawTemaNum ?? 1) : null;

    const stemClean = preCleanStem(raw.enunciado);
    const preserveOrthography = isOrthographyOrGrammarQuestion(
      opts.sourceCandidate?.enunciado || stemClean.text,
      tema
    );
    const optA = preCleanOption(raw.opcionA || '', { preserveOrthography });
    const optB = preCleanOption(raw.opcionB || '', { preserveOrthography });
    const optC = preCleanOption(raw.opcionC || '', { preserveOrthography });
    if (stemClean.text.length < 6 || !optA.text || !optB.text || !optC.text) {
      return null;
    }

    const baseCorrectIdx: 0 | 1 | 2 = raw.correcta === 1 ? 1 : raw.correcta === 2 ? 2 : 0;

    // Enforce independent per-option single-answer rule deterministically
    const singleRule = evaluateSingleValidOptionRule({
      cumpleA: raw.cumpleEnunciadoA,
      cumpleB: raw.cumpleEnunciadoB,
      cumpleC: raw.cumpleEnunciadoC,
      analisisOpciones: raw.analisisOpciones,
      currentAnulable: Boolean(raw.anulable),
      currentMotivo: raw.motivoAnulable,
      currentCorrecta: baseCorrectIdx,
    });
    const correctIdx = singleRule.correcta;

    let rawOpts: [
      { texto: string; esCorrecta: boolean },
      { texto: string; esCorrecta: boolean },
      { texto: string; esCorrecta: boolean },
    ] = [
      { texto: optA.text.slice(0, 380), esCorrecta: correctIdx === 0 },
      { texto: optB.text.slice(0, 380), esCorrecta: correctIdx === 1 },
      { texto: optC.text.slice(0, 380), esCorrecta: correctIdx === 2 },
    ];

    // Hard safeguard: if we have the original local PDF options for an orthography/grammar
    // question, restore their literal spelling/tildes if Gemini tried to auto-correct them.
    let orthographyRestored = false;
    if (opts.sourceCandidate && preserveOrthography) {
      const preserved = preserveOriginalOrthographyOptions({
        enunciado: opts.sourceCandidate.enunciado,
        tema,
        originalOptions: opts.sourceCandidate.opciones,
        auditedOptions: rawOpts,
      });
      rawOpts = preserved.opciones;
      orthographyRestored = preserved.restored;
    }

    const enforced = enforceDependentOptionRule(rawOpts, true);

    const pdfOriginalCorrecta: 0 | 1 | 2 | null =
      opts.sourceCandidate?.pdfOriginalCorrecta !== undefined
        ? opts.sourceCandidate.pdfOriginalCorrecta
        : raw.pdfOriginalCorrecta === 0 ||
            raw.pdfOriginalCorrecta === 1 ||
            raw.pdfOriginalCorrecta === 2
          ? raw.pdfOriginalCorrecta
          : null;

    const respuestaCorregida =
      Boolean(raw.respuestaCorregida) ||
      (pdfOriginalCorrecta !== null && pdfOriginalCorrecta !== correctIdx);

    const expiredReason = detectExpired2026Provision(stemClean.text, [
      enforced.opciones[0].texto,
      enforced.opciones[1].texto,
      enforced.opciones[2].texto,
    ]);

    const actualizadaBOE = Boolean(raw.actualizadaBOE);
    const anulable = singleRule.anulable || Boolean(expiredReason);
    const resolvedMotivoAnulable =
      singleRule.motivoAnulable ||
      expiredReason ||
      'Pregunta ambigua, incompleta o sin solución única.';

    const preCleanNotes = Array.from(
      new Set<string>([
        ...(opts.sourceCandidate?.preCleanApplied || []),
        ...stemClean.notes,
        ...optA.notes,
        ...optB.notes,
        ...optC.notes,
        ...(orthographyRestored ? ['Grafía original de ortografía protegida literalmente'] : []),
      ])
    );

    return {
      tempId:
        opts.sourceCandidate?.tempId ||
        (typeof raw.tempId === 'string' && raw.tempId.trim() ? raw.tempId.trim() : `aud_${opts.index + 1}`),
      bloque,
      tema,
      enunciado: stemClean.text.slice(0, 950),
      opciones: enforced.opciones,
      permitirBarajado: enforced.permitirBarajado,
      retroalimentacion: normalizeImportTypography(raw.retroalimentacion || '').slice(0, 1200),
      actualizadaBOE,
      notaActualizacion:
        actualizadaBOE && raw.notaActualizacion
          ? normalizeImportTypography(raw.notaActualizacion).slice(0, 600)
          : undefined,
      anulable,
      motivoAnulable: anulable
        ? normalizeImportTypography(resolvedMotivoAnulable).slice(0, 450)
        : undefined,
      cumpleEnunciadoA: raw.cumpleEnunciadoA,
      cumpleEnunciadoB: raw.cumpleEnunciadoB,
      cumpleEnunciadoC: raw.cumpleEnunciadoC,
      analisisOpciones: raw.analisisOpciones
        ? normalizeImportTypography(raw.analisisOpciones).slice(0, 500)
        : undefined,
      respuestaCorregida,
      motivoCambioRespuesta: respuestaCorregida
        ? normalizeImportTypography(
            raw.motivoCambioRespuesta ||
              'La resolución jurídica independiente según BOE 2026 difiere de la clave original del PDF.'
          ).slice(0, 500)
        : undefined,
      pdfOriginalCorrecta,
      origen: opts.sourceCandidate?.origen || opts.defaultOrigen,
      preCleanApplied: preCleanNotes,
    };
  }

  // Phase 1 + Phase 2 mandatory BOE 2026 audit for locally extracted PDF test questions
  app.post('/api/study/audit-import-questions', async (req, res) => {
    try {
      const { questions, fileName, temaOverride } = req.body ?? {};
      if (!Array.isArray(questions) || questions.length === 0) {
        res.status(400).json({ error: 'Se requiere un lote de preguntas para auditar.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'No se encontró GEMINI_API_KEY en el servidor. Configúrala en Settings > Secrets.',
        });
        return;
      }

      const safeFileName =
        typeof fileName === 'string' && fileName.trim()
          ? fileName.trim().slice(0, 140)
          : 'simulacro.pdf';
      const cleanBaseName = safeFileName.replace(/\.pdf$/i, '').slice(0, 50);
      const explicitTema =
        typeof temaOverride === 'number' &&
        Number.isFinite(temaOverride) &&
        temaOverride >= 1 &&
        temaOverride <= 45
          ? Math.round(temaOverride)
          : null;

      const batchInput: PreCleanedCandidate[] = [];
      for (let i = 0; i < Math.min(questions.length, 25); i++) {
        const q = questions[i] as Record<string, unknown> | null;
        if (!q || typeof q !== 'object') continue;
        const opts = Array.isArray(q.opciones) ? q.opciones : [];
        if (opts.length !== 3) continue;
        const cleaned = preCleanCandidateQuestion({
          tempId: typeof q.tempId === 'string' && q.tempId.trim() ? q.tempId.trim() : `cand_${i + 1}`,
          enunciado: String(q.enunciado || ''),
          opciones: [String(opts[0] || ''), String(opts[1] || ''), String(opts[2] || '')],
          correcta:
            q.pdfOriginalCorrecta !== undefined
              ? (q.pdfOriginalCorrecta as number | string | null)
              : (q.correcta as number | string | null | undefined),
          temaHint: typeof q.temaHint === 'number' ? q.temaHint : explicitTema,
          refHint: typeof q.refHint === 'string' ? q.refHint : undefined,
          expHint: typeof q.expHint === 'string' ? q.expHint : undefined,
          origen:
            typeof q.origen === 'string' && q.origen.trim()
              ? q.origen.trim()
              : `PDF · ${cleanBaseName}`,
        });
        if (cleaned.enunciado.length >= 6 && cleaned.opciones.every((o) => o.length >= 1)) {
          batchInput.push(cleaned);
        }
      }

      if (batchInput.length === 0) {
        res.status(400).json({ error: 'Ninguna pregunta del lote tenía enunciado y 3 opciones válidas.' });
        return;
      }

      const candidateMap = new Map<string, PreCleanedCandidate>();
      batchInput.forEach((c) => candidateMap.set(c.tempId, c));

      const payloadForAi = batchInput.map((c) => ({
        tempId: c.tempId,
        enunciado: c.enunciado,
        opcionA: c.opciones[0],
        opcionB: c.opciones[1],
        opcionC: c.opciones[2],
        pdfOriginalCorrecta: c.pdfOriginalCorrecta,
        temaHint: c.temaHint,
        refHint: c.refHint || '',
      }));

      const prompt = [
        BOE_2026_AUDIT_PROMPT_RULES,
        '',
        `Archivo origen: "${safeFileName}".`,
        explicitTema
          ? `El usuario ha indicado el Tema ${explicitTema} como referencia (si la pregunta es de bloque TEORIA, asigna tema=${explicitTema}, salvo que sea claramente INGLES o PSICOTECNICOS).`
          : 'Asigna el bloque y tema oficial BOE 2026 que corresponda estrictamente a cada pregunta.',
        'Devuelve EXACTAMENTE un objeto en "auditedQuestions" por cada pregunta de entrada, preservando su "tempId".',
        'No inventes preguntas extra ni omitas ninguna de la lista de entrada.',
        '',
        'PREGUNTAS A AUDITAR (JSON):',
        JSON.stringify(payloadForAi),
      ].join('\n');

      const response = await generateContentWithRetry(ai, {
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              auditedQuestions: {
                type: Type.ARRAY,
                items: AUDITED_QUESTION_ITEM_SCHEMA,
              },
            },
            required: ['auditedQuestions'],
          },
        },
      });

      const raw = (response.text ?? '').trim();
      if (!raw) {
        res.status(502).json({ error: 'Gemini no devolvió la auditoría jurídica BOE 2026 para este lote.' });
        return;
      }

      const parsed = JSON.parse(raw) as { auditedQuestions?: RawGeminiAuditedItem[] };
      const auditedList = Array.isArray(parsed.auditedQuestions) ? parsed.auditedQuestions : [];

      const auditedQuestions: AuditedImportItemPayload[] = [];
      auditedList.forEach((item, idx) => {
        const sourceCandidate =
          (item.tempId && candidateMap.get(item.tempId)) || batchInput[idx];
        const mapped = mapRawAuditedItemToPayload(item, {
          index: idx,
          explicitTema,
          defaultOrigen: `PDF · ${cleanBaseName}`,
          sourceCandidate,
        });
        if (mapped) auditedQuestions.push(mapped);
      });

      res.json({
        ok: true,
        data: {
          auditedQuestions,
          modelUsed: response._modelUsed || PRIMARY_TEXT_MODEL,
        },
      });
    } catch (err: unknown) {
      const friendly = extractFriendlyGeminiError(
        err,
        'Error ejecutando la auditoría jurídica BOE 2026 con Gemini.'
      );
      console.error(
        'Error in /api/study/audit-import-questions:',
        err instanceof Error ? err.message : err
      );
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  // Batch Re-Audit of EXISTING Firestore/local Question Bank (up to 15 questions per call)
  // Integral CNP Escala Básica 45-topic rules (Jurídicas BOE 2026, Sociales doctrina/ONU/INE/OMS, Técnico-Científicas RAE/RGC/OSI/armas)
  app.post('/api/study/reaudit-bank-batch', async (req, res) => {
    try {
      const { questions } = req.body ?? {};
      if (!Array.isArray(questions) || questions.length === 0) {
        res.status(400).json({ error: 'Se requiere un lote de preguntas existentes para re-auditar.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'No se encontró GEMINI_API_KEY en el servidor. Configúrala en Settings > Secrets.',
        });
        return;
      }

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
        res.status(400).json({ error: 'Ninguna pregunta del lote tiene formato válido v2.' });
        return;
      }

      const inputById = new Map<string, InputBankQuestion>();
      batchInput.forEach((q) => inputById.set(q.id, q));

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

      const buildReauditPrompt = (chunk: InputBankQuestion[]) =>
        [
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
          '6) Sé CONCISO (1-2 frases máximo en analisisOpciones y retroalimentacion) y devuelve exactamente un objeto por cada "id" de entrada sin omitir ninguno.',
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

      const reauditSchema = {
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

      const executeReauditChunk = async (
        chunk: InputBankQuestion[],
        depth: number
      ): Promise<{ results: RawReauditResult[]; modelUsed: string }> => {
        try {
          const response = await generateContentWithRetry(ai, {
            contents: buildReauditPrompt(chunk),
            config: {
              maxOutputTokens: 16384,
              responseMimeType: 'application/json',
              responseSchema: reauditSchema,
            },
          });

          const rawText = (response.text ?? '').trim();
          const results = parseReauditResultsJson<RawReauditResult>(rawText);
          return {
            results,
            modelUsed: response._modelUsed || PRIMARY_TEXT_MODEL,
          };
        } catch (chunkErr) {
          const canSplit =
            chunk.length >= 4 &&
            depth < 2 &&
            shouldFallbackToNextModel(chunkErr);
          if (canSplit) {
            const [left, right] = splitBatchInHalf(chunk);
            console.warn(
              `[Reaudit] Sub-splitting batch of ${chunk.length} -> ${left.length} + ${right.length} after error:`,
              chunkErr instanceof Error ? chunkErr.message.slice(0, 180) : chunkErr
            );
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
        res.status(502).json({ error: 'Gemini no devolvió resultados para este lote de re-auditoría.' });
        return;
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

      res.json({
        ok: true,
        data: {
          items: auditedItems,
          modelUsed,
        },
      });
    } catch (err: unknown) {
      const friendly = extractFriendlyGeminiError(
        err,
        'Error ejecutando la re-auditoría del banco con Gemini.'
      );
      console.error(
        'Error in /api/study/reaudit-bank-batch:',
        err instanceof Error ? err.message : err
      );
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  // Multimodal Gemini PDF Question-Bank Importer (scanned PDFs, PDFs without selectable text, or notes -> questions)
  // Always executes Phase 1 cleanup + Phase 2 BOE 2026 legal audit and returns audited items for Staging review.
  app.post('/api/study/import-bank-pdf', async (req, res) => {
    try {
      const { pdfBase64, pageImages, fileName, tema, mode, existingStems } = req.body ?? {};
      const hasPdfBase64 = typeof pdfBase64 === 'string' && pdfBase64.length > 0;
      const validPageImages = Array.isArray(pageImages)
        ? pageImages.filter((img): img is string => typeof img === 'string' && img.length > 100).slice(0, 12)
        : [];

      if (!hasPdfBase64 && validPageImages.length === 0) {
        res.status(400).json({ error: 'Falta el archivo PDF o las páginas renderizadas para analizar.' });
        return;
      }
      if (hasPdfBase64 && pdfBase64.length > 22_000_000) {
        res.status(413).json({ error: 'El PDF supera el límite de 16 MB permitidos.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'No se encontró GEMINI_API_KEY en el servidor. Configúrala en Settings > Secrets.',
        });
        return;
      }

      const safeFileName =
        typeof fileName === 'string' && fileName.trim()
          ? fileName.trim().slice(0, 140)
          : 'banco_preguntas.pdf';
      const explicitTema =
        typeof tema === 'number' && Number.isFinite(tema) && tema >= 1 && tema <= 45
          ? Math.round(tema)
          : null;
      const safeMode = mode === 'generate' ? 'generate' : 'extract';

      const avoidList = Array.isArray(existingStems)
        ? existingStems
            .filter((s): s is string => typeof s === 'string')
            .slice(0, 35)
            .map((s) => `- ${s.slice(0, 110)}`)
            .join('\n')
        : '';

      const prompt = [
        BOE_2026_AUDIT_PROMPT_RULES,
        '',
        safeMode === 'extract'
          ? `TAREA DE EXTRACCIÓN + AUDITORÍA: Analiza visualmente el PDF adjunto ("${safeFileName}"), ignorando páginas en blanco o portadas. Si contiene preguntas tipo test / simulacros, EXTRAE TODAS las preguntas (hasta 50 por llamada) limpiando marcas de academia y ejecutando obligatoriamente las 5 comprobaciones de auditoría BOE 2026. Si el PDF tiene hoja de respuestas o marcas como (X)/*, anota esa clave original en "pdfOriginalCorrecta" (0, 1 o 2), pero resuelve independientemente para fijar "correcta". Si el PDF son apuntes/temario sin preguntas tipo test, genera 20 preguntas inéditas de nivel examen oficial DGP conformes al BOE 2026.`
          : `TAREA DE CREACIÓN + AUDITORÍA: Lee rigurosamente el PDF adjunto ("${safeFileName}") y redacta 20 preguntas tipo test inéditas de nivel examen oficial DGP (3 opciones A, B, C), ya verificadas y actualizadas al BOE 2026, con retroalimentación citando ley y artículo exactos.`,
        explicitTema
          ? `Asigna el tema ${explicitTema} a las preguntas de bloque "TEORIA".`
          : 'Asigna automáticamente bloque ("TEORIA", "INGLES" o "PSICOTECNICOS") y tema oficial (1-45 solo para TEORIA, null en el resto).',
        '- Exactamente 3 opciones (opcionA, opcionB, opcionC). Si el test original tuviera 4 opciones, conserva las 3 más relevantes incluyendo siempre la correcta.',
        '- Devuelve "detectedMode": "extracted" si extrajiste preguntas reales del PDF o "generated" si creaste preguntas desde apuntes.',
        avoidList ? `Evita duplicar estas preguntas ya presentes en el banco:\n${avoidList}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const parts: Array<
        { inlineData: { mimeType: string; data: string } } | { text: string }
      > = [];

      if (hasPdfBase64) {
        parts.push({
          inlineData: {
            mimeType: 'application/pdf',
            data: pdfBase64,
          },
        });
      } else {
        for (const imgBase64 of validPageImages) {
          parts.push({
            inlineData: {
              mimeType: 'image/jpeg',
              data: imgBase64,
            },
          });
        }
      }
      parts.push({ text: prompt });

      const response = await generateContentWithRetry(ai, {
        contents: { parts },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              detectedMode: {
                type: Type.STRING,
                description: '"extracted" si se extrajeron preguntas de test del PDF, o "generated" si se crearon desde apuntes.',
              },
              auditedQuestions: {
                type: Type.ARRAY,
                items: AUDITED_QUESTION_ITEM_SCHEMA,
              },
            },
            required: ['detectedMode', 'auditedQuestions'],
          },
        },
      });

      const raw = (response.text ?? '').trim();
      if (!raw) {
        res.status(502).json({ error: 'Gemini no devolvió preguntas legibles para este PDF.' });
        return;
      }

      const parsed = JSON.parse(raw) as {
        detectedMode?: string;
        auditedQuestions?: RawGeminiAuditedItem[];
      };

      const cleanBaseName = safeFileName.replace(/\.pdf$/i, '').slice(0, 48);
      const auditedQuestions: AuditedImportItemPayload[] = [];
      (parsed.auditedQuestions || []).forEach((item, idx) => {
        const mapped = mapRawAuditedItemToPayload(item, {
          index: idx,
          explicitTema,
          defaultOrigen: `PDF · ${cleanBaseName}`,
        });
        if (mapped) auditedQuestions.push(mapped);
      });

      res.json({
        ok: true,
        data: {
          detectedMode: parsed.detectedMode === 'generated' ? 'generated' : 'extracted',
          auditedQuestions,
          modelUsed: response._modelUsed || PRIMARY_TEXT_MODEL,
        },
      });
    } catch (err: unknown) {
      const friendly = extractFriendlyGeminiError(err, 'Error importando y auditando preguntas desde el PDF.');
      console.error('Error in /api/study/import-bank-pdf:', err instanceof Error ? err.message : err);
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  // Factual, Legal (BOE 2026) & Quality Verification Filter for Paper Simulacro Questions
  app.post('/api/study/verify-simulacro', async (req, res) => {
    try {
      const { questions } = req.body ?? {};
      if (!Array.isArray(questions) || questions.length === 0) {
        res.status(400).json({ error: 'Se requiere una lista de preguntas para verificar.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'Clave de Gemini no configurada en el servidor para la verificación jurídica IA.',
        });
        return;
      }

      interface IncomingVerifyQuestion {
        id: string;
        tema: number;
        enunciado: string;
        opciones: [string, string, string];
        correcta: 0 | 1 | 2;
        ref?: string;
      }

      const sanitizedInput: IncomingVerifyQuestion[] = questions
        .slice(0, 120)
        .filter(
          (q: unknown): q is IncomingVerifyQuestion =>
            Boolean(q) &&
            typeof q === 'object' &&
            typeof (q as { id?: unknown }).id === 'string' &&
            typeof (q as { enunciado?: unknown }).enunciado === 'string' &&
            Array.isArray((q as { opciones?: unknown }).opciones) &&
            (q as { opciones: unknown[] }).opciones.length === 3
        )
        .map((q) => ({
          id: String(q.id).slice(0, 120),
          tema: Math.max(1, Math.min(45, Math.round(Number(q.tema) || 1))),
          enunciado: String(q.enunciado).trim().slice(0, 600),
          opciones: [
            String(q.opciones[0] || '').trim().slice(0, 300),
            String(q.opciones[1] || '').trim().slice(0, 300),
            String(q.opciones[2] || '').trim().slice(0, 300),
          ] as [string, string, string],
          correcta: (q.correcta === 1 ? 1 : q.correcta === 2 ? 2 : 0) as 0 | 1 | 2,
          ref: typeof q.ref === 'string' ? q.ref.trim().slice(0, 120) : '',
        }));

      if (sanitizedInput.length === 0) {
        res.status(400).json({ error: 'No se recibieron preguntas válidas para verificar.' });
        return;
      }

      const cacheKey = `verify_sim:${sanitizedInput
        .map((q) => `${q.id}:${q.correcta}:${q.enunciado.slice(0, 40)}`)
        .join('|')}`;
      const cached = getCachedAiResponse<{ verdicts: unknown[]; checkedCount: number }>(cacheKey);
      if (cached) {
        res.json({ ok: true, data: cached });
        return;
      }

      const BATCH_SIZE = 25;
      const batches: IncomingVerifyQuestion[][] = [];
      for (let i = 0; i < sanitizedInput.length; i += BATCH_SIZE) {
        batches.push(sanitizedInput.slice(i, i + BATCH_SIZE));
      }

      const systemInstruction = [
        'Eres un miembro del Tribunal Calificador de la Oposición a Policía Nacional (Escala Básica España, normativa vigente 2026).',
        'Audita rigurosamente cada pregunta tipo test (3 opciones: 0=A, 1=B, 2=C) ANTES de imprimir el simulacro oficial.',
        'REGLA DE ORO ORTOGRAFÍA/GRAMÁTICA: Si una pregunta evalúa ortografía, acentuación o léxico (ej. "correctamente escrita", "incorrectamente escrita", "error ortográfico", "acentuada", "palabra llana", Temas 36–37), PROHIBIDO corregir faltas intencionadas o tildes en las opciones.',
        'Comprueba: (1) Exactitud jurídica/técnica vigente en 2026 con literalidad estricta en leyes clave (CE 1978, CP, LECrim, art. 5 LO 2/1986, LO 4/2015, art. 53 LO 4/2000 y RD 1155/2024, RD 207/2024, Orden INT/859/2023, Ley 39/2015, art. 54 Ley 40/2015, art. 23.3 LO 7/2021 vs LO 3/2018, art. 4.2 LO 1/2004, arts. 67/70 RGC, RAE/OLE 2010, Reglamento de Armas, informática/redes).',
        '(2) Evalúa a), b) y c) POR SEPARADO: exige que exista UNA Y SOLO UNA opción inequívocamente válida y que coincida exactamente con "correcta". Si 0 o 2+ opciones cumplen el enunciado, devuelve status="reject".',
        '(3) Control de vigencia temporal 2026: rechaza (status="reject") cualquier pregunta basada en plazos legales ya vencidos en 2026 (como la DA 8ª de la Ley 20/2022 de Memoria Democrática, cerrada en octubre de 2025) o normativa derogada sin solución directa.',
        'Devuelve en "issues" ÚNICAMENTE las preguntas con problemas:',
        '- status="fix": si tiene un error concreto corregible (clave "correcta" equivocada o errata de OCR en pregunta NO ortográfica). Indica "reason" concisa en español y solo los campos corregidos.',
        '- status="reject": si es ambigua (0 o 2+ opciones cumplen el enunciado), basada en plazos vencidos en 2026 o normativa derogada sin solución directa, o incomprensible.',
        'Si una pregunta es correcta y vigente, NO la incluyas en "issues". No inventes fallos donde no los hay.',
      ].join(' ');

      const verifyBatch = async (batch: IncomingVerifyQuestion[]) => {
        const compactPayload = batch.map((q) => ({
          id: q.id,
          tema: q.tema,
          enunciado: q.enunciado,
          opciones: q.opciones,
          correcta: q.correcta,
          ref: q.ref || undefined,
        }));

        const response = await generateContentWithRetry(ai, {
          contents: `Audita estas ${batch.length} preguntas de oposición Policía Nacional Escala Básica y devuelve solo las que requieran corrección o descarte:\n${JSON.stringify(compactPayload)}`,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                issues: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      id: { type: Type.STRING },
                      status: { type: Type.STRING, enum: ['fix', 'reject'] },
                      reason: { type: Type.STRING },
                      correctedEnunciado: { type: Type.STRING },
                      correctedOpciones: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                      correctedCorrecta: { type: Type.INTEGER },
                    },
                    required: ['id', 'status', 'reason'],
                  },
                },
              },
              required: ['issues'],
            },
          },
        });

        const parsed = JSON.parse((response.text || '{"issues":[]}').trim()) as {
          issues?: Array<{
            id?: string;
            status?: string;
            reason?: string;
            correctedEnunciado?: string;
            correctedOpciones?: string[];
            correctedCorrecta?: number;
          }>;
        };

        const validIds = new Set(batch.map((q) => q.id));
        return (parsed.issues || [])
          .filter((item) => item && typeof item.id === 'string' && validIds.has(item.id))
          .map((item) => {
            const status = item.status === 'fix' ? 'fix' : 'reject';
            const correctedOpciones =
              Array.isArray(item.correctedOpciones) && item.correctedOpciones.length === 3
                ? ([
                    String(item.correctedOpciones[0] || '').trim(),
                    String(item.correctedOpciones[1] || '').trim(),
                    String(item.correctedOpciones[2] || '').trim(),
                  ] as [string, string, string])
                : undefined;
            const correctedCorrecta =
              item.correctedCorrecta === 0 ||
              item.correctedCorrecta === 1 ||
              item.correctedCorrecta === 2
                ? (item.correctedCorrecta as 0 | 1 | 2)
                : undefined;

            return {
              id: String(item.id),
              status,
              reason: String(item.reason || 'Incorrección detectada por el filtro de calidad.').slice(0, 240),
              correctedEnunciado: item.correctedEnunciado
                ? String(item.correctedEnunciado).trim().slice(0, 600)
                : undefined,
              correctedOpciones,
              correctedCorrecta,
            };
          });
      };

      const batchResults = await Promise.all(batches.map((b) => verifyBatch(b)));
      const verdicts = batchResults.flat();
      const resultPayload = {
        checkedCount: sanitizedInput.length,
        verdicts,
      };
      setCachedAiResponse(cacheKey, resultPayload);
      res.json({ ok: true, data: resultPayload });
    } catch (err: unknown) {
      const friendly = extractFriendlyGeminiError(
        err,
        'No se pudo completar la verificación jurídica con IA.'
      );
      console.error('Error in /api/study/verify-simulacro:', err instanceof Error ? err.message : err);
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  // Free-tier Gemini Personalized Progress Coaching Tips (Entrenamiento + Peso/Nutrición + Estudio)
  app.post('/api/ai-progress-tips', async (req, res) => {
    try {
      const { snapshot } = req.body ?? {};
      if (!snapshot || typeof snapshot !== 'object') {
        res.status(400).json({ error: 'Faltan los datos de progreso para analizar.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'No se encontró GEMINI_API_KEY en el servidor. Configúrala en Settings > Secrets.',
        });
        return;
      }

      const serialized = JSON.stringify(snapshot).slice(0, 5000);
      const prompt = [
        'Eres el entrenador físico, nutricionista deportivo y preparador de oposición a Policía Nacional (Escala Básica BOE 2026) de este opositor.',
        'Analiza sus métricas reales frente a sus objetivos editables actuales (1.000 m, dominadas estrictas, peso objetivo, déficit calórico/proteína, nota media de simulacros frente al corte y bloques A/B/C) y respeta sus protocolos médicos (hombro infraespinoso derecho y lumbar McGill).',
        'Dame recomendaciones concretas, accionables, directas y realistas en español para mejorar cada pilar esta misma semana.',
        `Datos actuales del opositor (JSON):\n${serialized}`,
      ].join('\n\n');

      const tipsCacheKey = `tips:${serialized.slice(0, 600)}`;
      const cachedTips = getCachedAiResponse<Record<string, unknown>>(tipsCacheKey);
      if (cachedTips) {
        res.json({ ok: true, data: cachedTips });
        return;
      }

      const response = await generateContentWithRetry(ai, {
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              resumen_general: {
                type: Type.STRING,
                description: 'Diagnóstico global honesto y motivador en 2 frases.',
              },
              entreno_tips: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3 consejos concretos para mejorar 1.000 m, dominadas y cuidado articular.',
              },
              peso_nutricion_tips: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3 consejos concretos para peso objetivo, déficit y proteína.',
              },
              estudio_tips: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3 consejos concretos para superar la nota de corte, bloques débiles y gestión del riesgo.',
              },
              prioridad_semana: {
                type: Type.STRING,
                description: '1 foco principal claro y medible para los próximos 7 días.',
              },
            },
            required: [
              'resumen_general',
              'entreno_tips',
              'peso_nutricion_tips',
              'estudio_tips',
              'prioridad_semana',
            ],
          },
        },
      });

      const raw = (response.text ?? '').trim();
      if (!raw) {
        res.status(502).json({ error: 'Gemini no devolvió consejos en este momento.' });
        return;
      }

      const parsed = JSON.parse(raw);
      setCachedAiResponse(tipsCacheKey, parsed);
      res.json({ ok: true, data: parsed });
    } catch (err: unknown) {
      const friendly = extractFriendlyGeminiError(err, 'Error generando consejos con IA.');
      console.error('Error in /api/ai-progress-tips:', err instanceof Error ? err.message : err);
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  // Gemini 4 Hydrogen Explanation Generator for Estudio / Quiz Review (BOE 2026)
  app.post('/api/study/explain-question', async (req, res) => {
    try {
      const { tema, enunciado, opciones, correcta, ref } = req.body ?? {};
      const safeEnunciado = typeof enunciado === 'string' ? enunciado.trim().slice(0, 700) : '';
      const safeOpciones = Array.isArray(opciones)
        ? opciones.slice(0, 3).map((o) => String(o || '').trim().slice(0, 350))
        : [];
      const safeCorrecta = Number(correcta);
      if (!safeEnunciado || safeOpciones.length !== 3 || ![0, 1, 2].includes(safeCorrecta)) {
        res.status(400).json({ error: 'Datos de la pregunta incompletos para generar explicación.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'No se encontró GEMINI_API_KEY en el servidor. Configúrala en Settings > Secrets.',
        });
        return;
      }

      const safeTema = Number.isFinite(Number(tema)) ? Math.max(1, Math.min(45, Math.round(Number(tema)))) : 1;
      const safeRef = typeof ref === 'string' ? ref.trim().slice(0, 160) : '';
      const cacheKey = `exp:t${safeTema}:${safeCorrecta}:${safeEnunciado.toLowerCase().slice(0, 220)}`;
      const cached = getCachedAiResponse<{ explicacion: string; referencia: string; regla_memoria: string; modelUsed?: string }>(cacheKey);
      if (cached) {
        res.json({ ok: true, data: cached });
        return;
      }

      const correctLetter = ['A', 'B', 'C'][safeCorrecta];
      const prompt = [
        `Eres profesor titular experto de Policía Nacional Escala Básica (BOE 2026), Tema ${safeTema}.`,
        'Redacta una explicación clara, rigurosa y breve en español que justifique por qué la opción correcta es verdadera y descarte brevemente las distractoras.',
        `Enunciado: ${safeEnunciado}`,
        `A) ${safeOpciones[0]}`,
        `B) ${safeOpciones[1]}`,
        `C) ${safeOpciones[2]}`,
        `Respuesta marcada como correcta: ${correctLetter}`,
        safeRef ? `Referencia actual: ${safeRef}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const response = await generateContentWithRetry(ai, {
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              explicacion: {
                type: Type.STRING,
                description: 'Explicación jurídica/técnica directa de 2 a 4 frases en español.',
              },
              referencia: {
                type: Type.STRING,
                description: 'Artículo, ley o norma exacta BOE 2026 (ej. Art. 17.2 CE, LO 2/1986).',
              },
              regla_memoria: {
                type: Type.STRING,
                description: 'Truco breve de memorización o palabra clave para examen (1 frase).',
              },
            },
            required: ['explicacion', 'referencia', 'regla_memoria'],
          },
        },
      });

      const raw = (response.text ?? '').trim();
      if (!raw) {
        res.status(502).json({ error: 'Gemini no devolvió una explicación para esta pregunta.' });
        return;
      }
      const parsed = JSON.parse(raw) as {
        explicacion?: string;
        referencia?: string;
        regla_memoria?: string;
      };
      const payload = {
        explicacion: String(parsed.explicacion || '').trim().slice(0, 900),
        referencia: String(parsed.referencia || safeRef || `Tema ${safeTema} BOE 2026`).trim().slice(0, 160),
        regla_memoria: String(parsed.regla_memoria || '').trim().slice(0, 240),
        modelUsed: response._modelUsed || PRIMARY_TEXT_MODEL,
      };
      setCachedAiResponse(cacheKey, payload);
      res.json({ ok: true, data: payload });
    } catch (err: unknown) {
      const friendly = extractFriendlyGeminiError(err, 'Error generando explicación con Gemini IA.');
      console.error('Error in /api/study/explain-question:', err instanceof Error ? err.message : err);
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  // Free-tier Gemini Training Plan PDF Extractor (Carrera + Fuerza)
  app.post('/api/parse-training-pdf', async (req, res) => {
    try {
      const { pdfBase64, fileName, note } = req.body ?? {};
      if (!pdfBase64 || typeof pdfBase64 !== 'string') {
        res.status(400).json({ error: 'Falta el archivo PDF en formato base64.' });
        return;
      }
      if (pdfBase64.length > 22_000_000) {
        res.status(413).json({ error: 'El PDF supera el límite de 16 MB permitidos.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'No se encontró GEMINI_API_KEY en el servidor. Configúrala en Settings > Secrets.',
        });
        return;
      }

      const safeName = typeof fileName === 'string' ? fileName.trim().slice(0, 140) : 'entrenamiento.pdf';
      const safeNote = typeof note === 'string' ? note.trim().slice(0, 300) : '';

      const prompt = [
        'Eres un preparador físico de oposiciones a Policía Nacional (Escala Básica CNP).',
        `Analiza el PDF adjunto ("${safeName}") y extrae las sesiones de entrenamiento estructuradas que contenga.`,
        'Contexto del atleta: Lunes suele ser tirada larga de carrera, Miércoles series en pistas (Turia o Burjassot), Viernes tirada larga intensa de carrera, Martes Fuerza A y Jueves Fuerza B (Activa Club Nou Mestalla).',
        'Extrae únicamente los días que aparezcan realmente en el PDF:',
        '- Para sesiones de carrera usa dayId exactamente "lunes", "miercoles" o "viernes". Si es una sesión de series/intervalos marca isInterval: true e indica intervalReps, intervalDistanceM, intervalTargetSecMin, intervalTargetSecMax e intervalRestSec.',
        '- Para sesiones de fuerza/gimnasio usa dayId exactamente "martes" o "jueves" con la lista de ejercicios (title, sets, targetReps, restSec, cue, phase).',
        'Si el PDF solo contiene carrera deja strengthSessions vacío; si solo contiene fuerza deja runSessions vacío.',
        safeNote ? `Indicación adicional del usuario: "${safeNote}".` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const response = await generateContentWithRetry(ai, {
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: pdfBase64,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: {
                type: Type.STRING,
                description: 'Resumen claro en español (1-2 frases) del plan detectado en el PDF.',
              },
              runSessions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    dayId: { type: Type.STRING, description: 'lunes, miercoles o viernes' },
                    title: { type: Type.STRING },
                    subtitle: { type: Type.STRING },
                    location: { type: Type.STRING },
                    targetDistanceKm: { type: Type.NUMBER },
                    targetPaceLabel: { type: Type.STRING },
                    structure: { type: Type.ARRAY, items: { type: Type.STRING } },
                    cues: { type: Type.ARRAY, items: { type: Type.STRING } },
                    isInterval: { type: Type.BOOLEAN },
                    intervalReps: { type: Type.INTEGER },
                    intervalDistanceM: { type: Type.INTEGER },
                    intervalTargetSecMin: { type: Type.INTEGER },
                    intervalTargetSecMax: { type: Type.INTEGER },
                    intervalRestSec: { type: Type.INTEGER },
                  },
                  required: ['dayId', 'title', 'subtitle', 'location', 'targetDistanceKm', 'targetPaceLabel', 'structure', 'cues'],
                },
              },
              strengthSessions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    dayId: { type: Type.STRING, description: 'martes o jueves' },
                    name: { type: Type.STRING },
                    subtitle: { type: Type.STRING },
                    location: { type: Type.STRING },
                    duration: { type: Type.STRING },
                    exercises: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          title: { type: Type.STRING },
                          sets: { type: Type.INTEGER },
                          targetReps: { type: Type.INTEGER },
                          restSec: { type: Type.INTEGER },
                          cue: { type: Type.STRING },
                          phase: { type: Type.STRING },
                        },
                        required: ['title', 'sets', 'targetReps', 'restSec', 'cue'],
                      },
                    },
                  },
                  required: ['dayId', 'name', 'exercises'],
                },
              },
            },
            required: ['summary', 'runSessions', 'strengthSessions'],
          },
        },
      });

      const raw = (response.text ?? '').trim();
      if (!raw) {
        res.status(502).json({ error: 'Gemini no pudo extraer sesiones de entrenamiento de este PDF.' });
        return;
      }

      const parsed = JSON.parse(raw);
      res.json({ ok: true, data: parsed });
    } catch (err: unknown) {
      const friendly = extractFriendlyGeminiError(err, 'Error leyendo el PDF de entrenamiento.');
      console.error('Error in /api/parse-training-pdf:', err instanceof Error ? err.message : err);
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  // 10. Multimodal Full-PDF Weekly Schedule + Daily Training Plan Parser (strict application/json, all pages)
  app.post('/api/parse-schedule-pdf', async (req, res) => {
    try {
      const { pdfBase64, pageImages, fileName, extractedTextHint } = req.body ?? {};
      const hasPdf = typeof pdfBase64 === 'string' && pdfBase64.length >= 64;
      const validImages = Array.isArray(pageImages)
        ? pageImages
            .filter((img): img is string => typeof img === 'string' && img.length >= 64)
            .slice(0, 16)
        : [];

      if (!hasPdf && validImages.length === 0) {
        res.status(400).json({ error: 'Falta el PDF o las páginas renderizadas para analizar.' });
        return;
      }
      if (hasPdf && pdfBase64.length > 22_000_000) {
        res.status(413).json({ error: 'El PDF supera el límite permitido para envío directo.' });
        return;
      }
      const totalImgLen = validImages.reduce((acc, s) => acc + s.length, 0);
      if (totalImgLen > 22_000_000) {
        res.status(413).json({ error: 'Las páginas del PDF superan el tamaño máximo permitido.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'No se encontró GEMINI_API_KEY en el servidor. Configúrala en Settings > Secrets.',
        });
        return;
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
        '4. Devuelve ÚNICAMENTE JSON válido cumpliendo el esquema estricto { horarioSemanal, planEntrenoSemanal }.',
        safeHint
          ? `Referencia secundaria de texto extraído de todas las páginas (úsala como apoyo ortográfico y para no perder cifras ni tablas): ${safeHint}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');

      const dayBlockArraySchema = {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            inicio: { type: Type.STRING, description: 'Hora de inicio en formato HH:MM' },
            fin: { type: Type.STRING, description: 'Hora de fin en formato HH:MM' },
            titulo: { type: Type.STRING, description: 'Texto limpio completo de esa única celda' },
            categoria: {
              type: Type.STRING,
              enum: ['Estudio', 'Entreno', 'Trayecto', 'Comida', 'Descanso'],
            },
          },
          required: ['inicio', 'fin', 'titulo', 'categoria'],
        },
      };

      const trainingExerciseSchema = {
        type: Type.OBJECT,
        properties: {
          bloque: { type: Type.STRING, description: 'Ej. Calentamiento, Activación, Fuerza 1.º, Circuito, Descarga' },
          ejercicio: { type: Type.STRING, description: 'Nombre exacto del ejercicio del PDF' },
          seriesReps: { type: Type.STRING, description: 'Series y repeticiones o tiempo (ej. 4×8, 3×30s)' },
          descanso: { type: Type.STRING, description: 'Descanso indicado (ej. 2\'00", 60", Sin pausa)' },
          claveTecnica: { type: Type.STRING, description: 'Indicaciones técnicas, carga o cuidados articulares' },
        },
        required: ['bloque', 'ejercicio', 'seriesReps', 'descanso', 'claveTecnica'],
      };

      const trainingDaySchema = {
        type: Type.OBJECT,
        properties: {
          tituloCorto: { type: Type.STRING },
          tipo: {
            type: Type.STRING,
            enum: ['Carrera', 'Fuerza', 'Recuperacion', 'Descanso'],
          },
          horario: { type: Type.STRING },
          ubicacion: { type: Type.STRING },
          subtituloRitmo: { type: Type.STRING },
          descripcion: { type: Type.STRING },
          ejercicios: {
            type: Type.ARRAY,
            items: trainingExerciseSchema,
          },
        },
        required: [
          'tituloCorto',
          'tipo',
          'horario',
          'ubicacion',
          'subtituloRitmo',
          'descripcion',
          'ejercicios',
        ],
      };

      const sevenDayScheduleSchema = {
        type: Type.OBJECT,
        properties: {
          lunes: dayBlockArraySchema,
          martes: dayBlockArraySchema,
          miercoles: dayBlockArraySchema,
          jueves: dayBlockArraySchema,
          viernes: dayBlockArraySchema,
          sabado: dayBlockArraySchema,
          domingo: dayBlockArraySchema,
        },
        required: [
          'lunes',
          'martes',
          'miercoles',
          'jueves',
          'viernes',
          'sabado',
          'domingo',
        ],
      };

      const sevenDayTrainingSchema = {
        type: Type.OBJECT,
        properties: {
          lunes: trainingDaySchema,
          martes: trainingDaySchema,
          miercoles: trainingDaySchema,
          jueves: trainingDaySchema,
          viernes: trainingDaySchema,
          sabado: trainingDaySchema,
          domingo: trainingDaySchema,
        },
        required: [
          'lunes',
          'martes',
          'miercoles',
          'jueves',
          'viernes',
          'sabado',
          'domingo',
        ],
      };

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

      const response = await generateContentWithRetry(ai, {
        contents: { parts },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              horarioSemanal: sevenDayScheduleSchema,
              planEntrenoSemanal: sevenDayTrainingSchema,
            },
            required: ['horarioSemanal', 'planEntrenoSemanal'],
          },
        },
      });

      const raw = (response.text ?? '').trim();
      if (!raw) {
        res.status(502).json({ error: 'Gemini no devolvió ningún bloque horario del PDF.' });
        return;
      }

      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const rawSchedule = parsed.horarioSemanal ?? parsed;
      const normalizedSchedule = normalizeParsedColumnSchedule(rawSchedule);
      const normalizedTraining = normalizeParsedWeeklyTrainingPlan(
        parsed.planEntrenoSemanal,
        normalizedSchedule.days
      );

      res.json({
        ok: true,
        data: {
          ...normalizedSchedule,
          planEntrenoSemanal: normalizedTraining.plan,
          hasTrainingPlanDetail: normalizedTraining.hasTrainingPlanDetail,
          activeTrainingDaysCount: normalizedTraining.activeTrainingDaysCount,
          totalExercisesCount: normalizedTraining.totalExercisesCount,
        },
      });
    } catch (err: unknown) {
      const friendly = extractFriendlyGeminiError(err, 'Error analizando visualmente el PDF de horario.');
      console.error('Error in /api/parse-schedule-pdf:', err instanceof Error ? err.message : err);
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  // 11. Multimodal OCR Fallback for Non-Selectable / Scanned Master PDFs (e.g. Nutrition Weekly Diet)
  app.post('/api/ocr-pdf-text', async (req, res) => {
    try {
      const { pdfBase64, pageImages, fileName, purpose } = req.body ?? {};
      const hasPdf = typeof pdfBase64 === 'string' && pdfBase64.length >= 64;
      const validImages = Array.isArray(pageImages)
        ? pageImages
            .filter((img): img is string => typeof img === 'string' && img.length >= 64)
            .slice(0, 10)
        : [];

      if (!hasPdf && validImages.length === 0) {
        res.status(400).json({ error: 'Falta el PDF o las imágenes de página para realizar OCR.' });
        return;
      }
      if (hasPdf && pdfBase64.length > 22_000_000) {
        res.status(413).json({ error: 'El PDF supera el límite de tamaño permitido.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'No se encontró GEMINI_API_KEY en el servidor. Configúrala en Settings > Secrets.',
        });
        return;
      }

      const safeName = typeof fileName === 'string' ? fileName.trim().slice(0, 140) : 'documento.pdf';
      const isNutrition = purpose === 'nutrition';

      const prompt = isNutrition
        ? [
            `Transcribe fielmente todo el menú/dieta semanal visible en "${safeName}".`,
            'Si está en formato tabla por columnas de días, léelo DÍA POR DÍA (LUNES, MARTES, MIÉRCOLES, JUEVES, VIERNES, SÁBADO, DOMINGO) sin mezclar días.',
            'Para cada día escribe el nombre del día en una línea y debajo cada toma con etiqueta clara: "Desayuno:", "Comida:", "Merienda:", "Cena:" (y kcal / proteínas si aparecen).',
            'Ignora páginas en blanco (especialmente al final). Devuelve únicamente el texto estructurado limpio sin comentarios adicionales.',
          ].join('\n')
        : [
            `Transcribe fielmente todo el contenido legible del PDF "${safeName}" respetando columnas y días por separado.`,
            'Ignora páginas en blanco. Devuelve únicamente el texto limpio estructurado sin explicaciones adicionales.',
          ].join('\n');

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

      const response = await generateContentWithRetry(ai, {
        contents: { parts },
      });

      const text = (response.text ?? '').trim();
      if (!text) {
        res.status(502).json({ error: 'No se pudo leer texto visualmente en este PDF.' });
        return;
      }

      res.json({ ok: true, data: { text } });
    } catch (err: unknown) {
      const friendly = extractFriendlyGeminiError(err, 'Error analizando visualmente el PDF con IA.');
      console.error('Error in /api/ocr-pdf-text:', err instanceof Error ? err.message : err);
      res.status(friendly.status).json({ error: friendly.message });
    }
  });

  const httpServer = createHttpServer(app);

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders(res, filePath) {
          if (
            filePath.endsWith('index.html') ||
            filePath.endsWith('sw.js') ||
            filePath.endsWith('registerSW.js') ||
            filePath.endsWith('manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Entrenamiento Plan CNP running at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
