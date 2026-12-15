import React, { useEffect, useState } from 'react';
import { Download, FileText, Loader2, Send, X } from 'lucide-react';
import { renderRaulReportCard, type RenderedRaulCard } from '../utils/raulReportCard';
import {
  buildStudyQuizReportPdf,
  type StudyQuizShareDetail,
} from '../utils/studyQuizReportPdf';
import type { WhatsAppSharePayload } from '../utils/whatsappShare';

interface RenderedQuizPdf {
  blob: Blob;
  file: File;
  fileName: string;
  pageCount: number;
}

interface WhatsAppShareToastProps {
  payload: WhatsAppSharePayload | null;
  onDismiss: () => void;
  onSent?: (payload: WhatsAppSharePayload) => void;
  onCopied: (msg?: string) => void;
}

async function generateQuizPdfAttachment(
  detail: StudyQuizShareDetail
): Promise<RenderedQuizPdf> {
  const { bytes, fileName, pageCount } = await buildStudyQuizReportPdf(detail);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: 'application/pdf' });
  const file = new File([blob], fileName, { type: 'application/pdf' });
  return { blob, file, fileName, pageCount };
}

export const WhatsAppShareToast: React.FC<WhatsAppShareToastProps> = ({
  payload,
  onDismiss,
  onSent,
  onCopied,
}) => {
  const [rendered, setRendered] = useState<RenderedRaulCard | null>(null);
  const [quizPdf, setQuizPdf] = useState<RenderedQuizPdf | null>(null);
  const [quizPdfLoading, setQuizPdfLoading] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!payload) {
      setRendered(null);
      setQuizPdf(null);
      setQuizPdfLoading(false);
      return;
    }
    let active = true;
    void renderRaulReportCard(payload.chartCard).then((res) => {
      if (active) setRendered(res);
    });

    if (payload.studyQuizDetail) {
      setQuizPdf(null);
      setQuizPdfLoading(true);
      void generateQuizPdfAttachment(payload.studyQuizDetail)
        .then((res) => {
          if (active) setQuizPdf(res);
        })
        .catch(() => {
          if (active) setQuizPdf(null);
        })
        .finally(() => {
          if (active) setQuizPdfLoading(false);
        });
    } else {
      setQuizPdf(null);
      setQuizPdfLoading(false);
    }

    return () => {
      active = false;
    };
  }, [payload]);

  if (!payload) return null;

  const triggerBlobDownload = (blob: Blob, fileName: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 15_000);
  };

  const handleDownloadQuizPdfOnly = async () => {
    if (!payload.studyQuizDetail) return;
    const readyPdf = quizPdf || (await generateQuizPdfAttachment(payload.studyQuizDetail));
    if (!quizPdf) setQuizPdf(readyPdf);
    triggerBlobDownload(readyPdf.blob, readyPdf.fileName);
    onCopied(`PDF descargado: ${readyPdf.fileName}`);
  };

  // Unified send button:
  // - When a completed study test is present, prioritizes sharing the full answered test PDF
  //   (plus PNG chart if the device supports sharing multiple files) + complete message via Web Share API.
  // - On desktop fallback, downloads the answered test PDF (and PNG graphic), copies text, and opens WhatsApp.
  const handleSendToRaul = async () => {
    if (sending) return;
    setSending(true);
    try {
      const card = rendered || (await renderRaulReportCard(payload.chartCard));
      const pdfAttachment = payload.studyQuizDetail
        ? quizPdf || (await generateQuizPdfAttachment(payload.studyQuizDetail).catch(() => null))
        : null;

      const nav = typeof navigator !== 'undefined' ? navigator : undefined;
      if (nav && typeof nav.share === 'function') {
        const canShare = (files: File[]) =>
          typeof nav.canShare === 'function' ? nav.canShare({ files }) : false;

        let filesToShare: File[] | null = null;
        if (pdfAttachment && card && canShare([pdfAttachment.file, card.file])) {
          filesToShare = [pdfAttachment.file, card.file];
        } else if (pdfAttachment && canShare([pdfAttachment.file])) {
          filesToShare = [pdfAttachment.file];
        } else if (card && canShare([card.file])) {
          filesToShare = [card.file];
        }

        if (filesToShare) {
          try {
            await nav.share({
              files: filesToShare,
              title: payload.title,
              text: payload.message,
            });
            onSent?.(payload);
            onDismiss();
            return;
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              return;
            }
          }
        }
      }

      // Desktop / fallback path: download answered test PDF (and PNG chart) + copy text + open WhatsApp
      if (pdfAttachment) {
        triggerBlobDownload(pdfAttachment.blob, pdfAttachment.fileName);
        if (card) {
          window.setTimeout(() => triggerBlobDownload(card.blob, card.file.name), 260);
        }
      } else if (card) {
        triggerBlobDownload(card.blob, card.file.name);
      }

      if (nav?.clipboard?.writeText) {
        try {
          await nav.clipboard.writeText(payload.message);
        } catch {
          // Clipboard optional
        }
      }

      onCopied(
        pdfAttachment
          ? 'PDF del test con tus respuestas descargado y texto copiado · Abriendo WhatsApp para Raúl'
          : 'Gráfica descargada y texto copiado · Abriendo WhatsApp para Raúl'
      );

      const link = document.createElement('a');
      link.href = payload.whatsappUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      link.remove();
      onSent?.(payload);
      onDismiss();
    } finally {
      setSending(false);
    }
  };

  const hasQuizPdf = Boolean(payload.studyQuizDetail);

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="raul-share-toast"
      className="fixed bottom-20 lg:bottom-6 right-3 left-3 sm:left-auto sm:w-[430px] z-50 rounded-2xl bg-[#111927] border border-emerald-400/55 p-4 shadow-2xl space-y-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-bold text-white truncate">{payload.title}</div>
          <div className="text-[11px] text-emerald-300">
            {hasQuizPdf
              ? 'Incluye PDF completo del test con tus respuestas + resumen'
              : 'Incluye imagen de gráfica + resumen completo automático'}
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Cerrar aviso de envío a Raúl"
          className="text-slate-400 hover:text-white p-1 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Answered Test PDF Attachment Status Bar */}
      {hasQuizPdf && (
        <div
          data-testid="raul-quiz-pdf-badge"
          className="rounded-xl bg-sky-500/10 border border-sky-400/40 px-3 py-2 flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2 min-w-0">
            {quizPdfLoading ? (
              <Loader2 className="w-4 h-4 animate-spin text-sky-400 shrink-0" />
            ) : (
              <FileText className="w-4 h-4 text-sky-300 shrink-0" />
            )}
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-white truncate">
                {quizPdf
                  ? `PDF del test con tus respuestas (${payload.studyQuizDetail!.questions.length} preg. · ${quizPdf.pageCount} pág.)`
                  : 'Generando PDF del test con tus respuestas...'}
              </div>
              <div className="text-[10px] text-sky-200/80 truncate">
                Preguntas, tus respuestas, correctas, dudosas y explicación
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={quizPdfLoading}
            data-testid="raul-download-quiz-pdf-btn"
            onClick={() => void handleDownloadQuizPdfOnly()}
            title="Descargar PDF completo del test con tus respuestas"
            className="min-h-[30px] px-2.5 rounded-lg bg-[#090e17] border border-sky-400/50 hover:bg-sky-400 hover:text-slate-950 text-sky-200 text-[11px] font-bold inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3 h-3" />
            PDF
          </button>
        </div>
      )}

      {/* Generated PNG Chart Image Preview */}
      {rendered?.dataUrl ? (
        <div
          className={`relative rounded-xl overflow-hidden border border-[#223047] ${
            payload.chartCard.workoutFitness ? 'bg-black' : 'bg-[#090e17]'
          }`}
        >
          <img
            src={rendered.dataUrl}
            alt={`Gráfica de reporte para Raúl: ${payload.chartCard.title}`}
            data-testid="raul-report-chart-img"
            className={`w-full h-auto block object-contain ${
              payload.chartCard.workoutFitness ? 'max-h-64 py-1.5' : 'max-h-44'
            }`}
          />
          <button
            type="button"
            onClick={() => {
              triggerBlobDownload(rendered.blob, rendered.file.name);
              onCopied('Imagen del entrenamiento descargada');
            }}
            aria-label="Descargar imagen de resumen"
            title="Descargar imagen PNG"
            className="absolute top-2 right-2 min-h-[30px] px-2 rounded-lg bg-black/75 hover:bg-emerald-400 hover:text-slate-950 border border-white/15 text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
          >
            <Download className="w-3 h-3" />
            PNG
          </button>
        </div>
      ) : (
        <div className="rounded-xl border border-[#223047] bg-[#090e17] h-24 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
          Generando imagen de gráfica...
        </div>
      )}

      <p
        data-testid="raul-share-message-preview"
        className="text-[11px] text-slate-300 whitespace-pre-line bg-[#090e17] border border-[#223047] rounded-xl p-2.5 max-h-36 overflow-y-auto leading-relaxed"
      >
        {payload.message}
      </p>

      {/* ONE clear primary button: Enviar a Raúl */}
      <button
        type="button"
        disabled={sending}
        data-testid="send-to-raul-btn"
        onClick={() => void handleSendToRaul()}
        className="w-full min-h-[44px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-60 text-slate-950 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
      >
        {sending ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            Preparando envío...
          </>
        ) : (
          <>
            <Send className="w-4 h-4" />
            {hasQuizPdf ? 'Enviar test con respuestas a Raúl' : 'Enviar a Raúl'}
          </>
        )}
      </button>
    </div>
  );
};
