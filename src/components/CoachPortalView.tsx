import React, { useEffect, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import {
  Activity,
  BookOpen,
  CalendarCheck,
  Dumbbell,
  Footprints,
  RefreshCw,
  Scale,
  Shield,
  Utensils,
} from 'lucide-react';
import { db } from '../lib/firebase';
import type { CoachSnapshotDoc } from '../hooks/useCoachSync';
import { formatClock, formatPace } from '../utils/trainingMath';

interface CoachPortalViewProps {
  shareCode: string;
}

export const CoachPortalView: React.FC<CoachPortalViewProps> = ({ shareCode }) => {
  const [snapshot, setSnapshot] = useState<CoachSnapshotDoc | null>(null);
  const [updatedLabel, setUpdatedLabel] = useState<string>('En directo');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!/^[a-zA-Z0-9_-]{16,64}$/.test(shareCode)) {
      setError('El enlace del preparador no tiene un código válido.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    const ref = doc(db, 'coachSnapshots', shareCode);
    const unsub = onSnapshot(
      ref,
      (snap) => {
        setLoading(false);
        if (!snap.exists()) {
          setSnapshot(null);
          setError(
            'Aún no hay datos sincronizados para este código. Pide al opositor que inicie sesión con Google en su app Plan CNP y pulse «Actualizar enlace ahora».'
          );
          return;
        }
        const data = snap.data() as CoachSnapshotDoc & {
          updatedAt?: { toDate?: () => Date };
        };
        setSnapshot(data);
        if (data.updatedAt?.toDate) {
          setUpdatedLabel(
            data.updatedAt.toDate().toLocaleString('es-ES', {
              day: '2-digit',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
            })
          );
        }
      },
      () => {
        setLoading(false);
        setError('No se pudo conectar en directo con el panel del opositor. Comprueba tu conexión.');
      }
    );

    return () => unsub();
  }, [shareCode]);

  return (
    <div className="min-h-screen bg-[#090e17] text-slate-100">
      <header className="sticky top-0 z-30 border-b border-[#223047] bg-[#090e17]/95 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/cnp-logo-badge.png"
              alt="Escudo Policía Nacional"
              className="w-10 h-10 rounded-xl object-contain bg-[#1e3464] border border-sky-400/40 p-1 shrink-0"
            />
            <div className="min-w-0">
              <div className="font-display font-bold text-base sm:text-lg text-white leading-tight truncate">
                Plan CNP · Vista Preparador
              </div>
              <div className="text-[11px] text-emerald-300 font-semibold truncate">
                Seguimiento en vivo · Solo lectura
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#111927] border border-[#223047] text-xs text-slate-300">
              <Shield className="w-3.5 h-3.5 text-sky-400" />
              Actualizado: {updatedLabel}
            </span>
            <a
              href="/"
              className="min-h-[38px] px-3 rounded-xl bg-[#111927] border border-[#223047] hover:border-sky-400/50 text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5"
            >
              App Opositor
            </a>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {loading && (
          <div className="rounded-2xl bg-[#111927] border border-[#223047] p-8 text-center space-y-2">
            <RefreshCw className="w-6 h-6 text-sky-400 animate-spin mx-auto" />
            <p className="text-sm text-slate-300">Conectando con el progreso en directo...</p>
          </div>
        )}

        {!loading && error && (
          <div className="rounded-2xl bg-[#111927] border border-amber-400/40 p-6 space-y-3">
            <h1 className="font-display text-xl font-bold text-white">
              Panel de seguimiento del Preparador
            </h1>
            <p className="text-sm text-amber-200 leading-relaxed">{error}</p>
            <p className="text-xs text-slate-400">
              Puedes añadir esta página a la pantalla de inicio de tu móvil o tablet para tenerla como app independiente del preparador.
            </p>
          </div>
        )}

        {!loading && snapshot && (
          <>
            {/* Athlete Hero */}
            <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-sky-400">
                  Opositor Policía Nacional · Escala Básica
                </p>
                <h1 className="font-display text-2xl sm:text-3xl font-bold text-white mt-0.5">
                  {snapshot.athleteName}
                </h1>
                <p className="text-xs text-slate-400 mt-1">
                  Datos sincronizados automáticamente desde la app del opositor · Última actualización: {updatedLabel}
                </p>
              </div>
              <div className="grid grid-cols-3 gap-2.5 shrink-0">
                <div className="rounded-xl bg-[#090e17] border border-[#223047] px-3 py-2 text-center">
                  <div className="text-[10px] text-slate-400">Hoy</div>
                  <div className="font-mono-num text-lg font-bold text-emerald-400">
                    {snapshot.scheduleDailyPct}%
                  </div>
                </div>
                <div className="rounded-xl bg-[#090e17] border border-[#223047] px-3 py-2 text-center">
                  <div className="text-[10px] text-slate-400">7 días</div>
                  <div className="font-mono-num text-lg font-bold text-sky-400">
                    {snapshot.scheduleWeeklyPct}%
                  </div>
                </div>
                <div className="rounded-xl bg-[#090e17] border border-[#223047] px-3 py-2 text-center">
                  <div className="text-[10px] text-slate-400">30 días</div>
                  <div className="font-mono-num text-lg font-bold text-amber-300">
                    {snapshot.scheduleMonthlyPct}%
                  </div>
                </div>
              </div>
            </section>

            {/* 4 Core KPI Pillars */}
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="rounded-2xl bg-[#111927] border border-[#223047] p-4 space-y-1">
                <div className="flex items-center gap-1.5 text-xs text-emerald-400 font-semibold">
                  <Footprints className="w-4 h-4" /> 1.000 m Proyectado
                </div>
                <div className="font-mono-num text-2xl font-bold text-white">
                  {formatClock(snapshot.projected1000mSec)}
                </div>
                <div className="text-xs text-slate-400">
                  Objetivo: &lt; {formatClock(snapshot.target1000mSec)}
                </div>
              </div>

              <div className="rounded-2xl bg-[#111927] border border-[#223047] p-4 space-y-1">
                <div className="flex items-center gap-1.5 text-xs text-sky-400 font-semibold">
                  <Dumbbell className="w-4 h-4" /> Dominadas estrictas
                </div>
                <div className="font-mono-num text-2xl font-bold text-white">
                  {snapshot.currentPullupsMax}{' '}
                  <span className="text-sm text-slate-400">/ {snapshot.targetPullups}</span>
                </div>
                <div className="text-xs text-slate-400">Máximo actual vs meta</div>
              </div>

              <div className="rounded-2xl bg-[#111927] border border-[#223047] p-4 space-y-1">
                <div className="flex items-center gap-1.5 text-xs text-amber-300 font-semibold">
                  <Scale className="w-4 h-4" /> Peso & Nutrición
                </div>
                <div className="font-mono-num text-2xl font-bold text-white">
                  {snapshot.currentWeightKg.toFixed(1)} kg
                </div>
                <div className="text-xs text-slate-400">
                  Obj {snapshot.targetWeightKg.toFixed(1)} kg · {snapshot.todayKcal}/{snapshot.targetKcal} kcal
                </div>
              </div>

              <div className="rounded-2xl bg-[#111927] border border-[#223047] p-4 space-y-1">
                <div className="flex items-center gap-1.5 text-xs text-sky-300 font-semibold">
                  <BookOpen className="w-4 h-4" /> Estudio Edupol
                </div>
                <div className="font-mono-num text-2xl font-bold text-white">
                  {snapshot.studyTestsCount > 0 ? snapshot.studyAvgScore.toFixed(2) : '—'}{' '}
                  <span className="text-sm text-amber-300">/ {snapshot.studyCutoff.toFixed(2)}</span>
                </div>
                <div className="text-xs text-slate-400">
                  {snapshot.studyTestsCount} tests · {snapshot.studyBankCount} preg.
                </div>
              </div>
            </section>

            {/* Recent Workouts + Recent Study Tests */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3">
                <div className="flex items-center gap-2 text-emerald-400">
                  <Activity className="w-4 h-4" />
                  <h2 className="font-display text-lg font-bold text-white">
                    Últimos entrenamientos ({snapshot.recentWorkouts.length})
                  </h2>
                </div>
                {snapshot.recentWorkouts.length === 0 ? (
                  <p className="text-xs text-slate-400">Aún no hay entrenamientos registrados.</p>
                ) : (
                  <div className="divide-y divide-[#223047]">
                    {snapshot.recentWorkouts.map((w, idx) => (
                      <div key={`${w.date}_${idx}`} className="py-2.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-white truncate">{w.title}</div>
                          <div className="text-xs text-slate-400">
                            {w.date} · {w.durationMin} min · RPE {w.effortRpe}/10
                          </div>
                        </div>
                        <div className="text-right font-mono-num text-xs font-bold shrink-0">
                          {w.modality === 'run' ? (
                            <span className="text-emerald-400">
                              {w.distanceKm} km · {w.avgPaceSecPerKm > 0 ? formatPace(w.avgPaceSecPerKm) : '—'}
                            </span>
                          ) : w.modality === 'strength' ? (
                            <span className="text-sky-400">{w.pullupsTotal} dom.</span>
                          ) : (
                            <span className="text-slate-300">Recup.</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3">
                <div className="flex items-center gap-2 text-sky-400">
                  <CalendarCheck className="w-4 h-4" />
                  <h2 className="font-display text-lg font-bold text-white">
                    Últimos tests y pesajes
                  </h2>
                </div>

                <div className="space-y-3">
                  <div>
                    <h3 className="text-xs font-bold text-slate-300 mb-1.5">Tests Edupol</h3>
                    {snapshot.recentTests.length === 0 ? (
                      <p className="text-xs text-slate-400">Sin tests registrados todavía.</p>
                    ) : (
                      <div className="divide-y divide-[#223047]">
                        {snapshot.recentTests.slice(0, 6).map((t, i) => (
                          <div key={`${t.date}_${i}`} className="py-2 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <div className="font-semibold text-white truncate">{t.label}</div>
                              <div className="text-slate-400">
                                {t.date} · {t.correct}/{t.total} aciertos
                              </div>
                            </div>
                            <span
                              className={`font-mono-num font-bold shrink-0 ${
                                t.score >= snapshot.studyCutoff ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {t.score.toFixed(2)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="pt-2 border-t border-[#223047]">
                    <div className="flex items-center justify-between text-xs mb-2">
                      <span className="font-bold text-slate-300 inline-flex items-center gap-1.5">
                        <Utensils className="w-3.5 h-3.5 text-amber-300" />
                        Evolución de peso (últimos registros)
                      </span>
                      <span className="text-slate-400 font-mono-num">
                        Prot hoy: {snapshot.todayProt}/{snapshot.targetProt} g
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {snapshot.recentWeights.slice(0, 8).map((w, i) => (
                        <span
                          key={`${w.date}_${i}`}
                          className="px-2.5 py-1 rounded-lg bg-[#090e17] border border-[#223047] text-xs font-mono-num text-slate-200"
                        >
                          {w.date.slice(5)}: <strong className="text-amber-300">{w.weightKg} kg</strong>
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </section>
            </div>
          </>
        )}
      </main>
    </div>
  );
};
