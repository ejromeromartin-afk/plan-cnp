import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Brain,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Database,
  FileCheck2,
  FileText,
  FolderInput,
  FolderOpen,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { computeGeneralSimulacroStats, INTERNAL_COMPAT_CUTOFF } from '../utils/studyStats';
import { BLOQUE_INFO, TEMARIO } from '../data/studyData';
import { invalidateDriveAccessToken } from '../lib/firebase';
import {
  fetchDrivePdfBytes,
  fetchTemarioEdupolPdfs,
  type DriveBrowserItem,
  type DriveFolderOption,
} from '../lib/googleDrive';
import {
  buildLocalAuditedFallbackPayloads,
  ensurePdfFilename,
} from '../utils/driveBankPicker';
import {
  blobToBase64,
  clearSavedLocalPdfs,
  getLocalPdfBlob,
  importLocalPdfFolder,
  loadSavedLocalPdfs,
  removeLocalPdfById,
} from '../lib/localPdfLibrary';
import { getCachedDrivePdfRecord } from '../lib/drivePdfCache';
import {
  CURRENT_AUDIT_VERSION,
  type ActiveStudyQuiz,
  type DriveTemarioIndex,
  type StudyBlockId,
  type StudyHistoryRecord,
  type StudyMode,
  type StudyQuestion,
  type StudyQuizConfig,
  type StudyScope,
  type StudyStateData,
  type StudyTimerMode,
} from '../types/study';
import type { WeeklyScheduleData } from '../types/schedule';
import type { DayKey } from '../types/training';
import {
  extractTextFromPdfFile,
  preparePdfForMultimodalAi,
} from '../lib/pdfTextExtractor';
import {
  resolveFallbackTema,
  type BankPdfImportMode,
} from '../utils/bankPdfImport';
import {
  formatDraftFechaAnalisis,
  parseDraftPreguntasJson,
  type ExternalExamDraft,
} from '../utils/examDraftInbox';
import {
  buildStagedImportItems,
  preCleanCandidateQuestion,
  type AuditedImportItemPayload,
  type PreCleanedCandidate,
  type StagedImportQuestion,
} from '../utils/importAuditPipeline';
import { parseTestQuestionsFromPdfText } from '../utils/localBankPdfParser';
import {
  buildDriveTemarioIndex,
  driveTemarioIndexToPdfFiles,
  formatDriveSyncStatus,
  shouldRunDriveAutoSync,
} from '../utils/driveTemarioSync';
import {
  buildTemaToDriveMap,
  filterTemarioPdfs,
  type DrivePdfFile,
} from '../utils/driveTopicMatcher';
import {
  isDriveSourceQuestion,
  type DriveBankSyncMeta,
} from '../utils/driveAppsScriptBank';
import type { AutoBankReauditController } from '../hooks/useAutoBankReaudit';
import type { AddSingleQuestionInput } from '../hooks/useStudyStore';
import {
  applyQuestionTopicMove,
  applyQuestionUpdateToActiveQuiz,
  formatQuestionDestinationLabel,
} from '../utils/quizQuestionReassign';
import {
  buildStudyQuizQuestions,
  evaluateStudyQuiz,
  removeQuestionFromActiveQuiz,
} from '../utils/studyEngine';
import { getCorrectOptionIndex } from '../utils/studyQuestionV2';
import {
  applyTopicVerificationVerdicts,
  isTopicVerified,
  pickPendingTopicVerificationBatch,
  type TopicVerificationVerdict,
} from '../utils/topicClassifier';
import {
  buildForgettingCurveDataset,
  type TopicTouchMap,
  type TopicTouchSource,
} from '../utils/forgettingCurve';
import {
  resolveActiveTodayTopic,
  resolveTodayStudyPlan,
} from '../utils/todayStudyPlan';
import { getDayKeyFromDate, getTodayISO } from '../utils/trainingMath';
import { StudyBankView } from './StudyBankView';
import { StudyDriveBankPickerModal } from './StudyDriveBankPickerModal';
import {
  StudyDriveSyncPanel,
  type GeneratedQuestionDraft,
} from './StudyDriveSyncPanel';
import { StudyForgettingCurveCard } from './StudyForgettingCurveCard';
import { StudyPaperSimulacroCard } from './StudyPaperSimulacroCard';
import type { PaperSimulacroPack } from '../utils/paperSimulacroBuilder';
import type {
  OfficialPdfSimulacroRecord,
  SimulacroCoachPrefs,
  TodayCorrectionSlot,
} from '../utils/officialPdfSimulacros';
import {
  StudyPdfDualUploader,
  type BankPdfImportProgress,
  type BankPdfImportSummary,
} from './StudyPdfDualUploader';
import { StudyImportStagingModal } from './StudyImportStagingModal';
import { StudyPdfViewerModal } from './StudyPdfViewerModal';
import { StudyPsicosView } from './StudyPsicosView';
import { StudyQuestionEditModal } from './StudyQuestionEditModal';
import { StudyQuizView } from './StudyQuizView';
import { TodayTestConfigModal } from './TodayTestConfigModal';
import type { PsicoHistoryRecord } from '../data/psicosData';

type StudySubTab = 'test' | 'psicos' | 'banco' | 'temario' | 'stats';

interface StudyWorkspaceProps {
  studyState: StudyStateData;
  allQuestions: StudyQuestion[];
  customQuestions: StudyQuestion[];
  excludedQuestions?: StudyQuestion[];
  history: StudyHistoryRecord[];
  weeklySchedule: WeeklyScheduleData;
  customTopics: Partial<Record<DayKey, number>>;
  topicTouchMap: TopicTouchMap;
  onRecordTopicTouches: (
    topicNums: number[],
    source: TopicTouchSource,
    accuracy?: number
  ) => void;
  onRegisterHistoricalTopics?: (params: {
    topicNums: number[];
    studiedDateIso: string;
    reviewsCount: number;
  }) => void;
  onRemoveTopicFromCurve?: (temaNum: number) => void;
  onToggleTopicRead: (temaNum: number, source?: TopicTouchSource) => boolean;
  onSaveDriveTemarioIndex: (index: DriveTemarioIndex | null) => void;
  driveSyncNonce: number;
  onResetTopicTouches: () => void;
  onSelectDailyTopic: (dayKey: DayKey, topicNum: number) => void;
  onConsumePrintableSimNumber: () => number;
  onSetPrintableSimCounter: (nextLastUsed: number) => void;
  officialSimulacros?: OfficialPdfSimulacroRecord[];
  officialSimulacrosLoading?: boolean;
  simulacroCoachPrefs?: SimulacroCoachPrefs;
  todayCorrectionSlot?: TodayCorrectionSlot;
  notificationPermission?: NotificationPermission | 'unsupported';
  onSimulacroGenerated?: (pack: PaperSimulacroPack, simNumber: number) => Promise<unknown> | void;
  onUpdateSimulacroQuestions?: (
    simId: string,
    updatedPack: PaperSimulacroPack
  ) => Promise<OfficialPdfSimulacroRecord | null> | void;
  onOpenCorrectionModal?: (simId?: string | null, options?: { startWithA9?: boolean }) => void;
  onToggleCorrectionAlarm?: (enabled: boolean) => Promise<void> | void;
  onUpdateSimulacroCoachPrefs?: (patch: Partial<SimulacroCoachPrefs>) => void;
  onToggleFav: (id: string) => void;
  onMarkDominated: (id: string) => void;
  onRecordQuizCompletion: (params: {
    record: StudyHistoryRecord;
    wrongIds: string[];
    correctIds: string[];
    wrongTopicsSummary?: Array<{ tema: number; count: number; title?: string }>;
    questions?: StudyQuestion[];
    answers?: Array<number | null>;
    dudas?: boolean[];
  }) => Promise<void>;
  onUpdateQuizCompletionRecord?: (params: {
    record: StudyHistoryRecord;
    wrongIds: string[];
    correctIds: string[];
  }) => Promise<void>;
  onAddSingleQuestion: (
    input: AddSingleQuestionInput
  ) => Promise<{ added: boolean; duplicate?: boolean }>;
  onAddGeneratedQuestionsBatch: (
    items: Array<AddSingleQuestionInput | GeneratedQuestionDraft>
  ) => Promise<{ added: number; duplicates: number }>;
  onImportUniversalText: (
    rawText: string,
    sourceLabel?: string
  ) => Promise<{ added: number; duplicates: number; skipped: number; restoredBackup: boolean }>;
  onUpdateQuestion: (
    updated: StudyQuestion
  ) => Promise<{ ok: boolean; syncedToCloud: boolean; errorMessage?: string }>;
  onBatchUpdateQuestions: (
    updates: StudyQuestion[]
  ) => Promise<{ ok: boolean; updatedCount: number; syncedToCloud: boolean; errorMessage?: string }>;
  onReclassifyBankTopicsLocally?: (options?: {
    forceAll?: boolean;
  }) => Promise<{
    nextQuestions: StudyQuestion[];
    movedCount: number;
    locallyConfirmedCount: number;
  }>;
  onApplyTopicVerificationUpdates?: (
    updates: StudyQuestion[]
  ) => Promise<{ nextQuestions: StudyQuestion[]; updatedCount: number }>;
  onExcludeQuestion?: (q: StudyQuestion) => Promise<void>;
  onRestoreExcludedQuestion?: (questionId: string) => Promise<void>;
  onDeleteQuestion: (q: StudyQuestion) => Promise<void>;
  onClearQuestionBank: () => Promise<{ deletedCount: number }>;
  onApplyBankReaudit: (plan: {
    updates: StudyQuestion[];
    deleteIds: string[];
  }) => Promise<{
    ok: boolean;
    updatedCount: number;
    deletedCount: number;
    syncedToCloud: boolean;
    errorMessage?: string;
  }>;
  autoReaudit?: AutoBankReauditController;
  onDeleteHistoryRecord: (id: string) => Promise<void>;
  onBuildFullBackupPayload: () => Record<string, unknown>;
  driveAccessToken: string | null;
  cachedDriveFileIds?: ReadonlySet<string>;
  driveAutoSyncing?: boolean;
  drivePrecaching?: boolean;
  onMarkDriveFileCached?: (fileId: string) => void;
  authLoading: boolean;
  processedDriveFiles: Record<string, { count: number; ts: number }>;
  driveBankMeta?: DriveBankSyncMeta | null;
  driveBankSyncing?: boolean;
  driveBankSyncError?: string | null;
  onSyncDriveBank?: () => Promise<{
    ok: boolean;
    addedCount: number;
    duplicateCount: number;
    totalLoaded: number;
    meta: DriveBankSyncMeta | null;
    errorMessage?: string;
  }>;
  onMarkDriveFileProcessed: (fileId: string, addedCount: number) => void;
  onConnectGoogleDrive: (forceConsent?: boolean) => Promise<string | null>;
  onShareTopicRead?: (temaNum: number, temaTitle: string) => void;
  onShareCompletedQuiz?: (params: {
    record: StudyHistoryRecord;
    wrongTopicsSummary?: Array<{ tema: number; count: number; title?: string }>;
    questions: StudyQuestion[];
    answers: Array<number | null>;
    dudas: boolean[];
  }) => void;
  pendingRaulTopicNum?: number | null;
  raulTopicSentEvent?: { temaNum: number; nonce: number } | null;
  onSharePsicoResult?: (record: PsicoHistoryRecord) => void;
  pendingExamDrafts?: ExternalExamDraft[];
  updatingDraftId?: string | null;
  requestedDraftToReview?: ExternalExamDraft | null;
  onClearRequestedDraft?: () => void;
  onMarkExamDraftStatus?: (
    draftId: string,
    nextStatus: 'IMPORTADO' | 'DESCARTADO'
  ) => Promise<boolean>;
  onToast: (msg: string) => void;
}

export const StudyWorkspace: React.FC<StudyWorkspaceProps> = ({
  studyState,
  allQuestions,
  customQuestions,
  excludedQuestions = [],
  history,
  weeklySchedule,
  customTopics,
  topicTouchMap,
  onRecordTopicTouches,
  onRegisterHistoricalTopics,
  onRemoveTopicFromCurve,
  onToggleTopicRead,
  onSaveDriveTemarioIndex,
  driveSyncNonce,
  onResetTopicTouches,
  onSelectDailyTopic,
  onConsumePrintableSimNumber,
  onSetPrintableSimCounter,
  officialSimulacros = [],
  officialSimulacrosLoading = false,
  simulacroCoachPrefs,
  todayCorrectionSlot,
  notificationPermission,
  onSimulacroGenerated,
  onUpdateSimulacroQuestions,
  onOpenCorrectionModal,
  onToggleCorrectionAlarm,
  onUpdateSimulacroCoachPrefs,
  onToggleFav,
  onMarkDominated,
  onRecordQuizCompletion,
  onUpdateQuizCompletionRecord,
  onAddSingleQuestion,
  onAddGeneratedQuestionsBatch,
  onImportUniversalText,
  onUpdateQuestion,
  onBatchUpdateQuestions,
  onReclassifyBankTopicsLocally,
  onApplyTopicVerificationUpdates,
  onExcludeQuestion,
  onRestoreExcludedQuestion,
  onDeleteQuestion,
  onClearQuestionBank,
  onApplyBankReaudit,
  autoReaudit,
  onDeleteHistoryRecord,
  onBuildFullBackupPayload,
  driveAccessToken,
  cachedDriveFileIds,
  driveAutoSyncing = false,
  drivePrecaching = false,
  onMarkDriveFileCached,
  authLoading,
  processedDriveFiles,
  driveBankMeta = null,
  driveBankSyncing = false,
  driveBankSyncError = null,
  onSyncDriveBank,
  onMarkDriveFileProcessed,
  onConnectGoogleDrive,
  onShareTopicRead,
  onShareCompletedQuiz,
  pendingRaulTopicNum = null,
  raulTopicSentEvent = null,
  onSharePsicoResult,
  pendingExamDrafts = [],
  updatingDraftId = null,
  requestedDraftToReview = null,
  onClearRequestedDraft,
  onMarkExamDraftStatus,
  onToast,
}) => {
  const [subTab, setSubTab] = useState<StudySubTab>('test');
  const [showTemarioManageTools, setShowTemarioManageTools] = useState(false);
  const [showTodayTestModal, setShowTodayTestModal] = useState(false);
  const [editingQuizQuestion, setEditingQuizQuestion] = useState<StudyQuestion | null>(null);
  const [activeQuiz, setActiveQuiz] = useState<ActiveStudyQuiz | null>(null);
  const [topicVerifyGate, setTopicVerifyGate] = useState<{
    active: boolean;
    label: string;
    checked: number;
    total: number;
    moved: number;
  } | null>(null);
  const topicVerifyInFlightRef = useRef(false);

  // Google Drive TEMARIO EDUPOL state (hydrated immediately from Firestore/local driveTemarioIndex)
  const [driveFiles, setDriveFiles] = useState<DrivePdfFile[]>(() =>
    driveTemarioIndexToPdfFiles(studyState.driveTemarioIndex)
  );
  const [driveFolderId, setDriveFolderId] = useState<string | null>(() => {
    if (studyState.driveTemarioIndex?.folderId) {
      return studyState.driveTemarioIndex.folderId;
    }
    try {
      return window.localStorage.getItem('plan_cnp_drive_folder_id');
    } catch {
      return null;
    }
  });
  const [driveFolderName, setDriveFolderName] = useState<string | null>(() => {
    if (studyState.driveTemarioIndex?.folderName) {
      return studyState.driveTemarioIndex.folderName;
    }
    try {
      return window.localStorage.getItem('plan_cnp_drive_folder_name') || 'TEMARIO EDUPOL';
    } catch {
      return 'TEMARIO EDUPOL';
    }
  });
  const [driveLastSyncedAt, setDriveLastSyncedAt] = useState<string | null>(
    () => studyState.driveTemarioIndex?.lastSyncedAt || null
  );
  const [driveTokenExpired, setDriveTokenExpired] = useState(false);
  const driveLastSyncedAtRef = useRef<string | null>(driveLastSyncedAt);
  driveLastSyncedAtRef.current = driveLastSyncedAt;
  const driveSyncInFlightRef = useRef(false);
  const [driveRootFolders, setDriveRootFolders] = useState<DriveFolderOption[]>([]);
  const [driveScannedFoldersCount, setDriveScannedFoldersCount] = useState(0);
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [driveEnableUrl, setDriveEnableUrl] = useState<string | null>(null);
  const [generatingFileId, setGeneratingFileId] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{
    current: number;
    total: number;
    addedTotal: number;
  } | null>(null);
  const [viewingPdf, setViewingPdf] = useState<{
    file: DrivePdfFile;
    temaNum: number | null;
    temaTitle: string;
    directPdfBytes?: Uint8Array | null;
  } | null>(null);
  const pendingLocalTemaRef = useRef<{ num: number; title: string } | null>(null);

  const recordTopicTouches = onRecordTopicTouches;

  // Local TEMARIO EDUPOL state (zero-popup G:\Mi unidad\TEMARIO EDUPOL persisted in IndexedDB)
  const [localPdfFiles, setLocalPdfFiles] = useState<DrivePdfFile[]>([]);
  const [localFolderName, setLocalFolderName] = useState<string>('TEMARIO EDUPOL');
  const [localImporting, setLocalImporting] = useState(false);
  const localFilesInputRef = useRef<HTMLInputElement | null>(null);
  const localFolderInputRef = useRef<HTMLInputElement | null>(null);

  // Direct PDF -> Question Bank importer state (3-phase clean + BOE 2026 audit + Staging)
  const [bankPdfImporting, setBankPdfImporting] = useState(false);
  const [bankPdfProgress, setBankPdfProgress] = useState<BankPdfImportProgress | null>(null);
  const [lastBankPdfImport, setLastBankPdfImport] = useState<BankPdfImportSummary | null>(null);
  const [stagingSession, setStagingSession] = useState<{
    draftId?: string;
    items: StagedImportQuestion[];
    fileNames: string[];
    filesProcessed: number;
    errors: number;
    onAfterConfirm?: (addedCount: number) => Promise<void> | void;
  } | null>(null);
  const [stagingCommitting, setStagingCommitting] = useState(false);
  const [driveBankPickerConfig, setDriveBankPickerConfig] = useState<{
    temaOverride: number | null;
    mode: BankPdfImportMode;
  } | null>(null);

  const setLocalFolderInputNode = useCallback((el: HTMLInputElement | null) => {
    localFolderInputRef.current = el;
    if (el) {
      el.setAttribute('webkitdirectory', '');
      el.setAttribute('directory', '');
    }
  }, []);

  useEffect(() => {
    let active = true;
    void loadSavedLocalPdfs().then((res) => {
      if (!active) return;
      setLocalFolderName(res.folderName);
      setLocalPdfFiles(res.pdfs);
    });
    return () => {
      active = false;
    };
  }, []);

  // Quiz configurator state
  const [config, setConfig] = useState<StudyQuizConfig>({
    scope: 'general',
    bloque: 'A',
    temas: [1],
    count: 20,
    mode: 'simulacro',
    timerMode: 'oficial',
    customMins: 30,
    sourceFilter: 'all',
  });
  const driveSourceCount = useMemo(
    () => allQuestions.filter((q) => isDriveSourceQuestion(q)).length,
    [allQuestions]
  );
  const [customCountMode, setCustomCountMode] = useState(false);
  const [customCountInput, setCustomCountInput] = useState('15');
  const [customCountError, setCustomCountError] = useState<string | null>(null);

  // Temario filter
  const [temarioSearch, setTemarioSearch] = useState('');
  const [temarioBlock, setTemarioBlock] = useState<'ALL' | StudyBlockId>('ALL');

  // Unified Temario PDF list combining Google Drive TEMARIO EDUPOL + local Temario PDFs (strictly excluding Question Bank / Test PDFs)
  const availablePdfs = useMemo<DrivePdfFile[]>(() => {
    const cleanDrive = filterTemarioPdfs(driveFiles).temario;
    const cleanLocal = filterTemarioPdfs(localPdfFiles).temario;
    if (cleanDrive.length === 0) return cleanLocal;
    if (cleanLocal.length === 0) return cleanDrive;
    const seenIds = new Set(cleanDrive.map((f) => f.id));
    const seenNames = new Set(cleanDrive.map((f) => f.name.toLowerCase()));
    const merged: DrivePdfFile[] = [...cleanDrive];
    for (const lf of cleanLocal) {
      if (!seenIds.has(lf.id) && !seenNames.has(lf.name.toLowerCase())) {
        merged.push(lf);
      }
    }
    return merged;
  }, [driveFiles, localPdfFiles]);

  const temaToDriveMap = useMemo(() => buildTemaToDriveMap(availablePdfs), [availablePdfs]);

  const todayIso = getTodayISO();
  const todayDayKey = getDayKeyFromDate(todayIso);
  const todayStudyPlan = useMemo(
    () =>
      resolveTodayStudyPlan({
        dayKey: todayDayKey,
        todayIso,
        weeklySchedule,
        customTopics,
      }),
    [todayDayKey, todayIso, weeklySchedule, customTopics]
  );

  // Hydrate Drive Temario folder + mapped 1..45 PDFs immediately whenever Firestore/local index updates
  useEffect(() => {
    const idx = studyState.driveTemarioIndex;
    if (!idx) return;
    setDriveFolderId(idx.folderId);
    setDriveFolderName(idx.folderName);
    setDriveLastSyncedAt(idx.lastSyncedAt || null);
    const hydrated = driveTemarioIndexToPdfFiles(idx);
    if (hydrated.length > 0) {
      setDriveFiles(hydrated);
    }
    try {
      window.localStorage.setItem('plan_cnp_drive_folder_id', idx.folderId);
      window.localStorage.setItem('plan_cnp_drive_folder_name', idx.folderName);
    } catch {
      // Ignore storage quota errors
    }
  }, [studyState.driveTemarioIndex]);

  useEffect(() => {
    if (driveAccessToken) {
      setDriveTokenExpired(false);
    }
  }, [driveAccessToken]);

  const isTemaRead = useCallback(
    (temaNum: number): boolean => {
      const key = String(temaNum);
      const explicit = studyState.readTopics?.[key];
      if (typeof explicit === 'boolean') return explicit;
      return false;
    },
    [studyState.readTopics]
  );

  const readTopicsCount = useMemo(
    () => TEMARIO.filter((t) => isTemaRead(t.num)).length,
    [isTemaRead]
  );

  const todayReadCount = useMemo(
    () => todayStudyPlan.topicsForToday.filter((t) => isTemaRead(t.num)).length,
    [todayStudyPlan.topicsForToday, isTemaRead]
  );

  const [manualTodayTopicNum, setManualTodayTopicNum] = useState<number | null>(null);
  const [localHoldTopicNum, setLocalHoldTopicNum] = useState<number | null>(null);
  const lastHandledRaulEventNonceRef = useRef<number>(0);

  const activeTodayState = useMemo(
    () =>
      resolveActiveTodayTopic({
        topicsForToday: todayStudyPlan.topicsForToday,
        readTopics: studyState.readTopics,
        holdTopicNum: pendingRaulTopicNum ?? localHoldTopicNum,
        manualTopicNum: manualTodayTopicNum,
      }),
    [
      todayStudyPlan.topicsForToday,
      studyState.readTopics,
      pendingRaulTopicNum,
      localHoldTopicNum,
      manualTodayTopicNum,
    ]
  );
  const activeTodayTopic = activeTodayState.activeTopic;

  useEffect(() => {
    if (!raulTopicSentEvent) return;
    if (raulTopicSentEvent.nonce <= lastHandledRaulEventNonceRef.current) return;
    lastHandledRaulEventNonceRef.current = raulTopicSentEvent.nonce;

    setLocalHoldTopicNum(null);
    setManualTodayTopicNum(null);

    if (todayStudyPlan.topicsForToday.length > 1) {
      const nextUnread = todayStudyPlan.topicsForToday.find(
        (t) => t.num !== raulTopicSentEvent.temaNum && !isTemaRead(t.num)
      );
      if (nextUnread) {
        onToast(`Siguiente tema de hoy: Tema ${nextUnread.num} · ${nextUnread.titulo}`);
      } else {
        onToast(
          `¡Todos los temas de hoy (${todayStudyPlan.topicsForToday.length}/${todayStudyPlan.topicsForToday.length}) completados!`
        );
      }
    }
  }, [raulTopicSentEvent, todayStudyPlan.topicsForToday, isTemaRead, onToast]);

  const handleToggleTopicReadUi = useCallback(
    (
      temaNum: number,
      temaTitle: string,
      source: TopicTouchSource = 'tema_leido',
      opts?: { shareWithRaul?: boolean; closePdfOnMark?: boolean }
    ) => {
      const nowRead = onToggleTopicRead(temaNum, source);
      if (nowRead) {
        if (opts?.shareWithRaul) {
          if (todayStudyPlan.topicsForToday.length > 1) {
            setLocalHoldTopicNum(temaNum);
            setManualTodayTopicNum(null);
          }
          onShareTopicRead?.(temaNum, temaTitle);
        }
        onToast(`Tema ${temaNum} marcado como leído y añadido a la Curva del Olvido`);
        if (opts?.closePdfOnMark) {
          setViewingPdf(null);
        }
      } else {
        setLocalHoldTopicNum((prev) => (prev === temaNum ? null : prev));
        onToast(`Tema ${temaNum} desmarcado como leído`);
      }
    },
    [onToggleTopicRead, onShareTopicRead, onToast, todayStudyPlan.topicsForToday.length]
  );

  const handleRegisterHistoricalTopicsUi = useCallback(
    (params: { topicNums: number[]; studiedDateIso: string; reviewsCount: number }) => {
      if (params.topicNums.length === 0) return;
      if (onRegisterHistoricalTopics) {
        onRegisterHistoricalTopics(params);
      } else {
        onRecordTopicTouches(params.topicNums, 'manual', 0.85);
      }
      if (params.topicNums.length === 1) {
        onToast(
          `Tema ${params.topicNums[0]} registrado en la Curva del Olvido (${params.studiedDateIso})`
        );
      } else {
        onToast(
          `${params.topicNums.length} temas registrados en la Curva del Olvido (${params.studiedDateIso})`
        );
      }
    },
    [onRegisterHistoricalTopics, onRecordTopicTouches, onToast]
  );

  const refreshDrivePdfs = useCallback(
    async (
      tokenOverride?: string | null,
      folderOverride?: { id: string | null; name: string },
      options?: { force?: boolean; silent?: boolean }
    ) => {
      const token = tokenOverride ?? driveAccessToken;
      if (!token) return [];
      if (driveSyncInFlightRef.current) return [];
      const force = Boolean(options?.force);
      const silent = Boolean(options?.silent);
      if (
        !force &&
        folderOverride === undefined &&
        !shouldRunDriveAutoSync({ lastSyncedAtIso: driveLastSyncedAtRef.current })
      ) {
        return [];
      }
      const targetId = folderOverride !== undefined ? folderOverride.id : driveFolderId;
      const targetName =
        folderOverride !== undefined
          ? folderOverride.name
          : driveFolderName || 'TEMARIO EDUPOL';

      driveSyncInFlightRef.current = true;
      setDriveLoading(true);
      if (!silent) {
        setDriveError(null);
        setDriveEnableUrl(null);
      }
      try {
        const res = await fetchTemarioEdupolPdfs(token, targetName, targetId);
        setDriveTokenExpired(false);
        setDriveError(null);
        setDriveEnableUrl(null);
        setDriveRootFolders(res.rootFolders);
        setDriveScannedFoldersCount(res.scannedFoldersCount);
        if (res.folderId) {
          const syncedAtIso = new Date().toISOString();
          setDriveFiles(res.pdfs);
          setDriveFolderId(res.folderId);
          setDriveFolderName(res.folderName);
          setDriveLastSyncedAt(syncedAtIso);
          try {
            window.localStorage.setItem('plan_cnp_drive_folder_id', res.folderId);
            window.localStorage.setItem('plan_cnp_drive_folder_name', res.folderName);
          } catch {
            // Ignore storage restrictions
          }
          const nextIndex = buildDriveTemarioIndex({
            folderId: res.folderId,
            folderName: res.folderName,
            pdfs: res.pdfs,
            syncedAtIso,
          });
          onSaveDriveTemarioIndex(nextIndex);
        }

        if (!res.folderId && !silent) {
          setDriveError(
            res.rootFolders.length > 0
              ? `No se detectó automáticamente "TEMARIO EDUPOL" en Mi unidad (${res.rootFolders.length} carpetas visibles). Selecciónala manualmente arriba en Banco.`
              : 'No se encontró la carpeta "TEMARIO EDUPOL" en Mi unidad. Pulsa «Reconectar» y acepta el permiso de lectura de Google Drive.'
          );
        } else if (res.folderId && res.pdfs.length === 0 && !silent) {
          setDriveError(
            `Se abrió "Mi unidad / ${res.folderName}" (${res.scannedFoldersCount} subcarpetas revisadas), pero no se detectaron archivos .pdf dentro. Si están en otra carpeta, cámbiala arriba o pulsa Reconectar.`
          );
        }
        return res.pdfs;
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : 'Error leyendo Google Drive.';
        if (rawMsg === 'AUTH_EXPIRED') {
          // Keep Firestore-indexed topics intact! Only mark token as expired so user can reconnect cleanly.
          setDriveTokenExpired(true);
          invalidateDriveAccessToken();
          if (!silent) {
            setDriveError(
              'El permiso de lectura de Google Drive caducó o no se aceptó al iniciar sesión. Tus temas ya indexados siguen disponibles; pulsa «Reconectar» para actualizar.'
            );
          }
        } else if (rawMsg.startsWith('DRIVE_API_DISABLED|')) {
          const url =
            rawMsg.split('|')[1] ||
            'https://console.cloud.google.com/apis/library/drive.googleapis.com';
          setDriveEnableUrl(url);
          if (!silent) {
            setDriveError(
              'La API de Google Drive aún está desactivada en tu proyecto de Google Cloud. Pulsa «Activar API Drive», dale a HABILITAR, espera 30 segundos y pulsa «Reconectar».'
            );
          }
        } else if (!silent) {
          setDriveError(rawMsg);
        }
        return [];
      } finally {
        driveSyncInFlightRef.current = false;
        setDriveLoading(false);
      }
    },
    [driveAccessToken, driveFolderId, driveFolderName, onSaveDriveTemarioIndex]
  );

  const handleSelectDriveFolder = useCallback(
    async (folder: DriveFolderOption | null) => {
      try {
        if (folder) {
          window.localStorage.setItem('plan_cnp_drive_folder_id', folder.targetId);
          window.localStorage.setItem('plan_cnp_drive_folder_name', folder.name);
        } else {
          window.localStorage.removeItem('plan_cnp_drive_folder_id');
          window.localStorage.removeItem('plan_cnp_drive_folder_name');
        }
      } catch {
        // Ignore storage restrictions
      }
      setDriveFolderId(folder?.targetId || null);
      setDriveFolderName(folder?.name || 'TEMARIO EDUPOL');
      const pdfs = await refreshDrivePdfs(
        undefined,
        {
          id: folder?.targetId || null,
          name: folder?.name || 'TEMARIO EDUPOL',
        },
        { force: true, silent: false }
      );
      if (pdfs.length > 0) {
        onToast(`${folder?.name || 'TEMARIO EDUPOL'} · ${pdfs.length} PDFs sincronizados`);
      }
    },
    [refreshDrivePdfs, onToast]
  );

  // Auto-sync linked Drive folder when token becomes available (throttled ~3 min unless empty)
  useEffect(() => {
    if (!driveAccessToken || driveLoading) return;
    const forceIfEmpty = driveFiles.length === 0;
    void refreshDrivePdfs(driveAccessToken, undefined, { force: forceIfEmpty, silent: true });
  }, [driveAccessToken]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-sync linked Drive folder in background when entering Estudio -> 45 Temas (throttled ~3 min)
  useEffect(() => {
    if (subTab !== 'temario') return;
    if (!driveAccessToken || driveLoading) return;
    void refreshDrivePdfs(driveAccessToken, undefined, { force: false, silent: true });
  }, [subTab, driveAccessToken]); // eslint-disable-line react-hooks/exhaustive-deps

  // Force-sync linked Drive folder whenever user presses the top header Sync button
  useEffect(() => {
    if (driveSyncNonce <= 0) return;
    if (!driveAccessToken) return;
    void refreshDrivePdfs(driveAccessToken, undefined, { force: true, silent: true });
  }, [driveSyncNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const driveSyncStatus = useMemo(
    () =>
      formatDriveSyncStatus({
        hasLinkedFolder: Boolean(driveFolderId || driveFiles.length > 0),
        hasToken: Boolean(driveAccessToken),
        tokenExpired: driveTokenExpired,
        lastSyncedAtIso: driveLastSyncedAt,
        loading: driveLoading,
      }),
    [driveFolderId, driveFiles.length, driveAccessToken, driveTokenExpired, driveLastSyncedAt, driveLoading]
  );

  const handlePickLocalPdfs = useCallback(() => {
    localFilesInputRef.current?.click();
  }, []);

  const handlePickLocalFolder = useCallback(() => {
    localFolderInputRef.current?.click();
  }, []);

  const handleLocalFilesChosen = useCallback(
    async (ev: React.ChangeEvent<HTMLInputElement>, replaceExisting: boolean) => {
      const files = ev.target.files;
      const targetTema = pendingLocalTemaRef.current;
      pendingLocalTemaRef.current = null;
      if (!files || files.length === 0) return;
      setLocalImporting(true);
      setDriveError(null);
      try {
        const res = await importLocalPdfFolder(files, replaceExisting, targetTema?.num ?? null);
        ev.target.value = '';
        const skippedNotice =
          res.skippedBankCount > 0
            ? ` · ${res.skippedBankCount} PDF(s) de tests omitido(s) (súbelos en Banco de preguntas)`
            : '';
        if (res.pdfs.length === 0 && res.skippedBankCount > 0) {
          onToast(
            `Omitido(s) ${res.skippedBankCount} PDF(s) de tests/preguntas: súbelos en «1. PDF → Banco de preguntas».`
          );
          return;
        }
        if (res.pdfs.length === 0) {
          onToast('No se encontraron archivos .pdf de temario en la selección.');
          return;
        }
        setLocalFolderName(res.folderName);
        setLocalPdfFiles(res.pdfs);
        const map = buildTemaToDriveMap(res.pdfs);
        const matchedCount = Object.keys(map).length;
        if (targetTema) {
          const matchedFile = map[targetTema.num];
          if (matchedFile) {
            setViewingPdf({
              file: matchedFile,
              temaNum: targetTema.num,
              temaTitle: targetTema.title,
            });
            onToast(
              `Abriendo Tema ${targetTema.num} · ${matchedCount} tema(s) de temario listos${skippedNotice}`
            );
            return;
          }
          onToast(
            `${res.pdfs.length} PDF(s) guardados, pero ninguno coincide con Tema ${targetTema.num}.${skippedNotice}`
          );
          return;
        }
        if (res.storageWarning) {
          onToast(res.storageWarning);
        } else {
          onToast(
            `${res.folderName} · ${matchedCount} tema(s) guardados para «Ver tema»${skippedNotice}`
          );
        }
      } catch (err) {
        onToast(
          err instanceof Error ? err.message : 'No se pudieron cargar los PDFs seleccionados.'
        );
      } finally {
        setLocalImporting(false);
      }
    },
    [onToast]
  );

  const handleRemoveLocalPdf = useCallback(
    async (fileId: string) => {
      const remaining = await removeLocalPdfById(fileId);
      setLocalPdfFiles(remaining);
      onToast('PDF quitado de la lista del temario');
    },
    [onToast]
  );

  const handleClearLocalFolder = useCallback(async () => {
    await clearSavedLocalPdfs();
    setLocalPdfFiles([]);
    setLocalFolderName('TEMARIO EDUPOL');
    onToast('Lista de PDFs del temario vaciada');
  }, [onToast]);

  const handleConnectDriveClick = useCallback(async () => {
    const tok = await onConnectGoogleDrive(false);
    if (tok) {
      setDriveTokenExpired(false);
      const files = await refreshDrivePdfs(tok, undefined, { force: true, silent: false });
      if (files.length > 0) {
        onToast(`TEMARIO EDUPOL sincronizado · ${files.length} PDFs listos`);
      }
    }
  }, [onConnectGoogleDrive, refreshDrivePdfs, onToast]);

  const handleGenerateFromDriveFile = useCallback(
    async (file: DrivePdfFile, temaOverride?: number, count = 15) => {
      const isLocal = file.source === 'local' || file.id.startsWith('local_');
      if (!isLocal && !driveAccessToken) {
        onToast('Conecta Google Drive o carga tu carpeta TEMARIO EDUPOL primero');
        return;
      }
      const temaNum = temaOverride ?? file.matchedTema ?? 1;
      const temaObj = TEMARIO.find((t) => t.num === temaNum);
      const existingStems = allQuestions
        .filter((q) => q.tema === temaNum)
        .slice(0, 40)
        .map((q) => q.enunciado);

      setGeneratingFileId(file.id);
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        let payloadBody: Record<string, unknown>;
        if (isLocal) {
          const blob = await getLocalPdfBlob(file.id);
          if (!blob) {
            throw new Error('No se encontró el PDF local. Vuelve a cargar tu carpeta G:\\.');
          }
          if (blob.size > 16 * 1024 * 1024) {
            throw new Error('Este PDF supera el límite de 16 MB para análisis automático.');
          }
          const pdfBase64 = await blobToBase64(blob);
          payloadBody = {
            fileName: file.name,
            tema: temaNum,
            temaTitle: temaObj?.titulo || '',
            count,
            existingStems,
            pdfBase64,
          };
        } else {
          headers.Authorization = `Bearer ${driveAccessToken}`;
          payloadBody = {
            fileId: file.id,
            fileName: file.name,
            tema: temaNum,
            temaTitle: temaObj?.titulo || '',
            count,
            existingStems,
          };
        }

        const resp = await fetch('/api/drive/generate-questions', {
          method: 'POST',
          headers,
          body: JSON.stringify(payloadBody),
        });
        const json = (await resp.json()) as {
          ok?: boolean;
          data?: { questions?: GeneratedQuestionDraft[] };
          error?: string;
        };
        if (!resp.ok || !json.ok || !json.data?.questions) {
          throw new Error(json.error || 'No se pudieron generar preguntas para este PDF.');
        }

        const preCleaned: PreCleanedCandidate[] = json.data.questions.map((q, idx) =>
          preCleanCandidateQuestion({
            tempId: `drv_${idx + 1}`,
            enunciado: q.enunciado,
            opciones: q.opciones,
            correcta: q.correcta,
            temaHint: q.tema || temaNum,
            refHint: q.ref,
            expHint: q.exp,
            origen: q.fuente || `PDF · ${file.name.replace(/\.pdf$/i, '').slice(0, 48)}`,
          })
        );

        const auditResp = await fetch('/api/study/audit-import-questions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            questions: preCleaned,
            fileName: file.name,
            temaOverride: temaNum,
          }),
        });
        const auditJson = (await auditResp.json()) as {
          ok?: boolean;
          data?: { auditedQuestions?: AuditedImportItemPayload[] };
          error?: string;
        };
        if (!auditResp.ok || !auditJson.ok || !auditJson.data?.auditedQuestions) {
          throw new Error(
            auditJson.error || 'No se pudo completar la auditoría BOE 2026 de las preguntas generadas.'
          );
        }

        const staged = buildStagedImportItems({
          auditedItems: auditJson.data.auditedQuestions,
          existingBank: allQuestions,
          sourceFileName: file.name,
          defaultOrigen: `PDF · ${file.name.replace(/\.pdf$/i, '').slice(0, 48)}`,
        });

        if (staged.length === 0) {
          onToast('No se generaron preguntas válidas tras la auditoría BOE 2026.');
          return;
        }

        setStagingSession({
          items: staged,
          fileNames: [file.name],
          filesProcessed: 1,
          errors: 0,
          onAfterConfirm: (addedCount) => {
            onMarkDriveFileProcessed(file.id, addedCount);
          },
        });
        onToast(`${staged.length} preguntas auditadas (BOE 2026). Revísalas antes de importar.`);
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Error generando preguntas del PDF.');
      } finally {
        setGeneratingFileId(null);
      }
    },
    [allQuestions, driveAccessToken, onMarkDriveFileProcessed, onToast]
  );

  const handleGenerateBatchNewPdfs = useCallback(async () => {
    if (availablePdfs.length === 0) return;
    const unprocessed = availablePdfs.filter((f) => !processedDriveFiles[f.id]);
    const queue = (unprocessed.length > 0 ? unprocessed : availablePdfs).slice(0, 6);
    const collectedAudited: AuditedImportItemPayload[] = [];
    const processedFileIds: string[] = [];
    const processedFileNames: string[] = [];

    setBatchProgress({ current: 0, total: queue.length, addedTotal: 0 });
    try {
      for (let i = 0; i < queue.length; i++) {
        const file = queue[i];
        setBatchProgress({ current: i + 1, total: queue.length, addedTotal: collectedAudited.length });
        const temaNum = file.matchedTema ?? 1;
        const temaObj = TEMARIO.find((t) => t.num === temaNum);
        const existingStems = allQuestions
          .filter((q) => q.tema === temaNum)
          .slice(0, 40)
          .map((q) => q.enunciado);

        try {
          const isLocal = file.source === 'local' || file.id.startsWith('local_');
          if (isLocal) {
            const blob = await getLocalPdfBlob(file.id);
            if (!blob || blob.size > 16 * 1024 * 1024) continue;
            const multimodal = await preparePdfForMultimodalAi(blob, { maxPages: 8 });
            const resp = await fetch('/api/study/import-bank-pdf', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                ...(multimodal.mode === 'pdf'
                  ? { pdfBase64: multimodal.pdfBase64 }
                  : { pageImages: multimodal.pageImages }),
                fileName: file.name,
                tema: temaNum,
                mode: 'generate',
                existingStems,
              }),
            });
            const json = (await resp.json()) as {
              ok?: boolean;
              data?: { auditedQuestions?: AuditedImportItemPayload[] };
              error?: string;
            };
            if (resp.ok && json.ok && json.data?.auditedQuestions) {
              collectedAudited.push(...json.data.auditedQuestions);
              processedFileIds.push(file.id);
              processedFileNames.push(file.name);
              setBatchProgress({
                current: i + 1,
                total: queue.length,
                addedTotal: collectedAudited.length,
              });
            }
          } else {
            if (!driveAccessToken) continue;
            const resp = await fetch('/api/drive/generate-questions', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${driveAccessToken}`,
              },
              body: JSON.stringify({
                fileId: file.id,
                fileName: file.name,
                tema: temaNum,
                temaTitle: temaObj?.titulo || '',
                count: 15,
                existingStems,
              }),
            });
            const json = (await resp.json()) as {
              ok?: boolean;
              data?: { questions?: GeneratedQuestionDraft[] };
              error?: string;
            };
            if (resp.ok && json.ok && json.data?.questions && json.data.questions.length > 0) {
              const preCleaned = json.data.questions.map((q, idx) =>
                preCleanCandidateQuestion({
                  tempId: `batch_${i}_${idx + 1}`,
                  enunciado: q.enunciado,
                  opciones: q.opciones,
                  correcta: q.correcta,
                  temaHint: q.tema || temaNum,
                  refHint: q.ref,
                  expHint: q.exp,
                  origen: q.fuente || `PDF · ${file.name.replace(/\.pdf$/i, '').slice(0, 48)}`,
                })
              );
              const auditResp = await fetch('/api/study/audit-import-questions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  questions: preCleaned,
                  fileName: file.name,
                  temaOverride: temaNum,
                }),
              });
              const auditJson = (await auditResp.json()) as {
                ok?: boolean;
                data?: { auditedQuestions?: AuditedImportItemPayload[] };
              };
              if (auditResp.ok && auditJson.ok && auditJson.data?.auditedQuestions) {
                collectedAudited.push(...auditJson.data.auditedQuestions);
                processedFileIds.push(file.id);
                processedFileNames.push(file.name);
                setBatchProgress({
                  current: i + 1,
                  total: queue.length,
                  addedTotal: collectedAudited.length,
                });
              }
            }
          }
        } catch {
          // Continue with next PDF if one fails
        }
      }

      if (collectedAudited.length > 0) {
        const staged = buildStagedImportItems({
          auditedItems: collectedAudited,
          existingBank: allQuestions,
          sourceFileName: processedFileNames[0] || 'temario.pdf',
        });
        if (staged.length > 0) {
          setStagingSession({
            items: staged,
            fileNames: processedFileNames,
            filesProcessed: processedFileNames.length,
            errors: 0,
            onAfterConfirm: (addedCount) => {
              processedFileIds.forEach((fid) => onMarkDriveFileProcessed(fid, addedCount));
            },
          });
          onToast(`${staged.length} preguntas auditadas (BOE 2026). Revísalas antes de importar.`);
          return;
        }
      }
      onToast('No se generaron preguntas nuevas válidas desde los PDFs.');
    } finally {
      setBatchProgress(null);
    }
  }, [
    allQuestions,
    availablePdfs,
    driveAccessToken,
    onMarkDriveFileProcessed,
    onToast,
    processedDriveFiles,
  ]);

  const handleGenerateFromLocalPdf = useCallback(
    async (file: File, temaNum: number, _count: number) => {
      if (file.size > 16 * 1024 * 1024) {
        onToast('El PDF supera los 16 MB permitidos');
        return;
      }
      const existingStems = allQuestions
        .filter((q) => q.tema === temaNum)
        .slice(0, 35)
        .map((q) => q.enunciado);

      const multimodal = await preparePdfForMultimodalAi(file, { maxPages: 10 });
      const resp = await fetch('/api/study/import-bank-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(multimodal.mode === 'pdf'
            ? { pdfBase64: multimodal.pdfBase64 }
            : { pageImages: multimodal.pageImages }),
          fileName: file.name,
          tema: temaNum,
          mode: 'generate',
          existingStems,
        }),
      });
      const json = (await resp.json()) as {
        ok?: boolean;
        data?: { auditedQuestions?: AuditedImportItemPayload[] };
        error?: string;
      };
      if (!resp.ok || !json.ok || !json.data?.auditedQuestions) {
        onToast(json.error || 'No se pudieron generar y auditar preguntas del PDF local.');
        return;
      }

      const staged = buildStagedImportItems({
        auditedItems: json.data.auditedQuestions,
        existingBank: allQuestions,
        sourceFileName: file.name,
        defaultOrigen: `PDF · ${file.name.replace(/\.pdf$/i, '').slice(0, 48)}`,
      });
      if (staged.length === 0) {
        onToast('No se generaron preguntas válidas tras la auditoría BOE 2026.');
        return;
      }

      setStagingSession({
        items: staged,
        fileNames: [file.name],
        filesProcessed: 1,
        errors: 0,
      });
      onToast(`${staged.length} preguntas auditadas (BOE 2026). Revísalas antes de guardar.`);
    },
    [allQuestions, onToast]
  );

  const openExternalDraftInStaging = useCallback(
    (draft: ExternalExamDraft) => {
      const parsed = parseDraftPreguntasJson({
        preguntasJson: draft.preguntasJson,
        sourceFileName: draft.nombreArchivo,
        existingBank: allQuestions,
      });

      if (parsed.parseError || parsed.items.length === 0) {
        onToast(
          parsed.parseError ||
            `El borrador «${draft.nombreArchivo}» no contiene preguntas válidas para revisar.`
        );
        return;
      }

      setStagingSession({
        draftId: draft.id,
        items: parsed.items,
        fileNames: [draft.nombreArchivo],
        filesProcessed: 1,
        errors: 0,
        onAfterConfirm: async () => {
          if (onMarkExamDraftStatus) {
            const ok = await onMarkExamDraftStatus(draft.id, 'IMPORTADO');
            if (!ok) {
              onToast(
                'Preguntas guardadas, pero no se pudo actualizar el estado del borrador en Firestore.'
              );
            }
          }
        },
      });
    },
    [allQuestions, onMarkExamDraftStatus, onToast]
  );

  const handleDiscardExternalDraft = useCallback(
    async (draft: ExternalExamDraft) => {
      if (!onMarkExamDraftStatus) return;
      const ok = await onMarkExamDraftStatus(draft.id, 'DESCARTADO');
      if (ok) {
        onToast(`Borrador «${draft.nombreArchivo}» descartado`);
      } else {
        onToast('No se pudo descartar el borrador en Firestore.');
      }
    },
    [onMarkExamDraftStatus, onToast]
  );

  useEffect(() => {
    if (!requestedDraftToReview) return;
    setSubTab('banco');
    openExternalDraftInStaging(requestedDraftToReview);
    onClearRequestedDraft?.();
  }, [requestedDraftToReview, openExternalDraftInStaging, onClearRequestedDraft]);

  const handleConfirmStagingImport = useCallback(
    async (selectedQuestions: StudyQuestion[]) => {
      if (selectedQuestions.length === 0) return;
      setStagingCommitting(true);
      try {
        const stampedQuestions = selectedQuestions.map((q) => ({
          ...q,
          auditVersion: CURRENT_AUDIT_VERSION,
        }));
        const res = await onAddGeneratedQuestionsBatch(stampedQuestions);
        setLastBankPdfImport({
          filesProcessed: stagingSession?.filesProcessed ?? 1,
          added: res.added,
          duplicates: res.duplicates,
          errors: stagingSession?.errors ?? 0,
        });
        await stagingSession?.onAfterConfirm?.(res.added);
        setStagingSession(null);
        onToast(
          `Banco actualizado (BOE 2026): +${res.added} preguntas verificadas guardadas${
            res.duplicates > 0 ? ` (${res.duplicates} duplicadas omitidas)` : ''
          }`
        );
      } catch (err) {
        onToast(
          err instanceof Error
            ? err.message
            : 'No se pudieron guardar las preguntas seleccionadas.'
        );
      } finally {
        setStagingCommitting(false);
      }
    },
    [onAddGeneratedQuestionsBatch, onToast, stagingSession]
  );

  const handleImportBankPdfs = useCallback(
    async (
      files: FileList | File[],
      temaOverride: number | null,
      mode: BankPdfImportMode,
      options?: {
        sourcePrefix?: string;
        onAfterConfirm?: (addedCount: number) => Promise<void> | void;
      }
    ) => {
      const pdfFiles = Array.from(files).filter(
        (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
      );
      if (pdfFiles.length === 0) {
        onToast('Selecciona al menos un archivo .pdf');
        return;
      }

      const sourcePrefix = options?.sourcePrefix || 'PDF';
      setBankPdfImporting(true);
      const collectedAudited: AuditedImportItemPayload[] = [];
      const processedNames: string[] = [];
      let totalErrors = 0;
      let usedLocalFallbackWithoutAi = false;

      try {
        for (let i = 0; i < pdfFiles.length; i++) {
          const file = pdfFiles[i];
          processedNames.push(file.name);
          setBankPdfProgress({
            currentFile: i + 1,
            totalFiles: pdfFiles.length,
            fileName: file.name,
            addedSoFar: collectedAudited.length,
            stageLabel: 'Extrayendo texto y limpiando marcas...',
          });

          if (file.size > 16 * 1024 * 1024) {
            totalErrors += 1;
            onToast(`"${file.name}" supera los 16 MB permitidos`);
            continue;
          }

          try {
            const cleanName = file.name.replace(/\.pdf$/i, '').slice(0, 48);
            const fallbackTema = resolveFallbackTema(temaOverride, file.name);
            let handledLocallyWithAudit = false;

            // FASE 1 + FASE 2 (Vía texto seleccionable -> pre-limpieza regex -> auditoría BOE 2026 por lotes)
            if (mode === 'extract') {
              try {
                const extracted = await extractTextFromPdfFile(file);
                if (!extracted.needsVisualOcr && extracted.text.trim().length >= 60) {
                  const localParsed = parseTestQuestionsFromPdfText({
                    text: extracted.text,
                    fileName: file.name,
                    temaOverride,
                  });

                  if (localParsed.questions.length > 0) {
                    const preCleaned: PreCleanedCandidate[] = [];
                    localParsed.questions.forEach((rawQ, idx) => {
                      const opts =
                        Array.isArray(rawQ.opciones) && rawQ.opciones.length === 3
                          ? rawQ.opciones
                          : typeof rawQ.opcionA === 'string' &&
                              typeof rawQ.opcionB === 'string' &&
                              typeof rawQ.opcionC === 'string'
                            ? [rawQ.opcionA, rawQ.opcionB, rawQ.opcionC]
                            : [];
                      if (opts.length !== 3) return;
                      const candidate = preCleanCandidateQuestion({
                        tempId: `f${i + 1}_q${idx + 1}`,
                        enunciado: String(rawQ.enunciado || ''),
                        opciones: [
                          String(opts[0] || ''),
                          String(opts[1] || ''),
                          String(opts[2] || ''),
                        ],
                        correcta: localParsed.hasAnswerKey ? (rawQ.correcta ?? null) : null,
                        temaHint:
                          temaOverride ??
                          (typeof rawQ.tema === 'number' && rawQ.tema >= 1 && rawQ.tema <= 45
                            ? rawQ.tema
                            : localParsed.detectedTema || fallbackTema),
                        refHint: rawQ.ref,
                        expHint: rawQ.exp,
                        origen: `${sourcePrefix} · ${cleanName}`,
                      });
                      if (
                        candidate.enunciado.length >= 6 &&
                        candidate.opciones.every((o) => o.length >= 1)
                      ) {
                        preCleaned.push(candidate);
                      }
                    });

                    if (preCleaned.length > 0) {
                      const BATCH_SIZE = 15;
                      const auditedForThisFile: AuditedImportItemPayload[] = [];
                      let aiAuditFailed = false;

                      for (let start = 0; start < preCleaned.length; start += BATCH_SIZE) {
                        const chunk = preCleaned.slice(start, start + BATCH_SIZE);
                        const endIdx = Math.min(start + chunk.length, preCleaned.length);
                        setBankPdfProgress({
                          currentFile: i + 1,
                          totalFiles: pdfFiles.length,
                          fileName: file.name,
                          addedSoFar: collectedAudited.length + auditedForThisFile.length,
                          stageLabel: `Auditando BOE 2026 (${start + 1}–${endIdx} de ${preCleaned.length})...`,
                        });

                        try {
                          const auditResp = await fetch('/api/study/audit-import-questions', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              questions: chunk,
                              fileName: file.name,
                              temaOverride,
                            }),
                          });
                          const auditJson = (await auditResp.json().catch(() => ({}))) as {
                            ok?: boolean;
                            data?: { auditedQuestions?: AuditedImportItemPayload[] };
                            error?: string;
                          };
                          if (!auditResp.ok || !auditJson.ok || !auditJson.data?.auditedQuestions) {
                            aiAuditFailed = true;
                            break;
                          }
                          auditedForThisFile.push(...auditJson.data.auditedQuestions);
                        } catch {
                          aiAuditFailed = true;
                          break;
                        }
                      }

                      if (!aiAuditFailed && auditedForThisFile.length > 0) {
                        collectedAudited.push(...auditedForThisFile);
                      } else {
                        // Graceful local fallback: keep ALL extracted questions from the PDF so the user
                        // can review and save them in Staging even if the AI audit endpoint is unavailable.
                        const remaining = preCleaned.slice(auditedForThisFile.length);
                        collectedAudited.push(
                          ...auditedForThisFile,
                          ...buildLocalAuditedFallbackPayloads({
                            candidates: remaining,
                            fallbackTema,
                            reasonNote:
                              'Extraída directamente del PDF (auditoría IA no disponible en este momento).',
                          })
                        );
                        usedLocalFallbackWithoutAi = true;
                      }
                      handledLocallyWithAudit = true;
                    }
                  }
                }
              } catch (localErr) {
                if (
                  localErr instanceof Error &&
                  (localErr.message.includes('BOE 2026') ||
                    localErr.message.includes('Gemini') ||
                    localErr.message.includes('cuota'))
                ) {
                  throw localErr;
                }
                // Otherwise fall through to multimodal visual OCR + BOE 2026 audit
              }
            }

            // FASE 1 + FASE 2 (Vía multimodal Gemini: PDF escaneado / curvas / <50 chars/pág / modo apuntes)
            if (!handledLocallyWithAudit) {
              setBankPdfProgress({
                currentFile: i + 1,
                totalFiles: pdfFiles.length,
                fileName: file.name,
                addedSoFar: collectedAudited.length,
                stageLabel:
                  mode === 'generate'
                    ? 'Generando y auditando preguntas BOE 2026 con IA...'
                    : 'Analizando PDF visualmente con IA (BOE 2026)...',
              });

              const multimodal = await preparePdfForMultimodalAi(file, { maxPages: 10 });
              const existingStems = allQuestions
                .filter((q) => (temaOverride ? q.tema === temaOverride : true))
                .slice(0, 35)
                .map((q) => q.enunciado);

              const resp = await fetch('/api/study/import-bank-pdf', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  ...(multimodal.mode === 'pdf'
                    ? { pdfBase64: multimodal.pdfBase64 }
                    : { pageImages: multimodal.pageImages }),
                  fileName: file.name,
                  tema: temaOverride,
                  mode,
                  existingStems,
                }),
              });
              const json = (await resp.json().catch(() => ({}))) as {
                ok?: boolean;
                data?: {
                  auditedQuestions?: AuditedImportItemPayload[];
                  detectedMode?: string;
                };
                error?: string;
              };
              if (!resp.ok || !json.ok || !json.data?.auditedQuestions) {
                throw new Error(
                  json.error || `No se pudieron extraer y auditar preguntas de "${file.name}".`
                );
              }
              collectedAudited.push(...json.data.auditedQuestions);
            }
          } catch (err) {
            totalErrors += 1;
            onToast(
              err instanceof Error ? err.message : `Error auditando "${file.name}"`
            );
          }
        }

        // FASE 3 — Abrir pantalla intermedia de revisión (Staging) sin guardar nada todavía
        if (collectedAudited.length > 0) {
          const staged = buildStagedImportItems({
            auditedItems: collectedAudited,
            existingBank: allQuestions,
            sourceFileName: processedNames[0] || 'simulacro.pdf',
          });

          if (staged.length > 0) {
            setStagingSession({
              items: staged,
              fileNames: processedNames,
              filesProcessed: pdfFiles.length,
              errors: totalErrors,
              onAfterConfirm: options?.onAfterConfirm,
            });
            onToast(
              usedLocalFallbackWithoutAi
                ? `${staged.length} preguntas extraídas del PDF (revisión directa). Revísalas y pulsa «Confirmar e importar seleccionadas».`
                : `${staged.length} preguntas auditadas (BOE 2026). Revísalas y pulsa «Confirmar e importar seleccionadas».`
            );
          } else {
            onToast('No quedaron preguntas válidas tras la limpieza y auditoría.');
          }
        } else if (totalErrors === 0) {
          onToast('No se detectaron preguntas en el PDF seleccionado.');
        }
      } finally {
        setBankPdfImporting(false);
        setBankPdfProgress(null);
      }
    },
    [allQuestions, onToast]
  );

  const handleImportBankPdfsFromDrive = useCallback(
    async (
      selectedFiles: DriveBrowserItem[],
      temaOverride: number | null,
      mode: BankPdfImportMode
    ) => {
      if (selectedFiles.length === 0) return;

      let token = driveAccessToken;
      if (!token) {
        token = await onConnectGoogleDrive(false);
      }
      if (!token) {
        onToast('Conecta Google Drive para descargar el PDF seleccionado.');
        return;
      }

      setDriveBankPickerConfig(null);
      setBankPdfImporting(true);
      const downloadedFiles: File[] = [];
      const downloadedIds: string[] = [];

      try {
        for (let i = 0; i < selectedFiles.length; i++) {
          const item = selectedFiles[i];
          setBankPdfProgress({
            currentFile: i + 1,
            totalFiles: selectedFiles.length,
            fileName: item.name,
            addedSoFar: 0,
            stageLabel: `Descargando «${item.name}» desde Google Drive...`,
          });

          try {
            const bytes = await fetchDrivePdfBytes(item.targetId, token);
            const copy = new Uint8Array(bytes.byteLength);
            copy.set(bytes);
            const safeName = ensurePdfFilename(item.name);
            downloadedFiles.push(new File([copy], safeName, { type: 'application/pdf' }));
            downloadedIds.push(item.targetId);
          } catch (err) {
            const msg = err instanceof Error ? err.message : '';
            if (msg === 'AUTH_EXPIRED') {
              invalidateDriveAccessToken();
              setDriveTokenExpired(true);
              onToast(
                'El permiso temporal de Google Drive caducó. Pulsa «Desde Drive» para reconectar.'
              );
              return;
            }
            onToast(`No se pudo descargar "${item.name}" de Drive${msg ? `: ${msg}` : ''}.`);
          }
        }
      } finally {
        if (downloadedFiles.length === 0) {
          setBankPdfImporting(false);
          setBankPdfProgress(null);
        }
      }

      if (downloadedFiles.length === 0) return;

      await handleImportBankPdfs(downloadedFiles, temaOverride, mode, {
        sourcePrefix: 'Drive',
        onAfterConfirm: (addedCount) => {
          downloadedIds.forEach((fid) => onMarkDriveFileProcessed(fid, addedCount));
        },
      });
    },
    [
      driveAccessToken,
      handleImportBankPdfs,
      onConnectGoogleDrive,
      onMarkDriveFileProcessed,
      onToast,
    ]
  );

  const handleOpenTemaPdf = async (temaNum: number, temaTitle: string) => {
    // 1. Check already-indexed PDFs first (local library OR Google Drive)
    const directMatch = temaToDriveMap[temaNum];
    if (directMatch) {
      const isLocalFile = directMatch.source === 'local' || directMatch.id.startsWith('local_');
      if (isLocalFile || driveAccessToken || cachedDriveFileIds?.has(directMatch.id)) {
        setViewingPdf({ file: directMatch, temaNum, temaTitle });
        return;
      }

      // Check IndexedDB cache directly before ever asking for OAuth (instant & zero popup!)
      const cached = await getCachedDrivePdfRecord(directMatch.id);
      if (cached) {
        onMarkDriveFileCached?.(directMatch.id);
        setViewingPdf({ file: directMatch, temaNum, temaTitle });
        return;
      }

      // Drive PDF is not cached yet and in-memory token expired: seamlessly connect on this single tap
      // so the viewer opens and caches it immediately (and background pre-cache grabs the rest).
      const tok = await onConnectGoogleDrive(false);
      if (tok) {
        setViewingPdf({ file: directMatch, temaNum, temaTitle });
        void refreshDrivePdfs(tok, undefined, { force: false, silent: true });
        return;
      }

      setViewingPdf({ file: directMatch, temaNum, temaTitle });
      return;
    }

    // 2. If Drive token is active (or Drive folder is linked), automatically refresh Drive and open immediately
    if (driveAccessToken) {
      const files = await refreshDrivePdfs(driveAccessToken, undefined, { force: true, silent: true });
      const map = buildTemaToDriveMap(files);
      if (map[temaNum]) {
        setViewingPdf({ file: map[temaNum], temaNum, temaTitle });
        return;
      }
    } else if (driveFolderId) {
      const tok = await onConnectGoogleDrive(false);
      if (tok) {
        const files = await refreshDrivePdfs(tok, undefined, { force: true, silent: true });
        const map = buildTemaToDriveMap(files);
        if (map[temaNum]) {
          setViewingPdf({ file: map[temaNum], temaNum, temaTitle });
          return;
        }
      }
    }

    // 3. Fallback when topic PDF is not yet linked in Drive or local storage: open multi-PDF picker
    pendingLocalTemaRef.current = { num: temaNum, title: temaTitle };
    onToast(
      `Selecciona TEMA ${temaNum}.pdf (o todos con Ctrl+A) en G:\\Mi unidad\\TEMARIO EDUPOL`
    );
    handlePickLocalPdfs();
  };

  // Live countdown timer when quiz is active and timed
  const buildWrongTopicsSummary = useCallback(
    (
      questions: StudyQuestion[],
      answers: Array<number | null>
    ): Array<{ tema: number; count: number }> | undefined => {
      const wrongByTema = new Map<number, number>();
      questions.forEach((q, idx) => {
        const ans = answers[idx];
        if (ans === null || q.tema === null) return;
        if (ans !== getCorrectOptionIndex(q.opciones)) {
          wrongByTema.set(q.tema, (wrongByTema.get(q.tema) || 0) + 1);
        }
      });
      if (wrongByTema.size === 0) return undefined;
      return Array.from(wrongByTema.entries())
        .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0] - b[0]))
        .map(([tema, count]) => ({ tema, count }));
    },
    []
  );

  useEffect(() => {
    if (!activeQuiz || activeQuiz.finished || activeQuiz.timeLimitSec <= 0) return;
    const id = window.setInterval(() => {
      setActiveQuiz((prev) => {
        if (!prev || prev.finished) return prev;
        if (prev.timeLeftSec <= 1) {
          // Auto-finish when time runs out
          const elapsed = Math.round((Date.now() - prev.startTime) / 1000);
          const evaluated = evaluateStudyQuiz({
            questions: prev.questions,
            answers: prev.answers,
            dudas: prev.dudas,
            label: prev.label,
            mode: prev.mode,
            timeSpentSec: elapsed,
          });
          const wrongTopicsSummary = buildWrongTopicsSummary(prev.questions, prev.answers);
          void onRecordQuizCompletion({
            ...evaluated,
            wrongTopicsSummary,
            questions: prev.questions,
            answers: prev.answers,
            dudas: prev.dudas,
          });
          return { ...prev, timeLeftSec: 0, finished: true, result: evaluated.record };
        }
        return { ...prev, timeLeftSec: prev.timeLeftSec - 1 };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeQuiz, onRecordQuizCompletion, buildWrongTopicsSummary]);

  const counts = useMemo(() => {
    const wrongCount = allQuestions.filter((q) => Boolean(studyState.wrongMap[q.id])).length;
    const favCount = allQuestions.filter((q) => Boolean(studyState.favMap[q.id])).length;
    const unseenCount = allQuestions.filter((q) => !(studyState.qStats[q.id]?.seen > 0)).length;
    return { wrongCount, favCount, unseenCount };
  }, [allQuestions, studyState.wrongMap, studyState.favMap, studyState.qStats]);

  const startQuizWithConfig = async (cfg: StudyQuizConfig) => {
    if (topicVerifyInFlightRef.current) return;

    let latestQuestions = allQuestions;

    const targetTemas: number[] =
      cfg.scope === 'temas'
        ? cfg.temas
        : cfg.scope === 'bloque'
          ? TEMARIO.filter((t) => t.bloque === cfg.bloque).map((t) => t.num)
          : [];

    if (targetTemas.length > 0 && latestQuestions.length > 0) {
      topicVerifyInFlightRef.current = true;
      const wasAutoRunning = Boolean(autoReaudit?.running);
      if (wasAutoRunning) {
        autoReaudit?.pause();
      }

      const scopeTitle =
        cfg.scope === 'temas'
          ? targetTemas.length === 1
            ? `Tema ${targetTemas[0]}`
            : `${targetTemas.length} temas seleccionados`
          : `Bloque ${cfg.bloque}`;

      let totalMoved = 0;

      try {
        // Phase 1 (<30ms): instant deterministic local reclassification across the entire bank
        if (onReclassifyBankTopicsLocally) {
          const localRes = await onReclassifyBankTopicsLocally();
          latestQuestions = localRes.nextQuestions;
          totalMoved += localRes.movedCount;
        }

        // Phase 2: Gemini verification of any remaining unverified/suspect questions in the requested topic(s)
        // Guarantees out-of-topic questions are moved out BEFORE the quiz is assembled.
        const targetSet = new Set(targetTemas);
        const unverifiedInTarget = latestQuestions.filter(
          (q) =>
            q.bloque === 'TEORIA' &&
            q.tema !== null &&
            targetSet.has(q.tema) &&
            !isTopicVerified(q)
        );

        const maxCandidatesToVerify =
          cfg.scope === 'temas'
            ? Math.min(unverifiedInTarget.length, Math.max(60, (cfg.count || 30) * 2))
            : Math.min(unverifiedInTarget.length, 30);

        if (maxCandidatesToVerify > 0 && onApplyTopicVerificationUpdates) {
          setTopicVerifyGate({
            active: true,
            label: `Comprobando preguntas de ${scopeTitle} antes de empezar...`,
            checked: 0,
            total: maxCandidatesToVerify,
            moved: totalMoved,
          });

          const triedIds = new Set<string>();
          let checkedSoFar = 0;
          const maxBatches = Math.min(3, Math.ceil(maxCandidatesToVerify / 30));

          for (let b = 0; b < maxBatches; b += 1) {
            const batch = pickPendingTopicVerificationBatch(latestQuestions, {
              batchSize: 30,
              priorityTemas: targetTemas,
              restrictToPriorityTemas: true,
              skipIds: triedIds,
            });
            if (batch.length === 0) break;
            batch.forEach((q) => triedIds.add(q.id));

            const controller = new AbortController();
            const timer = window.setTimeout(() => controller.abort(), 14000);
            try {
              const resp = await fetch('/api/study/verify-topic-questions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: controller.signal,
                body: JSON.stringify({
                  questions: batch.map((q) => ({
                    id: q.id,
                    bloque: q.bloque,
                    tema: q.tema,
                    enunciado: q.enunciado,
                    opciones: q.opciones,
                    retroalimentacion: q.retroalimentacion,
                    ref: q.ref,
                  })),
                }),
              });
              window.clearTimeout(timer);
              if (!resp.ok) break;
              const json = (await resp.json().catch(() => null)) as {
                ok?: boolean;
                data?: { items?: TopicVerificationVerdict[] };
              } | null;
              if (!json?.ok || !Array.isArray(json.data?.items)) break;

              const applied = applyTopicVerificationVerdicts(batch, json.data.items);
              if (applied.updates.length > 0) {
                const commitRes = await onApplyTopicVerificationUpdates(applied.updates);
                latestQuestions = commitRes.nextQuestions;
                totalMoved += applied.movedCount;
              }
              checkedSoFar += batch.length;
              setTopicVerifyGate({
                active: true,
                label: `Comprobando preguntas de ${scopeTitle} (${Math.min(checkedSoFar, maxCandidatesToVerify)}/${maxCandidatesToVerify})...`,
                checked: Math.min(checkedSoFar, maxCandidatesToVerify),
                total: maxCandidatesToVerify,
                moved: totalMoved,
              });

              // Stop early once we have plenty of verified questions for the requested count
              const verifiedReady = latestQuestions.filter(
                (q) =>
                  q.bloque === 'TEORIA' &&
                  q.tema !== null &&
                  targetSet.has(q.tema) &&
                  isTopicVerified(q)
              ).length;
              if (cfg.count > 0 && verifiedReady >= cfg.count) {
                break;
              }
            } catch {
              window.clearTimeout(timer);
              break;
            }
          }
        }

        if (totalMoved > 0) {
          onToast(
            totalMoved === 1
              ? `Comprobación previa (${scopeTitle}): 1 pregunta mal clasificada reubicada a su tema correcto.`
              : `Comprobación previa (${scopeTitle}): ${totalMoved} preguntas mal clasificadas reubicadas a su tema correcto.`
          );
        }
      } finally {
        setTopicVerifyGate(null);
        topicVerifyInFlightRef.current = false;
        if (wasAutoRunning) {
          autoReaudit?.resume();
        }
      }
    }

    const { questions, label } = buildStudyQuizQuestions(latestQuestions, cfg, studyState);
    if (questions.length === 0) {
      onToast('No hay preguntas disponibles para esta selección');
      return;
    }
    const timeLimitSec =
      cfg.timerMode === 'oficial'
        ? questions.length * 30
        : cfg.timerMode === 'custom'
        ? Math.max(60, cfg.customMins * 60)
        : 0;

    setActiveQuiz({
      questions,
      answers: new Array<number | null>(questions.length).fill(null),
      dudas: new Array<boolean>(questions.length).fill(false),
      idx: 0,
      mode: cfg.mode,
      label,
      scope: cfg.scope,
      targetBloque: cfg.scope === 'bloque' ? cfg.bloque : undefined,
      targetTemas: cfg.scope === 'temas' ? [...cfg.temas] : undefined,
      startTime: Date.now(),
      timeLimitSec,
      timeLeftSec: timeLimitSec,
      finished: false,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const recordQuizTopicTouches = useCallback(
    (quiz: ActiveStudyQuiz) => {
      const perTema = new Map<number, { ok: number; answered: number }>();
      quiz.questions.forEach((q, idx) => {
        if (q.tema === null) return;
        const ans = quiz.answers[idx];
        const entry = perTema.get(q.tema) || { ok: 0, answered: 0 };
        if (ans !== null) {
          entry.answered += 1;
          if (ans === getCorrectOptionIndex(q.opciones)) entry.ok += 1;
        }
        perTema.set(q.tema, entry);
      });
      perTema.forEach((st, tema) => {
        const acc = st.answered > 0 ? st.ok / st.answered : 0.7;
        onRecordTopicTouches([tema], 'test', acc);
      });
    },
    [onRecordTopicTouches]
  );

  const handleFinishQuiz = () => {
    if (!activeQuiz || activeQuiz.finished) return;
    const elapsed = Math.round((Date.now() - activeQuiz.startTime) / 1000);
    const evaluated = evaluateStudyQuiz({
      questions: activeQuiz.questions,
      answers: activeQuiz.answers,
      dudas: activeQuiz.dudas,
      label: activeQuiz.label,
      mode: activeQuiz.mode,
      timeSpentSec: elapsed,
    });
    const wrongTopicsSummary = buildWrongTopicsSummary(activeQuiz.questions, activeQuiz.answers);
    recordQuizTopicTouches(activeQuiz);
    void onRecordQuizCompletion({
      ...evaluated,
      wrongTopicsSummary,
      questions: activeQuiz.questions,
      answers: activeQuiz.answers,
      dudas: activeQuiz.dudas,
    });
    setActiveQuiz((prev) =>
      prev ? { ...prev, finished: true, result: evaluated.record } : null
    );
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleExportJson = (data: unknown, filename: string, msg: string) => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    onToast(msg);
  };

  // Per-topic stats for Temario & Stats views
  const topicStats = useMemo(() => {
    const map: Record<number, { totalQ: number; seen: number; ok: number }> = {};
    for (let i = 1; i <= 45; i++) map[i] = { totalQ: 0, seen: 0, ok: 0 };
    allQuestions.forEach((q) => {
      if (q.tema === null) return;
      const entry = map[q.tema];
      if (!entry) return;
      entry.totalQ += 1;
      const st = studyState.qStats[q.id];
      if (st) {
        entry.seen += st.seen;
        entry.ok += st.ok;
      }
    });
    return map;
  }, [allQuestions, studyState.qStats]);

  // Overall study KPIs (average score strictly from general 100-question simulacros)
  const statsSummary = useMemo(() => {
    const simStats = computeGeneralSimulacroStats(history, INTERNAL_COMPAT_CUTOFF);
    const count = simStats.generalCount;
    const avg = simStats.avgScore;
    const best = simStats.bestScore;

    const blockAgg: Record<StudyBlockId, { c: number; w: number; t: number }> = {
      A: { c: 0, w: 0, t: 0 },
      B: { c: 0, w: 0, t: 0 },
      C: { c: 0, w: 0, t: 0 },
    };
    history.forEach((h) => {
      (['A', 'B', 'C'] as StudyBlockId[]).forEach((b) => {
        const bs = h.blockStats?.[b];
        if (bs) {
          blockAgg[b].c += bs.c;
          blockAgg[b].w += bs.w;
          blockAgg[b].t += bs.t;
        }
      });
    });

    const weakest = TEMARIO.map((t) => {
      const st = topicStats[t.num];
      const pct = st.seen > 0 ? Math.round((st.ok / st.seen) * 100) : null;
      return { ...t, ...st, pct };
    })
      .filter((t) => t.pct !== null && t.seen >= 1)
      .sort((a, b) => (a.pct ?? 100) - (b.pct ?? 100))
      .slice(0, 6);

    return {
      count,
      topicTestsCount: simStats.topicTestsCount,
      generalSimulacros: simStats.generalSimulacros,
      avg,
      best,
      blockAgg,
      weakest,
    };
  }, [history, topicStats]);

  // Ebbinghaus Forgetting Curve dataset (auto-synced with weekly schedule, daily topics, tests, and PDFs)
  const forgettingCurveDataset = useMemo(
    () =>
      buildForgettingCurveDataset({
        topicTouchMap,
        history,
        allQuestions,
        studyState,
        weeklySchedule,
        customTopics,
        todayIso,
      }),
    [topicTouchMap, history, allQuestions, studyState, weeklySchedule, customTopics, todayIso]
  );

  // If a quiz is active, render StudyQuizView directly
  if (activeQuiz) {
    return (
      <>
        <StudyQuizView
          quiz={activeQuiz}
          favMap={studyState.favMap}
          wrongMap={studyState.wrongMap}
          onSelectOption={(optIdx) => {
            setActiveQuiz((prev) => {
              if (!prev || prev.finished) return prev;
              const nextAnswers = prev.answers.slice();
              if (prev.mode === 'simulacro' && nextAnswers[prev.idx] === optIdx) {
                nextAnswers[prev.idx] = null; // Deselect to blank in simulacro
              } else {
                nextAnswers[prev.idx] = optIdx;
              }
              return { ...prev, answers: nextAnswers };
            });
          }}
          onToggleDuda={() => {
            setActiveQuiz((prev) => {
              if (!prev || prev.finished) return prev;
              const next = prev.dudas.slice();
              next[prev.idx] = !next[prev.idx];
              return { ...prev, dudas: next };
            });
          }}
          onToggleFav={(id) => {
            onToggleFav(id);
          }}
          onJumpTo={(idx) => {
            setActiveQuiz((prev) => (prev ? { ...prev, idx } : null));
          }}
          onFinishQuiz={handleFinishQuiz}
          onShareToRaul={
            activeQuiz.finished && activeQuiz.result && onShareCompletedQuiz
              ? () =>
                  onShareCompletedQuiz({
                    record: activeQuiz.result!,
                    wrongTopicsSummary: buildWrongTopicsSummary(
                      activeQuiz.questions,
                      activeQuiz.answers
                    ),
                    questions: activeQuiz.questions,
                    answers: activeQuiz.answers,
                    dudas: activeQuiz.dudas,
                  })
              : undefined
          }
          onExitQuiz={() => {
            setEditingQuizQuestion(null);
            setActiveQuiz(null);
          }}
          onMarkDominated={(id) => {
            onMarkDominated(id);
            onToast('Fallo marcado como dominado');
          }}
          onEditQuestion={(q) => setEditingQuizQuestion(q)}
          onReassignQuestionTopic={async (question, target, options) => {
            const moved = applyQuestionTopicMove(question, target);
            const res = await onUpdateQuestion(moved);
            if (!res.ok) {
              onToast(res.errorMessage || 'No se pudo mover la pregunta de tema');
              return;
            }
            const currentQuiz = activeQuiz;
            const outcome = currentQuiz
              ? applyQuestionUpdateToActiveQuiz(currentQuiz, moved, {
                  removeIfOutOfScope: options.removeIfOutOfScope,
                })
              : null;
            if (outcome) {
              setActiveQuiz(outcome.nextQuiz);
              if (outcome.recalculatedEval && onUpdateQuizCompletionRecord) {
                void onUpdateQuizCompletionRecord(outcome.recalculatedEval);
              }
            }
            const destLabel = formatQuestionDestinationLabel(moved.bloque, moved.tema);
            if (outcome?.removedFromQuiz) {
              onToast(
                outcome.nextQuiz
                  ? `Pregunta movida a ${destLabel} y retirada de este test`
                  : `Pregunta movida a ${destLabel} (era la última pregunta de este test)`
              );
            } else {
              onToast(`Pregunta movida a ${destLabel} y guardada en el banco`);
            }
          }}
          onReportInvalidQuestion={async (question) => {
            if (onExcludeQuestion) {
              await onExcludeQuestion(question);
            } else {
              await onDeleteQuestion(question);
            }
            const currentQuiz = activeQuiz;
            if (currentQuiz) {
              const updated = removeQuestionFromActiveQuiz(currentQuiz, question.id);
              if (!updated) {
                setActiveQuiz(null);
              } else if (updated.finished) {
                const evaluated = evaluateStudyQuiz({
                  questions: updated.questions,
                  answers: updated.answers,
                  dudas: updated.dudas,
                  label: updated.label,
                  mode: updated.mode,
                  timeSpentSec: updated.result?.timeSpent ?? 0,
                });
                const preservedRecord: StudyHistoryRecord = {
                  ...evaluated.record,
                  id: updated.result?.id ?? evaluated.record.id,
                  date: updated.result?.date ?? evaluated.record.date,
                };
                setActiveQuiz({ ...updated, result: preservedRecord });
                if (onUpdateQuizCompletionRecord) {
                  void onUpdateQuizCompletionRecord({
                    record: preservedRecord,
                    wrongIds: evaluated.wrongIds,
                    correctIds: evaluated.correctIds,
                  });
                }
              } else {
                setActiveQuiz(updated);
              }
            }
            onToast(
              onExcludeQuestion
                ? 'Pregunta descartada como defectuosa (no volverá a salir en tests ni PDFs)'
                : 'Pregunta reportada como inválida y eliminada de la app y del banco'
            );
          }}
          onRetryFailed={() => {
            if (!activeQuiz) return;
            const failedQs = activeQuiz.questions.filter(
              (q, i) =>
                activeQuiz.answers[i] !== null &&
                activeQuiz.answers[i] !== getCorrectOptionIndex(q.opciones)
            );
            if (failedQs.length === 0) return;
            setActiveQuiz({
              questions: failedQs,
              answers: new Array<number | null>(failedQs.length).fill(null),
              dudas: new Array<boolean>(failedQs.length).fill(false),
              idx: 0,
              mode: 'estudio',
              label: `Repaso fallos (${failedQs.length} preg.)`,
              scope: 'fallos',
              startTime: Date.now(),
              timeLimitSec: 0,
              timeLeftSec: 0,
              finished: false,
            });
          }}
        />
        {editingQuizQuestion && (
          <StudyQuestionEditModal
            question={editingQuizQuestion}
            onSave={async (updated) => {
              const res = await onUpdateQuestion(updated);
              if (res.ok) {
                const currentQuiz = activeQuiz;
                const topicChanged =
                  editingQuizQuestion.bloque !== updated.bloque ||
                  editingQuizQuestion.tema !== updated.tema;
                const outcome = currentQuiz
                  ? applyQuestionUpdateToActiveQuiz(currentQuiz, updated, {
                      removeIfOutOfScope: topicChanged,
                    })
                  : null;
                if (outcome) {
                  setActiveQuiz(outcome.nextQuiz);
                  if (outcome.recalculatedEval && onUpdateQuizCompletionRecord) {
                    void onUpdateQuizCompletionRecord(outcome.recalculatedEval);
                  }
                }
                if (outcome?.removedFromQuiz) {
                  const destLabel = formatQuestionDestinationLabel(updated.bloque, updated.tema);
                  onToast(
                    outcome.nextQuiz
                      ? `Pregunta guardada y movida a ${destLabel} (retirada de este test)`
                      : `Pregunta guardada y movida a ${destLabel}`
                  );
                } else {
                  onToast(
                    res.syncedToCloud
                      ? 'Pregunta actualizada y sincronizada en el banco'
                      : 'Pregunta actualizada y guardada en el banco'
                  );
                }
              }
              return res;
            }}
            onClose={() => setEditingQuizQuestion(null)}
          />
        )}
      </>
    );
  }

  return (
    <div className="space-y-5">
      {/* Hidden multi-PDF picker (shows all .pdf files visibly in Windows Explorer, zero-popup, merged in IndexedDB) */}
      <input
        ref={localFilesInputRef}
        type="file"
        multiple
        accept=".pdf,application/pdf"
        onChange={(e) => void handleLocalFilesChosen(e, false)}
        aria-label="Seleccionar archivos PDF de TEMARIO EDUPOL"
        className="hidden"
      />

      {/* Hidden native folder picker for nested subfolders (merges with saved PDFs in IndexedDB so nothing is wiped) */}
      <input
        ref={setLocalFolderInputNode}
        type="file"
        multiple
        accept=".pdf,application/pdf"
        onChange={(e) => void handleLocalFilesChosen(e, false)}
        aria-label="Seleccionar carpeta completa TEMARIO EDUPOL"
        className="hidden"
      />

      {/* Temas que tocan hoy · Sacado del horario sincronizado */}
      <section
        aria-label="Temas que tocan hoy"
        className="rounded-2xl bg-sky-500/[0.07] border border-sky-400/40 p-4 sm:p-5 space-y-3.5"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-bold uppercase tracking-wider text-sky-400">
                <CalendarCheck className="w-3.5 h-3.5" aria-hidden="true" />
                Temas de hoy · {todayStudyPlan.formattedDate}
              </span>
              <span className="inline-flex items-center gap-1 font-mono-num text-[11px] font-semibold px-2 py-0.5 rounded-lg bg-[#090e17]/80 border border-[#223047] text-slate-200">
                <Clock className="w-3 h-3 text-slate-400" aria-hidden="true" />
                {todayStudyPlan.studyBlocks.length > 0
                  ? `${Math.round((todayStudyPlan.totalStudyMinutes / 60) * 10) / 10} h en horario (${todayStudyPlan.doneBlocksCount}/${todayStudyPlan.studyBlocks.length} hechos)`
                  : 'Sin bloques de estudio en horario hoy'}
              </span>
              <span
                data-testid="today-read-counter"
                className={`inline-flex items-center gap-1 font-mono-num text-[11px] font-semibold px-2 py-0.5 rounded-lg border ${
                  todayReadCount > 0
                    ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-300'
                    : 'bg-[#090e17]/80 border-[#223047] text-slate-300'
                }`}
              >
                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                {todayReadCount}/{todayStudyPlan.topicsForToday.length} temas hoy leídos · {readTopicsCount}/45
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-sky-500/15 border border-sky-400/35 text-sky-300">
                Bloque {activeTodayTopic.bloque} · {activeTodayState.activeTopicBlockShort}
              </span>
              {activeTodayState.totalTopics > 1 && (
                <span
                  data-testid="today-topic-progress"
                  className="font-mono-num text-[10px] font-bold px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-400/40 text-amber-200"
                >
                  Tema {activeTodayState.activeIndex + 1} de {activeTodayState.totalTopics}
                </span>
              )}
            </div>

            <div className="space-y-1">
              <h1
                data-testid="today-active-topic-heading"
                className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white"
              >
                Tema {activeTodayTopic.num} · {activeTodayTopic.titulo}
              </h1>
              <p className="text-xs text-slate-300">{activeTodayTopic.norm}</p>
            </div>

            {todayStudyPlan.topicsForToday.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="text-[11px] text-slate-400">
                  Cola de hoy ({todayReadCount}/{todayStudyPlan.topicsForToday.length}):
                </span>
                {todayStudyPlan.topicsForToday.map((temaItem) => {
                  const itemRead = isTemaRead(temaItem.num);
                  const isCurrent = temaItem.num === activeTodayTopic.num;
                  return (
                    <button
                      key={temaItem.num}
                      type="button"
                      aria-current={isCurrent ? 'step' : undefined}
                      data-testid={`today-queue-topic-${temaItem.num}`}
                      onClick={() => {
                        setManualTodayTopicNum(temaItem.num);
                      }}
                      title={`Ver Tema ${temaItem.num} · ${temaItem.titulo}`}
                      className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg border inline-flex items-center gap-1 transition-colors cursor-pointer ${
                        isCurrent
                          ? 'bg-sky-400 border-sky-300 text-slate-950 font-bold'
                          : itemRead
                          ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200 hover:bg-emerald-500/25'
                          : 'bg-[#090e17] border-[#223047] text-slate-300 hover:border-sky-400/50 hover:text-white'
                      }`}
                    >
                      {itemRead && <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />}
                      <span>
                        T{temaItem.num} · {temaItem.titulo.slice(0, 24)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <label htmlFor="study-today-topic-select" className="sr-only">
              Cambiar tema de hoy
            </label>
            <select
              id="study-today-topic-select"
              value={activeTodayTopic.num}
              onChange={(e) => {
                const picked = Number(e.target.value);
                setManualTodayTopicNum(null);
                onSelectDailyTopic(todayDayKey, picked);
              }}
              aria-label={`Cambiar tema asignado para ${todayStudyPlan.dayLabel}`}
              className="min-h-[38px] max-w-[190px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-xs font-semibold text-slate-200 outline-none focus:border-sky-400 cursor-pointer"
            >
              {TEMARIO.map((t) => (
                <option key={t.num} value={t.num}>
                  T{t.num} · {t.titulo.slice(0, 26)}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() =>
                void handleOpenTemaPdf(
                  activeTodayTopic.num,
                  activeTodayTopic.titulo
                )
              }
              aria-label={`Ver Tema ${activeTodayTopic.num} en PDF`}
              className={`min-h-[38px] px-3.5 rounded-xl border font-bold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                temaToDriveMap[activeTodayTopic.num]
                  ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300 hover:bg-emerald-400 hover:text-slate-950'
                  : 'bg-[#090e17] border-[#223047] text-slate-100 hover:border-amber-400 hover:text-amber-300'
              }`}
            >
              <FileText className="w-3.5 h-3.5" aria-hidden="true" />
              Ver tema en PDF
            </button>

            {(() => {
              const activeRead = isTemaRead(activeTodayTopic.num);
              return (
                <button
                  type="button"
                  aria-pressed={activeRead}
                  data-testid="today-topic-read-toggle"
                  onClick={() =>
                    handleToggleTopicReadUi(
                      activeTodayTopic.num,
                      activeTodayTopic.titulo,
                      'tema_leido',
                      { shareWithRaul: true }
                    )
                  }
                  title={
                    activeRead
                      ? 'Tema marcado como leído · Pulsa de nuevo para desmarcarlo'
                      : activeTodayState.nextUnreadTopic
                      ? `Marcar Tema ${activeTodayTopic.num} leído, avisar a Raúl y pasar al Tema ${activeTodayState.nextUnreadTopic.num}`
                      : 'Marcar tema como leído y avisar a Raúl'
                  }
                  aria-label={
                    activeRead
                      ? `Desmarcar Tema ${activeTodayTopic.num} como leído`
                      : `Marcar Tema ${activeTodayTopic.num} leído y enviar a Raúl`
                  }
                  className={`min-h-[38px] px-3.5 rounded-xl border font-bold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    activeRead
                      ? 'bg-emerald-400 border-emerald-300 text-slate-950 hover:bg-emerald-300'
                      : 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300 hover:bg-emerald-400 hover:text-slate-950'
                  }`}
                >
                  {activeRead ? (
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {activeRead ? 'Leído ✓ · Raúl' : 'Leído · Raúl'}
                </button>
              );
            })()}

            <button
              type="button"
              data-testid="today-test-config-trigger"
              onClick={() => setShowTodayTestModal(true)}
              className="min-h-[38px] px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Hacer test de hoy
            </button>
          </div>
        </div>
      </section>

      {/* Sub-tabs: Test / Psicos / Banco / 45 Temas / Stats + Prominent Bank Counter + Top PDF Import */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="tablist"
          aria-label="Secciones de estudio"
          className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#111927] border border-[#223047] overflow-x-auto max-w-full"
        >
          {(
            [
              { id: 'test', label: 'Test' },
              { id: 'psicos', label: 'Psicos' },
              { id: 'banco', label: 'Banco' },
              { id: 'temario', label: '45 Temas' },
              { id: 'stats', label: 'Stats' },
            ] as Array<{ id: StudySubTab; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              role="tab"
              type="button"
              aria-selected={subTab === t.id}
              onClick={() => setSubTab(t.id)}
              className={`min-h-[38px] px-3 sm:px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
                subTab === t.id
                  ? 'bg-sky-400 text-slate-950 font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {t.id === 'psicos' && <Brain className="w-3.5 h-3.5" aria-hidden="true" />}
              {t.label}
              {t.id === 'banco' && pendingExamDrafts.length > 0 && (
                <span
                  data-testid="study-banco-tab-drafts-badge"
                  className={`font-mono-num text-[10px] font-bold px-1.5 py-0.5 rounded-md leading-none ${
                    subTab === 'banco'
                      ? 'bg-slate-950 text-emerald-300'
                      : 'bg-emerald-400 text-slate-950'
                  }`}
                >
                  {pendingExamDrafts.length}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('banco')}
            data-testid="study-bank-counter"
            aria-label={`Banco de preguntas: ${allQuestions.length} preguntas disponibles`}
            className="min-h-[42px] px-3.5 sm:px-4 rounded-xl bg-[#111927] border border-sky-400/40 hover:border-sky-400 transition-colors inline-flex items-center gap-2.5 cursor-pointer"
          >
            <span className="w-7 h-7 rounded-lg bg-sky-400/15 border border-sky-400/30 flex items-center justify-center shrink-0">
              <Database className="w-3.5 h-3.5 text-sky-400" />
            </span>
            <span className="flex items-baseline gap-1.5 text-left">
              <span className="font-mono-num text-base font-bold text-white">
                {allQuestions.length.toLocaleString('es-ES')}
              </span>
              <span className="text-xs font-semibold text-slate-200">
                preguntas en banco
              </span>
              {customQuestions.length > 0 && (
                <span className="hidden sm:inline text-[11px] font-semibold text-emerald-400">
                  (+{customQuestions.length} propias)
                </span>
              )}
            </span>
          </button>
        </div>
      </div>

      {/* SUB-TAB PSICOS: Psicotécnicos Oficiales CNP */}
      {subTab === 'psicos' && (
        <StudyPsicosView
          onPsicoFinished={(record) => onSharePsicoResult?.(record)}
          onToast={onToast}
        />
      )}

      {/* SUB-TAB 1: TEST / SIMULACRO CONFIGURATOR */}
      {subTab === 'test' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <section className="lg:col-span-8 rounded-2xl bg-[#111927] border border-[#223047] p-5 sm:p-6 space-y-5">
            {/* Step 1: Scope */}
            <div className="space-y-2.5">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                1. Tipo de prueba
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {(
                  [
                    { id: 'general', title: 'Simulacro General', sub: 'Ponderado 60/20/20' },
                    { id: 'bloque', title: 'Por Bloque', sub: 'Jurídicas / Sociales / Técnicas' },
                    { id: 'temas', title: 'Por Temas', sub: 'Elige 1 o varios (T1–T45)' },
                    { id: 'fallos', title: 'Repaso Fallos', sub: `${counts.wrongCount} pendientes` },
                    { id: 'favs', title: 'Favoritas', sub: `${counts.favCount} guardadas` },
                    { id: 'novistas', title: 'No vistas', sub: `${counts.unseenCount} sin hacer` },
                  ] as Array<{ id: StudyScope; title: string; sub: string }>
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setConfig((c) => ({ ...c, scope: item.id }))}
                    className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                      config.scope === item.id
                        ? 'bg-sky-400/15 border-sky-400 text-white'
                        : 'bg-[#090e17] border-[#223047] text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    <div className="text-xs font-bold">{item.title}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">{item.sub}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Conditional Block selector */}
            {config.scope === 'bloque' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {(['A', 'B', 'C'] as StudyBlockId[]).map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setConfig((c) => ({ ...c, bloque: b }))}
                    className={`rounded-xl border p-3 text-left cursor-pointer ${
                      config.bloque === b
                        ? 'bg-sky-400/15 border-sky-400 text-white'
                        : 'bg-[#090e17] border-[#223047] text-slate-300'
                    }`}
                  >
                    <div className="text-xs font-bold">Bloque {b} · {BLOQUE_INFO[b].short}</div>
                    <div className="text-[11px] text-slate-400">{BLOQUE_INFO[b].range}</div>
                  </button>
                ))}
              </div>
            )}

            {/* Conditional Multi-Topic selector */}
            {config.scope === 'temas' && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-300">
                    Seleccionados: {config.temas.length} tema(s)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setConfig((c) => ({
                          ...c,
                          temas: TEMARIO.filter((t) => t.bloque === 'A').map((t) => t.num),
                        }))
                      }
                      className="px-2.5 py-1 rounded-lg bg-[#090e17] border border-[#223047] text-[11px] text-sky-300 cursor-pointer"
                    >
                      Bloque A
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setConfig((c) => ({
                          ...c,
                          temas: TEMARIO.filter((t) => t.bloque === 'B').map((t) => t.num),
                        }))
                      }
                      className="px-2.5 py-1 rounded-lg bg-[#090e17] border border-[#223047] text-[11px] text-emerald-300 cursor-pointer"
                    >
                      Bloque B
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setConfig((c) => ({
                          ...c,
                          temas: TEMARIO.filter((t) => t.bloque === 'C').map((t) => t.num),
                        }))
                      }
                      className="px-2.5 py-1 rounded-lg bg-[#090e17] border border-[#223047] text-[11px] text-amber-300 cursor-pointer"
                    >
                      Bloque C
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfig((c) => ({ ...c, temas: [] }))}
                      className="px-2.5 py-1 rounded-lg bg-[#090e17] border border-[#223047] text-[11px] text-slate-400 cursor-pointer"
                    >
                      Limpiar
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-56 overflow-y-auto pr-1">
                  {TEMARIO.map((t) => {
                    const sel = config.temas.includes(t.num);
                    return (
                      <button
                        key={t.num}
                        type="button"
                        onClick={() =>
                          setConfig((c) => ({
                            ...c,
                            temas: sel
                              ? c.temas.filter((n) => n !== t.num)
                              : [...c.temas, t.num].sort((a, b) => a - b),
                          }))
                        }
                        className={`rounded-lg border px-2.5 py-2 text-left text-xs flex items-center justify-between gap-2 cursor-pointer ${
                          sel
                            ? 'bg-sky-400/15 border-sky-400 text-white'
                            : 'bg-[#090e17] border-[#223047] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <span className="truncate">
                          <strong>T{t.num}</strong> · {t.titulo}
                        </span>
                        <span className="font-mono-num text-[10px] shrink-0">
                          {topicStats[t.num]?.totalQ || 0}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Origin / Source filter (All bank vs Drive real files) */}
            <div className="space-y-2 pt-2 border-t border-[#223047]">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Origen de preguntas
              </div>
              <div
                role="radiogroup"
                aria-label="Origen de preguntas para el simulacro interactivo"
                className="grid grid-cols-1 sm:grid-cols-2 gap-2"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={(config.sourceFilter ?? 'all') === 'all'}
                  data-testid="quiz-source-filter-all"
                  onClick={() => setConfig((c) => ({ ...c, sourceFilter: 'all' }))}
                  className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                    (config.sourceFilter ?? 'all') === 'all'
                      ? 'bg-sky-400/15 border-sky-400 text-white'
                      : 'bg-[#090e17] border-[#223047] text-slate-300 hover:text-white'
                  }`}
                >
                  <div className="text-xs font-bold">Todo el banco ({allQuestions.length})</div>
                  <div className="text-[11px] text-slate-400">
                    Incluye todas las preguntas activas disponibles
                  </div>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={config.sourceFilter === 'drive'}
                  data-testid="quiz-source-filter-drive"
                  onClick={() => setConfig((c) => ({ ...c, sourceFilter: 'drive' }))}
                  className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                    config.sourceFilter === 'drive'
                      ? 'bg-emerald-400/15 border-emerald-400 text-white'
                      : 'bg-[#090e17] border-[#223047] text-slate-300 hover:text-white'
                  }`}
                >
                  <div className="text-xs font-bold">
                    Solo archivos reales de Drive ({driveSourceCount})
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Simulacro estricto solo con bancos sincronizados de academia
                  </div>
                </button>
              </div>
            </div>

            {/* Step 2: Mode + Count + Timer */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#223047]">
              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  2. Modo de corrección
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'simulacro', label: 'Simulacro DGP', sub: 'Nota al final · −0,5' },
                      { id: 'estudio', label: 'Modo Estudio', sub: 'Feedback al instante' },
                    ] as Array<{ id: StudyMode; label: string; sub: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setConfig((c) => ({ ...c, mode: m.id }))}
                      className={`rounded-xl border p-3 text-left cursor-pointer ${
                        config.mode === m.id
                          ? 'bg-emerald-400/15 border-emerald-400 text-white'
                          : 'bg-[#090e17] border-[#223047] text-slate-300'
                      }`}
                    >
                      <div className="text-xs font-bold">{m.label}</div>
                      <div className="text-[11px] text-slate-400">{m.sub}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  3. Temporizador
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'oficial', label: 'Oficial', sub: '30s/preg' },
                      { id: 'none', label: 'Libre', sub: 'Sin límite' },
                      { id: 'custom', label: 'Manual', sub: `${config.customMins} min` },
                    ] as Array<{ id: StudyTimerMode; label: string; sub: string }>
                  ).map((tm) => (
                    <button
                      key={tm.id}
                      type="button"
                      onClick={() => setConfig((c) => ({ ...c, timerMode: tm.id }))}
                      className={`rounded-xl border p-2.5 text-center cursor-pointer ${
                        config.timerMode === tm.id
                          ? 'bg-sky-400/15 border-sky-400 text-white'
                          : 'bg-[#090e17] border-[#223047] text-slate-300'
                      }`}
                    >
                      <div className="text-xs font-bold">{tm.label}</div>
                      <div className="text-[10px] text-slate-400">{tm.sub}</div>
                    </button>
                  ))}
                </div>
                {config.timerMode === 'custom' && (
                  <div className="flex items-center gap-2 pt-1">
                    <label htmlFor="custom-timer-mins" className="text-xs text-slate-400 font-medium">
                      Minutos del test:
                    </label>
                    <input
                      id="custom-timer-mins"
                      type="number"
                      min={1}
                      max={180}
                      value={config.customMins}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        setConfig((c) => ({
                          ...c,
                          customMins: Number.isFinite(val) ? Math.max(1, Math.min(180, val)) : 1,
                        }));
                      }}
                      className="w-20 min-h-[36px] rounded-lg bg-[#090e17] border border-[#223047] px-2.5 text-center font-mono-num text-xs font-bold text-white outline-none focus:border-sky-400"
                    />
                    <span className="text-xs text-slate-400">min</span>
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
                4. Número de preguntas
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {[10, 20, 50, 100, 0].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={!customCountMode && config.count === n}
                    onClick={() => {
                      setCustomCountMode(false);
                      setCustomCountError(null);
                      setConfig((c) => ({ ...c, count: n }));
                    }}
                    className={`min-h-[38px] px-4 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                      !customCountMode && config.count === n
                        ? 'bg-sky-400 border-sky-400 text-slate-950'
                        : 'bg-[#090e17] border-[#223047] text-slate-300 hover:text-white'
                    }`}
                  >
                    {n === 0 ? 'Todas' : `${n} preg.`}
                  </button>
                ))}
                <button
                  type="button"
                  aria-pressed={customCountMode}
                  onClick={() => {
                    setCustomCountMode(true);
                    setCustomCountError(null);
                    const parsed = parseInt(customCountInput, 10);
                    if (Number.isFinite(parsed) && parsed >= 1) {
                      setConfig((c) => ({ ...c, count: parsed }));
                    }
                  }}
                  className={`min-h-[38px] px-4 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                    customCountMode
                      ? 'bg-sky-400 border-sky-400 text-slate-950'
                      : 'bg-[#090e17] border-[#223047] text-slate-300 hover:text-white'
                  }`}
                >
                  {customCountMode && config.count > 0
                    ? `Personalizado (${config.count})`
                    : 'Personalizado'}
                </button>
              </div>
              {customCountMode && (
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <label
                    htmlFor="custom-question-count"
                    className="text-xs text-slate-300 font-medium"
                  >
                    Elige cuántas preguntas quieres:
                  </label>
                  <input
                    id="custom-question-count"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={Math.max(1, allQuestions.length)}
                    value={customCountInput}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setCustomCountInput(raw);
                      setCustomCountError(null);
                      const parsed = parseInt(raw, 10);
                      if (Number.isFinite(parsed) && parsed >= 1) {
                        setConfig((c) => ({ ...c, count: parsed }));
                      }
                    }}
                    placeholder="Ej. 15"
                    className="w-24 min-h-[38px] rounded-xl bg-[#090e17] border border-sky-400/60 px-3 text-center font-mono-num text-xs font-bold text-white outline-none focus:border-sky-400"
                  />
                  <span className="text-[11px] text-slate-400">
                    preguntas (banco actual: {allQuestions.length})
                  </span>
                  {customCountError && (
                    <p role="alert" className="w-full text-xs text-rose-400 font-medium">
                      {customCountError}
                    </p>
                  )}
                </div>
              )}
            </div>

            {topicVerifyGate?.active && (
              <div
                data-testid="pretest-topic-verify-banner"
                className="rounded-xl bg-sky-500/10 border border-sky-400/40 px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-sky-200"
              >
                <Loader2 className="w-4 h-4 text-sky-400 animate-spin shrink-0" />
                <span className="font-medium">{topicVerifyGate.label}</span>
              </div>
            )}

            <button
              type="button"
              disabled={Boolean(topicVerifyGate?.active)}
              onClick={() => {
                if (customCountMode) {
                  const parsed = parseInt(customCountInput, 10);
                  if (!Number.isFinite(parsed) || parsed < 1) {
                    setCustomCountError('Introduce un número válido de preguntas (mínimo 1).');
                    return;
                  }
                  setCustomCountError(null);
                  void startQuizWithConfig({ ...config, count: parsed });
                  return;
                }
                void startQuizWithConfig(config);
              }}
              className="w-full min-h-[48px] rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-65 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              {topicVerifyGate?.active ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Comprobando tema...
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" /> Comenzar test ahora
                </>
              )}
            </button>
          </section>

          {/* Right Column: Official Paper Simulacro PDF Generator */}
          <div className="lg:col-span-4">
            <StudyPaperSimulacroCard
              allQuestions={allQuestions}
              customQuestionsCount={customQuestions.length}
              studyState={studyState}
              onConsumePrintableSimNumber={onConsumePrintableSimNumber}
              onSetPrintableSimCounter={onSetPrintableSimCounter}
              officialSimulacros={officialSimulacros}
              officialSimulacrosLoading={officialSimulacrosLoading}
              simulacroCoachPrefs={simulacroCoachPrefs}
              todayCorrectionSlot={todayCorrectionSlot}
              notificationPermission={notificationPermission}
              onSimulacroGenerated={onSimulacroGenerated}
              onUpdateSimulacroQuestions={onUpdateSimulacroQuestions}
              onUpdateBankQuestion={onUpdateQuestion}
              onBatchUpdateBankQuestions={onBatchUpdateQuestions}
              onOpenCorrectionModal={onOpenCorrectionModal}
              onToggleCorrectionAlarm={onToggleCorrectionAlarm}
              onUpdateSimulacroCoachPrefs={onUpdateSimulacroCoachPrefs}
              onEditorOpenChange={(isOpen) => {
                if (!autoReaudit) return;
                if (isOpen) {
                  if (autoReaudit.running && !autoReaudit.paused) {
                    autoReaudit.pause();
                  }
                } else if (autoReaudit.enabled && autoReaudit.paused) {
                  autoReaudit.resume();
                }
              }}
              onPreviewGeneratedPdf={(pdfBytes, fileName, subtitle) => {
                const stableSimKey =
                  fileName
                    .normalize('NFD')
                    .replace(/[\u0300-\u036f]/g, '')
                    .replace(/[^a-zA-Z0-9_-]+/g, '_')
                    .replace(/^_+|_+$/g, '')
                    .slice(0, 80) || 'simulacro';
                setViewingPdf({
                  file: {
                    id: `generated_simulacro_${stableSimKey}`,
                    name: fileName,
                    mimeType: 'application/pdf',
                    matchedTema: null,
                    source: 'local',
                  },
                  temaNum: null,
                  temaTitle: subtitle,
                  directPdfBytes: pdfBytes,
                });
              }}
              onToast={onToast}
            />
          </div>
        </div>
      )}

      {/* Ebbinghaus Forgetting Curve (visible right on the main Estudio Test tab) */}
      {subTab === 'test' && (
        <StudyForgettingCurveCard
          dataset={forgettingCurveDataset}
          todayTopicNum={activeTodayTopic.num}
          todayIso={todayIso}
          onPracticeTopic={(temaNum) =>
            startQuizWithConfig({ ...config, scope: 'temas', temas: [temaNum], count: 0 })
          }
          onMarkTopicReviewed={(temaNum) => {
            recordTopicTouches([temaNum], 'manual', 0.85);
            onToast(`Tema ${temaNum} registrado en la Curva del Olvido`);
          }}
          onRegisterHistoricalTopics={handleRegisterHistoricalTopicsUi}
          onRemoveTopic={onRemoveTopicFromCurve}
          onResetToZero={onResetTopicTouches}
        />
      )}

      {/* SUB-TAB 2: BANCO + DRIVE AUTO-QUIZ IA + IMPORTADOR (solo bloque 1. PDF -> Banco) */}
      {subTab === 'banco' && (
        <div className="space-y-5">
          {/* Bandeja de borradores auditados en segundo plano (Google Apps Script) */}
          {pendingExamDrafts.length > 0 && (
            <section
              data-testid="banco-pending-drafts-card"
              className="rounded-2xl bg-[#111927] border border-emerald-400/45 p-4 sm:p-5 space-y-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 flex items-center justify-center shrink-0">
                    <FileCheck2 className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-display text-sm sm:text-base font-bold text-white">
                      PDFs auditados pendientes de revisión ({pendingExamDrafts.length})
                    </h3>
                    <p className="text-xs text-slate-400">
                      Analizados automáticamente en segundo plano · Revisa en Staging antes de guardar en el banco definitivo
                    </p>
                  </div>
                </div>
                <span className="font-mono-num text-[11px] font-bold px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-emerald-300">
                  Auditoría {CURRENT_AUDIT_VERSION}
                </span>
              </div>

              <div className="space-y-2.5">
                {pendingExamDrafts.map((draft) => {
                  const isUpdating = updatingDraftId === draft.id;
                  return (
                    <div
                      key={draft.id}
                      data-testid={`banco-draft-row-${draft.id}`}
                      className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1.5">
                        <div className="text-sm font-bold text-white break-words">
                          PDF listo para revisión: {draft.nombreArchivo}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono-num">
                          <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 font-semibold">
                            {draft.resumen.verdes} verdes
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-amber-300 font-semibold">
                            {draft.resumen.amarillas} amarillas
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-400/35 text-rose-300 font-semibold">
                            {draft.resumen.rojas} rojas
                          </span>
                          <span className="text-slate-400 text-[11px]">
                            · {draft.resumen.total} preguntas · {formatDraftFechaAnalisis(draft.fechaAnalisis)}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => openExternalDraftInStaging(draft)}
                          data-testid={`banco-draft-review-${draft.id}`}
                          className="min-h-[38px] px-3.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <FileCheck2 className="w-3.5 h-3.5" />
                          Revisar e importar
                        </button>
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => void handleDiscardExternalDraft(draft)}
                          data-testid={`banco-draft-discard-${draft.id}`}
                          className="min-h-[38px] px-3 rounded-xl bg-[#111927] border border-[#223047] hover:border-rose-400/60 disabled:opacity-50 text-slate-300 hover:text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          {isUpdating ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                          Descartar
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <StudyPdfDualUploader
            mode="bank"
            totalQuestions={allQuestions.length}
            customQuestionsCount={customQuestions.length}
            bankImporting={bankPdfImporting}
            bankProgress={bankPdfProgress}
            lastBankImport={lastBankPdfImport}
            temarioPdfCount={localPdfFiles.length}
            temarioPdfs={availablePdfs}
            temaToDriveMap={temaToDriveMap}
            localImporting={localImporting}
            onImportBankPdfs={handleImportBankPdfs}
            onOpenDriveBankPicker={(temaOverride, mode) =>
              setDriveBankPickerConfig({ temaOverride, mode })
            }
            onPickTemarioPdfs={handlePickLocalPdfs}
            onPickTemarioFolder={handlePickLocalFolder}
            onRemoveTemarioPdf={handleRemoveLocalPdf}
            onClearTemarioPdfs={handleClearLocalFolder}
            onOpenTemaPdf={(num, title) => void handleOpenTemaPdf(num, title)}
            onOpenBankTab={() => setSubTab('banco')}
            onOpenTemarioTab={() => setSubTab('temario')}
          />

          <StudyBankView
            allQuestions={allQuestions}
            excludedQuestions={excludedQuestions}
            customQuestionsCount={customQuestions.length}
            driveBankMeta={driveBankMeta}
            driveBankSyncing={driveBankSyncing}
            driveBankSyncError={driveBankSyncError}
            onSyncDriveBank={onSyncDriveBank}
            onAddSingle={onAddSingleQuestion}
            onImportUniversal={onImportUniversalText}
            onUpdateQuestion={onUpdateQuestion}
            onBatchUpdateQuestions={onBatchUpdateQuestions}
            onExcludeQuestion={onExcludeQuestion}
            onRestoreExcludedQuestion={onRestoreExcludedQuestion}
            onDeleteQuestion={onDeleteQuestion}
            onClearQuestionBank={onClearQuestionBank}
            onApplyBankReaudit={onApplyBankReaudit}
            onReclassifyBankTopicsLocally={onReclassifyBankTopicsLocally}
            autoReaudit={autoReaudit}
            onExportBackup={() =>
              handleExportJson(
                onBuildFullBackupPayload(),
                `edupol_backup_${new Date().toISOString().slice(0, 10)}.json`,
                'Copia completa de Estudio descargada'
              )
            }
            onExportCustomBank={() =>
              handleExportJson(
                customQuestions,
                `edupol_banco_${new Date().toISOString().slice(0, 10)}.json`,
                'Banco de preguntas exportado'
              )
            }
            onToast={onToast}
            driveSyncSlot={
              <StudyDriveSyncPanel
                driveAccessToken={driveAccessToken}
                authLoading={authLoading}
                driveFiles={availablePdfs}
                localPdfCount={localPdfFiles.length}
                localFolderName={localFolderName}
                localImporting={localImporting}
                driveFolderId={driveFolderId}
                driveFolderName={driveFolderName}
                driveRootFolders={driveRootFolders}
                driveScannedFoldersCount={driveScannedFoldersCount}
                driveLoading={driveLoading}
                driveError={driveError}
                driveEnableUrl={driveEnableUrl}
                processedDriveFiles={processedDriveFiles}
                generatingFileId={generatingFileId}
                batchProgress={batchProgress}
                onConnectDrive={handleConnectDriveClick}
                onRefreshDrive={async () => {
                  await refreshDrivePdfs(undefined, undefined, { force: true, silent: false });
                }}
                onSelectDriveFolder={handleSelectDriveFolder}
                onPickLocalPdfs={handlePickLocalPdfs}
                onPickLocalFolder={handlePickLocalFolder}
                onClearLocalFolder={handleClearLocalFolder}
                onGenerateFromDriveFile={handleGenerateFromDriveFile}
                onGenerateBatchNewPdfs={handleGenerateBatchNewPdfs}
                onGenerateFromLocalPdf={handleGenerateFromLocalPdf}
                onOpenPdfViewer={(file, temaNum) => {
                  const tObj = TEMARIO.find((t) => t.num === temaNum);
                  setViewingPdf({ file, temaNum, temaTitle: tObj?.titulo || '' });
                }}
              />
            }
          />
        </div>
      )}

      {/* SUB-TAB 3: 45 TEMAS OFICIALES BOE 2026 + APERTURA EN 1 TOQUE (AUTO-SYNC EN SEGUNDO PLANO) */}
      {subTab === 'temario' && (
        <div className="space-y-4">
          {/* Clean Auto-Sync Library Bar (zero manual Drive refresh buttons needed) */}
          <div className="rounded-2xl bg-[#111927] border border-sky-400/25 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs min-w-0">
              <FolderOpen className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="text-slate-300">
                {availablePdfs.length > 0 || driveFolderId ? (
                  <>
                    <strong className="text-white">
                      {driveFiles.length > 0 || driveFolderId
                        ? driveFolderName || 'TEMARIO EDUPOL'
                        : `${localFolderName}`}
                    </strong>{' '}
                    ·{' '}
                    <strong className="text-emerald-400" data-testid="temario-ready-count">
                      {Object.keys(temaToDriveMap).length}/45 temas listos
                    </strong>{' '}
                    · <span className="text-slate-400" data-testid="temario-read-count">{readTopicsCount}/45 leídos</span>
                    <span className="text-slate-500"> · Toca cualquier tema para abrir su PDF</span>
                  </>
                ) : (
                  <>
                    Conecta Google Drive o carga tus PDFs de <strong className="text-white">TEMARIO EDUPOL</strong> una sola vez; después se actualizan solos y cada tema abre en un toque.
                  </>
                )}
              </span>

              {(driveLoading || driveAutoSyncing || drivePrecaching) && (
                <span
                  data-testid="drive-sync-status-badge"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-sky-500/15 border border-sky-400/35 text-sky-300 text-[11px] font-semibold"
                >
                  <RefreshCw className="w-3 h-3 animate-spin" />
                  {drivePrecaching ? 'Preparando temas en segundo plano…' : 'Sincronizando en segundo plano…'}
                </span>
              )}
              {!(driveLoading || driveAutoSyncing || drivePrecaching) && driveSyncStatus.mode === 'active' && (
                <span
                  data-testid="drive-sync-status-badge"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/12 border border-emerald-400/35 text-emerald-300 text-[11px] font-semibold font-mono-num"
                >
                  {driveSyncStatus.label}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!driveAccessToken && !driveFolderId && availablePdfs.length === 0 && (
                <button
                  type="button"
                  disabled={authLoading}
                  onClick={() => void handleConnectDriveClick()}
                  className="min-h-[36px] px-3 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 text-xs font-bold inline-flex items-center gap-2 shrink-0 cursor-pointer"
                >
                  <svg width="14" height="14" viewBox="0 0 48 48" aria-hidden="true">
                    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                  </svg>
                  Conectar Drive
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowTemarioManageTools((prev) => !prev)}
                data-testid="toggle-temario-manage-btn"
                className="min-h-[36px] px-3 rounded-lg bg-[#090e17] border border-[#223047] hover:border-sky-400/60 text-slate-300 hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <FolderInput className="w-3.5 h-3.5 text-emerald-400" />
                {showTemarioManageTools ? 'Ocultar gestión PDFs' : 'Gestionar PDFs'}
              </button>
            </div>
          </div>

          {(showTemarioManageTools || (availablePdfs.length === 0 && !driveFolderId)) && (
            <StudyPdfDualUploader
              mode="temario"
              totalQuestions={allQuestions.length}
              customQuestionsCount={customQuestions.length}
              bankImporting={bankPdfImporting}
              bankProgress={bankPdfProgress}
              lastBankImport={lastBankPdfImport}
              temarioPdfCount={localPdfFiles.length}
              temarioPdfs={availablePdfs}
              temaToDriveMap={temaToDriveMap}
              localImporting={localImporting}
              onImportBankPdfs={handleImportBankPdfs}
              onPickTemarioPdfs={handlePickLocalPdfs}
              onPickTemarioFolder={handlePickLocalFolder}
              onRemoveTemarioPdf={handleRemoveLocalPdf}
              onClearTemarioPdfs={handleClearLocalFolder}
              onOpenTemaPdf={(num, title) => void handleOpenTemaPdf(num, title)}
              onOpenBankTab={() => setSubTab('banco')}
              onOpenTemarioTab={() => setSubTab('temario')}
            />
          )}

          {driveError && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-3.5 py-2.5 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
              <span>{driveError}</span>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {driveEnableUrl && (
                  <a
                    href={driveEnableUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-[11px]"
                  >
                    Activar API Drive →
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => void handleConnectDriveClick()}
                  className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-[11px] cursor-pointer"
                >
                  Conectar Drive
                </button>
              </div>
            </div>
          )}

          <div className="rounded-2xl bg-[#111927] border border-[#223047] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={temarioSearch}
                onChange={(e) => setTemarioSearch(e.target.value)}
                placeholder="Filtrar entre los 45 temas oficiales BOE 2026..."
                aria-label="Buscar tema oficial"
                className="w-full min-h-[40px] pl-8 pr-3 rounded-xl bg-[#090e17] border border-[#223047] text-xs text-white outline-none focus:border-sky-400"
              />
            </div>

            <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#090e17] border border-[#223047]">
              {(['ALL', 'A', 'B', 'C'] as const).map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setTemarioBlock(b)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                    temarioBlock === b ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {b === 'ALL' ? 'Todos (45)' : `Bloque ${b}`}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {TEMARIO.filter((t) => {
              if (temarioBlock !== 'ALL' && t.bloque !== temarioBlock) return false;
              const q = temarioSearch.trim().toLowerCase();
              if (!q) return true;
              return (
                `tema ${t.num} ${t.titulo} ${t.norm}`.toLowerCase().includes(q)
              );
            }).map((t) => {
              const st = topicStats[t.num];
              const pct = st.seen > 0 ? Math.round((st.ok / st.seen) * 100) : null;
              const pdfMatch = temaToDriveMap[t.num];
              const isCachedFast = Boolean(
                pdfMatch &&
                  (pdfMatch.source === 'local' ||
                    pdfMatch.id.startsWith('local_') ||
                    cachedDriveFileIds?.has(pdfMatch.id))
              );
              const topicRead = isTemaRead(t.num);
              return (
                <article
                  key={t.num}
                  className="rounded-xl bg-[#111927] border border-[#223047] hover:border-sky-400/50 transition-colors p-3.5 flex flex-col justify-between gap-2.5"
                >
                  {/* 1-Tap Main Area: tap directly on the topic to open its PDF immediately */}
                  <button
                    type="button"
                    data-testid={`tema-card-open-${t.num}`}
                    onClick={() => void handleOpenTemaPdf(t.num, t.titulo)}
                    className="w-full text-left rounded-lg p-1 -m-1 hover:bg-sky-500/8 focus-visible:outline-2 focus-visible:outline-sky-400 transition-colors cursor-pointer group"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          <span className="font-mono-num font-bold text-sky-400">Tema {t.num}</span>
                          <span className="text-slate-500">·</span>
                          <span className="text-slate-400">Bloque {t.bloque}</span>
                          <span className="text-slate-500">·</span>
                          <span className="font-mono-num text-slate-300">{st.totalQ} preg.</span>
                          {pct !== null && (
                            <span
                              className={`font-mono-num font-bold ${
                                pct >= 70 ? 'text-emerald-400' : 'text-amber-300'
                              }`}
                            >
                              · {pct}% ok
                            </span>
                          )}
                          {pdfMatch && (
                            <span className="text-emerald-400 font-semibold">
                              · {isCachedFast ? 'Listo al instante' : 'PDF Drive'}
                            </span>
                          )}
                        </div>
                        <h3 className="text-sm font-bold text-white group-hover:text-sky-200 leading-snug transition-colors">
                          {t.titulo}
                        </h3>
                        <p className="text-[11px] text-slate-400 truncate">{t.norm}</p>
                      </div>

                      <span
                        aria-hidden="true"
                        className={`shrink-0 mt-0.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                          pdfMatch
                            ? 'bg-emerald-500/12 border-emerald-400/40 text-emerald-300 group-hover:bg-emerald-400 group-hover:text-slate-950'
                            : 'bg-[#090e17] border-[#223047] text-slate-300 group-hover:border-sky-400 group-hover:text-sky-300'
                        }`}
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Abrir
                      </span>
                    </div>
                  </button>

                  <div className="flex items-center gap-2 pt-1 border-t border-[#1c283d]">
                    <button
                      type="button"
                      aria-pressed={topicRead}
                      data-testid={`tema-read-toggle-${t.num}`}
                      title={
                        topicRead
                          ? 'Tema marcado como leído · Pulsa de nuevo para desmarcarlo'
                          : 'Marcar tema como leído'
                      }
                      onClick={() =>
                        handleToggleTopicReadUi(t.num, t.titulo, 'tema_leido')
                      }
                      className={`min-h-[36px] px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                        topicRead
                          ? 'bg-emerald-400 border-emerald-300 text-slate-950 hover:bg-emerald-300'
                          : 'bg-[#090e17] border-[#223047] text-slate-300 hover:border-emerald-400 hover:text-emerald-300'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {topicRead ? 'Leído ✓' : 'Leído'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        startQuizWithConfig({
                          ...config,
                          scope: 'temas',
                          temas: [t.num],
                          count: 0,
                        })
                      }
                      className="flex-1 min-h-[36px] px-2.5 rounded-xl bg-[#090e17] border border-[#223047] hover:border-sky-400 text-sky-400 text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      Hacer test <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* SUB-TAB 4: ESTADÍSTICAS ESTUDIO */}
      {subTab === 'stats' && (
        <div className="space-y-5">
          {/* Curva del Olvido también accesible desde Stats */}
          <StudyForgettingCurveCard
            dataset={forgettingCurveDataset}
            todayTopicNum={activeTodayTopic.num}
            todayIso={todayIso}
            onPracticeTopic={(temaNum) =>
              startQuizWithConfig({ ...config, scope: 'temas', temas: [temaNum], count: 0 })
            }
            onMarkTopicReviewed={(temaNum) => {
              recordTopicTouches([temaNum], 'manual', 0.85);
              onToast(`Tema ${temaNum} registrado en la Curva del Olvido`);
            }}
            onRegisterHistoricalTopics={handleRegisterHistoricalTopicsUi}
            onRemoveTopic={onRemoveTopicFromCurve}
            onResetToZero={onResetTopicTouches}
          />

          {/* Top KPI Row + Block Accuracy */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <section className="lg:col-span-8 rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-2xl font-bold text-white">
                  Evolución simulacros generales 100p (escala 0–10)
                </h2>
                <span className="text-xs font-mono-num text-sky-300 font-semibold">
                  {statsSummary.count > 0
                    ? `Media ${statsSummary.avg.toFixed(2)} / 10 · ${statsSummary.count} sim.`
                    : '— / 10'}
                  {statsSummary.topicTestsCount > 0
                    ? ` · ${statsSummary.topicTestsCount} test por temas`
                    : ''}
                </span>
              </div>

              {statsSummary.generalSimulacros.length === 0 ? (
                <p className="text-xs text-slate-400 py-8 text-center">
                  Completa tu primer simulacro general de 100 preguntas para ver tu evolución sobre 10.
                </p>
              ) : (
                (() => {
                  const pts = statsSummary.generalSimulacros.slice(0, 15).reverse();
                  const left = 28;
                  const right = 340;
                  const top = 12;
                  const bottom = 104;
                  const midY = (top + bottom) / 2;
                  const coords = pts.map((h, i) => {
                    const x =
                      pts.length === 1
                        ? (left + right) / 2
                        : left + (i / (pts.length - 1)) * (right - left);
                    const y = bottom - (Math.max(0, Math.min(10, h.score)) / 10) * (bottom - top);
                    return { x, y, score: h.score, label: h.label };
                  });
                  return (
                    <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
                      <svg viewBox="0 0 360 120" className="w-full h-36 block" aria-label="Gráfica evolución de notas Edupol">
                        <line x1={left} y1={top} x2={right} y2={top} stroke="#1e293b" strokeWidth="1" />
                        <line x1={left} y1={midY} x2={right} y2={midY} stroke="#1e293b" strokeDasharray="3,3" strokeWidth="1" />
                        <line x1={left} y1={bottom} x2={right} y2={bottom} stroke="#1e293b" strokeWidth="1" />
                        <text x="4" y={top + 4} fill="#64748b" fontSize="9">
                          10
                        </text>
                        <text x="8" y={midY + 3} fill="#64748b" fontSize="9">
                          5
                        </text>
                        <text x="8" y={bottom} fill="#64748b" fontSize="9">
                          0
                        </text>
                        {coords.length > 1 && (
                          <polyline
                            fill="none"
                            stroke="#38bdf8"
                            strokeWidth="2.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            points={coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ')}
                          />
                        )}
                        {coords.map((c, idx) => (
                          <circle
                            key={idx}
                            cx={c.x}
                            cy={c.y}
                            r="4"
                            fill={c.score >= 5 ? '#34d399' : '#f87171'}
                            stroke="#090e17"
                            strokeWidth="1.6"
                          />
                        ))}
                      </svg>
                    </div>
                  );
                })()
              )}
            </section>

            <section className="lg:col-span-4 rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-xl font-bold text-white">Resumen sobre 10</h3>
                <span className="font-mono-num text-sm font-bold text-sky-300">
                  {statsSummary.count > 0 ? `${statsSummary.avg.toFixed(2)} / 10` : '— / 10'}
                </span>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-[#223047]">
                <div className="text-xs font-bold text-slate-300">Precisión por bloque</div>
                {(['A', 'B', 'C'] as StudyBlockId[]).map((b) => {
                  const st = statsSummary.blockAgg[b];
                  const answered = st.c + st.w;
                  const pct = answered > 0 ? Math.round((st.c / answered) * 100) : 0;
                  return (
                    <div key={b} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-300">Bloque {b} ({BLOQUE_INFO[b].short})</span>
                        <span className="font-mono-num font-bold text-sky-400">
                          {answered > 0 ? `${pct}%` : '—'}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#090e17] overflow-hidden">
                        <div className="h-full bg-sky-400 rounded-full" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Weakest Topics + History */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <section className="lg:col-span-5 rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3">
              <div className="flex items-center gap-2 text-amber-400">
                <BookOpen className="w-4 h-4" />
                <h3 className="font-display text-xl font-bold text-white">Temas a reforzar</h3>
              </div>
              {statsSummary.weakest.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">
                  A medida que respondas preguntas verás aquí tus temas con menor porcentaje de acierto.
                </p>
              ) : (
                <div className="space-y-2">
                  {statsSummary.weakest.map((t) => (
                    <div
                      key={t.num}
                      className="rounded-xl bg-[#090e17] border border-[#223047] p-3 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate">
                          T{t.num} · {t.titulo}
                        </div>
                        <div className="text-[11px] font-mono-num text-amber-300">
                          {t.pct}% acierto ({t.ok}/{t.seen})
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          startQuizWithConfig({ ...config, scope: 'temas', temas: [t.num], count: 0 })
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-[#172234] text-sky-300 text-[11px] font-bold shrink-0 cursor-pointer"
                      >
                        Repasar
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="lg:col-span-7 rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-3">
              <h3 className="font-display text-xl font-bold text-white">
                Historial de tests ({history.length})
              </h3>
              {history.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">
                  Aún no hay simulacros registrados.
                </p>
              ) : (
                <div className="divide-y divide-[#223047]">
                  {history.slice(0, 20).map((h) => {
                    const isStrong = h.score >= 5;
                    return (
                      <div
                        key={h.id}
                        className="py-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-white truncate">{h.label}</div>
                          <div className="font-mono-num text-[11px] text-slate-400 mt-0.5">
                            {h.date.slice(0, 10)} · {h.correct} ok / {h.wrong} fallos / {h.blank} bl.
                            {h.dudaCount > 0 ? ` · Sin dudas: ${h.scoreNoDudas.toFixed(2)}` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`font-mono-num text-sm font-bold ${
                              isStrong ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {h.score.toFixed(2)} <span className="text-[11px] font-normal text-slate-400">/ 10</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              void onDeleteHistoryRecord(h.id);
                              onToast('Registro de test eliminado');
                            }}
                            aria-label={`Eliminar test ${h.label}`}
                            className="p-1.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
      {/* In-App PDF Viewer Modal for TEMARIO EDUPOL & Generated Simulacros (with Fullscreen) */}
      {viewingPdf && (
        <StudyPdfViewerModal
          file={viewingPdf.file}
          temaNum={viewingPdf.temaNum}
          temaTitle={viewingPdf.temaTitle}
          accessToken={driveAccessToken}
          generating={generatingFileId === viewingPdf.file.id}
          isTopicRead={viewingPdf.temaNum !== null ? isTemaRead(viewingPdf.temaNum) : false}
          directPdfBytes={viewingPdf.directPdfBytes ?? null}
          onGenerateMoreQuestions={
            viewingPdf.directPdfBytes
              ? undefined
              : () =>
                  void handleGenerateFromDriveFile(
                    viewingPdf.file,
                    viewingPdf.temaNum ?? undefined,
                    15
                  )
          }
          onMarkTopicRead={
            viewingPdf.temaNum !== null && !viewingPdf.directPdfBytes
              ? () => {
                  const tNum = viewingPdf.temaNum!;
                  const tTitle = viewingPdf.temaTitle || `Tema ${tNum}`;
                  handleToggleTopicReadUi(tNum, tTitle, 'tema_leido', {
                    shareWithRaul: true,
                    closePdfOnMark: false,
                  });
                }
              : undefined
          }
          onReconnectDrive={() => void handleConnectDriveClick()}
          onDrivePdfCached={onMarkDriveFileCached}
          onClose={() => setViewingPdf(null)}
        />
      )}

      {/* Quick configurator modal for "Hacer test de hoy" */}
      {showTodayTestModal && (() => {
        const topicNums = todayStudyPlan.topicsForToday.map((t) => t.num);
        const topicSet = new Set(topicNums);
        const availableCount = allQuestions.filter(
          (q) => q.bloque === 'TEORIA' && q.tema !== null && topicSet.has(q.tema)
        ).length;
        const topicTitle =
          todayStudyPlan.topicsForToday.length > 1
            ? todayStudyPlan.topicsForToday.map((t) => `Tema ${t.num}`).join(' + ') +
              ` · ${todayStudyPlan.primaryTopic.titulo}`
            : `Tema ${todayStudyPlan.primaryTopic.num} · ${todayStudyPlan.primaryTopic.titulo}`;
        return (
          <TodayTestConfigModal
            topicTitle={topicTitle}
            availableCount={availableCount}
            onClose={() => setShowTodayTestModal(false)}
            onStart={({ count, timed, minutes }) => {
              setShowTodayTestModal(false);
              const nextCfg: StudyQuizConfig = {
                ...config,
                scope: 'temas',
                temas: topicNums,
                count,
                timerMode: timed ? 'custom' : 'none',
                customMins: minutes,
              };
              setConfig(nextCfg);
              startQuizWithConfig(nextCfg);
            }}
          />
        );
      })()}

      {/* Phase 3: Staging Review Modal before saving audited PDF questions into the bank */}
      {stagingSession && (
        <StudyImportStagingModal
          items={stagingSession.items}
          existingBank={allQuestions}
          fileNames={stagingSession.fileNames}
          committing={stagingCommitting}
          onUpdateItems={(next) =>
            setStagingSession((prev) => (prev ? { ...prev, items: next } : null))
          }
          onConfirmImport={handleConfirmStagingImport}
          onDiscardDraft={
            stagingSession.draftId && onMarkExamDraftStatus
              ? async () => {
                  const targetId = stagingSession.draftId!;
                  const ok = await onMarkExamDraftStatus(targetId, 'DESCARTADO');
                  if (ok) {
                    setStagingSession(null);
                    onToast('Borrador marcado como descartado');
                  } else {
                    onToast('No se pudo actualizar el estado del borrador en Firestore');
                  }
                }
              : undefined
          }
          discardingDraft={Boolean(
            stagingSession.draftId && updatingDraftId === stagingSession.draftId
          )}
          onCancel={() => {
            if (!stagingCommitting) {
              setStagingSession(null);
              onToast('Importación cancelada · No se guardó ninguna pregunta en el banco');
            }
          }}
        />
      )}
      {/* Google Drive PDF Picker for 1. PDF -> Banco de preguntas */}
      {driveBankPickerConfig && (
        <StudyDriveBankPickerModal
          driveAccessToken={driveAccessToken}
          authLoading={authLoading}
          initialTema={driveBankPickerConfig.temaOverride}
          initialMode={driveBankPickerConfig.mode}
          importing={bankPdfImporting}
          onConnectDrive={onConnectGoogleDrive}
          onImportSelected={handleImportBankPdfsFromDrive}
          onClose={() => {
            if (!bankPdfImporting) {
              setDriveBankPickerConfig(null);
            }
          }}
        />
      )}
    </div>
  );
};
