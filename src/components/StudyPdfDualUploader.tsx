import React, { useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Cloud,
  Database,
  FileUp,
  FolderInput,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import { TEMARIO } from '../data/studyData';
import type { BankPdfImportMode } from '../utils/bankPdfImport';
import type { DrivePdfFile } from '../utils/driveTopicMatcher';

export interface BankPdfImportProgress {
  currentFile: number;
  totalFiles: number;
  fileName: string;
  addedSoFar: number;
  stageLabel?: string;
}

export interface BankPdfImportSummary {
  filesProcessed: number;
  added: number;
  duplicates: number;
  errors: number;
}

interface StudyPdfDualUploaderProps {
  mode?: 'both' | 'bank' | 'temario';
  totalQuestions: number;
  customQuestionsCount: number;
  bankImporting: boolean;
  bankProgress: BankPdfImportProgress | null;
  lastBankImport: BankPdfImportSummary | null;
  temarioPdfCount: number;
  temarioPdfs: DrivePdfFile[];
  temaToDriveMap: Record<number, DrivePdfFile>;
  localImporting: boolean;
  onImportBankPdfs: (
    files: FileList | File[],
    temaOverride: number | null,
    mode: BankPdfImportMode
  ) => Promise<void>;
  onOpenDriveBankPicker?: (temaOverride: number | null, mode: BankPdfImportMode) => void;
  onPickTemarioPdfs: () => void;
  onPickTemarioFolder: () => void;
  onRemoveTemarioPdf: (fileId: string) => Promise<void>;
  onClearTemarioPdfs: () => Promise<void>;
  onOpenTemaPdf: (temaNum: number, temaTitle: string) => void;
  onOpenBankTab: () => void;
  onOpenTemarioTab: () => void;
}

export const StudyPdfDualUploader: React.FC<StudyPdfDualUploaderProps> = ({
  mode = 'both',
  totalQuestions,
  customQuestionsCount,
  bankImporting,
  bankProgress,
  lastBankImport,
  temarioPdfCount,
  temarioPdfs,
  temaToDriveMap,
  localImporting,
  onImportBankPdfs,
  onOpenDriveBankPicker,
  onPickTemarioPdfs,
  onPickTemarioFolder,
  onRemoveTemarioPdf,
  onClearTemarioPdfs,
  onOpenTemaPdf,
  onOpenBankTab,
  onOpenTemarioTab,
}) => {
  const bankPdfInputRef = useRef<HTMLInputElement | null>(null);
  const bankFolderInputRef = useRef<HTMLInputElement | null>(null);
  const setBankFolderInputNode = React.useCallback((el: HTMLInputElement | null) => {
    bankFolderInputRef.current = el;
    if (el) {
      el.setAttribute('webkitdirectory', '');
      el.setAttribute('directory', '');
    }
  }, []);

  const [selectedTema, setSelectedTema] = useState<string>('auto');
  const [importMode, setImportMode] = useState<BankPdfImportMode>('extract');

  const matchedTopicNums = Object.keys(temaToDriveMap)
    .map(Number)
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);

  const handleBankFilesChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const temaOverride = selectedTema === 'auto' ? null : Number(selectedTema);
    try {
      await onImportBankPdfs(files, temaOverride, importMode);
    } finally {
      e.target.value = '';
    }
  };

  const showBankCard = mode === 'both' || mode === 'bank';
  const showTemarioCard = mode === 'both' || mode === 'temario';

  return (
    <section
      aria-label={
        mode === 'bank'
          ? 'Importador de PDFs al banco de preguntas'
          : mode === 'temario'
            ? 'PDFs del temario oficial'
            : 'Opciones de carga de PDFs de estudio'
      }
      data-testid={`study-pdf-uploader-${mode}`}
      className={mode === 'both' ? 'grid grid-cols-1 lg:grid-cols-2 gap-3.5' : 'grid grid-cols-1 gap-3.5'}
    >
      {/* OPTION 1: UPLOAD PDFs TO QUESTION BANK (WITH LIVE QUESTION COUNTER) */}
      {showBankCard && (
      <div className="rounded-2xl bg-[#111927] border border-sky-400/35 p-4 flex flex-col justify-between gap-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-sky-400">
              <Database className="w-4 h-4 shrink-0" aria-hidden="true" />
              <h2 className="font-display text-lg font-bold text-white leading-tight">
                1. PDF → Banco de preguntas
              </h2>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Sube un PDF desde tu dispositivo o Google Drive: limpia marcas/academias, extrae y audita con BOE 2026 y abre la revisión previa para guardar las preguntas en el banco.
            </p>
          </div>

          <button
            type="button"
            onClick={onOpenBankTab}
            title="Ver todas las preguntas en el banco"
            className="shrink-0 rounded-xl bg-[#090e17] border border-sky-400/30 hover:border-sky-400 px-3 py-2 text-right transition-colors cursor-pointer"
          >
            <div className="font-mono-num text-xl font-black text-sky-400 leading-none">
              {totalQuestions.toLocaleString('es-ES')}
            </div>
            <div className="text-[10px] font-semibold text-slate-300 mt-1 whitespace-nowrap">
              preguntas
            </div>
          </button>
        </div>

        <input
          ref={bankPdfInputRef}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          onChange={(e) => void handleBankFilesChange(e)}
          className="hidden"
          aria-label="Seleccionar PDFs para el banco de preguntas"
        />

        <input
          ref={setBankFolderInputNode}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          onChange={(e) => void handleBankFilesChange(e)}
          className="hidden"
          aria-label="Seleccionar carpeta de PDFs para el banco de preguntas"
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <select
            aria-label="Tema destino para PDF de preguntas"
            value={selectedTema}
            onChange={(e) => setSelectedTema(e.target.value)}
            disabled={bankImporting}
            className="min-h-[38px] rounded-xl bg-[#090e17] border border-[#223047] px-2.5 text-xs text-white outline-none focus:border-sky-400"
          >
            <option value="auto">Tema: Auto detectar del PDF</option>
            {TEMARIO.map((t) => (
              <option key={t.num} value={String(t.num)}>
                T{t.num} · {t.titulo.slice(0, 28)}
              </option>
            ))}
          </select>

          <select
            aria-label="Modo de lectura del PDF de preguntas"
            value={importMode}
            onChange={(e) => setImportMode(e.target.value as BankPdfImportMode)}
            disabled={bankImporting}
            className="min-h-[38px] rounded-xl bg-[#090e17] border border-[#223047] px-2.5 text-xs text-white outline-none focus:border-sky-400"
          >
            <option value="extract">Extraer y auditar Tests (BOE 2026 → Revisión)</option>
            <option value="generate">Crear y auditar desde apuntes (IA → Revisión)</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={bankImporting}
            onClick={() => bankPdfInputRef.current?.click()}
            className="flex-1 min-h-[42px] px-4 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-55 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            {bankImporting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span className="truncate">
                  {bankProgress?.stageLabel
                    ? `[${bankProgress.currentFile}/${bankProgress.totalFiles}] ${bankProgress.stageLabel}`
                    : bankProgress
                      ? `Auditando PDF ${bankProgress.currentFile}/${bankProgress.totalFiles}...`
                      : 'Auditando PDF (BOE 2026)...'}
                </span>
              </>
            ) : (
              <>
                <FileUp className="w-4 h-4" />
                Cargar y auditar PDF (BOE 2026)
              </>
            )}
          </button>

          {onOpenDriveBankPicker && (
            <button
              type="button"
              disabled={bankImporting}
              onClick={() =>
                onOpenDriveBankPicker(
                  selectedTema === 'auto' ? null : Number(selectedTema),
                  importMode
                )
              }
              data-testid="bank-import-drive-btn"
              className="min-h-[42px] px-3.5 rounded-xl bg-sky-500/15 border border-sky-400/50 hover:bg-sky-500/25 hover:border-sky-300 disabled:opacity-55 text-sky-200 hover:text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Cloud className="w-4 h-4 text-sky-300 shrink-0" />
              <span>Desde Drive</span>
            </button>
          )}

          <button
            type="button"
            disabled={bankImporting}
            onClick={() => bankFolderInputRef.current?.click()}
            className="min-h-[42px] px-3 rounded-xl bg-[#090e17] border border-[#223047] hover:border-sky-400/60 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FolderInput className="w-4 h-4 text-sky-400" />
            Carpeta
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-0.5">
          <span>
            {customQuestionsCount > 0 ? (
              <>
                <strong className="text-emerald-400">+{customQuestionsCount}</strong> propias en el banco
              </>
            ) : (
              'Banco a 0 preguntas · Sube PDFs de tests o apuntes para empezar'
            )}
          </span>
          {lastBankImport && (
            <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Última carga: +{lastBankImport.added} preg.
              {lastBankImport.duplicates > 0 ? ` (${lastBankImport.duplicates} dup.)` : ''}
            </span>
          )}
        </div>
      </div>
      )}

      {/* OPTION 2: UPLOAD TEMARIO PDFs FOR "VER TEMA" (STRICTLY SEPARATE FROM QUESTION BANK) */}
      {showTemarioCard && (
      <div className="rounded-2xl bg-[#111927] border border-emerald-400/35 p-4 flex flex-col justify-between gap-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-emerald-400">
              <BookOpen className="w-4 h-4 shrink-0" aria-hidden="true" />
              <h2 className="font-display text-lg font-bold text-white leading-tight">
                2. PDFs del Temario («Ver tema»)
              </h2>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Solo PDFs de temario (TEMA 1.pdf, TEMA 4.pdf...) para leerlos en «Ver tema». Los PDFs de tests se excluyen automáticamente.
            </p>
          </div>

          <button
            type="button"
            onClick={onOpenTemarioTab}
            title="Ir a los 45 Temas oficiales"
            className="shrink-0 rounded-xl bg-[#090e17] border border-emerald-400/30 hover:border-emerald-400 px-3 py-2 text-right transition-colors cursor-pointer"
          >
            <div className="font-mono-num text-xl font-black text-emerald-400 leading-none">
              {matchedTopicNums.length}/45
            </div>
            <div className="text-[10px] font-semibold text-slate-300 mt-1 whitespace-nowrap">
              temas listos
            </div>
          </button>
        </div>

        {/* Exact loaded Temario files list with direct open & individual remove */}
        {temarioPdfs.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 max-h-[82px] overflow-y-auto pr-0.5">
            {temarioPdfs.map((file) => {
              const num = file.matchedTema;
              const tObj = num ? TEMARIO.find((t) => t.num === num) : null;
              const isLocal = file.source === 'local' || file.id.startsWith('local_');
              return (
                <div
                  key={file.id}
                  className="inline-flex items-center rounded-lg bg-emerald-500/12 border border-emerald-400/35 overflow-hidden max-w-full"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (num) {
                        onOpenTemaPdf(num, tObj?.titulo || `Tema ${num}`);
                      }
                    }}
                    title={file.name}
                    className="px-2 py-1 hover:bg-emerald-400 hover:text-slate-950 text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer max-w-[190px]"
                  >
                    <span className="font-mono-num font-bold shrink-0">
                      {num ? `T${num}` : 'PDF'}
                    </span>
                    <span className="truncate text-[10px] opacity-85">{file.name}</span>
                  </button>
                  {isLocal && (
                    <button
                      type="button"
                      onClick={() => void onRemoveTemarioPdf(file.id)}
                      aria-label={`Quitar ${file.name} del temario`}
                      title={`Quitar ${file.name}`}
                      className="px-1.5 py-1 text-emerald-300/70 hover:text-rose-300 hover:bg-rose-500/15 transition-colors cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="min-h-[38px] rounded-xl bg-[#090e17] border border-[#223047] px-3 py-2 text-[11px] text-slate-400 flex items-center">
            Sin PDFs de temario cargados aún (0/45). Selecciona tus archivos TEMA 1.pdf, TEMA 4.pdf...
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={localImporting}
            onClick={onPickTemarioPdfs}
            className="flex-1 min-h-[42px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-55 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            {localImporting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Guardando PDFs...
              </>
            ) : (
              <>
                <FileUp className="w-4 h-4" />
                {temarioPdfCount > 0 ? 'Añadir PDFs del temario' : 'Cargar PDFs del temario'}
              </>
            )}
          </button>

          <button
            type="button"
            disabled={localImporting}
            onClick={onPickTemarioFolder}
            className="min-h-[42px] px-3 rounded-xl bg-[#090e17] border border-[#223047] hover:border-emerald-400/60 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FolderInput className="w-4 h-4 text-emerald-400" />
            Carpeta
          </button>

          {temarioPdfCount > 0 && (
            <button
              type="button"
              onClick={() => void onClearTemarioPdfs()}
              aria-label="Vaciar PDFs del temario cargados"
              title="Vaciar PDFs del temario"
              className="min-h-[42px] px-3 rounded-xl bg-[#090e17] border border-[#223047] hover:border-rose-400/60 text-slate-400 hover:text-rose-400 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-0.5">
          <span>
            {temarioPdfs.length > 0 ? (
              <>
                <strong className="text-white">{temarioPdfs.length} archivo(s)</strong> de temario activos
              </>
            ) : (
              'Solo temario · Nunca mezcla los PDFs del banco de preguntas'
            )}
          </span>
          {mode !== 'temario' && (
            <button
              type="button"
              onClick={onOpenTemarioTab}
              className="text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer"
            >
              Ver 45 Temas →
            </button>
          )}
        </div>
      </div>
      )}
    </section>
  );
};
