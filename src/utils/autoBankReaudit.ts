import type { StudyQuestion } from '../types/study';
import {
  buildBankReauditItem,
  buildReauditCommitPlan,
  detectBankDuplicateMap,
  isNonRetryableReauditConfigError,
  isPendingReaudit,
  REAUDIT_BATCH_SIZE,
  type BankReauditCommitPlan,
  type BankReauditServerItem,
} from './bankReauditPipeline';

export interface AutoReauditTotals {
  processed: number;
  keyFixed: number;
  textUpdated: number;
  deleted: number;
  unchanged: number;
}

export const EMPTY_AUTO_REAUDIT_TOTALS: AutoReauditTotals = {
  processed: 0,
  keyFixed: 0,
  textUpdated: 0,
  deleted: 0,
  unchanged: 0,
};

export function pickNextPendingBatch(
  allQuestions: readonly StudyQuestion[],
  batchSize = REAUDIT_BATCH_SIZE,
  skipIds?: ReadonlySet<string>
): StudyQuestion[] {
  const safeSize = Math.max(1, Math.floor(batchSize));
  const out: StudyQuestion[] = [];
  for (const q of allQuestions) {
    if (!isPendingReaudit(q)) continue;
    if (skipIds && skipIds.has(q.id)) continue;
    out.push(q);
    if (out.length >= safeSize) break;
  }
  return out;
}

export function buildAutoReauditBatchCommitPlan(params: {
  allQuestions: readonly StudyQuestion[];
  batchQuestions: readonly StudyQuestion[];
  serverItems: readonly BankReauditServerItem[];
}): {
  plan: BankReauditCommitPlan;
  batchStats: AutoReauditTotals;
} {
  const dupMap = detectBankDuplicateMap(params.allQuestions);
  const byId = new Map<string, BankReauditServerItem>();
  for (const s of params.serverItems) {
    if (s && typeof s.id === 'string') {
      byId.set(s.id, s);
    }
  }

  const reauditItems = params.batchQuestions.map((q) => {
    const serverItem: BankReauditServerItem = byId.get(q.id) ?? {
      id: q.id,
      bloque: q.bloque,
      tema: q.tema,
      enunciado: q.enunciado,
      opciones: q.opciones,
      permitirBarajado: q.permitirBarajado,
      retroalimentacion: q.retroalimentacion,
      actualizadaBOE: q.actualizadaBOE,
      claveCorregida: false,
      textoActualizado: false,
      anulable: false,
    };
    return buildBankReauditItem(q, serverItem, dupMap.get(q.id));
  });

  let keyFixed = 0;
  let textUpdated = 0;
  let deleted = 0;
  let unchanged = 0;

  for (const item of reauditItems) {
    if (item.action === 'delete') {
      deleted += 1;
    } else if (item.action === 'update') {
      if (item.claveCorregida) keyFixed += 1;
      if (item.textoActualizado) textUpdated += 1;
      if (!item.claveCorregida && !item.textoActualizado) textUpdated += 1;
    } else {
      unchanged += 1;
    }
  }

  const plan = buildReauditCommitPlan(reauditItems);
  return {
    plan,
    batchStats: {
      processed: reauditItems.length,
      keyFixed,
      textUpdated,
      deleted,
      unchanged,
    },
  };
}

export function mergeAutoReauditTotals(
  prev: AutoReauditTotals,
  delta: AutoReauditTotals
): AutoReauditTotals {
  return {
    processed: prev.processed + delta.processed,
    keyFixed: prev.keyFixed + delta.keyFixed,
    textUpdated: prev.textUpdated + delta.textUpdated,
    deleted: prev.deleted + delta.deleted,
    unchanged: prev.unchanged + delta.unchanged,
  };
}

export function isDailyQuotaStopError(httpStatus: number, message: string): boolean {
  const lower = (message || '').toLowerCase();
  return (
    httpStatus === 429 &&
    (lower.includes('cuota diaria') ||
      lower.includes('límite diario') ||
      lower.includes('limite diario') ||
      lower.includes('daily') ||
      lower.includes('exceeded your current quota'))
  );
}

export function shouldStopAutoReauditAfterError(params: {
  consecutiveErrors: number;
  httpStatus?: number;
  errorCode?: string | null;
  errorMessage?: string;
}): boolean {
  if (
    isNonRetryableReauditConfigError({
      status: params.httpStatus ?? 0,
      errorCode: params.errorCode,
      apiError: params.errorMessage,
    })
  ) {
    return true;
  }
  if (isDailyQuotaStopError(params.httpStatus ?? 0, params.errorMessage ?? '')) {
    return true;
  }
  return params.consecutiveErrors >= 2;
}
