export const PRINTABLE_SIM_COUNTER_STORAGE_KEY = 'plan_cnp_printable_sim_counter_v1';
export const PRINTABLE_SIM_AUTO_ALT_STORAGE_KEY = 'plan_cnp_printable_sim_auto_alt_v1';
export const MAX_PRINTABLE_SIM_COUNTER = 100000;

/**
 * Sanitizes any persisted or user-entered printable simulacro counter value.
 * Represents the last used correlative number (0 means the next generated simulacro is "Edupol sim-1").
 */
export function sanitizePrintableSimCounter(raw: unknown): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(MAX_PRINTABLE_SIM_COUNTER, Math.floor(num));
}

/**
 * Computes the next correlative simulacro number (1-indexed) from the last-used counter.
 */
export function getNextPrintableSimNumber(lastUsedCounter: unknown): number {
  const clean = sanitizePrintableSimCounter(lastUsedCounter);
  return Math.min(MAX_PRINTABLE_SIM_COUNTER, clean + 1);
}

/**
 * Formats the official correlative simulacro identifier: "Edupol sim-1", "Edupol sim-2", ...
 */
export function formatEdupolSimCode(simNumber: number): string {
  const safeNum = Math.max(1, Math.min(MAX_PRINTABLE_SIM_COUNTER, Math.floor(simNumber) || 1));
  return `Edupol sim-${safeNum}`;
}

/**
 * Converts an exam code such as "Edupol sim-12" into a safe filename token ("Edupol_sim-12").
 */
export function formatExamCodeFilenameSlug(examCode: string): string {
  const trimmed = String(examCode || '').trim();
  if (!trimmed) return 'Edupol_sim-1';
  return trimmed
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9_-]/g, '');
}

/**
 * Resolves the model letter ("A" or "B") for a printable simulacro.
 * When autoAlternate is enabled, odd correlative numbers use "A" and even numbers use "B".
 */
export function resolvePrintableModelLetter(
  selectedModelo: 'A' | 'B',
  autoAlternate: boolean,
  simNumber: number
): 'A' | 'B' {
  if (!autoAlternate) return selectedModelo;
  const safeNum = Math.max(1, Math.floor(simNumber) || 1);
  return safeNum % 2 === 1 ? 'A' : 'B';
}

/**
 * Merges a locally cached counter with a remote Firestore value.
 * If local state has pending dirty edits (e.g., manual reset or offline generation), keeps local;
 * otherwise preserves the monotonic max so offline increments never regress.
 */
export function mergePrintableSimCounter(
  localLastUsed: unknown,
  remoteLastUsed: unknown,
  localDirty: boolean
): number {
  const localClean = sanitizePrintableSimCounter(localLastUsed);
  const remoteClean = sanitizePrintableSimCounter(remoteLastUsed);
  if (localDirty) return localClean;
  return Math.max(localClean, remoteClean);
}

/**
 * Computes the stored `lastUsed` value corresponding to a desired upcoming simulacro number.
 * Example: setting next number to 1 ("Edupol sim-1") stores lastUsed = 0.
 */
export function nextSimNumberToLastUsedCounter(desiredNextNumber: unknown): number {
  const num = typeof desiredNextNumber === 'number' ? desiredNextNumber : Number(desiredNextNumber);
  if (!Number.isFinite(num) || num <= 1) return 0;
  return Math.min(MAX_PRINTABLE_SIM_COUNTER - 1, Math.floor(num) - 1);
}
