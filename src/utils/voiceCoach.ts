export type PaceTrend = 'faster' | 'slower' | 'steady';

export function formatDurationSpoken(totalSec: number): string {
  const safe = Math.max(0, Math.round(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) {
    return `${secs} ${secs === 1 ? 'segundo' : 'segundos'}`;
  }
  if (secs === 0) {
    return `${mins} ${mins === 1 ? 'minuto' : 'minutos'} exactos`;
  }
  return `${mins} ${mins === 1 ? 'minuto' : 'minutos'} ${secs} ${secs === 1 ? 'segundo' : 'segundos'}`;
}

export function formatPaceSpoken(secPerKm: number): string {
  const safe = Math.max(60, Math.round(secPerKm));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (secs === 0) {
    return `${mins} ${mins === 1 ? 'minuto' : 'minutos'} exactos por kilómetro`;
  }
  return `${mins} ${secs < 10 ? 'cero ' : ''}${secs} por kilómetro`;
}

export function buildPaceTrendAnnouncement(params: {
  kmNumber: number;
  splitSec: number;
  avgPaceSec: number;
  prevSplitSec: number | null;
}): { text: string; trend: PaceTrend } {
  const { kmNumber, splitSec, avgPaceSec, prevSplitSec } = params;
  const parts: string[] = [
    `Kilómetro ${kmNumber} completado.`,
    `Ritmo del kilómetro: ${formatPaceSpoken(splitSec)}.`,
  ];

  if (avgPaceSec > 0) {
    parts.push(`Ritmo medio: ${formatPaceSpoken(avgPaceSec)}.`);
  }

  let trend: PaceTrend = 'steady';
  if (prevSplitSec !== null && prevSplitSec > 0) {
    const delta = Math.round(splitSec - prevSplitSec); // > 0 means slower
    if (delta >= 5) {
      trend = 'slower';
      parts.push(
        `Atención, estás bajando el ritmo, ${delta} segundos más lento que el kilómetro anterior.`
      );
    } else if (delta <= -5) {
      trend = 'faster';
      parts.push(
        `Bien, estás subiendo el ritmo, ${Math.abs(delta)} segundos más rápido que el anterior.`
      );
    } else {
      trend = 'steady';
      parts.push('Ritmo muy estable respecto al kilómetro anterior.');
    }
  } else if (avgPaceSec > 0) {
    const diffAvg = Math.round(splitSec - avgPaceSec);
    if (diffAvg >= 6) {
      trend = 'slower';
      parts.push('Vas un poco por debajo de tu ritmo medio, activa zancada.');
    } else if (diffAvg <= -6) {
      trend = 'faster';
      parts.push('Vas más rápido que tu ritmo medio, controla respiración.');
    }
  }

  return { text: parts.join(' '), trend };
}

export function buildRollingPaceCheckAnnouncement(params: {
  currentPaceSec: number;
  avgPaceSec: number;
}): { text: string; trend: PaceTrend } {
  const { currentPaceSec, avgPaceSec } = params;
  const delta = Math.round(currentPaceSec - avgPaceSec);
  let trend: PaceTrend = 'steady';
  let cue = 'Mantienes tu ritmo medio constante.';

  if (delta >= 7) {
    trend = 'slower';
    cue = `Aviso, estás bajando el ritmo ${delta} segundos respecto a tu media.`;
  } else if (delta <= -7) {
    trend = 'faster';
    cue = `Estás acelerando ${Math.abs(delta)} segundos sobre tu ritmo medio.`;
  }

  return {
    trend,
    text: `Ritmo actual ${formatPaceSpoken(currentPaceSec)}. Ritmo medio ${formatPaceSpoken(avgPaceSec)}. ${cue}`,
  };
}

export function buildIntervalRepFeedback(params: {
  repNumber: number;
  totalReps: number;
  repSec: number;
  targetMinSec: number;
  targetMaxSec: number;
}): string {
  const { repNumber, totalReps, repSec, targetMinSec, targetMaxSec } = params;
  const timeTxt = formatDurationSpoken(repSec);
  let verdict = 'En zona objetivo, perfecto.';
  if (repSec < targetMinSec) {
    verdict = 'Serie rápida por debajo de la banda, controla para aguantar todas.';
  } else if (repSec > targetMaxSec) {
    verdict = 'Un poco por encima del tiempo objetivo, activa en la siguiente.';
  }
  const doneTxt =
    repNumber >= totalReps ? 'Bloque de series completado.' : 'Inicia recuperación.';
  return `Serie ${repNumber} en ${timeTxt}. ${verdict} ${doneTxt}`;
}

export function buildWarmupCountdownCue(secondsLeft: number): string | null {
  if (secondsLeft === 30) return '30 segundos';
  if (secondsLeft === 20) return '20 segundos';
  if (secondsLeft === 15) return 'Quince segundos';
  if (secondsLeft === 10) return 'Diez segundos';
  if (secondsLeft >= 1 && secondsLeft <= 5) return String(secondsLeft);
  if (secondsLeft === 0) return 'Tiempo';
  return null;
}

export function buildRestCountdownCue(secondsLeft: number, nextHint?: string): string | null {
  if (secondsLeft === 30) return 'Treinta segundos de descanso';
  if (secondsLeft === 10) return 'Diez segundos, prepárate';
  if (secondsLeft >= 1 && secondsLeft <= 3) return String(secondsLeft);
  if (secondsLeft === 0) return nextHint ? `Tiempo. ${nextHint}` : 'Tiempo. A por la siguiente serie';
  return null;
}

export function isSpeechSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

let cachedEsVoice: SpeechSynthesisVoice | null = null;

function pickSpanishVoice(): SpeechSynthesisVoice | null {
  if (!isSpeechSupported()) return null;
  if (cachedEsVoice) return cachedEsVoice;
  try {
    const voices = window.speechSynthesis.getVoices();
    if (!voices || voices.length === 0) return null;
    cachedEsVoice =
      voices.find((v) => /^es[-_]ES$/i.test(v.lang)) ||
      voices.find((v) => v.lang.toLowerCase().startsWith('es')) ||
      null;
    return cachedEsVoice;
  } catch {
    return null;
  }
}

export function speakCoachES(
  text: string,
  enabled: boolean,
  options?: { interrupt?: boolean; rate?: number }
): void {
  if (!enabled || !text.trim() || !isSpeechSupported()) return;
  try {
    const synth = window.speechSynthesis;
    if (options?.interrupt !== false) {
      synth.cancel();
    }
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'es-ES';
    utter.rate = options?.rate ?? 1.04;
    utter.pitch = 1.0;
    utter.volume = 1.0;
    const voice = pickSpanishVoice();
    if (voice) utter.voice = voice;
    synth.speak(utter);
  } catch {
    // Ignore browser autoplay / headless speech restrictions
  }
}

export function stopCoachSpeech(): void {
  if (!isSpeechSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore
  }
}
