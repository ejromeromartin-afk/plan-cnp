import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  FileText,
  HardDrive,
  Loader2,
  Maximize2,
  Minimize2,
  Sparkles,
  X,
} from 'lucide-react';
import {
  getCachedDrivePdfBytes,
  saveCachedDrivePdfBytes,
} from '../lib/drivePdfCache';
import { fetchDrivePdfBytes } from '../lib/googleDrive';
import { getLocalPdfBlob } from '../lib/localPdfLibrary';
import { needsDrivePdfDownload } from '../utils/driveAutoSync';
import type { DrivePdfFile } from '../utils/driveTopicMatcher';
import { PdfCanvasViewer } from './PdfCanvasViewer';

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

interface StudyPdfViewerModalProps {
  file: DrivePdfFile;
  temaNum: number | null;
  temaTitle: string;
  accessToken: string | null;
  generating: boolean;
  /** Whether the current topic is already marked as read */
  isTopicRead?: boolean;
  /** Optional direct PDF bytes (e.g. generated official 100-question simulacro PDF) */
  directPdfBytes?: Uint8Array | null;
  onGenerateMoreQuestions?: () => void;
  onMarkTopicRead?: () => void;
  onReconnectDrive?: () => void;
  onDrivePdfCached?: (fileId: string) => void;
  onClose: () => void;
}

export const StudyPdfViewerModal: React.FC<StudyPdfViewerModalProps> = ({
  file,
  temaNum,
  temaTitle,
  accessToken,
  generating,
  isTopicRead = false,
  directPdfBytes,
  onGenerateMoreQuestions,
  onMarkTopicRead,
  onReconnectDrive,
  onDrivePdfCached,
  onClose,
}) => {
  const modalBoxRef = useRef<HTMLDivElement | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(directPdfBytes ?? null);
  const [loadedFromDriveCache, setLoadedFromDriveCache] = useState(false);
  const [loading, setLoading] = useState(!directPdfBytes);
  const [error, setError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const isLocal = Boolean(directPdfBytes) || file.source === 'local' || file.id.startsWith('local_');

  const exitNativeFullscreen = useCallback(async () => {
    const doc = document as FullscreenDocument;
    try {
      if (doc.fullscreenElement && doc.exitFullscreen) {
        await doc.exitFullscreen();
      } else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
        await doc.webkitExitFullscreen();
      }
    } catch {
      // Ignore if browser does not support native exit
    }
  }, []);

  const handleCloseModal = useCallback(() => {
    setIsFullscreen(false);
    void exitNativeFullscreen();
    onClose();
  }, [exitNativeFullscreen, onClose]);

  useEffect(() => {
    const handleFsChange = () => {
      const doc = document as FullscreenDocument;
      const fsEl = doc.fullscreenElement || doc.webkitFullscreenElement;
      if (!fsEl) {
        // Only exit CSS fullscreen if the browser natively exited fullscreen from our modal
        setIsFullscreen((prev) => (prev ? false : prev));
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        if (isFullscreen) {
          setIsFullscreen(false);
          void exitNativeFullscreen();
        } else {
          handleCloseModal();
        }
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [exitNativeFullscreen, handleCloseModal, isFullscreen]);

  const togglePdfFullscreen = useCallback(async () => {
    const target = modalBoxRef.current as FullscreenElement | null;

    if (isFullscreen) {
      setIsFullscreen(false);
      await exitNativeFullscreen();
      return;
    }

    // Always enable edge-to-edge CSS fullscreen immediately (works on iPhone Safari/PWA too!)
    setIsFullscreen(true);
    try {
      if (target?.requestFullscreen) {
        await target.requestFullscreen();
      } else if (target?.webkitRequestFullscreen) {
        await target.webkitRequestFullscreen();
      }
    } catch {
      // iPhone Safari/iPad WebViews gracefully stay in edge-to-edge CSS fullscreen
    }
  }, [exitNativeFullscreen, isFullscreen]);

  const loadedFileIdRef = useRef<string | null>(directPdfBytes ? file.id : null);
  const fileRef = useRef(file);
  fileRef.current = file;
  const onDrivePdfCachedRef = useRef(onDrivePdfCached);
  onDrivePdfCachedRef.current = onDrivePdfCached;

  useEffect(() => {
    if (directPdfBytes) {
      loadedFileIdRef.current = file.id;
      setPdfBytes(directPdfBytes);
      setLoading(false);
      setError(null);
      return;
    }

    // If this exact PDF file is already loaded and open, NEVER reset pdfBytes or unmount PdfCanvasViewer
    // just because accessToken or background Drive metadata refreshed!
    if (loadedFileIdRef.current === file.id) {
      return;
    }

    let active = true;
    const currentFile = fileRef.current;

    setLoading(true);
    setError(null);
    setPdfBytes(null);
    setLoadedFromDriveCache(false);

    if (isLocal) {
      void getLocalPdfBlob(currentFile.id)
        .then(async (blob) => {
          if (!active) return;
          if (!blob) {
            setError(
              'Este PDF local ya no está en caché. Vuelve a cargar tu carpeta TEMARIO EDUPOL desde Estudio.'
            );
            return;
          }
          const buf = await blob.arrayBuffer();
          if (!active) return;
          loadedFileIdRef.current = currentFile.id;
          setPdfBytes(new Uint8Array(buf));
        })
        .catch((err: unknown) => {
          if (!active) return;
          setError(err instanceof Error ? err.message : 'No se pudo abrir el PDF local.');
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    } else {
      void (async () => {
        try {
          // 1. Instant cache-first open from IndexedDB (works offline and even without an active OAuth token!)
          const cached = await getCachedDrivePdfBytes(currentFile.id);
          if (!active) return;

          if (cached) {
            loadedFileIdRef.current = currentFile.id;
            setPdfBytes(cached.bytes);
            setLoadedFromDriveCache(true);
            setLoading(false);

            // If we have an active Drive token and the remote file is newer, silently refresh the IndexedDB cache
            // for the next open WITHOUT replacing pdfBytes mid-session (which would reset scroll & active strokes!)
            if (accessToken && needsDrivePdfDownload(cached.meta, currentFile)) {
              void fetchDrivePdfBytes(currentFile.id, accessToken)
                .then(async (freshBytes) => {
                  const saved = await saveCachedDrivePdfBytes(currentFile, freshBytes);
                  if (saved) onDrivePdfCachedRef.current?.(currentFile.id);
                })
                .catch(() => {
                  // Ignore silent refresh error: user is already reading cached copy seamlessly
                });
            }
            return;
          }

          // 2. Not cached locally yet -> download from Drive if token is active and cache immediately
          if (!accessToken) {
            setError(
              'Este tema aún no está guardado en caché local. Conecta Google Drive una vez y se guardará automáticamente para abrirlo al instante.'
            );
            setLoading(false);
            return;
          }

          const bytes = await fetchDrivePdfBytes(currentFile.id, accessToken);
          if (!active) return;
          loadedFileIdRef.current = currentFile.id;
          setPdfBytes(bytes);
          setLoading(false);

          // Persist to IndexedDB so every future tap on this topic opens in 1 tap with zero network wait
          void saveCachedDrivePdfBytes(currentFile, bytes).then((saved) => {
            if (saved) onDrivePdfCachedRef.current?.(currentFile.id);
          });
        } catch (err: unknown) {
          if (!active) return;
          const msg = err instanceof Error ? err.message : '';
          if (msg === 'AUTH_EXPIRED') {
            setError(
              'Tu sesión de Google Drive ha caducado. Pulsa el botón de abajo para abrirlo y guardarlo en caché.'
            );
          } else {
            setError(msg || 'No se pudo cargar el PDF de Drive.');
          }
          setLoading(false);
        }
      })();
    }

    return () => {
      active = false;
    };
  }, [file.id, isLocal, accessToken, directPdfBytes]);

  const driveOpenUrl =
    file.webViewLink || `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/view`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Visor PDF ${file.name}`}
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 w-full max-w-full overflow-x-hidden bg-[#070b13] flex items-stretch justify-stretch p-0'
          : 'fixed inset-0 z-50 w-full max-w-full overflow-x-hidden bg-slate-950/90 flex items-center justify-center px-2 sm:px-5 pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:pt-[max(1.25rem,env(safe-area-inset-top))] sm:pb-[max(1.25rem,env(safe-area-inset-bottom))]'
      }
    >
      <div
        ref={modalBoxRef}
        data-testid="pdf-viewer-modal-box"
        data-fullscreen={isFullscreen ? 'true' : 'false'}
        className={
          isFullscreen
            ? 'w-full max-w-full h-dvh rounded-none bg-[#090e17] flex flex-col overflow-hidden overflow-x-hidden'
            : 'w-full max-w-5xl h-[92dvh] max-h-full rounded-2xl bg-[#111927] border border-[#223047] flex flex-col overflow-hidden overflow-x-hidden shadow-2xl'
        }
      >
        {/* Responsive Modal Header: Row 1 = Title + Fixed Close Button, Row 2 = Wrapping Action Controls */}
        <div
          data-testid="pdf-viewer-header"
          className={`w-full max-w-full overflow-x-hidden px-3 sm:px-4 pb-2.5 sm:pb-3 border-b border-[#223047] flex flex-col gap-2 bg-[#090e17] shrink-0 ${
            isFullscreen
              ? 'pt-[calc(0.625rem+env(safe-area-inset-top))]'
              : 'pt-2.5 sm:pt-3'
          }`}
        >
          {/* Row 1: Title & Subtitle (flex-1 min-w-0 truncate) + Always-visible Close button (40x40 shrink-0) */}
          <div className="flex items-center justify-between gap-2 w-full min-w-0">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              {isLocal ? (
                <HardDrive className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <FileText className="w-4 h-4 text-sky-400 shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <h2 className="text-sm sm:text-[15px] font-bold text-white truncate">
                  {temaNum ? `Tema ${temaNum} · ` : ''}
                  {file.name}
                </h2>
                {temaTitle && (
                  <p className="text-[11px] sm:text-xs text-slate-400 truncate">
                    {temaTitle}{' '}
                    {directPdfBytes
                      ? '· PDF generado'
                      : isLocal
                      ? '· Guardado local (offline)'
                      : loadedFromDriveCache
                      ? '· Google Drive (apertura rápida)'
                      : '· Google Drive'}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isFullscreen && (
                <button
                  type="button"
                  onClick={() => void togglePdfFullscreen()}
                  aria-label="Salir de pantalla completa del PDF"
                  data-testid="pdf-fullscreen-toggle"
                  className="min-h-[40px] px-2.5 py-1.5 rounded-xl border bg-sky-400 border-sky-400 text-slate-950 text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                >
                  <Minimize2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Salir</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleCloseModal}
                aria-label="Cerrar visor PDF"
                title="Cerrar visor PDF (Esc)"
                data-testid="pdf-viewer-close-btn"
                className="shrink-0 w-10 h-10 min-w-[40px] min-h-[40px] sm:w-auto sm:px-3 rounded-xl bg-slate-800 hover:bg-rose-500/20 border border-slate-500/80 hover:border-rose-400 text-white hover:text-rose-200 flex items-center justify-center gap-1.5 cursor-pointer transition-colors shadow-sm"
              >
                <X className="w-5 h-5 shrink-0" strokeWidth={2.5} />
                <span className="hidden sm:inline text-xs font-bold">Cerrar</span>
              </button>
            </div>
          </div>

          {/* Row 2: Action Controls (flex-wrap so nothing clips or scrolls horizontally on mobile) */}
          {!isFullscreen && (
            <div
              data-testid="pdf-viewer-actions"
              className="flex flex-wrap items-center gap-2 w-full max-w-full"
            >
              <button
                type="button"
                onClick={() => void togglePdfFullscreen()}
                aria-label="Ver PDF en pantalla completa"
                data-testid="pdf-fullscreen-toggle"
                className="min-h-[36px] px-2.5 py-1.5 rounded-lg border bg-[#111927] border-sky-400/45 text-sky-300 hover:bg-sky-400 hover:text-slate-950 text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap max-w-full"
              >
                <Maximize2 className="w-3.5 h-3.5 shrink-0" />
                <span>Pantalla completa</span>
              </button>

              {onMarkTopicRead && (
                <button
                  type="button"
                  onClick={onMarkTopicRead}
                  aria-pressed={isTopicRead}
                  data-testid="pdf-modal-read-toggle"
                  title={
                    isTopicRead
                      ? 'Tema marcado como leído · Pulsa de nuevo para desmarcarlo'
                      : 'Marcar tema como leído y avisar a Raúl'
                  }
                  className={`min-h-[36px] px-2.5 py-1.5 rounded-lg text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap max-w-full transition-colors border ${
                    isTopicRead
                      ? 'bg-emerald-400 border-emerald-300 text-slate-950 hover:bg-emerald-300'
                      : 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300 hover:bg-emerald-400 hover:text-slate-950'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{isTopicRead ? 'Tema leído ✓ · Raúl' : 'Tema leído · Raúl'}</span>
                </button>
              )}

              {onGenerateMoreQuestions && (
                <button
                  type="button"
                  disabled={generating}
                  onClick={onGenerateMoreQuestions}
                  data-testid="pdf-modal-ai-generate-btn"
                  className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap max-w-full transition-colors"
                >
                  {generating ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                      <span>Creando...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5 shrink-0" />
                      <span>+15 IA</span>
                    </>
                  )}
                </button>
              )}

              {!isLocal && (
                <a
                  href={driveOpenUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#111927] border border-[#223047] text-xs sm:text-sm font-semibold text-sky-300 hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap max-w-full transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  <span>Drive</span>
                </a>
              )}
            </div>
          )}
        </div>

        {/* Viewer Body (PDF.js Canvas — works in sandboxed iframes & mobile Safari) */}
        <div className="flex-1 w-full max-w-full bg-[#090e17] relative overflow-hidden">
          {loading && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-300 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
              <span>
                {isLocal
                  ? 'Abriendo PDF desde tu biblioteca local TEMARIO EDUPOL...'
                  : 'Descargando PDF desde TEMARIO EDUPOL...'}
              </span>
            </div>
          )}

          {!loading && error && (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center space-y-3">
              <p className="text-sm text-rose-300 max-w-md">{error}</p>
              {!isLocal && (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {onReconnectDrive && (
                    <button
                      type="button"
                      onClick={onReconnectDrive}
                      className="min-h-[42px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      Conectar y abrir PDF
                    </button>
                  )}
                  <a
                    href={driveOpenUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[42px] px-4 rounded-xl bg-sky-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-4 h-4" /> Abrir PDF en Google Drive
                  </a>
                </div>
              )}
            </div>
          )}

          {!loading && !error && pdfBytes && (
            <PdfCanvasViewer
              pdfBytes={pdfBytes}
              fileName={file.name}
              temaNum={temaNum}
              fileId={file.id}
              isFullscreen={isFullscreen}
            />
          )}
        </div>
      </div>
    </div>
  );
};
