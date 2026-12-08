import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  FileUp,
  FolderInput,
  FolderOpen,
  HardDrive,
  Loader2,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { TEMARIO } from '../data/studyData';
import type { DriveFolderOption } from '../lib/googleDrive';
import type { DrivePdfFile } from '../utils/driveTopicMatcher';

export interface GeneratedQuestionDraft {
  tema: number;
  enunciado: string;
  opciones: [string, string, string];
  correcta: 0 | 1 | 2;
  ref: string;
  exp: string;
  fuente?: string;
}

interface StudyDriveSyncPanelProps {
  driveAccessToken: string | null;
  authLoading: boolean;
  driveFiles: DrivePdfFile[];
  localPdfCount: number;
  localFolderName: string;
  localImporting: boolean;
  driveFolderId: string | null;
  driveFolderName: string | null;
  driveRootFolders: DriveFolderOption[];
  driveScannedFoldersCount: number;
  driveLoading: boolean;
  driveError: string | null;
  driveEnableUrl?: string | null;
  processedDriveFiles: Record<string, { count: number; ts: number }>;
  generatingFileId: string | null;
  batchProgress: { current: number; total: number; addedTotal: number } | null;
  onConnectDrive: () => Promise<void>;
  onRefreshDrive: () => Promise<void>;
  onSelectDriveFolder: (folder: DriveFolderOption | null) => Promise<void>;
  onPickLocalPdfs: () => void;
  onPickLocalFolder: () => void;
  onClearLocalFolder: () => Promise<void>;
  onGenerateFromDriveFile: (file: DrivePdfFile, temaOverride?: number, count?: number) => Promise<void>;
  onGenerateBatchNewPdfs: () => Promise<void>;
  onGenerateFromLocalPdf: (file: File, temaNum: number, count: number) => Promise<void>;
  onOpenPdfViewer: (file: DrivePdfFile, temaNum: number | null) => void;
}

export const StudyDriveSyncPanel: React.FC<StudyDriveSyncPanelProps> = ({
  driveAccessToken,
  authLoading,
  driveFiles,
  localPdfCount,
  localFolderName,
  localImporting,
  driveFolderId,
  driveFolderName,
  driveRootFolders,
  driveScannedFoldersCount,
  driveLoading,
  driveError,
  driveEnableUrl,
  processedDriveFiles,
  generatingFileId,
  batchProgress,
  onConnectDrive,
  onRefreshDrive,
  onSelectDriveFolder,
  onPickLocalPdfs,
  onPickLocalFolder,
  onClearLocalFolder,
  onGenerateFromDriveFile,
  onGenerateBatchNewPdfs,
  onGenerateFromLocalPdf,
  onOpenPdfViewer,
}) => {
  const localPdfRef = useRef<HTMLInputElement | null>(null);
  const [localTema, setLocalTema] = useState(1);
  const [questionsPerPdf, setQuestionsPerPdf] = useState(15);
  const [localGenerating, setLocalGenerating] = useState(false);
  const [temaOverrides, setTemaOverrides] = useState<Record<string, number>>({});

  const newPdfsCount = driveFiles.filter((f) => !processedDriveFiles[f.id]).length;
  const hasAnyPdfs = driveFiles.length > 0;
  const activeFolderLabel = driveAccessToken
    ? `Mi unidad / ${driveFolderName || 'TEMARIO EDUPOL'}`
    : localPdfCount > 0
      ? `${localFolderName || 'TEMARIO EDUPOL'} (carpeta local / G:\\)`
      : 'TEMARIO EDUPOL';

  const handleLocalPdfPicked = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setLocalGenerating(true);
    try {
      await onGenerateFromLocalPdf(file, localTema, questionsPerPdf);
    } finally {
      setLocalGenerating(false);
    }
  };

  return (
    <section className="rounded-2xl bg-[#111927] border border-sky-400/35 p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sky-400">
            <FolderOpen className="w-4 h-4" aria-hidden="true" />
            <h2 className="font-display text-2xl font-bold text-white">
              Banco Automático IA · TEMARIO EDUPOL (Carpeta G:\ o Drive)
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-1 leading-relaxed">
            Carga tu carpeta <strong className="text-slate-200">G:\Mi unidad\TEMARIO EDUPOL</strong> directamente sin popup (se guarda en la app y funciona sin internet) o conecta Google Drive en la nube para abrir cada tema y generar preguntas oficiales DGP con Gemini.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <label className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <span>Preg/PDF:</span>
            <select
              value={questionsPerPdf}
              onChange={(e) => setQuestionsPerPdf(Number(e.target.value))}
              className="min-h-[34px] rounded-lg bg-[#090e17] border border-[#223047] px-2 text-xs font-mono-num text-white"
            >
              <option value={10}>10</option>
              <option value={15}>15</option>
              <option value={20}>20</option>
              <option value={25}>25</option>
            </select>
          </label>
          <button
            type="button"
            disabled={localImporting}
            onClick={onPickLocalPdfs}
            className="min-h-[36px] px-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            {localImporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileUp className="w-3.5 h-3.5" />
            )}
            {localPdfCount > 0 ? 'Añadir PDFs (G:\\)' : 'Seleccionar PDFs (G:\\)'}
          </button>
          <button
            type="button"
            disabled={localImporting}
            onClick={onPickLocalFolder}
            title="Importa subcarpetas enteras (Windows oculta los PDFs sueltos en modo carpeta: solo pulsa Subir)"
            className="min-h-[36px] px-3 rounded-xl bg-[#090e17] border border-[#223047] hover:border-emerald-400 disabled:opacity-50 text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FolderInput className="w-3.5 h-3.5 text-emerald-400" />
            Carpeta entera
          </button>
          {driveAccessToken && (
            <button
              type="button"
              disabled={driveLoading}
              onClick={() => void onRefreshDrive()}
              className="min-h-[36px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-200 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-sky-400 ${driveLoading ? 'animate-spin' : ''}`} />
              Actualizar Drive
            </button>
          )}
        </div>
      </div>

      {/* Connection Bar when neither Drive nor Local Folder is loaded yet */}
      {!driveAccessToken && !hasAnyPdfs && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Option 1: Direct zero-popup multi-PDF picker for G:\Mi unidad\TEMARIO EDUPOL */}
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/40 p-4 flex flex-col justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                <HardDrive className="w-3.5 h-3.5" /> Recomendado en PC · Sin popup
              </div>
              <p className="text-sm font-bold text-white">
                Seleccionar PDFs de «G:\Mi unidad\TEMARIO EDUPOL»
              </p>
              <p className="text-xs text-slate-300 leading-relaxed">
                Verás todos tus archivos (TEMA 1.pdf, TEMA 4.pdf...) visibles al instante. Elige uno o pulsa <strong className="text-white">Ctrl+A</strong> para guardarlos todos en la app (funciona offline).
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={localImporting}
                onClick={onPickLocalPdfs}
                className="flex-1 min-h-[42px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {localImporting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" /> Guardando PDFs...
                  </>
                ) : (
                  <>
                    <FileUp className="w-4 h-4" /> Seleccionar PDFs (Ctrl+A todos)
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={localImporting}
                onClick={onPickLocalFolder}
                title="Para carpetas con subcarpetas (Windows oculta archivos sueltos en este modo, solo pulsa Subir)"
                className="min-h-[42px] px-3 rounded-xl bg-[#090e17] border border-emerald-400/35 hover:border-emerald-300 text-emerald-200 font-semibold text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <FolderInput className="w-4 h-4" /> Carpeta
              </button>
            </div>
          </div>

          {/* Option 2: Google Drive Cloud OAuth */}
          <div className="rounded-xl bg-[#090e17] border border-[#223047] p-4 flex flex-col justify-between gap-3">
            <div className="space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                Opción nube · Google Drive
              </div>
              <p className="text-sm font-bold text-white">
                Conectar Google Drive online
              </p>
              <p className="text-xs text-slate-400 leading-relaxed">
                Requiere aceptar ventanas emergentes. Si ves «Aplicación no verificada», pulsa <strong className="text-slate-200">Configuración avanzada → Ir a la app</strong> y marca la casilla de Drive.
              </p>
            </div>
            <button
              type="button"
              disabled={authLoading}
              onClick={() => void onConnectDrive()}
              className="min-h-[42px] px-4 rounded-xl bg-white hover:bg-slate-100 text-slate-900 font-semibold text-xs inline-flex items-center justify-center gap-2.5 shadow-sm transition-colors cursor-pointer"
            >
              <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
              </svg>
              {authLoading ? 'Conectando...' : 'Conectar con Google Drive'}
            </button>
          </div>
        </div>
      )}

      {/* Active PDF Library (Local Folder and/or Google Drive) */}
      {(driveAccessToken || hasAnyPdfs) && (
        <div className="space-y-3">
          {driveError && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/40 p-3 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
              <span>{driveError}</span>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {driveEnableUrl && (
                  <a
                    href={driveEnableUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-[11px]"
                  >
                    Activar API Drive →
                  </a>
                )}
                <button
                  type="button"
                  onClick={onPickLocalPdfs}
                  className="px-2.5 py-1 rounded-lg bg-emerald-400 text-slate-950 font-bold text-[11px] cursor-pointer"
                >
                  Seleccionar PDFs (G:\)
                </button>
                <button
                  type="button"
                  onClick={() => void onConnectDrive()}
                  className="px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 font-bold text-[11px] cursor-pointer"
                >
                  Reconectar Drive
                </button>
              </div>
            </div>
          )}

          {/* Folder Selector from Mi unidad (when Google Drive is connected) */}
          {driveAccessToken && driveRootFolders.length > 0 && (
            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="text-[11px] text-slate-400">
                Carpeta de <strong className="text-slate-200">Mi unidad</strong> (escanea subcarpetas hasta 4 niveles):
              </div>
              <select
                aria-label="Seleccionar carpeta de Mi unidad en Google Drive"
                value={driveFolderId || ''}
                onChange={(e) => {
                  const val = e.target.value;
                  const found = driveRootFolders.find((f) => f.targetId === val) || null;
                  void onSelectDriveFolder(found);
                }}
                className="min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs text-sky-300 font-semibold max-w-full sm:max-w-[280px]"
              >
                <option value="">Auto: Mi unidad / TEMARIO EDUPOL</option>
                {driveRootFolders.map((f) => (
                  <option key={f.targetId} value={f.targetId}>
                    Mi unidad / {f.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Batch Auto-Generation Action Bar */}
          <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-xs font-bold text-white flex flex-wrap items-center gap-1.5">
                <span>
                  Carpeta: <span className="text-sky-400">{activeFolderLabel}</span> ·{' '}
                  {driveFiles.length} PDFs encontrados
                  {driveScannedFoldersCount > 1 ? ` (${driveScannedFoldersCount} subcarpetas)` : ''}
                </span>
                {localPdfCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void onClearLocalFolder()}
                    title="Vaciar PDFs locales guardados"
                    className="ml-1 text-[11px] text-slate-400 hover:text-rose-400 inline-flex items-center gap-0.5 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" /> Limpiar local
                  </button>
                )}
              </p>
              <p className="text-[11px] text-slate-400">
                {newPdfsCount > 0
                  ? `${newPdfsCount} PDF(s) pendientes de procesar automáticamente con Gemini.`
                  : driveFiles.length > 0
                    ? 'Todos los PDFs actuales ya han aportado preguntas. Puedes pulsar «+Preguntas IA» en cualquier PDF para ampliar aún más tu banco.'
                    : 'Pulsa «Cargar carpeta G:\\» para seleccionar directamente G:\\Mi unidad\\TEMARIO EDUPOL sin popup.'}
              </p>
            </div>
            <button
              type="button"
              disabled={Boolean(batchProgress) || Boolean(generatingFileId) || driveFiles.length === 0}
              onClick={() => void onGenerateBatchNewPdfs()}
              className="min-h-[40px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-45 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
            >
              {batchProgress ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Procesando {batchProgress.current}/{batchProgress.total} (+{batchProgress.addedTotal})
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  {newPdfsCount > 0
                    ? `Auto-generar de ${newPdfsCount} PDF(s) nuevos`
                    : 'Generar nueva tanda IA'}
                </>
              )}
            </button>
          </div>

          {/* Detected PDFs List */}
          {driveLoading || localImporting ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-sky-400" /> Escaneando PDFs en TEMARIO EDUPOL...
            </div>
          ) : driveFiles.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
              {driveFiles.map((file) => {
                const effTema = temaOverrides[file.id] ?? file.matchedTema ?? 1;
                const proc = processedDriveFiles[file.id];
                const isBusy = generatingFileId === file.id;
                const isLocal = file.source === 'local' || file.id.startsWith('local_');
                return (
                  <div
                    key={file.id}
                    className="rounded-xl bg-[#090e17] border border-[#223047] p-3 flex flex-col justify-between gap-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate" title={file.relativePath || file.name}>
                          {file.name}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px]">
                          <select
                            aria-label={`Asignar tema a ${file.name}`}
                            value={effTema}
                            onChange={(e) =>
                              setTemaOverrides((prev) => ({
                                ...prev,
                                [file.id]: Number(e.target.value),
                              }))
                            }
                            className="rounded-md bg-[#111927] border border-[#223047] px-1.5 py-0.5 text-[11px] text-sky-300 font-semibold"
                          >
                            {TEMARIO.map((t) => (
                              <option key={t.num} value={t.num}>
                                Tema {t.num}
                              </option>
                            ))}
                          </select>
                          <span className={`text-[10px] font-semibold ${isLocal ? 'text-emerald-400' : 'text-sky-400'}`}>
                            {isLocal ? 'Local G:\\' : 'Drive'}
                          </span>
                          {proc && (
                            <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold">
                              <CheckCircle2 className="w-3 h-3" /> +{proc.count} IA
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenPdfViewer(file, effTema)}
                        className="min-h-[34px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] text-slate-200 hover:text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5 text-sky-400" /> Ver PDF
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(generatingFileId) || Boolean(batchProgress)}
                        onClick={() => void onGenerateFromDriveFile(file, effTema, questionsPerPdf)}
                        className="flex-1 min-h-[34px] px-2.5 rounded-lg bg-sky-400/15 border border-sky-400/40 text-sky-300 hover:bg-sky-400 hover:text-slate-950 disabled:opacity-45 text-[11px] font-bold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
                      >
                        {isBusy ? (
                          <>
                            <Loader2 className="w-3 h-3 animate-spin" /> Generando...
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-3 h-3" /> +{questionsPerPdf} preg. IA
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      )}

      {/* Single Local PDF Quick Upload */}
      <div className="pt-3 border-t border-[#223047] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="text-xs text-slate-400">
          ¿Solo quieres subir un PDF suelto de un tema concreto?
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <select
            aria-label="Tema para PDF local"
            value={localTema}
            onChange={(e) => setLocalTema(Number(e.target.value))}
            className="min-h-[36px] rounded-lg bg-[#090e17] border border-[#223047] px-2 text-xs text-white"
          >
            {TEMARIO.map((t) => (
              <option key={t.num} value={t.num}>
                T{t.num} · {t.titulo.slice(0, 26)}
              </option>
            ))}
          </select>
          <input
            ref={localPdfRef}
            type="file"
            accept="application/pdf,.pdf"
            onChange={(e) => void handleLocalPdfPicked(e)}
            className="hidden"
          />
          <button
            type="button"
            disabled={localGenerating}
            onClick={() => localPdfRef.current?.click()}
            className="min-h-[36px] px-3 rounded-lg bg-[#172234] border border-[#223047] text-xs font-semibold text-white hover:border-sky-400 inline-flex items-center gap-1.5 cursor-pointer"
          >
            {localGenerating ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" /> Leyendo PDF...
              </>
            ) : (
              <>
                <FileUp className="w-3.5 h-3.5 text-amber-400" /> PDF suelto → IA
              </>
            )}
          </button>
        </div>
      </div>
    </section>
  );
};
