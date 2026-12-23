import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  clearFirestoreSyncError,
  db,
  isFirestoreQuotaPaused,
  OperationType,
  raceWithFirestoreQuotaPause,
  reportFirestoreError,
} from '../lib/firebase';
import type { WeeklyScheduleData } from '../types/schedule';
import type { BlockStatEntry, StudyBlockId, StudyHistoryRecord } from '../types/study';
import type { PaperSimulacroPack } from '../utils/paperSimulacroBuilder';
import type { CoachExamReviewDoc } from '../utils/examReviewSnapshot';
import {
  buildPaperSimulacroExamReviewDoc,
  gradeA9AgainstSimulacro,
  sanitizeA9StoredDetails,
  type AnswerChoice,
  type BlankQuestionDetail,
  type FailedQuestionDetail,
  type TopicErrorSummary,
} from '../utils/answerSheetA9';
import { getTodayISO } from '../utils/trainingMath';
import {
  buildOfficialPdfSimulacroRecordFromPack,
  buildSimulacroReportUrl,
  buildStudyHistoryRecordFromPaperCorrection,
  DEFAULT_SIMULACRO_COACH_PREFS,
  formatOfficialSimulacroRaulMessage,
  generateSecureReportId,
  loadLocalOfficialSimulacros,
  MAX_SIMULACRO_REPORT_PHOTOS,
  reconstructPaperSimulacroPack,
  resolveTodayCorrectionTime,
  sanitizeSimulacroCoachPrefs,
  saveLocalOfficialSimulacros,
  saveLocalSimulacroReport,
  serializePackQuestionsCompact,
  shouldTriggerCorrectionReminder,
  SIMULACRO_ALARM_DISMISSED_KEY,
  SIMULACRO_ALARM_NOTIFIED_KEY,
  validateAndComputeSimulacroCorrection,
  type CoachSimulacroReportDoc,
  type OfficialPdfSimulacroRecord,
  type SimulacroCoachPrefs,
  type TodayCorrectionSlot,
} from '../utils/officialPdfSimulacros';

function sortSimulacrosNewestFirst(list: OfficialPdfSimulacroRecord[]): OfficialPdfSimulacroRecord[] {
  return [...list].sort((a, b) => {
    const timeDiff = String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    if (timeDiff !== 0) return timeDiff;
    return (b.number || 0) - (a.number || 0);
  });
}

function timestampToIso(val: unknown, fallbackIso: string): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (val && typeof val === 'object' && typeof (val as { toDate?: () => Date }).toDate === 'function') {
    try {
      return (val as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return fallbackIso;
    }
  }
  if (typeof val === 'string' && val.trim().length > 0) return val;
  return fallbackIso;
}

function parseRemoteSimulacroDoc(
  id: string,
  data: Record<string, unknown>
): OfficialPdfSimulacroRecord | null {
  const num = Number(data.number);
  const questionsJson = typeof data.questionsJson === 'string' ? data.questionsJson : '';
  if (!Number.isFinite(num) || num < 1 || questionsJson.length < 2) return null;

  const fallbackIso = new Date().toISOString();
  const createdAt = timestampToIso(data.createdAt, fallbackIso);
  const updatedAt = timestampToIso(data.updatedAt, createdAt);

  return {
    id,
    userId: typeof data.userId === 'string' ? data.userId : undefined,
    number: Math.round(num),
    title: typeof data.title === 'string' && data.title.trim() ? data.title : `Simulacro Oficial #${Math.round(num)}`,
    examCode: typeof data.examCode === 'string' && data.examCode.trim() ? data.examCode : `Edupol sim-${Math.round(num)}`,
    model: data.model === 'B' ? 'B' : 'A',
    scopeLabel: typeof data.scopeLabel === 'string' ? data.scopeLabel : 'Simulacro Oficial CNP',
    totalQuestions: Math.max(1, Math.min(150, Math.round(Number(data.totalQuestions) || 100))),
    status: data.status === 'corregido' ? 'corregido' : 'pendiente',
    createdAt,
    updatedAt,
    questionIds: Array.isArray(data.questionIds)
      ? data.questionIds.filter((x): x is string => typeof x === 'string').slice(0, 150)
      : [],
    questionsJson,
    ...(typeof data.aciertos === 'number' ? { aciertos: Math.round(data.aciertos) } : {}),
    ...(typeof data.fallos === 'number' ? { fallos: Math.round(data.fallos) } : {}),
    ...(typeof data.blancas === 'number' ? { blancas: Math.round(data.blancas) } : {}),
    ...(typeof data.nota === 'number' ? { nota: Number(data.nota) } : {}),
    ...(typeof data.correctedAt === 'string' ? { correctedAt: data.correctedAt } : {}),
    ...(typeof data.notes === 'string' ? { notes: data.notes } : {}),
    ...(typeof data.sentToCoachAt === 'string' ? { sentToCoachAt: data.sentToCoachAt } : {}),
    ...(typeof data.reportId === 'string' ? { reportId: data.reportId } : {}),
    ...(typeof data.historyRecordId === 'string' ? { historyRecordId: data.historyRecordId } : {}),
    ...(() => {
      const a9 = sanitizeA9StoredDetails({
        answerSheetImage:
          typeof data.answerSheetImage === 'string' ? data.answerSheetImage : undefined,
        failedQuestions: Array.isArray(data.failedQuestions)
          ? (data.failedQuestions as FailedQuestionDetail[])
          : undefined,
        blankQuestions: Array.isArray(data.blankQuestions)
          ? (data.blankQuestions as BlankQuestionDetail[])
          : undefined,
        errorsByTopic: Array.isArray(data.errorsByTopic)
          ? (data.errorsByTopic as TopicErrorSummary[])
          : undefined,
      });
      return {
        ...(a9.answerSheetImage ? { answerSheetImage: a9.answerSheetImage } : {}),
        ...(a9.failedQuestions.length > 0 ? { failedQuestions: a9.failedQuestions } : {}),
        ...(a9.blankQuestions.length > 0 ? { blankQuestions: a9.blankQuestions } : {}),
        ...(a9.errorsByTopic.length > 0 ? { errorsByTopic: a9.errorsByTopic } : {}),
      };
    })(),
  };
}

function readLocalDateFlag(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocalDateFlag(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota
  }
}

export interface SaveSimulacroCorrectionInput {
  simulacroId: string | 'paper';
  customTitle?: string;
  totalQuestions: number;
  aciertos: number;
  fallos: number;
  blancas: number;
  notes: string;
  photos: string[];
  markSentToCoach: boolean;
  // Hoja A9 OCR / manual verification grid fields
  answerSheetImage?: string;
  failedQuestions?: FailedQuestionDetail[];
  blankQuestions?: BlankQuestionDetail[];
  errorsByTopic?: TopicErrorSummary[];
  blockStats?: Record<StudyBlockId, BlockStatEntry>;
  gradedAnswers?: AnswerChoice[];
}

export interface SaveSimulacroCorrectionResult {
  report: CoachSimulacroReportDoc;
  reportUrl: string;
  message: string;
  updatedSimulacro: OfficialPdfSimulacroRecord | null;
  syncedCloudReport: boolean;
}

export interface UseOfficialPdfSimulacrosParams {
  user: User | null;
  authReady: boolean;
  athleteName: string;
  shareCode?: string;
  weeklySchedule: WeeklyScheduleData | null;
  prefs: SimulacroCoachPrefs | undefined;
  onUpdatePrefs: (patch: Partial<SimulacroCoachPrefs>) => void;
  onRecordHistory: (params: {
    record: StudyHistoryRecord;
    wrongIds: string[];
    correctIds: string[];
  }) => Promise<void> | void;
  onUpdateHistory: (params: {
    record: StudyHistoryRecord;
    wrongIds: string[];
    correctIds: string[];
  }) => Promise<void> | void;
  onSyncCoachSnapshot?: () => Promise<unknown> | void;
  onPublishExamReview?: (reviewDoc: CoachExamReviewDoc) => Promise<void> | void;
}

export function useOfficialPdfSimulacros({
  user,
  authReady,
  athleteName,
  shareCode,
  weeklySchedule,
  prefs,
  onUpdatePrefs,
  onRecordHistory,
  onUpdateHistory,
  onSyncCoachSnapshot,
  onPublishExamReview,
}: UseOfficialPdfSimulacrosParams) {
  const cleanPrefs = useMemo(
    () => sanitizeSimulacroCoachPrefs(prefs ?? DEFAULT_SIMULACRO_COACH_PREFS),
    [prefs]
  );

  const [simulacros, setSimulacros] = useState<OfficialPdfSimulacroRecord[]>(() =>
    sortSimulacrosNewestFirst(loadLocalOfficialSimulacros())
  );
  const [loading, setLoading] = useState(false);
  const [correctionModalOpen, setCorrectionModalOpen] = useState(false);
  const [correctionModalTargetId, setCorrectionModalTargetId] = useState<string | null>(null);
  const [correctionModalStartA9, setCorrectionModalStartA9] = useState(false);
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() => {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') {
      return 'unsupported';
    }
    return Notification.permission;
  });

  const simulacrosRef = useRef(simulacros);
  simulacrosRef.current = simulacros;
  const autoOpenedForDateRef = useRef<string | null>(null);

  const updateList = useCallback(
    (updater: (prev: OfficialPdfSimulacroRecord[]) => OfficialPdfSimulacroRecord[]) => {
      setSimulacros((prev) => {
        const next = sortSimulacrosNewestFirst(updater(prev)).slice(0, 40);
        simulacrosRef.current = next;
        saveLocalOfficialSimulacros(next);
        return next;
      });
    },
    []
  );

  // One-time bounded fetch of users/{userId}/officialPdfSimulacros when signed in
  // (avoids unnecessary real-time listener read units while staying consistent across devices).
  const refreshFromFirestore = useCallback(async () => {
    if (!authReady || !user || isFirestoreQuotaPaused()) return;
    const colPath = `users/${user.uid}/officialPdfSimulacros`;
    setLoading(true);
    try {
      const snap = await raceWithFirestoreQuotaPause(
        getDocs(query(collection(db, colPath), where('userId', '==', user.uid), limit(40)))
      );
      const remoteMap = new Map<string, OfficialPdfSimulacroRecord>();
      snap.docs.forEach((docSnap) => {
        const parsed = parseRemoteSimulacroDoc(
          docSnap.id,
          docSnap.data() as Record<string, unknown>
        );
        if (parsed) remoteMap.set(parsed.id, parsed);
      });

      updateList((localList) => {
        const merged = new Map<string, OfficialPdfSimulacroRecord>();
        for (const item of localList) {
          merged.set(item.id, item);
        }
        for (const [id, remoteItem] of remoteMap.entries()) {
          const existing = merged.get(id);
          if (!existing) {
            merged.set(id, remoteItem);
          } else {
            // Prefer whichever record is newer or already corrected
            const remoteIsCorrected = remoteItem.status === 'corregido';
            const localIsCorrected = existing.status === 'corregido';
            if (remoteIsCorrected && !localIsCorrected) {
              merged.set(id, remoteItem);
            } else if (!remoteIsCorrected && localIsCorrected) {
              merged.set(id, existing);
            } else if (
              String(remoteItem.updatedAt || remoteItem.createdAt).localeCompare(
                String(existing.updatedAt || existing.createdAt)
              ) >= 0
            ) {
              merged.set(id, remoteItem);
            }
          }
        }
        return Array.from(merged.values());
      });
      clearFirestoreSyncError();
    } catch (error) {
      reportFirestoreError(error, OperationType.LIST, colPath);
    } finally {
      setLoading(false);
    }
  }, [authReady, user, updateList]);

  useEffect(() => {
    void refreshFromFirestore();
  }, [refreshFromFirestore]);

  const buildFirestoreCreatePayload = useCallback(
    (uid: string, rec: OfficialPdfSimulacroRecord) => {
      const payload: Record<string, unknown> = {
        userId: uid,
        number: Math.max(1, Math.min(100000, Math.round(rec.number))),
        title: String(rec.title || `Simulacro Oficial #${rec.number}`).slice(0, 140),
        examCode: String(rec.examCode || `Edupol sim-${rec.number}`).slice(0, 40),
        model: rec.model === 'B' ? 'B' : 'A',
        scopeLabel: String(rec.scopeLabel || 'Simulacro Oficial CNP').slice(0, 140),
        totalQuestions: Math.max(1, Math.min(150, Math.round(rec.totalQuestions || 100))),
        status: rec.status === 'corregido' ? 'corregido' : 'pendiente',
        questionIds: (rec.questionIds || []).slice(0, 150).map((q) => String(q).slice(0, 128)),
        questionsJson: String(rec.questionsJson || '[]').slice(0, 500000),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (typeof rec.aciertos === 'number') payload.aciertos = Math.round(rec.aciertos);
      if (typeof rec.fallos === 'number') payload.fallos = Math.round(rec.fallos);
      if (typeof rec.blancas === 'number') payload.blancas = Math.round(rec.blancas);
      if (typeof rec.nota === 'number') payload.nota = Number(rec.nota.toFixed(2));
      if (typeof rec.correctedAt === 'string' && rec.correctedAt) {
        payload.correctedAt = rec.correctedAt.slice(0, 40);
      }
      if (typeof rec.notes === 'string') {
        payload.notes = rec.notes.slice(0, 1000);
      }
      if (typeof rec.sentToCoachAt === 'string' && rec.sentToCoachAt) {
        payload.sentToCoachAt = rec.sentToCoachAt.slice(0, 40);
      }
      if (typeof rec.reportId === 'string' && rec.reportId.length >= 16) {
        payload.reportId = rec.reportId.slice(0, 64);
      }
      if (typeof rec.historyRecordId === 'string' && rec.historyRecordId) {
        payload.historyRecordId = rec.historyRecordId.slice(0, 128);
      }
      const a9 = sanitizeA9StoredDetails({
        answerSheetImage: rec.answerSheetImage,
        failedQuestions: rec.failedQuestions,
        blankQuestions: rec.blankQuestions,
        errorsByTopic: rec.errorsByTopic,
      });
      if (a9.answerSheetImage) payload.answerSheetImage = a9.answerSheetImage;
      if (a9.failedQuestions.length > 0) payload.failedQuestions = a9.failedQuestions;
      if (a9.blankQuestions.length > 0) payload.blankQuestions = a9.blankQuestions;
      if (a9.errorsByTopic.length > 0) payload.errorsByTopic = a9.errorsByTopic;
      return payload;
    },
    []
  );

  const saveGeneratedSimulacro = useCallback(
    async (pack: PaperSimulacroPack, simNumber: number): Promise<OfficialPdfSimulacroRecord> => {
      const record = buildOfficialPdfSimulacroRecordFromPack({
        pack,
        simNumber,
        userId: user?.uid,
      });
      updateList((prev) => [record, ...prev.filter((item) => item.id !== record.id)]);

      if (user && !isFirestoreQuotaPaused()) {
        const docPath = `users/${user.uid}/officialPdfSimulacros/${record.id}`;
        try {
          await raceWithFirestoreQuotaPause(
            setDoc(
              doc(db, `users/${user.uid}/officialPdfSimulacros`, record.id),
              buildFirestoreCreatePayload(user.uid, record)
            )
          );
          clearFirestoreSyncError();
        } catch (error) {
          reportFirestoreError(error, OperationType.CREATE, docPath);
        }
      }

      return record;
    },
    [user, updateList, buildFirestoreCreatePayload]
  );

  const updateOfficialSimulacroQuestions = useCallback(
    async (
      simId: string,
      updatedPack: PaperSimulacroPack
    ): Promise<OfficialPdfSimulacroRecord | null> => {
      const target = simulacrosRef.current.find((item) => item.id === simId);
      if (!target) return null;

      const nowIso = new Date().toISOString();
      const nextQuestionIds = updatedPack.questions
        .slice(0, 150)
        .map((q) => String(q.id).slice(0, 80));
      const nextQuestionsJson = serializePackQuestionsCompact(updatedPack.questions).slice(
        0,
        499000
      );
      const nextTotal = Math.max(1, Math.min(150, updatedPack.questions.length));

      const updatedRecord: OfficialPdfSimulacroRecord = {
        ...target,
        totalQuestions: nextTotal,
        questionIds: nextQuestionIds,
        questionsJson: nextQuestionsJson,
        updatedAt: nowIso,
      };

      // Persist immediately in React state + localStorage so edits are never lost
      updateList((prev) =>
        prev.map((item) => (item.id === simId ? updatedRecord : item))
      );

      if (user && !isFirestoreQuotaPaused()) {
        const docPath = `users/${user.uid}/officialPdfSimulacros/${simId}`;
        const simRef = doc(db, `users/${user.uid}/officialPdfSimulacros`, simId);
        const cloudSyncPromise = (async () => {
          try {
            try {
              await raceWithFirestoreQuotaPause(
                updateDoc(simRef, {
                  questionIds: nextQuestionIds,
                  questionsJson: nextQuestionsJson,
                  totalQuestions: nextTotal,
                  updatedAt: serverTimestamp(),
                })
              );
            } catch (updateErr) {
              // If the simulacro was created while offline or quota-paused and doesn't exist in Firestore yet,
              // create it cleanly instead of failing with NOT_FOUND.
              const msg =
                updateErr instanceof Error ? updateErr.message.toLowerCase() : String(updateErr).toLowerCase();
              if (msg.includes('not-found') || msg.includes('no document to update')) {
                await raceWithFirestoreQuotaPause(
                  setDoc(simRef, buildFirestoreCreatePayload(user.uid, updatedRecord))
                );
              } else {
                throw updateErr;
              }
            }
            clearFirestoreSyncError();
          } catch (error) {
            reportFirestoreError(error, OperationType.UPDATE, docPath);
          }
        })();

        // Cap UI wait at 600ms since local state + localStorage are already saved synchronously;
        // cloud sync continues cleanly in the background if network is slow or offline.
        await Promise.race([
          cloudSyncPromise,
          new Promise<void>((resolve) => {
            window.setTimeout(resolve, 600);
          }),
        ]);
      }

      return updatedRecord;
    },
    [user, updateList, buildFirestoreCreatePayload]
  );

  const deleteOfficialSimulacro = useCallback(
    async (simId: string) => {
      updateList((prev) => prev.filter((item) => item.id !== simId));
      if (user && !isFirestoreQuotaPaused()) {
        const docPath = `users/${user.uid}/officialPdfSimulacros/${simId}`;
        try {
          await raceWithFirestoreQuotaPause(
            deleteDoc(doc(db, `users/${user.uid}/officialPdfSimulacros`, simId))
          );
          clearFirestoreSyncError();
        } catch (error) {
          reportFirestoreError(error, OperationType.DELETE, docPath);
        }
      }
    },
    [user, updateList]
  );

  const saveCorrectionAndCreateReport = useCallback(
    async (input: SaveSimulacroCorrectionInput): Promise<SaveSimulacroCorrectionResult> => {
      const targetRecord =
        input.simulacroId !== 'paper'
          ? simulacrosRef.current.find((s) => s.id === input.simulacroId) || null
          : null;

      const totalQuestions = targetRecord
        ? targetRecord.totalQuestions
        : Math.max(1, Math.min(150, Math.round(input.totalQuestions || 100)));

      const check = validateAndComputeSimulacroCorrection({
        aciertos: input.aciertos,
        fallos: input.fallos,
        blancas: input.blancas,
        totalQuestions,
      });
      if (!check.valid) {
        throw new Error(check.error || 'Revisa los valores de aciertos, fallos y blancas.');
      }

      const nowIso = new Date().toISOString();
      const todayIso = getTodayISO();
      const title = targetRecord
        ? targetRecord.title
        : String(input.customTitle || '').trim().slice(0, 120) || 'Simulacro Oficial en papel';
      const cleanNotes = String(input.notes || '').trim().slice(0, 1000);
      const cleanPhotos = (input.photos || [])
        .filter((p): p is string => typeof p === 'string' && p.startsWith('data:image/'))
        .slice(0, MAX_SIMULACRO_REPORT_PHOTOS);

      const reportId =
        targetRecord?.reportId && targetRecord.reportId.length >= 16
          ? targetRecord.reportId
          : generateSecureReportId();
      const hadExistingReport = Boolean(targetRecord?.reportId && targetRecord.reportId === reportId);

      const a9Clean = sanitizeA9StoredDetails({
        answerSheetImage: input.answerSheetImage,
        failedQuestions: input.failedQuestions,
        blankQuestions: input.blankQuestions,
        errorsByTopic: input.errorsByTopic,
      });

      const report: CoachSimulacroReportDoc = {
        reportId,
        ownerId: user?.uid || 'local_preview',
        athleteName: String(athleteName || 'Opositor CNP').trim().slice(0, 80) || 'Opositor CNP',
        title,
        date: todayIso,
        model: targetRecord ? targetRecord.model : 'PAPEL',
        totalQuestions,
        aciertos: check.aciertos,
        fallos: check.fallos,
        blancas: check.blancas,
        nota: check.nota,
        notes: cleanNotes,
        photos: cleanPhotos,
        ...(a9Clean.answerSheetImage ? { answerSheetImage: a9Clean.answerSheetImage } : {}),
        ...(a9Clean.failedQuestions.length > 0 ? { failedQuestions: a9Clean.failedQuestions } : {}),
        ...(a9Clean.blankQuestions.length > 0 ? { blankQuestions: a9Clean.blankQuestions } : {}),
        ...(a9Clean.errorsByTopic.length > 0 ? { errorsByTopic: a9Clean.errorsByTopic } : {}),
      };

      // Always mirror locally so ?report=<id> works offline / in preview too
      saveLocalSimulacroReport(report);

      let syncedCloudReport = false;
      if (user && !isFirestoreQuotaPaused()) {
        const reportPath = `coachSimulacroReports/${reportId}`;
        const reportRef = doc(db, 'coachSimulacroReports', reportId);
        const optionalReportFields: Record<string, unknown> = {};
        if (a9Clean.answerSheetImage) optionalReportFields.answerSheetImage = a9Clean.answerSheetImage;
        if (a9Clean.failedQuestions.length > 0) optionalReportFields.failedQuestions = a9Clean.failedQuestions;
        if (a9Clean.blankQuestions.length > 0) optionalReportFields.blankQuestions = a9Clean.blankQuestions;
        if (a9Clean.errorsByTopic.length > 0) optionalReportFields.errorsByTopic = a9Clean.errorsByTopic;

        const createReportPayload = {
          reportId: report.reportId,
          ownerId: user.uid,
          athleteName: report.athleteName,
          title: report.title,
          date: report.date,
          model: report.model,
          totalQuestions: report.totalQuestions,
          aciertos: report.aciertos,
          fallos: report.fallos,
          blancas: report.blancas,
          nota: report.nota,
          notes: report.notes,
          photos: report.photos,
          ...optionalReportFields,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        const updateReportPayload = {
          athleteName: report.athleteName,
          title: report.title,
          date: report.date,
          model: report.model,
          totalQuestions: report.totalQuestions,
          aciertos: report.aciertos,
          fallos: report.fallos,
          blancas: report.blancas,
          nota: report.nota,
          notes: report.notes,
          photos: report.photos,
          ...optionalReportFields,
          updatedAt: serverTimestamp(),
        };

        try {
          if (hadExistingReport) {
            try {
              await raceWithFirestoreQuotaPause(updateDoc(reportRef, updateReportPayload));
            } catch {
              await raceWithFirestoreQuotaPause(setDoc(reportRef, createReportPayload));
            }
          } else {
            await raceWithFirestoreQuotaPause(setDoc(reportRef, createReportPayload));
          }
          syncedCloudReport = true;
          clearFirestoreSyncError();
        } catch (error) {
          reportFirestoreError(error, OperationType.WRITE, reportPath);
        }
      }

      // Record or update in general studyHistory
      const historyRecord = buildStudyHistoryRecordFromPaperCorrection({
        recordId: targetRecord?.historyRecordId,
        title,
        dateIso: nowIso,
        totalQuestions,
        aciertos: check.aciertos,
        fallos: check.fallos,
        blancas: check.blancas,
        nota: check.nota,
        reportId,
        blockStats: input.blockStats,
      });

      if (targetRecord?.historyRecordId) {
        await onUpdateHistory({
          record: historyRecord,
          wrongIds: [],
          correctIds: [],
        });
      } else {
        await onRecordHistory({
          record: historyRecord,
          wrongIds: [],
          correctIds: [],
        });
      }

      // Publish full question-by-question review (with Hoja A9 image & topic breakdown) to Vista Preparador (?coach=)
      if (targetRecord && Array.isArray(input.gradedAnswers) && onPublishExamReview) {
        const pack = reconstructPaperSimulacroPack(targetRecord, athleteName);
        if (pack) {
          const summary = gradeA9AgainstSimulacro(input.gradedAnswers, pack);
          const reviewDoc = buildPaperSimulacroExamReviewDoc({
            examId: historyRecord.id,
            ownerId: user?.uid || 'local_preview',
            shareCode: shareCode || '',
            date: nowIso,
            label: historyRecord.label,
            pack,
            answers: input.gradedAnswers,
            summary,
            answerSheetImage: a9Clean.answerSheetImage,
            reportId,
            notes: cleanNotes,
          });
          await onPublishExamReview(reviewDoc);
        }
      }

      // Update OfficialPdfSimulacroRecord status -> 'corregido'
      let updatedSimulacro: OfficialPdfSimulacroRecord | null = null;
      if (targetRecord) {
        updatedSimulacro = {
          ...targetRecord,
          status: 'corregido',
          aciertos: check.aciertos,
          fallos: check.fallos,
          blancas: check.blancas,
          nota: check.nota,
          correctedAt: nowIso,
          notes: cleanNotes,
          sentToCoachAt: input.markSentToCoach ? nowIso : targetRecord.sentToCoachAt,
          reportId,
          historyRecordId: historyRecord.id,
          updatedAt: nowIso,
          ...(a9Clean.answerSheetImage ? { answerSheetImage: a9Clean.answerSheetImage } : {}),
          ...(a9Clean.failedQuestions.length > 0 ? { failedQuestions: a9Clean.failedQuestions } : {}),
          ...(a9Clean.blankQuestions.length > 0 ? { blankQuestions: a9Clean.blankQuestions } : {}),
          ...(a9Clean.errorsByTopic.length > 0 ? { errorsByTopic: a9Clean.errorsByTopic } : {}),
        };

        updateList((prev) =>
          prev.map((item) => (item.id === targetRecord.id ? updatedSimulacro! : item))
        );

        if (user && !isFirestoreQuotaPaused()) {
          const simRef = doc(db, `users/${user.uid}/officialPdfSimulacros`, targetRecord.id);
          const simPath = `users/${user.uid}/officialPdfSimulacros/${targetRecord.id}`;
          const updateFields: Record<string, unknown> = {
            status: 'corregido',
            aciertos: check.aciertos,
            fallos: check.fallos,
            blancas: check.blancas,
            nota: check.nota,
            correctedAt: nowIso.slice(0, 40),
            notes: cleanNotes,
            reportId,
            historyRecordId: historyRecord.id,
            updatedAt: serverTimestamp(),
          };
          if (updatedSimulacro.sentToCoachAt) {
            updateFields.sentToCoachAt = updatedSimulacro.sentToCoachAt.slice(0, 40);
          }
          if (a9Clean.answerSheetImage) {
            updateFields.answerSheetImage = a9Clean.answerSheetImage;
          }
          if (a9Clean.failedQuestions.length > 0) {
            updateFields.failedQuestions = a9Clean.failedQuestions;
          }
          if (a9Clean.blankQuestions.length > 0) {
            updateFields.blankQuestions = a9Clean.blankQuestions;
          }
          if (a9Clean.errorsByTopic.length > 0) {
            updateFields.errorsByTopic = a9Clean.errorsByTopic;
          }

          try {
            try {
              await raceWithFirestoreQuotaPause(updateDoc(simRef, updateFields));
            } catch {
              await raceWithFirestoreQuotaPause(
                setDoc(simRef, buildFirestoreCreatePayload(user.uid, updatedSimulacro))
              );
            }
            clearFirestoreSyncError();
          } catch (error) {
            reportFirestoreError(error, OperationType.UPDATE, simPath);
          }
        }
      }

      // Resync coachSnapshot so trainer dashboard reflects the new simulacro immediately
      if (onSyncCoachSnapshot) {
        window.setTimeout(() => {
          void onSyncCoachSnapshot();
        }, 350);
      }

      const reportUrl = buildSimulacroReportUrl(reportId);
      const message = formatOfficialSimulacroRaulMessage({
        title,
        date: todayIso,
        aciertos: check.aciertos,
        fallos: check.fallos,
        blancas: check.blancas,
        nota: check.nota,
        notes: cleanNotes,
        errorsByTopic: a9Clean.errorsByTopic,
        reportUrl,
      });

      return {
        report,
        reportUrl,
        message,
        updatedSimulacro,
        syncedCloudReport,
      };
    },
    [
      user,
      athleteName,
      shareCode,
      onRecordHistory,
      onUpdateHistory,
      onSyncCoachSnapshot,
      onPublishExamReview,
      updateList,
      buildFirestoreCreatePayload,
    ]
  );

  const todayIso = getTodayISO();
  const todayCorrectionSlot: TodayCorrectionSlot = useMemo(
    () =>
      resolveTodayCorrectionTime(
        weeklySchedule,
        todayIso,
        cleanPrefs.defaultCorrectionTime
      ),
    [weeklySchedule, todayIso, cleanPrefs.defaultCorrectionTime]
  );

  const latestPendingSimulacro = useMemo(
    () => simulacros.find((s) => s.status === 'pendiente') || null,
    [simulacros]
  );

  const openCorrectionModal = useCallback(
    (simId?: string | null, options?: { startWithA9?: boolean }) => {
      setCorrectionModalTargetId(simId ?? null);
      setCorrectionModalStartA9(Boolean(options?.startWithA9));
      setCorrectionModalOpen(true);
    },
    []
  );

  const closeCorrectionModal = useCallback((dismissForToday = false) => {
    setCorrectionModalOpen(false);
    setCorrectionModalStartA9(false);
    if (dismissForToday) {
      writeLocalDateFlag(SIMULACRO_ALARM_DISMISSED_KEY, getTodayISO());
    }
  }, []);

  const requestCorrectionAlarmToggle = useCallback(
    async (enabled: boolean) => {
      if (enabled && typeof window !== 'undefined' && typeof Notification !== 'undefined') {
        if (Notification.permission === 'default') {
          try {
            const result = await Notification.requestPermission();
            setNotificationPermission(result);
          } catch {
            // Ignore browser permission rejection
          }
        } else {
          setNotificationPermission(Notification.permission);
        }
      }
      onUpdatePrefs({ alarmEnabled: enabled });
    },
    [onUpdatePrefs]
  );

  // Schedule-aware periodic alarm & initial check when app opens
  useEffect(() => {
    if (!cleanPrefs.alarmEnabled) return;

    const evaluateAlarm = () => {
      const now = new Date();
      const currentTodayIso = getTodayISO();
      const nowMinutes = now.getHours() * 60 + now.getMinutes();
      const slot = resolveTodayCorrectionTime(
        weeklySchedule,
        currentTodayIso,
        cleanPrefs.defaultCorrectionTime
      );
      const pending = simulacrosRef.current.find((s) => s.status === 'pendiente') || null;
      const hasCorrectedToday = simulacrosRef.current.some(
        (s) => s.status === 'corregido' && String(s.correctedAt || '').slice(0, 10) === currentTodayIso
      );

      const shouldFire = shouldTriggerCorrectionReminder({
        alarmEnabled: cleanPrefs.alarmEnabled,
        nowMinutesOfDay: nowMinutes,
        targetMinutesOfDay: slot.minutesOfDay,
        todayIso: currentTodayIso,
        hasPendingSimulacro: Boolean(pending),
        lastDismissedDate: readLocalDateFlag(SIMULACRO_ALARM_DISMISSED_KEY),
        hasCorrectedToday,
      });

      if (!shouldFire || !pending) return;

      // 1. Fire browser Notification once per day when granted
      if (
        typeof window !== 'undefined' &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted' &&
        readLocalDateFlag(SIMULACRO_ALARM_NOTIFIED_KEY) !== currentTodayIso
      ) {
        try {
          writeLocalDateFlag(SIMULACRO_ALARM_NOTIFIED_KEY, currentTodayIso);
          const notif = new Notification('Hora de corregir tu simulacro CNP', {
            body: 'Registra aciertos, fallos, blancas y envíaselo a Raúl',
            tag: `plan-cnp-simulacro-correction-${currentTodayIso}`,
          });
          notif.onclick = () => {
            try {
              window.focus();
            } catch {
              // Ignore
            }
            setCorrectionModalTargetId(pending.id);
            setCorrectionModalOpen(true);
            notif.close();
          };
        } catch {
          // Ignore Notification constructor errors in restricted environments
        }
      }

      // 2. Auto-open correction modal once per day (unless user dismissed "Más tarde")
      if (autoOpenedForDateRef.current !== currentTodayIso) {
        autoOpenedForDateRef.current = currentTodayIso;
        setCorrectionModalTargetId(pending.id);
        setCorrectionModalOpen(true);
      }
    };

    evaluateAlarm();
    const timer = window.setInterval(evaluateAlarm, 60_000);
    return () => window.clearInterval(timer);
  }, [
    cleanPrefs.alarmEnabled,
    cleanPrefs.defaultCorrectionTime,
    weeklySchedule,
    simulacros.length,
  ]);

  return {
    simulacros,
    loading,
    prefs: cleanPrefs,
    updatePrefs: onUpdatePrefs,
    todayCorrectionSlot,
    latestPendingSimulacro,
    notificationPermission,
    correctionModalOpen,
    correctionModalTargetId,
    correctionModalStartA9,
    openCorrectionModal,
    closeCorrectionModal,
    requestCorrectionAlarmToggle,
    saveGeneratedSimulacro,
    updateOfficialSimulacroQuestions,
    deleteOfficialSimulacro,
    saveCorrectionAndCreateReport,
    refreshFromFirestore,
  };
}
