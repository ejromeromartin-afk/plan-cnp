import {
  DAILY_KCAL_GOAL,
  DAILY_PROT_GOAL,
  IMPROVISE_CATALOG,
  WEEKLY_MENU,
} from '../data/nutritionData';
import {
  getMealEditKey,
  resolveEffectiveMealOption,
  sanitizeMealEditsMap,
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
  plannedKcal: number;
  plannedProt: number;
  completedCount: number;
  totalSlots: number;
  extrasCount: number;
  kcalTarget: number;
  protTarget: number;
  kcalPct: number;
  protPct: number;
  remainingKcal: number;
  remainingProt: number;
  burnedKcal: number;
  netKcal: number;
}

export function computeDayNutritionTotals(
  dayId: NutritionDayId,
  state: Pick<NutritionStateData, 'completedMeals' | 'mealVariants' | 'mealEdits' | 'extraMeals'>,
  options?: {
    targetKcal?: number;
    targetProt?: number;
    burnedKcal?: number;
    weeklyMenu?: typeof WEEKLY_MENU;
  }
): DayNutritionTotals {
  const menuSource = options?.weeklyMenu && options.weeklyMenu.length > 0 ? options.weeklyMenu : WEEKLY_MENU;
  const day = menuSource.find((d) => d.id === dayId) || menuSource[0];
  const kcalTarget = options?.targetKcal ?? DAILY_KCAL_GOAL;
  const protTarget = options?.targetProt ?? DAILY_PROT_GOAL;
  const burnedKcal = Math.max(0, Math.round(options?.burnedKcal ?? 0));

  let eatenKcal = 0;
  let eatenProt = 0;
  let plannedKcal = 0;
  let plannedProt = 0;
  let completedCount = 0;

  for (const meal of day.meals) {
    const key = `${day.id}_${meal.key}`;
    const variantIdx = Math.max(0, Math.min(meal.options.length - 1, state.mealVariants[key] || 0));
    const baseOpt = meal.options[variantIdx] || meal.options[0];
    const editKey = getMealEditKey(day.id, meal.key, variantIdx);
    const { option: opt } = resolveEffectiveMealOption(baseOpt, state.mealEdits?.[editKey]);
    plannedKcal += opt.kcal;
    plannedProt += opt.prot;
    if (state.completedMeals[key]) {
      eatenKcal += opt.kcal;
      eatenProt += opt.prot;
      completedCount += 1;
    }
  }

  const extras = state.extraMeals[day.id] || [];
  for (const ex of extras) {
    eatenKcal += Math.max(0, Math.round(ex.kcal || 0));
    eatenProt += Math.max(0, Math.round(ex.prot || 0));
  }

  const kcalPct = Math.min(100, Math.round((eatenKcal / Math.max(1, kcalTarget)) * 100));
  const protPct = Math.min(100, Math.round((eatenProt / Math.max(1, protTarget)) * 100));

  return {
    eatenKcal,
    eatenProt,
    plannedKcal,
    plannedProt,
    completedCount,
    totalSlots: day.meals.length,
    extrasCount: extras.length,
    kcalTarget,
    protTarget,
    kcalPct,
    protPct,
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
    extraMeals,
    supplements: trimBoolMap(state.supplements, 60),
    inventoryChecked: trimBoolMap(state.inventoryChecked, 120),
    customInventory,
    scanHistory,
  };
}
