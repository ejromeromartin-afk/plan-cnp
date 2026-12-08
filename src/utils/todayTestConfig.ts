export type TodayTestCountPreset = '10' | '20' | '30' | '50' | 'all' | 'custom';

export interface TodayTestPreferences {
  countPreset: TodayTestCountPreset;
  customCount: number;
  timed: boolean;
  /** Optional user-edited minutes when timed === true; null means auto-calculated at 30s/question */
  customMinutes: number | null;
}

export const TODAY_TEST_CONFIG_STORAGE_KEY = 'plan_cnp_today_test_config_v1';

export const DEFAULT_TODAY_TEST_PREFERENCES: TodayTestPreferences = {
  countPreset: '20',
  customCount: 20,
  timed: false,
  customMinutes: null,
};

/**
 * Official Policía Nacional exam pace: 30 seconds per question (e.g. 10 -> 5 min, 20 -> 10 min, 30 -> 15 min, 50 -> 25 min).
 */
export function computeOfficialMinutesForCount(questionCount: number): number {
  const safeCount = Math.max(1, Math.round(Number(questionCount) || 1));
  return Math.max(1, Math.ceil((safeCount * 30) / 60));
}

/**
 * Resolves the effective number of questions to load, clamping safely to [1, availableCount].
 */
export function resolveEffectiveQuestionCount(
  preset: TodayTestCountPreset,
  customCount: number,
  availableCount: number
): number {
  const safeAvail = Math.max(0, Math.floor(availableCount));
  if (safeAvail === 0) return 0;

  if (preset === 'all') return safeAvail;
  if (preset === 'custom') {
    const requested = Math.max(1, Math.round(Number(customCount) || 1));
    return Math.min(safeAvail, requested);
  }
  const presetNum = Number(preset);
  if (Number.isFinite(presetNum) && presetNum > 0) {
    return Math.min(safeAvail, presetNum);
  }
  return Math.min(safeAvail, 20);
}

export function sanitizeTodayTestPreferences(raw: unknown): TodayTestPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_TODAY_TEST_PREFERENCES };
  }
  const obj = raw as Partial<TodayTestPreferences>;
  const validPresets: TodayTestCountPreset[] = ['10', '20', '30', '50', 'all', 'custom'];
  const countPreset: TodayTestCountPreset =
    typeof obj.countPreset === 'string' && validPresets.includes(obj.countPreset as TodayTestCountPreset)
      ? (obj.countPreset as TodayTestCountPreset)
      : DEFAULT_TODAY_TEST_PREFERENCES.countPreset;
  const customCount =
    typeof obj.customCount === 'number' && Number.isFinite(obj.customCount)
      ? Math.max(1, Math.min(500, Math.round(obj.customCount)))
      : DEFAULT_TODAY_TEST_PREFERENCES.customCount;
  const timed = Boolean(obj.timed);
  const customMinutes =
    typeof obj.customMinutes === 'number' && Number.isFinite(obj.customMinutes)
      ? Math.max(1, Math.min(300, Math.round(obj.customMinutes)))
      : null;

  return { countPreset, customCount, timed, customMinutes };
}

export function loadTodayTestPreferences(storage?: Pick<Storage, 'getItem'>): TodayTestPreferences {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!store) return { ...DEFAULT_TODAY_TEST_PREFERENCES };
    const raw = store.getItem(TODAY_TEST_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_TODAY_TEST_PREFERENCES };
    return sanitizeTodayTestPreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_TODAY_TEST_PREFERENCES };
  }
}

export function saveTodayTestPreferences(
  prefs: TodayTestPreferences,
  storage?: Pick<Storage, 'setItem'>
): void {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!store) return;
    store.setItem(TODAY_TEST_CONFIG_STORAGE_KEY, JSON.stringify(sanitizeTodayTestPreferences(prefs)));
  } catch {
    // Ignore storage quota errors
  }
}
