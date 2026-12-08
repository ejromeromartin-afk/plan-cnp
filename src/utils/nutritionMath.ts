import {
  DAILY_KCAL_GOAL,
  DAILY_PROT_GOAL,
  IMPROVISE_CATALOG,
  WEEKLY_MENU,
} from '../data/nutritionData';
import {
  resolveEffectiveMealOption,
  resolveMealEditForDate,
  sanitizeCustomFoodsList,
  sanitizeMealEditsMap,
  sanitizeSavedMealsList,
} from './mealEditor';
import type {
  ImproviseRow,
  NutritionDayId,
  NutritionStateData,
} from '../types/nutrition';
import type { DayKey } from '../types/training';

const DAY_KEY_TO_NUT_ID: Record<DayKey, NutritionDayId> = {
  lunes: 'lun',
  martes: 'mar',
  miercoles: 'mie',
  jueves: 'jue',
  viernes: 'vie',
  sabado: 'sab',
  domingo: 'dom',
};

export function dayKeyToNutritionId(dayKey: DayKey): NutritionDayId {
  return DAY_KEY_TO_NUT_ID[dayKey] || 'lun';
}

export function getTodayNutritionDayId(): NutritionDayId {
  const jsDay = new Date().getDay(); // 0=Dom, 1=Lun ... 6=Sab
  const idx = jsDay === 0 ? 6 : jsDay - 1;
  return WEEKLY_MENU[idx]?.id || 'lun';
}

export interface DayNutritionTotals {
  eatenKcal: number;
  eatenProt: number;
  eatenCarbs: number;
  eatenFat: number;
  plannedKcal: number;
  plannedProt: number;
  plannedCarbs: number;
  plannedFat: number;
  completedCount: number;
  totalSlots: number;
  extrasCount: number;
  kcalTarget: number;
  protTarget: number;
  carbsTarget: number;
  fatTarget: number;
  kcalPct: number;
  protPct: number;
  carbsPct: number;
  fatPct: number;
  remainingKcal: number;
  remainingProt: number;
  burnedKcal: number;
  netKcal: number;
}

/**
 * Derives realistic daily carb & fat targets from the user's kcal + protein targets
 * (~28% fat kcal, remaining kcal allocated to carbs).
 */
export function computeMacroTargets(
  kcalTarget: number,
  protTarget: number
): { carbsTarget: number; fatTarget: number } {
  const safeKcal = Math.max(800, Math.round(kcalTarget || DAILY_KCAL_GOAL));
  const safeProt = Math.max(40, Math.round(protTarget || DAILY_PROT_GOAL));
  const fatTarget = Math.max(35, Math.round((safeKcal * 0.28) / 9));
  const remainingKcalForCarbs = Math.max(0, safeKcal - safeProt * 4 - fatTarget * 9);
  const carbsTarget = Math.max(50, Math.round(remainingKcalForCarbs / 4));
  return { carbsTarget, fatTarget };
}

export function computeDayNutritionTotals(
  dayId: NutritionDayId,
  state: Pick<
    NutritionStateData,
    'completedMeals' | 'mealVariants' | 'mealEdits' | 'extraMeals' | 'customFoods'
  >,
  options?: {
    targetKcal?: number;
    targetProt?: number;
    burnedKcal?: number;
    weeklyMenu?: typeof WEEKLY_MENU;
    dateIso?: string;
    allowLegacyFallback?: boolean;
  }
): DayNutritionTotals {
  const menuSource =
    options?.weeklyMenu && options.weeklyMenu.length > 0 ? options.weeklyMenu : WEEKLY_MENU;
  const day = menuSource.find((d) => d.id === dayId) || menuSource[0];
  const kcalTarget = options?.targetKcal ?? DAILY_KCAL_GOAL;
  const protTarget = options?.targetProt ?? DAILY_PROT_GOAL;
  const { carbsTarget, fatTarget } = computeMacroTargets(kcalTarget, protTarget);
  const burnedKcal = Math.max(0, Math.round(options?.burnedKcal ?? 0));
  const dateIso = options?.dateIso;
  const allowLegacyFallback = options?.allowLegacyFallback ?? true;

  let eatenKcal = 0;
  let eatenProt = 0;
  let eatenCarbs = 0;
  let eatenFat = 0;
  let plannedKcal = 0;
  let plannedProt = 0;
  let plannedCarbs = 0;
  let plannedFat = 0;
  let completedCount = 0;

  for (const meal of day.meals) {
    const key = `${day.id}_${meal.key}`;
    const variantIdx = Math.max(
      0,
      Math.min(meal.options.length - 1, state.mealVariants[key] || 0)
    );
    const baseOpt = meal.options[variantIdx] || meal.options[0];
    const savedEdit = resolveMealEditForDate(
      state.mealEdits,
      day.id,
      meal.key,
      variantIdx,
      dateIso,
      allowLegacyFallback
    );
    const { option: opt } = resolveEffectiveMealOption(
      baseOpt,
      savedEdit,
      state.customFoods
    );

    plannedKcal += opt.kcal;
    plannedProt += opt.prot;
    plannedCarbs += opt.carbs;
    plannedFat += opt.fat;

    const completedKey = dateIso && !allowLegacyFallback ? `${dateIso}_${meal.key}` : key;
    const isCompleted = Boolean(
      (dateIso && state.completedMeals[`${dateIso}_${meal.key}`]) ||
        (allowLegacyFallback && state.completedMeals[completedKey])
    );

    if (isCompleted) {
      eatenKcal += opt.kcal;
      eatenProt += opt.prot;
      eatenCarbs += opt.carbs;
      eatenFat += opt.fat;
      completedCount += 1;
    }
  }

  const extras =
    (dateIso && state.extraMeals[dateIso]) ||
    (allowLegacyFallback ? state.extraMeals[day.id] : []) ||
    [];
  for (const ex of extras) {
    const exKcal = Math.max(0, Math.round(ex.kcal || 0));
    const exProt = Math.max(0, Math.round(ex.prot || 0));
    const exCarbs =
      ex.carbs !== undefined
        ? Math.max(0, Math.round(ex.carbs || 0))
        : Math.max(0, Math.round(Math.max(0, exKcal - exProt * 4) * 0.55 / 4));
    const exFat =
      ex.fat !== undefined
        ? Math.max(0, Math.round(ex.fat || 0))
        : Math.max(0, Math.round(Math.max(0, exKcal - exProt * 4) * 0.45 / 9));

    eatenKcal += exKcal;
    eatenProt += exProt;
    eatenCarbs += exCarbs;
    eatenFat += exFat;
    plannedKcal += exKcal;
    plannedProt += exProt;
    plannedCarbs += exCarbs;
    plannedFat += exFat;
  }

  const kcalPct = Math.min(100, Math.round((eatenKcal / Math.max(1, kcalTarget)) * 100));
  const protPct = Math.min(100, Math.round((eatenProt / Math.max(1, protTarget)) * 100));
  const carbsPct = Math.min(100, Math.round((eatenCarbs / Math.max(1, carbsTarget)) * 100));
  const fatPct = Math.min(100, Math.round((eatenFat / Math.max(1, fatTarget)) * 100));

  return {
    eatenKcal,
    eatenProt,
    eatenCarbs,
    eatenFat,
    plannedKcal,
    plannedProt,
    plannedCarbs,
    plannedFat,
    completedCount,
    totalSlots: day.meals.length,
    extrasCount: extras.length,
    kcalTarget,
    protTarget,
    carbsTarget,
    fatTarget,
    kcalPct,
    protPct,
    carbsPct,
    fatPct,
    remainingKcal: kcalTarget - eatenKcal,
    remainingProt: protTarget - eatenProt,
    burnedKcal,
    netKcal: eatenKcal - burnedKcal,
  };
}

export function computeImproviseTotals(rows: ImproviseRow[]): {
  totalKcal: number;
  totalProt: number;
  summaryName: string;
} {
  let kcal = 0;
  let prot = 0;
  const names: string[] = [];

  for (const row of rows) {
    const ing = IMPROVISE_CATALOG.find((item) => item.id === row.ingredientId);
    if (!ing || row.qty <= 0) continue;
    kcal += ing.kcalPerUnit * row.qty;
    prot += ing.protPerUnit * row.qty;
    names.push(`${ing.label.split('(')[0].trim()} (${row.qty}${ing.unit === 'g' ? 'g' : ''})`);
  }

  return {
    totalKcal: Math.round(kcal),
    totalProt: Math.round(prot),
    summaryName:
      names.length > 0
        ? `Plato improvisado: ${names.slice(0, 3).join(' + ')}${names.length > 3 ? ` +${names.length - 3}` : ''}`.slice(0, 120)
        : 'Plato improvisado',
  };
}

export function sanitizeNutritionStateForFirestore(
  state: NutritionStateData,
  userId: string
): NutritionStateData & { userId: string } {
  const trimBoolMap = (m: Record<string, boolean>, maxKeys: number) => {
    const out: Record<string, boolean> = {};
    Object.entries(m || {})
      .filter(([, v]) => Boolean(v))
      .slice(0, maxKeys)
      .forEach(([k, v]) => {
        out[k.slice(0, 80)] = Boolean(v);
      });
    return out;
  };

  const mealVariants: Record<string, number> = {};
  Object.entries(state.mealVariants || {})
    .slice(0, 40)
    .forEach(([k, v]) => {
      const n = Math.max(0, Math.min(2, Math.round(Number(v) || 0)));
      if (n > 0) mealVariants[k.slice(0, 40)] = n;
    });

  const mealEdits = sanitizeMealEditsMap(state.mealEdits);
  const customFoods = sanitizeCustomFoodsList(state.customFoods);
  const savedMeals = sanitizeSavedMealsList(state.savedMeals);

  const extraMeals: Record<string, NutritionStateData['extraMeals'][string]> = {};
  Object.entries(state.extraMeals || {})
    .slice(0, 10)
    .forEach(([dayId, list]) => {
      if (!Array.isArray(list) || list.length === 0) return;
      extraMeals[dayId.slice(0, 10)] = list.slice(0, 20).map((ex) => ({
        id: String(ex.id || `ex_${Date.now()}`).slice(0, 40),
        name: String(ex.name || 'Extra').trim().slice(0, 120) || 'Extra',
        kcal: Math.max(0, Math.min(5000, Math.round(Number(ex.kcal) || 0))),
        prot: Math.max(0, Math.min(400, Math.round(Number(ex.prot) || 0))),
        ...(ex.carbs !== undefined
          ? { carbs: Math.max(0, Math.min(800, Math.round(Number(ex.carbs) || 0))) }
          : {}),
        ...(ex.fat !== undefined
          ? { fat: Math.max(0, Math.min(400, Math.round(Number(ex.fat) || 0))) }
          : {}),
        source:
          ex.source === 'Escáner IA' || ex.source === 'Improvisado' || ex.source === 'Manual'
            ? ex.source
            : 'Manual',
        time: String(ex.time || '').slice(0, 16),
      }));
    });

  const customInventory = (state.customInventory || []).slice(0, 80).map((item) => ({
    name: String(item.name || 'Producto').trim().slice(0, 120) || 'Producto',
    qty: String(item.qty || '1 ud').trim().slice(0, 40),
    cat: String(item.cat || 'cat_despensa').trim().slice(0, 40),
  }));

  const scanHistory = (state.scanHistory || []).slice(0, 30).map((s) => ({
    id: String(s.id || `sc_${Date.now()}`).slice(0, 40),
    name: String(s.name || 'Plato escaneado').trim().slice(0, 120) || 'Plato escaneado',
    kcal: Math.max(0, Math.min(5000, Math.round(Number(s.kcal) || 0))),
    prot: Math.max(0, Math.min(400, Math.round(Number(s.prot) || 0))),
    carbs: Math.max(0, Math.min(800, Math.round(Number(s.carbs) || 0))),
    fat: Math.max(0, Math.min(400, Math.round(Number(s.fat) || 0))),
    date: String(s.date || '').slice(0, 16),
    time: String(s.time || '').slice(0, 16),
    dayId: s.dayId || 'lun',
  }));

  return {
    userId,
    completedMeals: trimBoolMap(state.completedMeals, 40),
    mealVariants,
    mealEdits,
    customFoods,
    savedMeals,
    extraMeals,
    supplements: trimBoolMap(state.supplements, 60),
    inventoryChecked: trimBoolMap(state.inventoryChecked, 120),
    customInventory,
    scanHistory,
  };
}
