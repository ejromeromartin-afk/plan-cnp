import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  clearFirestoreSyncError,
  db,
  formatFirebaseAuthError,
  getDriveAccessToken,
  isFirestoreQuotaPaused,
  OperationType,
  raceWithFirestoreQuotaPause,
  reportFirestoreError,
  signInWithGoogleWithDrive,
  signOutGoogleAndClearToken,
  subscribeDriveAccessToken,
  testFirestoreConnection,
} from '../lib/firebase';
import {
  mergeRemoteBodyWeights,
  mergeRemoteWorkoutLogs,
} from '../utils/cloudSyncPolicy';
import { applyWorkoutDateChange } from '../utils/workoutDateUtils';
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
  DayKey,
  RunDayId,
  RunWorkoutPlan,
  StrengthDayId,
  StrengthExerciseRecord,
  StrengthWorkoutPlan,
  WeeklyTrainingDayPlan,
  WeeklyTrainingPlan,
  WorkoutLog,
} from '../types/training';
import {
  deserializeRunPlanFromFirestore,
  deserializeStrengthPlanFromFirestore,
  migrateLegacyDefaultRunPlans,
  serializeRunPlanForFirestore,
  serializeStrengthPlanForFirestore,
  type FirestoreRunPlanPayload,
  type FirestoreStrengthPlanPayload,
} from '../utils/planUtils';
import {
  buildDefaultWeeklyTrainingPlan,
  DAY_KEYS_ORDER,
  deserializeWeeklyTrainingPlanFromFirestore,
  normalizeParsedWeeklyTrainingPlan,
  normalizeWeeklyTrainingDay,
  serializeWeeklyTrainingPlanForFirestore,
} from '../utils/weeklyTrainingPlan';
import { getTodayISO, sanitizeWorkoutLogPayload } from '../utils/trainingMath';

const LOCAL_STORAGE_KEY = 'plan_cnp_training_v1';
const PENDING_LOGS_KEY = 'plan_cnp_training_pending_logs_v1';
const PENDING_WEIGHTS_KEY = 'plan_cnp_training_pending_weights_v1';

function loadPendingIds(key: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((x): x is string => typeof x === 'string' && x.length > 0))
      : new Set();
  } catch {
    return new Set();
  }
}

function savePendingIds(key: string, ids: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(Array.from(ids).slice(0, 500)));
  } catch {
    // Ignore storage quota
  }
}

interface LocalSnapshot {
  profile: AthleteProfile;
  logs: WorkoutLog[];
  strengthProgress: Record<string, StrengthExerciseRecord>;
  bodyWeights: BodyWeightEntry[];
  activeSessions: Record<DayKey, ActiveStrengthSession>;
  strengthPlans: Record<StrengthDayId, StrengthWorkoutPlan>;
  runPlans: Record<RunDayId, RunWorkoutPlan>;
  weeklyTrainingPlan: WeeklyTrainingPlan;
  weeklyTrainingPlanSource: string;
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

function makeDefaultActiveSessions(
  raw?: Partial<Record<DayKey, Partial<ActiveStrengthSession>>>
): Record<DayKey, ActiveStrengthSession> {
  const map = {} as Record<DayKey, ActiveStrengthSession>;
  for (const dk of DAY_KEYS_ORDER) {
    map[dk] = { ...makeDefaultStrengthSession(), ...(raw?.[dk] || {}) };
  }
  return map;
}

function loadLocalSnapshot(): LocalSnapshot {
  const defaultStrengthPlans: Record<StrengthDayId, StrengthWorkoutPlan> = {
    martes: STRENGTH_WORKOUTS.martes,
    jueves: STRENGTH_WORKOUTS.jueves,
  };
  const defaultRunPlans: Record<RunDayId, RunWorkoutPlan> = {
    lunes: RUN_PLANS.lunes,
    miercoles: RUN_PLANS.miercoles,
    viernes: RUN_PLANS.viernes,
  };
  const defaults: LocalSnapshot = {
    profile: DEFAULT_ATHLETE_PROFILE,
    logs: SEED_WORKOUT_LOGS,
    strengthProgress: {},
    bodyWeights: SEED_BODY_WEIGHTS,
    activeSessions: makeDefaultActiveSessions(),
    strengthPlans: defaultStrengthPlans,
    runPlans: defaultRunPlans,
    weeklyTrainingPlan: buildDefaultWeeklyTrainingPlan(defaultRunPlans, defaultStrengthPlans),
    weeklyTrainingPlanSource: '',
    soundEnabled: true,
  };

  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<LocalSnapshot>;
    const loadedStrengthPlans: Record<StrengthDayId, StrengthWorkoutPlan> = {
      martes:
        parsed.strengthPlans?.martes?.steps?.length
          ? parsed.strengthPlans.martes
          : STRENGTH_WORKOUTS.martes,
      jueves:
        parsed.strengthPlans?.jueves?.steps?.length
          ? parsed.strengthPlans.jueves
          : STRENGTH_WORKOUTS.jueves,
    };
    const loadedRunPlans = migrateLegacyDefaultRunPlans(parsed.runPlans, RUN_PLANS);
    const loadedWeeklyPlan = parsed.weeklyTrainingPlan
      ? normalizeParsedWeeklyTrainingPlan(parsed.weeklyTrainingPlan).plan
      : buildDefaultWeeklyTrainingPlan(loadedRunPlans, loadedStrengthPlans);

    return {
      profile: { ...defaults.profile, ...(parsed.profile || {}) },
      logs: Array.isArray(parsed.logs) && parsed.logs.length > 0 ? parsed.logs : defaults.logs,
      strengthProgress: parsed.strengthProgress || {},
      bodyWeights:
        Array.isArray(parsed.bodyWeights) && parsed.bodyWeights.length > 0
          ? parsed.bodyWeights
          : defaults.bodyWeights,
      activeSessions: makeDefaultActiveSessions(parsed.activeSessions),
      strengthPlans: loadedStrengthPlans,
      runPlans: loadedRunPlans,
      weeklyTrainingPlan: loadedWeeklyPlan,
      weeklyTrainingPlanSource:
        typeof parsed.weeklyTrainingPlanSource === 'string' ? parsed.weeklyTrainingPlanSource : '',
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
  const [activeSessions, setActiveSessions] = useState<Record<DayKey, ActiveStrengthSession>>(
    local.activeSessions
  );
  const [strengthPlans, setStrengthPlans] = useState<Record<StrengthDayId, StrengthWorkoutPlan>>(
    local.strengthPlans
  );
  const [runPlans, setRunPlans] = useState<Record<RunDayId, RunWorkoutPlan>>(local.runPlans);
  const [weeklyTrainingPlan, setWeeklyTrainingPlan] = useState<WeeklyTrainingPlan>(
    local.weeklyTrainingPlan
  );
  const [weeklyTrainingPlanSource, setWeeklyTrainingPlanSource] = useState<string>(
    local.weeklyTrainingPlanSource
  );
  const [soundEnabled, setSoundEnabled] = useState<boolean>(local.soundEnabled);

  const seededRef = useRef<string | null>(null);
  const logsRef = useRef(logs);
  logsRef.current = logs;
  const bodyWeightsRef = useRef(bodyWeights);
  bodyWeightsRef.current = bodyWeights;
  const weeklyTrainingPlanRef = useRef(weeklyTrainingPlan);
  weeklyTrainingPlanRef.current = weeklyTrainingPlan;
  const weeklyTrainingPlanSourceRef = useRef(weeklyTrainingPlanSource);
  weeklyTrainingPlanSourceRef.current = weeklyTrainingPlanSource;
  const pendingLogIdsRef = useRef<Set<string>>(loadPendingIds(PENDING_LOGS_KEY));
  const pendingWeightIdsRef = useRef<Set<string>>(loadPendingIds(PENDING_WEIGHTS_KEY));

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
        weeklyTrainingPlan,
        weeklyTrainingPlanSource,
        soundEnabled,
      };
      window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // Ignore storage quota / private mode restrictions
    }
  }, [
    profile,
    logs,
    strengthProgress,
    bodyWeights,
    activeSessions,
    strengthPlans,
    runPlans,
    weeklyTrainingPlan,
    weeklyTrainingPlanSource,
    soundEnabled,
  ]);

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
    if (seededRef.current === u.uid || isFirestoreQuotaPaused()) return;
    const SEED_SENTINEL_KEY = 'plan_cnp_cloud_seeded_uid_v1';
    try {
      if (window.localStorage.getItem(SEED_SENTINEL_KEY) === u.uid) {
        seededRef.current = u.uid;
        return;
      }
    } catch {
      // Ignore storage access errors
    }
    seededRef.current = u.uid;

    const logsPath = `users/${u.uid}/workoutLogs`;
    try {
      const existingSnap = await getDocs(
        query(collection(db, logsPath), where('userId', '==', u.uid), limit(1))
      );
      if (existingSnap.empty && !existingSnap.metadata.fromCache && !isFirestoreQuotaPaused()) {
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

        await raceWithFirestoreQuotaPause(batch.commit());
      }
      if (!existingSnap.metadata.fromCache) {
        try {
          window.localStorage.setItem(SEED_SENTINEL_KEY, u.uid);
        } catch {
          // Ignore storage quota errors
        }
      }
    } catch (error) {
      const alert = reportFirestoreError(error, OperationType.WRITE, logsPath);
      setSyncStatus('error');
      setSyncError(alert.message);
    }
  }, []);

  const uploadPendingLogs = useCallback(
    async (
      uid: string,
      toUpload: WorkoutLog[],
      toUpdate: WorkoutLog[] = []
    ): Promise<boolean> => {
      if (toUpload.length === 0 && toUpdate.length === 0) return true;
      if (isFirestoreQuotaPaused()) return false;
      const logsPath = `users/${uid}/workoutLogs`;
      try {
        const batch = writeBatch(db);
        for (const item of toUpload) {
          const clean = sanitizeWorkoutLogPayload({ ...item, userId: uid });
          batch.set(doc(db, logsPath, item.id), {
            ...clean,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        for (const item of toUpdate) {
          batch.update(doc(db, logsPath, item.id), {
            date: item.date,
            dayKey: item.dayKey,
            updatedAt: serverTimestamp(),
          });
        }
        await raceWithFirestoreQuotaPause(batch.commit());
        [...toUpload, ...toUpdate].forEach((item) => pendingLogIdsRef.current.delete(item.id));
        savePendingIds(PENDING_LOGS_KEY, pendingLogIdsRef.current);
        clearFirestoreSyncError();
        return true;
      } catch (error) {
        const alert = reportFirestoreError(error, OperationType.WRITE, logsPath);
        setSyncStatus('error');
        setSyncError(alert.message);
        return false;
      }
    },
    []
  );

  const uploadPendingWeights = useCallback(
    async (uid: string, toUpload: BodyWeightEntry[]): Promise<boolean> => {
      if (toUpload.length === 0) return true;
      if (isFirestoreQuotaPaused()) return false;
      const weightsPath = `users/${uid}/bodyWeights`;
      try {
        const batch = writeBatch(db);
        for (const item of toUpload) {
          batch.set(doc(db, weightsPath, item.id), {
            userId: uid,
            date: item.date,
            weightKg: Math.max(35, Math.min(200, Number(item.weightKg.toFixed(1)))),
            note: String(item.note || '').trim().slice(0, 200),
            createdAt: serverTimestamp(),
          });
        }
        await raceWithFirestoreQuotaPause(batch.commit());
        toUpload.forEach((item) => pendingWeightIdsRef.current.delete(item.id));
        savePendingIds(PENDING_WEIGHTS_KEY, pendingWeightIdsRef.current);
        clearFirestoreSyncError();
        return true;
      } catch (error) {
        const alert = reportFirestoreError(error, OperationType.WRITE, weightsPath);
        setSyncStatus('error');
        setSyncError(alert.message);
        return false;
      }
    },
    []
  );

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
        if (snap.metadata.hasPendingWrites) return;
        if (snap.exists()) {
          setProfile(snap.data() as AthleteProfile);
        }
        setSyncStatus('synced');
      },
      (error) => {
        const alert = reportFirestoreError(error, OperationType.GET, profilePath);
        setSyncStatus('error');
        setSyncError(alert.message);
      }
    );

    const unsubLogs = onSnapshot(
      query(collection(db, logsPath), where('userId', '==', user.uid), limit(120)),
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        const remoteLogs: WorkoutLog[] = snap.docs
          .map((d) => ({
            ...(d.data() as Omit<WorkoutLog, 'id'>),
            id: d.id,
          }))
          .sort((a, b) => b.date.localeCompare(a.date));

        if (!snap.metadata.fromCache || remoteLogs.length > 0) {
          const { merged, confirmedUploadedIds } = mergeRemoteWorkoutLogs({
            remoteLogs,
            localLogs: logsRef.current,
            pendingUploadIds: pendingLogIdsRef.current,
          });
          if (confirmedUploadedIds.length > 0) {
            confirmedUploadedIds.forEach((id) => pendingLogIdsRef.current.delete(id));
            savePendingIds(PENDING_LOGS_KEY, pendingLogIdsRef.current);
          }
          logsRef.current = merged;
          setLogs(merged);
        }
        setSyncStatus('synced');
      },
      (error) => {
        const alert = reportFirestoreError(error, OperationType.LIST, logsPath);
        setSyncStatus('error');
        setSyncError(alert.message);
      }
    );

    const unsubStrength = onSnapshot(
      query(collection(db, strengthPath), where('userId', '==', user.uid), limit(80)),
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        if (snap.metadata.fromCache && snap.empty) return;
        const map: Record<string, StrengthExerciseRecord> = {};
        snap.docs.forEach((d) => {
          map[d.id] = d.data() as StrengthExerciseRecord;
        });
        setStrengthProgress(map);
      },
      (error) => {
        const alert = reportFirestoreError(error, OperationType.LIST, strengthPath);
        setSyncStatus('error');
        setSyncError(alert.message);
      }
    );

    const unsubWeights = onSnapshot(
      query(collection(db, weightsPath), where('userId', '==', user.uid), limit(120)),
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        const remoteWeights: BodyWeightEntry[] = snap.docs
          .map((d) => ({
            ...(d.data() as Omit<BodyWeightEntry, 'id'>),
            id: d.id,
          }))
          .sort((a, b) => b.date.localeCompare(a.date));

        if (!snap.metadata.fromCache || remoteWeights.length > 0) {
          const { merged, confirmedUploadedIds } = mergeRemoteBodyWeights({
            remoteWeights,
            localWeights: bodyWeightsRef.current,
            pendingUploadIds: pendingWeightIdsRef.current,
          });
          if (confirmedUploadedIds.length > 0) {
            confirmedUploadedIds.forEach((id) => pendingWeightIdsRef.current.delete(id));
            savePendingIds(PENDING_WEIGHTS_KEY, pendingWeightIdsRef.current);
          }
          bodyWeightsRef.current = merged;
          setBodyWeights(merged);
        }
      },
      (error) => {
        const alert = reportFirestoreError(error, OperationType.LIST, weightsPath);
        setSyncStatus('error');
        setSyncError(alert.message);
      }
    );

    const strengthPlansPath = `users/${user.uid}/strengthPlans`;
    const unsubStrengthPlans = onSnapshot(
      query(collection(db, strengthPlansPath), where('userId', '==', user.uid), limit(10)),
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        if (snap.metadata.fromCache && snap.empty) return;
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
        const alert = reportFirestoreError(error, OperationType.LIST, strengthPlansPath);
        setSyncStatus('error');
        setSyncError(alert.message);
      }
    );

    const runPlansPath = `users/${user.uid}/runPlans`;
    const unsubRunPlans = onSnapshot(
      query(collection(db, runPlansPath), where('userId', '==', user.uid), limit(10)),
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        if (snap.metadata.fromCache && snap.empty) return;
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
        const alert = reportFirestoreError(error, OperationType.LIST, runPlansPath);
        setSyncStatus('error');
        setSyncError(alert.message);
      }
    );

    const weeklyTrainingPlanPath = `users/${user.uid}/weeklyTrainingPlan/current`;
    const unsubWeeklyTrainingPlan = onSnapshot(
      doc(db, `users/${user.uid}/weeklyTrainingPlan`, 'current'),
      (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        if (snap.exists()) {
          const decoded = deserializeWeeklyTrainingPlanFromFirestore(snap.data());
          if (decoded) {
            weeklyTrainingPlanRef.current = decoded.days;
            weeklyTrainingPlanSourceRef.current = decoded.sourceLabel;
            setWeeklyTrainingPlan(decoded.days);
            setWeeklyTrainingPlanSource(decoded.sourceLabel);
          }
        }
      },
      (error) => {
        const alert = reportFirestoreError(error, OperationType.GET, weeklyTrainingPlanPath);
        setSyncStatus('error');
        setSyncError(alert.message);
      }
    );

    return () => {
      unsubProfile();
      unsubLogs();
      unsubStrength();
      unsubWeights();
      unsubStrengthPlans();
      unsubRunPlans();
      unsubWeeklyTrainingPlan();
    };
  }, [authReady, user]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Forces a true Cloud Firestore server pull (`getDocFromServer` + `getDocsFromServer`)
   * for profile, workoutLogs, strengthProgress, bodyWeights, strengthPlans, runPlans,
   * and weeklyTrainingPlan, flushing only genuinely pending local logs/weights created offline.
   */
  const syncTrainingWithCloud = useCallback(async (): Promise<{
    ok: boolean;
    errorMessage?: string;
  }> => {
    if (!user) return { ok: false, errorMessage: 'Sin sesión de Google activa.' };
    if (isFirestoreQuotaPaused()) {
      return {
        ok: false,
        errorMessage:
          'Cuota diaria gratuita de Firebase Firestore alcanzada. Tus entrenamientos siguen guardados en este dispositivo.',
      };
    }
    const profilePath = `users/${user.uid}/profile/athlete`;
    const logsPath = `users/${user.uid}/workoutLogs`;
    const strengthPath = `users/${user.uid}/strengthProgress`;
    const weightsPath = `users/${user.uid}/bodyWeights`;
    const strengthPlansPath = `users/${user.uid}/strengthPlans`;
    const runPlansPath = `users/${user.uid}/runPlans`;

    setSyncStatus('syncing');
    try {
      const [profileSnap, logsSnap, strengthSnap, weightsSnap, spSnap, rpSnap, weeklyPlanSnap] =
        await Promise.all([
          getDoc(doc(db, `users/${user.uid}/profile`, 'athlete')),
          getDocs(query(collection(db, logsPath), where('userId', '==', user.uid), limit(120))),
          getDocs(query(collection(db, strengthPath), where('userId', '==', user.uid), limit(80))),
          getDocs(query(collection(db, weightsPath), where('userId', '==', user.uid), limit(120))),
          getDocs(query(collection(db, strengthPlansPath), where('userId', '==', user.uid), limit(10))),
          getDocs(query(collection(db, runPlansPath), where('userId', '==', user.uid), limit(10))),
          getDoc(doc(db, `users/${user.uid}/weeklyTrainingPlan`, 'current')).catch(
            () => null
          ),
        ]);

      if (profileSnap.exists()) {
        setProfile(profileSnap.data() as AthleteProfile);
      }

      const remoteLogs: WorkoutLog[] = logsSnap.docs
        .map((d) => ({ ...(d.data() as Omit<WorkoutLog, 'id'>), id: d.id }))
        .sort((a, b) => b.date.localeCompare(a.date));
      const logMerge = mergeRemoteWorkoutLogs({
        remoteLogs,
        localLogs: logsRef.current,
        pendingUploadIds: pendingLogIdsRef.current,
      });
      if (logMerge.confirmedUploadedIds.length > 0) {
        logMerge.confirmedUploadedIds.forEach((id) => pendingLogIdsRef.current.delete(id));
        savePendingIds(PENDING_LOGS_KEY, pendingLogIdsRef.current);
      }
      logsRef.current = logMerge.merged;
      setLogs(logMerge.merged);
      if (logMerge.toUpload.length > 0 || logMerge.toUpdate.length > 0) {
        await uploadPendingLogs(user.uid, logMerge.toUpload, logMerge.toUpdate);
      }

      const strengthMap: Record<string, StrengthExerciseRecord> = {};
      strengthSnap.docs.forEach((d) => {
        strengthMap[d.id] = d.data() as StrengthExerciseRecord;
      });
      setStrengthProgress(strengthMap);

      const remoteWeights: BodyWeightEntry[] = weightsSnap.docs
        .map((d) => ({ ...(d.data() as Omit<BodyWeightEntry, 'id'>), id: d.id }))
        .sort((a, b) => b.date.localeCompare(a.date));
      const weightMerge = mergeRemoteBodyWeights({
        remoteWeights,
        localWeights: bodyWeightsRef.current,
        pendingUploadIds: pendingWeightIdsRef.current,
      });
      if (weightMerge.confirmedUploadedIds.length > 0) {
        weightMerge.confirmedUploadedIds.forEach((id) => pendingWeightIdsRef.current.delete(id));
        savePendingIds(PENDING_WEIGHTS_KEY, pendingWeightIdsRef.current);
      }
      bodyWeightsRef.current = weightMerge.merged;
      setBodyWeights(weightMerge.merged);
      if (weightMerge.toUpload.length > 0) {
        await uploadPendingWeights(user.uid, weightMerge.toUpload);
      }

      const nextSp: Record<StrengthDayId, StrengthWorkoutPlan> = {
        martes: STRENGTH_WORKOUTS.martes,
        jueves: STRENGTH_WORKOUTS.jueves,
      };
      spSnap.docs.forEach((d) => {
        const dayId = d.id as StrengthDayId;
        if (dayId === 'martes' || dayId === 'jueves') {
          nextSp[dayId] = deserializeStrengthPlanFromFirestore(
            d.data() as Partial<FirestoreStrengthPlanPayload>,
            STRENGTH_WORKOUTS[dayId]
          );
        }
      });
      setStrengthPlans(nextSp);

      const nextRp: Record<RunDayId, RunWorkoutPlan> = {
        lunes: RUN_PLANS.lunes,
        miercoles: RUN_PLANS.miercoles,
        viernes: RUN_PLANS.viernes,
      };
      rpSnap.docs.forEach((d) => {
        const dayId = d.id as RunDayId;
        if (dayId === 'lunes' || dayId === 'miercoles' || dayId === 'viernes') {
          nextRp[dayId] = deserializeRunPlanFromFirestore(
            d.data() as Partial<FirestoreRunPlanPayload>,
            RUN_PLANS[dayId]
          );
        }
      });
      setRunPlans(nextRp);

      if (weeklyPlanSnap && weeklyPlanSnap.exists()) {
        const decoded = deserializeWeeklyTrainingPlanFromFirestore(weeklyPlanSnap.data());
        if (decoded) {
          weeklyTrainingPlanRef.current = decoded.days;
          weeklyTrainingPlanSourceRef.current = decoded.sourceLabel;
          setWeeklyTrainingPlan(decoded.days);
          setWeeklyTrainingPlanSource(decoded.sourceLabel);
        }
      }

      setSyncStatus('synced');
      setSyncError(null);
      clearFirestoreSyncError();
      return { ok: true };
    } catch (error) {
      const alert = reportFirestoreError(error, OperationType.GET, profilePath);
      setSyncStatus('error');
      setSyncError(alert.message);
      return { ok: false, errorMessage: alert.message };
    }
  }, [user, uploadPendingLogs, uploadPendingWeights]);

  const signInWithGoogle = useCallback(async (forceDriveConsent = false) => {
    setAuthLoading(true);
    setSyncError(null);
    try {
      const res = await signInWithGoogleWithDrive(forceDriveConsent);
      setDriveAccessToken(res.accessToken);
      return res.accessToken;
    } catch (err) {
      setSyncError(formatFirebaseAuthError(err));
      return null;
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const clearSyncError = useCallback(() => {
    setSyncError(null);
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

      // Optimistic local state update + pending upload tracking
      const nextLogs = [newLog, ...logsRef.current].sort((a, b) => b.date.localeCompare(a.date));
      logsRef.current = nextLogs;
      setLogs(nextLogs);
      pendingLogIdsRef.current.add(id);
      savePendingIds(PENDING_LOGS_KEY, pendingLogIdsRef.current);

      if (user && !isFirestoreQuotaPaused()) {
        const path = `users/${user.uid}/workoutLogs`;
        try {
          await raceWithFirestoreQuotaPause(
            setDoc(doc(db, path, id), {
              ...clean,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            })
          );
          pendingLogIdsRef.current.delete(id);
          savePendingIds(PENDING_LOGS_KEY, pendingLogIdsRef.current);
          clearFirestoreSyncError();
        } catch (error) {
          const alert = reportFirestoreError(error, OperationType.CREATE, `${path}/${id}`);
          setSyncStatus('error');
          setSyncError(alert.message);
        }
      }

      return newLog;
    },
    [user]
  );

  const updateWorkoutLogDate = useCallback(
    async (logId: string, newDateIso: string): Promise<WorkoutLog | null> => {
      const result = applyWorkoutDateChange(logsRef.current, logId, newDateIso);
      if (!result) return null;

      logsRef.current = result.nextLogs;
      setLogs(result.nextLogs);
      pendingLogIdsRef.current.add(logId);
      savePendingIds(PENDING_LOGS_KEY, pendingLogIdsRef.current);

      if (user && !isFirestoreQuotaPaused()) {
        const path = `users/${user.uid}/workoutLogs`;
        const docRef = doc(db, path, logId);
        try {
          await raceWithFirestoreQuotaPause(
            updateDoc(docRef, {
              date: result.updatedLog.date,
              dayKey: result.updatedLog.dayKey,
              updatedAt: serverTimestamp(),
            })
          );
          pendingLogIdsRef.current.delete(logId);
          savePendingIds(PENDING_LOGS_KEY, pendingLogIdsRef.current);
          clearFirestoreSyncError();
        } catch (error) {
          const errCode =
            typeof error === 'object' && error !== null && 'code' in error
              ? String((error as { code?: unknown }).code || '')
              : '';
          if (errCode === 'not-found') {
            try {
              const clean = sanitizeWorkoutLogPayload({
                ...result.updatedLog,
                userId: user.uid,
              });
              await raceWithFirestoreQuotaPause(
                setDoc(docRef, {
                  ...clean,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                })
              );
              pendingLogIdsRef.current.delete(logId);
              savePendingIds(PENDING_LOGS_KEY, pendingLogIdsRef.current);
              clearFirestoreSyncError();
              return result.updatedLog;
            } catch (createErr) {
              const alert = reportFirestoreError(createErr, OperationType.CREATE, `${path}/${logId}`);
              setSyncStatus('error');
              setSyncError(alert.message);
              return result.updatedLog;
            }
          }
          const alert = reportFirestoreError(error, OperationType.UPDATE, `${path}/${logId}`);
          setSyncStatus('error');
          setSyncError(alert.message);
        }
      }

      return result.updatedLog;
    },
    [user]
  );

  const deleteWorkoutLog = useCallback(
    async (logId: string) => {
      const nextLogs = logsRef.current.filter((item) => item.id !== logId);
      logsRef.current = nextLogs;
      setLogs(nextLogs);
      pendingLogIdsRef.current.delete(logId);
      savePendingIds(PENDING_LOGS_KEY, pendingLogIdsRef.current);
      if (user && !isFirestoreQuotaPaused()) {
        const path = `users/${user.uid}/workoutLogs/${logId}`;
        try {
          await raceWithFirestoreQuotaPause(
            deleteDoc(doc(db, `users/${user.uid}/workoutLogs`, logId))
          );
          clearFirestoreSyncError();
        } catch (error) {
          const alert = reportFirestoreError(error, OperationType.DELETE, path);
          setSyncStatus('error');
          setSyncError(alert.message);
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

      if (user && !isFirestoreQuotaPaused()) {
        const path = `users/${user.uid}/strengthProgress`;
        try {
          const batch = writeBatch(db);
          for (const rec of mergedRecords) {
            batch.set(doc(db, path, rec.exerciseId), {
              ...rec,
              updatedAt: serverTimestamp(),
            });
          }
          await raceWithFirestoreQuotaPause(batch.commit());
          clearFirestoreSyncError();
        } catch (error) {
          const alert = reportFirestoreError(error, OperationType.WRITE, path);
          setSyncStatus('error');
          setSyncError(alert.message);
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

      if (user && !isFirestoreQuotaPaused()) {
        const path = `users/${user.uid}/profile/athlete`;
        try {
          await raceWithFirestoreQuotaPause(
            setDoc(doc(db, `users/${user.uid}/profile`, 'athlete'), {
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
            })
          );
          clearFirestoreSyncError();
        } catch (error) {
          const alert = reportFirestoreError(error, OperationType.WRITE, path);
          setSyncStatus('error');
          setSyncError(alert.message);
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

      const nextWeights = [entry, ...bodyWeightsRef.current].sort((a, b) =>
        b.date.localeCompare(a.date)
      );
      bodyWeightsRef.current = nextWeights;
      setBodyWeights(nextWeights);
      pendingWeightIdsRef.current.add(id);
      savePendingIds(PENDING_WEIGHTS_KEY, pendingWeightIdsRef.current);

      await updateProfileGoals({ currentWeightKg: safeWeight });

      if (user && !isFirestoreQuotaPaused()) {
        const path = `users/${user.uid}/bodyWeights`;
        try {
          await raceWithFirestoreQuotaPause(
            setDoc(doc(db, path, id), {
              userId: uid,
              date: safeDate,
              weightKg: safeWeight,
              note: safeNote,
              createdAt: serverTimestamp(),
            })
          );
          pendingWeightIdsRef.current.delete(id);
          savePendingIds(PENDING_WEIGHTS_KEY, pendingWeightIdsRef.current);
          clearFirestoreSyncError();
        } catch (error) {
          const alert = reportFirestoreError(error, OperationType.CREATE, `${path}/${id}`);
          setSyncStatus('error');
          setSyncError(alert.message);
        }
      }
    },
    [updateProfileGoals, user]
  );

  const deleteBodyWeight = useCallback(
    async (entryId: string) => {
      const nextWeights = bodyWeightsRef.current.filter((item) => item.id !== entryId);
      bodyWeightsRef.current = nextWeights;
      setBodyWeights(nextWeights);
      pendingWeightIdsRef.current.delete(entryId);
      savePendingIds(PENDING_WEIGHTS_KEY, pendingWeightIdsRef.current);
      if (user && !isFirestoreQuotaPaused()) {
        const path = `users/${user.uid}/bodyWeights/${entryId}`;
        try {
          await raceWithFirestoreQuotaPause(
            deleteDoc(doc(db, `users/${user.uid}/bodyWeights`, entryId))
          );
          clearFirestoreSyncError();
        } catch (error) {
          const alert = reportFirestoreError(error, OperationType.DELETE, path);
          setSyncStatus('error');
          setSyncError(alert.message);
        }
      }
    },
    [user]
  );

  const updateActiveStrengthSession = useCallback(
    (dayId: DayKey, updater: (prev: ActiveStrengthSession) => ActiveStrengthSession) => {
      setActiveSessions((prev) => ({
        ...prev,
        [dayId]: updater(prev[dayId] || makeDefaultStrengthSession()),
      }));
    },
    []
  );

  const resetActiveStrengthSession = useCallback((dayId: DayKey) => {
    setActiveSessions((prev) => ({
      ...prev,
      [dayId]: makeDefaultStrengthSession(),
    }));
  }, []);

  const persistWeeklyTrainingPlanToCloud = useCallback(
    async (nextPlan: WeeklyTrainingPlan, sourceLabel: string) => {
      if (!user || isFirestoreQuotaPaused()) return;
      const path = `users/${user.uid}/weeklyTrainingPlan/current`;
      try {
        const payload = serializeWeeklyTrainingPlanForFirestore(user.uid, nextPlan, sourceLabel);
        await raceWithFirestoreQuotaPause(
          setDoc(doc(db, `users/${user.uid}/weeklyTrainingPlan`, 'current'), {
            ...payload,
            updatedAt: serverTimestamp(),
          })
        );
        setSyncStatus('synced');
        setSyncError(null);
        clearFirestoreSyncError();
      } catch (error) {
        const alert = reportFirestoreError(error, OperationType.WRITE, path);
        setSyncStatus('error');
        setSyncError(alert.message);
      }
    },
    [user]
  );

  /**
   * Completely replaces the 7-day weekly training plan (e.g. from a weekly schedule PDF)
   * and syncs it to localStorage + Firestore without touching workoutLogs history.
   */
  const replaceWeeklyTrainingPlan = useCallback(
    async (plan: WeeklyTrainingPlan, sourceLabel = '') => {
      const cleanPlan = normalizeParsedWeeklyTrainingPlan(plan).plan;
      const cleanSource = sourceLabel.trim().slice(0, 200);
      weeklyTrainingPlanRef.current = cleanPlan;
      weeklyTrainingPlanSourceRef.current = cleanSource;
      setWeeklyTrainingPlan(cleanPlan);
      setWeeklyTrainingPlanSource(cleanSource);
      // Reset active step index safely if a day has fewer exercises than before
      setActiveSessions((prev) => {
        const next = { ...prev };
        for (const dk of DAY_KEYS_ORDER) {
          const maxIdx = Math.max(0, (cleanPlan[dk]?.ejercicios?.length || 1) - 1);
          const cur = prev[dk] || makeDefaultStrengthSession();
          next[dk] = {
            ...cur,
            stepIdx: Math.min(cur.stepIdx, maxIdx),
          };
        }
        return next;
      });
      await persistWeeklyTrainingPlanToCloud(cleanPlan, cleanSource);
    },
    [persistWeeklyTrainingPlanToCloud]
  );

  /**
   * Edits a single day of the dynamic weekly training plan and persists immediately to
   * localStorage + Firestore without touching workoutLogs history.
   */
  const updateWeeklyTrainingDay = useCallback(
    async (dayKey: DayKey, nextDay: WeeklyTrainingDayPlan) => {
      const normalizedDay = normalizeWeeklyTrainingDay(dayKey, nextDay);
      const nextPlan: WeeklyTrainingPlan = {
        ...weeklyTrainingPlanRef.current,
        [dayKey]: normalizedDay,
      };
      const sourceLabel = weeklyTrainingPlanSourceRef.current || 'Editado manualmente';
      weeklyTrainingPlanRef.current = nextPlan;
      setWeeklyTrainingPlan(nextPlan);
      setActiveSessions((prev) => {
        const maxIdx = Math.max(0, (normalizedDay.ejercicios.length || 1) - 1);
        const cur = prev[dayKey] || makeDefaultStrengthSession();
        return {
          ...prev,
          [dayKey]: {
            ...cur,
            stepIdx: Math.min(cur.stepIdx, maxIdx),
          },
        };
      });
      await persistWeeklyTrainingPlanToCloud(nextPlan, sourceLabel);
    },
    [persistWeeklyTrainingPlanToCloud]
  );

  const saveStrengthPlan = useCallback(
    async (dayId: StrengthDayId, plan: StrengthWorkoutPlan) => {
      const uid = user?.uid || 'local';
      const serialized = serializeStrengthPlanForFirestore(plan, uid);
      const cleanPlan = deserializeStrengthPlanFromFirestore(serialized, STRENGTH_WORKOUTS[dayId]);

      setStrengthPlans((prev) => ({ ...prev, [dayId]: cleanPlan }));
      setActiveSessions((prev) => ({
        ...prev,
        [dayId]: {
          ...(prev[dayId] || makeDefaultStrengthSession()),
          stepIdx: Math.min((prev[dayId]?.stepIdx ?? 0), Math.max(0, cleanPlan.steps.length - 1)),
        },
      }));

      if (user && !isFirestoreQuotaPaused()) {
        const path = `users/${user.uid}/strengthPlans/${dayId}`;
        try {
          await raceWithFirestoreQuotaPause(
            setDoc(doc(db, `users/${user.uid}/strengthPlans`, dayId), {
              ...serialized,
              updatedAt: serverTimestamp(),
            })
          );
          clearFirestoreSyncError();
        } catch (error) {
          const alert = reportFirestoreError(error, OperationType.WRITE, path);
          setSyncStatus('error');
          setSyncError(alert.message);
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
          ...(prev[dayId] || makeDefaultStrengthSession()),
          stepIdx: Math.min((prev[dayId]?.stepIdx ?? 0), STRENGTH_WORKOUTS[dayId].steps.length - 1),
        },
      }));
      if (user && !isFirestoreQuotaPaused()) {
        const path = `users/${user.uid}/strengthPlans/${dayId}`;
        try {
          await raceWithFirestoreQuotaPause(
            deleteDoc(doc(db, `users/${user.uid}/strengthPlans`, dayId))
          );
          clearFirestoreSyncError();
        } catch (error) {
          const alert = reportFirestoreError(error, OperationType.DELETE, path);
          setSyncStatus('error');
          setSyncError(alert.message);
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

      if (user && !isFirestoreQuotaPaused()) {
        const path = `users/${user.uid}/runPlans/${dayId}`;
        try {
          await raceWithFirestoreQuotaPause(
            setDoc(doc(db, `users/${user.uid}/runPlans`, dayId), {
              ...serialized,
              updatedAt: serverTimestamp(),
            })
          );
          clearFirestoreSyncError();
        } catch (error) {
          const alert = reportFirestoreError(error, OperationType.WRITE, path);
          setSyncStatus('error');
          setSyncError(alert.message);
        }
      }
    },
    [user]
  );

  const resetRunPlan = useCallback(
    async (dayId: RunDayId) => {
      setRunPlans((prev) => ({ ...prev, [dayId]: RUN_PLANS[dayId] }));
      if (user && !isFirestoreQuotaPaused()) {
        const path = `users/${user.uid}/runPlans/${dayId}`;
        try {
          await raceWithFirestoreQuotaPause(
            deleteDoc(doc(db, `users/${user.uid}/runPlans`, dayId))
          );
          clearFirestoreSyncError();
        } catch (error) {
          const alert = reportFirestoreError(error, OperationType.DELETE, path);
          setSyncStatus('error');
          setSyncError(alert.message);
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
    clearSyncError,
    signInWithGoogle,
    signOutUser,
    profile,
    logs,
    strengthProgress,
    bodyWeights,
    activeSessions,
    strengthPlans,
    runPlans,
    weeklyTrainingPlan,
    weeklyTrainingPlanSource,
    soundEnabled,
    setSoundEnabled,
    addWorkoutLog,
    updateWorkoutLogDate,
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
    replaceWeeklyTrainingPlan,
    updateWeeklyTrainingDay,
    syncTrainingWithCloud,
  };
}
