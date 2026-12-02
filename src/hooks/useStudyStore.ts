import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { BASE_QUESTIONS, DEFAULT_CUTOFF } from '../data/studyData';
import type {
  StudyHistoryRecord,
  StudyQuestion,
  StudyStateData,
} from '../types/study';
import {
  deduplicateQuestions,
  getBlockForTema,
  parseUniversalStudyImport,
} from '../utils/studyEngine';

const LOCAL_STORAGE_KEY = 'plan_cnp_study_v1';
const LOCAL_DRIVE_PROCESSED_KEY = 'plan_cnp_drive_processed_v1';

interface LocalStudySnapshot {
  studyState: StudyStateData;
  customQuestions: StudyQuestion[];
  history: StudyHistoryRecord[];
}

const DEFAULT_STUDY_STATE: StudyStateData = {
  cutoff: DEFAULT_CUTOFF,
  wrongMap: {},
  favMap: {},
  qStats: {},
  deletedQMap: {},
};

function loadLocalStudy(): LocalStudySnapshot {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) {
      return {
        studyState: DEFAULT_STUDY_STATE,
        customQuestions: [],
        history: [],
      };
    }
    const parsed = JSON.parse(raw) as Partial<LocalStudySnapshot>;
    return {
      studyState: {
        cutoff:
          typeof parsed.studyState?.cutoff === 'number' &&
          parsed.studyState.cutoff >= 1 &&
          parsed.studyState.cutoff <= 10
            ? parsed.studyState.cutoff
            : DEFAULT_CUTOFF,
        wrongMap: parsed.studyState?.wrongMap || {},
        favMap: parsed.studyState?.favMap || {},
        qStats: parsed.studyState?.qStats || {},
        deletedQMap: parsed.studyState?.deletedQMap || {},
      },
      customQuestions: Array.isArray(parsed.customQuestions) ? parsed.customQuestions : [],
      history: Array.isArray(parsed.history) ? parsed.history : [],
    };
  } catch {
    return {
      studyState: DEFAULT_STUDY_STATE,
      customQuestions: [],
      history: [],
    };
  }
}

function trimBoolMap(map: Record<string, boolean>, maxKeys: number): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  Object.entries(map || {})
    .filter(([, v]) => Boolean(v))
    .slice(0, maxKeys)
    .forEach(([k, v]) => {
      out[k.slice(0, 80)] = Boolean(v);
    });
  return out;
}

function trimStatsMap(
  map: Record<string, { seen: number; ok: number }>,
  maxKeys: number
): Record<string, { seen: number; ok: number }> {
  const out: Record<string, { seen: number; ok: number }> = {};
  Object.entries(map || {})
    .slice(0, maxKeys)
    .forEach(([k, v]) => {
      out[k.slice(0, 80)] = {
        seen: Math.max(0, Math.round(v?.seen || 0)),
        ok: Math.max(0, Math.round(v?.ok || 0)),
      };
    });
  return out;
}

export function useStudyStore(user: User | null, authReady: boolean) {
  const [initial] = useState<LocalStudySnapshot>(() => loadLocalStudy());
  const [studyState, setStudyState] = useState<StudyStateData>(initial.studyState);
  const [customQuestions, setCustomQuestions] = useState<StudyQuestion[]>(initial.customQuestions);
  const [history, setHistory] = useState<StudyHistoryRecord[]>(initial.history);
  const [processedDriveFiles, setProcessedDriveFiles] = useState<Record<string, { count: number; ts: number }>>(() => {
    try {
      const raw = window.localStorage.getItem(LOCAL_DRIVE_PROCESSED_KEY);
      return raw ? (JSON.parse(raw) as Record<string, { count: number; ts: number }>) : {};
    } catch {
      return {};
    }
  });

  const studyStateRef = useRef(studyState);
  studyStateRef.current = studyState;
  const customQuestionsRef = useRef(customQuestions);
  customQuestionsRef.current = customQuestions;

  // Local offline mirror
  useEffect(() => {
    try {
      const snap: LocalStudySnapshot = { studyState, customQuestions, history };
      window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(snap));
    } catch {
      // Ignore storage quota
    }
  }, [studyState, customQuestions, history]);

  const persistStudyState = useCallback(
    async (next: StudyStateData) => {
      if (!user) return;
      const path = `users/${user.uid}/studyState/current`;
      try {
        await setDoc(doc(db, `users/${user.uid}/studyState`, 'current'), {
          userId: user.uid,
          cutoff: Math.max(1, Math.min(10, Number(next.cutoff.toFixed(2)))),
          wrongMap: trimBoolMap(next.wrongMap, 1000),
          favMap: trimBoolMap(next.favMap, 1000),
          qStats: trimStatsMap(next.qStats, 1500),
          deletedQMap: trimBoolMap(next.deletedQMap, 500),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    },
    [user]
  );

  // Real-time Firestore listeners when signed in
  useEffect(() => {
    if (!authReady || !user) return;

    const statePath = `users/${user.uid}/studyState/current`;
    const unsubState = onSnapshot(
      doc(db, `users/${user.uid}/studyState`, 'current'),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data() as Partial<StudyStateData>;
          setStudyState({
            cutoff: typeof d.cutoff === 'number' ? d.cutoff : DEFAULT_CUTOFF,
            wrongMap: d.wrongMap || {},
            favMap: d.favMap || {},
            qStats: d.qStats || {},
            deletedQMap: d.deletedQMap || {},
          });
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, statePath);
      }
    );

    const qPath = `users/${user.uid}/studyQuestions`;
    const unsubQuestions = onSnapshot(
      query(collection(db, qPath), where('userId', '==', user.uid)),
      (snap) => {
        const list: StudyQuestion[] = snap.docs
          .map((d) => {
            const raw = d.data() as Omit<StudyQuestion, 'id'>;
            return {
              ...raw,
              id: d.id,
              isBase: false,
            };
          })
          .sort((a, b) => (b.ts || 0) - (a.ts || 0));
        setCustomQuestions(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, qPath);
      }
    );

    const hPath = `users/${user.uid}/studyHistory`;
    const unsubHistory = onSnapshot(
      query(collection(db, hPath), where('userId', '==', user.uid)),
      (snap) => {
        const list: StudyHistoryRecord[] = snap.docs
          .map((d) => ({
            ...(d.data() as Omit<StudyHistoryRecord, 'id'>),
            id: d.id,
          }))
          .sort((a, b) => b.date.localeCompare(a.date));
        setHistory(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, hPath);
      }
    );

    return () => {
      unsubState();
      unsubQuestions();
      unsubHistory();
    };
  }, [authReady, user]);

  const mutateStudyState = useCallback(
    (updater: (prev: StudyStateData) => StudyStateData) => {
      const next = updater(studyStateRef.current);
      studyStateRef.current = next;
      setStudyState(next);
      void persistStudyState(next);
    },
    [persistStudyState]
  );

  const allQuestions = useMemo<StudyQuestion[]>(() => {
    const activeBase = BASE_QUESTIONS.filter((q) => !studyState.deletedQMap[q.id]);
    return [...activeBase, ...customQuestions];
  }, [customQuestions, studyState.deletedQMap]);

  const setCutoff = useCallback(
    (val: number) => {
      const clamped = Math.max(1, Math.min(10, Math.round(val * 100) / 100));
      mutateStudyState((prev) => ({ ...prev, cutoff: clamped }));
    },
    [mutateStudyState]
  );

  const toggleFav = useCallback(
    (questionId: string) => {
      mutateStudyState((prev) => {
        const next = { ...prev.favMap };
        if (next[questionId]) delete next[questionId];
        else next[questionId] = true;
        return { ...prev, favMap: next };
      });
    },
    [mutateStudyState]
  );

  const markWrongDominated = useCallback(
    (questionId: string) => {
      mutateStudyState((prev) => {
        const next = { ...prev.wrongMap };
        delete next[questionId];
        return { ...prev, wrongMap: next };
      });
    },
    [mutateStudyState]
  );

  const recordQuizCompletion = useCallback(
    async (params: {
      record: StudyHistoryRecord;
      wrongIds: string[];
      correctIds: string[];
    }) => {
      const { record, wrongIds, correctIds } = params;

      mutateStudyState((prev) => {
        const nextWrong = { ...prev.wrongMap };
        const nextStats = { ...prev.qStats };

        wrongIds.forEach((id) => {
          nextWrong[id] = true;
          const s = nextStats[id] || { seen: 0, ok: 0 };
          nextStats[id] = { seen: s.seen + 1, ok: s.ok };
        });

        correctIds.forEach((id) => {
          delete nextWrong[id];
          const s = nextStats[id] || { seen: 0, ok: 0 };
          nextStats[id] = { seen: s.seen + 1, ok: s.ok + 1 };
        });

        return { ...prev, wrongMap: nextWrong, qStats: nextStats };
      });

      setHistory((prev) => [record, ...prev].slice(0, 200));

      if (user) {
        const path = `users/${user.uid}/studyHistory`;
        try {
          await setDoc(doc(db, path, record.id), {
            userId: user.uid,
            date: record.date,
            label: record.label,
            mode: record.mode,
            total: record.total,
            correct: record.correct,
            wrong: record.wrong,
            blank: record.blank,
            score: record.score,
            scoreNoDudas: record.scoreNoDudas,
            dudaCount: record.dudaCount,
            dudaRight: record.dudaRight,
            dudaWrong: record.dudaWrong,
            timeSpent: record.timeSpent,
            blockStats: record.blockStats,
            createdAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, `${path}/${record.id}`);
        }
      }
    },
    [mutateStudyState, user]
  );

  const addSingleQuestion = useCallback(
    async (input: {
      tema: number;
      enunciado: string;
      opciones: [string, string, string];
      correcta: 0 | 1 | 2;
      ref: string;
      exp: string;
      fuente?: string;
    }): Promise<{ added: boolean; duplicate?: boolean }> => {
      const q: StudyQuestion = {
        id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        tema: Math.max(1, Math.min(45, Math.round(input.tema) || 1)),
        bloque: getBlockForTema(input.tema),
        enunciado: input.enunciado.trim().slice(0, 1000),
        opciones: [
          input.opciones[0].trim().slice(0, 400),
          input.opciones[1].trim().slice(0, 400),
          input.opciones[2].trim().slice(0, 400),
        ],
        correcta: input.correcta,
        ref: input.ref.trim().slice(0, 160),
        exp: input.exp.trim().slice(0, 1200),
        fuente: (input.fuente || 'Manual').trim().slice(0, 80) || 'Manual',
        ts: Date.now(),
        isBase: false,
      };

      const { added } = deduplicateQuestions([...BASE_QUESTIONS, ...customQuestionsRef.current], [q]);
      if (added.length === 0) return { added: false, duplicate: true };

      setCustomQuestions((prev) => [q, ...prev]);

      if (user) {
        const path = `users/${user.uid}/studyQuestions/${q.id}`;
        try {
          await setDoc(doc(db, `users/${user.uid}/studyQuestions`, q.id), {
            userId: user.uid,
            tema: q.tema,
            bloque: q.bloque,
            enunciado: q.enunciado,
            opciones: q.opciones,
            correcta: q.correcta,
            ref: q.ref,
            exp: q.exp,
            fuente: q.fuente,
            ts: q.ts,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
      }

      return { added: true };
    },
    [user]
  );

  const markDriveFileProcessed = useCallback((fileId: string, addedCount: number) => {
    setProcessedDriveFiles((prev) => {
      const prevEntry = prev[fileId];
      const next = {
        ...prev,
        [fileId]: {
          count: (prevEntry?.count || 0) + addedCount,
          ts: Date.now(),
        },
      };
      try {
        window.localStorage.setItem(LOCAL_DRIVE_PROCESSED_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  const addGeneratedQuestionsBatch = useCallback(
    async (
      items: Array<{
        tema: number;
        enunciado: string;
        opciones: [string, string, string];
        correcta: 0 | 1 | 2;
        ref: string;
        exp: string;
        fuente?: string;
      }>
    ): Promise<{ added: number; duplicates: number }> => {
      const now = Date.now();
      const candidates: StudyQuestion[] = items
        .filter(
          (item) =>
            item &&
            item.enunciado?.trim().length >= 5 &&
            Array.isArray(item.opciones) &&
            item.opciones.length === 3 &&
            item.opciones.every((o) => typeof o === 'string' && o.trim().length >= 1)
        )
        .map((item, idx) => {
          const tema = Math.max(1, Math.min(45, Math.round(item.tema) || 1));
          return {
            id: `qai_${now}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
            tema,
            bloque: getBlockForTema(tema),
            enunciado: item.enunciado.trim().slice(0, 1000),
            opciones: [
              item.opciones[0].trim().slice(0, 400),
              item.opciones[1].trim().slice(0, 400),
              item.opciones[2].trim().slice(0, 400),
            ],
            correcta: item.correcta === 1 ? 1 : item.correcta === 2 ? 2 : 0,
            ref: String(item.ref || '').trim().slice(0, 160),
            exp: String(item.exp || '').trim().slice(0, 1200),
            fuente: String(item.fuente || `Drive IA · T${tema}`).trim().slice(0, 80),
            ts: now + idx,
            isBase: false,
          };
        });

      const { added, duplicates } = deduplicateQuestions(
        [...BASE_QUESTIONS, ...customQuestionsRef.current],
        candidates
      );

      if (added.length > 0) {
        customQuestionsRef.current = [...added, ...customQuestionsRef.current];
        setCustomQuestions((prev) => [...added, ...prev]);

        if (user) {
          const colPath = `users/${user.uid}/studyQuestions`;
          try {
            for (let i = 0; i < added.length; i += 400) {
              const chunk = added.slice(i, i + 400);
              const batch = writeBatch(db);
              for (const q of chunk) {
                batch.set(doc(db, colPath, q.id), {
                  userId: user.uid,
                  tema: q.tema,
                  bloque: q.bloque,
                  enunciado: q.enunciado,
                  opciones: q.opciones,
                  correcta: q.correcta,
                  ref: q.ref,
                  exp: q.exp,
                  fuente: q.fuente,
                  ts: q.ts,
                  updatedAt: serverTimestamp(),
                });
              }
              await batch.commit();
            }
          } catch (error) {
            handleFirestoreError(error, OperationType.WRITE, colPath);
          }
        }
      }

      return { added: added.length, duplicates };
    },
    [user]
  );

  const importUniversalText = useCallback(
    async (
      rawText: string,
      sourceLabel = 'Importación'
    ): Promise<{ added: number; duplicates: number; skipped: number; restoredBackup: boolean }> => {
      const parsed = parseUniversalStudyImport(rawText, sourceLabel);
      const { added, duplicates } = deduplicateQuestions(
        [...BASE_QUESTIONS, ...customQuestionsRef.current],
        parsed.questions
      );

      if (added.length > 0) {
        setCustomQuestions((prev) => [...added, ...prev]);

        if (user) {
          const colPath = `users/${user.uid}/studyQuestions`;
          try {
            // Firestore batches allow up to 500 writes per batch
            for (let i = 0; i < added.length; i += 400) {
              const chunk = added.slice(i, i + 400);
              const batch = writeBatch(db);
              for (const q of chunk) {
                batch.set(doc(db, colPath, q.id), {
                  userId: user.uid,
                  tema: q.tema,
                  bloque: q.bloque,
                  enunciado: q.enunciado,
                  opciones: q.opciones,
                  correcta: q.correcta,
                  ref: q.ref,
                  exp: q.exp,
                  fuente: q.fuente,
                  ts: q.ts,
                  updatedAt: serverTimestamp(),
                });
              }
              await batch.commit();
            }
          } catch (error) {
            handleFirestoreError(error, OperationType.WRITE, colPath);
          }
        }
      }

      let restoredBackup = false;
      if (parsed.backupData) {
        restoredBackup = true;
        const b = parsed.backupData;
        mutateStudyState((prev) => ({
          cutoff: typeof b.cutoff === 'number' ? b.cutoff : prev.cutoff,
          wrongMap: { ...prev.wrongMap, ...(b.wrongMap || {}) },
          favMap: { ...prev.favMap, ...(b.favMap || {}) },
          qStats: { ...prev.qStats, ...(b.qStats || {}) },
          deletedQMap: { ...prev.deletedQMap, ...(b.deletedQMap || {}) },
        }));

        if (Array.isArray(b.history) && b.history.length > 0) {
          const existingIds = new Set(history.map((h) => h.id));
          const newHistory = b.history.filter((h) => h && h.id && !existingIds.has(h.id)).slice(0, 100);
          if (newHistory.length > 0) {
            setHistory((prev) =>
              [...newHistory, ...prev].sort((a, bRec) => bRec.date.localeCompare(a.date))
            );
            if (user) {
              const hPath = `users/${user.uid}/studyHistory`;
              try {
                const batch = writeBatch(db);
                for (const rec of newHistory) {
                  const safeId = String(rec.id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || `sh_${Date.now()}`;
                  batch.set(doc(db, hPath, safeId), {
                    userId: user.uid,
                    date: String(rec.date || new Date().toISOString()).slice(0, 40),
                    label: String(rec.label || 'Test importado').slice(0, 160),
                    mode: rec.mode === 'estudio' ? 'estudio' : 'simulacro',
                    total: Math.max(1, Math.min(500, Number(rec.total) || 1)),
                    correct: Math.max(0, Math.min(500, Number(rec.correct) || 0)),
                    wrong: Math.max(0, Math.min(500, Number(rec.wrong) || 0)),
                    blank: Math.max(0, Math.min(500, Number(rec.blank) || 0)),
                    score: Math.max(0, Math.min(10, Number(rec.score) || 0)),
                    scoreNoDudas: Math.max(0, Math.min(10, Number(rec.scoreNoDudas) || 0)),
                    dudaCount: Math.max(0, Math.min(500, Number(rec.dudaCount) || 0)),
                    dudaRight: Math.max(0, Math.min(500, Number(rec.dudaRight) || 0)),
                    dudaWrong: Math.max(0, Math.min(500, Number(rec.dudaWrong) || 0)),
                    timeSpent: Math.max(0, Math.min(36000, Number(rec.timeSpent) || 0)),
                    blockStats: rec.blockStats || {
                      A: { c: 0, w: 0, b: 0, t: 0 },
                      B: { c: 0, w: 0, b: 0, t: 0 },
                      C: { c: 0, w: 0, b: 0, t: 0 },
                    },
                    createdAt: serverTimestamp(),
                  });
                }
                await batch.commit();
              } catch (error) {
                handleFirestoreError(error, OperationType.WRITE, hPath);
              }
            }
          }
        }
      }

      return { added: added.length, duplicates, skipped: parsed.skipped, restoredBackup };
    },
    [history, mutateStudyState, user]
  );

  const deleteQuestion = useCallback(
    async (question: StudyQuestion) => {
      if (question.isBase) {
        mutateStudyState((prev) => ({
          ...prev,
          deletedQMap: { ...prev.deletedQMap, [question.id]: true },
        }));
        return;
      }

      setCustomQuestions((prev) => prev.filter((q) => q.id !== question.id));
      if (user) {
        const path = `users/${user.uid}/studyQuestions/${question.id}`;
        try {
          await deleteDoc(doc(db, `users/${user.uid}/studyQuestions`, question.id));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, path);
        }
      }
    },
    [mutateStudyState, user]
  );

  const restoreBaseQuestions = useCallback(() => {
    mutateStudyState((prev) => ({ ...prev, deletedQMap: {} }));
  }, [mutateStudyState]);

  const deleteHistoryRecord = useCallback(
    async (recordId: string) => {
      setHistory((prev) => prev.filter((r) => r.id !== recordId));
      if (user) {
        const path = `users/${user.uid}/studyHistory/${recordId}`;
        try {
          await deleteDoc(doc(db, `users/${user.uid}/studyHistory`, recordId));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, path);
        }
      }
    },
    [user]
  );

  const buildFullBackupPayload = useCallback(() => {
    return {
      tipo: 'cnp_full_backup',
      version: 'PlanCNP-Edupol-2026',
      exportedAt: new Date().toISOString(),
      cutoff: studyState.cutoff,
      wrongMap: studyState.wrongMap,
      favMap: studyState.favMap,
      qStats: studyState.qStats,
      deletedQMap: studyState.deletedQMap,
      customQuestions,
      history,
    };
  }, [customQuestions, history, studyState]);

  return {
    studyState,
    allQuestions,
    customQuestions,
    history,
    processedDriveFiles,
    markDriveFileProcessed,
    setCutoff,
    toggleFav,
    markWrongDominated,
    recordQuizCompletion,
    addSingleQuestion,
    addGeneratedQuestionsBatch,
    importUniversalText,
    deleteQuestion,
    restoreBaseQuestions,
    deleteHistoryRecord,
    buildFullBackupPayload,
  };
}
