import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  FileUp,
  Flame,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Utensils,
  Zap,
} from 'lucide-react';
import {
  IMPROVISE_CATALOG,
  INVENTORY_CATEGORIES,
  SUPPLEMENTS,
  WEEKLY_MENU,
} from '../data/nutritionData';
import type {
  CustomFoodItem,
  ImproviseRow,
  MealKey,
  MealOptionEdit,
  NutritionDayId,
  NutritionDayPlan,
  NutritionStateData,
  PlateScanResult,
  SavedMealTemplate,
} from '../types/nutrition';
import type { AthleteProfile } from '../types/training';
import {
  formatDateShortEs,
  getIsoDateForNutritionDay,
  isMealOptionModified,
  resolveEffectiveMealOption,
  resolveMealEditForDate,
} from '../utils/mealEditor';
import {
  computeDayNutritionTotals,
  computeImproviseTotals,
  getTodayNutritionDayId,
} from '../utils/nutritionMath';
import { getTodayISO } from '../utils/trainingMath';
import type { MasterWeeklyPdfDistribution } from '../utils/weeklyPlanPdfParser';
import { MealEditorModal } from './MealEditorModal';
import { NutritionPdfImportCard } from './NutritionPdfImportCard';

type NutritionSubTab = 'menu' | 'nevera' | 'improvisar' | 'escaner';

interface NutritionWorkspaceProps {
  profile: AthleteProfile;
  nutritionState: NutritionStateData;
  weeklyMenu: NutritionDayPlan[];
  hasCustomMenu: boolean;
  todayBurnedKcal: number;
  onResetCustomWeeklyMenu: () => void;
  onUpdateMealOption: (
    dayId: NutritionDayId,
    mealKey: MealKey,
    variantIdx: number,
    nextEdit: MealOptionEdit,
    dateIso?: string
  ) => void;
  onRestoreMealOption: (
    dayId: NutritionDayId,
    mealKey: MealKey,
    variantIdx: number,
    dateIso?: string
  ) => void;
  onAddCustomFood: (food: Omit<CustomFoodItem, 'id'>) => CustomFoodItem | null;
  onDeleteCustomFood: (foodId: string) => void;
  onSaveMealTemplate: (
    template: Omit<SavedMealTemplate, 'id' | 'createdAt'>
  ) => SavedMealTemplate | null;
  onDeleteMealTemplate: (templateId: string) => void;
  onDistributeWeeklyPdfText: (
    text: string,
    sourceLabel: string
  ) => Promise<MasterWeeklyPdfDistribution>;
  onToggleMeal: (dayId: NutritionDayId, mealKey: 'desayuno' | 'comida' | 'merienda' | 'cena') => void;
  onCycleVariant: (dayId: NutritionDayId, mealKey: 'desayuno' | 'comida' | 'merienda' | 'cena') => void;
  onAddExtraMeal: (
    dayId: NutritionDayId,
    entry: { name: string; kcal: number; prot: number; source: 'Improvisado' | 'Escáner IA' | 'Manual' }
  ) => void;
  onRemoveExtraMeal: (dayId: NutritionDayId, entryId: string) => void;
  onResetDay: (dayId: NutritionDayId) => void;
  onToggleSupplement: (dayId: NutritionDayId, suppId: string) => void;
  onToggleInventory: (itemKey: string) => void;
  onAddCustomInventory: (item: { name: string; qty: string; cat: string }) => void;
  onRemoveCustomInventory: (idx: number) => void;
  onResetInventoryChecked: () => void;
  onAddScanHistory: (entry: {
    name: string;
    kcal: number;
    prot: number;
    carbs: number;
    fat: number;
    date: string;
    time: string;
    dayId: NutritionDayId;
  }) => void;
  onClearScanHistory: () => void;
  nutritionDisabled: boolean;
  onToggleNutritionDisabled: (disabled: boolean) => void;
  onToast: (msg: string) => void;
}

async function compressImageToBase64(file: File): Promise<{ base64: string; previewUrl: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la foto seleccionada.'));
    reader.onload = () => {
      const img = new window.Image();
      img.onerror = () => reject(new Error('El archivo no parece una imagen válida.'));
      img.onload = () => {
        const maxDim = 1024;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('No se pudo inicializar el compresor de imagen.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
        const base64 = dataUrl.split(',')[1] || '';
        resolve({ base64, previewUrl: dataUrl });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export const NutritionWorkspace: React.FC<NutritionWorkspaceProps> = ({
  profile,
  nutritionState,
  weeklyMenu,
  hasCustomMenu,
  todayBurnedKcal,
  onResetCustomWeeklyMenu,
  onUpdateMealOption,
  onRestoreMealOption,
  onAddCustomFood,
  onDeleteCustomFood,
  onSaveMealTemplate,
  onDeleteMealTemplate,
  onDistributeWeeklyPdfText,
  onToggleMeal,
  onCycleVariant,
  onAddExtraMeal,
  onRemoveExtraMeal,
  onResetDay,
  onToggleSupplement,
  onToggleInventory,
  onAddCustomInventory,
  onRemoveCustomInventory,
  onResetInventoryChecked,
  onAddScanHistory,
  onClearScanHistory,
  nutritionDisabled,
  onToggleNutritionDisabled,
  onToast,
}) => {
  const todayDayId = getTodayNutritionDayId();
  const [subTab, setSubTab] = useState<NutritionSubTab>('menu');
  const [selectedDayId, setSelectedDayId] = useState<NutritionDayId>(() => todayDayId);
  const [weekOffset, setWeekOffset] = useState<number>(0);
  const [showTopPdfImport, setShowTopPdfImport] = useState(false);
  const [editingMeal, setEditingMeal] = useState<{
    dayId: NutritionDayId;
    dayLabel: string;
    dateIso: string;
    mealKey: MealKey;
    mealTitle: string;
    variantIdx: number;
  } | null>(null);

  const selectedDateIso = useMemo(
    () => getIsoDateForNutritionDay(selectedDayId, weekOffset),
    [selectedDayId, weekOffset]
  );
  const selectedDateShort = useMemo(
    () => formatDateShortEs(selectedDateIso),
    [selectedDateIso]
  );
  const isCurrentWeek = weekOffset === 0;

  // Nevera custom item form
  const [invName, setInvName] = useState('');
  const [invQty, setInvQty] = useState('');
  const [invCat, setInvCat] = useState(INVENTORY_CATEGORIES[0]?.id || 'cat_prot_frescas');

  // Improvisar state
  const [impRows, setImpRows] = useState<ImproviseRow[]>([
    { rowId: 'r_1', ingredientId: IMPROVISE_CATALOG[0].id, qty: IMPROVISE_CATALOG[0].defaultQty },
    { rowId: 'r_2', ingredientId: IMPROVISE_CATALOG[11]?.id || IMPROVISE_CATALOG[1].id, qty: IMPROVISE_CATALOG[11]?.defaultQty || 200 },
  ]);

  // Escáner IA state
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const [scanPreview, setScanPreview] = useState<string | null>(null);
  const [scanBase64, setScanBase64] = useState<string | null>(null);
  const [scanNote, setScanNote] = useState('');
  const [scanLoading, setScanLoading] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<PlateScanResult | null>(null);

  // Buscador IA de alimentos fuera de menú (Extras y escaneos)
  const [aiFoodQuery, setAiFoodQuery] = useState('');
  const [aiFoodLoading, setAiFoodLoading] = useState(false);
  const [aiFoodError, setAiFoodError] = useState<string | null>(null);
  const [aiFoodResults, setAiFoodResults] = useState<
    Array<{
      nombre: string;
      porcion: string;
      kcal: number;
      proteina_g: number;
      hidratos_g: number;
      grasas_g: number;
      nota: string;
    }>
  >([]);

  const handleAiFoodSearch = async (ev?: React.FormEvent) => {
    if (ev) ev.preventDefault();
    const trimmed = aiFoodQuery.trim();
    if (!trimmed || aiFoodLoading) return;
    setAiFoodLoading(true);
    setAiFoodError(null);
    try {
      const resp = await fetch('/api/ai-food-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: trimmed,
          targetKcal: profile.targetKcal,
          targetProteinG: profile.targetProteinG,
        }),
      });
      const json = (await resp.json()) as {
        ok?: boolean;
        data?: {
          items?: Array<{
            nombre: string;
            porcion: string;
            kcal: number;
            proteina_g: number;
            hidratos_g: number;
            grasas_g: number;
            nota: string;
          }>;
        };
        error?: string;
      };
      if (!resp.ok || !json.ok || !json.data?.items?.length) {
        throw new Error(json.error || 'No se encontraron macros para ese alimento.');
      }
      setAiFoodResults(json.data.items);
    } catch (err) {
      setAiFoodError(
        err instanceof Error ? err.message : 'Error buscando alimentos con IA.'
      );
    } finally {
      setAiFoodLoading(false);
    }
  };

  const activeDay = useMemo(
    () => weeklyMenu.find((d) => d.id === selectedDayId) || weeklyMenu[0],
    [weeklyMenu, selectedDayId]
  );

  const dayTotals = useMemo(
    () =>
      computeDayNutritionTotals(selectedDayId, nutritionState, {
        targetKcal: profile.targetKcal,
        targetProt: profile.targetProteinG,
        burnedKcal: isCurrentWeek && selectedDayId === todayDayId ? todayBurnedKcal : 0,
        weeklyMenu,
        dateIso: selectedDateIso,
        allowLegacyFallback: isCurrentWeek,
      }),
    [
      selectedDayId,
      nutritionState,
      profile.targetKcal,
      profile.targetProteinG,
      todayDayId,
      todayBurnedKcal,
      weeklyMenu,
      selectedDateIso,
      isCurrentWeek,
    ]
  );

  const impTotals = useMemo(() => computeImproviseTotals(impRows), [impRows]);

  const handlePhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setScanError(null);
    setScanResult(null);
    try {
      const { base64, previewUrl } = await compressImageToBase64(file);
      setScanBase64(base64);
      setScanPreview(previewUrl);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'No se pudo cargar la foto.');
    }
  };

  const handleAnalyzePlate = async () => {
    if (!scanBase64) return;
    setScanLoading(true);
    setScanError(null);
    try {
      const res = await fetch('/api/analyze-plate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: scanBase64,
          mimeType: 'image/jpeg',
          note: scanNote,
          targetKcal: profile.targetKcal,
          targetProteinG: profile.targetProteinG,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; data?: PlateScanResult; error?: string };
      if (!res.ok || !json.ok || !json.data) {
        throw new Error(json.error || 'No se pudo analizar el plato.');
      }
      setScanResult(json.data);
      const now = new Date();
      onAddScanHistory({
        name: json.data.nombre_plato,
        kcal: json.data.calorias,
        prot: json.data.proteina_g,
        carbs: json.data.hidratos_g,
        fat: json.data.grasas_g,
        date: getTodayISO(),
        time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
        dayId: selectedDayId,
      });
      onToast(`Plato analizado: ${json.data.calorias} kcal · ${json.data.proteina_g} g P`);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Error de conexión con el escáner.');
    } finally {
      setScanLoading(false);
    }
  };

  const handleAddCustomInvSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!invName.trim()) return;
    onAddCustomInventory({ name: invName, qty: invQty || '1 ud', cat: invCat });
    setInvName('');
    setInvQty('');
    onToast('Producto añadido a tu nevera');
  };

  const handleAddImpRow = () => {
    const nextIng = IMPROVISE_CATALOG[impRows.length % IMPROVISE_CATALOG.length];
    setImpRows((prev) => [
      ...prev,
      { rowId: `r_${Date.now()}_${prev.length}`, ingredientId: nextIng.id, qty: nextIng.defaultQty },
    ]);
  };

  const extrasForDay = nutritionState.extraMeals[selectedDayId] || [];

  if (nutritionDisabled) {
    return (
      <section
        data-testid="nutrition-disabled-state"
        aria-label="Pestaña de Nutrición apagada"
        className="rounded-2xl bg-[#111927] border border-[#223047] px-6 py-12 sm:py-16 text-center max-w-xl mx-auto my-4 space-y-5"
      >
        <div className="w-12 h-12 rounded-2xl bg-[#090e17] border border-[#223047] flex items-center justify-center mx-auto text-slate-400">
          <Power className="w-6 h-6" aria-hidden="true" />
        </div>
        <div className="space-y-1.5">
          <h1 className="font-display text-2xl font-bold text-white">
            Pestaña de Nutrición apagada
          </h1>
          <p className="text-sm text-slate-400 max-w-md mx-auto leading-relaxed">
            Has pausado el seguimiento de comidas y macros. No aparecerá en Hoy, Horarios ni Progreso, y tus datos guardados se conservan intactos.
          </p>
        </div>
        <div className="pt-1">
          <button
            type="button"
            data-testid="enable-nutrition-btn"
            onClick={() => {
              onToggleNutritionDisabled(false);
              onToast('Pestaña de Nutrición encendida de nuevo');
            }}
            className="min-h-[44px] px-5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Power className="w-4 h-4" aria-hidden="true" />
            Encender pestaña de Nutrición
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      {/* Ultra-compact top bar: Sub-tabs + tiny daily macros (Desayuno starts immediately below) */}
      <section
        aria-label="Plan del día"
        className="rounded-xl bg-[#111927] border border-[#223047] px-3 py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5"
      >
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Secciones de nutrición"
            className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#090e17] border border-[#223047] self-start"
          >
            {(
              [
                { id: 'menu', label: 'Menú' },
                { id: 'nevera', label: 'Nevera' },
                { id: 'improvisar', label: 'Improvisar' },
                { id: 'escaner', label: 'Escáner IA' },
              ] as Array<{ id: NutritionSubTab; label: string }>
            ).map((t) => (
              <button
                key={t.id}
                role="tab"
                type="button"
                aria-selected={subTab === t.id}
                onClick={() => setSubTab(t.id)}
                className={`min-h-[34px] px-2.5 sm:px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  subTab === t.id
                    ? 'bg-emerald-400 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowTopPdfImport((v) => !v)}
            aria-expanded={showTopPdfImport}
            className="min-h-[34px] px-3 rounded-lg bg-emerald-400/15 border border-emerald-400/45 text-emerald-300 hover:bg-emerald-400 hover:text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
          >
            <FileUp className="w-3.5 h-3.5" aria-hidden="true" />
            {showTopPdfImport ? 'Ocultar PDF' : 'Subir Menú PDF'}
          </button>

          <button
            type="button"
            data-testid="disable-nutrition-btn"
            onClick={() => {
              onToggleNutritionDisabled(true);
              onToast('Pestaña de Nutrición apagada. Puedes reactivarla cuando quieras.');
            }}
            title="Ocultar Nutrición de Hoy y Progreso mientras no la utilices"
            className="min-h-[34px] px-3 rounded-lg bg-[#090e17] border border-[#223047] hover:border-rose-400/50 text-slate-300 hover:text-rose-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
          >
            <Power className="w-3.5 h-3.5" aria-hidden="true" />
            Apagar pestaña
          </button>
        </div>

        {/* Live 4-Macro Strip (derived in real time from active date ingredients) */}
        <div
          data-testid="daily-macros-strip"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[11px] font-mono-num"
        >
          <span className="font-sans font-bold text-slate-200 text-xs">
            {activeDay.label} · {selectedDateShort}
          </span>

          {/* Calories */}
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">Kcal</span>
            <span className="font-bold text-white">
              {dayTotals.eatenKcal}/{dayTotals.kcalTarget}
            </span>
            <div className="w-10 h-1.5 rounded-full bg-[#1a2538] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  dayTotals.eatenKcal > dayTotals.kcalTarget ? 'bg-amber-400' : 'bg-emerald-400'
                }`}
                style={{ width: `${dayTotals.kcalPct}%` }}
              />
            </div>
          </div>

          {/* Protein */}
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">P</span>
            <span className="font-bold text-sky-400">
              {dayTotals.eatenProt}/{dayTotals.protTarget}g
            </span>
            <div className="w-9 h-1.5 rounded-full bg-[#1a2538] overflow-hidden">
              <div
                className="h-full rounded-full bg-sky-400 transition-all"
                style={{ width: `${dayTotals.protPct}%` }}
              />
            </div>
          </div>

          {/* Carbs */}
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">HC</span>
            <span className="font-bold text-amber-300">
              {dayTotals.eatenCarbs}/{dayTotals.carbsTarget}g
            </span>
            <div className="w-8 h-1.5 rounded-full bg-[#1a2538] overflow-hidden">
              <div
                className="h-full rounded-full bg-amber-300 transition-all"
                style={{ width: `${dayTotals.carbsPct}%` }}
              />
            </div>
          </div>

          {/* Fat */}
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">G</span>
            <span className="font-bold text-rose-300">
              {dayTotals.eatenFat}/{dayTotals.fatTarget}g
            </span>
            <div className="w-8 h-1.5 rounded-full bg-[#1a2538] overflow-hidden">
              <div
                className="h-full rounded-full bg-rose-300 transition-all"
                style={{ width: `${dayTotals.fatPct}%` }}
              />
            </div>
          </div>

          <span className="text-slate-400">{dayTotals.completedCount}/4</span>

          {dayTotals.burnedKcal > 0 && (
            <span className="inline-flex items-center gap-1 text-sky-300 font-semibold">
              <Flame className="w-3 h-3 text-sky-400" aria-hidden="true" />
              −{dayTotals.burnedKcal}
            </span>
          )}

          <button
            type="button"
            onClick={() => {
              onResetDay(selectedDayId);
              onToast(`${activeDay.label} reiniciado`);
            }}
            aria-label={`Reiniciar registro del ${activeDay.label}`}
            title="Reiniciar día"
            className="min-h-[30px] px-2 rounded-lg bg-[#090e17] border border-[#223047] text-[11px] font-sans font-semibold text-slate-400 hover:text-white inline-flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span className="hidden sm:inline">Reiniciar</span>
          </button>
        </div>
      </section>

      {showTopPdfImport && (
        <NutritionPdfImportCard
          hasCustomMenu={hasCustomMenu}
          onResetWeeklyMenu={onResetCustomWeeklyMenu}
          onDistributeWeeklyPdfText={onDistributeWeeklyPdfText}
          onToast={onToast}
        />
      )}

      {/* SUB-TAB 1: MENÚ */}
      {subTab === 'menu' && (
        <div className="space-y-4">
          {/* Weekday & Date Selector + Live Planned Day Totals */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div
              role="group"
              aria-label="Seleccionar día del menú semanal"
              className="flex items-center gap-1.5 overflow-x-auto pb-0.5"
            >
              {weeklyMenu.map((day) => {
                const isSelected = day.id === selectedDayId;
                const isToday = isCurrentWeek && day.id === todayDayId;
                const dayDateShort = formatDateShortEs(
                  getIsoDateForNutritionDay(day.id, weekOffset)
                );
                return (
                  <button
                    key={day.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSelectedDayId(day.id)}
                    className={`min-h-[34px] px-2.5 sm:px-3 rounded-lg border text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-400 border-emerald-400 text-slate-950 font-bold'
                        : isToday
                        ? 'bg-emerald-500/10 border-emerald-400/45 text-emerald-300 hover:text-white'
                        : 'bg-[#111927] border-[#223047] text-slate-400 hover:text-white'
                    }`}
                  >
                    {day.short} {dayDateShort}
                    {isToday ? ' · Hoy' : ''}
                  </button>
                );
              })}
            </div>

            {/* Compact Week Switcher & Live Planned Total */}
            <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
              <div
                data-testid="planned-day-totals"
                className="px-2.5 py-1 rounded-lg bg-[#111927] border border-[#223047] text-[11px] font-mono-num text-slate-300"
              >
                <span className="font-sans text-slate-400 mr-1.5">Plan día:</span>
                <span className="font-bold text-emerald-400">{dayTotals.plannedKcal} kcal</span>
                <span className="mx-1 text-slate-600">·</span>
                <span className="font-bold text-sky-400">{dayTotals.plannedProt}g P</span>
                <span className="mx-1 text-slate-600">·</span>
                <span className="text-amber-300">{dayTotals.plannedCarbs}g HC</span>
                <span className="mx-1 text-slate-600">·</span>
                <span className="text-rose-300">{dayTotals.plannedFat}g G</span>
              </div>

              <div className="inline-flex items-center gap-1 rounded-lg bg-[#111927] border border-[#223047] p-0.5">
                <button
                  type="button"
                  onClick={() => setWeekOffset((w) => w - 1)}
                  aria-label="Semana anterior"
                  className="w-7 h-7 rounded-md text-slate-300 hover:text-white hover:bg-[#1a2538] inline-flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWeekOffset(0);
                    setSelectedDayId(todayDayId);
                  }}
                  className="px-2 h-7 rounded-md text-[11px] font-semibold text-slate-300 hover:text-white cursor-pointer"
                >
                  {weekOffset === 0
                    ? 'Esta sem.'
                    : weekOffset > 0
                    ? `+${weekOffset} sem.`
                    : `${weekOffset} sem.`}
                </button>
                <button
                  type="button"
                  onClick={() => setWeekOffset((w) => w + 1)}
                  aria-label="Semana siguiente"
                  className="w-7 h-7 rounded-md text-slate-300 hover:text-white hover:bg-[#1a2538] inline-flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* 4 Meal Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {activeDay.meals.map((meal) => {
              const key = `${activeDay.id}_${meal.key}`;
              const variantIdx = nutritionState.mealVariants[key] || 0;
              const baseOpt = meal.options[variantIdx] || meal.options[0];
              const savedEdit = resolveMealEditForDate(
                nutritionState.mealEdits,
                activeDay.id,
                meal.key,
                variantIdx,
                selectedDateIso,
                isCurrentWeek
              );
              const resolved = resolveEffectiveMealOption(
                baseOpt,
                savedEdit,
                nutritionState.customFoods
              );
              const opt = resolved.option;
              const isDone = Boolean(nutritionState.completedMeals[key]);
              const defaultDay = WEEKLY_MENU.find((d) => d.id === activeDay.id);
              const defaultSlot = defaultDay?.meals.find((m) => m.key === meal.key);
              const defaultOpt = defaultSlot?.options[variantIdx] || defaultSlot?.options[0];
              const isEdited = resolved.isEdited || isMealOptionModified(baseOpt, defaultOpt);

              return (
                <article
                  key={meal.key}
                  data-testid={`meal-card-${meal.key}`}
                  className={`rounded-2xl border p-5 flex flex-col justify-between gap-4 transition-colors ${
                    isDone
                      ? 'bg-emerald-500/[0.08] border-emerald-400/50'
                      : 'bg-[#111927] border-[#223047]'
                  }`}
                >
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
                        <span>
                          {meal.title} · Opción {variantIdx + 1}/{meal.options.length}
                        </span>
                        {isEdited && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-400/15 border border-amber-400/40 text-[10px] font-bold text-amber-300 normal-case tracking-normal">
                            Editado · {selectedDateShort}
                          </span>
                        )}
                      </span>
                      <span className="font-mono-num text-xs font-bold flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="text-emerald-400">{opt.kcal} kcal</span>
                        <span className="text-sky-400">{opt.prot}g P</span>
                        <span className="text-amber-300/90">{opt.carbs}g HC</span>
                        <span className="text-rose-300/90">{opt.fat}g G</span>
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-white leading-snug">{opt.name}</h3>
                    <p className="text-xs text-slate-300 leading-relaxed">{opt.items}</p>

                    {(resolved.removedItems.length > 0 || resolved.addedItems.length > 0) && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {resolved.removedItems.length > 0 && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-800/80 border border-[#223047] text-[11px] text-slate-400 leading-snug">
                            <span className="text-amber-300/90 font-semibold mr-1">Sin:</span>
                            {resolved.removedItems.join(', ')}
                          </span>
                        )}
                        {resolved.addedItems.length > 0 && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-400/30 text-[11px] text-emerald-300/95 leading-snug">
                            <span className="font-semibold mr-1">+ Añadido:</span>
                            {resolved.addedItems.map((a) => a.text).join(', ')}
                          </span>
                        )}
                      </div>
                    )}

                    {resolved.showPrep && opt.prep && (
                      <p className="text-[11px] text-slate-400 italic leading-relaxed">{opt.prep}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        onToggleMeal(activeDay.id, meal.key);
                        onToast(isDone ? `${meal.title} desmarcado` : `${meal.title} completado (+${opt.kcal} kcal)`);
                      }}
                      className={`flex-1 min-w-[130px] min-h-[42px] px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                        isDone
                          ? 'bg-emerald-400 text-slate-950'
                          : 'bg-[#172234] border border-[#223047] text-white hover:border-emerald-400/60'
                      }`}
                    >
                      <Check className="w-4 h-4" />
                      {isDone ? 'Comido' : 'Marcar comido'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setEditingMeal({
                          dayId: activeDay.id,
                          dayLabel: activeDay.label,
                          dateIso: selectedDateIso,
                          mealKey: meal.key,
                          mealTitle: meal.title,
                          variantIdx,
                        })
                      }
                      aria-label={`Editar ${meal.title}`}
                      className="min-h-[42px] px-3 rounded-xl bg-[#090e17] border border-[#223047] hover:border-emerald-400/60 text-slate-200 hover:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" /> Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onCycleVariant(activeDay.id, meal.key);
                        onToast(`Opción cambiada en ${meal.title}`);
                      }}
                      aria-label={`Cambiar opción de ${meal.title}`}
                      className="min-h-[42px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-slate-300 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Cambiar
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Supplements + Extras */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Supplements checklist */}
            <section className="lg:col-span-7 rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3">
              <div className="flex items-baseline justify-between">
                <h2 className="font-display text-xl font-bold text-white">
                  Suplementación diaria ({activeDay.short})
                </h2>
                <span className="font-mono-num text-xs text-emerald-400 font-semibold">
                  {SUPPLEMENTS.filter((s) => nutritionState.supplements[`${activeDay.id}_${s.id}`]).length}/
                  {SUPPLEMENTS.length}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {SUPPLEMENTS.map((supp) => {
                  const taken = Boolean(nutritionState.supplements[`${activeDay.id}_${supp.id}`]);
                  return (
                    <button
                      key={supp.id}
                      type="button"
                      onClick={() => onToggleSupplement(activeDay.id, supp.id)}
                      className={`min-h-[56px] rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                        taken
                          ? 'bg-emerald-400/15 border-emerald-400/50 text-emerald-200'
                          : 'bg-[#090e17] border-[#223047] text-slate-200 hover:border-slate-500'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 text-xs font-bold">
                        <span className="truncate">{supp.label}</span>
                        {taken && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">{supp.time}</div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Extras & scanned plates + Buscador IA */}
            <section
              aria-label="Extras y escaneos"
              className="lg:col-span-5 rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-xl font-bold text-white">
                  Extras y escaneos ({extrasForDay.length})
                </h2>
                <button
                  type="button"
                  onClick={() => setSubTab('improvisar')}
                  className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer"
                >
                  + Improvisar
                </button>
              </div>

              {/* AI-Powered Food Search for Off-Menu Items */}
              <div className="rounded-xl bg-[#090e17] border border-sky-400/30 p-3 space-y-2.5">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-sky-300">
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                  <span>Buscador IA · Sumar algo fuera de menú</span>
                </div>
                <form onSubmit={(e) => void handleAiFoodSearch(e)} className="flex items-center gap-2">
                  <label htmlFor="ai-food-search-input" className="sr-only">
                    Buscar alimento o comida con IA
                  </label>
                  <div className="relative flex-1 min-w-0">
                    <Search
                      className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="ai-food-search-input"
                      type="text"
                      value={aiFoodQuery}
                      onChange={(e) => setAiFoodQuery(e.target.value)}
                      placeholder="Ej. 2 tostadas con jamón, café con leche..."
                      maxLength={300}
                      className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] pl-8 pr-2.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-sky-400"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={aiFoodLoading || !aiFoodQuery.trim()}
                    className="min-h-[38px] px-3 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                  >
                    {aiFoodLoading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>IA...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Buscar</span>
                      </>
                    )}
                  </button>
                </form>

                {aiFoodError && (
                  <div
                    role="alert"
                    className="rounded-lg bg-rose-500/10 border border-rose-500/40 px-2.5 py-2 text-[11px] text-rose-200 flex items-center justify-between gap-2"
                  >
                    <span>{aiFoodError}</span>
                    <button
                      type="button"
                      onClick={() => void handleAiFoodSearch()}
                      className="text-[11px] font-bold text-rose-100 underline shrink-0 cursor-pointer"
                    >
                      Reintentar
                    </button>
                  </div>
                )}

                {aiFoodResults.length > 0 && (
                  <div className="space-y-1.5 pt-0.5">
                    {aiFoodResults.map((item, idx) => (
                      <div
                        key={`${item.nombre}-${idx}`}
                        className="rounded-lg bg-[#111927] border border-[#223047] px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">
                            {item.nombre}{' '}
                            <span className="text-[10px] font-normal text-slate-400">
                              · {item.porcion}
                            </span>
                          </div>
                          <div className="text-[11px] font-mono-num text-emerald-300">
                            {item.kcal} kcal · {item.proteina_g} g P{' '}
                            <span className="text-slate-400">
                              · {item.hidratos_g} HC · {item.grasas_g} G
                            </span>
                          </div>
                          {item.nota && (
                            <div className="text-[10px] text-slate-400 truncate mt-0.5">
                              {item.nota}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const fullLabel = item.porcion
                              ? `${item.nombre} (${item.porcion})`
                              : item.nombre;
                            onAddExtraMeal(activeDay.id, {
                              name: fullLabel.slice(0, 120),
                              kcal: item.kcal,
                              prot: item.proteina_g,
                              source: 'Escáner IA',
                            });
                            onToast(`+${item.kcal} kcal (${item.proteina_g} g P) sumado al diario`);
                            setAiFoodQuery('');
                            setAiFoodResults([]);
                          }}
                          className="min-h-[32px] px-2.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-[11px] font-bold inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
                        >
                          <Plus className="w-3 h-3" /> Sumar
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {extrasForDay.length === 0 ? (
                <p className="text-xs text-slate-400 py-1.5">
                  Sin extras añadidos el {activeDay.label}. Busca cualquier comida arriba con IA o usa <strong className="text-slate-200">Escáner IA</strong> para sumarla al diario.
                </p>
              ) : (
                <div className="space-y-2">
                  {extrasForDay.map((ex) => (
                    <div
                      key={ex.id}
                      className="rounded-xl bg-[#090e17] border border-[#223047] px-3.5 py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate">{ex.name}</div>
                        <div className="text-[11px] text-slate-400 font-mono-num">
                          {ex.kcal} kcal · {ex.prot} g P · {ex.source} {ex.time ? `· ${ex.time}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onRemoveExtraMeal(activeDay.id, ex.id);
                          onToast('Extra eliminado');
                        }}
                        aria-label={`Eliminar extra ${ex.name}`}
                        className="p-2 text-slate-500 hover:text-rose-400 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: NEVERA / INVENTARIO REAL */}
      {subTab === 'nevera' && (
        <div className="space-y-5">
          <div className="rounded-2xl bg-[#111927] border border-[#223047] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-2xl font-bold text-white">
                Inventario real de nevera y despensa
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Toca cada alimento para marcarlo como consumido o reponerlo en tu próxima compra.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                onResetInventoryChecked();
                onToast('Marcas de nevera reiniciadas');
              }}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Desmarcar todo
            </button>
          </div>

          {/* Add Custom Item Form */}
          <form
            onSubmit={handleAddCustomInvSubmit}
            className="rounded-2xl bg-[#111927] border border-[#223047] p-5 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
          >
            <div className="sm:col-span-5">
              <label htmlFor="inv-name" className="block text-xs font-semibold text-slate-400 mb-1.5">
                Añadir producto a tu nevera
              </label>
              <input
                id="inv-name"
                type="text"
                value={invName}
                onChange={(e) => setInvName(e.target.value)}
                placeholder="Ej. Claras de huevo, pavo 95%..."
                className="w-full min-h-[42px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs text-white outline-none focus:border-emerald-400"
              />
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="inv-qty" className="block text-xs font-semibold text-slate-400 mb-1.5">
                Cantidad
              </label>
              <input
                id="inv-qty"
                type="text"
                value={invQty}
                onChange={(e) => setInvQty(e.target.value)}
                placeholder="Ej. 500 g / 2 packs"
                className="w-full min-h-[42px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs text-white outline-none focus:border-emerald-400"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="inv-cat" className="block text-xs font-semibold text-slate-400 mb-1.5">
                Sección
              </label>
              <select
                id="inv-cat"
                value={invCat}
                onChange={(e) => setInvCat(e.target.value)}
                className="w-full min-h-[42px] rounded-xl bg-[#090e17] border border-[#223047] px-2.5 text-xs text-white outline-none focus:border-emerald-400"
              >
                {INVENTORY_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.category}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                className="w-full min-h-[42px] rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Añadir
              </button>
            </div>
          </form>

          {/* 5 Inventory Categories */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {INVENTORY_CATEGORIES.map((cat) => {
              const customInCat = nutritionState.customInventory
                .map((item, idx) => ({ ...item, originalIdx: idx }))
                .filter((item) => item.cat === cat.id);

              return (
                <section
                  key={cat.id}
                  className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-white">{cat.category}</h3>
                    <span className="text-[11px] font-semibold text-amber-300">{cat.badge}</span>
                  </div>

                  <div className="space-y-1.5">
                    {cat.items.map((item) => {
                      const checked = Boolean(nutritionState.inventoryChecked[item.id]);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => onToggleInventory(item.id)}
                          className={`w-full min-h-[42px] rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                            checked
                              ? 'bg-[#090e17]/50 border-[#223047]/60 opacity-60'
                              : 'bg-[#090e17] border-[#223047] hover:border-slate-500'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                                checked
                                  ? 'bg-emerald-400 border-emerald-400 text-slate-950'
                                  : 'border-slate-500'
                              }`}
                            >
                              {checked && <Check className="w-3 h-3" />}
                            </span>
                            <span
                              className={`text-xs font-medium truncate ${
                                checked ? 'line-through text-slate-500' : 'text-slate-200'
                              }`}
                            >
                              {item.name}
                            </span>
                          </div>
                          <span className="text-[11px] font-mono-num text-slate-400 shrink-0">
                            {item.qty}
                          </span>
                        </button>
                      );
                    })}

                    {customInCat.map((item) => {
                      const key = `custom_${item.name}`;
                      const checked = Boolean(nutritionState.inventoryChecked[key]);
                      return (
                        <div
                          key={`${item.name}_${item.originalIdx}`}
                          className="flex items-center gap-1.5"
                        >
                          <button
                            type="button"
                            onClick={() => onToggleInventory(key)}
                            className={`flex-1 min-h-[42px] rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                              checked
                                ? 'bg-[#090e17]/50 border-[#223047]/60 opacity-60'
                                : 'bg-[#090e17] border-sky-400/35'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                                  checked
                                    ? 'bg-emerald-400 border-emerald-400 text-slate-950'
                                    : 'border-sky-400'
                                }`}
                              >
                                {checked && <Check className="w-3 h-3" />}
                              </span>
                              <span
                                className={`text-xs font-medium truncate ${
                                  checked ? 'line-through text-slate-500' : 'text-white'
                                }`}
                              >
                                {item.name}
                              </span>
                            </div>
                            <span className="text-[11px] font-mono-num text-slate-400 shrink-0">
                              {item.qty}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onRemoveCustomInventory(item.originalIdx);
                              onToast('Producto eliminado');
                            }}
                            aria-label={`Eliminar ${item.name}`}
                            className="min-h-[42px] px-2.5 rounded-xl bg-[#090e17] border border-[#223047] text-slate-500 hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: IMPROVISAR PLATO */}
      {subTab === 'improvisar' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <section className="lg:col-span-8 rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-2xl font-bold text-white">
                  Montar plato improvisado
                </h2>
                <p className="text-xs text-slate-400">
                  Combina tus 25 ingredientes habituales de nevera y calcula macros al segundo.
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddImpRow}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4" /> Ingrediente
              </button>
            </div>

            <div className="space-y-3">
              {impRows.map((row) => {
                const ing =
                  IMPROVISE_CATALOG.find((c) => c.id === row.ingredientId) || IMPROVISE_CATALOG[0];
                const rowKcal = Math.round(ing.kcalPerUnit * row.qty);
                const rowProt = Math.round(ing.protPerUnit * row.qty);

                return (
                  <div
                    key={row.rowId}
                    className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 flex flex-col sm:flex-row sm:items-center gap-3"
                  >
                    <div className="flex-1 min-w-0">
                      <label htmlFor={`ing-${row.rowId}`} className="sr-only">
                        Seleccionar ingrediente
                      </label>
                      <select
                        id={`ing-${row.rowId}`}
                        value={row.ingredientId}
                        onChange={(e) => {
                          const nextIng =
                            IMPROVISE_CATALOG.find((c) => c.id === e.target.value) ||
                            IMPROVISE_CATALOG[0];
                          setImpRows((prev) =>
                            prev.map((r) =>
                              r.rowId === row.rowId
                                ? { ...r, ingredientId: nextIng.id, qty: nextIng.defaultQty }
                                : r
                            )
                          );
                        }}
                        className="w-full min-h-[40px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs font-semibold text-white outline-none focus:border-emerald-400"
                      >
                        {IMPROVISE_CATALOG.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-2">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setImpRows((prev) =>
                              prev.map((r) =>
                                r.rowId === row.rowId
                                  ? { ...r, qty: Math.max(0, Number((r.qty - ing.step).toFixed(2))) }
                                  : r
                              )
                            )
                          }
                          aria-label={`Reducir cantidad de ${ing.label}`}
                          className="w-9 h-9 rounded-lg bg-[#111927] border border-[#223047] text-white font-bold cursor-pointer"
                        >
                          −
                        </button>
                        <span className="min-w-[68px] text-center font-mono-num text-xs font-bold text-white">
                          {row.qty} {ing.unit}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setImpRows((prev) =>
                              prev.map((r) =>
                                r.rowId === row.rowId
                                  ? { ...r, qty: Number((r.qty + ing.step).toFixed(2)) }
                                  : r
                              )
                            )
                          }
                          aria-label={`Aumentar cantidad de ${ing.label}`}
                          className="w-9 h-9 rounded-lg bg-[#111927] border border-[#223047] text-white font-bold cursor-pointer"
                        >
                          +
                        </button>
                      </div>

                      <span className="font-mono-num text-xs text-emerald-400 min-w-[92px] text-right">
                        {rowKcal} kcal · {rowProt}g P
                      </span>

                      {impRows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setImpRows((prev) => prev.filter((r) => r.rowId !== row.rowId))}
                          aria-label={`Quitar ${ing.label}`}
                          className="p-2 text-slate-500 hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="lg:col-span-4 rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
            <div className="flex items-center gap-2 text-emerald-400">
              <Zap className="w-4 h-4" />
              <h3 className="text-sm font-bold text-white">Total del plato</h3>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 text-center">
                <div className="text-[11px] text-slate-400 uppercase font-semibold">Calorías</div>
                <div className="font-mono-num text-2xl font-bold text-emerald-400 mt-1">
                  {impTotals.totalKcal}
                </div>
              </div>
              <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 text-center">
                <div className="text-[11px] text-slate-400 uppercase font-semibold">Proteína</div>
                <div className="font-mono-num text-2xl font-bold text-sky-400 mt-1">
                  {impTotals.totalProt} g
                </div>
              </div>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">{impTotals.summaryName}</p>

            <button
              type="button"
              disabled={impTotals.totalKcal <= 0}
              onClick={() => {
                onAddExtraMeal(selectedDayId, {
                  name: impTotals.summaryName,
                  kcal: impTotals.totalKcal,
                  prot: impTotals.totalProt,
                  source: 'Improvisado',
                });
                onToast(`Sumado al ${activeDay.label} (+${impTotals.totalKcal} kcal)`);
                setSubTab('menu');
              }}
              className="w-full min-h-[46px] rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-40 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Utensils className="w-4 h-4" /> Sumar al {activeDay.label}
            </button>
          </section>
        </div>
      )}

      {/* SUB-TAB 4: ESCÁNER IA DE PLATOS (100% SERVER-SIDE FREE GEMINI) */}
      {subTab === 'escaner' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <section className="lg:col-span-7 rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-emerald-400">
                <Sparkles className="w-4 h-4" />
                <h2 className="font-display text-2xl font-bold text-white">
                  Escáner IA de Platos
                </h2>
              </div>
              <p className="text-xs text-slate-400">
                Haz una foto a tu plato para estimar calorías, proteína e ingredientes automáticamente sin salir de Plan CNP.
              </p>
            </div>

            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => void handlePhotoSelected(e)}
              className="hidden"
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handlePhotoSelected(e)}
              className="hidden"
            />

            {!scanPreview ? (
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="min-h-[116px] rounded-2xl bg-emerald-400/10 border border-emerald-400/40 hover:bg-emerald-400/15 text-emerald-300 flex flex-col items-center justify-center gap-2 p-4 cursor-pointer"
                >
                  <Camera className="w-6 h-6" />
                  <span className="text-xs font-bold">Hacer foto</span>
                  <span className="text-[11px] text-emerald-200/70">Cámara del móvil</span>
                </button>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="min-h-[116px] rounded-2xl bg-[#090e17] border border-[#223047] hover:border-slate-500 text-slate-200 flex flex-col items-center justify-center gap-2 p-4 cursor-pointer"
                >
                  <ImageIcon className="w-6 h-6 text-sky-400" />
                  <span className="text-xs font-bold">Subir de galería</span>
                  <span className="text-[11px] text-slate-400">JPG / PNG / HEIC</span>
                </button>
              </div>
            ) : (
              <div className="relative rounded-xl overflow-hidden border border-[#223047] bg-black">
                <img
                  src={scanPreview}
                  alt="Vista previa del plato seleccionado"
                  className="w-full max-h-64 object-cover"
                />
                <button
                  type="button"
                  onClick={() => {
                    setScanPreview(null);
                    setScanBase64(null);
                    setScanResult(null);
                    setScanError(null);
                  }}
                  className="absolute top-3 right-3 px-3 py-1.5 rounded-lg bg-[#090e17]/90 border border-[#223047] text-xs font-semibold text-white cursor-pointer"
                >
                  Cambiar foto
                </button>
              </div>
            )}

            <div>
              <label htmlFor="scan-note" className="block text-xs font-semibold text-slate-400 mb-1.5">
                Aclaración opcional (ej. &quot;200 g pollo plancha + aceite en spray&quot;)
              </label>
              <input
                id="scan-note"
                type="text"
                value={scanNote}
                onChange={(e) => setScanNote(e.target.value)}
                placeholder="Añade contexto para afinar aún más las calorías..."
                className="w-full min-h-[42px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs text-white outline-none focus:border-emerald-400"
              />
            </div>

            {scanError && (
              <div role="alert" className="rounded-xl bg-rose-500/10 border border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-200">
                {scanError}
              </div>
            )}

            <button
              type="button"
              disabled={!scanBase64 || scanLoading}
              onClick={() => void handleAnalyzePlate()}
              className="w-full min-h-[46px] rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-45 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              {scanLoading ? 'Analizando plato con IA...' : 'Analizar calorías y proteínas'}
            </button>

            {/* Scan Result Card */}
            {scanResult && (
              <div className="rounded-2xl bg-[#090e17] border border-emerald-400/40 p-4 space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-bold uppercase text-emerald-400">Resultado del análisis</div>
                    <h3 className="text-base font-bold text-white mt-0.5">{scanResult.nombre_plato}</h3>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  {[
                    { label: 'Kcal', val: `${scanResult.calorias}`, cls: 'text-emerald-400' },
                    { label: 'Prot', val: `${scanResult.proteina_g}g`, cls: 'text-sky-400' },
                    { label: 'HC', val: `${scanResult.hidratos_g}g`, cls: 'text-amber-300' },
                    { label: 'Grasas', val: `${scanResult.grasas_g}g`, cls: 'text-slate-200' },
                  ].map((m) => (
                    <div key={m.label} className="rounded-xl bg-[#111927] border border-[#223047] p-2.5 text-center">
                      <div className="text-[10px] uppercase font-bold text-slate-400">{m.label}</div>
                      <div className={`font-mono-num text-base font-bold mt-0.5 ${m.cls}`}>{m.val}</div>
                    </div>
                  ))}
                </div>

                {scanResult.consejo_deficit && (
                  <p className="text-xs text-slate-300 leading-relaxed bg-[#111927] border border-[#223047] rounded-xl p-3">
                    {scanResult.consejo_deficit}
                  </p>
                )}

                {scanResult.ingredientes.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold uppercase text-slate-400">Desglose detectado</div>
                    {scanResult.ingredientes.map((ing, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between text-xs py-1 border-b border-[#223047]/60 last:border-b-0"
                      >
                        <span className="text-slate-200">
                          {ing.nombre} <span className="text-slate-400">({ing.peso_g} g)</span>
                        </span>
                        <span className="font-mono-num text-slate-300">
                          {ing.kcal} kcal · {ing.prot_g}g P
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    onAddExtraMeal(selectedDayId, {
                      name: scanResult.nombre_plato,
                      kcal: scanResult.calorias,
                      prot: scanResult.proteina_g,
                      source: 'Escáner IA',
                    });
                    onToast(`Sumado al ${activeDay.label} (+${scanResult.calorias} kcal)`);
                    setSubTab('menu');
                  }}
                  className="w-full min-h-[44px] rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs cursor-pointer"
                >
                  Sumar al {activeDay.label} ({scanResult.calorias} kcal · {scanResult.proteina_g} g P)
                </button>
              </div>
            )}
          </section>

          {/* Scan History */}
          <section className="lg:col-span-5 rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xl font-bold text-white">
                Historial de escaneos ({nutritionState.scanHistory.length})
              </h3>
              {nutritionState.scanHistory.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    onClearScanHistory();
                    onToast('Historial de escaneos limpiado');
                  }}
                  className="text-xs font-semibold text-slate-400 hover:text-rose-400 cursor-pointer"
                >
                  Limpiar
                </button>
              )}
            </div>

            {nutritionState.scanHistory.length === 0 ? (
              <p className="text-xs text-slate-400 py-4">
                Aquí quedarán guardados los platos que escanees para reutilizarlos en un toque.
              </p>
            ) : (
              <div className="space-y-2">
                {nutritionState.scanHistory.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl bg-[#090e17] border border-[#223047] p-3 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">{item.name}</div>
                      <div className="text-[11px] font-mono-num text-slate-400">
                        {item.kcal} kcal · {item.prot}g P · {item.carbs}g HC · {item.fat}g G
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onAddExtraMeal(selectedDayId, {
                          name: item.name,
                          kcal: item.kcal,
                          prot: item.prot,
                          source: 'Escáner IA',
                        });
                        onToast(`Añadido al ${activeDay.label}`);
                      }}
                      className="min-h-[34px] px-2.5 rounded-lg bg-[#172234] border border-[#223047] text-[11px] font-semibold text-emerald-400 hover:text-white shrink-0 cursor-pointer"
                    >
                      + Sumar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Bottom-of-tab Weekly Menu PDF Importer (1-step automatic) */}
      <NutritionPdfImportCard
        hasCustomMenu={hasCustomMenu}
        onResetWeeklyMenu={onResetCustomWeeklyMenu}
        onDistributeWeeklyPdfText={onDistributeWeeklyPdfText}
        onToast={onToast}
      />

      {/* Meal Editor Modal */}
      {editingMeal && (() => {
        const editDay = weeklyMenu.find((d) => d.id === editingMeal.dayId);
        const editSlot = editDay?.meals.find((m) => m.key === editingMeal.mealKey);
        const editBaseOpt = editSlot?.options[editingMeal.variantIdx] || editSlot?.options[0];
        if (!editBaseOpt) return null;

        const savedEdit = resolveMealEditForDate(
          nutritionState.mealEdits,
          editingMeal.dayId,
          editingMeal.mealKey,
          editingMeal.variantIdx,
          editingMeal.dateIso,
          isCurrentWeek
        );
        const resolvedCurrent = resolveEffectiveMealOption(
          editBaseOpt,
          savedEdit,
          nutritionState.customFoods
        );
        const baseDay = WEEKLY_MENU.find((d) => d.id === editingMeal.dayId);
        const baseSlot = baseDay?.meals.find((m) => m.key === editingMeal.mealKey);
        const defaultOpt = baseSlot?.options[editingMeal.variantIdx] || baseSlot?.options[0];
        const canRestore = Boolean(savedEdit) || isMealOptionModified(editBaseOpt, defaultOpt);
        const editDateShort = formatDateShortEs(editingMeal.dateIso);
        const isMealDone = Boolean(
          nutritionState.completedMeals[`${editingMeal.dayId}_${editingMeal.mealKey}`]
        );

        return (
          <MealEditorModal
            dayId={editingMeal.dayId}
            dayLabel={editingMeal.dayLabel}
            dateIso={editingMeal.dateIso}
            dateShort={editDateShort}
            mealKey={editingMeal.mealKey}
            mealTitle={editingMeal.mealTitle}
            optionIndex={editingMeal.variantIdx}
            baseOption={editBaseOpt}
            existingEdit={savedEdit}
            canRestoreDefault={canRestore}
            customFoods={nutritionState.customFoods || []}
            savedMeals={nutritionState.savedMeals || []}
            weeklyMenu={weeklyMenu}
            nutritionState={nutritionState}
            dayTotalsBeforeEdit={dayTotals}
            isMealCompleted={isMealDone}
            currentEffectiveMacros={{
              kcal: resolvedCurrent.option.kcal,
              prot: resolvedCurrent.option.prot,
              carbs: resolvedCurrent.option.carbs,
              fat: resolvedCurrent.option.fat,
            }}
            onAddCustomFood={onAddCustomFood}
            onDeleteCustomFood={onDeleteCustomFood}
            onSaveMealTemplate={onSaveMealTemplate}
            onDeleteMealTemplate={onDeleteMealTemplate}
            onSave={(updated) => {
              onUpdateMealOption(
                editingMeal.dayId,
                editingMeal.mealKey,
                editingMeal.variantIdx,
                updated,
                editingMeal.dateIso
              );
              setEditingMeal(null);
              onToast(
                `${editingMeal.mealTitle} (${editDateShort}): ${updated.kcal} kcal · ${updated.prot}g P · ${updated.carbs ?? 0}g HC · ${updated.fat ?? 0}g G`
              );
            }}
            onRestoreDefault={() => {
              onRestoreMealOption(
                editingMeal.dayId,
                editingMeal.mealKey,
                editingMeal.variantIdx,
                editingMeal.dateIso
              );
              setEditingMeal(null);
              onToast(`${editingMeal.mealTitle} (${editDateShort}) restaurado al menú original`);
            }}
            onClose={() => setEditingMeal(null)}
          />
        );
      })()}
    </div>
  );
};
