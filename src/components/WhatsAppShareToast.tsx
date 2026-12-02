import React from 'react';
import { Copy, MessageCircle, Share2, X } from 'lucide-react';
import type { WhatsAppSharePayload } from '../utils/whatsappShare';

interface WhatsAppShareToastProps {
  payload: WhatsAppSharePayload | null;
  onDismiss: () => void;
  onCopied: () => void;
}

export const WhatsAppShareToast: React.FC<WhatsAppShareToastProps> = ({
  payload,
  onDismiss,
  onCopied,
}) => {
  if (!payload) return null;

  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const handleNativeShare = async () => {
    try {
      await navigator.share({
        title: payload.title,
        text: payload.message,
      });
      onDismiss();
    } catch {
      // User dismissed share sheet
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(payload.message);
      onCopied();
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 lg:bottom-6 right-4 left-4 sm:left-auto sm:w-[410px] z-50 rounded-2xl bg-[#111927] border border-emerald-400/50 p-4 shadow-2xl space-y-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 text-emerald-300">
          <MessageCircle className="w-4 h-4 shrink-0" />
          <span className="text-xs font-bold text-white">{payload.title}</span>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Cerrar aviso de WhatsApp"
          className="text-slate-400 hover:text-white p-0.5 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <p className="text-xs text-slate-300 whitespace-pre-line bg-[#090e17] border border-[#223047] rounded-xl p-2.5 max-h-28 overflow-y-auto leading-relaxed">
        {payload.message}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <a
          href={payload.whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={onDismiss}
          className="flex-1 min-h-[38px] px-3.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-1.5"
        >
          <MessageCircle className="w-3.5 h-3.5" />
          Enviar al grupo WhatsApp
        </a>

        {canNativeShare && (
          <button
            type="button"
            onClick={() => void handleNativeShare()}
            className="min-h-[38px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-slate-200 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
            Compartir
          </button>
        )}

        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-label="Copiar mensaje"
          className="min-h-[38px] px-3 rounded-xl bg-[#090e17] border border-[#223047] text-slate-300 hover:text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
        >
          <Copy className="w-3.5 h-3.5" />
          Copiar
        </button>
      </div>
    </div>
  );
};
