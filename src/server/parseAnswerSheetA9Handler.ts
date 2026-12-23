import { GoogleGenAI } from '@google/genai';
import { extractFriendlyGeminiError } from '../utils/geminiErrorUtils.ts';
import { parseGeminiA9Json, type ParsedA9Result } from '../utils/answerSheetA9.ts';
import { resolveServerGeminiApiKey } from './geminiServerEnv.ts';

const A9_PRIMARY_MODEL = 'gemini-helium';
const A9_FALLBACK_MODEL = 'gemini-3.5-flash-lite';

export interface ParseAnswerSheetA9RequestBody {
  imageBase64?: unknown;
  mimeType?: unknown;
  totalQuestions?: unknown;
}

export interface ParseAnswerSheetA9Response {
  status: number;
  body:
    | { ok: true; data: ParsedA9Result }
    | { ok?: false; error: string };
}

function buildA9OcrResponseFormat(totalQuestions: number) {
  return {
    type: 'object',
    properties: {
      answers: {
        type: 'array',
        description: `Lista ordenada exactamente de ${totalQuestions} respuestas (de la pregunta 1 a la ${totalQuestions}). Cada elemento tiene "n" (número de pregunta) y "answer" ("A", "B", "C" o null si está en blanco o ilegible).`,
        items: {
          type: 'object',
          properties: {
            n: { type: 'integer' },
            answer: {
              type: ['string', 'null'],
              enum: ['A', 'B', 'C', null],
            },
            doubtful: { type: 'boolean' },
          },
          required: ['n', 'answer'],
        },
      },
      doubtful: {
        type: 'array',
        description: 'Números de pregunta (1..100) donde la marca es dudosa, borrosa, tachada o hay doble marca sin anular.',
        items: { type: 'integer' },
      },
      note: {
        type: 'string',
        description: 'Breve aviso opcional sobre calidad de lectura o iluminación (máx 1 frase).',
      },
    },
    required: ['answers', 'doubtful'],
  };
}

function extractInteractionText(interaction: { outputs?: Array<{ type?: string; text?: string }> }): string {
  const outputs = Array.isArray(interaction.outputs) ? interaction.outputs : [];
  for (let i = outputs.length - 1; i >= 0; i -= 1) {
    const out = outputs[i];
    if (out && out.type === 'text' && typeof out.text === 'string' && out.text.trim()) {
      return out.text.trim();
    }
  }
  return '';
}

export async function handleParseAnswerSheetA9(
  rawBody: ParseAnswerSheetA9RequestBody
): Promise<ParseAnswerSheetA9Response> {
  const imageBase64 = typeof rawBody.imageBase64 === 'string' ? rawBody.imageBase64.trim() : '';
  const mimeType =
    typeof rawBody.mimeType === 'string' && /^image\/(jpeg|jpg|png|webp)$/i.test(rawBody.mimeType)
      ? rawBody.mimeType.toLowerCase().replace('image/jpg', 'image/jpeg')
      : 'image/jpeg';
  const totalQuestions = Number.isFinite(Number(rawBody.totalQuestions))
    ? Math.max(1, Math.min(150, Math.round(Number(rawBody.totalQuestions))))
    : 100;

  if (!imageBase64) {
    return {
      status: 400,
      body: { error: 'Falta la imagen de la Hoja A9 para leer las respuestas.' },
    };
  }
  if (imageBase64.length > 6_000_000) {
    return {
      status: 413,
      body: { error: 'La imagen de la Hoja A9 es demasiado grande. Intenta hacer una foto más ligera.' },
    };
  }

  const { apiKey } = resolveServerGeminiApiKey();
  if (!apiKey) {
    return {
      status: 503,
      body: {
        error: 'No se encontró GEMINI_API_KEY en el servidor. Configúrala en las variables de entorno.',
      },
    };
  }

  const prompt = [
    'Eres un lector óptico (OMR) de máxima precisión especializado en la Hoja de Respuestas oficial A9 de la Oposición a Policía Nacional (Escala Básica).',
    `Tu tarea es leer exactamente las ${totalQuestions} respuestas marcadas en la ZONA 1 de esta Hoja A9.`,
    '',
    'ESTRUCTURA DE LA HOJA A9 (ZONA 1):',
    '- Contiene 4 columnas verticales de 25 preguntas: Columna 1 (1–25), Columna 2 (26–50), Columna 3 (51–75), Columna 4 (76–100).',
    '- Cada pregunta tiene 3 opciones: A, B, C.',
    '- Debajo de las casillas de respuesta de cada pregunta existe una fila de ANULACIÓN ("ANULAR" o fila inferior de tachado/anulado).',
    '',
    'REGLAS ESTRICTAS DE LECTURA:',
    '1. Lee cuidadosamente fila a fila desde la pregunta 1 hasta la ' + totalQuestions + ' sin desplazar números.',
    '2. Si una pregunta tiene una única marca clara (cruz, raya, círculo o relleno) en A, B o C -> devuelve esa letra.',
    '3. REGLA DE ANULACIÓN: si una opción está marcada en la fila superior Y también tiene marca en su casilla inferior de ANULAR, esa opción queda ANULADA. Devuelve la otra opción que permanezca marcada sin anular (o null si no queda ninguna válida).',
    '4. Si la pregunta no tiene ninguna marca clara -> devuelve null (en blanco).',
    '5. Si hay duda por sombra, doble marca sin anular, foto movida o marca muy tenue -> incluye ese número de pregunta en el array "doubtful" y marca doubtful: true.',
    '6. NO inventes ni adivines respuestas que no estén marcadas en el papel.',
    '',
    'Devuelve EXCLUSIVAMENTE un objeto JSON válido que cumpla el esquema pedido.',
  ].join('\n');

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
  const responseFormat = buildA9OcrResponseFormat(totalQuestions);
  const modelsToTry = [A9_PRIMARY_MODEL, A9_FALLBACK_MODEL];
  let lastError: unknown = null;

  for (const model of modelsToTry) {
    try {
      const interaction = await ai.interactions.create({
        model,
        store: false,
        input: [
          { type: 'text', text: prompt },
          {
            type: 'image',
            data: imageBase64,
            mime_type: mimeType,
          },
        ],
        generation_config: {
          temperature: 0.05,
          max_output_tokens: 4096,
          thinking_level: 'minimal',
        },
        response_format: responseFormat,
      });

      const rawText = extractInteractionText(
        interaction as { outputs?: Array<{ type?: string; text?: string }> }
      );
      if (!rawText) {
        throw new Error('Gemini devolvió una respuesta vacía al analizar la Hoja A9.');
      }

      const parsed = parseGeminiA9Json(rawText, totalQuestions, model);
      return {
        status: 200,
        body: { ok: true, data: parsed },
      };
    } catch (err) {
      lastError = err;
    }
  }

  const friendly = extractFriendlyGeminiError(
    lastError,
    'No se pudo leer la Hoja A9 automáticamente. Puedes marcar tus respuestas manualmente en la cuadrícula.'
  );
  return {
    status: friendly.status,
    body: { error: friendly.message },
  };
}
