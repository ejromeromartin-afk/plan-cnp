import React, { useEffect, useMemo, useState } from 'react';
import {
  Brain,
  Check,
  Clock,
  Play,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  evaluatePsicoTest,
  PSICO_CATEGORY_META,
  PSICO_QUESTION_BANK,
  type PsicoCategory,
  type PsicoHistoryRecord,
  type PsicoQuestion,
} from '../data/psicosData';
import { getTodayISO } from '../utils/trainingMath';

const PSICO_HISTORY_KEY = 'plan_cnp_psicos_history_v1';

function loadPsicoHistory(): PsicoHistoryRecord[] {
  try {
    const raw = window.localStorage.getItem(PSICO_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PsicoHistoryRecord[]).slice(0, 40) : [];
  } catch {
    return [];
  }
}

function savePsicoHistory(items: PsicoHistoryRecord[]) {
  try {
    window.localStorage.setItem(PSICO_HISTORY_KEY, JSON.stringify(items.slice(0, 40)));
  } catch {
    // Ignore quota issues
  }
}

function formatTimer(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface StudyPsicosViewProps {
  onPsicoFinished: (record: PsicoHistoryRecord) => void;
  onToast: (msg: string) => void;
}

interface ActivePsicoSession {
  questions: PsicoQuestion[];
  answers: Array<number | null>;
  idx: number;
  label: string;
  category: PsicoCategory | 'omnibus';
  startTime: number;
  timeLimitSec: number;
  timeLeftSec: number;
  finished: boolean;
  result?: PsicoHistoryRecord;
}

export const StudyPsicosView: React.FC<StudyPsicosViewProps> = ({
  onPsicoFinished,
  onToast,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<PsicoCategory | 'omnibus'>('omnibus');
  const [questionCount, setQuestionCount] = useState<number>(12);
  const [history, setHistory] = useState<PsicoHistoryRecord[]>(() => loadPsicoHistory());
  const [session, setSession] = useState<ActivePsicoSession | null>(null);

  const commitResult = (nextSession: ActivePsicoSession) => {
    const elapsed = Math.round((Date.now() - nextSession.startTime) / 1000);
    const rec = evaluatePsicoTest({
      questions: nextSession.questions,
      answers: nextSession.answers,
      label: nextSession.label,
      category: nextSession.category,
      timeSpentSec: elapsed,
      dateIso: getTodayISO(),
    });
    setHistory((prev) => {
      const updated = [rec, ...prev].slice(0, 40);
      savePsicoHistory(updated);
      return updated;
    });
    onPsicoFinished(rec);
    return rec;
  };

  useEffect(() => {
    if (!session || session.finished || session.timeLimitSec <= 0) return;
    const id = window.setInterval(() => {
      setSession((prev) => {
        if (!prev || prev.finished) return prev;
        if (prev.timeLeftSec <= 1) {
          const rec = commitResult(prev);
          return { ...prev, timeLeftSec: 0, finished: true, result: rec };
        }
        return { ...prev, timeLeftSec: prev.timeLeftSec - 1 };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [session?.finished, session?.timeLimitSec]); // eslint-disable-line react-hooks/exhaustive-deps

  const startPsico = (cat: PsicoCategory | 'omnibus', count: number) => {
    const pool =
      cat === 'omnibus'
        ? [...PSICO_QUESTION_BANK]
        : PSICO_QUESTION_BANK.filter((q) => q.category === cat);
    // Fisher-Yates shuffle
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const chosen = pool.slice(0, Math.min(count, pool.length));
    const timeLimitSec = chosen.length * 40; // 40s per psychotechnical item
    const label =
      cat === 'omnibus'
        ? `Psicotécnico Ómnibus (${chosen.length} preg.)`
        : `Psicos ${PSICO_CATEGORY_META[cat].short} (${chosen.length} preg.)`;

    setSession({
      questions: chosen,
      answers: new Array<number | null>(chosen.length).fill(null),
      idx: 0,
      label,
      category: cat,
      startTime: Date.now(),
      timeLimitSec,
      timeLeftSec: timeLimitSec,
      finished: false,
    });
  };

  const handleFinishNow = () => {
    if (!session || session.finished) return;
    const rec = commitResult(session);
    setSession((prev) => (prev ? { ...prev, finished: true, result: rec } : null));
  };

  const stats = useMemo(() => {
    if (history.length === 0) return { avg: 0, best: 0, count: 0 };
    const avg = history.reduce((s, h) => s + h.score, 0) / history.length;
    const best = Math.max(...history.map((h) => h.score));
    return { avg, best, count: history.length };
  }, [history]);

  // RESULTS SCREEN
  if (session?.finished && session.result) {
    const r = session.result;
    const passed = r.score >= 5;
    return (
      <div className="space-y-4">
        <section className="rounded-2xl bg-[#111927] border border-purple-400/40 p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-purple-300">
                {r.label} · {formatTimer(r.timeSpentSec)}
              </p>
              <div className="flex items-baseline gap-3 mt-1">
                <span
                  className={`font-mono-num text-4xl font-bold ${
                    passed ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {r.score.toFixed(2)}
                </span>
                <span className="text-sm text-slate-400">/ 10</span>
                <span
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                    passed
                      ? 'bg-emerald-400/15 text-emerald-300 border border-emerald-400/40'
                      : 'bg-rose-500/15 text-rose-300 border border-rose-500/40'
                  }`}
                >
                  {passed ? 'APTO PSICOS' : 'REFORZAR'}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onPsicoFinished(r)}
                className="min-h-[40px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" /> Enviar gráfica a Raúl
              </button>
              <button
                type="button"
                onClick={() => setSession(null)}
                className="min-h-[40px] px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs cursor-pointer"
              >
                Nuevo Psico
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5 text-center">
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
              <div className="text-[11px] text-slate-400">Aciertos</div>
              <div className="font-mono-num text-xl font-bold text-emerald-400">{r.correct}</div>
            </div>
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
              <div className="text-[11px] text-slate-400">Fallos (−1/3)</div>
              <div className="font-mono-num text-xl font-bold text-rose-400">{r.wrong}</div>
            </div>
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
              <div className="text-[11px] text-slate-400">Blanco</div>
              <div className="font-mono-num text-xl font-bold text-slate-300">{r.blank}</div>
            </div>
          </div>
        </section>

        <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3">
          <h3 className="font-display text-lg font-bold text-white">Revisión rápida</h3>
          <div className="space-y-2.5">
            {session.questions.map((q, i) => {
              const ans = session.answers[i];
              const ok = ans === q.correct;
              return (
                <div
                  key={q.id}
                  className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white">
                      #{i + 1} · {q.prompt}
                    </span>
                    <span
                      className={`font-bold shrink-0 ${
                        ok ? 'text-emerald-400' : ans === null ? 'text-slate-400' : 'text-rose-400'
                      }`}
                    >
                      {ok ? 'Acierto' : ans === null ? 'Blanco' : 'Fallo'}
                    </span>
                  </div>
                  <p className="text-emerald-300 font-semibold">
                    Correcta: {['A', 'B', 'C', 'D'][q.correct]}) {q.options[q.correct]}
                  </p>
                  <p className="text-slate-400">{q.explanation}</p>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    );
  }

  // ACTIVE PSICO TEST
  if (session) {
    const q = session.questions[session.idx];
    const chosen = session.answers[session.idx];
    const answered = session.answers.filter((a) => a !== null).length;

    return (
      <div className="space-y-4">
        <div className="rounded-2xl bg-[#111927] border border-[#223047] p-4 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setSession(null)}
              className="min-h-[36px] px-3 rounded-lg bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-300 inline-flex items-center gap-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" /> Salir
            </button>
            <div>
              <div className="text-xs font-bold text-white">{session.label}</div>
              <div className="text-[11px] font-mono-num text-slate-400">
                Pregunta {session.idx + 1}/{session.questions.length} · Contestadas {answered}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`min-h-[36px] px-3 rounded-lg border font-mono-num text-xs font-bold inline-flex items-center gap-1.5 ${
                session.timeLeftSec <= 30
                  ? 'bg-rose-500/15 border-rose-500/50 text-rose-300'
                  : 'bg-[#090e17] border-[#223047] text-purple-300'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              {formatTimer(session.timeLeftSec)}
            </span>
            <button
              type="button"
              onClick={handleFinishNow}
              className="min-h-[36px] px-3.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs inline-flex items-center gap-1 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" /> Corregir
            </button>
          </div>
        </div>

        <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
          <div className="text-[11px] font-bold uppercase tracking-wider text-purple-300">
            {PSICO_CATEGORY_META[q.category].label}
          </div>
          <h2 className="text-base sm:text-lg font-bold text-white leading-relaxed">{q.prompt}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {q.options.map((opt, oi) => {
              const selected = chosen === oi;
              return (
                <button
                  key={oi}
                  type="button"
                  onClick={() =>
                    setSession((prev) => {
                      if (!prev) return null;
                      const nextAns = [...prev.answers];
                      nextAns[prev.idx] = nextAns[prev.idx] === oi ? null : oi;
                      return { ...prev, answers: nextAns };
                    })
                  }
                  className={`min-h-[48px] rounded-xl border p-3.5 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                    selected
                      ? 'bg-purple-500/20 border-purple-400 text-white'
                      : 'bg-[#090e17] border-[#223047] text-slate-200 hover:border-slate-500'
                  }`}
                >
                  <span
                    className={`w-7 h-7 rounded-lg border font-bold text-xs flex items-center justify-center shrink-0 ${
                      selected
                        ? 'bg-purple-400 border-purple-400 text-slate-950'
                        : 'bg-[#111927] border-[#223047] text-slate-300'
                    }`}
                  >
                    {['A', 'B', 'C', 'D'][oi]}
                  </span>
                  <span className="text-sm font-medium">{opt}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-[#223047]">
            <button
              type="button"
              disabled={session.idx === 0}
              onClick={() =>
                setSession((prev) => (prev ? { ...prev, idx: Math.max(0, prev.idx - 1) } : null))
              }
              className="min-h-[40px] px-4 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-300 disabled:opacity-40 cursor-pointer"
            >
              Anterior
            </button>
            {session.idx < session.questions.length - 1 ? (
              <button
                type="button"
                onClick={() =>
                  setSession((prev) =>
                    prev ? { ...prev, idx: Math.min(prev.questions.length - 1, prev.idx + 1) } : null
                  )
                }
                className="min-h-[40px] px-5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs cursor-pointer"
              >
                Siguiente
              </button>
            ) : (
              <button
                type="button"
                onClick={handleFinishNow}
                className="min-h-[40px] px-5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs cursor-pointer"
              >
                Finalizar y enviar a Raúl
              </button>
            )}
          </div>
        </section>
      </div>
    );
  }

  // PSICOS LAUNCHER
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      <section className="lg:col-span-7 rounded-2xl bg-[#111927] border border-purple-400/35 p-5 sm:p-6 space-y-5">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-purple-300 text-[11px] font-bold uppercase tracking-wider">
            <Brain className="w-4 h-4" /> Psicotécnicos · Escala Básica CNP
          </div>
          <h2 className="font-display text-2xl font-bold text-white">
            Entrenador de Psicos Cronometrado
          </h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            Fórmula oficial 4 opciones (3 errores restan 1 acierto). Al finalizar se genera la tarjeta con gráfica lista para enviar a Raúl.
          </p>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-bold text-slate-300">Modalidad</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setSelectedCategory('omnibus')}
              className={`min-h-[44px] px-3 rounded-xl border text-xs font-bold cursor-pointer ${
                selectedCategory === 'omnibus'
                  ? 'bg-purple-400/20 border-purple-400 text-white'
                  : 'bg-[#090e17] border-[#223047] text-slate-300 hover:text-white'
              }`}
            >
              Ómnibus mixto
            </button>
            {(Object.keys(PSICO_CATEGORY_META) as PsicoCategory[]).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`min-h-[44px] px-3 rounded-xl border text-xs font-bold cursor-pointer ${
                  selectedCategory === cat
                    ? 'bg-purple-400/20 border-purple-400 text-white'
                    : 'bg-[#090e17] border-[#223047] text-slate-300 hover:text-white'
                }`}
              >
                {PSICO_CATEGORY_META[cat].short}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-bold text-slate-300">Número de preguntas</div>
          <div className="flex flex-wrap gap-2">
            {[8, 12, 20, 32].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setQuestionCount(n)}
                className={`min-h-[38px] px-3.5 rounded-xl border font-mono-num text-xs font-bold cursor-pointer ${
                  questionCount === n
                    ? 'bg-sky-400 border-sky-400 text-slate-950'
                    : 'bg-[#090e17] border-[#223047] text-slate-300 hover:text-white'
                }`}
              >
                {n} preg.
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => startPsico(selectedCategory, questionCount)}
          className="w-full min-h-[46px] rounded-xl bg-purple-400 hover:bg-purple-300 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <Play className="w-4 h-4" />
          Iniciar Psicotécnico ({Math.min(questionCount, selectedCategory === 'omnibus' ? PSICO_QUESTION_BANK.length : 8)} preg.)
        </button>
      </section>

      <section className="lg:col-span-5 rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-lg font-bold text-white">Histórico Psicos</h3>
          <span className="font-mono-num text-xs text-purple-300 font-bold">
            Media: {stats.count > 0 ? stats.avg.toFixed(2) : '—'}
          </span>
        </div>

        {history.length === 0 ? (
          <p className="text-xs text-slate-400 py-4 text-center">
            Haz tu primer test psicotécnico para registrar tu media y compartir resultados con Raúl.
          </p>
        ) : (
          <div className="divide-y divide-[#223047] max-h-72 overflow-y-auto pr-1">
            {history.slice(0, 10).map((h) => (
              <div key={h.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-white truncate">{h.label}</div>
                  <div className="text-[11px] text-slate-400 font-mono-num">
                    {h.date} · {h.correct}/{h.total} ok · {formatTimer(h.timeSpentSec)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    className={`font-mono-num font-bold ${
                      h.score >= 5 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {h.score.toFixed(2)} <span className="text-[10px] font-normal text-slate-400">/ 10</span>
                  </span>
                  <button
                    type="button"
                    aria-label="Reenviar resultado psico a Raúl"
                    onClick={() => onPsicoFinished(h)}
                    className="p-1.5 rounded-lg bg-[#090e17] border border-[#223047] text-emerald-300 hover:border-emerald-400 cursor-pointer"
                  >
                    <Send className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    aria-label="Eliminar registro psico"
                    onClick={() => {
                      setHistory((prev) => {
                        const next = prev.filter((item) => item.id !== h.id);
                        savePsicoHistory(next);
                        return next;
                      });
                      onToast('Registro psicotécnico eliminado');
                    }}
                    className="p-1.5 rounded-lg bg-[#090e17] border border-[#223047] text-slate-400 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {history.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setHistory([]);
              savePsicoHistory([]);
              onToast('Histórico de Psicos reiniciado');
            }}
            className="text-[11px] text-slate-400 hover:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" /> Limpiar histórico
          </button>
        )}
      </section>
    </div>
  );
};
