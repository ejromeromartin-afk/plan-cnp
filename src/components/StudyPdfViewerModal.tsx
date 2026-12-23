import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ExternalLink,
  Loader2,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import {
  getCachedDrivePdfBytes,
  saveCachedDrivePdfBytes,
} from '../lib/drivePdfCache';
import { fetchDrivePdfBytes } from '../lib/googleDrive';
import { getLocalPdfBlob } from '../lib/localPdfLibrary';
import { needsDrivePdfDownload } from '../utils/driveAutoSync';
import type { DrivePdfFile } from '../utils/driveTopicMatcher';
import { formatCompactPdfTitle } from '../utils/pdfAnnotations';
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
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(directPdfBytes ?? null);
  const [loading, setLoading] = useState(!directPdfBytes);
  const [error, setError] = useState<string | null>(null);
  const [isBrowserFullscreen, setIsBrowserFullscreen] = useState(false);

  const isLocal = Boolean(directPdfBytes) || file.source === 'local' || file.id.startsWith('local_');
  const compactTitle = formatCompactPdfTitle(temaNum, temaTitle, file.name);

  // Lock background page scrolling while the fullscreen PDF viewer covers the viewport
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const exitNativeFullscreen = useCallback(async () => {
    const doc = document as FullscreenDocument;
    try {
      if (doc.fullscreenElement && doc.exitFullscreen) {
        await doc.exitFullscreen();
      } else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
        await doc.webkitExitFullscreen();
      }
    } catch {
      // Silent fallback if browser restricts exitFullscreen
    }
  }, []);

  const handleCloseModal = useCallback(() => {
    void exitNativeFullscreen();
    onClose();
  }, [exitNativeFullscreen, onClose]);

  useEffect(() => {
    const handleFsChange = () => {
      const doc = document as FullscreenDocument;
      setIsBrowserFullscreen(Boolean(doc.fullscreenElement || doc.webkitFullscreenElement));
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !ev.defaultPrevented) {
        ev.preventDefault();
        handleCloseModal();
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
  }, [handleCloseModal]);

  const toggleBrowserFullscreen = useCallback(async () => {
    const doc = document as FullscreenDocument;
    const target = containerRef.current as FullscreenElement | null;
    try {
      if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        await exitNativeFullscreen();
        return;
      }
      if (target?.requestFullscreen) {
        await target.requestFullscreen();
      } else if (target?.webkitRequestFullscreen) {
        await target.webkitRequestFullscreen();
      }
    } catch {
      // Silent fallback on iOS Safari / restricted WebViews (viewer stays full 100vw x 100dvh)
    }
  }, [exitNativeFullscreen]);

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

    // Never reset pdfBytes or unmount PdfCanvasViewer while open just because Drive metadata refreshed
    if (loadedFileIdRef.current === file.id) {
      return;
    }

    let active = true;
    const currentFile = fileRef.current;

    setLoading(true);
    setError(null);
    setPdfBytes(null);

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
          const cached = await getCachedDrivePdfBytes(currentFile.id);
          if (!active) return;

          if (cached) {
            loadedFileIdRef.current = currentFile.id;
            setPdfBytes(cached.bytes);
            setLoading(false);

            if (accessToken && needsDrivePdfDownload(cached.meta, currentFile)) {
              void fetchDrivePdfBytes(currentFile.id, accessToken)
                .then(async (freshBytes) => {
                  const saved = await saveCachedDrivePdfBytes(currentFile, freshBytes);
                  if (saved) onDrivePdfCachedRef.current?.(currentFile.id);
                })
                .catch(() => {
                  // Ignore silent refresh error while user reads cached copy
                });
            }
            return;
          }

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

  const fullscreenOverlay = (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Visor PDF ${compactTitle}`}
      data-testid="pdf-viewer-fullscreen-root"
      data-browser-fullscreen={isBrowserFullscreen ? 'true' : 'false'}
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100dvh',
        zIndex: 9999,
        background: '#111827',
      }}
      className="flex flex-col overflow-hidden pdf-viewer-surface"
    >
      {!loading && !error && pdfBytes ? (
        <PdfCanvasViewer
          pdfBytes={pdfBytes}
          fileName={file.name}
          temaNum={temaNum}
          fileId={file.id}
          isFullscreen={true}
          headerTitle={compactTitle}
          onBack={handleCloseModal}
          isBrowserFullscreen={isBrowserFullscreen}
          onToggleBrowserFullscreen={() => void toggleBrowserFullscreen()}
          isTopicRead={isTopicRead}
          onMarkTopicRead={onMarkTopicRead}
          generatingAi={generating}
          onGenerateMoreQuestions={onGenerateMoreQuestions}
          driveOpenUrl={isLocal ? undefined : driveOpenUrl}
        />
      ) : (
        <>
          {/* Matching ultracompact single-row bar while loading or showing an error */}
          <header
            data-testid="pdf-top-bar"
            className="w-full h-[40px] max-h-[42px] py-1 px-2 bg-[#0f172a]/95 border-b border-slate-800/90 flex items-center justify-between gap-2 shrink-0"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={handleCloseModal}
                aria-label="Cerrar visor PDF"
                title="Volver (Esc)"
                data-testid="pdf-viewer-close-btn"
                className="w-7 h-7 rounded-md text-slate-200 hover:bg-slate-800 hover:text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-semibold text-slate-100 truncate max-w-[200px] sm:max-w-[320px] leading-none">
                {compactTitle}
              </span>
            </div>

            <button
              type="button"
              onClick={() => void toggleBrowserFullscreen()}
              aria-label={
                isBrowserFullscreen
                  ? 'Salir de pantalla completa del navegador'
                  : 'Pantalla completa del navegador'
              }
              title="Pantalla completa"
              data-testid="pdf-fullscreen-toggle"
              className="w-7 h-7 rounded-md text-slate-300 hover:bg-slate-800 hover:text-white flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              {isBrowserFullscreen ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>
          </header>

          <div className="flex-1 w-full bg-[#111827] relative overflow-hidden">
            {loading && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-300 text-xs">
                <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
                <span>
                  {isLocal
                    ? 'Abriendo PDF local...'
                    : 'Cargando PDF desde TEMARIO EDUPOL...'}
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
                        className="h-9 px-4 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        Conectar y abrir PDF
                      </button>
                    )}
                    <a
                      href={driveOpenUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-9 px-4 rounded-lg bg-sky-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-4 h-4" /> Abrir en Drive
                    </a>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(fullscreenOverlay, document.body);
  }
  return fullscreenOverlay;
};
