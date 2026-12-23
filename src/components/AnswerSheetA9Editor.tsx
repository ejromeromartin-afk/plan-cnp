import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Grid3X3,
  ListChecks,
  Loader2,
  RefreshCw,
  ScanLine,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  buildAnswersFromManualFailedAndBlank,
  cycleA9Answer,
  gradeA9AgainstSimulacro,
  parseQuestionNumberList,
  type A9GradingSummary,
  type AnswerChoice,
  type ParsedA9Result,
} from '../utils/answerSheetA9';
import {
  compressAnswerSheetA9Dual,
  type CompressedAnswerSheetA9,
} from '../utils/examPhotoCompressor';
import type { PaperSimulacroPack } from '../utils/paperSimulacroBuilder';

interface AnswerSheetA9EditorProps {
  pack: PaperSimulacroPack | null;
  answers: AnswerChoice[] | null;
  answerSheetImage: string | null;
  doubtfulNumbers: number[];
  defaultExpanded?: boolean;
  onAnswersChange: (answers: AnswerChoice[] | null, summary: A9GradingSummary | null) => void;
  onAnswerSheetImageChange: (dataUrl: string | null) => void;
  onDoubtfulNumbersChange: (nums: number[]) => void;
}

type GridFilter = 'all' | 'wrong' | 'blank' | 'doubtful';

export const AnswerSheetA9Editor: React.FC<AnswerSheetA9EditorProps> = ({
  pack,
  answers,
  answerSheetImage,
  doubtfulNumbers,
  defaultExpanded = false,
  onAnswersChange,
  onAnswerSheetImageChange,
  onDoubtfulNumbersChange,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastCompressedRef = useRef<CompressedAnswerSheetA9 | null>(null);

  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanStatusMsg, setScanStatusMsg] = useState<string | null>(null);
  const [gridExpanded, setGridExpanded] = useState<boolean>(defaultExpanded);
  const [gridFilter, setGridFilter] = useState<GridFilter>('all');
  const [manualEntryOpen, setManualEntryOpen] = useState(false);
  const [manualFailedInput, setManualFailedInput] = useState('');
  const [manualBlankInput, setManualBlankInput] = useState('');

  const totalQuestions = pack?.questions.length ?? 100;

  const doubtfulSet = useMemo(() => new Set(doubtfulNumbers), [doubtfulNumbers]);

  const gradingSummary = useMemo(() => {
    if (!pack || !answers) return null;
    return gradeA9AgainstSimulacro(answers, pack);
  }, [pack, answers]);

  const runGeminiOcr = async (compressed: CompressedAnswerSheetA9) => {
    setScanning(true);
    setScanError(null);
    setScanStatusMsg('Analizando Hoja A9 (ZONA 1) con Gemini IA...');

    try {
      const resp = await fetch('/api/study/parse-answer-sheet-a9', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: compressed.ocrBase64,
          mimeType: compressed.ocrMimeType,
          totalQuestions,
        }),
      });

      const rawText = await resp.text();
      let json: { ok?: boolean; data?: ParsedA9Result; error?: string } = {};
      try {
        json = JSON.parse(rawText) as { ok?: boolean; data?: ParsedA9Result; error?: string };
      } catch {
        throw new Error('La respuesta del lector óptico no es válida. Reintenta o marca la cuadrícula manualmente.');
      }

      if (!resp.ok || !json.ok || !json.data || !Array.isArray(json.data.answers)) {
        throw new Error(
          json.error ||
            'No se pudo leer la Hoja A9 automáticamente. Puedes marcar tus fallos manualmente en la cuadrícula.'
        );
      }

      const detectedAnswers = json.data.answers.slice(0, totalQuestions);
      while (detectedAnswers.length < totalQuestions) {
        detectedAnswers.push(null);
      }

      onDoubtfulNumbersChange(json.data.doubtfulNumbers || []);
      const nextSummary = pack ? gradeA9AgainstSimulacro(detectedAnswers, pack) : null;
      onAnswersChange(detectedAnswers, nextSummary);
      setGridExpanded(true);

      const detectedCount = detectedAnswers.filter((a) => a !== null).length;
      const doubtCount = (json.data.doubtfulNumbers || []).length;
      setScanStatusMsg(
        `Lectura completada: ${detectedCount}/${totalQuestions} marcadas${
          doubtCount > 0 ? ` · ${doubtCount} dudosa${doubtCount === 1 ? '' : 's'} en ámbar` : ''
        }. Revisa y corrige con un toque si hace falta.`
      );
    } catch (err) {
      setScanError(
        err instanceof Error
          ? err.message
          : 'Error analizando la Hoja A9. La foto queda adjunta para Raúl y puedes rellenar la cuadrícula manualmente.'
      );
      setScanStatusMsg(null);
      setGridExpanded(true);
      if (pack && !answers) {
        const blankGrid = Array.from<AnswerChoice>({ length: totalQuestions }).fill(null);
        onAnswersChange(blankGrid, gradeA9AgainstSimulacro(blankGrid, pack));
      }
    } finally {
      setScanning(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setScanning(true);
    setScanError(null);
    setScanStatusMsg('Comprimiendo Hoja A9 para lectura y archivo (0 €)...');

    try {
      const compressed = await compressAnswerSheetA9Dual(file);
      lastCompressedRef.current = compressed;
      // Attach compressed storage version (~70-110 KB) immediately so Raúl receives it even if user skips OCR
      onAnswerSheetImageChange(compressed.storageDataUrl);

      if (pack) {
        await runGeminiOcr(compressed);
      } else {
        setScanning(false);
        setScanStatusMsg(
          `Foto de la Hoja A9 adjunta (${Math.max(1, Math.round(compressed.sizeBytes / 1024))} KB).`
        );
      }
    } catch (err) {
      setScanning(false);
      setScanStatusMsg(null);
      setScanError(
        err instanceof Error ? err.message : 'No se pudo procesar la foto de la Hoja A9.'
      );
    }
  };

  const handleStartManualGrid = () => {
    if (!pack) return;
    if (!answers) {
      // Pre-fill all as blank so user can either tap or use quick failed/blank number entry
      const initial = Array.from<AnswerChoice>({ length: pack.questions.length }).fill(null);
      onAnswersChange(initial, gradeA9AgainstSimulacro(initial, pack));
    }
    setGridExpanded(true);
  };

  const handleApplyManualNumbers = () => {
    if (!pack) return;
    const failedNums = parseQuestionNumberList(manualFailedInput, pack.questions.length);
    const blankNums = parseQuestionNumberList(manualBlankInput, pack.questions.length);
    const built = buildAnswersFromManualFailedAndBlank(failedNums, blankNums, pack);
    const summary = gradeA9AgainstSimulacro(built, pack);
    onDoubtfulNumbersChange([]);
    onAnswersChange(built, summary);
    setGridExpanded(true);
    setScanError(null);
    setScanStatusMsg(
      `Aplicado manualmente: ${summary.aciertos} aciertos, ${summary.fallos} fallos y ${summary.blancas} blancas.`
    );
  };

  const handleCycleCell = (idx: number) => {
    if (!pack) return;
    const base =
      answers ?? Array.from<AnswerChoice>({ length: pack.questions.length }).fill(null);
    const next = [...base];
    next[idx] = cycleA9Answer(next[idx] ?? null);
    if (doubtfulSet.has(idx + 1)) {
      onDoubtfulNumbersChange(doubtfulNumbers.filter((n) => n !== idx + 1));
    }
    onAnswersChange(next, gradeA9AgainstSimulacro(next, pack));
  };

  const handleClearGrid = () => {
    onAnswersChange(null, null);
    onDoubtfulNumbersChange([]);
    setScanStatusMsg(null);
    setScanError(null);
    setGridExpanded(false);
  };

  const visibleCells = useMemo(() => {
    if (!pack || !answers) return [];
    return pack.questions
      .map((q, idx) => {
        const userAns = answers[idx] ?? null;
        const correctAns = q.correctLetter;
        const status: 'correct' | 'wrong' | 'blank' =
          userAns === null ? 'blank' : userAns === correctAns ? 'correct' : 'wrong';
        const isDoubtful = doubtfulSet.has(q.number || idx + 1);
        return { idx, q, userAns, correctAns, status, isDoubtful };
      })
      .filter((item) => {
        if (gridFilter === 'wrong') return item.status === 'wrong';
        if (gridFilter === 'blank') return item.status === 'blank';
        if (gridFilter === 'doubtful') return item.isDoubtful;
        return true;
      });
  }, [pack, answers, doubtfulSet, gridFilter]);

  return (
    <div
      data-testid="answer-sheet-a9-editor"
      className="rounded-xl border border-sky-500/35 bg-[#0b1322] p-3.5 space-y-3"
    >
      {/* Top Bar */}
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-400">
            <ScanLine className="w-3.5 h-3.5 shrink-0" />
            <span>Hoja de Respuestas A9 (ZONA 1)</span>
          </div>
          <p className="mt-0.5 text-[11.5px] text-slate-300 leading-snug">
            {pack
              ? 'Sube una foto de tu Hoja A9 para leer tus 100 marcas con IA, verificar fallos por tema y enviárselos a Raúl.'
              : 'Adjunta una foto de tu Hoja A9 para incluirla en el reporte de Raúl.'}
          </p>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={(e) => void handleFileChange(e)}
          className="hidden"
          data-testid="hoja-a9-file-input"
        />

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={scanning}
            onClick={() => fileInputRef.current?.click()}
            data-testid="upload-hoja-a9-btn"
            className="min-h-[36px] px-3 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            {scanning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <Camera className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{answerSheetImage ? 'Cambiar foto A9' : 'Subir Hoja A9'}</span>
          </button>

          {pack && (
            <button
              type="button"
              disabled={scanning}
              onClick={handleStartManualGrid}
              data-testid="toggle-a9-manual-grid-btn"
              className="min-h-[36px] px-2.5 rounded-xl bg-[#111927] border border-[#2a3b57] hover:border-sky-400 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Grid3X3 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>{answers ? 'Ver cuadrícula' : 'Cuadrícula 1–100'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Scanning Status */}
      {scanning && (
        <div
          role="status"
          data-testid="a9-ocr-loading"
          className="rounded-lg bg-sky-500/10 border border-sky-400/35 px-3 py-2 flex items-center gap-2 text-xs text-sky-200"
        >
          <Loader2 className="w-4 h-4 animate-spin text-sky-400 shrink-0" />
          <span>{scanStatusMsg || 'Analizando Hoja A9 con Gemini IA...'}</span>
        </div>
      )}

      {/* OCR Error + Retry */}
      {!scanning && scanError && (
        <div
          role="alert"
          data-testid="a9-ocr-error"
          className="rounded-lg bg-amber-500/10 border border-amber-400/40 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200"
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>{scanError}</span>
          </div>
          {lastCompressedRef.current && pack && (
            <button
              type="button"
              onClick={() => void runGeminiOcr(lastCompressedRef.current!)}
              data-testid="a9-ocr-retry-btn"
              className="min-h-[30px] px-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <RefreshCw className="w-3 h-3" />
              Reintentar lectura IA
            </button>
          )}
        </div>
      )}

      {/* Success Note */}
      {!scanning && !scanError && scanStatusMsg && (
        <div className="rounded-lg bg-emerald-500/10 border border-emerald-400/35 px-3 py-2 flex items-center gap-2 text-xs text-emerald-200">
          <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>{scanStatusMsg}</span>
        </div>
      )}

      {/* Uploaded Hoja A9 Preview Strip */}
      {answerSheetImage && (
        <div
          data-testid="a9-uploaded-preview"
          className="flex items-center justify-between gap-3 rounded-lg bg-[#090e17] border border-[#223047] p-2"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={answerSheetImage}
              alt="Vista previa Hoja A9 adjunta"
              className="h-12 w-12 rounded-lg object-cover border border-[#2a3b57] shrink-0"
            />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="truncate">Foto de la Hoja A9 lista para Raúl</span>
              </div>
              <div className="text-[11px] text-slate-400">
                Comprimida automáticamente (0 €) · se incluirá en el reporte y en el panel de Raúl
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              onAnswerSheetImageChange(null);
              lastCompressedRef.current = null;
            }}
            aria-label="Quitar foto Hoja A9"
            className="h-8 w-8 rounded-lg border border-[#24344d] bg-[#111927] text-slate-400 hover:border-rose-500/60 hover:text-rose-300 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Fast Manual Entry (failed / blank numbers) + Editable 1–100 Verification Grid */}
      {pack && (gridExpanded || answers) && (
        <div className="space-y-3 pt-1 border-t border-[#1c2940]">
          {/* Manual shortcut toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setManualEntryOpen((v) => !v)}
              data-testid="toggle-manual-numbers-entry-btn"
              className="text-[11.5px] font-semibold text-sky-300 hover:text-sky-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ListChecks className="w-3.5 h-3.5" />
              <span>
                {manualEntryOpen
                  ? 'Ocultar entrada rápida por nº de pregunta'
                  : 'Entrada rápida: escribir nº de falladas y en blanco'}
              </span>
            </button>

            {answers && (
              <button
                type="button"
                onClick={handleClearGrid}
                className="text-[11px] text-slate-400 hover:text-rose-300 cursor-pointer"
              >
                Usar solo conteo manual
              </button>
            )}
          </div>

          {manualEntryOpen && (
            <div
              data-testid="a9-manual-numbers-panel"
              className="rounded-lg bg-[#090e17] border border-[#223047] p-3 space-y-2.5"
            >
              <p className="text-[11px] text-slate-400 leading-snug">
                Si prefieres no usar OCR, escribe los números separados por comas o rangos (ej.{' '}
                <span className="font-mono-num text-slate-200">4, 12, 18-20, 65</span>). El resto se
                marcarán como aciertos automáticamente.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-rose-300">
                    Nº preguntas falladas
                  </span>
                  <input
                    type="text"
                    value={manualFailedInput}
                    onChange={(e) => setManualFailedInput(e.target.value)}
                    placeholder="Ej. 2, 14, 33, 65"
                    data-testid="a9-manual-failed-input"
                    className="w-full min-h-[34px] rounded-lg bg-[#111927] border border-[#263650] px-2.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-rose-400"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-300">
                    Nº preguntas en blanco
                  </span>
                  <input
                    type="text"
                    value={manualBlankInput}
                    onChange={(e) => setManualBlankInput(e.target.value)}
                    placeholder="Ej. 9, 41-45"
                    data-testid="a9-manual-blank-input"
                    className="w-full min-h-[34px] rounded-lg bg-[#111927] border border-[#263650] px-2.5 text-xs text-white placeholder:text-slate-500 outline-none focus:border-sky-400"
                  />
                </label>
              </div>
              <button
                type="button"
                onClick={handleApplyManualNumbers}
                data-testid="a9-apply-manual-numbers-btn"
                className="min-h-[34px] px-3 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold cursor-pointer"
              >
                Aplicar a la cuadrícula y calcular temas
              </button>
            </div>
          )}

          {/* Compact Editable 1–100 Grid */}
          {answers && gradingSummary && (
            <div className="space-y-2.5">
              {/* Filter Bar + Legend */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: `Todas (${gradingSummary.totalQuestions})` },
                      { id: 'wrong', label: `Fallos (${gradingSummary.fallos})` },
                      { id: 'blank', label: `Blancas (${gradingSummary.blancas})` },
                      ...(doubtfulNumbers.length > 0
                        ? [{ id: 'doubtful' as const, label: `Dudosas (${doubtfulNumbers.length})` }]
                        : []),
                    ] as Array<{ id: GridFilter; label: string }>
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setGridFilter(f.id)}
                      className={`px-2 py-1 rounded-md text-[11px] font-bold font-mono-num transition-colors cursor-pointer ${
                        gridFilter === f.id
                          ? 'bg-sky-400 text-slate-950'
                          : 'bg-[#111927] border border-[#223047] text-slate-300 hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <span className="text-[10.5px] text-slate-400">
                  Toca una casilla para cambiar: — → A → B → C
                </span>
              </div>

              {/* 1–100 Verification Cells */}
              <div
                data-testid="a9-verification-grid"
                className="grid grid-cols-5 sm:grid-cols-10 gap-1.5 max-h-[240px] overflow-y-auto pr-1"
              >
                {visibleCells.map(({ idx, q, userAns, correctAns, status, isDoubtful }) => {
                  const qNum = q.number || idx + 1;
                  let cellCls =
                    'bg-[#0f1726] border-[#24344d] text-slate-300 hover:border-slate-400';
                  if (status === 'correct') {
                    cellCls =
                      'bg-emerald-500/15 border-emerald-400/55 text-emerald-200 hover:border-emerald-300';
                  } else if (status === 'wrong') {
                    cellCls =
                      'bg-rose-500/15 border-rose-400/60 text-rose-200 hover:border-rose-300';
                  }
                  if (isDoubtful) {
                    cellCls += ' ring-2 ring-amber-400/80';
                  }

                  return (
                    <button
                      key={qNum}
                      type="button"
                      data-testid={`a9-cell-${qNum}`}
                      onClick={() => handleCycleCell(idx)}
                      title={`P${qNum}${q.tema ? ` (T${q.tema})` : ''} · Marcada: ${userAns ?? 'Blanca'} · Oficial: ${correctAns}${isDoubtful ? ' · Dudosa en OCR' : ''}`}
                      className={`rounded-lg border px-1 py-1.5 text-center transition-colors cursor-pointer select-none ${cellCls}`}
                    >
                      <div className="text-[9.5px] font-mono-num text-slate-400 leading-none">
                        {qNum}
                      </div>
                      <div className="mt-0.5 text-xs font-extrabold font-mono-num leading-tight">
                        {userAns ?? '—'}
                        {status === 'wrong' && (
                          <span className="text-[9px] font-semibold text-emerald-300 ml-0.5">
                            /{correctAns}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Live Top Failed Topics Preview */}
              {gradingSummary.errorsByTopic.length > 0 && (
                <div
                  data-testid="a9-errors-by-topic-preview"
                  className="rounded-lg bg-[#090e17] border border-[#223047] px-3 py-2 space-y-1.5"
                >
                  <div className="text-[10.5px] font-bold uppercase tracking-wider text-rose-300">
                    Temas con más fallos detectados
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {gradingSummary.errorsByTopic.slice(0, 6).map((t) => (
                      <span
                        key={String(t.tema ?? 'none')}
                        className="inline-flex items-center gap-1 rounded-md bg-rose-500/10 border border-rose-400/35 px-2 py-0.5 text-[11px] font-semibold text-rose-200"
                      >
                        <span>{t.label}</span>
                        <span className="font-mono-num text-rose-300 font-bold">({t.count})</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
