import 'dotenv/config';
import express from 'express';
import { createServer as createHttpServer } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, geminiConfigured: Boolean(getGeminiClient()) });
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

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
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
      const message = err instanceof Error ? err.message : 'Error al procesar la captura.';
      console.error('Error in /api/parse-apple-run:', message);
      res.status(500).json({ error: message });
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

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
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
      const message = err instanceof Error ? err.message : 'Error al analizar el plato.';
      console.error('Error in /api/analyze-plate:', message);
      res.status(500).json({ error: message });
    }
  });

  // Free-tier Gemini Weekly Schedule Optimizer for HOY tab
  app.post('/api/ai-schedule', async (req, res) => {
    try {
      const { userPrompt, currentWeekSummary } = req.body ?? {};
      const safePrompt = typeof userPrompt === 'string' ? userPrompt.trim().slice(0, 1200) : '';
      if (!safePrompt) {
        res.status(400).json({ error: 'Cuéntale a Gemini cómo es tu semana o qué imprevistos tienes.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'No se encontró GEMINI_API_KEY en el servidor. Configúrala en Settings > Secrets.',
        });
        return;
      }

      const safeSummary =
        typeof currentWeekSummary === 'string' ? currentWeekSummary.slice(0, 2500) : '';

      const prompt = [
        'Eres el preparador integral de un opositor a Policía Nacional (Escala Básica BOE 2026) que combina Entrenamiento (Carrera Turia Lun/Mié/Vie, Fuerza Nou Mestalla Mar/Jue, Piscina Sáb, Descanso Dom), Nutrición (comidas) y Estudio (Temario Edupol 45 temas + simulacros).',
        'El opositor puede haber dictado esta petición por voz en lenguaje natural: interpreta fielmente sus preferencias, turnos laborales, citas, cansancio, días donde quiere reforzar estudio o cambiar entrenamientos, y reorganiza tanto las sesiones de estudio como los entrenamientos para que sean 100% realistas y equilibrados.',
        'REGLA DE DURACIONES OBLIGATORIA: cada bloque de "estudio" dura 1 hora (60 min, divide sesiones largas en bloques de 1 h), cada bloque de "entreno" dura 1 hora (60 min), cada "comida" dura 1 hora (60 min), cada "trayecto" dura 30 min y cada "ducha" dura 30 min.',
        'Construye el horario completo para los 7 días (lunes, martes, miercoles, jueves, viernes, sabado, domingo) respetando al 100% lo que ha pedido.',
        'Cada día debe tener entre 6 y 14 bloques cronológicos en formato HH:MM (ej. "07:00" a "08:00"), con categoría exacta: "entreno", "estudio", "comida", "trayecto", "ducha", "personal" o "descanso".',
        safeSummary ? `Contexto actual del plan:\n${safeSummary}` : '',
        `Petición / dictado semanal del opositor:\n"${safePrompt}"`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: {
                type: Type.STRING,
                description: 'Resumen claro en español (2-4 frases) explicando cómo has organizado su semana.',
              },
              days: {
                type: Type.ARRAY,
                description: 'Lista de los 7 días de la semana.',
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
        res.status(502).json({ error: 'Gemini no pudo generar el horario semanal.' });
        return;
      }

      const parsed = JSON.parse(raw);
      res.json({ ok: true, data: parsed });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Error generando el horario semanal.';
      console.error('Error in /api/ai-schedule:', message);
      res.status(500).json({ error: message });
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

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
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
      const message = err instanceof Error ? err.message : 'Error generando preguntas desde el PDF.';
      console.error('Error in /api/drive/generate-questions:', message);
      res.status(500).json({ error: message });
    }
  });

  // Free-tier Gemini Personalized Progress Coaching Tips (Entreno + Peso/Nutrición + Estudio)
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

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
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
      res.json({ ok: true, data: parsed });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Error generando consejos con IA.';
      console.error('Error in /api/ai-progress-tips:', message);
      res.status(500).json({ error: message });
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
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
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
