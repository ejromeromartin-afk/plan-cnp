import React, { useEffect, useState } from 'react';
import { ExternalLink, FileText, Loader2, Sparkles, X } from 'lucide-react';
import { fetchDrivePdfBlobUrl } from '../lib/googleDrive';
import type { DrivePdfFile } from '../utils/driveTopicMatcher';

interface StudyPdfViewerModalProps {
  file: DrivePdfFile;
  temaNum: number | null;
  temaTitle: string;
  accessToken: string | null;
  generating: boolean;
  onGenerateMoreQuestions?: () => void;
  onClose: () => void;
}

export const StudyPdfViewerModal: React.FC<StudyPdfViewerModalProps> = ({
  file,
  temaNum,
  temaTitle,
  accessToken,
  generating,
  onGenerateMoreQuestions,
  onClose,
}) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    if (!accessToken) {
      setError('Conecta Google Drive para visualizar este PDF directamente en la app.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    void fetchDrivePdfBlobUrl(file.id, accessToken)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setBlobUrl(url);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'No se pudo cargar el PDF de Drive.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [file.id, accessToken]);

  const driveOpenUrl =
    file.webViewLink || `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/view`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Visor PDF ${file.name}`}
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5"
    >
      <div className="w-full max-w-5xl h-[92vh] rounded-2xl bg-[#111927] border border-[#223047] flex flex-col overflow-hidden shadow-2xl">
        {/* Modal Header */}
        <div className="px-4 py-3 border-b border-[#223047] flex flex-wrap items-center justify-between gap-2 bg-[#090e17]">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileText className="w-4 h-4 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white truncate">
                {temaNum ? `Tema ${temaNum} · ` : ''}
                {file.name}
              </h2>
              {temaTitle && (
                <p className="text-[11px] text-slate-400 truncate">{temaTitle}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onGenerateMoreQuestions && (
              <button
                type="button"
                disabled={generating}
                onClick={onGenerateMoreQuestions}
                className="min-h-[36px] px-3 rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {generating ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Creando preguntas...
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" /> +15 preg. IA
                  </>
                )}
              </button>
            )}
            <a
              href={driveOpenUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[36px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-xs font-semibold text-sky-300 hover:text-white inline-flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Abrir en Drive
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar visor PDF"
              className="w-9 h-9 rounded-lg bg-[#111927] border border-[#223047] text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Viewer Body */}
        <div className="flex-1 bg-[#090e17] relative">
          {loading && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-300 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
              <span>Descargando PDF desde TEMARIO EDUPOL...</span>
            </div>
          )}

          {!loading && error && (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center space-y-3">
              <p className="text-sm text-rose-300 max-w-md">{error}</p>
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

          {!loading && !error && blobUrl && (
            <iframe
              src={blobUrl}
              title={file.name}
              className="w-full h-full border-0 bg-white"
            />
          )}
        </div>
      </div>
    </div>
  );
};
