import { handleParseAnswerSheetA9 } from '../../src/server/parseAnswerSheetA9Handler.ts';

export const maxDuration = 60;

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  try {
    const result = await handleParseAnswerSheetA9(req.body ?? {});
    res.status(result.status).json(result.body);
  } catch (err) {
    console.error('Error in /api/study/parse-answer-sheet-a9:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Error inesperado al analizar la Hoja A9 con Gemini.' });
  }
}
