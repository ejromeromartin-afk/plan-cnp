import React, { useId, useState } from 'react';
import {
  CalendarDays,
  Camera,
  CheckCircle2,
  Loader2,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import type { WorkoutLog } from '../types/training';
import { compressScreenshotFile } from '../utils/audioAndWakeLock';
import { formatPace, getTodayISO } from '../utils/trainingMath';
import {
  formatWeekdayShortDateES,
  isValidIsoCalendarDate,
  shiftIsoCalendarDate,
} from '../utils/workoutDateUtils';
import {
  buildWorkoutLogFromParsed,
  parseApiJsonSafely,
  sanitizeParsedWorkout,
  type ParsedUniversalWorkout,
} from '../utils/workoutScreenshotParser';

interface UniversalWorkoutScreenshotCardProps {
  currentWeightKg: number;
  fallbackLocation?: string;
  onAutoSaveWorkout: (
    payload: Omit<WorkoutLog, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
    parsedExtras?: ParsedUniversalWorkout
  ) => Promise<WorkoutLog>;
  onChangeWorkoutDate?: (
    logId: string,
    newDateIso: string,
    parsedExtras?: ParsedUniversalWorkout
  ) => Promise<WorkoutLog | null>;
  onDeleteWorkout: (logId: string) => Promise<void>;
  onToast: (msg: string) => void;
}

interface PreparedShot {
  dataUrl: string;
  base64: string;
  mimeType: string;
  fileName: string;
}

const CLIENT_UPLOAD_TIMEOUT_MS = 35_000;

export const UniversalWorkoutScreenshotCard: React.FC<UniversalWorkoutScreenshotCardProps> = ({
  currentWeightKg,
  fallbackLocation,
  onAutoSaveWorkout,
  onChangeWorkoutDate,
  onDeleteWorkout,
  onToast,
}) => {
  const inputId = useId();
  const [dragging, setDragging] = useState(false);
  const [preparedShot, setPreparedShot] = useState<PreparedShot | null>(null);
  const [processing, setProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedResult, setSavedResult] = useState<{
    parsed: ParsedUniversalWorkout;
    log: WorkoutLog;
  } | null>(null);

  const analyzeAndSaveShot = async (shot: PreparedShot) => {
    setProcessing(true);
    setErrorMsg(null);
    setSavedResult(null);

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), CLIENT_UPLOAD_TIMEOUT_MS);

    try {
      const todayIso = getTodayISO();
      const resp = await fetch('/api/parse-workout-screenshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          imageBase64: shot.base64,
          mimeType: shot.mimeType,
          fileName: shot.fileName,
          todayIso,
        }),
      });

      const rawText = await resp.text();
      const parsedResp = parseApiJsonSafely<{
        ok?: boolean;
        data?: Record<string, unknown>;
        error?: string;
      }>(rawText, resp.status, 'No se pudo leer la captura de entrenamiento.');

      if (!parsedResp.ok || !parsedResp.data?.ok || !parsedResp.data.data) {
        throw new Error(
          parsedResp.error ||
            parsedResp.data?.error ||
            'No se pudieron extraer los datos de la captura. Inténtalo de nuevo.'
        );
      }

      const cleanParsed = sanitizeParsedWorkout(parsedResp.data.data, todayIso);
      const logPayload = buildWorkoutLogFromParsed(cleanParsed, {
        currentWeightKg,
        fallbackDateIso: todayIso,
        fallbackLocation,
      });

      const createdLog = await onAutoSaveWorkout(logPayload, cleanParsed);
      setSavedResult({ parsed: cleanParsed, log: createdLog });
      onToast(`Entrenamiento guardado: ${createdLog.title}`);
    } catch (err) {
      const isAbort =
        err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message));
      const msg = isAbort
        ? 'La conexión tardó demasiado en responder. Pulsa Reintentar.'
        : err instanceof Error && err.message && !/expected pattern/i.test(err.message)
          ? err.message
          : 'No se pudo analizar la captura. Pulsa Reintentar o prueba con otra imagen.';
      setErrorMsg(msg);
    } finally {
      window.clearTimeout(timer);
      setProcessing(false);
    }
  };

  const handleFile = async (file: File) => {
    setErrorMsg(null);
    setSavedResult(null);
    setProcessing(true);

    try {
      const compressed = await compressScreenshotFile(file);
      if (compressed.base64.length > 5_500_000) {
        throw new Error(
          'Esta imagen ocupa demasiado para enviarla sin comprimir. Haz una captura de pantalla normal y vuelve a subirla.'
        );
      }
      const shot: PreparedShot = {
        dataUrl: compressed.dataUrl,
        base64: compressed.base64,
        mimeType: compressed.mimeType,
        fileName: file.name || 'captura.jpg',
      };
      setPreparedShot(shot);
      await analyzeAndSaveShot(shot);
    } catch (err) {
      setProcessing(false);
      const msg =
        err instanceof Error && err.message && !/expected pattern/i.test(err.message)
          ? err.message
          : 'No se pudo abrir la imagen seleccionada. Prueba con otra captura.';
      setErrorMsg(msg);
    }
  };

  const handleInputChange = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    // Reset input immediately so selecting the same photo again still fires onChange
    ev.target.value = '';
    if (!file) return;
    void handleFile(file);
  };

  const handleDrop = (ev: React.DragEvent<HTMLDivElement>) => {
    ev.preventDefault();
    setDragging(false);
    const file = ev.dataTransfer.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  const handleUndoSaved = async () => {
    if (!savedResult) return;
    await onDeleteWorkout(savedResult.log.id);
    setSavedResult(null);
    setPreparedShot(null);
    setErrorMsg(null);
    onToast('Registro deshecho');
  };

  const handleQuickChangeSavedDate = async (newDateIso: string) => {
    if (!savedResult || !onChangeWorkoutDate) return;
    if (!isValidIsoCalendarDate(newDateIso) || newDateIso === savedResult.log.date) return;
    const updated = await onChangeWorkoutDate(savedResult.log.id, newDateIso, savedResult.parsed);
    if (updated) {
      setSavedResult({ parsed: savedResult.parsed, log: updated });
      onToast(`Fecha cambiada al ${formatWeekdayShortDateES(updated.date)}`);
    }
  };

  const modalityBadge = (modality: WorkoutLog['modality']) => {
    if (modality === 'run') {
      return { label: 'Carrera', cls: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300' };
    }
    if (modality === 'strength') {
      return { label: 'Fuerza', cls: 'bg-sky-500/15 border-sky-500/40 text-sky-300' };
    }
    return { label: 'Recuperación', cls: 'bg-teal-500/15 border-teal-500/40 text-teal-300' };
  };

  return (
    <section
      aria-label="Importar captura de cualquier entrenamiento"
      data-testid="universal-workout-screenshot-card"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      className={`rounded-2xl bg-[#111927] border p-4 sm:p-5 space-y-3.5 transition-colors ${
        dragging ? 'border-emerald-400 bg-emerald-500/5' : 'border-[#223047]'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-lg sm:text-xl font-bold text-white flex items-center gap-2">
            <Camera className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden="true" />
            <span>Subir captura de cualquier entrenamiento</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
            Apple Entreno, Strava, Garmin, Samsung Health, Hevy, Strong, Coros, Polar, reloj o
            gimnasio. Sube la foto y la app extrae y guarda el entreno automáticamente.
          </p>
        </div>

        {/* Native <label> + sr-only input guarantees iOS Safari PWA & Android WebAPK open the gallery directly */}
        <label
          htmlFor={inputId}
          data-testid="universal-workout-upload-btn"
          aria-disabled={processing}
          className={`relative min-h-[44px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 shrink-0 select-none ${
            processing ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
          }`}
        >
          <input
            id={inputId}
            type="file"
            accept="image/*"
            disabled={processing}
            onChange={handleInputChange}
            className="sr-only"
            aria-label="Subir captura de cualquier entrenamiento"
            data-testid="universal-workout-screenshot-input"
          />
          {processing ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              <span>Leyendo y guardando...</span>
            </>
          ) : (
            <>
              <Upload className="w-4 h-4" aria-hidden="true" />
              <span>{savedResult ? 'Subir otra captura' : 'Subir foto del entrene'}</span>
            </>
          )}
        </label>
      </div>

      {processing && preparedShot && (
        <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 flex items-center gap-3.5">
          <img
            src={preparedShot.dataUrl}
            alt="Captura de entrenamiento en análisis"
            className="w-14 h-14 rounded-lg object-cover border border-[#223047] shrink-0"
          />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-emerald-400 shrink-0" />
              <span>Extrayendo métricas de la captura...</span>
            </p>
            <p className="text-xs text-slate-400 mt-0.5 truncate">
              Detectando tipo de sesión, tiempo, distancia, ritmo, series, pulso y calorías.
            </p>
          </div>
        </div>
      )}

      {errorMsg && !processing && (
        <div
          role="alert"
          data-testid="universal-workout-error"
          className="rounded-xl bg-rose-500/10 border border-rose-500/40 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <p className="text-xs text-rose-200 leading-relaxed">{errorMsg}</p>
          <div className="flex items-center gap-2 shrink-0">
            {preparedShot && (
              <button
                type="button"
                onClick={() => void analyzeAndSaveShot(preparedShot)}
                className="min-h-[38px] px-3 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Reintentar</span>
              </button>
            )}
            <label
              htmlFor={inputId}
              className="min-h-[38px] px-3 rounded-lg bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-200 hover:text-white inline-flex items-center justify-center cursor-pointer"
            >
              Otra foto
            </label>
          </div>
        </div>
      )}

      {savedResult && !processing && (
        <div
          data-testid="universal-workout-saved-card"
          className="rounded-xl bg-[#090e17] border border-emerald-500/40 p-4 space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              {preparedShot && (
                <img
                  src={preparedShot.dataUrl}
                  alt="Captura importada"
                  className="w-12 h-12 rounded-lg object-cover border border-[#223047] shrink-0"
                />
              )}
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span className="text-xs font-bold text-emerald-300">
                    Guardado automáticamente en tu historial
                  </span>
                  <span
                    className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                      modalityBadge(savedResult.log.modality).cls
                    }`}
                  >
                    {modalityBadge(savedResult.log.modality).label}
                  </span>
                  {savedResult.parsed.appSource && (
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#111927] border border-[#223047] text-slate-300">
                      {savedResult.parsed.appSource}
                    </span>
                  )}
                </div>

                <h3 className="text-sm sm:text-base font-bold text-white truncate">
                  {savedResult.log.title}
                </h3>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono-num text-slate-300">
                  <span>{formatWeekdayShortDateES(savedResult.log.date)}</span>
                  <span>{savedResult.log.durationMin} min</span>
                  {savedResult.log.distanceKm > 0 && (
                    <span className="text-emerald-400 font-semibold">
                      {savedResult.log.distanceKm.toFixed(2)} km
                    </span>
                  )}
                  {savedResult.log.avgPaceSecPerKm > 0 && (
                    <span className="text-sky-400">
                      {formatPace(savedResult.log.avgPaceSecPerKm)}
                    </span>
                  )}
                  {savedResult.log.totalSets > 0 && (
                    <span className="text-sky-300">{savedResult.log.totalSets} series</span>
                  )}
                  {savedResult.log.pullupsTotal > 0 && (
                    <span className="text-sky-400 font-semibold">
                      {savedResult.log.pullupsTotal} dominadas
                    </span>
                  )}
                  {savedResult.log.avgHr > 0 && <span>{savedResult.log.avgHr} lpm</span>}
                  {savedResult.log.cadenceSpm > 0 && <span>{savedResult.log.cadenceSpm} ppm</span>}
                  <span>~{savedResult.log.estimatedKcalBurn} kcal</span>
                </div>

                {savedResult.parsed.exercisesSummary.length > 0 && (
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {savedResult.parsed.exercisesSummary.join(' · ')}
                  </p>
                )}

                {savedResult.log.splits.length > 0 && (
                  <p className="text-xs font-mono-num text-slate-400">
                    Parciales: {savedResult.log.splits.join(' – ')}
                  </p>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleUndoSaved()}
              data-testid="universal-workout-undo-btn"
              className="min-h-[38px] px-3 rounded-lg bg-[#111927] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-rose-300 hover:border-rose-500/40 inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Deshacer registro</span>
            </button>
          </div>

          {onChangeWorkoutDate && (
            <div className="pt-2.5 border-t border-[#1e2c42] flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-400 inline-flex items-center gap-1.5">
                <CalendarDays className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                <span>¿Era de otro día?</span>
              </span>
              {savedResult.log.date !== shiftIsoCalendarDate(getTodayISO(), -1) && (
                <button
                  type="button"
                  onClick={() =>
                    void handleQuickChangeSavedDate(shiftIsoCalendarDate(getTodayISO(), -1))
                  }
                  className="min-h-[32px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] hover:border-sky-400/60 text-xs font-semibold text-sky-300 cursor-pointer"
                >
                  Mover a ayer
                </button>
              )}
              <input
                type="date"
                value={savedResult.log.date}
                onChange={(e) => void handleQuickChangeSavedDate(e.target.value)}
                aria-label="Cambiar fecha del entrenamiento recién guardado"
                className="min-h-[32px] px-2.5 rounded-lg bg-[#111927] border border-[#223047] text-xs font-mono-num text-white focus:outline-none focus:border-sky-400"
              />
            </div>
          )}
        </div>
      )}
    </section>
  );
};
