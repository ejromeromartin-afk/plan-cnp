import { handleParseWorkoutScreenshot } from '../src/server/parseWorkoutScreenshotHandler.ts';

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
      error: 'Método no permitido. Utiliza POST para analizar capturas de entrenamiento.',
    });
    return;
  }

  const result = await handleParseWorkoutScreenshot(req.body);
  res.status(result.status).json(result.body);
}
