import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Copy, Download, RefreshCw, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { usePWAUpdate } from '../hooks/usePWAUpdate';

interface PWAInstallButtonProps {
  onToast: (msg: string) => void;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ onToast }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  // Suppress button when already running as an installed standalone PWA
  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const ok = await install();
      if (ok) {
        onToast('App instalada en tu dispositivo');
      }
      return;
    }
    setShowGuide(true);
  };

  const handleCopyUrl = () => {
    const url = window.location.origin;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(url)
        .then(() => onToast('Enlace de la app copiado'));
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        aria-label="Instalar en iPhone o tablet"
        className="min-h-[38px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-xs font-semibold text-slate-200 hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
      >
        {isInstallable ? (
          <Download className="w-3.5 h-3.5 text-emerald-400" />
        ) : (
          <Smartphone className="w-3.5 h-3.5 text-sky-400" />
        )}
        <span className="hidden sm:inline">Instalar</span>
      </button>

      {showGuide &&
        createPortal(
          <div
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setShowGuide(false)}
          >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Instalar Plan CNP en iPhone o tablet"
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src="/pwa-192x192.png"
                  alt="Icono Plan CNP Policía Nacional"
                  width={44}
                  height={44}
                  className="w-11 h-11 rounded-xl border border-sky-400/30 shrink-0 shadow-md"
                />
                <div>
                  <p className="text-xs font-semibold text-sky-400">App instalable (PWA gratuita)</p>
                  <h2 className="font-display text-2xl font-bold text-white leading-tight">
                    Instalar en iPhone o Tablet
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Cerrar guía de instalación"
                className="w-9 h-9 rounded-xl bg-[#172234] border border-[#223047] flex items-center justify-center text-slate-300 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-sm text-slate-300">
              <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 space-y-1.5">
                <p className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Share className="w-3.5 h-3.5 text-sky-400" />
                  iPhone y iPad (Safari)
                </p>
                <ol className="text-xs text-slate-300 space-y-1 leading-relaxed list-decimal list-inside">
                  <li>Abre el enlace de la app en <strong>Safari</strong> (no dentro de WhatsApp ni Chrome).</li>
                  <li>Pulsa el botón <strong>Compartir</strong> (cuadrado con flecha hacia arriba).</li>
                  <li>Desliza hacia abajo y pulsa <strong>Añadir a pantalla de inicio</strong> → <strong>Añadir</strong>.</li>
                </ol>
              </div>

              {!isIOS && (
                <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 space-y-1.5">
                  <p className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Download className="w-3.5 h-3.5 text-emerald-400" />
                    Tablet o móvil Android (Chrome)
                  </p>
                  <ol className="text-xs text-slate-300 space-y-1 leading-relaxed list-decimal list-inside">
                    <li>Abre el enlace en <strong>Google Chrome</strong>.</li>
                    <li>Pulsa el menú <strong>⋮</strong> arriba a la derecha.</li>
                    <li>Pulsa <strong>Instalar aplicación</strong> o <strong>Añadir a pantalla de inicio</strong>.</li>
                  </ol>
                </div>
              )}

              <p className="text-xs text-slate-400 leading-relaxed">
                Se abrirá a pantalla completa con el icono <strong>Plan CNP</strong>, funcionará incluso sin cobertura en el gimnasio y sincronizará tus datos con tu cuenta de Google.
              </p>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleCopyUrl}
                className="flex-1 min-h-[44px] px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" /> Copiar enlace de la app
              </button>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="min-h-[44px] px-4 rounded-xl bg-[#172234] border border-[#223047] text-slate-200 hover:text-white text-xs font-semibold cursor-pointer"
              >
                Entendido
              </button>
            </div>
          </div>
          </div>,
          document.body
        )}
    </>
  );
};

export const OfflineBanner: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="mb-4 rounded-xl bg-amber-500/15 border border-amber-500/40 px-4 py-2.5 flex items-center gap-2 text-xs font-medium text-amber-200"
    >
      <WifiOff className="w-4 h-4 text-amber-400 shrink-0" />
      <span>Modo sin conexión · Tus cambios se guardan localmente y se sincronizarán al volver la señal.</span>
    </div>
  );
};

export const PWAUpdateBanner: React.FC = () => {
  const { needRefresh, updating, applyUpdate, dismissUpdate } = usePWAUpdate();
  if (!needRefresh) return null;

  return (
    <div
      role="status"
      data-testid="pwa-update-banner"
      className="mb-4 rounded-xl bg-emerald-500/15 border border-emerald-400/50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs text-emerald-100"
    >
      <div className="flex items-center gap-2 min-w-0">
        <RefreshCw
          className={`w-4 h-4 text-emerald-300 shrink-0 ${updating ? 'animate-spin' : ''}`}
          aria-hidden="true"
        />
        <div className="min-w-0">
          <span className="font-bold text-white">Nueva versión disponible</span>
          <span className="hidden sm:inline text-emerald-200/90">
            {' '}
            · Actualiza para cargar los últimos cambios de Plan CNP.
          </span>
        </div>
      </div>

      <div className="flex items-center gap-1.5 ml-auto shrink-0">
        <button
          type="button"
          disabled={updating}
          onClick={() => void applyUpdate()}
          data-testid="pwa-update-apply-btn"
          className="min-h-[34px] px-3 rounded-lg bg-emerald-400 hover:bg-emerald-300 disabled:opacity-60 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${updating ? 'animate-spin' : ''}`} />
          {updating ? 'Actualizando...' : 'Actualizar'}
        </button>
        <button
          type="button"
          disabled={updating}
          onClick={dismissUpdate}
          aria-label="Ocultar aviso de nueva versión"
          className="min-h-[34px] min-w-[34px] rounded-lg bg-[#111927] border border-[#223047] text-slate-400 hover:text-white inline-flex items-center justify-center cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
