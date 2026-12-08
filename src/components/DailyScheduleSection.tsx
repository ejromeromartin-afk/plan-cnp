import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronUp,
  GripVertical,
  Layers,
  MoreVertical,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ScheduleBlock,
  ScheduleBlockStatus,
  ScheduleCategory,
  WeeklyScheduleData,
} from '../types/schedule';
import type { DayKey } from '../types/training';
import {
  formatCompactDuration,
  groupConsecutiveScheduleBlocks,
  hasGroupableConsecutiveBlocks,
  summarizeDayCompletion,
  type GroupedScheduleEntry,
} from '../utils/scheduleGrouping';
import { getBlockStatus } from '../utils/scheduleMetrics';
import {
  addMinutesToHHMM,
  DEFAULT_CATEGORY_DURATION_MIN,
  sortScheduleBlocks,
} from '../utils/scheduleUtils';
import {
  computeDropTargetIndex,
  LONG_PRESS_DURATION_MS,
  LONG_PRESS_MOVE_TOLERANCE_PX,
  mapEntryReorderToBlockRange,
  shouldCancelLongPress,
} from '../utils/dragReorderMath';
import {
  GeminiSchedulePanel,
  SCHEDULE_CATEGORY_META,
} from './GeminiSchedulePanel';

interface DailyScheduleSectionProps {
  selectedDayKey: DayKey;
  selectedDayLabel: string;
  schedule: WeeklyScheduleData;
  onSetBlockStatus: (dayKey: DayKey, blockId: string, status: ScheduleBlockStatus) => void;
  onAddBlock: (
    dayKey: DayKey,
    input: { start: string; end: string; title: string; category: ScheduleCategory; note: string }
  ) => void;
  onUpdateBlock: (
    dayKey: DayKey,
    blockId: string,
    input: { start: string; end: string; title: string; category: ScheduleCategory; note: string }
  ) => void;
  onDeleteBlock: (dayKey: DayKey, blockId: string) => void;
  onReorderBlocks: (
    dayKey: DayKey,
    fromIndex: number,
    toIndex: number,
    blockCount?: number
  ) => void;
  onResetDay: (dayKey: DayKey) => void;
  onApplyAiDay: (dayKey: DayKey, blocks: ScheduleBlock[], summary: string) => void;
  onApplyAiWeek: (days: Record<DayKey, ScheduleBlock[]>, summary: string) => void;
  onToast: (msg: string) => void;
}

export const DailyScheduleSection: React.FC<DailyScheduleSectionProps> = ({
  selectedDayKey,
  selectedDayLabel,
  schedule,
  onSetBlockStatus,
  onAddBlock,
  onUpdateBlock,
  onDeleteBlock,
  onReorderBlocks,
  onResetDay,
  onApplyAiDay,
  onApplyAiWeek,
  onToast,
}) => {
  const blocks = useMemo(
    () => sortScheduleBlocks(schedule.days[selectedDayKey] || []),
    [schedule.days, selectedDayKey]
  );

  const completion = useMemo(() => summarizeDayCompletion(blocks), [blocks]);
  const canGroup = useMemo(() => hasGroupableConsecutiveBlocks(blocks), [blocks]);

  // Mobile-agile UI modes: arrow reorder controls hidden by default; consecutive grouping ON by default
  const [reorderMode, setReorderMode] = useState(false);
  const [groupConsecutive, setGroupConsecutive] = useState(true);
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);

  // Pointer & touch drag-and-drop reorder state (always available directly on Hoy blocks)
  const [dragFromEntryIdx, setDragFromEntryIdx] = useState<number | null>(null);
  const [dragOverEntryIdx, setDragOverEntryIdx] = useState<number | null>(null);
  const rowRefs = useRef<Array<HTMLDivElement | null>>([]);
  const suppressClickUntilRef = useRef<number>(0);

  // Add / edit form state & inline daily Gemini toggle
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [geminiOpen, setGeminiOpen] = useState(false);
  const [fStart, setFStart] = useState('12:00');
  const [fEnd, setFEnd] = useState('13:00');
  const [fTitle, setFTitle] = useState('');
  const [fCategory, setFCategory] = useState<ScheduleCategory>('estudio');
  const [fNote, setFNote] = useState('');

  const effectiveGrouping = groupConsecutive && !reorderMode;
  const entries = useMemo(
    () => groupConsecutiveScheduleBlocks(blocks, effectiveGrouping),
    [blocks, effectiveGrouping]
  );
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  const dragSessionRef = useRef<{
    pointerId: number;
    entryIdx: number;
    targetIdx: number;
    startX: number;
    startY: number;
    active: boolean;
    timerId: number | null;
    cleanup: (() => void) | null;
  } | null>(null);

  const cancelActiveDragSession = useCallback(() => {
    const sess = dragSessionRef.current;
    if (!sess) return;
    if (sess.timerId !== null) {
      window.clearTimeout(sess.timerId);
    }
    sess.cleanup?.();
    dragSessionRef.current = null;
    setDragFromEntryIdx(null);
    setDragOverEntryIdx(null);
  }, []);

  useEffect(() => {
    return () => {
      cancelActiveDragSession();
    };
  }, [cancelActiveDragSession, selectedDayKey]);

  const startPointerDragSession = useCallback(
    (
      e: React.PointerEvent,
      entryIdx: number,
      immediate: boolean
    ) => {
      if (editingId !== null || adding) return;
      if (entriesRef.current.length <= 1) return;
      // Only primary mouse button or touch/pen
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      // Cancel any stale session first
      cancelActiveDragSession();

      const pointerId = e.pointerId;
      const startX = e.clientX;
      const startY = e.clientY;
      const isTouchLike = e.pointerType === 'touch' || e.pointerType === 'pen';

      const activateDrag = () => {
        const sess = dragSessionRef.current;
        if (!sess || sess.pointerId !== pointerId || sess.active) return;
        sess.active = true;
        sess.timerId = null;
        setOpenMenuKey(null);
        setDragFromEntryIdx(entryIdx);
        setDragOverEntryIdx(entryIdx);
        if (isTouchLike && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate(25);
          } catch {
            // Ignore vibration errors on unsupported browsers
          }
        }
      };

      const onWindowPointerMove = (moveEvt: PointerEvent) => {
        const sess = dragSessionRef.current;
        if (!sess || sess.pointerId !== moveEvt.pointerId) return;

        if (!sess.active) {
          if (
            shouldCancelLongPress(
              sess.startX,
              sess.startY,
              moveEvt.clientX,
              moveEvt.clientY,
              LONG_PRESS_MOVE_TOLERANCE_PX
            )
          ) {
            cancelActiveDragSession();
          }
          return;
        }

        // Prevent text selection / scroll interference while dragging
        if (moveEvt.cancelable) moveEvt.preventDefault();

        // Gentle edge auto-scroll so user can move blocks across tall schedules
        const edgeMargin = 68;
        if (moveEvt.clientY < edgeMargin) {
          window.scrollBy({ top: -10, behavior: 'auto' });
        } else if (moveEvt.clientY > window.innerHeight - edgeMargin) {
          window.scrollBy({ top: 10, behavior: 'auto' });
        }

        const currentEntries = entriesRef.current;
        const rects = currentEntries.map((_, i) => {
          const el = rowRefs.current[i];
          if (!el) return { top: 0, height: 56 };
          const r = el.getBoundingClientRect();
          return { top: r.top, height: r.height };
        });

        const nextTarget = computeDropTargetIndex(moveEvt.clientY, rects, sess.entryIdx);
        if (nextTarget !== sess.targetIdx) {
          sess.targetIdx = nextTarget;
          setDragOverEntryIdx(nextTarget);
        }
      };

      const onWindowTouchMove = (touchEvt: TouchEvent) => {
        const sess = dragSessionRef.current;
        if (sess?.active && touchEvt.cancelable) {
          touchEvt.preventDefault();
        }
      };

      const finishDrag = (endEvt: PointerEvent, commitReorder: boolean) => {
        const sess = dragSessionRef.current;
        if (!sess || sess.pointerId !== endEvt.pointerId) return;

        const wasActive = sess.active;
        const fromIdx = sess.entryIdx;
        const toIdx = sess.targetIdx;

        cancelActiveDragSession();

        if (wasActive) {
          suppressClickUntilRef.current = Date.now() + 280;
          if (commitReorder && fromIdx !== toIdx) {
            const slices = entriesRef.current.map((en) => ({
              firstBlockIndex: en.firstBlockIndex,
              blockCount: en.blocks.length,
            }));
            const mapped = mapEntryReorderToBlockRange(slices, fromIdx, toIdx);
            if (mapped) {
              onReorderBlocks(
                selectedDayKey,
                mapped.fromIndex,
                mapped.toIndex,
                mapped.blockCount
              );
              onToast('Bloque reordenado · horario actualizado');
            }
          }
        }
      };

      const onWindowPointerUp = (upEvt: PointerEvent) => finishDrag(upEvt, true);
      const onWindowPointerCancel = (cancelEvt: PointerEvent) => finishDrag(cancelEvt, false);

      window.addEventListener('pointermove', onWindowPointerMove, { passive: false });
      window.addEventListener('touchmove', onWindowTouchMove, { passive: false });
      window.addEventListener('pointerup', onWindowPointerUp);
      window.addEventListener('pointercancel', onWindowPointerCancel);

      const cleanup = () => {
        window.removeEventListener('pointermove', onWindowPointerMove);
        window.removeEventListener('touchmove', onWindowTouchMove);
        window.removeEventListener('pointerup', onWindowPointerUp);
        window.removeEventListener('pointercancel', onWindowPointerCancel);
      };

      dragSessionRef.current = {
        pointerId,
        entryIdx,
        targetIdx: entryIdx,
        startX,
        startY,
        active: false,
        timerId: null,
        cleanup,
      };

      if (immediate) {
        activateDrag();
      } else {
        dragSessionRef.current.timerId = window.setTimeout(activateDrag, LONG_PRESS_DURATION_MS);
      }
    },
    [adding, cancelActiveDragSession, editingId, onReorderBlocks, onToast, selectedDayKey]
  );

  const openAddForm = () => {
    setGeminiOpen(false);
    setEditingId(null);
    setOpenMenuKey(null);
    const defaultStart = '17:00';
    setFStart(defaultStart);
    setFCategory('estudio');
    setFEnd(addMinutesToHHMM(defaultStart, DEFAULT_CATEGORY_DURATION_MIN.estudio));
    setFTitle('');
    setFNote('');
    setAdding(true);
  };

  const openEditForm = (blk: ScheduleBlock) => {
    setGeminiOpen(false);
    setAdding(false);
    setOpenMenuKey(null);
    setEditingId(blk.id);
    setFStart(blk.start);
    setFEnd(blk.end);
    setFTitle(blk.title);
    setFCategory(blk.category);
    setFNote(blk.note);
  };

  const toggleGeminiPanel = () => {
    setAdding(false);
    setEditingId(null);
    setOpenMenuKey(null);
    setGeminiOpen((prev) => !prev);
  };

  const handleToggleReorderMode = () => {
    setOpenMenuKey(null);
    setEditingId(null);
    setAdding(false);
    setReorderMode((prev) => !prev);
  };

  const handleStartTimeChange = (nextStart: string) => {
    setFStart(nextStart);
    if (adding) {
      setFEnd(addMinutesToHHMM(nextStart, DEFAULT_CATEGORY_DURATION_MIN[fCategory]));
    }
  };

  const handleCategoryChange = (nextCat: ScheduleCategory) => {
    setFCategory(nextCat);
    if (adding) {
      setFEnd(addMinutesToHHMM(fStart, DEFAULT_CATEGORY_DURATION_MIN[nextCat]));
    }
  };

  const handleSaveForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fTitle.trim()) {
      onToast('Escribe un título para el bloque');
      return;
    }
    const payload = {
      start: fStart,
      end: fEnd,
      title: fTitle.trim(),
      category: fCategory,
      note: fNote.trim(),
    };
    if (adding) {
      onAddBlock(selectedDayKey, payload);
      setAdding(false);
      onToast(`Bloque añadido al ${selectedDayLabel}`);
    } else if (editingId) {
      onUpdateBlock(selectedDayKey, editingId, payload);
      setEditingId(null);
      onToast('Bloque actualizado');
    }
  };

  const handleQuickToggleEntry = (entry: GroupedScheduleEntry) => {
    const nextStatus: ScheduleBlockStatus = entry.status === 'done' ? 'pending' : 'done';
    for (const blk of entry.blocks) {
      onSetBlockStatus(selectedDayKey, blk.id, nextStatus);
    }
  };

  const handleSetEntryStatus = (entry: GroupedScheduleEntry, nextStatus: ScheduleBlockStatus) => {
    for (const blk of entry.blocks) {
      onSetBlockStatus(selectedDayKey, blk.id, nextStatus);
    }
    setOpenMenuKey(null);
  };

  const handleDeleteEntry = (entry: GroupedScheduleEntry) => {
    for (const blk of entry.blocks) {
      onDeleteBlock(selectedDayKey, blk.id);
    }
    setOpenMenuKey(null);
    onToast(entry.isGrouped ? `${entry.blocks.length} bloques eliminados` : 'Bloque eliminado');
  };

  const handleRowInfoClick = (entryKey: string) => {
    if (Date.now() < suppressClickUntilRef.current) return;
    setOpenMenuKey((prev) => (prev === entryKey ? null : entryKey));
  };

  const renderInlineEditForm = (blkId: string) => (
    <form
      key={`edit-${blkId}`}
      onSubmit={handleSaveForm}
      className="rounded-xl bg-[#090e17] border border-sky-400/50 p-3 space-y-2.5"
    >
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-bold text-sky-300 uppercase tracking-wide">
          Editar bloque
        </span>
        <button
          type="button"
          onClick={() => setEditingId(null)}
          aria-label="Cancelar edición"
          className="text-slate-400 hover:text-white p-1 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <label className="block">
          <span className="text-[10px] font-semibold text-slate-400">Inicio</span>
          <input
            type="time"
            value={fStart}
            onChange={(e) => setFStart(e.target.value)}
            className="mt-1 w-full min-h-[38px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] font-mono-num text-xs text-white"
            required
          />
        </label>
        <label className="block">
          <span className="text-[10px] font-semibold text-slate-400">Fin</span>
          <input
            type="time"
            value={fEnd}
            onChange={(e) => setFEnd(e.target.value)}
            className="mt-1 w-full min-h-[38px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] font-mono-num text-xs text-white"
            required
          />
        </label>
        <label className="block col-span-2">
          <span className="text-[10px] font-semibold text-slate-400">Categoría</span>
          <select
            value={fCategory}
            onChange={(e) => setFCategory(e.target.value as ScheduleCategory)}
            className="mt-1 w-full min-h-[38px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] text-xs text-white"
          >
            <option value="estudio">Estudio</option>
            <option value="entreno">Entreno</option>
            <option value="comida">Comida</option>
            <option value="trayecto">Trayecto</option>
            <option value="descanso">Descanso</option>
          </select>
        </label>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <input
          type="text"
          value={fTitle}
          onChange={(e) => setFTitle(e.target.value)}
          placeholder="Título"
          className="w-full min-h-[38px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-xs text-white"
          required
        />
        <input
          type="text"
          value={fNote}
          onChange={(e) => setFNote(e.target.value)}
          placeholder="Nota opcional"
          className="w-full min-h-[38px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-xs text-white"
        />
      </div>

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => setEditingId(null)}
          className="min-h-[36px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-xs text-slate-300 cursor-pointer"
        >
          Cancelar
        </button>
        <button
          type="submit"
          className="min-h-[36px] px-3.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold cursor-pointer"
        >
          Guardar
        </button>
      </div>
    </form>
  );

  return (
    <section
      data-testid="daily-schedule-section"
      className="rounded-2xl bg-[#111927] border border-[#223047] p-3 sm:p-4 space-y-3"
    >
      {/* Compact Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-2 min-w-0">
          <h2 className="font-display text-base sm:text-lg font-bold tracking-tight text-white truncate">
            Horario · {selectedDayLabel}
          </h2>
          <span className="font-mono-num text-[11px] text-slate-400 shrink-0">
            {completion.done}/{completion.total}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={openAddForm}
            data-testid="hoy-add-block-btn"
            className="min-h-[34px] px-2.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Añadir</span>
          </button>

          <button
            type="button"
            onClick={handleToggleReorderMode}
            data-testid="hoy-reorder-toggle-btn"
            aria-pressed={reorderMode}
            className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
              reorderMode
                ? 'bg-sky-400/20 border-sky-400 text-sky-200'
                : 'bg-[#090e17] border-[#223047] text-slate-300 hover:text-white hover:border-slate-500'
            }`}
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
            <span>{reorderMode ? 'Listo' : 'Ordenar'}</span>
          </button>

          {!reorderMode && (
            <button
              type="button"
              onClick={() => setGroupConsecutive((v) => !v)}
              data-testid="hoy-group-toggle-btn"
              aria-pressed={groupConsecutive}
              title={
                canGroup
                  ? 'Agrupar franjas consecutivas iguales'
                  : 'Agrupación automática activa cuando hay franjas iguales seguidas'
              }
              className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                groupConsecutive
                  ? 'bg-emerald-500/12 border-emerald-400/40 text-emerald-300'
                  : 'bg-[#090e17] border-[#223047] text-slate-400 hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span className="hidden xs:inline sm:inline">Agrupar</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleGeminiPanel}
            className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
              geminiOpen
                ? 'bg-sky-400/20 border-sky-400 text-sky-200'
                : 'bg-[#090e17] border-[#223047] text-sky-300 hover:border-sky-400/60'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>IA</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onResetDay(selectedDayKey);
              onToast(`Horario del ${selectedDayLabel} restaurado`);
            }}
            aria-label={`Restaurar horario de ${selectedDayLabel}`}
            title="Restaurar horario base del día"
            className="min-h-[34px] min-w-[34px] rounded-lg bg-[#090e17] border border-[#223047] text-slate-400 hover:text-white inline-flex items-center justify-center cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Reorder mode hint banner (only when user explicitly toggles "Ordenar") */}
      {reorderMode && (
        <div
          data-testid="hoy-reorder-banner"
          className="rounded-xl bg-sky-500/10 border border-sky-400/35 px-3 py-2 flex items-center justify-between gap-2 text-xs text-sky-200"
        >
          <span>Modo ordenar activo · Arrastra o usa las flechas para mover bloques.</span>
          <button
            type="button"
            onClick={() => setReorderMode(false)}
            className="font-bold text-sky-300 hover:text-white shrink-0 cursor-pointer"
          >
            Terminar
          </button>
        </div>
      )}

      {/* Inline Daily Gemini Schedule Assistant (collapsible) */}
      {geminiOpen && (
        <GeminiSchedulePanel
          mode="day-only"
          selectedDayKey={selectedDayKey}
          schedule={schedule}
          onApplyAiWeek={(days, summary) => {
            onApplyAiWeek(days, summary);
            setGeminiOpen(false);
          }}
          onApplyAiDay={(dk, nextBlocks, summary) => {
            onApplyAiDay(dk, nextBlocks, summary);
            setGeminiOpen(false);
          }}
          onClose={() => setGeminiOpen(false)}
          onToast={onToast}
        />
      )}

      {/* Add Block Form */}
      {adding && (
        <form
          onSubmit={handleSaveForm}
          className="rounded-xl bg-[#090e17] border border-sky-400/50 p-3 space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-sky-300 uppercase tracking-wide">
              Nuevo bloque · {selectedDayLabel}
            </span>
            <button
              type="button"
              onClick={() => setAdding(false)}
              aria-label="Cerrar formulario"
              className="text-slate-400 hover:text-white p-1 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <label className="block">
              <span className="text-[10px] font-semibold text-slate-400">Inicio</span>
              <input
                type="time"
                value={fStart}
                onChange={(e) => handleStartTimeChange(e.target.value)}
                className="mt-1 w-full min-h-[38px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] font-mono-num text-xs text-white"
                required
              />
            </label>
            <label className="block">
              <span className="text-[10px] font-semibold text-slate-400">Fin</span>
              <input
                type="time"
                value={fEnd}
                onChange={(e) => setFEnd(e.target.value)}
                className="mt-1 w-full min-h-[38px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] font-mono-num text-xs text-white"
                required
              />
            </label>
            <label className="block col-span-2">
              <span className="text-[10px] font-semibold text-slate-400">Categoría</span>
              <select
                value={fCategory}
                onChange={(e) => handleCategoryChange(e.target.value as ScheduleCategory)}
                className="mt-1 w-full min-h-[38px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] text-xs text-white"
              >
                <option value="estudio">Estudio (1h)</option>
                <option value="entreno">Entreno (1h 30m)</option>
                <option value="comida">Comida (45m)</option>
                <option value="trayecto">Trayecto (30m)</option>
                <option value="descanso">Descanso (1h)</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              value={fTitle}
              onChange={(e) => setFTitle(e.target.value)}
              placeholder="Ej: Biblioteca (Tema 9)"
              className="w-full min-h-[38px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-xs text-white"
              required
            />
            <input
              type="text"
              value={fNote}
              onChange={(e) => setFNote(e.target.value)}
              placeholder="Nota opcional"
              className="w-full min-h-[38px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-xs text-white"
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setAdding(false)}
              className="min-h-[36px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-xs text-slate-300 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="min-h-[36px] px-3.5 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold cursor-pointer"
            >
              Añadir bloque
            </button>
          </div>
        </form>
      )}

      {/* Compact Single-Row Schedule List */}
      {entries.length === 0 ? (
        <div className="rounded-xl bg-[#090e17] border border-dashed border-[#223047] p-5 text-center text-xs text-slate-400">
          Sin bloques en {selectedDayLabel}. Pulsa «Añadir» o «IA» para crear tu horario.
        </div>
      ) : (
        <div
          className={`space-y-1.5 ${dragFromEntryIdx !== null ? 'select-none' : ''}`}
          data-testid="hoy-schedule-list"
        >
          {entries.map((entry, entryIdx) => {
            const meta = SCHEDULE_CATEGORY_META[entry.category] || SCHEDULE_CATEGORY_META.estudio;
            const isEditingInside = editingId !== null && entry.blocks.some((b) => b.id === editingId);
            const isMenuOpen = openMenuKey === entry.key;
            const idx = entry.firstBlockIndex;
            const isDraggingThis = dragFromEntryIdx === entryIdx;
            const showDropLineAbove =
              dragFromEntryIdx !== null &&
              dragOverEntryIdx === entryIdx &&
              dragFromEntryIdx > entryIdx;
            const showDropLineBelow =
              dragFromEntryIdx !== null &&
              dragOverEntryIdx === entryIdx &&
              dragFromEntryIdx < entryIdx;

            if (isEditingInside && editingId) {
              return renderInlineEditForm(editingId);
            }

            const rowBg =
              entry.status === 'done'
                ? 'bg-emerald-500/[0.06] border-emerald-500/25'
                : entry.status === 'missed'
                ? 'bg-rose-500/[0.06] border-rose-500/30'
                : 'bg-[#090e17] border-[#223047] hover:border-[#2e405e]';

            return (
              <div
                key={entry.key}
                ref={(el) => {
                  rowRefs.current[entryIdx] = el;
                }}
                className="relative"
              >
                {showDropLineAbove && (
                  <div
                    data-testid="hoy-drop-indicator"
                    aria-hidden="true"
                    className="h-1 rounded-full bg-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.85)] mb-1.5 transition-all"
                  />
                )}

                <div
                  data-testid="hoy-schedule-row"
                  data-dragging={isDraggingThis ? 'true' : 'false'}
                  onPointerDown={(e) => {
                    // Ignore clicks originating inside interactive controls (buttons, forms, inputs, drag handle)
                    const target = e.target as HTMLElement | null;
                    if (
                      target?.closest(
                        '[data-no-longpress="true"], input, select, textarea, form'
                      )
                    ) {
                      return;
                    }
                    startPointerDragSession(e, entryIdx, false);
                  }}
                  className={`rounded-xl border transition-all duration-150 ${rowBg} ${
                    isDraggingThis
                      ? 'scale-[1.02] shadow-2xl shadow-sky-950/70 border-sky-400 ring-2 ring-sky-400/50 bg-[#101e33] z-20 relative select-none touch-none'
                      : dragFromEntryIdx !== null && dragOverEntryIdx === entryIdx
                      ? 'border-sky-400/60 bg-sky-500/[0.06]'
                      : ''
                  }`}
                >
                  {/* Compact Primary Single Row */}
                  <div className="flex items-center gap-1.5 sm:gap-2 px-2 sm:px-3 py-2">
                    {/* Always-available discreet lateral grip handle (immediate mouse/touch drag) */}
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        data-testid="hoy-drag-handle"
                        data-no-longpress="true"
                        aria-label={`Arrastrar para reordenar ${entry.title}`}
                        title="Arrastra para reordenar (o mantén pulsado el bloque)"
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          startPointerDragSession(e, entryIdx, true);
                        }}
                        onClick={(e) => e.preventDefault()}
                        className={`min-h-[40px] min-w-[26px] rounded-lg inline-flex items-center justify-center touch-none select-none cursor-grab active:cursor-grabbing transition-colors ${
                          isDraggingThis
                            ? 'text-sky-300 bg-sky-400/15'
                            : 'text-slate-600 hover:text-slate-300'
                        }`}
                      >
                        <GripVertical className="w-4 h-4" />
                      </button>

                      {/* Accessible Up/Down buttons when "Ordenar" toolbar mode is active */}
                      {reorderMode && (
                        <div
                          data-testid="hoy-reorder-controls"
                          data-no-longpress="true"
                          className="flex flex-col"
                        >
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => onReorderBlocks(selectedDayKey, idx, idx - 1)}
                            aria-label={`Subir ${entry.title}`}
                            className="p-0.5 text-slate-400 hover:text-sky-300 disabled:opacity-25 cursor-pointer"
                          >
                            <ChevronUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === blocks.length - 1}
                            onClick={() => onReorderBlocks(selectedDayKey, idx, idx + 1)}
                            aria-label={`Bajar ${entry.title}`}
                            className="p-0.5 text-slate-400 hover:text-sky-300 disabled:opacity-25 cursor-pointer"
                          >
                            <ChevronDown className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Main Compact Info Area — Single line on sm+, tight 2-line scan on 390px */}
                    <button
                      type="button"
                      onClick={() => handleRowInfoClick(entry.key)}
                      className="flex-1 min-w-0 text-left cursor-pointer py-0.5 select-none"
                    >
                    <div className="flex flex-col sm:flex-row sm:items-center sm:gap-2.5 min-w-0">
                      {/* Time + Duration + Category Dot/Label */}
                      <div className="flex items-center gap-1.5 shrink-0 text-[11px] leading-tight whitespace-nowrap">
                        <span className="font-mono-num font-bold text-slate-300 whitespace-nowrap">
                          {entry.start}–{entry.end}
                        </span>
                        <span className="text-slate-600">·</span>
                        <span className="font-mono-num text-slate-400 whitespace-nowrap">
                          {entry.durationLabel}
                        </span>
                        <span className="text-slate-600">·</span>
                        <span
                          className={`inline-flex items-center gap-1 font-medium whitespace-nowrap ${meta.text}`}
                        >
                          <span
                            aria-hidden="true"
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${meta.bar}`}
                          />
                          {meta.short}
                        </span>
                        {entry.isGrouped && (
                          <span className="font-mono-num text-[10px] font-semibold text-sky-300/90 whitespace-nowrap">
                            ×{entry.blocks.length}
                          </span>
                        )}
                      </div>

                      {/* Activity Title */}
                      <div className="flex items-center gap-1.5 min-w-0 mt-0.5 sm:mt-0">
                        <span
                          className={`text-[13.5px] sm:text-sm font-semibold truncate ${
                            entry.status === 'done'
                              ? 'line-through text-slate-400'
                              : entry.status === 'missed'
                              ? 'text-rose-200'
                              : 'text-white'
                          }`}
                        >
                          {entry.title}
                        </span>
                        {entry.status === 'missed' && (
                          <span className="text-[10px] font-semibold text-rose-400 shrink-0">
                            · No hecho
                          </span>
                        )}
                      </div>
                    </div>
                  </button>

                    {/* Right Action Zone: One-Tap Quick Check (44px target) + Discrete Menu */}
                    <div data-no-longpress="true" className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleQuickToggleEntry(entry)}
                      data-testid="hoy-quick-check-btn"
                      aria-label={
                        entry.status === 'done'
                          ? `Desmarcar ${entry.title}`
                          : `Marcar ${entry.title} como completado`
                      }
                      aria-pressed={entry.status === 'done'}
                      className={`min-h-[44px] min-w-[44px] rounded-xl border inline-flex items-center justify-center transition-colors cursor-pointer ${
                        entry.status === 'done'
                          ? 'bg-emerald-400 border-emerald-300 text-slate-950'
                          : entry.status === 'missed'
                          ? 'bg-rose-500/10 border-rose-400/50 text-rose-300 hover:border-emerald-400/60 hover:text-emerald-300'
                          : 'bg-[#111927] border-[#293954] text-slate-400 hover:border-emerald-400/70 hover:text-emerald-300'
                      }`}
                    >
                      <Check className="w-4 h-4 stroke-[2.5]" />
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setOpenMenuKey((prev) => (prev === entry.key ? null : entry.key))
                      }
                      aria-label={`Opciones de ${entry.title}`}
                      aria-expanded={isMenuOpen}
                      className={`min-h-[40px] min-w-[34px] rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer ${
                        isMenuOpen
                          ? 'bg-[#1a2538] text-white'
                          : 'text-slate-500 hover:text-slate-200 hover:bg-[#141e30]'
                      }`}
                    >
                      <MoreVertical className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Compact Expandable Action / Sub-Slot Drawer (only on tap) */}
                {isMenuOpen && (
                  <div
                    data-no-longpress="true"
                    className="border-t border-[#1e2c42] px-3 py-2.5 bg-[#0c1320] rounded-b-xl space-y-2.5"
                  >
                    {entry.note && (
                      <p className="text-[11px] text-slate-400 leading-relaxed">{entry.note}</p>
                    )}

                    {/* Individual sub-blocks when grouped */}
                    {entry.isGrouped && (
                      <div className="space-y-1">
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                          Franjas agrupadas ({entry.blocks.length})
                        </div>
                        {entry.blocks.map((sub) => {
                          const subStatus = getBlockStatus(sub);
                          return (
                            <div
                              key={sub.id}
                              className="flex items-center justify-between gap-2 rounded-lg bg-[#090e17] border border-[#1d2a40] px-2.5 py-1.5"
                            >
                              <div className="flex items-center gap-2 min-w-0 text-[11px]">
                                <span className="font-mono-num text-slate-300 font-semibold shrink-0">
                                  {sub.start}–{sub.end}
                                </span>
                                <span className="font-mono-num text-slate-500 shrink-0">
                                  {formatCompactDuration(sub.start, sub.end)}
                                </span>
                                {sub.note && (
                                  <span className="text-slate-400 truncate">{sub.note}</span>
                                )}
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    onSetBlockStatus(
                                      selectedDayKey,
                                      sub.id,
                                      subStatus === 'done' ? 'pending' : 'done'
                                    )
                                  }
                                  aria-label={`Completar franja ${sub.start}`}
                                  className={`min-h-[32px] min-w-[32px] rounded-md border inline-flex items-center justify-center cursor-pointer ${
                                    subStatus === 'done'
                                      ? 'bg-emerald-400 border-emerald-300 text-slate-950'
                                      : 'bg-[#111927] border-[#26354f] text-slate-400 hover:text-emerald-300'
                                  }`}
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditForm(sub)}
                                  aria-label={`Editar franja ${sub.start}`}
                                  className="min-h-[32px] min-w-[32px] rounded-md bg-[#111927] border border-[#26354f] text-slate-300 hover:text-white inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onDeleteBlock(selectedDayKey, sub.id);
                                    onToast('Franja eliminada');
                                  }}
                                  aria-label={`Eliminar franja ${sub.start}`}
                                  className="min-h-[32px] min-w-[32px] rounded-md bg-[#111927] border border-[#26354f] text-slate-400 hover:text-rose-300 inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Compact Action Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            handleSetEntryStatus(
                              entry,
                              entry.status === 'missed' ? 'pending' : 'missed'
                            )
                          }
                          className={`min-h-[34px] px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                            entry.status === 'missed'
                              ? 'bg-rose-400 border-rose-300 text-slate-950'
                              : 'bg-[#111927] border-[#26354f] text-rose-300 hover:border-rose-400/60'
                          }`}
                        >
                          <X className="w-3.5 h-3.5" />
                          {entry.status === 'missed' ? 'Quitar no hecho' : 'No hecho'}
                        </button>

                        {!entry.isGrouped && (
                          <button
                            type="button"
                            onClick={() => openEditForm(entry.blocks[0])}
                            className="min-h-[34px] px-2.5 rounded-lg bg-[#111927] border border-[#26354f] text-[11px] font-semibold text-slate-200 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            Editar
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => handleDeleteEntry(entry)}
                        className="min-h-[34px] px-2.5 rounded-lg bg-[#111927] border border-[#26354f] text-[11px] font-semibold text-slate-400 hover:text-rose-300 hover:border-rose-400/50 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {entry.isGrouped ? 'Borrar grupo' : 'Eliminar'}
                      </button>
                    </div>
                  </div>
                )}
                </div>

                {showDropLineBelow && (
                  <div
                    data-testid="hoy-drop-indicator"
                    aria-hidden="true"
                    className="h-1 rounded-full bg-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.85)] mt-1.5 transition-all"
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
