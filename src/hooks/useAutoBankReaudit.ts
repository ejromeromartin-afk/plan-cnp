import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { StudyQuestion } from '../types/study';
import {
  buildAutoReauditBatchCommitPlan,
  EMPTY_AUTO_REAUDIT_TOTALS,
  isDailyQuotaStopError,
  mergeAutoReauditTotals,
  pickNextPendingBatch,
  shouldStopAutoReauditAfterError,
  type AutoReauditTotals,
} from '../utils/autoBankReaudit';
import {
  countPendingReaudit,
  formatReauditBatchHttpError,
  isNonRetryableReauditConfigError,
  REAUDIT_BATCH_SIZE,
  type BankReauditCommitPlan,
  type BankReauditServerItem,
} from '../utils/bankReauditPipeline';
import {
  applyTopicVerificationVerdicts,
  countPendingTopicVerification,
  pickPendingTopicVerificationBatch,
  type TopicVerificationVerdict,
} from '../utils/topicClassifier';

const AUTO_REAUDIT_ENABLED_KEY = 'plan_cnp_auto_reaudit_enabled_v1';
const STARTUP_DELAY_MS = 4000;
const INTER_BATCH_DELAY_MS = 1800;
const TOPIC_BATCH_SIZE = 25;
const MAX_BATCH_RETRIES = 2;

export interface AutoBankReauditController {
  enabled: boolean;
  running: boolean;
  paused: boolean;
  pendingCount: number;
  totalBankCount: number;
  sessionTargetCount: number;
  totals: AutoReauditTotals;
  lastError: string | null;
  savedLocallyOnly: boolean;
  lastCompletedAt: string | null;
  /** Continuous 45-topic verification & grouping stats (100% IndexedDB, zero Firestore writes) */
  topicPendingCount: number;
  topicVerifiedCount: number;
  topicRunning: boolean;
  topicMovedTotal: number;
  topicCheckedSession: number;
  toggleEnabled: () => void;
  pause: () => void;
  resume: () => void;
  runNow: () => void;
}

interface UseAutoBankReauditParams {
  allQuestions: StudyQuestion[];
  priorityTemas?: number[];
  applyBankReauditBatch: (
    plan: BankReauditCommitPlan,
    options?: { skipCloudPull?: boolean }
  ) => Promise<{
    ok: boolean;
    updatedCount: number;
    deletedCount: number;
    syncedToCloud: boolean;
    errorMessage?: string;
  }>;
  applyTopicVerificationUpdates?: (
    updates: StudyQuestion[]
  ) => Promise<{ nextQuestions: StudyQuestion[]; updatedCount: number }>;
  onCompletedToast?: (msg: string) => void;
}

function loadInitialEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(AUTO_REAUDIT_ENABLED_KEY);
    if (raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function useAutoBankReaudit({
  allQuestions,
  priorityTemas = [],
  applyBankReauditBatch,
  applyTopicVerificationUpdates,
  onCompletedToast,
}: UseAutoBankReauditParams): AutoBankReauditController {
  const [enabled, setEnabled] = useState<boolean>(() => loadInitialEnabled());
  const [running, setRunning] = useState(false);
  const [topicRunning, setTopicRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [sessionTargetCount, setSessionTargetCount] = useState(0);
  const [totals, setTotals] = useState<AutoReauditTotals>(EMPTY_AUTO_REAUDIT_TOTALS);
  const [topicMovedTotal, setTopicMovedTotal] = useState(0);
  const [topicCheckedSession, setTopicCheckedSession] = useState(0);
  const [lastError, setLastError] = useState<string | null>(null);
  const [savedLocallyOnly, setSavedLocallyOnly] = useState(false);
  const [lastCompletedAt, setLastCompletedAt] = useState<string | null>(null);
  const [manualTriggerNonce, setManualTriggerNonce] = useState(0);

  const allQuestionsRef = useRef<StudyQuestion[]>(allQuestions);
  allQuestionsRef.current = allQuestions;

  const priorityTemasRef = useRef<number[]>(priorityTemas);
  priorityTemasRef.current = priorityTemas;

  const applyBatchRef = useRef(applyBankReauditBatch);
  applyBatchRef.current = applyBankReauditBatch;

  const applyTopicUpdatesRef = useRef(applyTopicVerificationUpdates);
  applyTopicUpdatesRef.current = applyTopicVerificationUpdates;

  const toastRef = useRef(onCompletedToast);
  toastRef.current = onCompletedToast;

  const isRunningRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const failedIdsRef = useRef<Set<string>>(new Set());
  const failedTopicIdsRef = useRef<Set<string>>(new Set());

  const pendingCount = useMemo(() => countPendingReaudit(allQuestions), [allQuestions]);
  const topicPendingCount = useMemo(
    () => countPendingTopicVerification(allQuestions),
    [allQuestions]
  );
  const topicVerifiedCount = Math.max(0, allQuestions.length - topicPendingCount);

  const stopActiveRun = useCallback(() => {
    stopRequestedRef.current = true;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
  }, []);

  const runLoop = useCallback(async () => {
    if (isRunningRef.current) return;

    const initialPending = countPendingReaudit(allQuestionsRef.current);
    const initialTopicPending = applyTopicUpdatesRef.current
      ? countPendingTopicVerification(allQuestionsRef.current)
      : 0;
    if (initialPending === 0 && initialTopicPending === 0) return;

    isRunningRef.current = true;
    stopRequestedRef.current = false;
    setRunning(true);
    setLastError(null);
    if (initialPending > 0) {
      setSessionTargetCount((prev) => (prev > 0 ? Math.max(prev, initialPending) : initialPending));
    }

    let consecutiveErrors = 0;
    let runTotals: AutoReauditTotals = { ...EMPTY_AUTO_REAUDIT_TOTALS };
    let encounteredFatalError = false;

    try {
      // PHASE 1: Full BOE 2026 audit + topic check for any questions without auditVersion
      while (!stopRequestedRef.current) {
        const batch = pickNextPendingBatch(
          allQuestionsRef.current,
          REAUDIT_BATCH_SIZE,
          failedIdsRef.current
        );
        if (batch.length === 0) break;

        let batchItems: BankReauditServerItem[] | null = null;
        let lastStatus = 0;
        let lastErrorCode: string | null = null;
        let lastMsg = 'Error de conexión al re-auditar el lote.';

        for (let attempt = 0; attempt <= MAX_BATCH_RETRIES; attempt += 1) {
          if (stopRequestedRef.current) break;

          const controller = new AbortController();
          abortControllerRef.current = controller;

          try {
            const res = await fetch('/api/study/reaudit-bank-batch', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: controller.signal,
              body: JSON.stringify({
                questions: batch.map((q) => ({
                  id: q.id,
                  bloque: q.bloque,
                  tema: q.tema,
                  enunciado: q.enunciado,
                  opciones: q.opciones,
                  permitirBarajado: q.permitirBarajado,
                  retroalimentacion: q.retroalimentacion,
                  actualizadaBOE: q.actualizadaBOE,
                  origen: q.origen,
                })),
              }),
            });

            lastStatus = res.status;
            const rawBody = await res.text().catch(() => '');
            let json: {
              ok?: boolean;
              error?: string;
              errorCode?: string;
              data?: { items?: BankReauditServerItem[] };
            } | null = null;
            if (rawBody) {
              try {
                json = JSON.parse(rawBody) as {
                  ok?: boolean;
                  error?: string;
                  errorCode?: string;
                  data?: { items?: BankReauditServerItem[] };
                };
              } catch {
                json = null;
              }
            }

            if (res.ok && json?.ok && Array.isArray(json.data?.items)) {
              batchItems = json.data.items;
              break;
            }

            lastErrorCode = typeof json?.errorCode === 'string' ? json.errorCode : null;
            lastMsg = formatReauditBatchHttpError({
              status: res.status,
              apiError: json?.error,
              rawBody,
            });
            const isRetryable =
              res.status === 429 ||
              res.status === 500 ||
              res.status === 502 ||
              res.status === 503 ||
              res.status === 504;
            const isConfigError = isNonRetryableReauditConfigError({
              status: res.status,
              errorCode: lastErrorCode,
              apiError: json?.error,
            });

            if (
              isRetryable &&
              !isConfigError &&
              !isDailyQuotaStopError(res.status, lastMsg) &&
              attempt < MAX_BATCH_RETRIES
            ) {
              await abortableSleep((attempt + 1) * 3000, controller.signal);
              continue;
            }
            break;
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              break;
            }
            lastMsg =
              err instanceof Error
                ? err.message
                : 'No se pudo conectar con el servidor de auditoría.';
            if (attempt < MAX_BATCH_RETRIES && !stopRequestedRef.current) {
              try {
                await abortableSleep((attempt + 1) * 3000, controller.signal);
              } catch {
                break;
              }
              continue;
            }
            break;
          } finally {
            if (abortControllerRef.current === controller) {
              abortControllerRef.current = null;
            }
          }
        }

        if (stopRequestedRef.current) break;

        if (!batchItems) {
          consecutiveErrors += 1;
          for (const q of batch) {
            failedIdsRef.current.add(q.id);
          }

          if (
            shouldStopAutoReauditAfterError({
              consecutiveErrors,
              httpStatus: lastStatus,
              errorCode: lastErrorCode,
              errorMessage: lastMsg,
            })
          ) {
            encounteredFatalError = true;
            setLastError(lastMsg);
            break;
          }
          continue;
        }

        consecutiveErrors = 0;

        const { plan, batchStats } = buildAutoReauditBatchCommitPlan({
          allQuestions: allQuestionsRef.current,
          batchQuestions: batch,
          serverItems: batchItems,
        });

        const commitRes = await applyBatchRef.current(plan, { skipCloudPull: true });
        runTotals = mergeAutoReauditTotals(runTotals, batchStats);
        setTotals((prev) => mergeAutoReauditTotals(prev, batchStats));
        setSavedLocallyOnly(!commitRes.syncedToCloud);

        if (stopRequestedRef.current) break;

        const nextPreview = pickNextPendingBatch(
          allQuestionsRef.current,
          1,
          failedIdsRef.current
        );
        if (nextPreview.length === 0) break;

        const sleepController = new AbortController();
        abortControllerRef.current = sleepController;
        try {
          await abortableSleep(INTER_BATCH_DELAY_MS, sleepController.signal);
        } catch {
          break;
        } finally {
          if (abortControllerRef.current === sleepController) {
            abortControllerRef.current = null;
          }
        }
      }

      if (!stopRequestedRef.current && !encounteredFatalError && runTotals.processed > 0) {
        const remaining = countPendingReaudit(allQuestionsRef.current);
        if (remaining === 0) {
          setLastCompletedAt(new Date().toISOString());
          const fixes = runTotals.keyFixed + runTotals.textUpdated;
          const fixesLabel = fixes === 1 ? '1 mejorada' : `${fixes} mejoradas`;
          const deletedLabel =
            runTotals.deleted === 1 ? '1 eliminada' : `${runTotals.deleted} eliminadas`;
          toastRef.current?.(
            `Auto-auditoría completada: ${runTotals.processed} revisadas (${fixesLabel}, ${deletedLabel}).`
          );
        }
      }

      // PHASE 2: Continuous 45-topic grouping & verification for unverified questions
      // Zero Firestore writes: persists strictly to IndexedDB via `applyTopicVerificationUpdates`.
      if (
        !stopRequestedRef.current &&
        !encounteredFatalError &&
        applyTopicUpdatesRef.current
      ) {
        setTopicRunning(true);
        let topicConsecutiveErrors = 0;
        let runTopicMoved = 0;
        let runTopicChecked = 0;

        while (!stopRequestedRef.current) {
          const topicBatch = pickPendingTopicVerificationBatch(allQuestionsRef.current, {
            batchSize: TOPIC_BATCH_SIZE,
            priorityTemas: priorityTemasRef.current,
            skipIds: failedTopicIdsRef.current,
          });
          if (topicBatch.length === 0) break;

          let verdicts: TopicVerificationVerdict[] | null = null;
          let lastStatus = 0;
          let lastErrorCode: string | null = null;
          let lastMsg = 'Error verificando temas del lote.';

          for (let attempt = 0; attempt <= 1; attempt += 1) {
            if (stopRequestedRef.current) break;
            const controller = new AbortController();
            abortControllerRef.current = controller;

            try {
              const res = await fetch('/api/study/verify-topic-questions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: controller.signal,
                body: JSON.stringify({
                  questions: topicBatch.map((q) => ({
                    id: q.id,
                    bloque: q.bloque,
                    tema: q.tema,
                    enunciado: q.enunciado,
                    opciones: q.opciones,
                    retroalimentacion: q.retroalimentacion,
                    ref: q.ref,
                  })),
                }),
              });

              lastStatus = res.status;
              const rawBody = await res.text().catch(() => '');
              let json: {
                ok?: boolean;
                error?: string;
                errorCode?: string;
                data?: { items?: TopicVerificationVerdict[] };
              } | null = null;
              if (rawBody) {
                try {
                  json = JSON.parse(rawBody) as {
                    ok?: boolean;
                    error?: string;
                    errorCode?: string;
                    data?: { items?: TopicVerificationVerdict[] };
                  };
                } catch {
                  json = null;
                }
              }

              if (res.ok && json?.ok && Array.isArray(json.data?.items)) {
                verdicts = json.data.items;
                break;
              }

              lastErrorCode = typeof json?.errorCode === 'string' ? json.errorCode : null;
              lastMsg = formatReauditBatchHttpError({
                status: res.status,
                apiError: json?.error,
                rawBody,
              });

              const isConfigError = isNonRetryableReauditConfigError({
                status: res.status,
                errorCode: lastErrorCode,
                apiError: json?.error,
              });
              if (
                !isConfigError &&
                !isDailyQuotaStopError(res.status, lastMsg) &&
                (res.status === 429 || res.status >= 500) &&
                attempt < 1
              ) {
                await abortableSleep(3000, controller.signal);
                continue;
              }
              break;
            } catch (err) {
              if (err instanceof DOMException && err.name === 'AbortError') {
                break;
              }
              lastMsg =
                err instanceof Error
                  ? err.message
                  : 'No se pudo conectar con el verificador de temas.';
              break;
            } finally {
              if (abortControllerRef.current === controller) {
                abortControllerRef.current = null;
              }
            }
          }

          if (stopRequestedRef.current) break;

          if (!verdicts) {
            topicConsecutiveErrors += 1;
            for (const q of topicBatch) {
              failedTopicIdsRef.current.add(q.id);
            }
            if (
              shouldStopAutoReauditAfterError({
                consecutiveErrors: topicConsecutiveErrors,
                httpStatus: lastStatus,
                errorCode: lastErrorCode,
                errorMessage: lastMsg,
              })
            ) {
              setLastError(lastMsg);
              break;
            }
            continue;
          }

          topicConsecutiveErrors = 0;
          const applied = applyTopicVerificationVerdicts(topicBatch, verdicts);
          if (applied.updates.length > 0) {
            await applyTopicUpdatesRef.current(applied.updates);
            runTopicMoved += applied.movedCount;
            runTopicChecked += applied.updates.length;
            setTopicMovedTotal((prev) => prev + applied.movedCount);
            setTopicCheckedSession((prev) => prev + applied.updates.length);
          } else {
            for (const q of topicBatch) {
              failedTopicIdsRef.current.add(q.id);
            }
          }

          if (stopRequestedRef.current) break;

          const nextTopicPreview = pickPendingTopicVerificationBatch(allQuestionsRef.current, {
            batchSize: 1,
            priorityTemas: priorityTemasRef.current,
            skipIds: failedTopicIdsRef.current,
          });
          if (nextTopicPreview.length === 0) break;

          const sleepController = new AbortController();
          abortControllerRef.current = sleepController;
          try {
            await abortableSleep(INTER_BATCH_DELAY_MS, sleepController.signal);
          } catch {
            break;
          } finally {
            if (abortControllerRef.current === sleepController) {
              abortControllerRef.current = null;
            }
          }
        }

        if (!stopRequestedRef.current && runTopicChecked > 0) {
          const remainingTopics = countPendingTopicVerification(allQuestionsRef.current);
          if (remainingTopics === 0) {
            setLastCompletedAt(new Date().toISOString());
            toastRef.current?.(
              `Banco agrupado por temas: ${runTopicChecked} comprobadas (${runTopicMoved} reubicadas a su tema correcto).`
            );
          }
        }
      }
    } finally {
      isRunningRef.current = false;
      abortControllerRef.current = null;
      setRunning(false);
      setTopicRunning(false);
    }
  }, []);

  const hasAnyPendingWork =
    pendingCount > 0 || (Boolean(applyTopicVerificationUpdates) && topicPendingCount > 0);

  // Automatically trigger background re-audit + topic verification when enabled & work is pending
  useEffect(() => {
    if (!enabled || paused || lastError || !hasAnyPendingWork || isRunningRef.current) {
      return;
    }

    const delayMs = manualTriggerNonce > 0 ? 150 : STARTUP_DELAY_MS;
    const timer = window.setTimeout(() => {
      void runLoop();
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [enabled, paused, lastError, hasAnyPendingWork, manualTriggerNonce, runLoop]);

  // Clean abort on unmount
  useEffect(() => {
    return () => {
      stopRequestedRef.current = true;
      abortControllerRef.current?.abort();
    };
  }, []);

  const toggleEnabled = useCallback(() => {
    setEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(AUTO_REAUDIT_ENABLED_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      if (!next) {
        stopActiveRun();
      } else {
        failedIdsRef.current.clear();
        failedTopicIdsRef.current.clear();
        setPaused(false);
        setLastError(null);
      }
      return next;
    });
  }, [stopActiveRun]);

  const pause = useCallback(() => {
    setPaused(true);
    stopActiveRun();
  }, [stopActiveRun]);

  const resume = useCallback(() => {
    failedIdsRef.current.clear();
    failedTopicIdsRef.current.clear();
    setLastError(null);
    setPaused(false);
    setManualTriggerNonce((n) => n + 1);
  }, []);

  const runNow = useCallback(() => {
    failedIdsRef.current.clear();
    failedTopicIdsRef.current.clear();
    setLastError(null);
    setPaused(false);
    if (!enabled) {
      setEnabled(true);
      try {
        window.localStorage.setItem(AUTO_REAUDIT_ENABLED_KEY, 'true');
      } catch {
        // Ignore storage errors
      }
    }
    setManualTriggerNonce((n) => n + 1);
  }, [enabled]);

  return {
    enabled,
    running,
    paused,
    pendingCount,
    totalBankCount: allQuestions.length,
    sessionTargetCount,
    totals,
    lastError,
    savedLocallyOnly,
    lastCompletedAt,
    topicPendingCount,
    topicVerifiedCount,
    topicRunning,
    topicMovedTotal,
    topicCheckedSession,
    toggleEnabled,
    pause,
    resume,
    runNow,
  };
}
