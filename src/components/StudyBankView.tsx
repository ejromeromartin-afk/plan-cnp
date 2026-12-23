import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Database,
  Download,
  FileUp,
  FolderInput,
  ListChecks,
  Loader2,
  Lock,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  BLOQUE_INFO,
  getCanonicalTopicName,
  TEMARIO,
  UNCLASSIFIED_TOPIC_NAME,
  UNCLASSIFIED_TOPIC_NUMBER,
} from '../data/studyData';
import type { AutoBankReauditController } from '../hooks/useAutoBankReaudit';
import type { AddSingleQuestionInput } from '../hooks/useStudyStore';
import {
  CURRENT_AUDIT_VERSION,
  type StudyBlockId,
  type StudyQuestion,
  type StudyQuestionBlock,
} from '../types/study';
import { countPendingReaudit } from '../utils/bankReauditPipeline';
import {
  formatDriveBankUpdatedAt,
  type DriveBankSyncMeta,
} from '../utils/driveAppsScriptBank';
import {
  applyQuestionTopicMove,
  formatQuestionDestinationLabel,
} from '../utils/quizQuestionReassign';
import {
  getBoeBlockForQuestion,
  getCorrectOptionIndex,
  getCorrectOptionLetter,
  hasDependentOptionPhrase,
  resolveQuestionTopicNumber,
} from '../utils/studyQuestionV2';
import { isPendingVisualFormatQuestion } from '../utils/questionInlineFormat';
import { FormattedQuestionText } from './FormattedQuestionText';
import {
  StudyBankReauditModal,
  type ReauditCommitResult,
} from './StudyBankReauditModal';
import { StudyQuestionEditModal } from './StudyQuestionEditModal';
import { StudyTopicAuditModal } from './StudyTopicAuditModal';
import { StudyTypoCleanerModal } from './StudyTypoCleanerModal';

interface StudyBankViewProps {
  allQuestions: StudyQuestion[];
  excludedQuestions?: StudyQuestion[];
  customQuestionsCount: number;
  driveBankMeta?: DriveBankSyncMeta | null;
  driveBankSyncing?: boolean;
  driveBankSyncError?: string | null;
  onSyncDriveBank?: () => Promise<{
    ok: boolean;
    addedCount: number;
    duplicateCount: number;
    totalLoaded: number;
    meta: DriveBankSyncMeta | null;
    errorMessage?: string;
  }>;
  onAddSingle: (input: AddSingleQuestionInput) => Promise<{ added: boolean; duplicate?: boolean }>;
  onImportUniversal: (
    rawText: string,
    sourceLabel?: string
  ) => Promise<{ added: number; duplicates: number; skipped: number; restoredBackup: boolean }>;
  onUpdateQuestion: (
    updated: StudyQuestion
  ) => Promise<{ ok: boolean; syncedToCloud: boolean; errorMessage?: string }>;
  onBatchUpdateQuestions: (
    updates: StudyQuestion[]
  ) => Promise<{ ok: boolean; updatedCount: number; syncedToCloud: boolean; errorMessage?: string }>;
  onExcludeQuestion?: (q: StudyQuestion) => Promise<void>;
  onRestoreExcludedQuestion?: (questionId: string) => Promise<void>;
  onDeleteQuestion: (q: StudyQuestion) => Promise<void>;
  onClearQuestionBank: () => Promise<{ deletedCount: number }>;
  onApplyBankReaudit: (plan: {
    updates: StudyQuestion[];
    deleteIds: string[];
  }) => Promise<ReauditCommitResult>;
  onReclassifyBankTopicsLocally?: (options?: {
    forceAll?: boolean;
  }) => Promise<{
    nextQuestions: StudyQuestion[];
    movedCount: number;
    locallyConfirmedCount: number;
  }>;
  autoReaudit?: AutoBankReauditController;
  onExportBackup: () => void;
  onExportCustomBank: () => void;
  onToast: (msg: string) => void;
  driveSyncSlot?: React.ReactNode;
}

const PAGE_SIZE = 20;

export const StudyBankView: React.FC<StudyBankViewProps> = ({
  allQuestions,
  excludedQuestions = [],
  customQuestionsCount,
  driveBankMeta = null,
  driveBankSyncing = false,
  driveBankSyncError = null,
  onSyncDriveBank,
  onAddSingle,
  onImportUniversal,
  onUpdateQuestion,
  onBatchUpdateQuestions,
  onExcludeQuestion,
  onRestoreExcludedQuestion,
  onDeleteQuestion,
  onClearQuestionBank,
  onApplyBankReaudit,
  onReclassifyBankTopicsLocally,
  autoReaudit,
  onExportBackup,
  onExportCustomBank,
  onToast,
  driveSyncSlot,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [search, setSearch] = useState('');
  const [temaFilter, setTemaFilter] = useState<string>('all');
  const [bloqueFilter, setBloqueFilter] = useState<'ALL' | StudyQuestionBlock>('ALL');
  const [viewFilter, setViewFilter] = useState<'active' | 'pending_format' | 'excluded'>('active');
  const [page, setPage] = useState(0);

  // Importer panel
  const [pasteText, setPasteText] = useState('');
  const [importSource, setImportSource] = useState('Academia');
  const [importing, setImporting] = useState(false);

  // Double-confirm wipe bank
  const [clearStep, setClearStep] = useState<0 | 1 | 2>(0);
  const [clearing, setClearing] = useState(false);

  // Last Drive Apps Script sync summary
  const [lastDriveSyncSummary, setLastDriveSyncSummary] = useState<string | null>(null);

  const handleSyncDriveBankClick = async () => {
    if (!onSyncDriveBank) return;
    setLastDriveSyncSummary(null);
    const res = await onSyncDriveBank();
    if (res.ok) {
      const summary =
        res.addedCount > 0
          ? `+${res.addedCount.toLocaleString('es-ES')} nuevas (${res.duplicateCount.toLocaleString('es-ES')} duplicadas omitidas)`
          : `Al día · 0 nuevas (${res.duplicateCount.toLocaleString('es-ES')} ya presentes)`;
      setLastDriveSyncSummary(summary);
      onToast(
        `Banco sincronizado desde Drive: ${res.totalLoaded.toLocaleString('es-ES')} preguntas cargadas (${summary})`
      );
    } else if (res.errorMessage) {
      onToast(res.errorMessage);
    }
  };

  // Existing bank batch re-audit modal & strict topic audit modal
  const [showReauditModal, setShowReauditModal] = useState(false);
  const [showTopicAuditModal, setShowTopicAuditModal] = useState(false);
  const pendingReauditCount = useMemo(() => countPendingReaudit(allQuestions), [allQuestions]);

  // 100% local OCR typo cleaner, quick question editor & 1-tap inline topic changer
  const [showTypoCleaner, setShowTypoCleaner] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState<StudyQuestion | null>(null);
  const [quickTopicQuestionId, setQuickTopicQuestionId] = useState<string | null>(null);
  const [quickTopicSavingId, setQuickTopicSavingId] = useState<string | null>(null);

  // Manual question form (Schema v2)
  const [showManual, setShowManual] = useState(false);
  const [mBloque, setMBloque] = useState<StudyQuestionBlock>('TEORIA');
  const [mTema, setMTema] = useState(1);
  const [mEnunciado, setMEnunciado] = useState('');
  const [mA, setMA] = useState('');
  const [mB, setMB] = useState('');
  const [mC, setMC] = useState('');
  const [mCorrecta, setMCorrecta] = useState<0 | 1 | 2>(0);
  const [mRetro, setMRetro] = useState('');
  const [mOrigen, setMOrigen] = useState('Manual');

  const manualHasDependentOption =
    hasDependentOptionPhrase(mA) ||
    hasDependentOptionPhrase(mB) ||
    hasDependentOptionPhrase(mC);

  const pendingVisualFormatCount = useMemo(
    () => allQuestions.filter((q) => isPendingVisualFormatQuestion(q)).length,
    [allQuestions]
  );

  const unclassifiedCount = useMemo(
    () =>
      allQuestions.filter(
        (q) => q.bloque === 'TEORIA' && resolveQuestionTopicNumber(q) === UNCLASSIFIED_TOPIC_NUMBER
      ).length,
    [allQuestions]
  );

  const filtered = useMemo(() => {
    const qLower = search.trim().toLowerCase();
    const baseList =
      viewFilter === 'excluded'
        ? excludedQuestions
        : viewFilter === 'pending_format'
        ? allQuestions.filter((q) => isPendingVisualFormatQuestion(q))
        : allQuestions;
    const selectedTopicNum = temaFilter !== 'all' ? Number(temaFilter) : null;
    return baseList.filter((q) => {
      if (bloqueFilter !== 'ALL' && q.bloque !== bloqueFilter) return false;
      if (selectedTopicNum !== null) {
        if (q.bloque !== 'TEORIA') return false;
        if (resolveQuestionTopicNumber(q) !== selectedTopicNum) return false;
      }
      if (qLower) {
        const hay = `${q.enunciado} ${q.retroalimentacion} ${q.origen} ${q.fuente ?? ''} ${q.opciones
          .map((o) => o.texto)
          .join(' ')}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
  }, [allQuestions, excludedQuestions, viewFilter, search, temaFilter, bloqueFilter]);

  const handleQuickTopicSelect = async (q: StudyQuestion, rawValue: string) => {
    let target: { bloque: StudyQuestionBlock; tema: number | null };
    if (rawValue === 'INGLES') {
      target = { bloque: 'INGLES', tema: null };
    } else if (rawValue === 'PSICOTECNICOS') {
      target = { bloque: 'PSICOTECNICOS', tema: null };
    } else {
      const parsedNum = Number(rawValue);
      if (!Number.isInteger(parsedNum) || parsedNum < 0 || parsedNum > 45) return;
      target = { bloque: 'TEORIA', tema: parsedNum };
    }
    const moved = applyQuestionTopicMove(q, target);
    setQuickTopicSavingId(q.id);
    try {
      const res = await onUpdateQuestion(moved);
      if (res.ok) {
        setQuickTopicQuestionId(null);
        const dest = formatQuestionDestinationLabel(moved.bloque, moved.tema);
        onToast(
          res.syncedToCloud
            ? `Tema fijado manualmente en ${dest} y sincronizado`
            : `Tema fijado manualmente en ${dest}`
        );
      } else if (res.errorMessage) {
        onToast(res.errorMessage);
      }
    } finally {
      setQuickTopicSavingId(null);
    }
  };

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageItems = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const handleRunImport = async (raw: string, source: string) => {
    if (!raw.trim()) return;
    setImporting(true);
    try {
      const res = await onImportUniversal(raw, source);
      if (res.restoredBackup) {
        onToast(
          `Respaldo restaurado (+${res.added} preguntas nuevas, ${res.duplicates} duplicadas)`
        );
      } else if (res.added > 0) {
        onToast(
          `Importadas ${res.added} preguntas (${res.duplicates} duplicadas, ${res.skipped} omitidas)`
        );
      } else {
        onToast(
          `No se añadieron preguntas nuevas (${res.duplicates} duplicadas, ${res.skipped} no válidas)`
        );
      }
      setPasteText('');
    } finally {
      setImporting(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    const label = file.name.replace(/\.(json|csv|txt)$/i, '').slice(0, 60) || importSource;
    await handleRunImport(text, label);
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mEnunciado.trim().length < 5 || !mA.trim() || !mB.trim() || !mC.trim()) {
      onToast('Rellena el enunciado y las 3 opciones A, B y C');
      return;
    }
    const res = await onAddSingle({
      bloque: mBloque,
      tema: mBloque === 'TEORIA' ? mTema : null,
      topicNumber: mBloque === 'TEORIA' ? mTema : 0,
      topicName:
        mBloque === 'TEORIA'
          ? getCanonicalTopicName(mTema)
          : mBloque === 'INGLES'
            ? 'Inglés'
            : 'Psicotécnicos',
      topicLocked: true,
      enunciado: mEnunciado,
      opciones: [
        { texto: mA.trim(), esCorrecta: mCorrecta === 0 },
        { texto: mB.trim(), esCorrecta: mCorrecta === 1 },
        { texto: mC.trim(), esCorrecta: mCorrecta === 2 },
      ],
      permitirBarajado: !manualHasDependentOption,
      retroalimentacion: mRetro.trim(),
      actualizadaBOE: true,
      origen: mOrigen.trim() || 'Manual',
    });
    if (res.duplicate) {
      onToast('Esa pregunta ya existe en tu banco');
      return;
    }
    setMEnunciado('');
    setMA('');
    setMB('');
    setMC('');
    setMRetro('');
    setShowManual(false);
    onToast(
      manualHasDependentOption
        ? 'Pregunta guardada (opción dependiente fijada en c) y barajado bloqueado)'
        : 'Pregunta guardada en Esquema v2 y sincronizada'
    );
  };

  const handleDownloadTemplate = () => {
    const sample = [
      {
        bloque: 'TEORIA',
        tema: 1,
        enunciado:
          'Según el art. 1.1 del Código Civil, las fuentes del ordenamiento jurídico español son:',
        opciones: [
          { texto: 'La ley, la costumbre y los principios generales del derecho', esCorrecta: true },
          { texto: 'La Constitución, la jurisprudencia y los reglamentos', esCorrecta: false },
          { texto: 'La ley, los decretos y los tratados únicamente', esCorrecta: false },
        ],
        permitirBarajado: true,
        retroalimentacion:
          'Art. 1.1 Código Civil: Las fuentes del ordenamiento jurídico español son la ley, la costumbre y los principios generales del derecho.',
        actualizadaBOE: true,
        origen: 'Plantilla v2',
      },
    ];
    const blob = new Blob([JSON.stringify(sample, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'plantilla_preguntas_v2.json';
    a.click();
    URL.revokeObjectURL(url);
    onToast('Plantilla JSON v2 descargada');
  };

  const handleConfirmClear = async () => {
    setClearing(true);
    try {
      const res = await onClearQuestionBank();
      setClearStep(0);
      setPage(0);
      onToast(
        res.deletedCount > 0
          ? `Banco vaciado (${res.deletedCount} preguntas eliminadas). Ahora está a 0.`
          : 'El banco ya estaba a 0.'
      );
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Drive Apps Script Bank Sync Card (IndexedDB offline, zero Firestore reads) */}
      <section
        data-testid="drive-apps-script-bank-card"
        className="rounded-2xl bg-[#111927] border border-emerald-400/35 p-4 sm:p-5 space-y-3"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 flex items-center justify-center shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-lg sm:text-xl font-bold text-white leading-tight">
                Banco de preguntas desde Drive (Auto-sync)
              </h2>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs text-slate-300">
                <span
                  data-testid="drive-bank-loaded-count"
                  className="font-mono-num font-bold text-emerald-300"
                >
                  {allQuestions.length.toLocaleString('es-ES')} preguntas cargadas
                </span>
                {driveBankMeta && driveBankMeta.totalArchivos > 0 && (
                  <span className="text-slate-400 font-mono-num">
                    · {driveBankMeta.totalArchivos} archivos en Drive
                  </span>
                )}
                <span data-testid="drive-bank-updated-at" className="text-slate-400">
                  · Actualización automática en segundo plano ({formatDriveBankUpdatedAt(driveBankMeta?.updatedAt)})
                </span>
              </div>
              {lastDriveSyncSummary && (
                <p
                  data-testid="drive-bank-sync-summary"
                  className="text-xs text-emerald-300 mt-1"
                >
                  {lastDriveSyncSummary}
                </p>
              )}
            </div>
          </div>

          {onSyncDriveBank && (
            <button
              type="button"
              disabled={driveBankSyncing}
              onClick={() => void handleSyncDriveBankClick()}
              data-testid="sync-drive-bank-btn"
              aria-label="Comprobar novedades del banco en Drive"
              title="Se sincroniza solo en segundo plano · Pulsa solo si quieres comprobar ahora"
              className="min-h-[38px] px-3 rounded-xl bg-[#090e17] border border-[#223047] hover:border-emerald-400/60 disabled:opacity-60 text-slate-300 hover:text-emerald-300 font-semibold text-xs inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors"
            >
              {driveBankSyncing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 text-emerald-400" />
              )}
              <span>{driveBankSyncing ? 'Sincronizando…' : 'Comprobar ahora'}</span>
            </button>
          )}
        </div>

        {driveBankSyncError && (
          <div
            data-testid="drive-bank-sync-error"
            className="rounded-xl bg-rose-500/10 border border-rose-500/35 px-3.5 py-2.5 text-xs text-rose-200 flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{driveBankSyncError}</span>
          </div>
        )}
      </section>

      {driveSyncSlot}
      {/* Universal Importer & Backup Controls */}
      <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl font-bold text-white">
              Importador Universal & Respaldo (Esquema v2)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Importa preguntas en JSON v2, JSON clásico o CSV (con punto y coma). Cada pregunta guarda opciones vinculadas con su estado de respuesta correcta.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="min-h-[36px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-sky-400" /> Plantilla JSON v2
            </button>
            <button
              type="button"
              onClick={onExportCustomBank}
              className="min-h-[36px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400" /> Exportar banco ({customQuestionsCount})
            </button>
            <button
              type="button"
              onClick={onExportBackup}
              className="min-h-[36px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-amber-400" /> Copia completa
            </button>
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,.csv,.txt"
          onChange={(e) => void handleFileChange(e)}
          className="hidden"
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <div className="lg:col-span-8 space-y-2">
            <label htmlFor="study-import-text" className="sr-only">
              Pegar JSON o CSV de preguntas
            </label>
            <textarea
              id="study-import-text"
              rows={3}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="Pega aquí tu JSON v2, backup o líneas CSV (tema;enunciado;A;B;C;correcta;ref;exp)..."
              className="w-full rounded-xl bg-[#090e17] border border-[#223047] p-3 text-xs font-mono text-white outline-none focus:border-sky-400"
            />
          </div>
          <div className="lg:col-span-4 flex flex-col justify-between gap-2">
            <div>
              <label htmlFor="import-source" className="block text-[11px] font-semibold text-slate-400 mb-1">
                Etiqueta de origen
              </label>
              <input
                id="import-source"
                type="text"
                value={importSource}
                onChange={(e) => setImportSource(e.target.value)}
                className="w-full min-h-[38px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs text-white outline-none focus:border-sky-400"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={importing || !pasteText.trim()}
                onClick={() => void handleRunImport(pasteText, importSource)}
                className="min-h-[40px] rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-40 text-slate-950 font-bold text-xs cursor-pointer"
              >
                Importar texto
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[40px] rounded-xl bg-[#172234] border border-[#223047] text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <FileUp className="w-3.5 h-3.5 text-sky-400" /> Subir archivo
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#223047]">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowManual((v) => !v)}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-sky-400 hover:text-sky-300 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />{' '}
              {showManual ? 'Ocultar formulario manual' : 'Añadir pregunta manual'}
            </button>

            <button
              type="button"
              disabled={allQuestions.length === 0}
              onClick={() => setShowTopicAuditModal(true)}
              data-testid="open-topic-audit-btn"
              className="min-h-[38px] px-3.5 rounded-xl bg-emerald-500/15 border border-emerald-400/45 hover:bg-emerald-500/25 disabled:opacity-40 text-xs font-bold text-emerald-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ListChecks className="w-4 h-4 text-emerald-400" />
              Auditar temas del banco
              {unclassifiedCount > 0 && (
                <span className="font-mono-num text-[10px] px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-200">
                  {unclassifiedCount} sin clas.
                </span>
              )}
            </button>

            <button
              type="button"
              disabled={allQuestions.length === 0}
              onClick={() => {
                if (autoReaudit?.running) {
                  autoReaudit.pause();
                }
                setShowReauditModal(true);
              }}
              data-testid="open-bank-reaudit-btn"
              className="min-h-[38px] px-3.5 rounded-xl bg-sky-500/15 border border-sky-400/45 hover:bg-sky-500/25 disabled:opacity-40 text-xs font-bold text-sky-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 text-sky-400" />
              Re-auditar banco existente
              {pendingReauditCount > 0 && (
                <span className="font-mono-num text-[10px] px-1.5 py-0.5 rounded bg-sky-400/20 text-sky-200">
                  {pendingReauditCount} pend.
                </span>
              )}
            </button>
          </div>

          <button
            type="button"
            disabled={clearing}
            onClick={() => setClearStep((prev) => (prev === 0 ? 1 : 0))}
            className="min-h-[38px] px-3.5 rounded-xl bg-rose-500/10 border border-rose-500/40 hover:bg-rose-500/20 text-xs font-bold text-rose-300 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" /> Vaciar banco de preguntas
          </button>
        </div>

        {/* Automatic background re-audit + continuous 45-topic grouping strip */}
        {autoReaudit && allQuestions.length > 0 && (() => {
          const auditedCount = Math.max(0, allQuestions.length - pendingReauditCount);
          const pct = Math.min(100, Math.round((auditedCount / allQuestions.length) * 100));
          const topicPct = Math.min(
            100,
            Math.round((autoReaudit.topicVerifiedCount / allQuestions.length) * 100)
          );
          const isBoeUpToDate = pendingReauditCount === 0;
          const isTopicsUpToDate = autoReaudit.topicPendingCount === 0;
          const isFullyUpToDate = isBoeUpToDate && isTopicsUpToDate;
          const borderTone = autoReaudit.lastError
            ? 'border-amber-400/45 bg-amber-500/8'
            : isFullyUpToDate
              ? 'border-emerald-400/35 bg-emerald-500/8'
              : autoReaudit.running
                ? 'border-sky-400/45 bg-sky-500/10'
                : 'border-[#223047] bg-[#090e17]';

          return (
            <div
              data-testid="auto-reaudit-strip"
              className={`rounded-xl border p-3.5 space-y-2.5 ${borderTone}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {autoReaudit.running ? (
                    <Loader2 className="w-4 h-4 text-sky-400 animate-spin shrink-0" />
                  ) : autoReaudit.lastError ? (
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  ) : isFullyUpToDate ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <Sparkles className="w-4 h-4 text-sky-400 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white leading-snug">
                      {autoReaudit.topicRunning
                        ? `Agrupando temas (1–45) en segundo plano · ${autoReaudit.topicVerifiedCount.toLocaleString('es-ES')}/${allQuestions.length.toLocaleString('es-ES')} (${topicPct}%)`
                        : autoReaudit.running
                          ? `Auto-auditoría BOE 2026 en segundo plano · ${auditedCount}/${allQuestions.length} (${pct}%)`
                          : isFullyUpToDate
                            ? `Banco al día · ${auditedCount.toLocaleString('es-ES')}/${allQuestions.length.toLocaleString('es-ES')} auditadas y agrupadas en sus 45 temas`
                            : autoReaudit.lastError
                              ? 'Comprobación automática detenida temporalmente'
                              : !autoReaudit.enabled
                                ? `Comprobación automática desactivada · ${autoReaudit.topicPendingCount.toLocaleString('es-ES')} temas por verificar`
                                : autoReaudit.paused
                                  ? `Comprobación en pausa · ${autoReaudit.topicPendingCount.toLocaleString('es-ES')} temas por verificar`
                                  : `Agrupación continua por temas activa · ${autoReaudit.topicVerifiedCount.toLocaleString('es-ES')}/${allQuestions.length.toLocaleString('es-ES')} verificadas (${topicPct}%)`}
                    </p>
                    <p className="text-[11px] text-slate-400 leading-snug">
                      {isFullyUpToDate
                        ? 'Todas las preguntas están verificadas en su tema real (1–45) y guardadas en IndexedDB sin consumir cuota de Firebase.'
                        : 'Comprueba cada pregunta contra el temario oficial (45 temas) en segundo plano y antes de iniciar cada test por tema — 100% offline en IndexedDB (0 escrituras en Firebase).'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {onReclassifyBankTopicsLocally && (
                    <button
                      type="button"
                      onClick={() => {
                        void onReclassifyBankTopicsLocally().then((res) => {
                          onToast(
                            res.movedCount > 0
                              ? `Agrupación rápida: ${res.movedCount} preguntas reubicadas a su tema correcto (${res.locallyConfirmedCount} confirmadas).`
                              : `Agrupación rápida completada (${res.locallyConfirmedCount} confirmadas). La verificación profunda sigue en segundo plano.`
                          );
                          autoReaudit.runNow();
                        });
                      }}
                      data-testid="reclassify-topics-now-btn"
                      className="min-h-[34px] px-3 rounded-lg bg-[#090e17] border border-sky-400/40 hover:border-sky-300 text-xs font-semibold text-sky-200 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Wand2 className="w-3.5 h-3.5 text-sky-400" /> Reagrupar temas
                    </button>
                  )}

                  {autoReaudit.running ? (
                    <button
                      type="button"
                      onClick={autoReaudit.pause}
                      data-testid="auto-reaudit-pause-btn"
                      className="min-h-[34px] px-3 rounded-lg bg-[#090e17] border border-[#223047] hover:border-slate-500 text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Pause className="w-3.5 h-3.5" /> Pausar
                    </button>
                  ) : (
                    !isFullyUpToDate &&
                    (autoReaudit.paused || Boolean(autoReaudit.lastError) || !autoReaudit.enabled) && (
                      <button
                        type="button"
                        onClick={
                          autoReaudit.lastError || !autoReaudit.enabled
                            ? autoReaudit.runNow
                            : autoReaudit.resume
                        }
                        data-testid="auto-reaudit-resume-btn"
                        className="min-h-[34px] px-3 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                        {autoReaudit.lastError
                          ? 'Reintentar ahora'
                          : !autoReaudit.enabled
                            ? 'Activar y ejecutar'
                            : 'Reanudar'}
                      </button>
                    )
                  )}

                  <button
                    type="button"
                    aria-pressed={autoReaudit.enabled}
                    onClick={autoReaudit.toggleEnabled}
                    data-testid="auto-reaudit-toggle-btn"
                    className={`min-h-[34px] px-3 rounded-lg border text-xs font-bold cursor-pointer transition-colors ${
                      autoReaudit.enabled
                        ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200 hover:bg-emerald-500/25'
                        : 'bg-[#090e17] border-[#223047] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Automática: {autoReaudit.enabled ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>

              {(!isFullyUpToDate || autoReaudit.totals.processed > 0 || autoReaudit.topicCheckedSession > 0) && (
                <div className="space-y-1.5">
                  <div className="h-1.5 w-full rounded-full bg-[#172234] overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        isFullyUpToDate ? 'bg-emerald-400' : 'bg-sky-400'
                      }`}
                      style={{ width: `${isBoeUpToDate ? topicPct : pct}%` }}
                    />
                  </div>

                  <div
                    data-testid="auto-reaudit-totals"
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono-num text-slate-300"
                  >
                    <span className="text-sky-300">
                      Temas verificados: {autoReaudit.topicVerifiedCount.toLocaleString('es-ES')}/
                      {allQuestions.length.toLocaleString('es-ES')} ({topicPct}%)
                    </span>
                    {autoReaudit.topicMovedTotal > 0 && (
                      <span className="text-emerald-300">
                        Reubicadas de tema: {autoReaudit.topicMovedTotal}
                      </span>
                    )}
                    {autoReaudit.totals.processed > 0 && (
                      <>
                        <span>BOE revisadas: {autoReaudit.totals.processed}</span>
                        <span className="text-amber-300">
                          Claves corregidas: {autoReaudit.totals.keyFixed}
                        </span>
                        <span className="text-rose-300">
                          Eliminadas: {autoReaudit.totals.deleted}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              )}

              {autoReaudit.lastError && (
                <p
                  role="alert"
                  className="text-[11px] text-amber-200 bg-amber-500/10 border border-amber-400/35 rounded-lg px-2.5 py-1.5"
                >
                  {autoReaudit.lastError}
                </p>
              )}
            </div>
          );
        })()}

        {/* Double confirmation wipe flow */}
        {clearStep === 1 && (
          <div
            role="alert"
            className="rounded-xl bg-amber-500/10 border border-amber-400/45 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-100"
          >
            <span>
              <strong>Paso 1/2:</strong> ¿Seguro que quieres borrar las{' '}
              <strong>{allQuestions.length}</strong> preguntas del banco (IndexedDB local)?
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setClearStep(0)}
                className="min-h-[34px] px-3 rounded-lg bg-[#090e17] border border-[#223047] text-slate-200 font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => setClearStep(2)}
                className="min-h-[34px] px-3 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold cursor-pointer"
              >
                Sí, continuar (1/2)
              </button>
            </div>
          </div>
        )}

        {clearStep === 2 && (
          <div
            role="alert"
            className="rounded-xl bg-rose-500/15 border border-rose-500/60 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-rose-100"
          >
            <span>
              <strong>Paso 2/2 (Confirmación final):</strong> Se vaciará todo el banco a 0 de forma irreversible.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={clearing}
                onClick={() => setClearStep(0)}
                className="min-h-[34px] px-3 rounded-lg bg-[#090e17] border border-[#223047] text-slate-200 font-semibold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={clearing}
                onClick={() => void handleConfirmClear()}
                className="min-h-[34px] px-3 rounded-lg bg-rose-500 hover:bg-rose-400 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {clearing ? 'Vaciando...' : 'Confirmar borrado definitivo'}
              </button>
            </div>
          </div>
        )}

        {showManual && (
          <form
            onSubmit={(e) => void handleManualSubmit(e)}
            className="rounded-xl bg-[#090e17] border border-[#223047] p-4 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="m-bloque" className="block text-xs font-semibold text-slate-400 mb-1">
                  Bloque
                </label>
                <select
                  id="m-bloque"
                  value={mBloque}
                  onChange={(e) => setMBloque(e.target.value as StudyQuestionBlock)}
                  className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white"
                >
                  <option value="TEORIA">TEORIA (Temas 1–45)</option>
                  <option value="INGLES">INGLES</option>
                  <option value="PSICOTECNICOS">PSICOTECNICOS</option>
                </select>
              </div>
              <div>
                <label htmlFor="m-tema" className="block text-xs font-semibold text-slate-400 mb-1">
                  Tema BOE (solo Teoría)
                </label>
                <select
                  id="m-tema"
                  value={mTema}
                  disabled={mBloque !== 'TEORIA'}
                  onChange={(e) => setMTema(Number(e.target.value))}
                  className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white disabled:opacity-45"
                >
                  {TEMARIO.map((t) => (
                    <option key={t.num} value={t.num}>
                      T{t.num} · {t.titulo}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="m-corr" className="block text-xs font-semibold text-slate-400 mb-1">
                  Respuesta correcta
                </label>
                <select
                  id="m-corr"
                  value={mCorrecta}
                  onChange={(e) => setMCorrecta(Number(e.target.value) as 0 | 1 | 2)}
                  className="w-full min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white"
                >
                  <option value={0}>Opción A</option>
                  <option value={1}>Opción B</option>
                  <option value={2}>Opción C</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="m-enun" className="block text-xs font-semibold text-slate-400 mb-1">
                Enunciado
              </label>
              <textarea
                id="m-enun"
                rows={2}
                value={mEnunciado}
                onChange={(e) => setMEnunciado(e.target.value)}
                placeholder="Escribe el enunciado exacto de la pregunta..."
                className="w-full rounded-lg bg-[#111927] border border-[#223047] p-2.5 text-xs text-white outline-none focus:border-sky-400"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                value={mA}
                onChange={(e) => setMA(e.target.value)}
                placeholder="Opción A"
                aria-label="Opción A"
                className="min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white"
              />
              <input
                type="text"
                value={mB}
                onChange={(e) => setMB(e.target.value)}
                placeholder="Opción B"
                aria-label="Opción B"
                className="min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white"
              />
              <input
                type="text"
                value={mC}
                onChange={(e) => setMC(e.target.value)}
                placeholder="Opción C"
                aria-label="Opción C"
                className="min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white"
              />
            </div>

            {manualHasDependentOption && (
              <p className="text-[11px] text-amber-300 inline-flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                Opción dependiente detectada: se fijará automáticamente en posición c) con barajado bloqueado.
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={mRetro}
                onChange={(e) => setMRetro(e.target.value)}
                placeholder="Retroalimentación / referencia BOE (opcional)"
                aria-label="Retroalimentación"
                className="min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white"
              />
              <input
                type="text"
                value={mOrigen}
                onChange={(e) => setMOrigen(e.target.value)}
                placeholder="Origen (ej. Manual, Simulacro Oficial)"
                aria-label="Origen"
                className="min-h-[38px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-white"
              />
            </div>

            <button
              type="submit"
              className="min-h-[40px] px-5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs cursor-pointer"
            >
              Guardar pregunta en el banco
            </button>
          </form>
        )}
      </section>

      {/* Bank Search & List */}
      <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="font-display text-xl font-bold text-white">
              {viewFilter === 'excluded'
                ? `Preguntas descartadas (${filtered.length})`
                : viewFilter === 'pending_format'
                ? `Formato pendiente (${filtered.length})`
                : `Banco activo (${filtered.length} preguntas)`}
            </h3>
            <button
              type="button"
              onClick={() => setShowTypoCleaner(true)}
              disabled={allQuestions.length === 0}
              data-testid="bank-review-typos-btn"
              className="min-h-[36px] px-3 rounded-xl bg-emerald-500/15 border border-emerald-400/45 hover:bg-emerald-400 hover:text-slate-950 text-emerald-300 font-bold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40"
            >
              <Wand2 className="w-3.5 h-3.5" aria-hidden="true" />
              Revisar erratas
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(0);
                }}
                placeholder="Buscar enunciado o ley..."
                aria-label="Buscar en el banco de preguntas"
                className="min-h-[38px] pl-8 pr-3 rounded-xl bg-[#090e17] border border-[#223047] text-xs text-white outline-none focus:border-sky-400"
              />
            </div>

            <select
              value={bloqueFilter}
              onChange={(e) => {
                setBloqueFilter(e.target.value as 'ALL' | StudyQuestionBlock);
                setPage(0);
              }}
              aria-label="Filtrar por bloque"
              className="min-h-[38px] px-2.5 rounded-xl bg-[#090e17] border border-[#223047] text-xs text-white"
            >
              <option value="ALL">Todos ({allQuestions.length})</option>
              <option value="TEORIA">Teoría</option>
              <option value="INGLES">Inglés</option>
              <option value="PSICOTECNICOS">Psicotécnicos</option>
            </select>

            <select
              value={temaFilter}
              data-testid="bank-tema-filter-select"
              onChange={(e) => {
                setTemaFilter(e.target.value);
                setPage(0);
              }}
              aria-label="Filtrar por tema"
              className="min-h-[38px] px-2.5 rounded-xl bg-[#090e17] border border-[#223047] text-xs text-white"
            >
              <option value="all">Todos los temas</option>
              <option value="0">
                Sin clasificar (0){unclassifiedCount > 0 ? ` (${unclassifiedCount})` : ''}
              </option>
              {TEMARIO.map((t) => (
                <option key={t.num} value={String(t.num)}>
                  Tema {t.num}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Status view filter: Active / Formato pendiente / Descartadas */}
        <div
          role="tablist"
          aria-label="Estado de preguntas del banco"
          className="flex flex-wrap items-center gap-1.5 pt-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewFilter === 'active'}
            data-testid="bank-filter-active"
            onClick={() => {
              setViewFilter('active');
              setPage(0);
            }}
            className={`min-h-[34px] px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
              viewFilter === 'active'
                ? 'bg-sky-400/15 border-sky-400 text-sky-200'
                : 'bg-[#090e17] border-[#223047] text-slate-400 hover:text-white'
            }`}
          >
            Activas ({allQuestions.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewFilter === 'pending_format'}
            data-testid="bank-filter-pending-format"
            onClick={() => {
              setViewFilter('pending_format');
              setPage(0);
            }}
            className={`min-h-[34px] px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
              viewFilter === 'pending_format'
                ? 'bg-amber-400/15 border-amber-400 text-amber-200'
                : 'bg-[#090e17] border-[#223047] text-slate-400 hover:text-amber-200'
            }`}
          >
            Formato pendiente ({pendingVisualFormatCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewFilter === 'excluded'}
            data-testid="bank-filter-excluded"
            onClick={() => {
              setViewFilter('excluded');
              setPage(0);
            }}
            className={`min-h-[34px] px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
              viewFilter === 'excluded'
                ? 'bg-rose-500/15 border-rose-400 text-rose-200'
                : 'bg-[#090e17] border-[#223047] text-slate-400 hover:text-rose-200'
            }`}
          >
            Descartadas ({excludedQuestions.length})
          </button>
        </div>

        <div className="divide-y divide-[#223047]">
          {pageItems.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">
              {viewFilter === 'excluded'
                ? 'No hay preguntas descartadas como defectuosas.'
                : viewFilter === 'pending_format'
                ? 'No hay preguntas con formato visual pendiente (subrayado/negrita/cursiva).'
                : allQuestions.length === 0
                ? 'Tu banco está vacío (0 preguntas). Sube PDFs de tests o añade preguntas arriba.'
                : 'No hay preguntas que coincidan con ese filtro.'}
            </p>
          ) : (
            pageItems.map((q) => {
              const corrIdx = getCorrectOptionIndex(q.opciones);
              const corrLetter = getCorrectOptionLetter(q.opciones);
              const boeBlock = getBoeBlockForQuestion(q);
              const resolvedNum = resolveQuestionTopicNumber(q);
              const isPendingFormat = isPendingVisualFormatQuestion(q);
              const isQuickTopicOpen = quickTopicQuestionId === q.id;
              const isQuickTopicSaving = quickTopicSavingId === q.id;
              const currentQuickVal =
                q.bloque === 'TEORIA' ? String(Math.max(0, resolvedNum)) : q.bloque;
              return (
                <article
                  key={q.id}
                  data-testid="bank-question-row"
                  className="py-3.5 flex items-start justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span
                        className={`font-bold inline-flex items-center gap-1 ${
                          q.bloque === 'TEORIA' && resolvedNum === 0
                            ? 'text-amber-300'
                            : 'text-sky-400'
                        }`}
                      >
                        {q.bloque === 'TEORIA'
                          ? resolvedNum >= 1
                            ? `T${resolvedNum} · Bloque ${boeBlock ?? 'A'}`
                            : 'Sin clasificar (0)'
                          : q.bloque}
                        {q.topicLocked && (
                          <span
                            data-testid="bank-topic-locked-badge"
                            title="Tema fijado manualmente (las auditorías respetan esta elección)"
                            className="inline-flex items-center text-emerald-400"
                          >
                            <Lock className="w-3 h-3" aria-hidden="true" />
                          </span>
                        )}
                      </span>
                      {viewFilter !== 'excluded' && (
                        isQuickTopicOpen ? (
                          <span className="inline-flex items-center gap-1">
                            <select
                              data-testid="bank-inline-topic-select"
                              aria-label="Seleccionar tema exacto"
                              disabled={isQuickTopicSaving}
                              value={currentQuickVal}
                              onChange={(e) => void handleQuickTopicSelect(q, e.target.value)}
                              className="min-h-[26px] max-w-[240px] rounded-md bg-[#090e17] border border-sky-400 px-1.5 text-[11px] font-semibold text-white outline-none"
                            >
                              <option value="0">0 · {UNCLASSIFIED_TOPIC_NAME}</option>
                              {(['A', 'B', 'C'] as StudyBlockId[]).map((blk) => (
                                <optgroup
                                  key={blk}
                                  label={`Bloque ${blk} · ${BLOQUE_INFO[blk].name}`}
                                >
                                  {TEMARIO.filter((t) => t.bloque === blk).map((t) => (
                                    <option key={t.num} value={String(t.num)}>
                                      T{t.num} · {t.titulo}
                                    </option>
                                  ))}
                                </optgroup>
                              ))}
                              <optgroup label="Otros bloques">
                                <option value="INGLES">Inglés</option>
                                <option value="PSICOTECNICOS">Psicotécnicos</option>
                              </optgroup>
                            </select>
                            <button
                              type="button"
                              onClick={() => setQuickTopicQuestionId(null)}
                              className="px-1.5 py-0.5 rounded bg-[#172234] text-slate-300 hover:text-white text-[10px] font-semibold cursor-pointer"
                            >
                              Cerrar
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            data-testid="bank-change-topic-btn"
                            onClick={() => setQuickTopicQuestionId(q.id)}
                            title="Cambiar tema en 1 toque y fijarlo manualmente"
                            className="px-2 py-0.5 rounded-md bg-sky-500/10 border border-sky-400/35 hover:bg-sky-500/20 text-sky-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <FolderInput className="w-3 h-3" aria-hidden="true" />
                            Cambiar tema
                          </button>
                        )
                      )}
                      <span className="text-slate-500">·</span>
                      <span className="text-slate-400">{q.fuente || q.origen}</span>
                      {!q.permitirBarajado && (
                        <>
                          <span className="text-slate-500">·</span>
                          <span className="text-amber-300 inline-flex items-center gap-1">
                            <Lock className="w-3 h-3" /> Orden fijo
                          </span>
                        </>
                      )}
                      {isPendingFormat && (
                        <>
                          <span className="text-slate-500">·</span>
                          <span
                            data-testid="pending-format-badge"
                            title="Menciona texto subrayado, negrita o cursiva pero carece de formato explícito; excluida de simulacros y PDFs"
                            className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/40 text-amber-300 font-semibold"
                          >
                            Formato pendiente
                          </span>
                        </>
                      )}
                      {q.actualizadaBOE && (
                        <>
                          <span className="text-slate-500">·</span>
                          <span className="text-emerald-400">BOE OK</span>
                        </>
                      )}
                      {q.auditVersion === CURRENT_AUDIT_VERSION && (
                        <>
                          <span className="text-slate-500">·</span>
                          <span className="text-sky-300 font-mono">
                            {CURRENT_AUDIT_VERSION}
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-xs sm:text-sm font-semibold text-white leading-snug">
                      <FormattedQuestionText text={q.enunciado} />
                    </p>
                    <p className="text-[11px] text-emerald-400">
                      Correcta ({corrLetter}): <FormattedQuestionText text={q.opciones[corrIdx].texto} />
                    </p>
                    {q.retroalimentacion && (
                      <p className="text-[11px] text-slate-400 line-clamp-2">
                        {q.retroalimentacion}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {viewFilter === 'excluded' ? (
                      onRestoreExcludedQuestion && (
                        <button
                          type="button"
                          data-testid="bank-restore-question-btn"
                          onClick={() => {
                            void onRestoreExcludedQuestion(q.id);
                            onToast('Pregunta restaurada al banco activo');
                          }}
                          aria-label={`Restaurar pregunta ${q.tema !== null ? `de tema ${q.tema}` : q.bloque}`}
                          title="Restaurar esta pregunta al banco activo"
                          className="min-h-[34px] px-2.5 rounded-lg bg-emerald-500/15 border border-emerald-400/45 text-emerald-300 hover:bg-emerald-500/25 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Restaurar</span>
                        </button>
                      )
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => setEditingQuestion(q)}
                          aria-label={`Editar pregunta ${q.tema !== null ? `de tema ${q.tema}` : q.bloque}`}
                          title="Editar pregunta"
                          className="min-h-[34px] px-2.5 rounded-lg bg-[#090e17] border border-[#223047] text-sky-300 hover:border-sky-400 hover:text-sky-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                          <span className="hidden sm:inline">Editar</span>
                        </button>
                        {onExcludeQuestion && (
                          <button
                            type="button"
                            data-testid="bank-exclude-question-btn"
                            onClick={() => {
                              void onExcludeQuestion(q);
                              onToast('Pregunta descartada como defectuosa');
                            }}
                            aria-label={`Descartar pregunta defectuosa ${q.tema !== null ? `de tema ${q.tema}` : q.bloque}`}
                            title="Descartar pregunta defectuosa (excluir de tests y PDFs)"
                            className="min-h-[34px] px-2.5 rounded-lg bg-[#090e17] border border-[#223047] text-amber-300/90 hover:border-amber-400/60 hover:text-amber-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                            <span className="hidden sm:inline">Descartar</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            void onDeleteQuestion(q);
                            onToast('Pregunta eliminada');
                          }}
                          aria-label={`Eliminar pregunta ${q.tema !== null ? `de tema ${q.tema}` : q.bloque}`}
                          className="p-2 rounded-lg bg-[#090e17] border border-[#223047] text-slate-500 hover:text-rose-400 shrink-0 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </article>
              );
            })
          )}
        </div>

        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-2 border-t border-[#223047] text-xs">
            <button
              type="button"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="min-h-[36px] px-3 rounded-lg bg-[#090e17] border border-[#223047] text-slate-200 disabled:opacity-40 cursor-pointer"
            >
              Anterior
            </button>
            <span className="font-mono-num text-slate-400">
              Página {safePage + 1} de {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              className="min-h-[36px] px-3 rounded-lg bg-[#090e17] border border-[#223047] text-slate-200 disabled:opacity-40 cursor-pointer"
            >
              Siguiente
            </button>
          </div>
        )}
      </section>

      {showTopicAuditModal && (
        <StudyTopicAuditModal
          allQuestions={allQuestions}
          onBatchUpdateQuestions={onBatchUpdateQuestions}
          onClose={() => setShowTopicAuditModal(false)}
          onToast={onToast}
        />
      )}

      {showReauditModal && (
        <StudyBankReauditModal
          allQuestions={allQuestions}
          onApplyChanges={onApplyBankReaudit}
          onClose={() => setShowReauditModal(false)}
          onToast={onToast}
        />
      )}

      {showTypoCleaner && (
        <StudyTypoCleanerModal
          allQuestions={allQuestions}
          onBatchUpdateQuestions={onBatchUpdateQuestions}
          onEditQuestion={(q) => setEditingQuestion(q)}
          onClose={() => setShowTypoCleaner(false)}
          onToast={onToast}
        />
      )}

      {editingQuestion && (
        <StudyQuestionEditModal
          question={editingQuestion}
          onSave={async (updated) => {
            const res = await onUpdateQuestion(updated);
            if (res.ok) {
              onToast(
                res.syncedToCloud
                  ? 'Pregunta actualizada y sincronizada'
                  : 'Pregunta actualizada localmente'
              );
            }
            return res;
          }}
          onClose={() => setEditingQuestion(null)}
        />
      )}
    </div>
  );
};
