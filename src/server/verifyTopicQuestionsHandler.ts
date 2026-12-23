import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { TEMARIO, UNCLASSIFIED_TOPIC_NUMBER } from '../data/studyData.ts';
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
import { normalizeStudyBlock } from '../utils/studyQuestionV2.ts';
import {
  MISSING_GEMINI_KEY_ERROR_CODE,
  MISSING_GEMINI_KEY_USER_MESSAGE,
  resolveServerGeminiApiKey,
} from './geminiServerEnv.ts';

interface InputTopicQuestion {
  id: string;
  bloque: 'TEORIA' | 'INGLES' | 'PSICOTECNICOS';
  tema: number | null;
  enunciado: string;
  opciones: string[];
  retroalimentacion: string;
}

interface RawTopicVerdict {
  id?: string;
  bloque?: string;
  tema?: number | null;
  topicNumber?: number | null;
  confidence?: string;
  reason?: string;
  motivo?: string;
}

export interface VerifyTopicHandlerResponse {
  status: number;
  body: Record<string, unknown>;
}

const modelCooldownUntil = new Map<string, number>();

const COMPACT_TEMARIO_GUIDE = TEMARIO.map(
  (t) => `T${t.num} [${t.bloque}]: ${t.titulo} (${t.norm})`
).join('\n');

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createGeminiClient(): GoogleGenAI | null {
  const { apiKey } = resolveServerGeminiApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });
}

function buildVerifyTopicPrompt(chunk: InputTopicQuestion[]): string {
  return [
    'Eres un clasificador experto del temario oficial de Policía Nacional (Escala Básica, 45 temas oficiales).',
    'Bloques oficiales: Jurídicas (Temas 1–26), Sociales (Temas 27–35), Técnico-Científicas (Temas 36–45).',
    'Tu ÚNICA misión es verificar y asignar el TEMA OFICIAL EXACTO (`topicNumber`: entero 1..45, o 0 si tienes duda/baja confianza) y el BLOQUE (TEORIA, INGLES o PSICOTECNICOS), SIN confiar en el tema actual.',
    '',
    'TEMARIO OFICIAL COMPLETO (45 TEMAS):',
    COMPACT_TEMARIO_GUIDE,
    '',
    'REGLAS CRÍTICAS DE DESAMBIGUACIÓN:',
    '1) PROHIBIDO asignar Tema 1 por defecto ante la duda: si no estás seguro o la pregunta es ambigua, devuelve `topicNumber: 0`, `confidence: "low"` y explica brevemente el motivo.',
    '2) Desambiguación obligatoria:',
    '   - LO 4/2015 (Seguridad Ciudadana) -> T14 | Ley 4/2015 (Estatuto de la Víctima) -> T22.',
    '   - LO 7/2021 (Protección de Datos Penal), LO 3/2018 o RGPD -> T26 | Ley 7/2021 (Cambio Climático), Agenda 2030, ODS, Desarrollo Sostenible -> T35.',
    '   - RD 207/2024 (Ministerio Interior, SES, CITCO, DGCE, DGRIE) -> T7 | Orden INT/859/2023, LO 9/2015, LO 4/2010 (DGP, escalas, régimen disciplinario PN) -> T8 | LO 2/1986 (LOFCS, principios básicos, Guardia Civil, Policías Autonómicas/Locales) -> T9.',
    '   - LO 4/2000 entrada/estancia/residencia, RD 240/2007, RD 1155/2024 -> T10 | Infracciones, sanciones, expulsión, devolución, CIE (arts. 50-66 LO 4/2000) -> T11 | Asilo, protección subsidiaria, apátridas, protección temporal (Ley 12/2009, RD 865/2001, RD 1325/2003, RD 220/2022) -> T12.',
    '   - Ley 5/2014 (Seguridad Privada) -> T13 | Ley 8/2011, RD 704/2011, RDL 12/2018 (Infraestructuras Críticas / CNPIC) -> T15.',
    '   - Código Penal: Parte General (arts. 1-137) -> T16 | Personas (arts. 138-194: homicidio, asesinato, lesiones, detención ilegal, tortura, libertad sexual) -> T17 | Patrimonio/socioeconómico (arts. 234-304) -> T18 | Orden público y Admón. Pública (atentado, desobediencia, desórdenes, malversación, omisión perseguir delitos, falsedades) -> T19 | Delitos informáticos e intimidad digital (arts. 197-201, 264, 588 LECrim) -> T20.',
    '   - LECrim, Ministerio Fiscal, LO 6/1984 Habeas Corpus, Tribunal del Jurado, LO 1/2025 planta judicial -> T21.',
    '   - LO 1/2004 Violencia de Género, LO 3/2007 Igualdad, Ley 4/2023 Trans/LGTBI, Ley 39/2006 Dependencia -> T23.',
    '   - Ley 31/1995 conceptos básicos y principios preventivos -> T24 | Marco normativo PRL, RD 39/1997, RD 67/2010, RD 2/2006 (PRL en Policía Nacional, NUNCA en T8) -> T25.',
    '   - Seguridad Vial: Vehículo prioritario y RGC urgencias (arts. 67-70, señal V-1, carril de emergencia) -> T43 | Seguridad activa/pasiva, conducción, ABS/ESP/ADAS, tiempo de reacción -> T44 | Riesgos laborales seguridad vial, alcoholemia, mantenimiento preventivo, in itinere -> T45.',
    '3) Si la pregunta es de idioma inglés, pon bloque="INGLES", topicNumber=0, confidence="high".',
    '4) Devuelve exactamente un objeto por cada "id" de entrada con `{ id, bloque, topicNumber, confidence ("high"|"low"), reason }` (reason máximo 10 palabras).',
    '',
    'PREGUNTAS A CLASIFICAR (JSON):',
    JSON.stringify(
      chunk.map((q) => ({
        id: q.id,
        temaActual: q.tema,
        bloqueActual: q.bloque,
        enunciado: q.enunciado.slice(0, 420),
        opciones: q.opciones.map((o) => o.slice(0, 140)),
        ref: q.retroalimentacion.slice(0, 180),
      }))
    ),
  ].join('\n');
}

const VERIFY_TOPIC_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          bloque: { type: Type.STRING },
          topicNumber: { type: Type.INTEGER },
          confidence: { type: Type.STRING },
          reason: { type: Type.STRING },
        },
        required: ['id', 'bloque', 'topicNumber', 'confidence'],
      },
    },
  },
  required: ['items'],
};

async function callGeminiWithFallback(
  ai: GoogleGenAI,
  contents: string
): Promise<{ text: string; modelUsed: string }> {
  const modelsToTry = buildAvailableModelChain(undefined, modelCooldownUntil, Date.now());
  let lastError: unknown = null;

  for (let mIdx = 0; mIdx < modelsToTry.length; mIdx += 1) {
    const model = modelsToTry[mIdx];
    const maxAttempts = mIdx === 0 ? 2 : 1;
    const config: Record<string, unknown> = {
      maxOutputTokens: 8192,
      responseMimeType: 'application/json',
      responseSchema: VERIFY_TOPIC_SCHEMA,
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
        if (!canFallback) throw err;
        if (cooldownMs > 0 || !transient) break;
        if (attempt < maxAttempts) await sleep(600 * attempt);
      }
    }
  }

  throw lastError;
}

function parseVerdictsJson(rawText: string): RawTopicVerdict[] {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const parsed = JSON.parse(cleaned) as { items?: unknown } | unknown[];
  if (Array.isArray(parsed)) {
    return parsed as RawTopicVerdict[];
  }
  if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)) {
    return (parsed as { items: RawTopicVerdict[] }).items;
  }
  return [];
}

/**
 * Shared handler for `POST /api/study/verify-topic-questions`.
 * Classifies batches of 15–20 (up to 30) questions against the official 45-topic CNP catalog.
 * Returns `{ id, bloque, tema, topicNumber, confidence: "high" | "low", reason, motivo }`.
 * NEVER defaults uncertain questions to Tema 1 — assigns `topicNumber: 0` ("Sin clasificar / Revisar").
 */
export async function handleVerifyTopicQuestions(
  rawBody: unknown
): Promise<VerifyTopicHandlerResponse> {
  try {
    const bodyObj =
      typeof rawBody === 'string'
        ? (JSON.parse(rawBody) as { questions?: unknown })
        : (rawBody as { questions?: unknown } | null | undefined);
    const questions = bodyObj?.questions;

    if (!Array.isArray(questions) || questions.length === 0) {
      return {
        status: 400,
        body: { ok: false, error: 'Se requiere un lote de preguntas para verificar su tema.' },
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

    const batchInput: InputTopicQuestion[] = [];
    for (let i = 0; i < Math.min(questions.length, 30); i += 1) {
      const rawQ = questions[i] as Record<string, unknown> | null;
      if (!rawQ || typeof rawQ !== 'object') continue;
      const id = typeof rawQ.id === 'string' && rawQ.id.trim() ? rawQ.id.trim() : '';
      const enunciado = typeof rawQ.enunciado === 'string' ? rawQ.enunciado.trim() : '';
      if (!id || enunciado.length < 4) continue;

      const rawOpts = Array.isArray(rawQ.opciones) ? rawQ.opciones : [];
      const opciones = rawOpts
        .slice(0, 3)
        .map((o) =>
          o && typeof o === 'object' && 'texto' in o
            ? String((o as { texto?: unknown }).texto || '').trim()
            : String(o || '').trim()
        )
        .filter(Boolean);

      const bloque = normalizeStudyBlock(rawQ.bloque, 'TEORIA');
      const rawTopic = typeof rawQ.topicNumber === 'number' ? rawQ.topicNumber : rawQ.tema;
      const tema =
        bloque === 'TEORIA'
          ? typeof rawTopic === 'number' &&
            Number.isFinite(rawTopic) &&
            rawTopic >= 0 &&
            rawTopic <= 45
            ? Math.round(rawTopic)
            : UNCLASSIFIED_TOPIC_NUMBER
          : null;

      batchInput.push({
        id,
        bloque,
        tema,
        enunciado,
        opciones,
        retroalimentacion:
          typeof rawQ.retroalimentacion === 'string' ? rawQ.retroalimentacion : '',
      });
    }

    if (batchInput.length === 0) {
      return {
        status: 400,
        body: { ok: false, error: 'Ninguna pregunta del lote tiene un formato válido.' },
      };
    }

    const inputById = new Map<string, InputTopicQuestion>();
    batchInput.forEach((q) => inputById.set(q.id, q));

    const { text, modelUsed } = await callGeminiWithFallback(
      ai,
      buildVerifyTopicPrompt(batchInput)
    );
    const rawVerdicts = parseVerdictsJson(text);

    const items = rawVerdicts
      .map((item, idx) => {
        const orig = (item.id && inputById.get(item.id)) || batchInput[idx];
        if (!orig) return null;
        const bloque = normalizeStudyBlock(item.bloque, orig.bloque);
        const rawConf = String(item.confidence || '').trim().toLowerCase();
        const confidence: 'high' | 'low' = rawConf === 'low' ? 'low' : 'high';
        const candidate =
          typeof item.topicNumber === 'number'
            ? item.topicNumber
            : typeof item.tema === 'number'
              ? item.tema
              : null;
        const validTopic =
          candidate !== null &&
          Number.isFinite(candidate) &&
          Math.round(candidate) >= 1 &&
          Math.round(candidate) <= 45
            ? Math.round(candidate)
            : UNCLASSIFIED_TOPIC_NUMBER;

        // STRICT RULE: Never default uncertain questions to Tema 1; assign 0 (Sin clasificar / Revisar)
        const finalTopicNumber =
          bloque === 'TEORIA'
            ? confidence === 'low'
              ? UNCLASSIFIED_TOPIC_NUMBER
              : validTopic
            : 0;
        const finalTema = bloque === 'TEORIA' ? finalTopicNumber : null;
        const finalConfidence: 'high' | 'low' =
          bloque === 'TEORIA' && finalTopicNumber === 0 ? 'low' : confidence;
        const reason =
          (typeof item.reason === 'string' && item.reason.trim()) ||
          (typeof item.motivo === 'string' && item.motivo.trim()) ||
          undefined;

        return {
          id: orig.id,
          bloque,
          tema: finalTema,
          topicNumber: finalTopicNumber,
          confidence: finalConfidence,
          reason: reason ? reason.slice(0, 140) : undefined,
          motivo: reason ? reason.slice(0, 140) : undefined,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    return {
      status: 200,
      body: {
        ok: true,
        data: {
          items,
          modelUsed,
        },
      },
    };
  } catch (err: unknown) {
    const friendly = extractFriendlyGeminiError(
      err,
      'Error verificando la clasificación por temas con Gemini.'
    );
    console.error(
      'Error in /api/study/verify-topic-questions:',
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
