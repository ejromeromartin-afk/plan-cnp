import React, { useEffect, useRef, useState } from 'react';
import { FastForward, X } from 'lucide-react';
import { playBeep, unlockAudio, vibratePulse } from '../utils/audioAndWakeLock';
import { WORKOUT_COUNTDOWN_STEPS } from '../utils/countdown';
import { speakCoachES, stopCoachSpeech } from '../utils/voiceCoach';

interface WorkoutStartCountdownModalProps {
  open: boolean;
  workoutTitle: string;
  subtitle?: string;
  soundEnabled: boolean;
  voiceEnabled?: boolean;
  accent?: 'emerald' | 'sky';
  onComplete: () => void;
  onCancel: () => void;
}

export const WorkoutStartCountdownModal: React.FC<WorkoutStartCountdownModalProps> = ({
  open,
  workoutTitle,
  subtitle,
  soundEnabled,
  voiceEnabled = true,
  accent = 'emerald',
  onComplete,
  onCancel,
}) => {
  const [stepIndex, setStepIndex] = useState(0);
  const completedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    if (!open) {
      setStepIndex(0);
      completedRef.current = false;
      return;
    }

    completedRef.current = false;
    setStepIndex(0);
    unlockAudio(soundEnabled);

    const timers: number[] = [];
    let elapsed = 0;

    WORKOUT_COUNTDOWN_STEPS.forEach((step, idx) => {
      const startTimer = window.setTimeout(() => {
        setStepIndex(idx);
        playBeep(soundEnabled, step.beepHz, step.beepDurationSec, step.tone === 'go' ? 0.28 : 0.2);
        vibratePulse(step.vibratePattern);
        if (voiceEnabled) {
          speakCoachES(step.speech, true, { interrupt: true, rate: 1.06 });
        }
      }, elapsed);
      timers.push(startTimer);
      elapsed += step.durationMs;
    });

    const finishTimer = window.setTimeout(() => {
      if (!completedRef.current) {
        completedRef.current = true;
        onCompleteRef.current();
      }
    }, elapsed);
    timers.push(finishTimer);

    return () => {
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [open, soundEnabled, voiceEnabled]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopCoachSpeech();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onCancel]);

  if (!open) return null;

  const currentStep = WORKOUT_COUNTDOWN_STEPS[Math.min(stepIndex, WORKOUT_COUNTDOWN_STEPS.length - 1)];
  const isGo = currentStep.tone === 'go';
  const isReady = currentStep.tone === 'ready';

  const handleSkip = () => {
    if (completedRef.current) return;
    completedRef.current = true;
    stopCoachSpeech();
    playBeep(soundEnabled, 1120, 0.2, 0.24);
    vibratePulse([90, 50, 120]);
    onCompleteRef.current();
  };

  const handleCancel = () => {
    completedRef.current = true;
    stopCoachSpeech();
    onCancel();
  };

  const accentBorder =
    isGo
      ? 'border-emerald-400 shadow-[0_0_55px_-12px_rgba(16,185,129,0.55)]'
      : isReady
      ? 'border-amber-400/70'
      : accent === 'sky'
      ? 'border-sky-400/70'
      : 'border-emerald-400/70';

  const textTone =
    isGo
      ? 'text-emerald-400'
      : isReady
      ? 'text-amber-300'
      : accent === 'sky'
      ? 'text-sky-300'
      : 'text-white';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Cuenta atrás para iniciar ${workoutTitle}`}
      className="fixed inset-0 z-[70] bg-[#050911]/95 backdrop-blur-md flex items-center justify-center p-5"
    >
      <div
        className={`w-full max-w-md rounded-3xl bg-[#0e1624] border-2 ${accentBorder} p-6 sm:p-8 text-center space-y-6 transition-all duration-200`}
      >
        <div className="space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-slate-400">
            Inicio de entrenamiento
          </p>
          <h2 className="font-display text-lg sm:text-xl font-bold text-white truncate">
            {workoutTitle}
          </h2>
          {subtitle && (
            <p className="text-xs text-slate-400 truncate">{subtitle}</p>
          )}
        </div>

        {/* Main Countdown Display */}
        <div
          aria-live="assertive"
          aria-atomic="true"
          className="min-h-[168px] flex flex-col items-center justify-center gap-2 rounded-2xl bg-[#080d17] border border-[#223047] px-4 py-6"
        >
          <span
            key={currentStep.id}
            className={`font-display font-black tracking-tight select-none leading-none transition-transform duration-150 ${
              isReady
                ? 'text-4xl sm:text-5xl'
                : isGo
                ? 'text-7xl sm:text-8xl'
                : 'font-mono-num text-8xl sm:text-9xl'
            } ${textTone}`}
          >
            {currentStep.label}
          </span>
          <span className="text-xs sm:text-sm font-medium text-slate-300 mt-1">
            {currentStep.sublabel}
          </span>
        </div>

        {/* Step sequence indicator */}
        <div className="flex items-center justify-center gap-2" aria-hidden="true">
          {WORKOUT_COUNTDOWN_STEPS.map((step, idx) => {
            const active = idx === stepIndex;
            const passed = idx < stepIndex;
            return (
              <div
                key={step.id}
                className={`h-2 rounded-full transition-all duration-200 ${
                  active
                    ? step.tone === 'go'
                      ? 'w-10 bg-emerald-400'
                      : step.tone === 'ready'
                      ? 'w-10 bg-amber-400'
                      : accent === 'sky'
                      ? 'w-8 bg-sky-400'
                      : 'w-8 bg-emerald-400'
                    : passed
                    ? 'w-4 bg-slate-500'
                    : 'w-4 bg-[#1d2a40]'
                }`}
              />
            );
          })}
        </div>

        {/* Actions */}
        <div className="flex items-center justify-center gap-3 pt-1">
          <button
            type="button"
            onClick={handleCancel}
            className="min-h-[44px] px-4 rounded-xl bg-[#162133] border border-[#223047] text-slate-300 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <X className="w-4 h-4" />
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleSkip}
            className="min-h-[44px] px-5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FastForward className="w-4 h-4" />
            Empezar ya
          </button>
        </div>
      </div>
    </div>
  );
};
