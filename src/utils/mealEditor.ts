import type {
  AddedMealIngredient,
  MealKey,
  MealOption,
  MealOptionEdit,
  NutritionDayId,
  NutritionDayPlan,
} from '../types/nutrition';

export interface EditableMealIngredient {
  id: string;
  text: string;
  included: boolean;
  estKcal: number;
  estProt: number;
  isAdded?: boolean;
}

/**
 * Canonical storage key for a specific meal option edit (synced across localStorage and Firestore).
 */
export function getMealEditKey(
  dayId: NutritionDayId,
  mealKey: MealKey,
  variantIdx: number
): string {
  return `${dayId}_${mealKey}_${Math.max(0, Math.round(variantIdx || 0))}`;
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
 * Converts a verbose ingredient line (e.g. "1 rebanada pan integral casero (50 g)")
 * into a concise, natural Spanish label for a meal card title.
 */
export function formatIngredientTitleChip(raw: string): string {
  let s = (raw || '').trim().replace(/\.+$/, '');
  if (!s) return '';

  // Remove parenthetical weights/prep notes like "(50 g)" or "(Air Fryer/plancha)"
  s = s.replace(/\s*\([^)]*\)/g, '').trim();
  // Remove minor trailing modifiers common in menu items
  s = s.replace(/\s+y\s+poca\s+panela$/i, '').trim();
  s = s.replace(/\s+sin\s+pepitas$/i, '').trim();
  s = s.replace(/\s+al\s+microondas$/i, '').trim();
  s = s.replace(/\s+a\s+la\s+plancha$/i, '').trim();
  s = s.replace(/\s+congelado(?:\s+salteado)?$/i, '').trim();
  s = s.replace(/\s+en\s+bastones$/i, '').trim();

  // Strip leading unit quantities when they make titles overly clunky
  s = s
    .replace(/^(?:1\s+)?rebanada\s+(?:de\s+)?/i, '')
    .replace(/^\d+(?:[.,]\d+)?\s*(?:g|gr|ml)\s+(?:de\s+)?/i, '')
    .replace(/^1\s+(?:cdta|cda|cucharada|cucharadita)\s+(?:de\s+)?/i, '')
    .replace(/^1\s+(?:cubito|puñado|taza|vaso|lata)\s+(?:de\s+)?/i, '')
    .replace(/^2\s+cubitos\s+(?:de\s+)?/i, '')
    .replace(/^(?:1|½|1\/2|¼|1\/4)\s+(?=[a-záéíóúñü])/i, '')
    .trim();

  if (!s) return raw.trim().replace(/\.+$/, '');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Auto-generates a clean, readable card title exclusively from active ingredients
 * (checked base ingredients + added ingredients). Never mentions removed foods.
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

  // Deduplicate case-insensitively while preserving order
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

/**
 * Extracts a numeric multiplier from Spanish ingredient phrasing:
 * e.g. "2 cubitos queso de Burgos" -> 2, "½ aguacate" -> 0.5, "50 g pollo" -> 50 (with isGrams=true).
 */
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
  kcalPerUnit: number;
  protPerUnit: number;
  kcalPer100g?: number;
  protPer100g?: number;
}

const INGREDIENT_RULES: IngredientRule[] = [
  { pattern: /queso\s*(?:de\s*)?burgos|queso\s*fresco/, kcalPerUnit: 45, protPerUnit: 4, kcalPer100g: 175, protPer100g: 12 },
  { pattern: /mozzarella|queso\s*rallado|queso\s*light/, kcalPerUnit: 85, protPerUnit: 7, kcalPer100g: 250, protPer100g: 22 },
  { pattern: /aguacate/, kcalPerUnit: 240, protPerUnit: 3, kcalPer100g: 160, protPer100g: 2 },
  { pattern: /clara[s]?\s*de\s*huevo/, kcalPerUnit: 17, protPerUnit: 4, kcalPer100g: 52, protPer100g: 11 },
  { pattern: /huevo[s]?|tortilla/, kcalPerUnit: 78, protPerUnit: 6.5, kcalPer100g: 155, protPer100g: 13 },
  { pattern: /pan(?:es)?\s*crujiente|tostada|wasa|sesamo/, kcalPerUnit: 40, protPerUnit: 1.5, kcalPer100g: 360, protPer100g: 11 },
  { pattern: /pan\s*integral|rebanada\s*pan|pan\s*casero/, kcalPerUnit: 125, protPerUnit: 5, kcalPer100g: 250, protPer100g: 9 },
  { pattern: /cafe\s*con\s*leche/, kcalPerUnit: 75, protPerUnit: 4, kcalPer100g: 42, protPer100g: 3 },
  { pattern: /crema\s*(?:de\s*)?cacahuete|mantequilla\s*(?:de\s*)?cacahuete/, kcalPerUnit: 72, protPerUnit: 3, kcalPer100g: 590, protPer100g: 25 },
  { pattern: /nueces|almendras|frutos\s*secos/, kcalPerUnit: 80, protPerUnit: 2, kcalPer100g: 650, protPer100g: 15 },
  { pattern: /aove|aceite\s*de\s*oliva/, kcalPerUnit: 45, protPerUnit: 0, kcalPer100g: 884, protPer100g: 0 },
  { pattern: /yogur\s*(?:proteico|griego\s*light|skyr)/, kcalPerUnit: 90, protPerUnit: 12, kcalPer100g: 65, protPer100g: 10 },
  { pattern: /yogur/, kcalPerUnit: 75, protPerUnit: 5, kcalPer100g: 62, protPer100g: 4 },
  { pattern: /pechuga\s*(?:de\s*)?pollo|pollo\s*95|pollo\s*ahumado|pavo/, kcalPerUnit: 165, protPerUnit: 30, kcalPer100g: 115, protPer100g: 23 },
  { pattern: /contramuslo/, kcalPerUnit: 210, protPerUnit: 26, kcalPer100g: 150, protPer100g: 19 },
  { pattern: /lomo\s*(?:de\s*)?cerdo/, kcalPerUnit: 210, protPerUnit: 32, kcalPer100g: 145, protPer100g: 22 },
  { pattern: /carne\s*picada|ternera|vacuno|hamburguesa/, kcalPerUnit: 220, protPerUnit: 28, kcalPer100g: 175, protPer100g: 21 },
  { pattern: /salmon/, kcalPerUnit: 260, protPerUnit: 28, kcalPer100g: 205, protPer100g: 20 },
  { pattern: /merluza|bacalao|pescado\s*blanco/, kcalPerUnit: 130, protPerUnit: 26, kcalPer100g: 85, protPer100g: 17 },
  { pattern: /atun/, kcalPerUnit: 95, protPerUnit: 21, kcalPer100g: 115, protPer100g: 25 },
  { pattern: /jamon\s*serrano|jamon\s*iberico|jamon\s*york/, kcalPerUnit: 70, protPerUnit: 9, kcalPer100g: 160, protPer100g: 24 },
  { pattern: /boniato|patata/, kcalPerUnit: 170, protPerUnit: 3, kcalPer100g: 86, protPer100g: 1.6 },
  { pattern: /arroz|pasta|cuscus|quinoa/, kcalPerUnit: 180, protPerUnit: 4, kcalPer100g: 130, protPer100g: 3 },
  { pattern: /avena/, kcalPerUnit: 150, protPerUnit: 5, kcalPer100g: 375, protPer100g: 13 },
  { pattern: /kiwi/, kcalPerUnit: 45, protPerUnit: 1, kcalPer100g: 61, protPer100g: 1.1 },
  { pattern: /platano|banana/, kcalPerUnit: 95, protPerUnit: 1, kcalPer100g: 89, protPer100g: 1.1 },
  { pattern: /pera|manzana|naranja|mandarina|fresa|arandanos/, kcalPerUnit: 75, protPerUnit: 1, kcalPer100g: 55, protPer100g: 0.5 },
  { pattern: /uvas/, kcalPerUnit: 85, protPerUnit: 1, kcalPer100g: 69, protPer100g: 0.7 },
  { pattern: /pisto|espinacas|canonigos|tomate|zanahoria|ensalada|brocoli|calabacin|verdura/, kcalPerUnit: 45, protPerUnit: 2, kcalPer100g: 35, protPer100g: 1.8 },
  { pattern: /proteina\s*whey|batido\s*proteina|scoop/, kcalPerUnit: 120, protPerUnit: 24, kcalPer100g: 390, protPer100g: 80 },
];

/**
 * Estimates kcal & protein for a single Spanish meal ingredient string so toggling
 * or adding items calculates consistent per-ingredient macros.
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
 * Builds the interactive ingredient checklist for a MealOption.
 * When `existingEdit` is supplied, preserves all original base ingredients (marking
 * previously removed items as unchecked) AND appends any previously added items.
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

/**
 * Recomputes a meal's items, dynamic title, and exact macros from its ingredient checklist.
 *
 * - If no base ingredients were removed and no new ingredients were added, preserves
 *   the original `baseKcal` and `baseProt`.
 * - As soon as any ingredient is removed or added, calculates `kcal` and `prot` as the
 *   EXACT sum of all active ingredients (checked base items + checked added items) so
 *   there is zero rounding drift vs subtraction from the base total.
 */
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
  option: MealOption;
  edit?: MealOptionEdit;
  isEdited: boolean;
  removedItems: string[];
  addedItems: AddedMealIngredient[];
  showPrep: boolean;
}

/**
 * Resolves the effective MealOption to render on a card and use for macro totals,
 * overlaying any saved MealOptionEdit cleanly on top of the base option.
 */
export function resolveEffectiveMealOption(
  baseOption: MealOption,
  edit?: MealOptionEdit
): ResolvedMealOptionView {
  if (!edit) {
    return {
      option: baseOption,
      edit: undefined,
      isEdited: false,
      removedItems: [],
      addedItems: [],
      showPrep: Boolean(baseOption.prep && baseOption.prep.trim().length > 0),
    };
  }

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

  // Never fall back to the stale original title if ingredients changed
  const computedName =
    edit.customName && edit.name.trim()
      ? edit.name.trim()
      : hasIngredientChanges
      ? edit.name.trim() && edit.name.trim() !== baseOption.name.trim()
        ? edit.name.trim()
        : generateTitleFromIngredients(activeItemsList, baseOption.name)
      : edit.name.trim() || baseOption.name;

  // Hide the fixed base preparation note whenever any base ingredient was removed,
  // unless the user explicitly wrote a custom preparation note.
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

  const resolved: MealOption = {
    name: computedName.slice(0, 140),
    kcal: Math.max(0, Math.min(5000, Math.round(Number(edit.kcal) || 0))),
    prot: Math.max(0, Math.min(400, Math.round(Number(edit.prot) || 0))),
    items: edit.items.trim().slice(0, 500),
    prep: effectivePrep.slice(0, 300),
  };

  return {
    option: resolved,
    edit,
    isEdited: hasIngredientChanges || isMealOptionModified(resolved, baseOption),
    removedItems,
    addedItems,
    showPrep: effectivePrep.length > 0,
  };
}

/**
 * Sanitizes a single MealOptionEdit for safe storage in localStorage and Firestore.
 */
export function sanitizeMealOptionEdit(raw: unknown): MealOptionEdit | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 140) : '';
  const items = typeof obj.items === 'string' ? obj.items.trim().slice(0, 500) : '';
  const prep = typeof obj.prep === 'string' ? obj.prep.trim().slice(0, 300) : '';
  const kcal = Math.max(0, Math.min(5000, Math.round(Number(obj.kcal) || 0)));
  const prot = Math.max(0, Math.min(400, Math.round(Number(obj.prot) || 0)));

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
        }))
        .filter((a) => a.text.length > 0)
        .slice(0, 15)
    : [];

  if (!name && !items && removedItems.length === 0 && addedItems.length === 0) {
    return null;
  }

  return {
    name: name || generateTitleFromIngredients(splitMealItems(items), 'Comida editada'),
    customName: Boolean(obj.customName),
    kcal,
    prot,
    items,
    prep,
    customPrep: Boolean(obj.customPrep),
    removedItems,
    addedItems,
  };
}

/**
 * Sanitizes the mealEdits map (max 84 entries: 7 days × 4 meals × 3 options).
 */
export function sanitizeMealEditsMap(
  raw: Record<string, MealOptionEdit> | undefined | null
): Record<string, MealOptionEdit> {
  const out: Record<string, MealOptionEdit> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw).slice(0, 84)) {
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
