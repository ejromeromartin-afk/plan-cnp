import { handleExplainQuestion } from '../../src/server/explainQuestionHandler.ts';

export const maxDuration = 60;

interface ServerlessRequest {
  method?: string;
  body?: unknown;
}

interface ServerlessResponse {
  status: (code: number) => ServerlessResponse;
  json: (payload: unknown) => void;
  setHeader?: (name: string, value: string) => void;
  end?: () => void;
}

export default async function handler(
  req: ServerlessRequest,
  res: ServerlessResponse
): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.setHeader?.('Allow', 'POST, OPTIONS');
    res.status(204).end?.();
    return;
  }

  if (req.method !== 'POST') {
    res.setHeader?.('Allow', 'POST, OPTIONS');
    res.status(405).json({
      ok: false,
      error: 'Método no permitido. Utiliza POST para solicitar una explicación IA.',
    });
    return;
  }

  try {
    const result = await handleExplainQuestion(req.body ?? {});
    res.status(result.status).json(result.body);
  } catch (err) {
    console.error(
      'Error in /api/study/explain-question:',
      err instanceof Error ? err.message : err
    );
    res.status(500).json({
      ok: false,
      error: 'Error inesperado al generar la explicación IA. Pulsa «Reintentar».',
    });
  }
}
