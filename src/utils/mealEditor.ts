import {
  FOOD_CATALOG,
  getAllCatalogFoods,
  normalizeFoodSearch,
  type FoodCatalogItem,
} from '../data/foodCatalog';
import type {
  AddedMealIngredient,
  CustomFoodItem,
  IngredientUnit,
  MealKey,
  MealOption,
  MealOptionEdit,
  NutritionDayId,
  NutritionDayPlan,
  SavedMealTemplate,
  StructuredMealIngredient,
} from '../types/nutrition';

export interface EditableMealIngredient {
  id: string;
  text: string;
  included: boolean;
  estKcal: number;
  estProt: number;
  isAdded?: boolean;
}

export interface MacroTotals {
  kcal: number;
  prot: number;
  carbs: number;
  fat: number;
}

const DAY_ID_TO_MON_INDEX: Record<NutritionDayId, number> = {
  lun: 0,
  mar: 1,
  mie: 2,
  jue: 3,
  vie: 4,
  sab: 5,
  dom: 6,
};

const SPANISH_MONTHS_SHORT = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
];

function round1(value: number): number {
  return Math.round((Number(value) || 0) * 10) / 10;
}

function toIsoDateLocal(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Returns the ISO date (YYYY-MM-DD) corresponding to a NutritionDayId ('lun'..'dom')
 * within the Monday-based week offset (0 = current week, -1 = previous, +1 = next).
 */
export function getIsoDateForNutritionDay(
  dayId: NutritionDayId,
  weekOffset = 0,
  referenceDate: Date = new Date()
): string {
  const base = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );
  const jsDay = base.getDay(); // 0=Sun..6=Sat
  const mondayOffset = jsDay === 0 ? -6 : 1 - jsDay;
  const targetOffset = mondayOffset + (DAY_ID_TO_MON_INDEX[dayId] ?? 0) + weekOffset * 7;
  base.setDate(base.getDate() + targetOffset);
  return toIsoDateLocal(base);
}

/**
 * Formats an ISO date string ('2026-12-08') as compact Spanish ('8 dic').
 */
export function formatDateShortEs(dateIso: string): string {
  const m = String(dateIso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return dateIso || '';
  const monthIdx = Math.max(0, Math.min(11, Number(m[2]) - 1));
  const dayNum = Number(m[3]);
  return `${dayNum} ${SPANISH_MONTHS_SHORT[monthIdx]}`;
}

/**
 * Legacy weekday-based storage key (kept for backward compatibility with existing data/tests).
 */
export function getMealEditKey(
  dayId: NutritionDayId,
  mealKey: MealKey,
  variantIdx: number
): string {
  return `${dayId}_${mealKey}_${Math.max(0, Math.round(variantIdx || 0))}`;
}

/**
 * Date-scoped storage key so edits apply ONLY to the selected calendar date
 * without ever mutating the base weekly template or other weeks.
 */
export function getDateMealEditKey(
  dateIso: string,
  mealKey: MealKey,
  variantIdx: number
): string {
  const cleanDate = String(dateIso || '').trim().slice(0, 10);
  return `${cleanDate}_${mealKey}_${Math.max(0, Math.round(variantIdx || 0))}`;
}

/**
 * Resolves the saved edit for a specific date/slot:
 * 1. Exact date-scoped edit (YYYY-MM-DD_mealKey_variantIdx) always wins.
 * 2. Optional legacy weekday key fallback (only when viewing the current week or when no dateIso is supplied).
 */
export function resolveMealEditForDate(
  mealEdits: Record<string, MealOptionEdit> | undefined,
  dayId: NutritionDayId,
  mealKey: MealKey,
  variantIdx: number,
  dateIso?: string,
  allowLegacyFallback = true
): MealOptionEdit | undefined {
  if (!mealEdits) return undefined;
  if (dateIso) {
    const dateKey = getDateMealEditKey(dateIso, mealKey, variantIdx);
    if (mealEdits[dateKey]) return mealEdits[dateKey];
  }
  if (allowLegacyFallback) {
    const legacyKey = getMealEditKey(dayId, mealKey, variantIdx);
    if (mealEdits[legacyKey]) return mealEdits[legacyKey];
  }
  return undefined;
}

/**
 * Splits a meal items string (typically separated by " + ") into clean individual ingredient strings.
 */
export function splitMealItems(itemsText: string): string[] {
  const cleaned = (itemsText || '').trim().replace(/\.+$/, '');
  if (!cleaned) return [];
  const parts = cleaned
    .split(/\s*\+\s*/)
    .map((p) => p.trim().replace(/\.+$/, ''))
    .filter((p) => p.length > 0);
  return parts.length > 0 ? parts : [cleaned];
}

/**
 * Joins active ingredient strings back into a readable meal items string.
 */
export function joinMealItems(items: string[]): string {
  const clean = items
    .map((s) => s.trim().replace(/\.+$/, ''))
    .filter((s) => s.length > 0);
  if (clean.length === 0) return '';
  return `${clean.join(' + ')}.`;
}

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Single source of truth for a single ingredient row's macros derived from qty + unit + per-100g.
 */
export function computeIngredientLineMacros(
  item: Pick<
    StructuredMealIngredient,
    'qty' | 'unit' | 'gramsPerUnit' | 'kcalPer100g' | 'protPer100g' | 'carbsPer100g' | 'fatPer100g'
  >
): MacroTotals {
  const safeQty = Number.isFinite(item.qty) && item.qty > 0 ? item.qty : 0;
  const effectiveGrams =
    item.unit === 'ud'
      ? safeQty * Math.max(1, Number(item.gramsPerUnit) || 100)
      : safeQty;
  const factor = effectiveGrams / 100;
  return {
    kcal: Math.max(0, Math.round((Number(item.kcalPer100g) || 0) * factor)),
    prot: Math.max(0, round1((Number(item.protPer100g) || 0) * factor)),
    carbs: Math.max(0, round1((Number(item.carbsPer100g) || 0) * factor)),
    fat: Math.max(0, round1((Number(item.fatPer100g) || 0) * factor)),
  };
}

/**
 * Recalculates a StructuredMealIngredient immutably so its line macros are always in sync.
 */
export function withRecomputedLineMacros(
  ing: StructuredMealIngredient
): StructuredMealIngredient {
  const macros = computeIngredientLineMacros(ing);
  return {
    ...ing,
    kcal: macros.kcal,
    prot: macros.prot,
    carbs: macros.carbs,
    fat: macros.fat,
  };
}

/**
 * Creates a fully structured ingredient row from a local or custom food catalog item.
 */
export function createStructuredIngredientFromCatalog(
  food: FoodCatalogItem,
  opts?: { qty?: number; unit?: IngredientUnit; id?: string }
): StructuredMealIngredient {
  const unit: IngredientUnit =
    opts?.unit === 'ud' && food.gramsPerUnit
      ? 'ud'
      : opts?.unit === 'g'
      ? 'g'
      : food.defaultUnit;
  const defaultForUnit =
    unit === 'ud'
      ? food.defaultUnit === 'ud'
        ? food.defaultQty
        : 1
      : food.defaultUnit === 'g'
      ? food.defaultQty
      : Math.round((food.defaultQty || 1) * (food.gramsPerUnit || 100));
  const qty = opts?.qty !== undefined && Number.isFinite(opts.qty) ? Math.max(0, opts.qty) : defaultForUnit;

  return withRecomputedLineMacros({
    id: opts?.id || `ing_${food.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    foodId: food.id,
    name: food.name,
    qty,
    unit,
    gramsPerUnit: food.gramsPerUnit,
    unitLabel: food.unitLabel,
    kcalPer100g: food.kcalPer100g,
    protPer100g: food.protPer100g,
    carbsPer100g: food.carbsPer100g,
    fatPer100g: food.fatPer100g,
    kcal: 0,
    prot: 0,
    carbs: 0,
    fat: 0,
    isEstimated: false,
  });
}

/**
 * Formats a quantity cleanly in Spanish (e.g. 0.5 -> '½', 1.5 -> '1,5', 220 -> '220').
 */
export function formatIngredientQty(qty: number, unit: IngredientUnit, unitLabel?: string): string {
  const cleanQty = Math.max(0, round1(qty));
  if (unit === 'g') {
    return `${Math.round(cleanQty)} g`;
  }
  const shortLabel = unitLabel ? unitLabel.split('(')[0].trim() : 'ud';
  if (cleanQty === 0.5) return `½ ${shortLabel}`;
  if (cleanQty === 0.25) return `¼ ${shortLabel}`;
  const numStr = Number.isInteger(cleanQty) ? String(cleanQty) : String(cleanQty).replace('.', ',');
  return `${numStr} ${shortLabel}`;
}

export function formatStructuredIngredientText(ing: StructuredMealIngredient): string {
  const qtyStr = formatIngredientQty(ing.qty, ing.unit, ing.unitLabel);
  return `${qtyStr} ${ing.name}`.trim();
}

/**
 * Converts a verbose ingredient line (e.g. "1 rebanada pan integral casero (50 g)")
 * into a concise, natural Spanish label for a meal card title.
 */
export function formatIngredientTitleChip(raw: string): string {
  let s = (raw || '').trim().replace(/\.+$/, '');
  if (!s) return '';

  s = s.replace(/\s*\([^)]*\)/g, '').trim();
  s = s.replace(/\s+y\s+poca\s+panela$/i, '').trim();
  s = s.replace(/\s+sin\s+pepitas$/i, '').trim();
  s = s.replace(/\s+al\s+microondas$/i, '').trim();
  s = s.replace(/\s+a\s+la\s+plancha$/i, '').trim();
  s = s.replace(/\s+congelado(?:\s+salteado)?$/i, '').trim();
  s = s.replace(/\s+en\s+bastones$/i, '').trim();

  s = s
    .replace(/^(?:1\s+)?rebanada\s+(?:de\s+)?/i, '')
    .replace(/^\d+(?:[.,]\d+)?\s*(?:g|gr|ml|ud|uds)\s+(?:de\s+)?/i, '')
    .replace(/^(?:½|¼)\s+(?:ud|taza|cubito|rebanada|cdta)\s+(?:de\s+)?/i, '')
    .replace(/^1\s+(?:cdta|cda|cucharada|cucharadita)\s+(?:de\s+)?/i, '')
    .replace(/^1\s+(?:cubito|puñado|taza|vaso|lata)\s+(?:de\s+)?/i, '')
    .replace(/^2\s+cubitos\s+(?:de\s+)?/i, '')
    .replace(/^(?:1|½|1\/2|¼|1\/4)\s+(?=[a-záéíóúñü])/i, '')
    .trim();

  if (!s) return raw.trim().replace(/\.+$/, '');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Auto-generates a clean, readable card title exclusively from active ingredients.
 */
export function generateTitleFromIngredients(
  activeIngredients: string[],
  fallbackName = 'Comida personalizada'
): string {
  const chips = activeIngredients
    .map(formatIngredientTitleChip)
    .filter((c) => c.length > 0);

  if (chips.length === 0) {
    return fallbackName.trim().slice(0, 140) || 'Sin ingredientes';
  }

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const chip of chips) {
    const norm = normalizeForMatch(chip);
    if (!seen.has(norm)) {
      seen.add(norm);
      unique.push(chip);
    }
  }

  const maxVisible = 4;
  const visible = unique.slice(0, maxVisible);
  const rest = unique.length - visible.length;
  const baseTitle = visible.join(' + ');
  const full = rest > 0 ? `${baseTitle} (+${rest})` : baseTitle;
  return full.slice(0, 140);
}

function parseIngredientQuantity(norm: string): { qty: number; isGrams: boolean } {
  const gramsMatch = norm.match(/(\d+(?:[.,]\d+)?)\s*(?:g|gr|gramos|ml)\b/);
  if (gramsMatch) {
    const val = Number(gramsMatch[1].replace(',', '.'));
    if (Number.isFinite(val) && val > 0) return { qty: val, isGrams: true };
  }

  if (/(?:^|\s)(?:1\/2|½|medio|media)(?:\s|$)/.test(norm)) {
    return { qty: 0.5, isGrams: false };
  }
  if (/(?:^|\s)(?:1\/4|¼|un cuarto)(?:\s|$)/.test(norm)) {
    return { qty: 0.25, isGrams: false };
  }

  const leadingNum = norm.match(/(?:^|\s)(\d+(?:[.,]\d+)?)\b/);
  if (leadingNum) {
    const val = Number(leadingNum[1].replace(',', '.'));
    if (Number.isFinite(val) && val > 0 && val <= 20) {
      return { qty: val, isGrams: false };
    }
  }
  return { qty: 1, isGrams: false };
}

interface IngredientRule {
  pattern: RegExp;
  foodId: string;
  kcalPerUnit: number;
  protPerUnit: number;
  kcalPer100g?: number;
  protPer100g?: number;
}

const INGREDIENT_RULES: IngredientRule[] = [
  { pattern: /queso\s*(?:de\s*)?burgos|queso\s*fresco/, foodId: 'queso_burgos', kcalPerUnit: 45, protPerUnit: 4, kcalPer100g: 175, protPer100g: 12 },
  { pattern: /mozzarella|queso\s*rallado|queso\s*light/, foodId: 'mozzarella', kcalPerUnit: 85, protPerUnit: 7, kcalPer100g: 250, protPer100g: 22 },
  { pattern: /aguacate/, foodId: 'aguacate', kcalPerUnit: 240, protPerUnit: 3, kcalPer100g: 160, protPer100g: 2 },
  { pattern: /clara[s]?\s*de\s*huevo/, foodId: 'claras_huevo', kcalPerUnit: 17, protPerUnit: 4, kcalPer100g: 52, protPer100g: 11 },
  { pattern: /huevo[s]?|tortilla/, foodId: 'huevo_entero', kcalPerUnit: 78, protPerUnit: 6.5, kcalPer100g: 155, protPer100g: 13 },
  { pattern: /pan(?:es)?\s*crujiente|tostada\s*crujiente|wasa|sesamo/, foodId: 'pan_wasa', kcalPerUnit: 40, protPerUnit: 1.5, kcalPer100g: 360, protPer100g: 11 },
  { pattern: /pan\s*integral|rebanada\s*pan|pan\s*casero/, foodId: 'pan_integral', kcalPerUnit: 125, protPerUnit: 5, kcalPer100g: 250, protPer100g: 9 },
  { pattern: /cafe\s*con\s*leche/, foodId: 'cafe_con_leche', kcalPerUnit: 75, protPerUnit: 4, kcalPer100g: 42, protPer100g: 3 },
  { pattern: /crema\s*(?:de\s*)?cacahuete|mantequilla\s*(?:de\s*)?cacahuete/, foodId: 'crema_cacahuete', kcalPerUnit: 72, protPerUnit: 3, kcalPer100g: 590, protPer100g: 25 },
  { pattern: /nueces/, foodId: 'nueces', kcalPerUnit: 80, protPerUnit: 2, kcalPer100g: 650, protPer100g: 15 },
  { pattern: /almendras|frutos\s*secos/, foodId: 'almendras', kcalPerUnit: 80, protPerUnit: 2, kcalPer100g: 579, protPer100g: 21 },
  { pattern: /aove|aceite\s*de\s*oliva/, foodId: 'aceite_oliva', kcalPerUnit: 45, protPerUnit: 0, kcalPer100g: 884, protPer100g: 0 },
  { pattern: /yogur\s*(?:vegetal|soja)|alpro/, foodId: 'yogur_vegetal_alpro', kcalPerUnit: 63, protPerUnit: 5, kcalPer100g: 50, protPer100g: 4 },
  { pattern: /yogur\s*(?:proteico|griego\s*light|skyr)/, foodId: 'yogur_proteico', kcalPerUnit: 90, protPerUnit: 12, kcalPer100g: 65, protPer100g: 10 },
  { pattern: /yogur/, foodId: 'yogur_natural', kcalPerUnit: 75, protPerUnit: 5, kcalPer100g: 62, protPer100g: 4 },
  { pattern: /pollo\s*95|pechuga\s*95|pollo\s*ahumado|pechuga\s*ahumada/, foodId: 'pechuga_pollo_95', kcalPerUnit: 105, protPerUnit: 21, kcalPer100g: 105, protPer100g: 21 },
  { pattern: /pechuga\s*(?:de\s*)?pavo|pavo/, foodId: 'pechuga_pavo', kcalPerUnit: 165, protPerUnit: 30, kcalPer100g: 108, protPer100g: 23.5 },
  { pattern: /pechuga\s*(?:de\s*)?pollo|pollo/, foodId: 'pechuga_pollo', kcalPerUnit: 165, protPerUnit: 30, kcalPer100g: 115, protPer100g: 23 },
  { pattern: /contramuslo/, foodId: 'contramuslo_pollo', kcalPerUnit: 210, protPerUnit: 26, kcalPer100g: 150, protPer100g: 19 },
  { pattern: /lomo\s*(?:de\s*)?cerdo/, foodId: 'lomo_cerdo', kcalPerUnit: 210, protPerUnit: 32, kcalPer100g: 145, protPer100g: 22 },
  { pattern: /hamburguesa|burger/, foodId: 'hamburguesa_vaca_madurada', kcalPerUnit: 387, protPerUnit: 36, kcalPer100g: 215, protPer100g: 20 },
  { pattern: /carne\s*picada|ternera|vacuno/, foodId: 'carne_picada_ternera', kcalPerUnit: 220, protPerUnit: 28, kcalPer100g: 175, protPer100g: 21 },
  { pattern: /salmon/, foodId: 'salmon_fresco', kcalPerUnit: 260, protPerUnit: 28, kcalPer100g: 205, protPer100g: 20 },
  { pattern: /merluza|bacalao|pescado\s*blanco/, foodId: 'merluza_fresca', kcalPerUnit: 130, protPerUnit: 26, kcalPer100g: 85, protPer100g: 17 },
  { pattern: /atun/, foodId: 'atun_natural', kcalPerUnit: 95, protPerUnit: 21, kcalPer100g: 115, protPer100g: 25 },
  { pattern: /jamon\s*york|jamon\s*cocido/, foodId: 'jamon_york', kcalPerUnit: 55, protPerUnit: 9, kcalPer100g: 107, protPer100g: 19 },
  { pattern: /jamon\s*serrano|jamon\s*iberico|jamon/, foodId: 'jamon_serrano', kcalPerUnit: 70, protPerUnit: 9, kcalPer100g: 241, protPer100g: 31 },
  { pattern: /mazorca/, foodId: 'mazorca_maiz', kcalPerUnit: 145, protPerUnit: 5, kcalPer100g: 96, protPer100g: 3.4 },
  { pattern: /boniato|batata/, foodId: 'boniato', kcalPerUnit: 170, protPerUnit: 3, kcalPer100g: 86, protPer100g: 1.6 },
  { pattern: /patata/, foodId: 'patata', kcalPerUnit: 160, protPerUnit: 4, kcalPer100g: 77, protPer100g: 2 },
  { pattern: /arroz\s*cocido/, foodId: 'arroz_cocido', kcalPerUnit: 180, protPerUnit: 4, kcalPer100g: 130, protPer100g: 2.7 },
  { pattern: /arroz/, foodId: 'arroz_blanco', kcalPerUnit: 180, protPerUnit: 4, kcalPer100g: 360, protPer100g: 7 },
  { pattern: /pasta|macarrones|espaguetis/, foodId: 'pasta_seca', kcalPerUnit: 180, protPerUnit: 6, kcalPer100g: 356, protPer100g: 12.5 },
  { pattern: /avena/, foodId: 'avena', kcalPerUnit: 150, protPerUnit: 5, kcalPer100g: 375, protPer100g: 13 },
  { pattern: /hummus/, foodId: 'hummus', kcalPerUnit: 98, protPerUnit: 3, kcalPer100g: 245, protPer100g: 7.5 },
  { pattern: /panela/, foodId: 'panela', kcalPerUnit: 19, protPerUnit: 0, kcalPer100g: 380, protPer100g: 0.5 },
  { pattern: /kiwi/, foodId: 'kiwi', kcalPerUnit: 45, protPerUnit: 1, kcalPer100g: 61, protPer100g: 1.1 },
  { pattern: /platano|banana/, foodId: 'platano', kcalPerUnit: 95, protPerUnit: 1, kcalPer100g: 89, protPer100g: 1.1 },
  { pattern: /pera/, foodId: 'pera', kcalPerUnit: 102, protPerUnit: 1, kcalPer100g: 57, protPer100g: 0.4 },
  { pattern: /manzana/, foodId: 'manzana', kcalPerUnit: 94, protPerUnit: 1, kcalPer100g: 52, protPer100g: 0.3 },
  { pattern: /arandanos|fresa/, foodId: 'arandanos', kcalPerUnit: 46, protPerUnit: 1, kcalPer100g: 46, protPer100g: 0.7 },
  { pattern: /uvas/, foodId: 'uvas', kcalPerUnit: 85, protPerUnit: 1, kcalPer100g: 69, protPer100g: 0.7 },
  { pattern: /pisto/, foodId: 'pisto_congelado', kcalPerUnit: 110, protPerUnit: 3, kcalPer100g: 55, protPer100g: 1.5 },
  { pattern: /espinacas/, foodId: 'espinacas', kcalPerUnit: 23, protPerUnit: 3, kcalPer100g: 23, protPer100g: 2.9 },
  { pattern: /canonigos|ensalada|lechuga/, foodId: 'canonigos', kcalPerUnit: 11, protPerUnit: 1, kcalPer100g: 21, protPer100g: 2.0 },
  { pattern: /tomate/, foodId: 'tomate', kcalPerUnit: 27, protPerUnit: 1, kcalPer100g: 18, protPer100g: 0.9 },
  { pattern: /zanahoria/, foodId: 'zanahoria', kcalPerUnit: 41, protPerUnit: 1, kcalPer100g: 41, protPer100g: 0.9 },
  { pattern: /brocoli/, foodId: 'brocoli', kcalPerUnit: 51, protPerUnit: 4, kcalPer100g: 34, protPer100g: 2.8 },
  { pattern: /calabacin/, foodId: 'calabacin', kcalPerUnit: 26, protPerUnit: 2, kcalPer100g: 17, protPer100g: 1.2 },
  { pattern: /proteina\s*whey|batido\s*proteina|scoop/, foodId: 'proteina_whey', kcalPerUnit: 120, protPerUnit: 24, kcalPer100g: 390, protPer100g: 80 },
];

/**
 * Estimates kcal & protein for a single Spanish meal ingredient string (legacy helper).
 */
export function estimateIngredientMacros(ingredientText: string): {
  kcal: number;
  prot: number;
} {
  const norm = normalizeForMatch(ingredientText);
  if (!norm) return { kcal: 0, prot: 0 };

  const { qty, isGrams } = parseIngredientQuantity(norm);

  for (const rule of INGREDIENT_RULES) {
    if (rule.pattern.test(norm)) {
      if (isGrams && rule.kcalPer100g !== undefined && rule.protPer100g !== undefined) {
        return {
          kcal: Math.max(5, Math.round((rule.kcalPer100g * qty) / 100)),
          prot: Math.max(0, Math.round((rule.protPer100g * qty) / 100)),
        };
      }
      return {
        kcal: Math.max(5, Math.round(rule.kcalPerUnit * qty)),
        prot: Math.max(0, Math.round(rule.protPerUnit * qty)),
      };
    }
  }

  return { kcal: 40, prot: 2 };
}

/**
 * Splits compound Spanish clauses within a "+" segment into individual food chunks:
 * e.g. "50 g canónigos, 1 tomate, 60 g mozzarella y 1 huevo duro" -> 4 separate chunks,
 *      "revuelto de 2 huevos con 75 g espinacas" -> ["2 huevos", "75 g espinacas"].
 */
function expandCompoundIngredientChunk(chunk: string): string[] {
  const cleaned = chunk.trim().replace(/\.+$/, '');
  if (!cleaned) return [];
  const norm = normalizeForMatch(cleaned);

  // Never split "Café con leche y poca panela" or "Pan crujiente con sésamo"
  if (/cafe\s*con\s*leche/.test(norm) || /pan(?:es)?\s*crujiente[s]?\s*(?:con\s*)?sesamo/.test(norm)) {
    return [cleaned];
  }

  // Split "Tortilla/Revuelto de X huevos con Y ..." or "carne salteada con 250 g pisto"
  const subParts: string[] = [];
  const primarySplits = cleaned.split(/\s*,\s*/);

  for (const part of primarySplits) {
    // Split on " con <number>" or " y <number|½|1>" or " con <known food>"
    const splitByConY = part
      .split(
        /\s+(?:con|y)\s+(?=(?:\d+|½|1\/2|¼|queso|mozzarella|tomate|zanahoria|espinacas|canonigos|canónigos|pisto|huevo|pechuga|aguacate|pera|kiwi|uvas|nueces|crema))/i
      )
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !/^(?:sal|pimienta|lim[oó]n|especias|poca\s+panela)$/i.test(s));

    for (const s of splitByConY) {
      subParts.push(s);
    }
  }

  return subParts.length > 0 ? subParts : [cleaned];
}

function matchCatalogFood(
  rawText: string,
  allFoods: FoodCatalogItem[]
): FoodCatalogItem | undefined {
  const norm = normalizeForMatch(rawText);

  // 1. Check user custom foods first by direct name match
  for (const food of allFoods) {
    if (!food.isCustom) continue;
    const normFood = normalizeFoodSearch(food.name);
    if (normFood && norm.includes(normFood)) {
      return food;
    }
  }

  // 2. Match structured regex rules mapped directly to FOOD_CATALOG IDs
  for (const rule of INGREDIENT_RULES) {
    if (rule.pattern.test(norm)) {
      const found = allFoods.find((f) => f.id === rule.foodId);
      if (found) return found;
    }
  }

  // 3. Fallback substring search against catalog names & aliases
  for (const food of allFoods) {
    const candidates = [food.name, ...(food.aliases || [])].map(normalizeFoodSearch);
    if (candidates.some((c) => c.length >= 4 && norm.includes(c))) {
      return food;
    }
  }

  return undefined;
}

/**
 * Parses a single Spanish ingredient text into a StructuredMealIngredient backed by
 * real per-100g macros from FOOD_CATALOG (or marks `isEstimated: true` transparently if unknown).
 */
export function parseTextToStructuredIngredient(
  rawText: string,
  customFoods: CustomFoodItem[] = [],
  id?: string,
  fallbackMacros?: { kcal?: number; prot?: number; carbs?: number; fat?: number }
): StructuredMealIngredient {
  const clean = (rawText || '').trim().replace(/\.+$/, '');
  const norm = normalizeForMatch(clean);
  const allFoods = getAllCatalogFoods(customFoods);
  const matched = matchCatalogFood(clean, allFoods);
  const { qty, isGrams } = parseIngredientQuantity(norm);

  if (matched) {
    // Handle parenthetical weight like "1 hamburguesa (180 g)" or "1 rebanada pan integral (50 g)"
    if (matched.id === 'hamburguesa_vaca_madurada' && isGrams && qty >= 150 && qty <= 220) {
      return createStructuredIngredientFromCatalog(matched, {
        qty: 1,
        unit: 'ud',
        id,
      });
    }
    if (isGrams) {
      return createStructuredIngredientFromCatalog(matched, {
        qty,
        unit: 'g',
        id,
      });
    }
    // Special case: "1 cdta AOVE" = 5 g
    if (matched.id === 'aceite_oliva' && /cdta|cucharadita/.test(norm)) {
      return createStructuredIngredientFromCatalog(matched, {
        qty: Math.max(1, qty) * 5,
        unit: 'g',
        id,
      });
    }
    // Special case: "1 cda" = 15 g
    if (/cda|cucharada/.test(norm) && !matched.gramsPerUnit) {
      return createStructuredIngredientFromCatalog(matched, {
        qty: Math.max(1, qty) * 15,
        unit: 'g',
        id,
      });
    }
    if (matched.gramsPerUnit) {
      return createStructuredIngredientFromCatalog(matched, {
        qty,
        unit: 'ud',
        id,
      });
    }
    return createStructuredIngredientFromCatalog(matched, {
      qty: matched.defaultQty,
      unit: 'g',
      id,
    });
  }

  // Fallback for unrecognized free-text ingredient (transparently flagged as estimated)
  const est = estimateIngredientMacros(clean);
  const targetKcal = fallbackMacros?.kcal ?? est.kcal;
  const targetProt = fallbackMacros?.prot ?? est.prot;
  const targetCarbs =
    fallbackMacros?.carbs ?? Math.max(0, round1((targetKcal - targetProt * 4) * 0.55 / 4));
  const targetFat =
    fallbackMacros?.fat ?? Math.max(0, round1((targetKcal - targetProt * 4) * 0.45 / 9));

  const grams = isGrams && qty > 0 ? qty : 100;
  const scale = 100 / Math.max(1, grams);

  return withRecomputedLineMacros({
    id: id || `ing_est_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: clean || 'Ingrediente personalizado',
    qty: isGrams ? grams : qty,
    unit: isGrams ? 'g' : 'ud',
    gramsPerUnit: isGrams ? undefined : 100,
    unitLabel: isGrams ? undefined : 'ración',
    kcalPer100g: Math.round(targetKcal * scale),
    protPer100g: round1(targetProt * scale),
    carbsPer100g: round1(targetCarbs * scale),
    fatPer100g: round1(targetFat * scale),
    kcal: targetKcal,
    prot: targetProt,
    carbs: targetCarbs,
    fat: targetFat,
    isEstimated: true,
  });
}

/**
 * Parses a base MealOption's items string into clean StructuredMealIngredient rows.
 */
export function parseBaseOptionToStructuredIngredients(
  baseOption: MealOption,
  customFoods: CustomFoodItem[] = []
): StructuredMealIngredient[] {
  const topParts = splitMealItems(baseOption.items);
  const expanded: string[] = [];
  for (const part of topParts) {
    expanded.push(...expandCompoundIngredientChunk(part));
  }
  return expanded.map((chunk, idx) =>
    parseTextToStructuredIngredient(chunk, customFoods, `base_${idx}`)
  );
}

/**
 * Builds the editable StructuredMealIngredient[] list for the MealEditorModal.
 * - If existingEdit already has structured `ingredients`, uses them directly (recomputing line macros).
 * - If existingEdit is a legacy edit without `ingredients`, parses its active items cleanly.
 * - Otherwise parses `baseOption.items` into structured food-table rows.
 */
export function buildStructuredIngredientsForEditor(
  baseOption: MealOption,
  existingEdit?: MealOptionEdit,
  customFoods: CustomFoodItem[] = []
): StructuredMealIngredient[] {
  if (existingEdit?.ingredients && existingEdit.ingredients.length > 0) {
    return existingEdit.ingredients.map((ing, idx) =>
      withRecomputedLineMacros({
        ...ing,
        id: ing.id || `saved_ing_${idx}`,
      })
    );
  }
  if (existingEdit && existingEdit.items) {
    const parts = splitMealItems(existingEdit.items);
    const expanded: string[] = [];
    for (const part of parts) {
      expanded.push(...expandCompoundIngredientChunk(part));
    }
    return expanded.map((chunk, idx) =>
      parseTextToStructuredIngredient(chunk, customFoods, `legacy_${idx}`)
    );
  }
  return parseBaseOptionToStructuredIngredients(baseOption, customFoods);
}

export interface ComputedStructuredMeal {
  kcal: number;
  prot: number;
  carbs: number;
  fat: number;
  items: string;
  autoTitle: string;
  estimatedCount: number;
  recomputedIngredients: StructuredMealIngredient[];
}

/**
 * Single source of truth: derives a meal's total kcal, P, HC, G, items text, and title
 * EXCLUSIVELY by summing the live recomputed macros of `ingredients`.
 */
export function computeMealMacrosFromIngredients(
  ingredients: StructuredMealIngredient[],
  fallbackName = 'Comida personalizada'
): ComputedStructuredMeal {
  const recomputedIngredients = (ingredients || []).map(withRecomputedLineMacros);
  let kcal = 0;
  let prot = 0;
  let carbs = 0;
  let fat = 0;
  let estimatedCount = 0;
  const itemTexts: string[] = [];
  const titleNames: string[] = [];

  for (const ing of recomputedIngredients) {
    kcal += ing.kcal;
    prot += ing.prot;
    carbs += ing.carbs;
    fat += ing.fat;
    if (ing.isEstimated) estimatedCount += 1;
    itemTexts.push(formatStructuredIngredientText(ing));
    titleNames.push(ing.name);
  }

  return {
    kcal: Math.max(0, Math.min(5000, Math.round(kcal))),
    prot: Math.max(0, Math.min(400, Math.round(prot))),
    carbs: Math.max(0, Math.min(800, Math.round(carbs))),
    fat: Math.max(0, Math.min(400, Math.round(fat))),
    items: joinMealItems(itemTexts),
    autoTitle: generateTitleFromIngredients(titleNames, fallbackName),
    estimatedCount,
    recomputedIngredients,
  };
}

/**
 * Computes full 4-macro baseline for an unedited base MealOption (keeping template kcal & prot
 * while deriving carbs & fat from the local food catalog).
 */
export function computeBaseOptionMacros(
  baseOption: MealOption,
  customFoods: CustomFoodItem[] = []
): MacroTotals & { parsedIngredients: StructuredMealIngredient[] } {
  const parsedIngredients = parseBaseOptionToStructuredIngredients(baseOption, customFoods);
  const derived = computeMealMacrosFromIngredients(parsedIngredients, baseOption.name);
  return {
    kcal: Math.max(0, Math.round(baseOption.kcal || derived.kcal)),
    prot: Math.max(0, Math.round(baseOption.prot || derived.prot)),
    carbs: baseOption.carbs !== undefined ? Math.round(baseOption.carbs) : derived.carbs,
    fat: baseOption.fat !== undefined ? Math.round(baseOption.fat) : derived.fat,
    parsedIngredients,
  };
}

/**
 * Builds the legacy interactive ingredient checklist (kept for backward compatibility & existing tests).
 */
export function buildEditableIngredients(
  baseOption: MealOption,
  existingEdit?: MealOptionEdit
): EditableMealIngredient[] {
  const removedNormSet = new Set(
    (existingEdit?.removedItems || []).map((item) => normalizeForMatch(item))
  );

  const baseList: EditableMealIngredient[] = splitMealItems(baseOption.items).map((text, idx) => {
    const est = estimateIngredientMacros(text);
    const isRemoved = removedNormSet.has(normalizeForMatch(text));
    return {
      id: `ing_${idx}`,
      text,
      included: !isRemoved,
      estKcal: est.kcal,
      estProt: est.prot,
      isAdded: false,
    };
  });

  const addedList: EditableMealIngredient[] = (existingEdit?.addedItems || [])
    .filter((a) => a && typeof a.text === 'string' && a.text.trim().length > 0)
    .map((added, idx) => ({
      id: `added_saved_${idx}`,
      text: added.text.trim(),
      included: true,
      estKcal: Math.max(0, Math.round(Number(added.kcal) || 0)),
      estProt: Math.max(0, Math.round(Number(added.prot) || 0)),
      isAdded: true,
    }));

  return [...baseList, ...addedList];
}

export interface RecomputedMealResult {
  items: string;
  autoTitle: string;
  kcal: number;
  prot: number;
  activeItems: string[];
  removedItems: string[];
  addedItems: AddedMealIngredient[];
  removedCount: number;
  addedCount: number;
  hasIngredientChanges: boolean;
}

export function recomputeMealFromIngredients(
  baseKcal: number,
  baseProt: number,
  ingredients: EditableMealIngredient[],
  fallbackName = 'Comida personalizada'
): RecomputedMealResult {
  const activeItems: string[] = [];
  const removedItems: string[] = [];
  const addedItems: AddedMealIngredient[] = [];
  let activeKcalSum = 0;
  let activeProtSum = 0;

  for (const ing of ingredients) {
    if (ing.isAdded) {
      if (ing.included) {
        activeItems.push(ing.text);
        addedItems.push({
          text: ing.text,
          kcal: Math.max(0, Math.round(ing.estKcal || 0)),
          prot: Math.max(0, Math.round(ing.estProt || 0)),
        });
        activeKcalSum += Math.max(0, Math.round(ing.estKcal || 0));
        activeProtSum += Math.max(0, Math.round(ing.estProt || 0));
      }
    } else if (ing.included) {
      activeItems.push(ing.text);
      activeKcalSum += Math.max(0, Math.round(ing.estKcal || 0));
      activeProtSum += Math.max(0, Math.round(ing.estProt || 0));
    } else {
      removedItems.push(ing.text);
    }
  }

  const hasIngredientChanges = removedItems.length > 0 || addedItems.length > 0;
  const nextKcal = hasIngredientChanges
    ? activeItems.length === 0
      ? 0
      : Math.max(0, Math.min(5000, Math.round(activeKcalSum)))
    : Math.max(0, Math.min(5000, Math.round(baseKcal || 0)));

  const nextProt = hasIngredientChanges
    ? activeItems.length === 0
      ? 0
      : Math.max(0, Math.min(400, Math.round(activeProtSum)))
    : Math.max(0, Math.min(400, Math.round(baseProt || 0)));

  const autoTitle = hasIngredientChanges
    ? generateTitleFromIngredients(activeItems, fallbackName)
    : fallbackName;

  return {
    items: joinMealItems(activeItems),
    autoTitle,
    kcal: nextKcal,
    prot: nextProt,
    activeItems,
    removedItems,
    addedItems,
    removedCount: removedItems.length,
    addedCount: addedItems.length,
    hasIngredientChanges,
  };
}

export interface ResolvedMealOptionView {
  option: MealOption & { carbs: number; fat: number };
  edit?: MealOptionEdit;
  isEdited: boolean;
  removedItems: string[];
  addedItems: AddedMealIngredient[];
  ingredients: StructuredMealIngredient[];
  showPrep: boolean;
}

/**
 * Resolves the effective MealOption to render on a card and use for daily macro totals.
 *
 * SINGLE SOURCE OF TRUTH:
 * - Whenever `edit.ingredients` is present, ALWAYS recalculates kcal, prot, carbs, fat,
 *   and items directly from `edit.ingredients` (never reusing fixed base menu numbers!).
 * - When unedited, keeps the template's planned kcal/prot and derives carbs/fat from the local food table.
 */
export function resolveEffectiveMealOption(
  baseOption: MealOption,
  edit?: MealOptionEdit,
  customFoods: CustomFoodItem[] = []
): ResolvedMealOptionView {
  if (!edit) {
    const baseMacros = computeBaseOptionMacros(baseOption, customFoods);
    return {
      option: {
        ...baseOption,
        kcal: baseMacros.kcal,
        prot: baseMacros.prot,
        carbs: baseMacros.carbs,
        fat: baseMacros.fat,
      },
      edit: undefined,
      isEdited: false,
      removedItems: [],
      addedItems: [],
      ingredients: baseMacros.parsedIngredients,
      showPrep: Boolean(baseOption.prep && baseOption.prep.trim().length > 0),
    };
  }

  // Structured ingredients path — 100% live derived from ingredients!
  if (Array.isArray(edit.ingredients) && edit.ingredients.length > 0) {
    const derived = computeMealMacrosFromIngredients(edit.ingredients, baseOption.name);
    const computedName =
      edit.customName && edit.name.trim()
        ? edit.name.trim()
        : derived.autoTitle;
    const effectivePrep =
      edit.customPrep && edit.prep.trim()
        ? edit.prep.trim()
        : '';

    const resolved: MealOption & { carbs: number; fat: number } = {
      name: computedName.slice(0, 140),
      kcal: derived.kcal,
      prot: derived.prot,
      carbs: derived.carbs,
      fat: derived.fat,
      items: derived.items.slice(0, 500),
      prep: effectivePrep.slice(0, 300),
    };

    return {
      option: resolved,
      edit,
      isEdited: true,
      removedItems: Array.isArray(edit.removedItems) ? edit.removedItems : [],
      addedItems: Array.isArray(edit.addedItems) ? edit.addedItems : [],
      ingredients: derived.recomputedIngredients,
      showPrep: effectivePrep.length > 0,
    };
  }

  // Legacy edit fallback (no structured ingredients saved yet)
  const removedItems = Array.isArray(edit.removedItems)
    ? edit.removedItems.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : [];
  const addedItems = Array.isArray(edit.addedItems)
    ? edit.addedItems.filter(
        (a): a is AddedMealIngredient =>
          Boolean(a) && typeof a.text === 'string' && a.text.trim().length > 0
      )
    : [];

  const activeItemsList = splitMealItems(edit.items);
  const hasIngredientChanges = removedItems.length > 0 || addedItems.length > 0;

  const computedName =
    edit.customName && edit.name.trim()
      ? edit.name.trim()
      : hasIngredientChanges
      ? edit.name.trim() && edit.name.trim() !== baseOption.name.trim()
        ? edit.name.trim()
        : generateTitleFromIngredients(activeItemsList, baseOption.name)
      : edit.name.trim() || baseOption.name;

  const hasCustomPrep =
    Boolean(edit.customPrep) &&
    edit.prep.trim().length > 0 &&
    edit.prep.trim() !== baseOption.prep.trim();
  const effectivePrep =
    removedItems.length > 0
      ? hasCustomPrep
        ? edit.prep.trim()
        : ''
      : edit.prep.trim();

  const parsedLegacy = buildStructuredIngredientsForEditor(baseOption, edit, customFoods);
  const derivedLegacy = computeMealMacrosFromIngredients(parsedLegacy, baseOption.name);

  const resolved: MealOption & { carbs: number; fat: number } = {
    name: computedName.slice(0, 140),
    kcal: Math.max(0, Math.min(5000, Math.round(Number(edit.kcal) || 0))),
    prot: Math.max(0, Math.min(400, Math.round(Number(edit.prot) || 0))),
    carbs:
      edit.carbs !== undefined
        ? Math.max(0, Math.min(800, Math.round(Number(edit.carbs) || 0)))
        : derivedLegacy.carbs,
    fat:
      edit.fat !== undefined
        ? Math.max(0, Math.min(400, Math.round(Number(edit.fat) || 0)))
        : derivedLegacy.fat,
    items: edit.items.trim().slice(0, 500),
    prep: effectivePrep.slice(0, 300),
  };

  return {
    option: resolved,
    edit,
    isEdited: hasIngredientChanges || isMealOptionModified(resolved, baseOption),
    removedItems,
    addedItems,
    ingredients: parsedLegacy,
    showPrep: effectivePrep.length > 0,
  };
}

/**
 * Sanitizes a single StructuredMealIngredient and recomputes its macros deterministically.
 */
export function sanitizeStructuredIngredient(raw: unknown, idx = 0): StructuredMealIngredient | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 100) : '';
  if (!name) return null;

  const unit: IngredientUnit = obj.unit === 'ud' ? 'ud' : 'g';
  const qty = Math.max(0, Math.min(3000, round1(Number(obj.qty) || 0)));
  const gramsPerUnit =
    obj.gramsPerUnit !== undefined && Number(obj.gramsPerUnit) > 0
      ? Math.max(1, Math.min(2000, Math.round(Number(obj.gramsPerUnit))))
      : undefined;
  const kcalPer100g = Math.max(0, Math.min(1200, round1(Number(obj.kcalPer100g) || 0)));
  const protPer100g = Math.max(0, Math.min(100, round1(Number(obj.protPer100g) || 0)));
  const carbsPer100g = Math.max(0, Math.min(100, round1(Number(obj.carbsPer100g) || 0)));
  const fatPer100g = Math.max(0, Math.min(100, round1(Number(obj.fatPer100g) || 0)));

  const clean: StructuredMealIngredient = {
    id:
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim().slice(0, 64)
        : `ing_${idx}`,
    ...(typeof obj.foodId === 'string' && obj.foodId.trim()
      ? { foodId: obj.foodId.trim().slice(0, 64) }
      : {}),
    name,
    qty,
    unit,
    ...(gramsPerUnit !== undefined ? { gramsPerUnit } : {}),
    ...(typeof obj.unitLabel === 'string' && obj.unitLabel.trim()
      ? { unitLabel: obj.unitLabel.trim().slice(0, 32) }
      : {}),
    kcalPer100g,
    protPer100g,
    carbsPer100g,
    fatPer100g,
    kcal: 0,
    prot: 0,
    carbs: 0,
    fat: 0,
    ...(obj.isEstimated ? { isEstimated: true } : {}),
  };

  return withRecomputedLineMacros(clean);
}

/**
 * Sanitizes a user-created CustomFoodItem for Firestore and localStorage.
 */
export function sanitizeCustomFood(raw: unknown): CustomFoodItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 100) : '';
  if (!name) return null;
  const id =
    typeof obj.id === 'string' && obj.id.trim()
      ? obj.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)
      : `cf_${Date.now()}`;
  const defaultUnit: IngredientUnit = obj.defaultUnit === 'ud' ? 'ud' : 'g';
  const gramsPerUnit =
    obj.gramsPerUnit !== undefined && Number(obj.gramsPerUnit) > 0
      ? Math.max(1, Math.min(2000, Math.round(Number(obj.gramsPerUnit))))
      : undefined;

  return {
    id,
    name,
    kcalPer100g: Math.max(0, Math.min(1200, round1(Number(obj.kcalPer100g) || 0))),
    protPer100g: Math.max(0, Math.min(100, round1(Number(obj.protPer100g) || 0))),
    carbsPer100g: Math.max(0, Math.min(100, round1(Number(obj.carbsPer100g) || 0))),
    fatPer100g: Math.max(0, Math.min(100, round1(Number(obj.fatPer100g) || 0))),
    defaultUnit,
    ...(gramsPerUnit !== undefined ? { gramsPerUnit } : {}),
    ...(typeof obj.unitLabel === 'string' && obj.unitLabel.trim()
      ? { unitLabel: obj.unitLabel.trim().slice(0, 32) }
      : {}),
  };
}

export function sanitizeCustomFoodsList(raw: unknown): CustomFoodItem[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomFoodItem[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, 80)) {
    const clean = sanitizeCustomFood(item);
    if (clean && !seen.has(clean.id)) {
      seen.add(clean.id);
      out.push(clean);
    }
  }
  return out;
}

/**
 * Sanitizes a SavedMealTemplate and recalculates its totals from ingredients.
 */
export function sanitizeSavedMeal(raw: unknown): SavedMealTemplate | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 140) : '';
  const rawIngs = Array.isArray(obj.ingredients) ? obj.ingredients : [];
  const ingredients = rawIngs
    .slice(0, 30)
    .map((it, idx) => sanitizeStructuredIngredient(it, idx))
    .filter((it): it is StructuredMealIngredient => Boolean(it));
  if (!name || ingredients.length === 0) return null;

  const computed = computeMealMacrosFromIngredients(ingredients, name);
  const id =
    typeof obj.id === 'string' && obj.id.trim()
      ? obj.id.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)
      : `sm_${Date.now()}`;

  return {
    id,
    name,
    ingredients: computed.recomputedIngredients,
    kcal: computed.kcal,
    prot: computed.prot,
    carbs: computed.carbs,
    fat: computed.fat,
    ...(typeof obj.prep === 'string' && obj.prep.trim()
      ? { prep: obj.prep.trim().slice(0, 300) }
      : {}),
    createdAt:
      typeof obj.createdAt === 'string' && obj.createdAt.trim()
        ? obj.createdAt.trim().slice(0, 32)
        : new Date().toISOString().slice(0, 10),
  };
}

export function sanitizeSavedMealsList(raw: unknown): SavedMealTemplate[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedMealTemplate[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, 40)) {
    const clean = sanitizeSavedMeal(item);
    if (clean && !seen.has(clean.id)) {
      seen.add(clean.id);
      out.push(clean);
    }
  }
  return out;
}

/**
 * Sanitizes a single MealOptionEdit for safe storage in localStorage and Firestore.
 * Whenever structured `ingredients` are present, recomputes kcal/prot/carbs/fat from them.
 */
export function sanitizeMealOptionEdit(raw: unknown): MealOptionEdit | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 140) : '';
  const items = typeof obj.items === 'string' ? obj.items.trim().slice(0, 500) : '';
  const prep = typeof obj.prep === 'string' ? obj.prep.trim().slice(0, 300) : '';

  const rawIngredients = Array.isArray(obj.ingredients) ? obj.ingredients : [];
  const ingredients = rawIngredients
    .slice(0, 30)
    .map((it, idx) => sanitizeStructuredIngredient(it, idx))
    .filter((it): it is StructuredMealIngredient => Boolean(it));

  const removedItems = Array.isArray(obj.removedItems)
    ? obj.removedItems
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim().slice(0, 120))
        .slice(0, 20)
    : [];

  const addedItems: AddedMealIngredient[] = Array.isArray(obj.addedItems)
    ? obj.addedItems
        .filter(
          (a): a is Record<string, unknown> =>
            Boolean(a) && typeof a === 'object' && typeof (a as Record<string, unknown>).text === 'string'
        )
        .map((a) => ({
          text: String(a.text).trim().slice(0, 120),
          kcal: Math.max(0, Math.min(3000, Math.round(Number(a.kcal) || 0))),
          prot: Math.max(0, Math.min(300, Math.round(Number(a.prot) || 0))),
          ...(a.carbs !== undefined
            ? { carbs: Math.max(0, Math.min(500, Math.round(Number(a.carbs) || 0))) }
            : {}),
          ...(a.fat !== undefined
            ? { fat: Math.max(0, Math.min(300, Math.round(Number(a.fat) || 0))) }
            : {}),
        }))
        .filter((a) => a.text.length > 0)
        .slice(0, 15)
    : [];

  if (ingredients.length > 0) {
    const derived = computeMealMacrosFromIngredients(ingredients, name || 'Comida editada');
    const dateIso =
      typeof obj.dateIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.dateIso.trim())
        ? obj.dateIso.trim()
        : undefined;
    return {
      name: (obj.customName && name ? name : derived.autoTitle).slice(0, 140),
      customName: Boolean(obj.customName),
      kcal: derived.kcal,
      prot: derived.prot,
      carbs: derived.carbs,
      fat: derived.fat,
      items: derived.items.slice(0, 500),
      prep,
      customPrep: Boolean(obj.customPrep),
      removedItems,
      addedItems,
      ingredients: derived.recomputedIngredients,
      ...(dateIso ? { dateIso } : {}),
    };
  }

  const kcal = Math.max(0, Math.min(5000, Math.round(Number(obj.kcal) || 0)));
  const prot = Math.max(0, Math.min(400, Math.round(Number(obj.prot) || 0)));

  if (!name && !items && removedItems.length === 0 && addedItems.length === 0) {
    return null;
  }

  const dateIso =
    typeof obj.dateIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(obj.dateIso.trim())
      ? obj.dateIso.trim()
      : undefined;

  return {
    name: name || generateTitleFromIngredients(splitMealItems(items), 'Comida editada'),
    customName: Boolean(obj.customName),
    kcal,
    prot,
    ...(obj.carbs !== undefined
      ? { carbs: Math.max(0, Math.min(800, Math.round(Number(obj.carbs) || 0))) }
      : {}),
    ...(obj.fat !== undefined
      ? { fat: Math.max(0, Math.min(400, Math.round(Number(obj.fat) || 0))) }
      : {}),
    items,
    prep,
    customPrep: Boolean(obj.customPrep),
    removedItems,
    addedItems,
    ...(dateIso ? { dateIso } : {}),
  };
}

/**
 * Sanitizes the mealEdits map (max 120 entries across dates/slots).
 */
export function sanitizeMealEditsMap(
  raw: Record<string, MealOptionEdit> | undefined | null
): Record<string, MealOptionEdit> {
  const out: Record<string, MealOptionEdit> = {};
  if (!raw || typeof raw !== 'object') return out;
  const entries = Object.entries(raw);
  // Keep the most recent 120 entries (preserving newest date-scoped edits)
  const bounded = entries.length > 120 ? entries.slice(-120) : entries;
  for (const [k, v] of bounded) {
    const cleanKey = String(k || '').trim().slice(0, 48);
    if (!cleanKey) continue;
    const cleanVal = sanitizeMealOptionEdit(v);
    if (cleanVal) {
      out[cleanKey] = cleanVal;
    }
  }
  return out;
}

/**
 * Immutably updates one specific meal option inside the 7-day weekly menu.
 */
export function updateMealOptionInMenu(
  menu: NutritionDayPlan[],
  dayId: NutritionDayId,
  mealKey: MealKey,
  variantIdx: number,
  nextOption: MealOption
): NutritionDayPlan[] {
  const sanitized: MealOption = {
    name: nextOption.name.trim().slice(0, 140) || 'Comida editada',
    kcal: Math.max(0, Math.min(5000, Math.round(Number(nextOption.kcal) || 0))),
    prot: Math.max(0, Math.min(400, Math.round(Number(nextOption.prot) || 0))),
    items: nextOption.items.trim().slice(0, 500),
    prep: nextOption.prep.trim().slice(0, 300),
  };

  return menu.map((day) => {
    if (day.id !== dayId) return day;
    return {
      ...day,
      meals: day.meals.map((slot) => {
        if (slot.key !== mealKey) return slot;
        const safeIdx = Math.max(0, Math.min(slot.options.length - 1, variantIdx));
        return {
          ...slot,
          options: slot.options.map((opt, idx) => (idx === safeIdx ? sanitized : opt)),
        };
      }),
    };
  });
}

/**
 * Immutably restores one specific meal option back to its default version from baseMenu.
 */
export function restoreMealOptionInMenu(
  currentMenu: NutritionDayPlan[],
  defaultMenu: NutritionDayPlan[],
  dayId: NutritionDayId,
  mealKey: MealKey,
  variantIdx: number
): NutritionDayPlan[] {
  const defaultDay = defaultMenu.find((d) => d.id === dayId);
  const defaultSlot = defaultDay?.meals.find((m) => m.key === mealKey);
  const defaultOpt = defaultSlot?.options[variantIdx] || defaultSlot?.options[0];
  if (!defaultOpt) return currentMenu;
  return updateMealOptionInMenu(currentMenu, dayId, mealKey, variantIdx, defaultOpt);
}

/**
 * Checks whether a meal option differs from the default template option.
 */
export function isMealOptionModified(
  currentOpt: MealOption,
  defaultOpt?: MealOption
): boolean {
  if (!defaultOpt) return false;
  return (
    currentOpt.name.trim() !== defaultOpt.name.trim() ||
    currentOpt.items.trim() !== defaultOpt.items.trim() ||
    currentOpt.prep.trim() !== defaultOpt.prep.trim() ||
    Math.round(currentOpt.kcal) !== Math.round(defaultOpt.kcal) ||
    Math.round(currentOpt.prot) !== Math.round(defaultOpt.prot)
  );
}

export { FOOD_CATALOG };
