import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  Flame,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  RotateCcw,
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
  ImproviseRow,
  NutritionDayId,
  NutritionStateData,
  PlateScanResult,
} from '../types/nutrition';
import type { AthleteProfile } from '../types/training';
import {
  computeDayNutritionTotals,
  computeImproviseTotals,
  getTodayNutritionDayId,
} from '../utils/nutritionMath';
import { getTodayISO } from '../utils/trainingMath';

type NutritionSubTab = 'menu' | 'nevera' | 'improvisar' | 'escaner';

interface NutritionWorkspaceProps {
  profile: AthleteProfile;
  nutritionState: NutritionStateData;
  todayBurnedKcal: number;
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
  todayBurnedKcal,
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
  onToast,
}) => {
  const todayDayId = getTodayNutritionDayId();
  const [subTab, setSubTab] = useState<NutritionSubTab>('menu');
  const [selectedDayId, setSelectedDayId] = useState<NutritionDayId>(todayDayId);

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

  const activeDay = useMemo(
    () => WEEKLY_MENU.find((d) => d.id === selectedDayId) || WEEKLY_MENU[0],
    [selectedDayId]
  );

  const dayTotals = useMemo(
    () =>
      computeDayNutritionTotals(selectedDayId, nutritionState, {
        targetKcal: profile.targetKcal,
        targetProt: profile.targetProteinG,
        burnedKcal: selectedDayId === todayDayId ? todayBurnedKcal : 0,
      }),
    [selectedDayId, nutritionState, profile.targetKcal, profile.targetProteinG, todayDayId, todayBurnedKcal]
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

  return (
    <div className="space-y-5">
      {/* Header + Sub-tabs */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-400">
            Plan Déficit {profile.targetKcal.toLocaleString('es-ES')} kcal · Objetivo {profile.targetProteinG} g proteína/día
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white mt-0.5">
            Nutrición & Nevera Real
          </h1>
        </div>

        <div
          role="tablist"
          aria-label="Secciones de nutrición"
          className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#111927] border border-[#223047] self-start sm:self-auto"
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
              className={`min-h-[38px] px-3 sm:px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                subTab === t.id
                  ? 'bg-emerald-400 text-slate-950 font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* 7-Day Selector Strip (visible on Menú & Improvisar & Escáner so Edu knows which day he's logging to) */}
      <div
        role="tablist"
        aria-label="Días de la semana de nutrición"
        className="grid grid-cols-7 gap-1.5 sm:gap-2"
      >
        {WEEKLY_MENU.map((day) => {
          const isSelected = day.id === selectedDayId;
          const isToday = day.id === todayDayId;
          const completedSlots = day.meals.filter(
            (m) => nutritionState.completedMeals[`${day.id}_${m.key}`]
          ).length;

          return (
            <button
              key={day.id}
              role="tab"
              type="button"
              aria-selected={isSelected}
              onClick={() => setSelectedDayId(day.id)}
              className={`min-h-[54px] rounded-xl border px-1 py-1.5 flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-emerald-400/15 border-emerald-400 text-white'
                  : 'bg-[#111927] border-[#223047] text-slate-400 hover:text-slate-200'
              }`}
            >
              <span className="text-xs font-bold">{day.short}</span>
              <span className="text-[10px] font-mono-num text-slate-400">
                {completedSlots}/4
              </span>
              {isToday && (
                <span className="text-[9px] font-bold text-emerald-400 leading-none">HOY</span>
              )}
            </button>
          );
        })}
      </div>

      {/* SUB-TAB 1: MENÚ */}
      {subTab === 'menu' && (
        <div className="space-y-5">
          {/* Daily Macros Summary + Live Burned Kcal Bridge */}
          <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-2xl font-bold text-white">
                  {activeDay.label} · {activeDay.workout}
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Plan del día: {dayTotals.plannedKcal} kcal · {dayTotals.plannedProt} g proteína
                </p>
              </div>
              <div className="flex items-center gap-2">
                {dayTotals.burnedKcal > 0 && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-400/12 border border-sky-400/35 text-xs font-semibold text-sky-300 font-mono-num">
                    <Flame className="w-3.5 h-3.5 text-sky-400" />
                    Entreno hoy: −{dayTotals.burnedKcal} kcal
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onResetDay(selectedDayId);
                    onToast(`${activeDay.label} reiniciado`);
                  }}
                  aria-label={`Reiniciar registro del ${activeDay.label}`}
                  className="min-h-[36px] px-3 rounded-lg bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-400 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reiniciar día
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Calories bar */}
              <div className="rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-2">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-400">Calorías consumidas</span>
                  <span className="font-mono-num text-base font-bold text-white">
                    {dayTotals.eatenKcal} / {dayTotals.kcalTarget} kcal
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-[#1a2538] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      dayTotals.eatenKcal > dayTotals.kcalTarget ? 'bg-amber-400' : 'bg-emerald-400'
                    }`}
                    style={{ width: `${dayTotals.kcalPct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono-num">
                  <span>
                    {dayTotals.remainingKcal >= 0
                      ? `Restan ${dayTotals.remainingKcal} kcal`
                      : `Exceso de +${Math.abs(dayTotals.remainingKcal)} kcal`}
                  </span>
                  {dayTotals.burnedKcal > 0 && (
                    <span className="text-sky-400">Neto tras entreno: {dayTotals.netKcal} kcal</span>
                  )}
                </div>
              </div>

              {/* Protein bar */}
              <div className="rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-2">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-400">Proteína diaria</span>
                  <span className="font-mono-num text-base font-bold text-sky-400">
                    {dayTotals.eatenProt} / {dayTotals.protTarget} g
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-[#1a2538] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-sky-400 transition-all"
                    style={{ width: `${dayTotals.protPct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono-num">
                  <span>
                    {dayTotals.remainingProt > 0
                      ? `Faltan ${dayTotals.remainingProt} g para llegar a ${dayTotals.protTarget} g`
                      : 'Objetivo proteico cumplido'}
                  </span>
                  <span>{dayTotals.completedCount}/4 tomas</span>
                </div>
              </div>
            </div>

            {/* Day fridge alert */}
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-3 text-xs text-amber-200 leading-relaxed flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {activeDay.alert.replace(/^[\p{Extended_Pictographic}\uFE0F\u200D]+\s*/u, '')}
              </span>
            </div>
          </section>

          {/* 4 Meal Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {activeDay.meals.map((meal) => {
              const key = `${activeDay.id}_${meal.key}`;
              const variantIdx = nutritionState.mealVariants[key] || 0;
              const opt = meal.options[variantIdx] || meal.options[0];
              const isDone = Boolean(nutritionState.completedMeals[key]);

              return (
                <article
                  key={meal.key}
                  className={`rounded-2xl border p-5 flex flex-col justify-between gap-4 transition-colors ${
                    isDone
                      ? 'bg-emerald-500/[0.08] border-emerald-400/50'
                      : 'bg-[#111927] border-[#223047]'
                  }`}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                        {meal.title} · Opción {variantIdx + 1}/{meal.options.length}
                      </span>
                      <span className="font-mono-num text-xs font-bold text-emerald-400">
                        {opt.kcal} kcal · {opt.prot} g P
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-white leading-snug">{opt.name}</h3>
                    <p className="text-xs text-slate-300 leading-relaxed">{opt.items}</p>
                    <p className="text-[11px] text-slate-400 italic leading-relaxed">{opt.prep}</p>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        onToggleMeal(activeDay.id, meal.key);
                        onToast(isDone ? `${meal.title} desmarcado` : `${meal.title} completado (+${opt.kcal} kcal)`);
                      }}
                      className={`flex-1 min-h-[42px] px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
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
                      onClick={() => {
                        onCycleVariant(activeDay.id, meal.key);
                        onToast(`Opción cambiada en ${meal.title}`);
                      }}
                      aria-label={`Cambiar opción de ${meal.title}`}
                      className="min-h-[42px] px-3.5 rounded-xl bg-[#090e17] border border-[#223047] text-slate-300 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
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
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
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

            {/* Extras & scanned plates */}
            <section className="lg:col-span-5 rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3">
              <div className="flex items-center justify-between">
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
              {extrasForDay.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">
                  Sin extras añadidos el {activeDay.label}. Usa <strong className="text-slate-200">Improvisar</strong> o <strong className="text-slate-200">Escáner IA</strong> para sumar platos fuera de menú.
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
    </div>
  );
};
