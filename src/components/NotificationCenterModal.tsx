import React from 'react';
import {
  Bell,
  BellRing,
  Calendar,
  CheckCircle2,
  Clock,
  FileCheck2,
  Loader2,
  Scale,
  Trash2,
  X,
} from 'lucide-react';
import type { ReminderSettings } from '../utils/notifications';
import {
  formatDraftFechaAnalisis,
  type ExternalExamDraft,
} from '../utils/examDraftInbox';

interface NotificationCenterModalProps {
  open: boolean;
  onClose: () => void;
  settings: ReminderSettings;
  permission: NotificationPermission | 'unsupported';
  nextUpcomingText: string;
  onUpdateSettings: (patch: Partial<ReminderSettings>) => void;
  onRequestPermission: () => Promise<NotificationPermission | 'unsupported'>;
  onSendTest: () => Promise<boolean>;
  onToast: (msg: string) => void;
  pendingExamDrafts?: ExternalExamDraft[];
  updatingDraftId?: string | null;
  onOpenExamDraft?: (draft: ExternalExamDraft) => void;
  onDiscardExamDraft?: (draft: ExternalExamDraft) => void;
}

export const NotificationCenterModal: React.FC<NotificationCenterModalProps> = ({
  open,
  onClose,
  settings,
  permission,
  nextUpcomingText,
  onUpdateSettings,
  onRequestPermission,
  onSendTest,
  onToast,
  pendingExamDrafts = [],
  updatingDraftId = null,
  onOpenExamDraft,
  onDiscardExamDraft,
}) => {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Notificaciones y recordatorios Plan CNP"
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-5 shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/40 text-sky-300 flex items-center justify-center shrink-0">
              <BellRing className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-white">
                Notificaciones y Recordatorios
              </h2>
              <p className="text-xs text-slate-400">
                Borradores de exámenes, avisos 30 min antes, pesaje de viernes y horarios cada domingo
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar notificaciones"
            className="w-9 h-9 rounded-xl bg-[#090e17] border border-[#223047] text-slate-400 hover:text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Pending Audited Exam Drafts from External Google Apps Script Worker */}
        {pendingExamDrafts.length > 0 && (
          <section
            data-testid="bell-pending-drafts-section"
            className="rounded-xl bg-emerald-500/10 border border-emerald-400/40 p-3.5 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-300">
                <FileCheck2 className="w-4 h-4 shrink-0" />
                <span>
                  Borradores listos para revisión ({pendingExamDrafts.length})
                </span>
              </div>
              <span className="text-[10px] font-semibold uppercase tracking-wide text-emerald-200/80">
                Auditoría CNP 2026
              </span>
            </div>

            <div className="space-y-2">
              {pendingExamDrafts.map((draft) => {
                const isUpdating = updatingDraftId === draft.id;
                return (
                  <div
                    key={draft.id}
                    data-testid={`bell-draft-item-${draft.id}`}
                    className="rounded-xl bg-[#090e17] border border-[#223047] hover:border-emerald-400/60 transition-colors p-3 flex items-start justify-between gap-2.5"
                  >
                    <button
                      type="button"
                      disabled={isUpdating}
                      onClick={() => onOpenExamDraft?.(draft)}
                      data-testid={`bell-draft-open-${draft.id}`}
                      className="flex-1 min-w-0 text-left space-y-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <div className="text-xs font-bold text-white leading-snug break-words">
                        PDF listo para revisión: {draft.nombreArchivo}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono-num">
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 font-semibold">
                          {draft.resumen.verdes} verdes
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/35 text-amber-300 font-semibold">
                          {draft.resumen.amarillas} amarillas
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-400/35 text-rose-300 font-semibold">
                          {draft.resumen.rojas} rojas
                        </span>
                        <span className="text-slate-400">
                          · {draft.resumen.total} preg. · {formatDraftFechaAnalisis(draft.fechaAnalisis)}
                        </span>
                      </div>
                      <div className="text-[11px] font-semibold text-emerald-400">
                        Pulsa para abrir revisión en Staging →
                      </div>
                    </button>

                    {onDiscardExamDraft && (
                      <button
                        type="button"
                        disabled={isUpdating}
                        onClick={() => onDiscardExamDraft(draft)}
                        data-testid={`bell-draft-discard-${draft.id}`}
                        title="Descartar borrador"
                        aria-label={`Descartar borrador ${draft.nombreArchivo}`}
                        className="min-h-[34px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] hover:border-rose-400/60 text-slate-400 hover:text-rose-300 text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        {isUpdating ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                        Descartar
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Permission Status Bar */}
        <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs space-y-0.5">
            <div className="font-bold text-white flex items-center gap-1.5">
              {permission === 'granted' ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  Permiso de notificaciones activado
                </>
              ) : permission === 'denied' ? (
                <span className="text-rose-300">Notificaciones bloqueadas en el navegador</span>
              ) : permission === 'unsupported' ? (
                <span className="text-amber-300">Avisos activos en pantalla dentro de la app</span>
              ) : (
                <span className="text-sky-300">Activa notificaciones del sistema para avisos en pantalla</span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">{nextUpcomingText}</p>
          </div>

          {permission !== 'granted' && permission !== 'unsupported' && (
            <button
              type="button"
              onClick={async () => {
                const res = await onRequestPermission();
                if (res === 'granted') {
                  onToast('Notificaciones del sistema activadas');
                } else {
                  onToast('Seguirás viendo los avisos en la parte superior de la app');
                }
              }}
              className="min-h-[38px] px-3.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold shrink-0 cursor-pointer"
            >
              Activar permiso
            </button>
          )}
        </div>

        {/* Toggle Rows */}
        <div className="space-y-3">
          <label className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 flex items-center justify-between gap-3 cursor-pointer">
            <div className="flex items-start gap-2.5">
              <Bell className="w-4 h-4 text-sky-400 mt-0.5 shrink-0" />
              <div>
                <div className="text-sm font-semibold text-white">Activar sistema de avisos</div>
                <div className="text-xs text-slate-400">
                  Muestra notificaciones del sistema y aviso destacado dentro de Plan CNP
                </div>
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.enabled}
              onChange={(e) => onUpdateSettings({ enabled: e.target.checked })}
              className="w-5 h-5 accent-sky-400 cursor-pointer"
            />
          </label>

          <label className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 flex items-center justify-between gap-3 cursor-pointer">
            <div className="flex items-start gap-2.5">
              <Clock className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
              <div>
                <div className="text-sm font-semibold text-white">
                  Aviso 30 minutos antes de cada sesión
                </div>
                <div className="text-xs text-slate-400">
                  Te avisa antes de cada bloque pendiente del horario de HOY (entreno, estudio, comidas)
                </div>
              </div>
            </div>
            <input
              type="checkbox"
              disabled={!settings.enabled}
              checked={settings.preSession30Min}
              onChange={(e) => onUpdateSettings({ preSession30Min: e.target.checked })}
              className="w-5 h-5 accent-emerald-400 cursor-pointer"
            />
          </label>

          <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div className="flex items-start gap-2.5">
                <Scale className="w-4 h-4 text-amber-300 mt-0.5 shrink-0" />
                <div>
                  <div className="text-sm font-semibold text-white">
                    Recordatorio de pesaje cada viernes
                  </div>
                  <div className="text-xs text-slate-400">
                    Te recuerda pesarte en ayunas y registrar tu peso en Progreso (se silencia automáticamente al registrarlo)
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                disabled={!settings.enabled}
                checked={settings.fridayWeighIn}
                onChange={(e) => onUpdateSettings({ fridayWeighIn: e.target.checked })}
                className="w-5 h-5 accent-amber-400 cursor-pointer"
              />
            </label>

            {settings.enabled && settings.fridayWeighIn && (
              <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#223047]">
                <span className="text-xs text-slate-300 inline-flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-amber-300" />
                  Hora del aviso de los viernes
                </span>
                <input
                  type="time"
                  value={settings.fridayTime}
                  onChange={(e) => onUpdateSettings({ fridayTime: e.target.value || '08:00' })}
                  className="min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs font-mono-num text-white outline-none focus:border-amber-400"
                />
              </div>
            )}
          </div>

          <div
            data-testid="sunday-schedule-reminder-setting"
            className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 space-y-3"
          >
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div className="flex items-start gap-2.5">
                <Calendar className="w-4 h-4 text-sky-300 mt-0.5 shrink-0" />
                <div>
                  <div className="text-sm font-semibold text-white">
                    Actualizar horarios cada domingo
                  </div>
                  <div className="text-xs text-slate-400">
                    Te avisa los domingos para preparar la semana siguiente; si no se hace, te lo recuerda lo primero al abrir la app el lunes
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                disabled={!settings.enabled}
                checked={settings.sundayScheduleUpdate}
                onChange={(e) =>
                  onUpdateSettings({ sundayScheduleUpdate: e.target.checked })
                }
                data-testid="sunday-schedule-reminder-toggle"
                className="w-5 h-5 accent-sky-400 cursor-pointer"
              />
            </label>

            {settings.enabled && settings.sundayScheduleUpdate && (
              <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#223047]">
                <span className="text-xs text-slate-300 inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-sky-300" />
                  Hora del aviso de los domingos
                </span>
                <input
                  type="time"
                  value={settings.sundayScheduleTime}
                  onChange={(e) =>
                    onUpdateSettings({ sundayScheduleTime: e.target.value || '18:00' })
                  }
                  data-testid="sunday-schedule-reminder-time"
                  className="min-h-[36px] rounded-lg bg-[#111927] border border-[#223047] px-2.5 text-xs font-mono-num text-white outline-none focus:border-sky-400"
                />
              </div>
            )}
          </div>
        </div>

        <p className="text-[11px] text-slate-400 leading-relaxed">
          Consejo: instala Plan CNP como app en tu móvil o tablet para recibir notificaciones limpias del sistema. Mientras la app esté abierta o en segundo plano, te avisará puntualmente sin necesidad de conexión a internet.
        </p>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#223047]">
          <button
            type="button"
            onClick={async () => {
              await onSendTest();
              onToast('Notificación de prueba disparada');
            }}
            className="min-h-[40px] px-4 rounded-xl bg-[#090e17] border border-[#223047] hover:border-sky-400/50 text-xs font-bold text-sky-300 cursor-pointer"
          >
            Probar notificación
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold cursor-pointer"
          >
            Listo
          </button>
        </div>
      </div>
    </div>
  );
};
