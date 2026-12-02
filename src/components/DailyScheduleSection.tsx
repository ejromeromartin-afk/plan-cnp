import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  GripVertical,
  Loader2,
  Mic,
  MicOff,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AiScheduleProposal,
  ScheduleBlock,
  ScheduleBlockStatus,
  ScheduleCategory,
  WeeklyScheduleData,
} from '../types/schedule';
import type { DayKey } from '../types/training';
import { getBlockStatus } from '../utils/scheduleMetrics';
import {
  addMinutesToHHMM,
  DAY_LABELS_ES,
  DEFAULT_CATEGORY_DURATION_MIN,
  ORDERED_DAY_KEYS,
  sanitizeAiScheduleResponse,
  timeToMinutes,
} from '../utils/scheduleUtils';

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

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
  onReorderBlocks: (dayKey: DayKey, fromIndex: number, toIndex: number) => void;
  onResetDay: (dayKey: DayKey) => void;
  onApplyAiWeek: (days: Record<DayKey, ScheduleBlock[]>, summary: string) => void;
  onToast: (msg: string) => void;
}

const CATEGORY_META: Record<
  ScheduleCategory,
  { label: string; bar: string; text: string; bg: string }
> = {
  entreno: {
    label: 'Entreno (1 h)',
    bar: 'bg-emerald-400',
    text: 'text-emerald-300',
    bg: 'bg-emerald-500/12 border-emerald-500/35',
  },
  estudio: {
    label: 'Estudio (1 h)',
    bar: 'bg-sky-400',
    text: 'text-sky-300',
    bg: 'bg-sky-500/12 border-sky-500/35',
  },
  comida: {
    label: 'Comida (1 h)',
    bar: 'bg-amber-400',
    text: 'text-amber-300',
    bg: 'bg-amber-500/12 border-amber-500/35',
  },
  trayecto: {
    label: 'Trayecto (30 m)',
    bar: 'bg-indigo-400',
    text: 'text-indigo-300',
    bg: 'bg-indigo-500/12 border-indigo-500/35',
  },
  ducha: {
    label: 'Ducha (30 m)',
    bar: 'bg-teal-400',
    text: 'text-teal-300',
    bg: 'bg-teal-500/12 border-teal-500/35',
  },
  personal: {
    label: 'Personal / Imprevisto',
    bar: 'bg-violet-400',
    text: 'text-violet-300',
    bg: 'bg-violet-500/12 border-violet-500/35',
  },
  descanso: {
    label: 'Descanso (30 m)',
    bar: 'bg-slate-400',
    text: 'text-slate-300',
    bg: 'bg-slate-500/12 border-slate-500/35',
  },
};

const QUICK_PROMPTS = [
  'Esta semana trabajo de 08:00 a 15:00 de lunes a viernes. Encaja entreno y estudio por la tarde.',
  'Tengo academia los martes y jueves de 17:00 a 20:00, prioriza estudio por la mañana.',
  'El miércoles tengo médico a las 11:00 y el sábado solo puedo estudiar hasta las 13:00.',
];

function formatDurationBadge(start: string, end: string): string {
  const mins = Math.max(0, timeToMinutes(end) - timeToMinutes(start));
  if (mins === 60) return '1 h';
  if (mins > 60 && mins % 60 === 0) return `${mins / 60} h`;
  if (mins > 60) return `${Math.floor(mins / 60)}h ${mins % 60}m`;
  return `${mins} min`;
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
  onApplyAiWeek,
  onToast,
}) => {
  const blocks = schedule.days[selectedDayKey] || [];
  const doneCount = blocks.filter((b) => getBlockStatus(b) === 'done').length;
  const missedCount = blocks.filter((b) => getBlockStatus(b) === 'missed').length;
  const pendingCount = Math.max(0, blocks.length - doneCount - missedCount);

  // Drag-and-drop reorder state
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  // Add / edit form state
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fStart, setFStart] = useState('12:00');
  const [fEnd, setFEnd] = useState('13:00');
  const [fTitle, setFTitle] = useState('');
  const [fCategory, setFCategory] = useState<ScheduleCategory>('estudio');
  const [fNote, setFNote] = useState('');

  // Gemini weekly planner state
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiProposal, setAiProposal] = useState<AiScheduleProposal | null>(null);
  const [previewDay, setPreviewDay] = useState<DayKey>(selectedDayKey);

  // Voice dictation state
  const speechSupported = Boolean(getSpeechRecognitionCtor());
  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [autoSendVoice, setAutoSendVoice] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const latestPromptRef = useRef('');
  latestPromptRef.current = aiPrompt;
  const autoSendVoiceRef = useRef(false);
  autoSendVoiceRef.current = autoSendVoice;

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, []);

  const openAddForm = () => {
    setEditingId(null);
    const defaultStart = '17:00';
    setFStart(defaultStart);
    setFCategory('estudio');
    setFEnd(addMinutesToHHMM(defaultStart, DEFAULT_CATEGORY_DURATION_MIN.estudio));
    setFTitle('');
    setFNote('');
    setAdding(true);
  };

  const openEditForm = (blk: ScheduleBlock) => {
    setAdding(false);
    setEditingId(blk.id);
    setFStart(blk.start);
    setFEnd(blk.end);
    setFTitle(blk.title);
    setFCategory(blk.category);
    setFNote(blk.note);
  };

  const handleCategoryChange = (nextCat: ScheduleCategory) => {
    setFCategory(nextCat);
    if (!editingId) {
      const dur = DEFAULT_CATEGORY_DURATION_MIN[nextCat] || 60;
      setFEnd(addMinutesToHHMM(fStart, dur));
    }
  };

  const handleStartChange = (nextStart: string) => {
    setFStart(nextStart);
    if (!editingId && /^\d{2}:\d{2}$/.test(nextStart)) {
      const dur = DEFAULT_CATEGORY_DURATION_MIN[fCategory] || 60;
      setFEnd(addMinutesToHHMM(nextStart, dur));
    }
  };

  const handleSaveForm = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!fTitle.trim()) return;
    if (editingId) {
      onUpdateBlock(selectedDayKey, editingId, {
        start: fStart,
        end: fEnd,
        title: fTitle,
        category: fCategory,
        note: fNote,
      });
      setEditingId(null);
      onToast('Bloque actualizado en el horario');
    } else {
      onAddBlock(selectedDayKey, {
        start: fStart,
        end: fEnd,
        title: fTitle,
        category: fCategory,
        note: fNote,
      });
      setAdding(false);
      onToast('Bloque añadido al horario');
    }
  };

  const handleDropOnIndex = (targetIdx: number) => {
    if (dragIndex !== null && dragIndex !== targetIdx) {
      onReorderBlocks(selectedDayKey, dragIndex, targetIdx);
      onToast('Orden del horario reajustado');
    }
    setDragIndex(null);
    setDragOverIndex(null);
  };

  const handleGenerateAiWeek = async (overridePrompt?: string) => {
    const trimmed = (overridePrompt ?? aiPrompt).trim();
    if (!trimmed || aiLoading) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const currentWeekSummary = ORDERED_DAY_KEYS.map((dk) => {
        const list = (schedule.days[dk] || [])
          .map((b) => `${b.start}-${b.end} ${b.title} (${b.category})`)
          .join('; ');
        return `${DAY_LABELS_ES[dk]}: ${list}`;
      }).join('\n');

      const resp = await fetch('/api/ai-schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userPrompt: trimmed,
          currentWeekSummary,
        }),
      });
      const json = (await resp.json()) as {
        ok?: boolean;
        data?: { summary?: string; days?: Array<{ dayKey?: string; blocks?: Array<Partial<ScheduleBlock>> }> };
        error?: string;
      };
      if (!resp.ok || !json.ok || !json.data) {
        throw new Error(json.error || 'No se pudo generar el horario con Gemini.');
      }
      const cleanProposal = sanitizeAiScheduleResponse(json.data, schedule.days);
      setAiProposal(cleanProposal);
      setPreviewDay(selectedDayKey);
      onToast('Propuesta semanal de Gemini lista');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Error contactando con Gemini.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleToggleVoiceDictation = () => {
    setVoiceError(null);
    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore stop errors
      }
      setIsListening(false);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceError(
        'Este navegador no soporta dictado por voz nativo. Usa Chrome, Edge o Safari moderno.'
      );
      return;
    }

    try {
      const recognition = new Ctor();
      recognition.lang = 'es-ES';
      recognition.continuous = true;
      recognition.interimResults = true;

      let capturedFinal = '';

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        let interim = '';
        let newlyFinal = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const res = event.results[i];
          const text = res[0]?.transcript || '';
          if (res.isFinal) {
            newlyFinal += `${text.trim()} `;
          } else {
            interim += text;
          }
        }
        if (newlyFinal.trim()) {
          capturedFinal += newlyFinal;
          setAiPrompt((prev) => {
            const base = prev.trim();
            const merged = base ? `${base} ${newlyFinal.trim()}` : newlyFinal.trim();
            latestPromptRef.current = merged.slice(0, 1200);
            return latestPromptRef.current;
          });
        }
        setInterimTranscript(interim.trim());
      };

      recognition.onerror = (event: { error?: string }) => {
        const code = event?.error || '';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setVoiceError('Permiso de micrófono denegado. Actívalo en el navegador para dictar.');
        } else if (code !== 'no-speech' && code !== 'aborted') {
          setVoiceError(`Error de dictado (${code || 'micrófono'}). Inténtalo de nuevo.`);
        }
        setIsListening(false);
        setInterimTranscript('');
      };

      recognition.onend = () => {
        setIsListening(false);
        setInterimTranscript('');
        if (autoSendVoiceRef.current && (capturedFinal.trim() || latestPromptRef.current.trim())) {
          void handleGenerateAiWeek(latestPromptRef.current);
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
      onToast('Escuchando en español... dicta tus horarios de estudio y entreno');
    } catch {
      setVoiceError('No se pudo iniciar el micrófono.');
      setIsListening(false);
    }
  };

  return (
    <section
      aria-label="Horario del día y planificador semanal con IA"
      className="rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-5"
    >
      {/* Schedule Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sky-400">
            <Clock className="w-4 h-4" aria-hidden="true" />
            <h2 className="font-display text-xl font-bold text-white">
              Horario automático · {selectedDayLabel}
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            <span className="text-emerald-400 font-semibold">{doneCount} hechos</span>
            {' · '}
            <span className="text-rose-400 font-semibold">{missedCount} no hechos</span>
            {' · '}
            <span>{pendingCount} pendientes</span>
            {' · Arrastra la marquita '}
            <span className="text-slate-200 font-semibold">⋮⋮</span>
            {' o usa las flechas para reordenar'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openAddForm}
            className="min-h-[38px] px-3.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Añadir bloque
          </button>
          <button
            type="button"
            onClick={() => {
              onResetDay(selectedDayKey);
              onToast(`Horario automático de ${selectedDayLabel} restaurado`);
            }}
            className="min-h-[38px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-slate-300 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Restaurar día
          </button>
        </div>
      </div>

      {/* Add / Edit Inline Form */}
      {(adding || editingId) && (
        <form
          onSubmit={handleSaveForm}
          className="rounded-xl bg-[#090e17] border border-sky-400/50 p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-sky-300">
              {editingId ? 'Editar bloque del horario' : `Añadir bloque o imprevisto · ${selectedDayLabel}`}
            </span>
            <button
              type="button"
              onClick={() => {
                setAdding(false);
                setEditingId(null);
              }}
              aria-label="Cancelar edición"
              className="text-slate-400 hover:text-white p-1 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Inicio</label>
              <input
                type="time"
                value={fStart}
                onChange={(e) => handleStartChange(e.target.value)}
                required
                className="w-full min-h-[40px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-sm font-mono-num text-white outline-none focus:border-sky-400"
              />
            </div>
            <div>
              <label className="text-[11px] text-slate-400 block mb-1">Fin</label>
              <input
                type="time"
                value={fEnd}
                onChange={(e) => setFEnd(e.target.value)}
                required
                className="w-full min-h-[40px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-sm font-mono-num text-white outline-none focus:border-sky-400"
              />
            </div>
            <div className="col-span-2">
              <label className="text-[11px] text-slate-400 block mb-1">Categoría (auto-duración)</label>
              <select
                value={fCategory}
                onChange={(e) => handleCategoryChange(e.target.value as ScheduleCategory)}
                className="w-full min-h-[40px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-sm text-white outline-none focus:border-sky-400"
              >
                {(Object.keys(CATEGORY_META) as ScheduleCategory[]).map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_META[c].label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="text"
              value={fTitle}
              onChange={(e) => setFTitle(e.target.value)}
              placeholder="Ej. Estudio Tema 8 / Trayecto / Ducha / Comida..."
              required
              maxLength={100}
              className="w-full min-h-[42px] rounded-lg bg-[#111927] border border-[#223047] px-3 text-sm text-white placeholder:text-slate-500 outline-none focus:border-sky-400"
            />
            <input
              type="text"
              value={fNote}
              onChange={(e) => setFNote(e.target.value)}
              placeholder="Nota opcional (ubicación, detalle...)"
              maxLength={180}
              className="w-full min-h-[42px] rounded-lg bg-[#111927] border border-[#223047] px-3 text-sm text-white placeholder:text-slate-500 outline-none focus:border-sky-400"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setAdding(false);
                setEditingId(null);
              }}
              className="min-h-[38px] px-4 rounded-lg bg-[#111927] border border-[#223047] text-xs font-semibold text-slate-300 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="min-h-[38px] px-4 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold cursor-pointer"
            >
              {editingId ? 'Guardar cambios' : 'Añadir al día'}
            </button>
          </div>
        </form>
      )}

      {/* Timeline List with Drag Handle ("marquita") + Up/Down Touch Controls + Hecho/No hecho */}
      <div className="space-y-2">
        {blocks.length === 0 ? (
          <div className="rounded-xl bg-[#090e17] border border-dashed border-[#223047] p-5 text-center text-xs text-slate-400">
            No hay bloques para {selectedDayLabel}. Pulsa «Añadir bloque» o «Restaurar día».
          </div>
        ) : (
          blocks.map((blk, idx) => {
            const meta = CATEGORY_META[blk.category] || CATEGORY_META.personal;
            const status = getBlockStatus(blk);
            const isDone = status === 'done';
            const isMissed = status === 'missed';
            const isDragging = dragIndex === idx;
            const isDragOver = dragOverIndex === idx && dragIndex !== null && dragIndex !== idx;
            const durationLabel = formatDurationBadge(blk.start, blk.end);

            return (
              <div
                key={blk.id}
                draggable
                onDragStart={(e) => {
                  setDragIndex(idx);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', String(idx));
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverIndex !== idx) setDragOverIndex(idx);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  handleDropOnIndex(idx);
                }}
                onDragEnd={() => {
                  setDragIndex(null);
                  setDragOverIndex(null);
                }}
                className={`rounded-xl border p-2.5 sm:p-3 flex flex-col sm:flex-row sm:items-center gap-2.5 transition-all ${
                  isDragOver
                    ? 'border-sky-400 ring-2 ring-sky-400/40 bg-sky-500/10'
                    : isDragging
                    ? 'opacity-50 border-sky-400/60 bg-[#090e17]'
                    : isDone
                    ? 'bg-emerald-500/8 border-emerald-500/35'
                    : isMissed
                    ? 'bg-rose-500/8 border-rose-500/35'
                    : 'bg-[#090e17] border-[#223047] hover:border-slate-600/80'
                }`}
              >
                <div className="flex items-center gap-2.5 flex-1 min-w-0">
                  {/* Reorder Drag Handle ("marquita") + Touch Up/Down Arrows */}
                  <div className="flex items-center gap-0.5 shrink-0">
                    <div
                      title="Arrastra para mover este bloque"
                      aria-label={`Arrastrar para reordenar: ${blk.title}`}
                      className="w-7 h-9 rounded-lg bg-[#111927] border border-[#223047] text-slate-400 hover:text-sky-300 hover:border-sky-400/50 flex items-center justify-center cursor-grab active:cursor-grabbing select-none"
                    >
                      <GripVertical className="w-4 h-4" />
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => onReorderBlocks(selectedDayKey, idx, idx - 1)}
                        aria-label={`Subir ${blk.title}`}
                        className="w-5 h-4 rounded bg-[#111927] border border-[#223047] text-slate-400 hover:text-white disabled:opacity-25 flex items-center justify-center cursor-pointer"
                      >
                        <ChevronUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === blocks.length - 1}
                        onClick={() => onReorderBlocks(selectedDayKey, idx, idx + 1)}
                        aria-label={`Bajar ${blk.title}`}
                        className="w-5 h-4 rounded bg-[#111927] border border-[#223047] text-slate-400 hover:text-white disabled:opacity-25 flex items-center justify-center cursor-pointer"
                      >
                        <ChevronDown className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  <div
                    className={`w-1 self-stretch rounded-full shrink-0 ${
                      isDone ? 'bg-emerald-400' : isMissed ? 'bg-rose-400' : meta.bar
                    }`}
                    aria-hidden="true"
                  />

                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-mono-num text-xs font-bold text-slate-200">
                        {blk.start} – {blk.end}
                      </span>
                      <span className="font-mono-num text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#111927] border border-[#223047] text-slate-300">
                        {durationLabel}
                      </span>
                      <span className={`text-[11px] font-semibold ${meta.text}`}>
                        {meta.label.split(' (')[0]}
                      </span>
                      {isDone && (
                        <span className="text-[10px] font-bold text-emerald-300 uppercase tracking-wide">
                          · Hecho
                        </span>
                      )}
                      {isMissed && (
                        <span className="text-[10px] font-bold text-rose-300 uppercase tracking-wide">
                          · No hecho
                        </span>
                      )}
                    </div>
                    <div
                      className={`text-sm font-semibold mt-0.5 ${
                        isDone
                          ? 'line-through text-slate-300'
                          : isMissed
                          ? 'line-through text-rose-200/80'
                          : 'text-white'
                      }`}
                    >
                      {blk.title}
                    </div>
                    {blk.note && (
                      <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">{blk.note}</p>
                    )}
                  </div>
                </div>

                {/* Tactile Hecho / No hecho + Edit / Delete */}
                <div className="flex items-center justify-between sm:justify-end gap-1.5 shrink-0">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onSetBlockStatus(selectedDayKey, blk.id, isDone ? 'pending' : 'done')
                      }
                      aria-pressed={isDone}
                      aria-label={`Marcar como hecho: ${blk.title}`}
                      className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        isDone
                          ? 'bg-emerald-400 border-emerald-400 text-slate-950'
                          : 'bg-[#111927] border-[#223047] text-slate-300 hover:border-emerald-400/60 hover:text-emerald-300'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      Hecho
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onSetBlockStatus(selectedDayKey, blk.id, isMissed ? 'pending' : 'missed')
                      }
                      aria-pressed={isMissed}
                      aria-label={`Marcar como no hecho: ${blk.title}`}
                      className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        isMissed
                          ? 'bg-rose-500 border-rose-400 text-white'
                          : 'bg-[#111927] border-[#223047] text-slate-300 hover:border-rose-400/60 hover:text-rose-300'
                      }`}
                    >
                      <X className="w-3.5 h-3.5 shrink-0" />
                      No hecho
                    </button>
                  </div>

                  <div className="flex items-center gap-1 ml-1">
                    <button
                      type="button"
                      onClick={() => openEditForm(blk)}
                      aria-label={`Editar ${blk.title}`}
                      className="w-8 h-8 rounded-lg bg-[#111927] border border-[#223047] text-slate-400 hover:text-white flex items-center justify-center cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteBlock(selectedDayKey, blk.id);
                        onToast('Bloque eliminado');
                      }}
                      aria-label={`Eliminar ${blk.title}`}
                      className="w-8 h-8 rounded-lg bg-[#111927] border border-[#223047] text-slate-400 hover:text-rose-400 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Bottom of Schedule: Gemini AI Weekly Schedule Assistant with Voice Dictation */}
      <div className="pt-4 border-t border-[#223047] space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-amber-300">
              <Sparkles className="w-4 h-4" aria-hidden="true" />
              <h3 className="text-sm font-bold text-white">
                Planificador Semanal con IA Gemini (Texto o Voz)
              </h3>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Dicta por voz o escribe tus turnos, gustos, citas o imprevistos y Gemini reorganiza tus bloques (1 h estudio/entreno/comidas · 30 min trayecto/ducha).
            </p>
          </div>

          <button
            type="button"
            onClick={handleToggleVoiceDictation}
            className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-2 shrink-0 transition-colors cursor-pointer ${
              isListening
                ? 'bg-rose-500 border-rose-400 text-white animate-pulse'
                : 'bg-[#090e17] border-amber-400/50 text-amber-300 hover:bg-amber-400/10'
            }`}
          >
            {isListening ? (
              <>
                <MicOff className="w-4 h-4" /> Detener dictado
              </>
            ) : (
              <>
                <Mic className="w-4 h-4" /> Dictar por voz
              </>
            )}
          </button>
        </div>

        {/* Live Voice Status & Auto-Send Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoSendVoice}
              onChange={(e) => setAutoSendVoice(e.target.checked)}
              className="rounded border-[#223047] bg-[#090e17] accent-amber-400"
            />
            <span>Enviar automáticamente a Gemini al terminar de dictar</span>
          </label>
          {!speechSupported && (
            <span className="text-amber-300/90">
              Dictado disponible en Chrome, Edge y Safari moderno
            </span>
          )}
        </div>

        {isListening && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-400/40 px-3.5 py-2.5 text-xs text-rose-100 flex items-center gap-2.5">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-400 animate-ping shrink-0" />
            <div className="min-w-0">
              <strong className="text-rose-200">Escuchando (es-ES):</strong>{' '}
              {interimTranscript || 'Habla con naturalidad sobre tus horarios de estudio y entreno...'}
            </div>
          </div>
        )}

        {voiceError && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-400/40 px-3 py-2 text-xs text-amber-200">
            {voiceError}
          </div>
        )}

        {schedule.aiSummary && !aiProposal && (
          <div className="rounded-xl bg-sky-500/10 border border-sky-400/30 p-3 text-xs text-sky-200 leading-relaxed">
            <strong className="text-sky-300">Última organización IA:</strong> {schedule.aiSummary}
          </div>
        )}

        <div className="flex flex-wrap gap-1.5">
          {QUICK_PROMPTS.map((q, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setAiPrompt(q)}
              className="text-left text-[11px] px-2.5 py-1.5 rounded-lg bg-[#090e17] border border-[#223047] text-slate-300 hover:border-amber-400/50 hover:text-white transition-colors cursor-pointer"
            >
              «{q.slice(0, 62)}...»
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <textarea
            rows={2}
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            placeholder="Pulsa «Dictar por voz» o escribe: Ej. Esta semana quiero entrenar fuerza a las 18:00, correr martes y jueves temprano y meter 4 h de Edupol por la mañana..."
            maxLength={1200}
            className="flex-1 rounded-xl bg-[#090e17] border border-[#223047] p-3 text-sm text-white placeholder:text-slate-500 outline-none focus:border-amber-400 resize-none"
          />
          <button
            type="button"
            onClick={() => void handleGenerateAiWeek()}
            disabled={aiLoading || !aiPrompt.trim()}
            className="min-h-[48px] sm:w-52 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-2 shrink-0 transition-colors cursor-pointer"
          >
            {aiLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Diseñando semana...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" /> Planificar semana con Gemini
              </>
            )}
          </button>
        </div>

        {aiError && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/40 p-3 text-xs text-rose-200">
            {aiError}
          </div>
        )}

        {/* Gemini Proposal Preview */}
        {aiProposal && (
          <div className="rounded-xl bg-[#090e17] border border-amber-400/50 p-4 space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-amber-300">Propuesta semanal de Gemini</p>
                <p className="text-xs text-slate-300 mt-0.5 leading-relaxed">
                  {aiProposal.summary}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setAiProposal(null)}
                  className="min-h-[36px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
                >
                  Descartar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onApplyAiWeek(aiProposal.days, aiProposal.summary);
                    setAiProposal(null);
                    setAiPrompt('');
                    onToast('Horario semanal de Gemini aplicado y guardado');
                  }}
                  className="min-h-[36px] px-3.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold cursor-pointer"
                >
                  Aplicar a los 7 días
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1">
              {ORDERED_DAY_KEYS.map((dk) => (
                <button
                  key={dk}
                  type="button"
                  onClick={() => setPreviewDay(dk)}
                  className={`py-1.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                    previewDay === dk
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-[#111927] text-slate-400 hover:text-white'
                  }`}
                >
                  {DAY_LABELS_ES[dk].slice(0, 3)}
                </button>
              ))}
            </div>

            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
              {(aiProposal.days[previewDay] || []).map((b) => {
                const meta = CATEGORY_META[b.category] || CATEGORY_META.personal;
                return (
                  <div
                    key={b.id}
                    className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-2 text-xs ${meta.bg}`}
                  >
                    <div className="min-w-0">
                      <span className="font-mono-num font-bold text-white mr-2">
                        {b.start}-{b.end}
                      </span>
                      <span className="font-semibold text-white">{b.title}</span>
                      {b.note && <span className="text-slate-300 ml-2">· {b.note}</span>}
                    </div>
                    <span className={`text-[10px] font-semibold shrink-0 ${meta.text}`}>
                      {meta.label.split(' (')[0]}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
