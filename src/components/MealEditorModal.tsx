import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Bookmark,
  BookmarkPlus,
  Copy,
  Info,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  FOOD_CATEGORY_LABELS,
  searchFoodCatalog,
  type FoodCatalogItem,
  type FoodCategory,
} from '../data/foodCatalog';
import type {
  CustomFoodItem,
  IngredientUnit,
  MealKey,
  MealOption,
  MealOptionEdit,
  NutritionDayId,
  NutritionDayPlan,
  NutritionStateData,
  SavedMealTemplate,
  StructuredMealIngredient,
} from '../types/nutrition';
import {
  buildStructuredIngredientsForEditor,
  computeBaseOptionMacros,
  computeMealMacrosFromIngredients,
  createStructuredIngredientFromCatalog,
  resolveEffectiveMealOption,
  resolveMealEditForDate,
  withRecomputedLineMacros,
  type MacroTotals,
} from '../utils/mealEditor';
import type { DayNutritionTotals } from '../utils/nutritionMath';

interface MealEditorModalProps {
  dayId: NutritionDayId;
  dayLabel: string;
  dateIso: string;
  dateShort: string;
  mealKey: MealKey;
  mealTitle: string;
  optionIndex: number;
  baseOption: MealOption;
  existingEdit?: MealOptionEdit;
  canRestoreDefault: boolean;
  customFoods: CustomFoodItem[];
  savedMeals: SavedMealTemplate[];
  weeklyMenu: NutritionDayPlan[];
  nutritionState: NutritionStateData;
  dayTotalsBeforeEdit: DayNutritionTotals;
  isMealCompleted: boolean;
  currentEffectiveMacros: MacroTotals;
  onAddCustomFood: (food: Omit<CustomFoodItem, 'id'>) => CustomFoodItem | null;
  onDeleteCustomFood: (foodId: string) => void;
  onSaveMealTemplate: (
    template: Omit<SavedMealTemplate, 'id' | 'createdAt'>
  ) => SavedMealTemplate | null;
  onDeleteMealTemplate: (templateId: string) => void;
  onSave: (updated: MealOptionEdit) => void;
  onRestoreDefault: () => void;
  onClose: () => void;
}

type ActiveToolPanel = 'none' | 'picker' | 'customFood' | 'replaceMeal';
type ReplaceTab = 'saved' | 'copyDay';

function formatMacroNum(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', ',');
}

function formatDelta(diff: number, suffix: string): string {
  const rounded = Math.round(diff);
  if (rounded === 0) return `0${suffix}`;
  return `${rounded > 0 ? '+' : ''}${rounded}${suffix}`;
}

export const MealEditorModal: React.FC<MealEditorModalProps> = ({
  dayId,
  dayLabel,
  dateIso,
  dateShort,
  mealTitle,
  optionIndex,
  baseOption,
  existingEdit,
  canRestoreDefault,
  customFoods,
  savedMeals,
  weeklyMenu,
  nutritionState,
  dayTotalsBeforeEdit,
  isMealCompleted,
  currentEffectiveMacros,
  onAddCustomFood,
  onDeleteCustomFood,
  onSaveMealTemplate,
  onDeleteMealTemplate,
  onSave,
  onRestoreDefault,
  onClose,
}) => {
  const baseMacros = useMemo(
    () => computeBaseOptionMacros(baseOption, customFoods),
    [baseOption, customFoods]
  );

  const [ingredients, setIngredients] = useState<StructuredMealIngredient[]>(() =>
    buildStructuredIngredientsForEditor(baseOption, existingEdit, customFoods)
  );
  const [manualNameOverride, setManualNameOverride] = useState<boolean>(
    Boolean(existingEdit?.customName)
  );
  const [name, setName] = useState<string>(() =>
    existingEdit?.customName && existingEdit.name.trim()
      ? existingEdit.name
      : existingEdit?.name || baseOption.name
  );
  const [manualPrepOverride, setManualPrepOverride] = useState<boolean>(
    Boolean(existingEdit?.customPrep)
  );
  const [prep, setPrep] = useState<string>(() =>
    existingEdit?.customPrep ? existingEdit.prep : existingEdit ? '' : baseOption.prep
  );

  // Interactive panels
  const [activePanel, setActivePanel] = useState<ActiveToolPanel>('none');
  const [replacingRowId, setReplacingRowId] = useState<string | null>(null);
  const [foodQuery, setFoodQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<FoodCategory | 'todos'>('todos');
  const [replaceTab, setReplaceTab] = useState<ReplaceTab>('saved');
  const [copyDayId, setCopyDayId] = useState<NutritionDayId>(() => {
    const other = weeklyMenu.find((d) => d.id !== dayId);
    return other ? other.id : dayId;
  });
  const [saveDishName, setSaveDishName] = useState('');
  const [panelFeedback, setPanelFeedback] = useState<string | null>(null);

  // Custom food creator state
  const [cfName, setCfName] = useState('');
  const [cfKcal, setCfKcal] = useState('');
  const [cfProt, setCfProt] = useState('');
  const [cfCarbs, setCfCarbs] = useState('');
  const [cfFat, setCfFat] = useState('');
  const [cfUnit, setCfUnit] = useState<IngredientUnit>('g');
  const [cfGramsPerUnit, setCfGramsPerUnit] = useState('100');
  const [cfUnitLabel, setCfUnitLabel] = useState('ud');
  const [cfError, setCfError] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Close with Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (activePanel === 'picker') {
      window.setTimeout(() => searchInputRef.current?.focus(), 40);
    }
  }, [activePanel, replacingRowId]);

  // SINGLE SOURCE OF TRUTH: always derived live from current structured ingredients
  const liveMeal = useMemo(
    () => computeMealMacrosFromIngredients(ingredients, baseOption.name),
    [ingredients, baseOption.name]
  );

  // Keep auto-title synced when user didn't manually type a custom name
  useEffect(() => {
    if (!manualNameOverride) {
      setName(liveMeal.autoTitle);
    }
  }, [liveMeal.autoTitle, manualNameOverride]);

  const deltaKcal = liveMeal.kcal - baseMacros.kcal;
  const deltaProt = liveMeal.prot - baseMacros.prot;
  const deltaCarbs = liveMeal.carbs - baseMacros.carbs;
  const deltaFat = liveMeal.fat - baseMacros.fat;

  // Live impact on the selected day's totals
  const diffFromCurrentKcal = liveMeal.kcal - currentEffectiveMacros.kcal;
  const diffFromCurrentProt = liveMeal.prot - currentEffectiveMacros.prot;
  const diffFromCurrentCarbs = liveMeal.carbs - currentEffectiveMacros.carbs;
  const diffFromCurrentFat = liveMeal.fat - currentEffectiveMacros.fat;

  const projectedPlannedKcal = Math.max(0, dayTotalsBeforeEdit.plannedKcal + diffFromCurrentKcal);
  const projectedPlannedProt = Math.max(0, dayTotalsBeforeEdit.plannedProt + diffFromCurrentProt);
  const projectedPlannedCarbs = Math.max(0, dayTotalsBeforeEdit.plannedCarbs + diffFromCurrentCarbs);
  const projectedPlannedFat = Math.max(0, dayTotalsBeforeEdit.plannedFat + diffFromCurrentFat);

  const projectedEatenKcal = isMealCompleted
    ? Math.max(0, dayTotalsBeforeEdit.eatenKcal + diffFromCurrentKcal)
    : dayTotalsBeforeEdit.eatenKcal;
  const projectedEatenProt = isMealCompleted
    ? Math.max(0, dayTotalsBeforeEdit.eatenProt + diffFromCurrentProt)
    : dayTotalsBeforeEdit.eatenProt;
  const projectedEatenCarbs = isMealCompleted
    ? Math.max(0, dayTotalsBeforeEdit.eatenCarbs + diffFromCurrentCarbs)
    : dayTotalsBeforeEdit.eatenCarbs;
  const projectedEatenFat = isMealCompleted
    ? Math.max(0, dayTotalsBeforeEdit.eatenFat + diffFromCurrentFat)
    : dayTotalsBeforeEdit.eatenFat;

  const searchResults = useMemo(
    () => searchFoodCatalog(foodQuery, customFoods, categoryFilter),
    [foodQuery, customFoods, categoryFilter]
  );

  const replacingRow = useMemo(
    () => (replacingRowId ? ingredients.find((i) => i.id === replacingRowId) || null : null),
    [replacingRowId, ingredients]
  );

  const handleQtyChange = (rowId: string, nextQty: number) => {
    const safeQty = Number.isFinite(nextQty) ? Math.max(0, Math.min(3000, nextQty)) : 0;
    setIngredients((prev) =>
      prev.map((ing) =>
        ing.id === rowId ? withRecomputedLineMacros({ ...ing, qty: safeQty }) : ing
      )
    );
  };

  const handleStepQty = (rowId: string, direction: 1 | -1) => {
    setIngredients((prev) =>
      prev.map((ing) => {
        if (ing.id !== rowId) return ing;
        const step = ing.unit === 'ud' ? (ing.qty < 2 ? 0.5 : 1) : ing.qty <= 30 ? 5 : 10;
        const next = Math.max(0, Math.round((ing.qty + direction * step) * 10) / 10);
        return withRecomputedLineMacros({ ...ing, qty: next });
      })
    );
  };

  const handleToggleUnit = (rowId: string) => {
    setIngredients((prev) =>
      prev.map((ing) => {
        if (ing.id !== rowId || !ing.gramsPerUnit) return ing;
        if (ing.unit === 'ud') {
          const grams = Math.max(5, Math.round(ing.qty * ing.gramsPerUnit));
          return withRecomputedLineMacros({ ...ing, unit: 'g', qty: grams });
        }
        const units = Math.max(0.25, Math.round((ing.qty / ing.gramsPerUnit) * 4) / 4);
        return withRecomputedLineMacros({ ...ing, unit: 'ud', qty: units });
      })
    );
  };

  const handleRemoveIngredient = (rowId: string) => {
    setIngredients((prev) => prev.filter((ing) => ing.id !== rowId));
    if (replacingRowId === rowId) {
      setReplacingRowId(null);
    }
  };

  const handleSelectCatalogFood = (food: FoodCatalogItem) => {
    if (replacingRowId) {
      const target = ingredients.find((i) => i.id === replacingRowId);
      // Preserve similar weight when both are in grams so swaps feel natural
      const preferredUnit =
        target && target.unit === 'g' && food.defaultUnit === 'g' ? 'g' : food.defaultUnit;
      const preferredQty =
        target && target.unit === 'g' && food.defaultUnit === 'g' && target.qty > 0
          ? target.qty
          : food.defaultQty;
      const replacement = createStructuredIngredientFromCatalog(food, {
        id: replacingRowId,
        unit: preferredUnit,
        qty: preferredQty,
      });
      setIngredients((prev) =>
        prev.map((ing) => (ing.id === replacingRowId ? replacement : ing))
      );
      setReplacingRowId(null);
      setActivePanel('none');
      setFoodQuery('');
      return;
    }

    const added = createStructuredIngredientFromCatalog(food);
    setIngredients((prev) => [...prev, added]);
    setFoodQuery('');
    setPanelFeedback(`Añadido: ${food.name}`);
    window.setTimeout(() => setPanelFeedback(null), 2200);
  };

  const handleCreateCustomFood = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = cfName.trim();
    if (!trimmedName) {
      setCfError('Escribe un nombre para el alimento.');
      return;
    }
    const kcal100 = Number(cfKcal);
    const prot100 = Number(cfProt);
    const carbs100 = Number(cfCarbs);
    const fat100 = Number(cfFat);
    if (
      !Number.isFinite(kcal100) ||
      kcal100 < 0 ||
      !Number.isFinite(prot100) ||
      prot100 < 0 ||
      !Number.isFinite(carbs100) ||
      carbs100 < 0 ||
      !Number.isFinite(fat100) ||
      fat100 < 0
    ) {
      setCfError('Introduce valores numéricos válidos (≥ 0) por cada 100 g.');
      return;
    }

    const gramsUnit =
      cfUnit === 'ud' ? Math.max(1, Math.round(Number(cfGramsPerUnit) || 100)) : undefined;

    const created = onAddCustomFood({
      name: trimmedName,
      kcalPer100g: kcal100,
      protPer100g: prot100,
      carbsPer100g: carbs100,
      fatPer100g: fat100,
      defaultUnit: cfUnit,
      ...(gramsUnit ? { gramsPerUnit: gramsUnit, unitLabel: cfUnitLabel.trim() || 'ud' } : {}),
    });

    if (!created) {
      setCfError('No se pudo guardar el alimento personalizado.');
      return;
    }

    const catalogItem: FoodCatalogItem = {
      id: created.id,
      name: created.name,
      category: 'personalizado',
      kcalPer100g: created.kcalPer100g,
      protPer100g: created.protPer100g,
      carbsPer100g: created.carbsPer100g,
      fatPer100g: created.fatPer100g,
      defaultUnit: created.defaultUnit,
      defaultQty: created.defaultUnit === 'ud' ? 1 : 100,
      gramsPerUnit: created.gramsPerUnit,
      unitLabel: created.unitLabel,
      isCustom: true,
    };

    handleSelectCatalogFood(catalogItem);
    setCfName('');
    setCfKcal('');
    setCfProt('');
    setCfCarbs('');
    setCfFat('');
    setCfError(null);
    setActivePanel('none');
  };

  const handleSaveCurrentAsTemplate = () => {
    if (ingredients.length === 0) return;
    const templateName = (saveDishName.trim() || name.trim() || liveMeal.autoTitle).slice(0, 140);
    const saved = onSaveMealTemplate({
      name: templateName,
      ingredients: liveMeal.recomputedIngredients,
      kcal: liveMeal.kcal,
      prot: liveMeal.prot,
      carbs: liveMeal.carbs,
      fat: liveMeal.fat,
      prep: prep.trim() || undefined,
    });
    if (saved) {
      setSaveDishName('');
      setPanelFeedback(`Plato guardado: "${saved.name}"`);
      window.setTimeout(() => setPanelFeedback(null), 2500);
    }
  };

  const handleApplySavedMeal = (tpl: SavedMealTemplate) => {
    const cloned = tpl.ingredients.map((ing, idx) =>
      withRecomputedLineMacros({
        ...ing,
        id: `tpl_${tpl.id}_${idx}_${Date.now()}`,
      })
    );
    setIngredients(cloned);
    setName(tpl.name);
    setManualNameOverride(true);
    if (tpl.prep) {
      setPrep(tpl.prep);
      setManualPrepOverride(true);
    }
    setActivePanel('none');
  };

  const handleCopyMealFromDay = (
    sourceDayId: NutritionDayId,
    sourceMealKey: MealKey,
    sourceVariantIdx: number,
    sourceBaseOption: MealOption
  ) => {
    const sourceEdit = resolveMealEditForDate(
      nutritionState.mealEdits,
      sourceDayId,
      sourceMealKey,
      sourceVariantIdx
    );
    const resolved = resolveEffectiveMealOption(sourceBaseOption, sourceEdit, customFoods);
    const cloned = resolved.ingredients.map((ing, idx) =>
      withRecomputedLineMacros({
        ...ing,
        id: `copy_${sourceDayId}_${sourceMealKey}_${idx}_${Date.now()}`,
      })
    );
    setIngredients(cloned);
    setManualNameOverride(false);
    setName(resolved.option.name);
    setActivePanel('none');
  };

  const handleResetInsideModal = () => {
    if (canRestoreDefault) {
      onRestoreDefault();
      return;
    }
    setIngredients(buildStructuredIngredientsForEditor(baseOption, undefined, customFoods));
    setManualNameOverride(false);
    setManualPrepOverride(false);
    setName(baseOption.name);
    setPrep(baseOption.prep);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (ingredients.length === 0) return;

    const trimmedName = name.trim();
    const finalName =
      manualNameOverride && trimmedName ? trimmedName : liveMeal.autoTitle;
    const trimmedPrep = prep.trim();

    onSave({
      name: finalName.slice(0, 140),
      customName: manualNameOverride && trimmedName.length > 0,
      kcal: liveMeal.kcal,
      prot: liveMeal.prot,
      carbs: liveMeal.carbs,
      fat: liveMeal.fat,
      items: liveMeal.items || 'Sin ingredientes.',
      prep: trimmedPrep.slice(0, 300),
      customPrep:
        manualPrepOverride &&
        trimmedPrep.length > 0 &&
        trimmedPrep !== baseOption.prep.trim(),
      removedItems: [],
      addedItems: [],
      ingredients: liveMeal.recomputedIngredients,
      dateIso,
    });
  };

  const copySourceDay = weeklyMenu.find((d) => d.id === copyDayId) || weeklyMenu[0];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="meal-editor-title"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full max-w-2xl max-h-[94dvh] overflow-hidden rounded-t-2xl sm:rounded-2xl bg-[#111927] border border-[#223047] shadow-2xl flex flex-col">
        {/* Header */}
        <div className="shrink-0 bg-[#111927] border-b border-[#223047] px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-400">
              <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {mealTitle} · {dayLabel} ({dateShort}) · Opción {optionIndex + 1}
              </span>
            </div>
            <h2
              id="meal-editor-title"
              className="text-sm sm:text-base font-bold text-white truncate mt-0.5"
            >
              Editor por ingredientes · Recálculo real en vivo (0 €)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar editor de comida"
            className="w-10 h-10 rounded-xl bg-[#090e17] border border-[#223047] text-slate-300 hover:text-white inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sticky Live Macro Summary & Transparency Strip */}
        <div
          data-testid="live-meal-summary"
          className="shrink-0 bg-[#0b1322] border-b border-[#223047] px-4 sm:px-5 py-3 space-y-2"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {/* Macros de esta comida */}
            <div className="rounded-xl bg-[#111927] border border-emerald-400/35 px-3 py-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Macros de esta comida (en vivo)
              </div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 font-mono-num">
                <span className="text-base font-extrabold text-emerald-400">
                  {liveMeal.kcal} kcal
                </span>
                <span className="text-xs font-bold text-sky-400">{liveMeal.prot}g P</span>
                <span className="text-xs font-bold text-amber-300">{liveMeal.carbs}g HC</span>
                <span className="text-xs font-bold text-rose-300">{liveMeal.fat}g G</span>
              </div>
            </div>

            {/* Diferencia frente al menú original */}
            <div className="rounded-xl bg-[#111927] border border-[#223047] px-3 py-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Diferencia frente al menú original
              </div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono-num text-xs font-bold">
                <span
                  className={
                    deltaKcal === 0
                      ? 'text-slate-400'
                      : deltaKcal < 0
                      ? 'text-emerald-400'
                      : 'text-amber-300'
                  }
                >
                  {formatDelta(deltaKcal, ' kcal')}
                </span>
                <span className={deltaProt >= 0 ? 'text-sky-400' : 'text-amber-300'}>
                  {formatDelta(deltaProt, 'g P')}
                </span>
                <span className="text-slate-300">{formatDelta(deltaCarbs, 'g HC')}</span>
                <span className="text-slate-300">{formatDelta(deltaFat, 'g G')}</span>
              </div>
            </div>
          </div>

          {/* Impacto en los totales del día + aviso de transparencia */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-[11px]">
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono-num text-slate-300">
              <span className="font-sans font-semibold text-slate-400">
                {isMealCompleted ? 'Consumido' : 'Plan'} {dayLabel} ({dateShort}):
              </span>
              <span className="whitespace-nowrap">
                <span className="font-bold text-white">
                  {isMealCompleted ? projectedEatenKcal : projectedPlannedKcal}
                </span>
                <span className="text-slate-500">/{dayTotalsBeforeEdit.kcalTarget} kcal</span>
              </span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span className="font-bold text-sky-400 whitespace-nowrap">
                {isMealCompleted ? projectedEatenProt : projectedPlannedProt}g P
              </span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span className="text-amber-300 whitespace-nowrap">
                {isMealCompleted ? projectedEatenCarbs : projectedPlannedCarbs}g HC
              </span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span className="text-rose-300 whitespace-nowrap">
                {isMealCompleted ? projectedEatenFat : projectedPlannedFat}g G
              </span>
            </div>
            <div className="inline-flex items-center gap-1 text-[10px] text-slate-400 shrink-0">
              <Info className="w-3 h-3 text-emerald-400 shrink-0" aria-hidden="true" />
              <span>Solo aplica al {dateShort} (no cambia la plantilla base)</span>
            </div>
          </div>

          {liveMeal.estimatedCount > 0 && (
            <div className="rounded-lg bg-amber-500/10 border border-amber-400/35 px-2.5 py-1.5 flex items-center gap-2 text-[11px] text-amber-200">
              <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
              <span>
                {liveMeal.estimatedCount} ingrediente{liveMeal.estimatedCount === 1 ? '' : 's'} usa estimación local. Pulsa{' '}
                <strong>Sustituir</strong> para elegir su ficha exacta por 100 g.
              </span>
            </div>
          )}
        </div>

        {/* Form Body + Sticky Footer */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-3.5 space-y-3.5">
            {/* Toolbar: + Añadir ingrediente | + Alimento personalizado | Sustituir / Copiar plato */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => {
                  setReplacingRowId(null);
                  setActivePanel((p) => (p === 'picker' && !replacingRowId ? 'none' : 'picker'));
                }}
                className={`min-h-[36px] px-2.5 sm:px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer border ${
                  activePanel === 'picker' && !replacingRowId
                    ? 'bg-emerald-400 border-emerald-400 text-slate-950'
                    : 'bg-emerald-400/15 border-emerald-400/45 text-emerald-300 hover:bg-emerald-400 hover:text-slate-950'
                }`}
              >
                <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Añadir ingrediente
              </button>

              <button
                type="button"
                onClick={() => {
                  setReplacingRowId(null);
                  setActivePanel((p) => (p === 'customFood' ? 'none' : 'customFood'));
                }}
                className={`min-h-[36px] px-2.5 sm:px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer border ${
                  activePanel === 'customFood'
                    ? 'bg-sky-400 border-sky-400 text-slate-950 font-bold'
                    : 'bg-[#090e17] border-[#223047] text-sky-300 hover:border-sky-400/60'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Alimento personalizado
              </button>

              <button
                type="button"
                onClick={() => {
                  setReplacingRowId(null);
                  setActivePanel((p) => (p === 'replaceMeal' ? 'none' : 'replaceMeal'));
                }}
                className={`min-h-[36px] px-2.5 sm:px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer border ${
                  activePanel === 'replaceMeal'
                    ? 'bg-amber-400 border-amber-400 text-slate-950 font-bold'
                    : 'bg-[#090e17] border-[#223047] text-slate-200 hover:border-amber-400/60'
                }`}
              >
                <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Sustituir / Copiar plato
              </button>
            </div>

            {panelFeedback && (
              <div className="rounded-lg bg-emerald-500/15 border border-emerald-400/40 px-3 py-1.5 text-xs font-semibold text-emerald-300">
                {panelFeedback}
              </div>
            )}

            {/* PANEL A: Instant Local Food Picker (Add or Substitute Row) */}
            {activePanel === 'picker' && (
              <div className="rounded-xl bg-[#090e17] border border-emerald-400/40 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-white">
                    {replacingRow
                      ? `Sustituir "${replacingRow.name}" por:`
                      : 'Buscador nutricional local (valores reales / 100 g crudo o ud)'}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActivePanel('none');
                      setReplacingRowId(null);
                    }}
                    className="text-xs font-semibold text-slate-400 hover:text-white cursor-pointer"
                  >
                    Cerrar
                  </button>
                </div>

                <div className="relative">
                  <Search
                    className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <label htmlFor="food-catalog-search" className="sr-only">
                    Buscar alimento en la tabla nutricional local
                  </label>
                  <input
                    ref={searchInputRef}
                    id="food-catalog-search"
                    type="text"
                    value={foodQuery}
                    onChange={(e) => setFoodQuery(e.target.value)}
                    placeholder="Buscar alimento (pollo, salmón, arroz, boniato, avena, wasa, alpro, hummus...)"
                    className="w-full min-h-[40px] rounded-xl bg-[#111927] border border-[#223047] pl-9 pr-3 text-xs text-white placeholder:text-slate-500 outline-none focus:border-emerald-400"
                  />
                </div>

                {/* Category Filter */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {(
                    [
                      'todos',
                      ...(customFoods.length > 0 ? ['personalizado'] : []),
                      'proteinas',
                      'hidratos',
                      'verduras',
                      'frutas',
                      'lacteos',
                      'grasas',
                    ] as Array<FoodCategory | 'todos'>
                  ).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold whitespace-nowrap cursor-pointer border transition-colors ${
                        categoryFilter === cat
                          ? 'bg-emerald-400 border-emerald-400 text-slate-950 font-bold'
                          : 'bg-[#111927] border-[#223047] text-slate-300 hover:text-white'
                      }`}
                    >
                      {cat === 'todos' ? 'Todos' : FOOD_CATEGORY_LABELS[cat]}
                    </button>
                  ))}
                </div>

                {/* Results */}
                <div className="max-h-56 overflow-y-auto space-y-1.5 pr-0.5">
                  {searchResults.length === 0 ? (
                    <div className="rounded-lg bg-[#111927] border border-[#223047] p-3 text-center space-y-2">
                      <p className="text-xs text-slate-400">
                        No se encontró "{foodQuery}" en la tabla local.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setCfName(foodQuery.trim());
                          setActivePanel('customFood');
                        }}
                        className="min-h-[34px] px-3 rounded-lg bg-sky-400/15 border border-sky-400/45 text-sky-300 text-xs font-bold cursor-pointer"
                      >
                        + Crear "{foodQuery.trim() || 'alimento'}" como personalizado
                      </button>
                    </div>
                  ) : (
                    searchResults.slice(0, 30).map((food) => (
                      <div
                        key={food.id}
                        className="rounded-lg bg-[#111927] border border-[#223047] hover:border-emerald-400/50 px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-white truncate">
                              {food.name}
                            </span>
                            {food.isCustom && (
                              <span className="px-1.5 py-0.5 rounded bg-sky-400/15 text-[10px] font-bold text-sky-300 shrink-0">
                                Propio
                              </span>
                            )}
                          </div>
                          <div className="font-mono-num text-[11px] text-slate-400 mt-0.5">
                            {food.kcalPer100g} kcal · {formatMacroNum(food.protPer100g)}g P ·{' '}
                            {formatMacroNum(food.carbsPer100g)}g HC ·{' '}
                            {formatMacroNum(food.fatPer100g)}g G{' '}
                            <span className="text-slate-500">
                              / 100 g{food.gramsPerUnit ? ` · ${food.unitLabel || `1 ud = ${food.gramsPerUnit}g`}` : ''}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {food.isCustom && (
                            <button
                              type="button"
                              onClick={() => onDeleteCustomFood(food.id)}
                              aria-label={`Eliminar alimento personalizado ${food.name}`}
                              className="w-8 h-8 rounded-lg bg-[#090e17] border border-[#223047] text-slate-400 hover:text-rose-400 inline-flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleSelectCatalogFood(food)}
                            className="min-h-[34px] px-2.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold cursor-pointer"
                          >
                            {replacingRow ? 'Sustituir' : 'Añadir'}
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* PANEL B: Custom Food Creator (+ Alimento personalizado) */}
            {activePanel === 'customFood' && (
              <div className="rounded-xl bg-[#090e17] border border-sky-400/40 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-white">
                    Nuevo alimento personalizado (se guarda en tu cuenta para futuras comidas)
                  </div>
                  <button
                    type="button"
                    onClick={() => setActivePanel('none')}
                    className="text-xs font-semibold text-slate-400 hover:text-white cursor-pointer"
                  >
                    Cerrar
                  </button>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <label
                      htmlFor="custom-food-name"
                      className="block text-[11px] font-semibold text-slate-300 mb-1"
                    >
                      Nombre del alimento
                    </label>
                    <input
                      id="custom-food-name"
                      type="text"
                      value={cfName}
                      onChange={(e) => setCfName(e.target.value)}
                      placeholder="Ej. Queso fresco batido 0% Hacendado"
                      maxLength={100}
                      className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-3 text-xs text-white outline-none focus:border-sky-400"
                    />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div>
                      <label
                        htmlFor="custom-food-kcal"
                        className="block text-[10px] font-bold uppercase text-slate-400 mb-1"
                      >
                        Kcal / 100g
                      </label>
                      <input
                        id="custom-food-kcal"
                        type="number"
                        step="0.1"
                        min={0}
                        max={1200}
                        value={cfKcal}
                        onChange={(e) => setCfKcal(e.target.value)}
                        placeholder="Ej. 46"
                        className="w-full min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs font-mono-num text-emerald-400 outline-none focus:border-sky-400"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="custom-food-prot"
                        className="block text-[10px] font-bold uppercase text-slate-400 mb-1"
                      >
                        Prot (g) / 100g
                      </label>
                      <input
                        id="custom-food-prot"
                        type="number"
                        step="0.1"
                        min={0}
                        max={100}
                        value={cfProt}
                        onChange={(e) => setCfProt(e.target.value)}
                        placeholder="Ej. 8"
                        className="w-full min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs font-mono-num text-sky-400 outline-none focus:border-sky-400"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="custom-food-carbs"
                        className="block text-[10px] font-bold uppercase text-slate-400 mb-1"
                      >
                        HC (g) / 100g
                      </label>
                      <input
                        id="custom-food-carbs"
                        type="number"
                        step="0.1"
                        min={0}
                        max={100}
                        value={cfCarbs}
                        onChange={(e) => setCfCarbs(e.target.value)}
                        placeholder="Ej. 3.5"
                        className="w-full min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs font-mono-num text-amber-300 outline-none focus:border-sky-400"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="custom-food-fat"
                        className="block text-[10px] font-bold uppercase text-slate-400 mb-1"
                      >
                        Grasas (g) / 100g
                      </label>
                      <input
                        id="custom-food-fat"
                        type="number"
                        step="0.1"
                        min={0}
                        max={100}
                        value={cfFat}
                        onChange={(e) => setCfFat(e.target.value)}
                        placeholder="Ej. 0.1"
                        className="w-full min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs font-mono-num text-rose-300 outline-none focus:border-sky-400"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold text-slate-400">Medir por:</span>
                    <button
                      type="button"
                      onClick={() => setCfUnit('g')}
                      className={`min-h-[30px] px-2.5 rounded-lg text-xs font-semibold cursor-pointer border ${
                        cfUnit === 'g'
                          ? 'bg-sky-400 border-sky-400 text-slate-950 font-bold'
                          : 'bg-[#111927] border-[#223047] text-slate-300'
                      }`}
                    >
                      Gramos (g)
                    </button>
                    <button
                      type="button"
                      onClick={() => setCfUnit('ud')}
                      className={`min-h-[30px] px-2.5 rounded-lg text-xs font-semibold cursor-pointer border ${
                        cfUnit === 'ud'
                          ? 'bg-sky-400 border-sky-400 text-slate-950 font-bold'
                          : 'bg-[#111927] border-[#223047] text-slate-300'
                      }`}
                    >
                      Unidades (ud)
                    </button>
                    {cfUnit === 'ud' && (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={1}
                          max={2000}
                          value={cfGramsPerUnit}
                          onChange={(e) => setCfGramsPerUnit(e.target.value)}
                          aria-label="Gramos por unidad"
                          className="w-16 min-h-[30px] rounded-lg bg-[#111927] border border-[#223047] px-2 text-xs font-mono-num text-white"
                        />
                        <span className="text-[11px] text-slate-400">g por</span>
                        <input
                          type="text"
                          value={cfUnitLabel}
                          onChange={(e) => setCfUnitLabel(e.target.value)}
                          aria-label="Nombre de la unidad"
                          placeholder="ud"
                          maxLength={24}
                          className="w-20 min-h-[30px] rounded-lg bg-[#111927] border border-[#223047] px-2 text-xs text-white"
                        />
                      </div>
                    )}
                  </div>

                  {cfError && <p className="text-xs text-rose-400 font-semibold">{cfError}</p>}

                  <button
                    type="button"
                    onClick={handleCreateCustomFood}
                    className="min-h-[38px] px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Guardar alimento y añadir a esta comida
                  </button>
                </div>
              </div>
            )}

            {/* PANEL C: Replace Whole Meal (Saved Dishes OR Duplicate From Another Day) */}
            {activePanel === 'replaceMeal' && (
              <div className="rounded-xl bg-[#090e17] border border-amber-400/40 p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#111927] border border-[#223047]">
                    <button
                      type="button"
                      onClick={() => setReplaceTab('saved')}
                      className={`min-h-[30px] px-2.5 rounded-md text-xs font-bold cursor-pointer ${
                        replaceTab === 'saved'
                          ? 'bg-amber-400 text-slate-950'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Platos guardados ({savedMeals.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setReplaceTab('copyDay')}
                      className={`min-h-[30px] px-2.5 rounded-md text-xs font-bold cursor-pointer ${
                        replaceTab === 'copyDay'
                          ? 'bg-amber-400 text-slate-950'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Copiar de otro día
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActivePanel('none')}
                    className="text-xs font-semibold text-slate-400 hover:text-white cursor-pointer"
                  >
                    Cerrar
                  </button>
                </div>

                {replaceTab === 'saved' ? (
                  <div className="space-y-3">
                    {/* Save current composition as reusable dish */}
                    <div className="flex flex-col sm:flex-row gap-2">
                      <label htmlFor="save-dish-name" className="sr-only">
                        Nombre del plato guardado
                      </label>
                      <input
                        id="save-dish-name"
                        type="text"
                        value={saveDishName}
                        onChange={(e) => setSaveDishName(e.target.value)}
                        placeholder={`Guardar plato actual como... (ej. ${liveMeal.autoTitle.slice(0, 32)})`}
                        maxLength={140}
                        className="flex-1 min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] px-3 text-xs text-white placeholder:text-slate-500 outline-none focus:border-amber-400"
                      />
                      <button
                        type="button"
                        onClick={handleSaveCurrentAsTemplate}
                        disabled={ingredients.length === 0}
                        className="min-h-[36px] px-3 rounded-lg bg-amber-400/15 border border-amber-400/50 text-amber-300 hover:bg-amber-400 hover:text-slate-950 disabled:opacity-40 text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                      >
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        Guardar plato actual
                      </button>
                    </div>

                    {savedMeals.length === 0 ? (
                      <p className="text-xs text-slate-400 py-2">
                        Todavía no tienes platos guardados. Guarda tus combinaciones frecuentes arriba para reutilizarlas con 1 toque.
                      </p>
                    ) : (
                      <div className="max-h-48 overflow-y-auto space-y-1.5">
                        {savedMeals.map((tpl) => (
                          <div
                            key={tpl.id}
                            className="rounded-lg bg-[#111927] border border-[#223047] px-3 py-2 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-bold text-white truncate flex items-center gap-1.5">
                                <Bookmark className="w-3 h-3 text-amber-400 shrink-0" />
                                <span className="truncate">{tpl.name}</span>
                              </div>
                              <div className="font-mono-num text-[11px] text-slate-400 mt-0.5">
                                {tpl.kcal} kcal · {tpl.prot}g P · {tpl.carbs}g HC · {tpl.fat}g G ·{' '}
                                {tpl.ingredients.length} ingr.
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => onDeleteMealTemplate(tpl.id)}
                                aria-label={`Eliminar plato guardado ${tpl.name}`}
                                className="w-8 h-8 rounded-lg bg-[#090e17] border border-[#223047] text-slate-400 hover:text-rose-400 inline-flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleApplySavedMeal(tpl)}
                                className="min-h-[34px] px-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold cursor-pointer"
                              >
                                Usar plato
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                      {weeklyMenu.map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => setCopyDayId(d.id)}
                          className={`min-h-[30px] px-2.5 rounded-lg text-xs font-semibold cursor-pointer border ${
                            copyDayId === d.id
                              ? 'bg-amber-400 border-amber-400 text-slate-950 font-bold'
                              : 'bg-[#111927] border-[#223047] text-slate-300'
                          }`}
                        >
                          {d.short}
                        </button>
                      ))}
                    </div>

                    <div className="max-h-48 overflow-y-auto space-y-1.5">
                      {copySourceDay.meals.map((slot) => {
                        const slotKey = `${copySourceDay.id}_${slot.key}`;
                        const vIdx = nutritionState.mealVariants[slotKey] || 0;
                        const optBase = slot.options[vIdx] || slot.options[0];
                        const edit = resolveMealEditForDate(
                          nutritionState.mealEdits,
                          copySourceDay.id,
                          slot.key,
                          vIdx
                        );
                        const resolved = resolveEffectiveMealOption(optBase, edit, customFoods);
                        return (
                          <div
                            key={slot.key}
                            className="rounded-lg bg-[#111927] border border-[#223047] px-3 py-2 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-[10px] font-bold uppercase text-slate-400">
                                {copySourceDay.label} · {slot.title}
                              </div>
                              <div className="text-xs font-bold text-white truncate">
                                {resolved.option.name}
                              </div>
                              <div className="font-mono-num text-[11px] text-slate-400">
                                {resolved.option.kcal} kcal · {resolved.option.prot}g P ·{' '}
                                {resolved.option.carbs}g HC · {resolved.option.fat}g G
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyMealFromDay(copySourceDay.id, slot.key, vIdx, optBase)
                              }
                              className="min-h-[34px] px-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold shrink-0 cursor-pointer"
                            >
                              Duplicar
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Structured Editable Ingredient Rows */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  Ingredientes actuales ({ingredients.length})
                </h3>
                <span className="text-[11px] text-slate-400">
                  Cambia gramos/unidades para recalcular al instante
                </span>
              </div>

              {ingredients.length === 0 ? (
                <div className="rounded-xl bg-[#090e17] border border-dashed border-[#223047] p-5 text-center space-y-2">
                  <p className="text-xs text-slate-400">
                    Has quitado todos los ingredientes de esta comida.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setReplacingRowId(null);
                      setActivePanel('picker');
                    }}
                    className="min-h-[36px] px-3 rounded-lg bg-emerald-400 text-slate-950 text-xs font-bold cursor-pointer"
                  >
                    + Añadir ingrediente
                  </button>
                </div>
              ) : (
                <div className="space-y-2" data-testid="ingredient-rows-list">
                  {liveMeal.recomputedIngredients.map((ing) => (
                    <div
                      key={ing.id}
                      data-testid="ingredient-row"
                      className={`rounded-xl bg-[#090e17] border p-3 space-y-2 transition-colors ${
                        replacingRowId === ing.id
                          ? 'border-emerald-400 ring-1 ring-emerald-400/40'
                          : 'border-[#223047]'
                      }`}
                    >
                      {/* Row Top: Food name + per-100g info + Substitute / Delete */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-bold text-white leading-snug">
                              {ing.name}
                            </span>
                            {ing.isEstimated && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-400/15 border border-amber-400/40 text-[10px] font-bold text-amber-300">
                                Estimado
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] font-mono-num text-slate-500 mt-0.5">
                            Base: {ing.kcalPer100g} kcal · {formatMacroNum(ing.protPer100g)}g P ·{' '}
                            {formatMacroNum(ing.carbsPer100g)}g HC · {formatMacroNum(ing.fatPer100g)}g G / 100g
                            {ing.gramsPerUnit ? ` · 1 ${ing.unitLabel || 'ud'} = ${ing.gramsPerUnit}g` : ''}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setReplacingRowId(ing.id);
                              setActivePanel('picker');
                              setFoodQuery('');
                            }}
                            aria-label={`Sustituir ${ing.name}`}
                            title="Sustituir alimento"
                            className="min-h-[32px] px-2 rounded-lg bg-[#111927] border border-[#223047] hover:border-emerald-400/60 text-slate-300 hover:text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Sustituir</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveIngredient(ing.id)}
                            aria-label={`Eliminar ${ing.name}`}
                            title="Eliminar ingrediente"
                            className="w-8 h-8 rounded-lg bg-[#111927] border border-[#223047] hover:border-rose-400/60 text-slate-400 hover:text-rose-400 inline-flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Row Bottom: Quantity Controls + Line Macros */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleStepQty(ing.id, -1)}
                            aria-label={`Reducir cantidad de ${ing.name}`}
                            className="w-8 h-8 rounded-lg bg-[#111927] border border-[#223047] hover:border-slate-500 text-slate-300 inline-flex items-center justify-center cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <input
                            type="number"
                            step={ing.unit === 'ud' ? '0.25' : '5'}
                            min={0}
                            max={3000}
                            value={ing.qty}
                            onChange={(e) => handleQtyChange(ing.id, Number(e.target.value))}
                            aria-label={`Cantidad de ${ing.name}`}
                            className="w-20 min-h-[32px] rounded-lg bg-[#111927] border border-[#223047] px-2 text-center text-xs font-mono-num font-bold text-white outline-none focus:border-emerald-400"
                          />
                          <button
                            type="button"
                            onClick={() => handleStepQty(ing.id, 1)}
                            aria-label={`Aumentar cantidad de ${ing.name}`}
                            className="w-8 h-8 rounded-lg bg-[#111927] border border-[#223047] hover:border-slate-500 text-slate-300 inline-flex items-center justify-center cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>

                          {ing.gramsPerUnit ? (
                            <button
                              type="button"
                              onClick={() => handleToggleUnit(ing.id)}
                              aria-label={`Cambiar unidad de ${ing.name}`}
                              title="Alternar entre unidades y gramos"
                              className="min-h-[32px] px-2 rounded-lg bg-[#172234] border border-[#223047] hover:border-emerald-400/60 text-[11px] font-bold text-emerald-300 cursor-pointer"
                            >
                              {ing.unit === 'ud' ? ing.unitLabel?.split('(')[0].trim() || 'ud' : 'g'}
                            </button>
                          ) : (
                            <span className="text-xs font-semibold text-slate-400 px-1">g</span>
                          )}
                        </div>

                        <div className="font-mono-num text-xs flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-bold text-emerald-400">{ing.kcal} kcal</span>
                          <span className="text-sky-400 font-semibold">
                            {formatMacroNum(ing.prot)}g P
                          </span>
                          <span className="text-amber-300">
                            {formatMacroNum(ing.carbs)}g HC
                          </span>
                          <span className="text-rose-300">
                            {formatMacroNum(ing.fat)}g G
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Optional Meal Title & Prep Note */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-[#223047]/80">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label
                    htmlFor="meal-edit-name"
                    className="block text-[11px] font-semibold text-slate-300"
                  >
                    Nombre del plato (automático)
                  </label>
                  {manualNameOverride && (
                    <button
                      type="button"
                      onClick={() => {
                        setManualNameOverride(false);
                        setName(liveMeal.autoTitle);
                      }}
                      className="text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer"
                    >
                      Auto
                    </button>
                  )}
                </div>
                <input
                  id="meal-edit-name"
                  type="text"
                  value={name}
                  onChange={(e) => {
                    const val = e.target.value;
                    setName(val);
                    setManualNameOverride(val.trim().length > 0);
                  }}
                  placeholder={liveMeal.autoTitle}
                  maxLength={140}
                  className="w-full min-h-[36px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs text-white outline-none focus:border-emerald-400"
                />
              </div>

              <div>
                <label
                  htmlFor="meal-edit-prep"
                  className="block text-[11px] font-semibold text-slate-300 mb-1"
                >
                  Nota / preparación (opcional)
                </label>
                <input
                  id="meal-edit-prep"
                  type="text"
                  value={prep}
                  onChange={(e) => {
                    setManualPrepOverride(true);
                    setPrep(e.target.value);
                  }}
                  placeholder="Ej. Plancha sin aceite, Air Fryer 12 min..."
                  maxLength={300}
                  className="w-full min-h-[36px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs text-slate-300 placeholder:text-slate-500 outline-none focus:border-emerald-400"
                />
              </div>
            </div>
          </div>

          {/* Sticky Footer */}
          <div className="shrink-0 bg-[#111927] border-t border-[#223047] px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2">
            {canRestoreDefault ? (
              <button
                type="button"
                onClick={handleResetInsideModal}
                className="min-h-[40px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restaurar original
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={ingredients.length === 0}
                className="min-h-[40px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-40 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                Guardar cambios ({liveMeal.kcal} kcal)
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
