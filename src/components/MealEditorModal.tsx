import React, { useMemo, useState } from 'react';
import { Check, Pencil, Plus, RotateCcw, Save, X } from 'lucide-react';
import type { MealOption, MealOptionEdit } from '../types/nutrition';
import {
  buildEditableIngredients,
  estimateIngredientMacros,
  recomputeMealFromIngredients,
  type EditableMealIngredient,
} from '../utils/mealEditor';

interface MealEditorModalProps {
  dayLabel: string;
  mealTitle: string;
  optionIndex: number;
  baseOption: MealOption;
  existingEdit?: MealOptionEdit;
  canRestoreDefault: boolean;
  onSave: (updated: MealOptionEdit) => void;
  onRestoreDefault: () => void;
  onClose: () => void;
}

export const MealEditorModal: React.FC<MealEditorModalProps> = ({
  dayLabel,
  mealTitle,
  optionIndex,
  baseOption,
  existingEdit,
  canRestoreDefault,
  onSave,
  onRestoreDefault,
  onClose,
}) => {
  const initialIngredients = useMemo(
    () => buildEditableIngredients(baseOption, existingEdit),
    [baseOption, existingEdit]
  );

  const initialComputed = useMemo(
    () =>
      recomputeMealFromIngredients(
        baseOption.kcal,
        baseOption.prot,
        initialIngredients,
        baseOption.name
      ),
    [baseOption.kcal, baseOption.prot, baseOption.name, initialIngredients]
  );

  const [ingredients, setIngredients] = useState<EditableMealIngredient[]>(initialIngredients);
  const [manualNameOverride, setManualNameOverride] = useState<boolean>(
    Boolean(existingEdit?.customName)
  );
  const [manualItemsOverride, setManualItemsOverride] = useState<boolean>(false);
  const [manualPrepOverride, setManualPrepOverride] = useState<boolean>(
    Boolean(existingEdit?.customPrep)
  );

  const [name, setName] = useState<string>(() => {
    if (existingEdit?.customName && existingEdit.name.trim()) {
      return existingEdit.name;
    }
    return initialComputed.hasIngredientChanges
      ? initialComputed.autoTitle
      : existingEdit?.name || baseOption.name;
  });

  const [itemsText, setItemsText] = useState<string>(
    existingEdit?.items || initialComputed.items || baseOption.items
  );
  const [prep, setPrep] = useState<string>(() => {
    if (existingEdit?.customPrep) return existingEdit.prep;
    if (initialComputed.removedCount > 0) return '';
    return existingEdit?.prep ?? baseOption.prep;
  });

  const [kcal, setKcal] = useState<number>(
    existingEdit ? existingEdit.kcal : initialComputed.kcal
  );
  const [prot, setProt] = useState<number>(
    existingEdit ? existingEdit.prot : initialComputed.prot
  );
  const [newIngText, setNewIngText] = useState('');
  const [newIngKcal, setNewIngKcal] = useState('');
  const [newIngProt, setNewIngProt] = useState('');

  const applyIngredientList = (
    nextList: EditableMealIngredient[],
    opts?: { resetItemsOverride?: boolean }
  ) => {
    setIngredients(nextList);
    const computed = recomputeMealFromIngredients(
      baseOption.kcal,
      baseOption.prot,
      nextList,
      baseOption.name
    );
    setKcal(computed.kcal);
    setProt(computed.prot);

    if (!manualNameOverride) {
      setName(computed.autoTitle);
    }
    if (opts?.resetItemsOverride || !manualItemsOverride) {
      setItemsText(computed.items);
    }
    if (!manualPrepOverride) {
      setPrep(computed.removedCount > 0 ? '' : baseOption.prep);
    }
  };

  const handleToggleIngredient = (id: string) => {
    const nextList = ingredients.map((ing) =>
      ing.id === id ? { ...ing, included: !ing.included } : ing
    );
    applyIngredientList(nextList);
  };

  const handleAddIngredient = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newIngText.trim();
    if (!trimmed) return;
    const autoEst = estimateIngredientMacros(trimmed);
    const parsedKcal =
      newIngKcal.trim() !== ''
        ? Math.max(0, Math.round(Number(newIngKcal) || 0))
        : autoEst.kcal;
    const parsedProt =
      newIngProt.trim() !== ''
        ? Math.max(0, Math.round(Number(newIngProt) || 0))
        : autoEst.prot;

    const added: EditableMealIngredient = {
      id: `added_${Date.now()}_${ingredients.length}`,
      text: trimmed,
      included: true,
      estKcal: parsedKcal,
      estProt: parsedProt,
      isAdded: true,
    };
    const nextList = [...ingredients, added];
    setManualItemsOverride(false);
    applyIngredientList(nextList, { resetItemsOverride: true });
    setNewIngText('');
    setNewIngKcal('');
    setNewIngProt('');
  };

  const liveComputed = useMemo(
    () =>
      recomputeMealFromIngredients(
        baseOption.kcal,
        baseOption.prot,
        ingredients,
        baseOption.name
      ),
    [baseOption.kcal, baseOption.prot, baseOption.name, ingredients]
  );

  const deltaKcal = kcal - baseOption.kcal;
  const deltaProt = prot - baseOption.prot;
  const hasUnsavedChanges =
    liveComputed.hasIngredientChanges ||
    kcal !== baseOption.kcal ||
    prot !== baseOption.prot ||
    name.trim() !== baseOption.name.trim() ||
    itemsText.trim() !== baseOption.items.trim();

  const handleResetInsideModal = () => {
    if (canRestoreDefault) {
      onRestoreDefault();
      return;
    }
    const fresh = buildEditableIngredients(baseOption);
    setIngredients(fresh);
    setManualNameOverride(false);
    setManualItemsOverride(false);
    setManualPrepOverride(false);
    setName(baseOption.name);
    setItemsText(baseOption.items);
    setPrep(baseOption.prep);
    setKcal(baseOption.kcal);
    setProt(baseOption.prot);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const finalName =
      manualNameOverride && trimmedName
        ? trimmedName
        : liveComputed.hasIngredientChanges
        ? liveComputed.autoTitle
        : trimmedName || baseOption.name;

    const trimmedPrep = prep.trim();
    const finalPrep =
      liveComputed.removedCount > 0
        ? manualPrepOverride && trimmedPrep !== baseOption.prep.trim()
          ? trimmedPrep
          : ''
        : trimmedPrep;

    onSave({
      name: finalName.slice(0, 140),
      customName: manualNameOverride && trimmedName.length > 0,
      kcal: Math.max(0, Math.min(5000, Math.round(kcal || 0))),
      prot: Math.max(0, Math.min(400, Math.round(prot || 0))),
      items: itemsText.trim() || 'Sin ingredientes especificados.',
      prep: finalPrep.slice(0, 300),
      customPrep:
        manualPrepOverride &&
        finalPrep.length > 0 &&
        finalPrep !== baseOption.prep.trim(),
      removedItems: liveComputed.removedItems,
      addedItems: liveComputed.addedItems,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="meal-editor-title"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full max-w-xl max-h-[92vh] overflow-hidden rounded-t-2xl sm:rounded-2xl bg-[#111927] border border-[#223047] shadow-2xl flex flex-col">
        {/* Header */}
        <div className="shrink-0 bg-[#111927] border-b border-[#223047] px-5 py-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-400">
              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                Editar {mealTitle} · {dayLabel} · Opción {optionIndex + 1}
              </span>
            </div>
            <h2
              id="meal-editor-title"
              className="text-base font-bold text-white truncate mt-0.5"
            >
              Ajusta ingredientes o macros reales
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar editor de comida"
            className="w-9 h-9 rounded-xl bg-[#090e17] border border-[#223047] text-slate-300 hover:text-white inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body + Sticky Footer */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {/* Interactive Ingredient Checklist */}
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-white">
                  Toca para quitar o añadir ingredientes
                </span>
                <div className="flex items-center gap-2 text-[11px] font-semibold">
                  {liveComputed.removedCount > 0 && (
                    <span className="text-amber-300">
                      {liveComputed.removedCount} quitado{liveComputed.removedCount === 1 ? '' : 's'}
                    </span>
                  )}
                  {liveComputed.addedCount > 0 && (
                    <span className="text-emerald-300">
                      +{liveComputed.addedCount} añadido{liveComputed.addedCount === 1 ? '' : 's'}
                    </span>
                  )}
                </div>
              </div>
              <p className="text-[11px] text-slate-400">
                Desmarca lo que no comas hoy o añade extras: el título y las kcal/proteínas se recalculan como suma exacta de los ingredientes activos.
              </p>

              <div className="space-y-1.5">
                {ingredients.map((ing) => (
                  <button
                    key={ing.id}
                    type="button"
                    aria-pressed={ing.included}
                    onClick={() => handleToggleIngredient(ing.id)}
                    className={`w-full min-h-[40px] px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      ing.included
                        ? ing.isAdded
                          ? 'bg-emerald-500/10 border-emerald-400/50 text-emerald-100 hover:border-emerald-400'
                          : 'bg-[#111927] border-emerald-400/35 text-slate-100 hover:border-emerald-400/70'
                        : 'bg-[#111927]/40 border-[#223047] text-slate-500'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                          ing.included
                            ? 'bg-emerald-400 border-emerald-400 text-slate-950'
                            : 'border-slate-600'
                        }`}
                      >
                        {ing.included && <Check className="w-3 h-3" />}
                      </span>
                      <span
                        className={`text-xs font-medium ${
                          ing.included ? '' : 'line-through text-slate-500'
                        }`}
                      >
                        {ing.isAdded ? `+ ${ing.text}` : ing.text}
                      </span>
                    </span>
                    <span className="font-mono-num text-[11px] text-slate-400 shrink-0">
                      {ing.estKcal} kcal · {ing.estProt}g P
                    </span>
                  </button>
                ))}
              </div>

              {/* Quick Add Extra Ingredient Row */}
              <div className="pt-2 border-t border-[#223047]/80 flex flex-col sm:flex-row gap-2">
                <label htmlFor="meal-add-ing-text" className="sr-only">
                  Añadir ingrediente a esta comida
                </label>
                <input
                  id="meal-add-ing-text"
                  type="text"
                  value={newIngText}
                  onChange={(e) => setNewIngText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddIngredient(e);
                    }
                  }}
                  placeholder="Añadir algo (ej. 1 plátano, 10 g nueces...)"
                  className="flex-1 min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-emerald-400"
                />
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={0}
                    max={2000}
                    value={newIngKcal}
                    onChange={(e) => setNewIngKcal(e.target.value)}
                    placeholder="kcal"
                    aria-label="Calorías del ingrediente añadido (opcional)"
                    className="w-16 min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] px-2 text-xs text-white font-mono-num placeholder:text-slate-500 outline-none focus:border-emerald-400"
                  />
                  <input
                    type="number"
                    min={0}
                    max={200}
                    value={newIngProt}
                    onChange={(e) => setNewIngProt(e.target.value)}
                    placeholder="g P"
                    aria-label="Proteína del ingrediente añadido (opcional)"
                    className="w-14 min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] px-2 text-xs text-white font-mono-num placeholder:text-slate-500 outline-none focus:border-emerald-400"
                  />
                  <button
                    type="button"
                    onClick={(e) => handleAddIngredient(e)}
                    disabled={!newIngText.trim()}
                    className="min-h-[36px] px-2.5 rounded-lg bg-emerald-400/15 border border-emerald-400/45 hover:bg-emerald-400 hover:text-slate-950 disabled:opacity-40 text-emerald-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Añadir
                  </button>
                </div>
              </div>
            </div>

            {/* Macros Manual Fine-Tuning */}
            <div className="space-y-1.5">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <label
                      htmlFor="meal-edit-kcal"
                      className="text-[11px] font-bold uppercase tracking-wider text-slate-400"
                    >
                      Calorías (kcal)
                    </label>
                    {deltaKcal !== 0 && (
                      <span
                        className={`font-mono-num text-[11px] font-bold ${
                          deltaKcal < 0 ? 'text-emerald-400' : 'text-amber-300'
                        }`}
                      >
                        {deltaKcal > 0 ? `+${deltaKcal}` : deltaKcal}
                      </span>
                    )}
                  </div>
                  <input
                    id="meal-edit-kcal"
                    type="number"
                    min={0}
                    max={5000}
                    value={kcal}
                    onChange={(e) => setKcal(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-3 text-sm font-mono-num font-bold text-emerald-400 outline-none focus:border-emerald-400"
                  />
                </div>

                <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <label
                      htmlFor="meal-edit-prot"
                      className="text-[11px] font-bold uppercase tracking-wider text-slate-400"
                    >
                      Proteína (g)
                    </label>
                    {deltaProt !== 0 && (
                      <span
                        className={`font-mono-num text-[11px] font-bold ${
                          deltaProt >= 0 ? 'text-sky-400' : 'text-amber-300'
                        }`}
                      >
                        {deltaProt > 0 ? `+${deltaProt}g` : `${deltaProt}g`}
                      </span>
                    )}
                  </div>
                  <input
                    id="meal-edit-prot"
                    type="number"
                    min={0}
                    max={400}
                    value={prot}
                    onChange={(e) => setProt(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-3 text-sm font-mono-num font-bold text-sky-400 outline-none focus:border-sky-400"
                  />
                </div>
              </div>
              {liveComputed.hasIngredientChanges && (
                <p className="text-[11px] text-slate-400 px-0.5">
                  Total calculado como suma exacta de los {liveComputed.activeItems.length} ingrediente{liveComputed.activeItems.length === 1 ? '' : 's'} activo{liveComputed.activeItems.length === 1 ? '' : 's'}.
                </p>
              )}
            </div>

            {/* Name & Full Ingredients Text */}
            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label
                    htmlFor="meal-edit-name"
                    className="block text-xs font-semibold text-slate-300"
                  >
                    Título de la comida (opcional)
                  </label>
                  {manualNameOverride && (
                    <button
                      type="button"
                      onClick={() => {
                        setManualNameOverride(false);
                        setName(liveComputed.autoTitle);
                      }}
                      className="text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer"
                    >
                      Auto-generar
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
                  placeholder={liveComputed.autoTitle}
                  maxLength={140}
                  className="w-full min-h-[38px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs text-white outline-none focus:border-emerald-400"
                />
              </div>

              <div>
                <label
                  htmlFor="meal-edit-items"
                  className="block text-xs font-semibold text-slate-300 mb-1"
                >
                  Detalle de alimentos activos
                </label>
                <textarea
                  id="meal-edit-items"
                  rows={2}
                  value={itemsText}
                  onChange={(e) => {
                    setManualItemsOverride(true);
                    setItemsText(e.target.value);
                  }}
                  maxLength={500}
                  className="w-full rounded-xl bg-[#090e17] border border-[#223047] px-3 py-2 text-xs text-slate-200 outline-none focus:border-emerald-400 resize-none"
                />
              </div>

              <div>
                <label
                  htmlFor="meal-edit-prep"
                  className="block text-xs font-semibold text-slate-300 mb-1"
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
                  placeholder={
                    liveComputed.removedCount > 0
                      ? 'Nota original oculta al quitar ingredientes (escribe aquí si quieres añadir una propia)'
                      : 'Instrucción rápida de preparación...'
                  }
                  maxLength={300}
                  className="w-full min-h-[38px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs text-slate-300 placeholder:text-slate-500 outline-none focus:border-emerald-400"
                />
              </div>
            </div>
          </div>

          {/* Sticky Actions Footer */}
          <div className="shrink-0 bg-[#111927] border-t border-[#223047] px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
            {canRestoreDefault || hasUnsavedChanges ? (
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
                className="min-h-[40px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Save className="w-3.5 h-3.5" />
                Guardar cambios
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
