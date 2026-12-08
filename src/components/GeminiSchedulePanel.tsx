import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Mic, MicOff, Sparkles, X } from 'lucide-react';
import type {
  AiScheduleProposal,
  ScheduleBlock,
  ScheduleCategory,
  WeeklyScheduleData,
} from '../types/schedule';
import type { DayKey } from '../types/training';
import {
  DAY_LABELS_ES,
  ORDERED_DAY_KEYS,
  sanitizeAiScheduleResponse,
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

export const SCHEDULE_CATEGORY_META: Record<
  ScheduleCategory,
  { label: string; short: string; bar: string; text: string; bg: string }
> = {
  entreno: {
    label: 'Entrenamiento (1 h)',
    short: 'Entrenamiento',
    bar: 'bg-emerald-400',
    text: 'text-emerald-300',
    bg: 'bg-emerald-500/12 border-emerald-500/35',
  },
  estudio: {
    label: 'Estudio (1 h)',
    short: 'Estudio',
    bar: 'bg-sky-400',
    text: 'text-sky-300',
    bg: 'bg-sky-500/12 border-sky-500/35',
  },
  comida: {
    label: 'Comida (1 h)',
    short: 'Comida',
    bar: 'bg-amber-400',
    text: 'text-amber-300',
    bg: 'bg-amber-500/12 border-amber-500/35',
  },
  trayecto: {
    label: 'Trayecto (30 m)',
    short: 'Trayecto',
    bar: 'bg-indigo-400',
    text: 'text-indigo-300',
    bg: 'bg-indigo-500/12 border-indigo-500/35',
  },
  ducha: {
    label: 'Ducha (30 m)',
    short: 'Ducha',
    bar: 'bg-teal-400',
    text: 'text-teal-300',
    bg: 'bg-teal-500/12 border-teal-500/35',
  },
  personal: {
    label: 'Personal / Imprevisto',
    short: 'Personal',
    bar: 'bg-violet-400',
    text: 'text-violet-300',
    bg: 'bg-violet-500/12 border-violet-500/35',
  },
  descanso: {
    label: 'Descanso (30 m)',
    short: 'Descanso',
    bar: 'bg-slate-400',
    text: 'text-slate-300',
    bg: 'bg-slate-500/12 border-slate-500/35',
  },
};

const DAILY_QUICK_PROMPTS = [
  'Tengo médico de 11:00 a 12:30, reajusta el resto del día sin perder el entreno ni 3 h de estudio.',
  'Pasa el entreno a las 18:00 y concentra los bloques de estudio Edupol por la mañana.',
  'Hoy estoy algo fatigado: deja 3 h de estudio ligero y añade un bloque de descanso tras comer.',
];

const WEEKLY_QUICK_PROMPTS = [
  'Esta semana trabajo de 08:00 a 15:00 de lunes a viernes. Encaja entreno y estudio por la tarde.',
  'Tengo academia los martes y jueves de 17:00 a 20:00, prioriza estudio por la mañana.',
  'El miércoles tengo médico a las 11:00 y el sábado solo puedo estudiar hasta las 13:00.',
];

interface GeminiSchedulePanelProps {
  mode: 'day-only' | 'flexible';
  selectedDayKey: DayKey;
  schedule: WeeklyScheduleData;
  onApplyAiDay: (dayKey: DayKey, blocks: ScheduleBlock[], summary: string) => void;
  onApplyAiWeek: (days: Record<DayKey, ScheduleBlock[]>, summary: string) => void;
  onClose?: () => void;
  onToast: (msg: string) => void;
}

export const GeminiSchedulePanel: React.FC<GeminiSchedulePanelProps> = ({
  mode,
  selectedDayKey,
  schedule,
  onApplyAiDay,
  onApplyAiWeek,
  onClose,
  onToast,
}) => {
  const [scope, setScope] = useState<'week' | 'day'>(mode === 'day-only' ? 'day' : 'week');
  const [targetDayKey, setTargetDayKey] = useState<DayKey>(selectedDayKey);

  // Sync targetDayKey whenever the parent selects another day
  useEffect(() => {
    setTargetDayKey(selectedDayKey);
  }, [selectedDayKey]);

  const activeScope: 'week' | 'day' = mode === 'day-only' ? 'day' : scope;
  const activeDayKey: DayKey = mode === 'day-only' ? selectedDayKey : targetDayKey;
  const activeDayLabel = DAY_LABELS_ES[activeDayKey];

  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiProposal, setAiProposal] = useState<{
    scope: 'week' | 'day';
    targetDayKey: DayKey;
    proposal: AiScheduleProposal;
  } | null>(null);
  const [previewDay, setPreviewDay] = useState<DayKey>(activeDayKey);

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

  const handleGenerate = async (overridePrompt?: string) => {
    const trimmed = (overridePrompt ?? aiPrompt).trim();
    if (!trimmed || aiLoading) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const currentWeekSummary =
        activeScope === 'day'
          ? `${activeDayLabel}: ${(schedule.days[activeDayKey] || [])
              .map((b) => `${b.start}-${b.end} ${b.title} (${b.category})`)
              .join('; ')}`
          : ORDERED_DAY_KEYS.map((dk) => {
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
          scope: activeScope,
          targetDayKey: activeDayKey,
        }),
      });
      const json = (await resp.json()) as {
        ok?: boolean;
        data?: {
          summary?: string;
          days?: Array<{ dayKey?: string; blocks?: Array<Partial<ScheduleBlock>> }>;
        };
        error?: string;
      };
      if (!resp.ok || !json.ok || !json.data) {
        throw new Error(json.error || 'No se pudo generar el horario con Gemini.');
      }

      const cleanProposal = sanitizeAiScheduleResponse(json.data, schedule.days);
      setAiProposal({
        scope: activeScope,
        targetDayKey: activeDayKey,
        proposal: cleanProposal,
      });
      setPreviewDay(activeDayKey);
      onToast(
        activeScope === 'day'
          ? `Propuesta de Gemini lista para ${activeDayLabel}`
          : 'Propuesta semanal de Gemini lista'
      );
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
      let latestInterim = '';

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
          latestInterim = '';
          setAiPrompt((prev) => {
            const base = prev.trim();
            const merged = base ? `${base} ${newlyFinal.trim()}` : newlyFinal.trim();
            latestPromptRef.current = merged.slice(0, 1200);
            return latestPromptRef.current;
          });
        }
        if (interim.trim()) {
          latestInterim = interim.trim();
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
        // On iOS Safari / WebKit, final speech often arrives only as interim text before onend
        if (latestInterim.trim()) {
          const trailing = latestInterim.trim();
          latestInterim = '';
          const base = latestPromptRef.current.trim();
          const merged = base ? `${base} ${trailing}` : trailing;
          latestPromptRef.current = merged.slice(0, 1200);
          setAiPrompt(latestPromptRef.current);
          capturedFinal += `${trailing} `;
        }
        if (autoSendVoiceRef.current && (capturedFinal.trim() || latestPromptRef.current.trim())) {
          void handleGenerate(latestPromptRef.current);
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
      onToast('Escuchando en español... dicta cómo quieres ajustar el horario');
    } catch {
      setVoiceError('No se pudo iniciar el micrófono.');
      setIsListening(false);
    }
  };

  const quickPrompts = activeScope === 'day' ? DAILY_QUICK_PROMPTS : WEEKLY_QUICK_PROMPTS;

  return (
    <div
      className={
        mode === 'day-only'
          ? 'rounded-xl bg-[#090e17] border border-amber-400/50 p-4 space-y-3.5'
          : 'rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-4'
      }
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-amber-300">
            <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
            <h3 className="font-display text-base sm:text-lg font-bold text-white">
              {mode === 'day-only'
                ? `Ajustar horario de ${activeDayLabel} con Gemini IA`
                : 'Modificar horarios con Gemini IA (Texto o Voz)'}
            </h3>
          </div>
          <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
            {mode === 'day-only'
              ? `Pide cambios, citas o imprevistos para ${activeDayLabel} y Gemini reorganizará tus bloques (1 h estudio/entreno/comidas · 30 min trayecto/ducha) sincronizándolo con toda la app.`
              : 'Dicta por voz o escribe turnos, imprevistos o preferencias. Gemini actualiza tu calendario semanal, mensual, la pestaña Hoy y los avisos en tiempo real.'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleToggleVoiceDictation}
            className={`min-h-[38px] px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              isListening
                ? 'bg-rose-500 border-rose-400 text-white animate-pulse'
                : 'bg-[#090e17] border-amber-400/50 text-amber-300 hover:bg-amber-400/10'
            }`}
          >
            {isListening ? (
              <>
                <MicOff className="w-3.5 h-3.5" /> Detener
              </>
            ) : (
              <>
                <Mic className="w-3.5 h-3.5" /> Dictar
              </>
            )}
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar panel de Gemini IA"
              className="w-9 h-9 rounded-xl bg-[#111927] border border-[#223047] text-slate-400 hover:text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Scope Switcher for Horarios tab (Week vs Specific Day) */}
      {mode === 'flexible' && (
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Alcance de modificación con Gemini IA"
            className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#090e17] border border-[#223047]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'week'}
              onClick={() => setScope('week')}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                scope === 'week'
                  ? 'bg-amber-400 text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Toda la semana (7 días)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'day'}
              onClick={() => setScope('day')}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                scope === 'day'
                  ? 'bg-amber-400 text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Solo un día
            </button>
          </div>

          {scope === 'day' && (
            <div className="inline-flex items-center gap-1.5">
              <label htmlFor="gemini-target-day" className="text-xs text-slate-400">
                Día:
              </label>
              <select
                id="gemini-target-day"
                value={targetDayKey}
                onChange={(e) => setTargetDayKey(e.target.value as DayKey)}
                className="min-h-[36px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs font-semibold text-white outline-none focus:border-amber-400 cursor-pointer"
              >
                {ORDERED_DAY_KEYS.map((dk) => (
                  <option key={dk} value={dk}>
                    {DAY_LABELS_ES[dk]}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {/* Voice Auto-Send Toggle */}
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

      {mode === 'flexible' && schedule.aiSummary && !aiProposal && (
        <div className="rounded-xl bg-sky-500/10 border border-sky-400/30 p-3 text-xs text-sky-200 leading-relaxed">
          <strong className="text-sky-300">Última organización Gemini IA:</strong> {schedule.aiSummary}
        </div>
      )}

      {/* Quick Prompt Chips */}
      <div className="flex flex-wrap gap-1.5">
        {quickPrompts.map((q, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => setAiPrompt(q)}
            className="text-left text-[11px] px-2.5 py-1.5 rounded-lg bg-[#111927] border border-[#223047] text-slate-300 hover:border-amber-400/50 hover:text-white transition-colors cursor-pointer"
          >
            «{q.slice(0, 62)}...»
          </button>
        ))}
      </div>

      {/* Prompt Input & Action Button */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <textarea
          rows={2}
          value={aiPrompt}
          onChange={(e) => setAiPrompt(e.target.value)}
          placeholder={
            activeScope === 'day'
              ? `Ej. El ${activeDayLabel.toLowerCase()} tengo recado de 11:00 a 12:30, mueve el estudio a la tarde...`
              : 'Ej. Esta semana quiero entrenar fuerza a las 18:00, correr martes y jueves temprano y meter 4 h de Edupol por la mañana...'
          }
          maxLength={1200}
          className="flex-1 rounded-xl bg-[#090e17] border border-[#223047] p-3 text-sm text-white placeholder:text-slate-500 outline-none focus:border-amber-400 resize-none"
        />
        <button
          type="button"
          onClick={() => void handleGenerate()}
          disabled={aiLoading || !aiPrompt.trim()}
          className="min-h-[48px] sm:w-52 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-2 shrink-0 transition-colors cursor-pointer"
        >
          {aiLoading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" /> Ajustando horario...
            </>
          ) : (
            <>
              <Sparkles className="w-4 h-4" />
              {activeScope === 'day' ? `Ajustar ${activeDayLabel}` : 'Actualizar horarios'}
            </>
          )}
        </button>
      </div>

      {aiError && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 border border-rose-500/40 p-3 text-xs text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
        >
          <span>{aiError}</span>
          <button
            type="button"
            disabled={aiLoading || !aiPrompt.trim()}
            onClick={() => void handleGenerate()}
            className="min-h-[32px] px-3 rounded-lg bg-rose-500/20 border border-rose-400/50 text-rose-100 hover:bg-rose-500/35 font-bold text-xs shrink-0 self-start sm:self-auto cursor-pointer"
          >
            Reintentar
          </button>
        </div>
      )}

      {/* Proposal Preview */}
      {aiProposal && (
        <div className="rounded-xl bg-[#0b1220] border border-amber-400/50 p-4 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-amber-300">
                {aiProposal.scope === 'day'
                  ? `Propuesta Gemini IA · ${DAY_LABELS_ES[aiProposal.targetDayKey]}`
                  : 'Propuesta semanal Gemini IA'}
              </p>
              <p className="text-xs text-slate-300 mt-0.5 leading-relaxed">
                {aiProposal.proposal.summary}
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
                  if (aiProposal.scope === 'day') {
                    onApplyAiDay(
                      aiProposal.targetDayKey,
                      aiProposal.proposal.days[aiProposal.targetDayKey] || [],
                      aiProposal.proposal.summary
                    );
                    onToast(
                      `Horario de ${DAY_LABELS_ES[aiProposal.targetDayKey]} actualizado con Gemini`
                    );
                  } else {
                    onApplyAiWeek(aiProposal.proposal.days, aiProposal.proposal.summary);
                    onToast('Horario semanal de Gemini aplicado a toda la app');
                  }
                  setAiProposal(null);
                  setAiPrompt('');
                  onClose?.();
                }}
                className="min-h-[36px] px-3.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold cursor-pointer"
              >
                {aiProposal.scope === 'day'
                  ? `Aplicar a ${DAY_LABELS_ES[aiProposal.targetDayKey]}`
                  : 'Aplicar a los 7 días'}
              </button>
            </div>
          </div>

          {aiProposal.scope === 'week' && (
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
          )}

          <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
            {(
              aiProposal.proposal.days[
                aiProposal.scope === 'day' ? aiProposal.targetDayKey : previewDay
              ] || []
            ).map((b) => {
              const meta = SCHEDULE_CATEGORY_META[b.category] || SCHEDULE_CATEGORY_META.personal;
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
                    {meta.short}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
