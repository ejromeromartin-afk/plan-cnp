import React, { useEffect, useState } from 'react';
import { Loader2, Send, X } from 'lucide-react';
import { renderRaulReportCard, type RenderedRaulCard } from '../utils/raulReportCard';
import type { WhatsAppSharePayload } from '../utils/whatsappShare';

interface WhatsAppShareToastProps {
  payload: WhatsAppSharePayload | null;
  onDismiss: () => void;
  onCopied: (msg?: string) => void;
}

export const WhatsAppShareToast: React.FC<WhatsAppShareToastProps> = ({
  payload,
  onDismiss,
  onCopied,
}) => {
  const [rendered, setRendered] = useState<RenderedRaulCard | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!payload) {
      setRendered(null);
      return;
    }
    let active = true;
    void renderRaulReportCard(payload.chartCard).then((res) => {
      if (active) setRendered(res);
    });
    return () => {
      active = false;
    };
  }, [payload]);

  if (!payload) return null;

  const triggerPngDownload = (card: RenderedRaulCard) => {
    const url = URL.createObjectURL(card.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = card.file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 15_000);
  };

  // Single unified button: sends BOTH PNG image + dynamic text to Raúl via native Web Share API
  // on iOS Safari / Android / iPadOS, and automatically downloads PNG + copies text + opens WhatsApp on desktop.
  const handleSendToRaul = async () => {
    if (sending) return;
    setSending(true);
    try {
      const card = rendered || (await renderRaulReportCard(payload.chartCard));

      const nav = typeof navigator !== 'undefined' ? navigator : undefined;
      if (card && nav && typeof nav.share === 'function') {
        const canShareFiles =
          typeof nav.canShare === 'function' ? nav.canShare({ files: [card.file] }) : false;

        if (canShareFiles) {
          try {
            await nav.share({
              files: [card.file],
              title: payload.title,
              text: payload.message,
            });
            onDismiss();
            return;
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              return;
            }
          }
        }
      }

      // Desktop / fallback path: download PNG chart + copy text + open WhatsApp link cleanly
      if (card) {
        triggerPngDownload(card);
      }
      if (nav?.clipboard?.writeText) {
        try {
          await nav.clipboard.writeText(payload.message);
        } catch {
          // Clipboard optional
        }
      }
      onCopied('Gráfica descargada y texto copiado · Abriendo WhatsApp para Raúl');

      const link = document.createElement('a');
      link.href = payload.whatsappUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      link.remove();
      onDismiss();
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="raul-share-toast"
      className="fixed bottom-20 lg:bottom-6 right-3 left-3 sm:left-auto sm:w-[420px] z-50 rounded-2xl bg-[#111927] border border-emerald-400/55 p-4 shadow-2xl space-y-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-bold text-white truncate">{payload.title}</div>
          <div className="text-[11px] text-emerald-300">
            Incluye imagen de gráfica + resumen automático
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

      {/* Generated PNG Chart Image Preview */}
      {rendered?.dataUrl ? (
        <div className="rounded-xl overflow-hidden border border-[#223047] bg-[#090e17]">
          <img
            src={rendered.dataUrl}
            alt={`Gráfica de reporte para Raúl: ${payload.chartCard.title}`}
            data-testid="raul-report-chart-img"
            className="w-full h-auto block"
          />
        </div>
      ) : (
        <div className="rounded-xl border border-[#223047] bg-[#090e17] h-28 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
          Generando imagen de gráfica...
        </div>
      )}

      <p className="text-[11px] text-slate-300 whitespace-pre-line bg-[#090e17] border border-[#223047] rounded-xl p-2.5 max-h-24 overflow-y-auto leading-relaxed">
        {payload.message}
      </p>

      {/* ONE clear primary button: Enviar a Raúl (image + text together) */}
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
            Enviar a Raúl
          </>
        )}
      </button>
    </div>
  );
};
