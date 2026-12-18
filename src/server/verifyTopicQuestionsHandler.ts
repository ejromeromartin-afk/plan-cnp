import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { TEMARIO } from '../data/studyData.ts';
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
    'Eres un clasificador experto del temario oficial de Policía Nacional (Escala Básica, 45 temas oficiales, convocatoria 2026).',
    'Tu ÚNICA misión es verificar y asignar el TEMA OFICIAL EXACTO (1 a 45) y el BLOQUE (TEORIA, INGLES o PSICOTECNICOS) a cada pregunta, SIN confiar en el tema actual porque muchas preguntas vienen mal etiquetadas desde simulacros mezclados.',
    '',
    'TEMARIO OFICIAL COMPLETO (45 TEMAS):',
    COMPACT_TEMARIO_GUIDE,
    '',
    'REGLAS CRÍTICAS DE CLASIFICACIÓN:',
    '1) Ignora el campo "temaActual" si el contenido de la pregunta (enunciado, opciones o referencia normativa) pertenece claramente a otro tema.',
    '2) Distingue con precisión temas parecidos:',
    '   - T1 (Código Civil: nacionalidad, vecindad civil, ausencia, fallecimiento, premoriencia/conmoriencia, fuentes del Derecho) vs T21 (LECrim: denuncia, querella, detención, derechos del detenido, Habeas Corpus, entrada y registro).',
    '   - T2 (CE Título Preliminar y Título I: derechos fundamentales, Defensor del Pueblo, estados alarma/excepción/sitio) vs T3 (CE Títulos II-X: Corona, Cortes, Gobierno, Poder Judicial, TC, CCAA, reforma).',
    '   - T5 (AGE: Ley 40/2015, Ley 39/2015, órganos superiores/directivos, Ministerios, Delegados Gobierno) vs T6 (TREBEP RDL 5/2015: funcionarios de carrera/interinos, personal laboral/eventual, situaciones administrativas, acceso).',
    '   - T7 (Ministerio del Interior RD 207/2024, SES, CITCO) vs T8 (DGP, LO 9/2015, LO 4/2010 régimen disciplinario PN, Orden INT/859/2023) vs T9 (LO 2/1986 FCS, principios básicos actuación, GC, Policías Locales/Autonómicas).',
    '   - T10 (Extranjería I: RD 240/2007 ciudadanos UE y familiares, LO 4/2000 arts. 1-49 entrada, estancia, visados, residencia, arraigo, trabajo, reagrupación, menores extranjeros) vs T11 (Extranjería II: LO 4/2000 arts. 50-66 infracciones, sanciones, multas, expulsión ordinaria/preferente, CIE, devolución, retorno) vs T12 (Asilo y Protección Internacional Ley 12/2009) vs T31 (Sociología de la inmigración y migraciones).',
    '   - T16 (Penal I Libro I: dolo, imprudencia, tentativa, autoría, agravantes/atenuantes/eximentes, penas) vs T17 (Penal II: homicidio, lesiones, libertad) vs T18 (Penal III: hurto, robo, estafa, patrimonio) vs T19 (Penal IV: orden público, atentado, resistencia, organizaciones criminales) vs T20 (Delitos informáticos en el CP: arts. 197 bis, 248.2, 264) vs T41 (Ciberdelincuencia técnica, malware, INCIBE).',
    '   - T24 (PRL general Ley 31/1995) vs T25 (PRL específica Policía Nacional RD 2/2006 y RD 67/2010) vs T45 (PRL en Seguridad Vial).',
    '   - T27 (Derechos Humanos DUDH, CEDH, TEDH, OPCAT, generaciones de derechos) vs T2 (CE Derechos Fundamentales en España).',
    '   - T36 (Gramática NGLE) vs T37 (Ortografía OLE/tildes/grafías).',
    '   - T43 (Vehículo prioritario: facultades, señal V-1, RDL 6/2015, RD 1428/2003) vs T44 (Seguridad conducción prioritarios: activa/pasiva/ADAS).',
    '3) Si la pregunta es de idioma inglés (vocabulario, grammar, fill in the blank), pon bloque="INGLES" y tema=null.',
    '4) Devuelve exactamente un objeto por cada "id" de entrada, con motivo muy breve (máximo 8 palabras) cuando cambie el tema.',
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
          tema: { type: Type.INTEGER, nullable: true },
          motivo: { type: Type.STRING },
        },
        required: ['id', 'bloque'],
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
 * Classifies up to 30 questions per request against the official 45-topic CNP syllabus.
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
        const tema =
          bloque === 'TEORIA'
            ? typeof item.tema === 'number' &&
              Number.isFinite(item.tema) &&
              item.tema >= 1 &&
              item.tema <= 45
              ? Math.round(item.tema)
              : orig.tema ?? 1
            : null;
        return {
          id: orig.id,
          bloque,
          tema,
          motivo: typeof item.motivo === 'string' ? item.motivo.trim().slice(0, 120) : undefined,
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
