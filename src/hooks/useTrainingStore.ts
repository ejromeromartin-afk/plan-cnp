import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  getDriveAccessToken,
  handleFirestoreError,
  OperationType,
  signInWithGoogleWithDrive,
  signOutGoogleAndClearToken,
  subscribeDriveAccessToken,
  testFirestoreConnection,
} from '../lib/firebase';
import {
  DEFAULT_ATHLETE_PROFILE,
  RUN_PLANS,
  SEED_BODY_WEIGHTS,
  SEED_WORKOUT_LOGS,
  STRENGTH_WORKOUTS,
} from '../data/workouts';
import type {
  ActiveStrengthSession,
  AthleteProfile,
  BodyWeightEntry,
  RunDayId,
  RunWorkoutPlan,
  StrengthDayId,
  StrengthExerciseRecord,
  StrengthWorkoutPlan,
  WorkoutLog,
} from '../types/training';
import {
  deserializeRunPlanFromFirestore,
  deserializeStrengthPlanFromFirestore,
  serializeRunPlanForFirestore,
  serializeStrengthPlanForFirestore,
  type FirestoreRunPlanPayload,
  type FirestoreStrengthPlanPayload,
} from '../utils/planUtils';
import { getTodayISO, sanitizeWorkoutLogPayload } from '../utils/trainingMath';

const LOCAL_STORAGE_KEY = 'plan_cnp_training_v1';

interface LocalSnapshot {
  profile: AthleteProfile;
  logs: WorkoutLog[];
  strengthProgress: Record<string, StrengthExerciseRecord>;
  bodyWeights: BodyWeightEntry[];
  activeSessions: Record<StrengthDayId, ActiveStrengthSession>;
  strengthPlans: Record<StrengthDayId, StrengthWorkoutPlan>;
  runPlans: Record<RunDayId, RunWorkoutPlan>;
  soundEnabled: boolean;
}

function makeDefaultStrengthSession(): ActiveStrengthSession {
  return {
    stepIdx: 0,
    startedAt: null,
    completedSteps: {},
    logs: {},
    sideLogs: {},
    circuit: {},
    sensations: ['Hombro OK', 'Lumbar OK'],
    shoulderStatus: 'ok',
    lumbarStatus: 'ok',
  };
}

function loadLocalSnapshot(): LocalSnapshot {
  const defaults: LocalSnapshot = {
    profile: DEFAULT_ATHLETE_PROFILE,
    logs: SEED_WORKOUT_LOGS,
    strengthProgress: {},
    bodyWeights: SEED_BODY_WEIGHTS,
    activeSessions: {
      martes: makeDefaultStrengthSession(),
      jueves: makeDefaultStrengthSession(),
    },
    strengthPlans: {
      martes: STRENGTH_WORKOUTS.martes,
      jueves: STRENGTH_WORKOUTS.jueves,
    },
    runPlans: {
      lunes: RUN_PLANS.lunes,
      miercoles: RUN_PLANS.miercoles,
      viernes: RUN_PLANS.viernes,
    },
    soundEnabled: true,
  };

  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<LocalSnapshot>;
    return {
      profile: { ...defaults.profile, ...(parsed.profile || {}) },
      logs: Array.isArray(parsed.logs) && parsed.logs.length > 0 ? parsed.logs : defaults.logs,
      strengthProgress: parsed.strengthProgress || {},
      bodyWeights:
        Array.isArray(parsed.bodyWeights) && parsed.bodyWeights.length > 0
          ? parsed.bodyWeights
          : defaults.bodyWeights,
      activeSessions: {
        martes: { ...makeDefaultStrengthSession(), ...(parsed.activeSessions?.martes || {}) },
        jueves: { ...makeDefaultStrengthSession(), ...(parsed.activeSessions?.jueves || {}) },
      },
      strengthPlans: {
        martes:
          parsed.strengthPlans?.martes?.steps?.length
            ? parsed.strengthPlans.martes
            : STRENGTH_WORKOUTS.martes,
        jueves:
          parsed.strengthPlans?.jueves?.steps?.length
            ? parsed.strengthPlans.jueves
            : STRENGTH_WORKOUTS.jueves,
      },
      runPlans: {
        lunes: parsed.runPlans?.lunes?.title ? parsed.runPlans.lunes : RUN_PLANS.lunes,
        miercoles: parsed.runPlans?.miercoles?.title
          ? parsed.runPlans.miercoles
          : RUN_PLANS.miercoles,
        viernes: parsed.runPlans?.viernes?.title ? parsed.runPlans.viernes : RUN_PLANS.viernes,
      },
      soundEnabled: typeof parsed.soundEnabled === 'boolean' ? parsed.soundEnabled : true,
    };
  } catch {
    return defaults;
  }
}

export function useTrainingStore() {
  const [local] = useState<LocalSnapshot>(() => loadLocalSnapshot());

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(() =>
    getDriveAccessToken()
  );
  const [syncStatus, setSyncStatus] = useState<'local' | 'syncing' | 'synced' | 'error'>('local');
  const [syncError, setSyncError] = useState<string | null>(null);

  const [profile, setProfile] = useState<AthleteProfile>(local.profile);
  const [logs, setLogs] = useState<WorkoutLog[]>(local.logs);
  const [strengthProgress, setStrengthProgress] = useState<Record<string, StrengthExerciseRecord>>(
    local.strengthProgress
  );
  const [bodyWeights, setBodyWeights] = useState<BodyWeightEntry[]>(local.bodyWeights);
  const [activeSessions, setActiveSessions] = useState<
    Record<StrengthDayId, ActiveStrengthSession>
  >(local.activeSessions);
  const [strengthPlans, setStrengthPlans] = useState<Record<StrengthDayId, StrengthWorkoutPlan>>(
    local.strengthPlans
  );
  const [runPlans, setRunPlans] = useState<Record<RunDayId, RunWorkoutPlan>>(local.runPlans);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(local.soundEnabled);

  const seededRef = useRef<string | null>(null);

  // Persist local mirror on any state update
  useEffect(() => {
    try {
      const snapshot: LocalSnapshot = {
        profile,
        logs,
        strengthProgress,
        bodyWeights,
        activeSessions,
        strengthPlans,
        runPlans,
        soundEnabled,
      };
      window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // Ignore storage quota / private mode restrictions
    }
  }, [profile, logs, strengthProgress, bodyWeights, activeSessions, strengthPlans, runPlans, soundEnabled]);

  // Startup Firestore connectivity validation + Auth & Drive token listener
  useEffect(() => {
    void testFirestoreConnection();
    const unsubToken = subscribeDriveAccessToken((tok) => setDriveAccessToken(tok));
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
      if (!u) {
        setSyncStatus('local');
      }
    });
    return () => {
      unsub();
      unsubToken();
    };
  }, []);

  // Seed initial CNP data on first cloud sign-in if user has no cloud logs yet
  const ensureInitialCloudSeed = useCallback(async (u: User) => {
    if (seededRef.current === u.uid) return;
    seededRef.current = u.uid;

    const logsPath = `users/${u.uid}/workoutLogs`;
    try {
      const existingSnap = await getDocs(
        query(collection(db, logsPath), where('userId', '==', u.uid))
      );
      if (existingSnap.empty) {
        const batch = writeBatch(db);

        const profileRef = doc(db, `users/${u.uid}/profile`, 'athlete');
        batch.set(profileRef, {
          userId: u.uid,
          displayName: (u.displayName || DEFAULT_ATHLETE_PROFILE.displayName).slice(0, 80),
          target1000mSec: DEFAULT_ATHLETE_PROFILE.target1000mSec,
          targetPullups: DEFAULT_ATHLETE_PROFILE.targetPullups,
          currentPullupsMax: DEFAULT_ATHLETE_PROFILE.currentPullupsMax,
          currentWeightKg: DEFAULT_ATHLETE_PROFILE.currentWeightKg,
          targetWeightKg: DEFAULT_ATHLETE_PROFILE.targetWeightKg,
          targetKcal: DEFAULT_ATHLETE_PROFILE.targetKcal,
          targetProteinG: DEFAULT_ATHLETE_PROFILE.targetProteinG,
          updatedAt: serverTimestamp(),
        });

        for (const seed of SEED_WORKOUT_LOGS) {
          const clean = sanitizeWorkoutLogPayload({ ...seed, userId: u.uid });
          const ref = doc(db, logsPath, seed.id);
          batch.set(ref, {
            ...clean,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        for (const bw of SEED_BODY_WEIGHTS) {
          const bwRef = doc(db, `users/${u.uid}/bodyWeights`, bw.id);
          batch.set(bwRef, {
            userId: u.uid,
            date: bw.date,
            weightKg: bw.weightKg,
            note: bw.note.slice(0, 200),
            createdAt: serverTimestamp(),
          });
        }

        await batch.commit();
      }
    } catch (error) {
      setSyncStatus('error');
      setSyncError('No se pudo inicializar el respaldo en la nube.');
      handleFirestoreError(error, OperationType.WRITE, logsPath);
    }
  }, []);

  // Real-time Firestore listeners when signed in
  useEffect(() => {
    if (!authReady || !user) return;

    setSyncStatus('syncing');
    setSyncError(null);
    void ensureInitialCloudSeed(user);

    const profilePath = `users/${user.uid}/profile/athlete`;
    const logsPath = `users/${user.uid}/workoutLogs`;
    const strengthPath = `users/${user.uid}/strengthProgress`;
    const weightsPath = `users/${user.uid}/bodyWeights`;

    const unsubProfile = onSnapshot(
      doc(db, `users/${user.uid}/profile`, 'athlete'),
      (snap) => {
        if (snap.exists()) {
          setProfile(snap.data() as AthleteProfile);
        }
        setSyncStatus('synced');
      },
      (error) => {
        setSyncStatus('error');
        handleFirestoreError(error, OperationType.GET, profilePath);
      }
    );

    const unsubLogs = onSnapshot(
      query(collection(db, logsPath), where('userId', '==', user.uid)),
      (snap) => {
        const next: WorkoutLog[] = snap.docs
          .map((d) => ({
            ...(d.data() as Omit<WorkoutLog, 'id'>),
            id: d.id,
          }))
          .sort((a, b) => b.date.localeCompare(a.date));
        if (next.length > 0) {
          setLogs(next);
        }
        setSyncStatus('synced');
      },
      (error) => {
        setSyncStatus('error');
        handleFirestoreError(error, OperationType.LIST, logsPath);
      }
    );

    const unsubStrength = onSnapshot(
      query(collection(db, strengthPath), where('userId', '==', user.uid)),
      (snap) => {
        const map: Record<string, StrengthExerciseRecord> = {};
        snap.docs.forEach((d) => {
          map[d.id] = d.data() as StrengthExerciseRecord;
        });
        setStrengthProgress(map);
      },
      (error) => {
        setSyncStatus('error');
        handleFirestoreError(error, OperationType.LIST, strengthPath);
      }
    );

    const unsubWeights = onSnapshot(
      query(collection(db, weightsPath), where('userId', '==', user.uid)),
      (snap) => {
        const list: BodyWeightEntry[] = snap.docs
          .map((d) => ({
            ...(d.data() as Omit<BodyWeightEntry, 'id'>),
            id: d.id,
          }))
          .sort((a, b) => b.date.localeCompare(a.date));
        if (list.length > 0) {
          setBodyWeights(list);
        }
      },
      (error) => {
        setSyncStatus('error');
        handleFirestoreError(error, OperationType.LIST, weightsPath);
      }
    );

    const strengthPlansPath = `users/${user.uid}/strengthPlans`;
    const unsubStrengthPlans = onSnapshot(
      query(collection(db, strengthPlansPath), where('userId', '==', user.uid)),
      (snap) => {
        const nextPlans: Record<StrengthDayId, StrengthWorkoutPlan> = {
          martes: STRENGTH_WORKOUTS.martes,
          jueves: STRENGTH_WORKOUTS.jueves,
        };
        snap.docs.forEach((d) => {
          const dayId = d.id as StrengthDayId;
          if (dayId === 'martes' || dayId === 'jueves') {
            nextPlans[dayId] = deserializeStrengthPlanFromFirestore(
              d.data() as Partial<FirestoreStrengthPlanPayload>,
              STRENGTH_WORKOUTS[dayId]
            );
          }
        });
        setStrengthPlans(nextPlans);
      },
      (error) => {
        setSyncStatus('error');
        handleFirestoreError(error, OperationType.LIST, strengthPlansPath);
      }
    );

    const runPlansPath = `users/${user.uid}/runPlans`;
    const unsubRunPlans = onSnapshot(
      query(collection(db, runPlansPath), where('userId', '==', user.uid)),
      (snap) => {
        const nextRunPlans: Record<RunDayId, RunWorkoutPlan> = {
          lunes: RUN_PLANS.lunes,
          miercoles: RUN_PLANS.miercoles,
          viernes: RUN_PLANS.viernes,
        };
        snap.docs.forEach((d) => {
          const dayId = d.id as RunDayId;
          if (dayId === 'lunes' || dayId === 'miercoles' || dayId === 'viernes') {
            nextRunPlans[dayId] = deserializeRunPlanFromFirestore(
              d.data() as Partial<FirestoreRunPlanPayload>,
              RUN_PLANS[dayId]
            );
          }
        });
        setRunPlans(nextRunPlans);
      },
      (error) => {
        setSyncStatus('error');
        handleFirestoreError(error, OperationType.LIST, runPlansPath);
      }
    );

    return () => {
      unsubProfile();
      unsubLogs();
      unsubStrength();
      unsubWeights();
      unsubStrengthPlans();
      unsubRunPlans();
    };
  }, [authReady, user, ensureInitialCloudSeed]);

  const signInWithGoogle = useCallback(async (forceDriveConsent = false) => {
    setAuthLoading(true);
    setSyncError(null);
    try {
      const res = await signInWithGoogleWithDrive(forceDriveConsent);
      setDriveAccessToken(res.accessToken);
      return res.accessToken;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al iniciar sesión con Google.';
      setSyncError(msg);
      return null;
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    await signOutGoogleAndClearToken();
    setDriveAccessToken(null);
    seededRef.current = null;
    setSyncStatus('local');
  }, []);

  const addWorkoutLog = useCallback(
    async (raw: Omit<WorkoutLog, 'id' | 'userId' | 'createdAt' | 'updatedAt'>): Promise<WorkoutLog> => {
      const id = `wl_${Date.now()}`;
      const uid = user?.uid || 'local';
      const clean = sanitizeWorkoutLogPayload({ ...raw, userId: uid });
      const newLog: WorkoutLog = { ...clean, id };

      // Optimistic local state update
      setLogs((prev) =>
        [newLog, ...prev].sort((a, b) => b.date.localeCompare(a.date))
      );

      if (user) {
        const path = `users/${user.uid}/workoutLogs`;
        try {
          await setDoc(doc(db, path, id), {
            ...clean,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, `${path}/${id}`);
        }
      }

      return newLog;
    },
    [user]
  );

  const deleteWorkoutLog = useCallback(
    async (logId: string) => {
      setLogs((prev) => prev.filter((item) => item.id !== logId));
      if (user) {
        const path = `users/${user.uid}/workoutLogs/${logId}`;
        try {
          await deleteDoc(doc(db, `users/${user.uid}/workoutLogs`, logId));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, path);
        }
      }
    },
    [user]
  );

  const saveStrengthProgressBatch = useCallback(
    async (updates: Array<{ exerciseId: string; lastWeightKg: number; lastReps: number }>) => {
      if (updates.length === 0) return;
      const uid = user?.uid || 'local';

      const mergedRecords: StrengthExerciseRecord[] = updates.map((u) => {
        const existing = strengthProgress[u.exerciseId];
        return {
          userId: uid,
          exerciseId: u.exerciseId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64),
          lastWeightKg: Math.max(0, Math.min(500, u.lastWeightKg)),
          lastReps: Math.max(0, Math.min(200, Math.round(u.lastReps))),
          bestWeightKg: Math.max(existing?.bestWeightKg || 0, Math.min(500, u.lastWeightKg)),
          bestReps: Math.max(existing?.bestReps || 0, Math.min(200, Math.round(u.lastReps))),
        };
      });

      setStrengthProgress((prev) => {
        const next = { ...prev };
        mergedRecords.forEach((rec) => {
          next[rec.exerciseId] = rec;
        });
        return next;
      });

      if (user) {
        const path = `users/${user.uid}/strengthProgress`;
        try {
          const batch = writeBatch(db);
          for (const rec of mergedRecords) {
            batch.set(doc(db, path, rec.exerciseId), {
              ...rec,
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, path);
        }
      }
    },
    [strengthProgress, user]
  );

  const updateProfileGoals = useCallback(
    async (partial: Partial<Omit<AthleteProfile, 'userId' | 'updatedAt'>>) => {
      const uid = user?.uid || 'local';
      const next: AthleteProfile = {
        userId: uid,
        displayName: String(partial.displayName ?? profile.displayName).trim().slice(0, 80) || 'Eduardo Romero',
        target1000mSec: Math.max(120, Math.min(600, Math.round(partial.target1000mSec ?? profile.target1000mSec))),
        targetPullups: Math.max(1, Math.min(100, Math.round(partial.targetPullups ?? profile.targetPullups))),
        currentPullupsMax: Math.max(0, Math.min(100, Math.round(partial.currentPullupsMax ?? profile.currentPullupsMax))),
        currentWeightKg: Math.max(35, Math.min(200, Number((partial.currentWeightKg ?? profile.currentWeightKg).toFixed(1)))),
        targetWeightKg: Math.max(35, Math.min(200, Number((partial.targetWeightKg ?? profile.targetWeightKg).toFixed(1)))),
        targetKcal: Math.max(1000, Math.min(6000, Math.round(partial.targetKcal ?? profile.targetKcal))),
        targetProteinG: Math.max(40, Math.min(400, Math.round(partial.targetProteinG ?? profile.targetProteinG))),
      };

      setProfile(next);

      if (user) {
        const path = `users/${user.uid}/profile/athlete`;
        try {
          await setDoc(doc(db, `users/${user.uid}/profile`, 'athlete'), {
            userId: next.userId,
            displayName: next.displayName,
            target1000mSec: next.target1000mSec,
            targetPullups: next.targetPullups,
            currentPullupsMax: next.currentPullupsMax,
            currentWeightKg: next.currentWeightKg,
            targetWeightKg: next.targetWeightKg,
            targetKcal: next.targetKcal,
            targetProteinG: next.targetProteinG,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, path);
        }
      }
    },
    [profile, user]
  );

  const addBodyWeight = useCallback(
    async (weightKg: number, dateStr?: string, note = '') => {
      const safeDate = dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : getTodayISO();
      const safeWeight = Math.max(35, Math.min(200, Number(weightKg.toFixed(1))));
      const safeNote = note.trim().slice(0, 200);
      const id = `bw_${Date.now()}`;
      const uid = user?.uid || 'local';

      const entry: BodyWeightEntry = {
        id,
        userId: uid,
        date: safeDate,
        weightKg: safeWeight,
        note: safeNote,
      };

      setBodyWeights((prev) =>
        [entry, ...prev].sort((a, b) => b.date.localeCompare(a.date))
      );

      await updateProfileGoals({ currentWeightKg: safeWeight });

      if (user) {
        const path = `users/${user.uid}/bodyWeights`;
        try {
          await setDoc(doc(db, path, id), {
            userId: uid,
            date: safeDate,
            weightKg: safeWeight,
            note: safeNote,
            createdAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, `${path}/${id}`);
        }
      }
    },
    [updateProfileGoals, user]
  );

  const deleteBodyWeight = useCallback(
    async (entryId: string) => {
      setBodyWeights((prev) => prev.filter((item) => item.id !== entryId));
      if (user) {
        const path = `users/${user.uid}/bodyWeights/${entryId}`;
        try {
          await deleteDoc(doc(db, `users/${user.uid}/bodyWeights`, entryId));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, path);
        }
      }
    },
    [user]
  );

  const updateActiveStrengthSession = useCallback(
    (dayId: StrengthDayId, updater: (prev: ActiveStrengthSession) => ActiveStrengthSession) => {
      setActiveSessions((prev) => ({
        ...prev,
        [dayId]: updater(prev[dayId]),
      }));
    },
    []
  );

  const resetActiveStrengthSession = useCallback((dayId: StrengthDayId) => {
    setActiveSessions((prev) => ({
      ...prev,
      [dayId]: makeDefaultStrengthSession(),
    }));
  }, []);

  const saveStrengthPlan = useCallback(
    async (dayId: StrengthDayId, plan: StrengthWorkoutPlan) => {
      const uid = user?.uid || 'local';
      const serialized = serializeStrengthPlanForFirestore(plan, uid);
      const cleanPlan = deserializeStrengthPlanFromFirestore(serialized, STRENGTH_WORKOUTS[dayId]);

      setStrengthPlans((prev) => ({ ...prev, [dayId]: cleanPlan }));
      setActiveSessions((prev) => ({
        ...prev,
        [dayId]: {
          ...prev[dayId],
          stepIdx: Math.min(prev[dayId].stepIdx, Math.max(0, cleanPlan.steps.length - 1)),
        },
      }));

      if (user) {
        const path = `users/${user.uid}/strengthPlans/${dayId}`;
        try {
          await setDoc(doc(db, `users/${user.uid}/strengthPlans`, dayId), {
            ...serialized,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, path);
        }
      }
    },
    [user]
  );

  const resetStrengthPlan = useCallback(
    async (dayId: StrengthDayId) => {
      setStrengthPlans((prev) => ({ ...prev, [dayId]: STRENGTH_WORKOUTS[dayId] }));
      setActiveSessions((prev) => ({
        ...prev,
        [dayId]: {
          ...prev[dayId],
          stepIdx: Math.min(prev[dayId].stepIdx, STRENGTH_WORKOUTS[dayId].steps.length - 1),
        },
      }));
      if (user) {
        const path = `users/${user.uid}/strengthPlans/${dayId}`;
        try {
          await deleteDoc(doc(db, `users/${user.uid}/strengthPlans`, dayId));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, path);
        }
      }
    },
    [user]
  );

  const saveRunPlan = useCallback(
    async (dayId: RunDayId, plan: RunWorkoutPlan) => {
      const uid = user?.uid || 'local';
      const serialized = serializeRunPlanForFirestore(plan, uid);
      const cleanPlan = deserializeRunPlanFromFirestore(serialized, RUN_PLANS[dayId]);

      setRunPlans((prev) => ({ ...prev, [dayId]: cleanPlan }));

      if (user) {
        const path = `users/${user.uid}/runPlans/${dayId}`;
        try {
          await setDoc(doc(db, `users/${user.uid}/runPlans`, dayId), {
            ...serialized,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, path);
        }
      }
    },
    [user]
  );

  const resetRunPlan = useCallback(
    async (dayId: RunDayId) => {
      setRunPlans((prev) => ({ ...prev, [dayId]: RUN_PLANS[dayId] }));
      if (user) {
        const path = `users/${user.uid}/runPlans/${dayId}`;
        try {
          await deleteDoc(doc(db, `users/${user.uid}/runPlans`, dayId));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, path);
        }
      }
    },
    [user]
  );

  return {
    user,
    authReady,
    authLoading,
    driveAccessToken,
    syncStatus,
    syncError,
    signInWithGoogle,
    signOutUser,
    profile,
    logs,
    strengthProgress,
    bodyWeights,
    activeSessions,
    strengthPlans,
    runPlans,
    soundEnabled,
    setSoundEnabled,
    addWorkoutLog,
    deleteWorkoutLog,
    saveStrengthProgressBatch,
    updateProfileGoals,
    addBodyWeight,
    deleteBodyWeight,
    updateActiveStrengthSession,
    resetActiveStrengthSession,
    saveStrengthPlan,
    resetStrengthPlan,
    saveRunPlan,
    resetRunPlan,
  };
}
