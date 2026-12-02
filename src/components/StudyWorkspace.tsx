import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  FileText,
  FolderOpen,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { BLOQUE_INFO, TEMARIO } from '../data/studyData';
import { fetchTemarioEdupolPdfs, type DriveFolderOption } from '../lib/googleDrive';
import type {
  ActiveStudyQuiz,
  StudyBlockId,
  StudyHistoryRecord,
  StudyMode,
  StudyQuestion,
  StudyQuizConfig,
  StudyScope,
  StudyStateData,
  StudyTimerMode,
} from '../types/study';
import {
  buildTemaToDriveMap,
  type DrivePdfFile,
} from '../utils/driveTopicMatcher';
import { buildStudyQuizQuestions, evaluateStudyQuiz } from '../utils/studyEngine';
import { StudyBankView } from './StudyBankView';
import {
  StudyDriveSyncPanel,
  type GeneratedQuestionDraft,
} from './StudyDriveSyncPanel';
import { StudyPdfViewerModal } from './StudyPdfViewerModal';
import { StudyQuizView } from './StudyQuizView';

type StudySubTab = 'test' | 'banco' | 'temario' | 'stats';

interface StudyWorkspaceProps {
  studyState: StudyStateData;
  allQuestions: StudyQuestion[];
  customQuestions: StudyQuestion[];
  history: StudyHistoryRecord[];
  onSetCutoff: (val: number) => void;
  onToggleFav: (id: string) => void;
  onMarkDominated: (id: string) => void;
  onRecordQuizCompletion: (params: {
    record: StudyHistoryRecord;
    wrongIds: string[];
    correctIds: string[];
  }) => Promise<void>;
  onAddSingleQuestion: (input: {
    tema: number;
    enunciado: string;
    opciones: [string, string, string];
    correcta: 0 | 1 | 2;
    ref: string;
    exp: string;
    fuente?: string;
  }) => Promise<{ added: boolean; duplicate?: boolean }>;
  onAddGeneratedQuestionsBatch: (
    items: GeneratedQuestionDraft[]
  ) => Promise<{ added: number; duplicates: number }>;
  onImportUniversalText: (
    rawText: string,
    sourceLabel?: string
  ) => Promise<{ added: number; duplicates: number; skipped: number; restoredBackup: boolean }>;
  onDeleteQuestion: (q: StudyQuestion) => Promise<void>;
  onRestoreBaseQuestions: () => void;
  onDeleteHistoryRecord: (id: string) => Promise<void>;
  onBuildFullBackupPayload: () => Record<string, unknown>;
  driveAccessToken: string | null;
  authLoading: boolean;
  processedDriveFiles: Record<string, { count: number; ts: number }>;
  onMarkDriveFileProcessed: (fileId: string, addedCount: number) => void;
  onConnectGoogleDrive: (forceConsent?: boolean) => Promise<string | null>;
  onToast: (msg: string) => void;
}

export const StudyWorkspace: React.FC<StudyWorkspaceProps> = ({
  studyState,
  allQuestions,
  customQuestions,
  history,
  onSetCutoff,
  onToggleFav,
  onMarkDominated,
  onRecordQuizCompletion,
  onAddSingleQuestion,
  onAddGeneratedQuestionsBatch,
  onImportUniversalText,
  onDeleteQuestion,
  onRestoreBaseQuestions,
  onDeleteHistoryRecord,
  onBuildFullBackupPayload,
  driveAccessToken,
  authLoading,
  processedDriveFiles,
  onMarkDriveFileProcessed,
  onConnectGoogleDrive,
  onToast,
}) => {
  const [subTab, setSubTab] = useState<StudySubTab>('test');
  const [activeQuiz, setActiveQuiz] = useState<ActiveStudyQuiz | null>(null);

  // Google Drive TEMARIO EDUPOL state (remembering chosen Mi unidad folder)
  const [driveFiles, setDriveFiles] = useState<DrivePdfFile[]>([]);
  const [driveFolderId, setDriveFolderId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem('plan_cnp_drive_folder_id');
    } catch {
      return null;
    }
  });
  const [driveFolderName, setDriveFolderName] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem('plan_cnp_drive_folder_name') || 'TEMARIO EDUPOL';
    } catch {
      return 'TEMARIO EDUPOL';
    }
  });
  const [driveRootFolders, setDriveRootFolders] = useState<DriveFolderOption[]>([]);
  const [driveScannedFoldersCount, setDriveScannedFoldersCount] = useState(0);
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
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
  } | null>(null);
  const [pendingViewTema, setPendingViewTema] = useState<number | null>(null);

  // Quiz configurator state
  const [config, setConfig] = useState<StudyQuizConfig>({
    scope: 'general',
    bloque: 'A',
    temas: [1],
    count: 20,
    mode: 'simulacro',
    timerMode: 'oficial',
    customMins: 30,
  });

  // Temario filter
  const [temarioSearch, setTemarioSearch] = useState('');
  const [temarioBlock, setTemarioBlock] = useState<'ALL' | StudyBlockId>('ALL');

  // Cutoff edit input
  const [cutoffInput, setCutoffInput] = useState(String(studyState.cutoff));

  useEffect(() => {
    setCutoffInput(String(studyState.cutoff));
  }, [studyState.cutoff]);

  const temaToDriveMap = useMemo(() => buildTemaToDriveMap(driveFiles), [driveFiles]);

  const refreshDrivePdfs = useCallback(
    async (
      tokenOverride?: string | null,
      folderOverride?: { id: string | null; name: string }
    ) => {
      const token = tokenOverride ?? driveAccessToken;
      if (!token) return [];
      const targetId = folderOverride !== undefined ? folderOverride.id : driveFolderId;
      const targetName =
        folderOverride !== undefined
          ? folderOverride.name
          : driveFolderName || 'TEMARIO EDUPOL';

      setDriveLoading(true);
      setDriveError(null);
      try {
        const res = await fetchTemarioEdupolPdfs(token, targetName, targetId);
        setDriveFiles(res.pdfs);
        setDriveFolderId(res.folderId);
        setDriveFolderName(res.folderName);
        setDriveRootFolders(res.rootFolders);
        setDriveScannedFoldersCount(res.scannedFoldersCount);
        if (!res.folderId) {
          setDriveError(
            res.rootFolders.length > 0
              ? `No se detectó automáticamente "TEMARIO EDUPOL" en Mi unidad (${res.rootFolders.length} carpetas visibles). Selecciónala manualmente arriba en Banco.`
              : 'No se encontró la carpeta "TEMARIO EDUPOL" en Mi unidad. Pulsa «Reconectar» y acepta el permiso de lectura de Google Drive.'
          );
        } else if (res.pdfs.length === 0) {
          setDriveError(
            `Se abrió "Mi unidad / ${res.folderName}" (${res.scannedFoldersCount} subcarpetas revisadas), pero no se detectaron archivos .pdf dentro. Si están en otra carpeta, cámbiala arriba o pulsa Reconectar.`
          );
        }
        return res.pdfs;
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : 'Error leyendo Google Drive.';
        if (rawMsg === 'AUTH_EXPIRED') {
          setDriveError(
            'El permiso de lectura de Google Drive caducó o no se aceptó al iniciar sesión. Pulsa «Reconectar» y marca la casilla de Google Drive.'
          );
        } else {
          setDriveError(rawMsg);
        }
        return [];
      } finally {
        setDriveLoading(false);
      }
    },
    [driveAccessToken, driveFolderId, driveFolderName]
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
      const pdfs = await refreshDrivePdfs(undefined, {
        id: folder?.targetId || null,
        name: folder?.name || 'TEMARIO EDUPOL',
      });
      if (pdfs.length > 0) {
        onToast(`${folder?.name || 'TEMARIO EDUPOL'} · ${pdfs.length} PDFs cargados`);
      }
    },
    [refreshDrivePdfs, onToast]
  );

  // Auto-load TEMARIO EDUPOL PDFs whenever Drive token becomes available
  useEffect(() => {
    if (driveAccessToken && driveFiles.length === 0 && !driveLoading) {
      void refreshDrivePdfs(driveAccessToken);
    }
  }, [driveAccessToken]); // eslint-disable-line react-hooks/exhaustive-deps

  // If user clicked "Ver tema X" before connecting Drive, open it once PDFs load
  useEffect(() => {
    if (pendingViewTema === null || driveLoading) return;
    if (driveFiles.length === 0) return;
    const matched = temaToDriveMap[pendingViewTema];
    const temaObj = TEMARIO.find((t) => t.num === pendingViewTema);
    setPendingViewTema(null);
    if (matched) {
      setViewingPdf({
        file: matched,
        temaNum: pendingViewTema,
        temaTitle: temaObj?.titulo || '',
      });
    } else {
      onToast(
        `Drive conectado (${driveFiles.length} PDFs), pero no se encontró un PDF nombrado para Tema ${pendingViewTema}. Revisa Banco.`
      );
    }
  }, [pendingViewTema, driveFiles, driveLoading, temaToDriveMap, onToast]);

  const handleConnectDriveClick = useCallback(async () => {
    const tok = await onConnectGoogleDrive(true);
    if (tok) {
      const files = await refreshDrivePdfs(tok);
      if (files.length > 0) {
        onToast(`TEMARIO EDUPOL conectado · ${files.length} PDFs listos`);
      }
    }
  }, [onConnectGoogleDrive, refreshDrivePdfs, onToast]);

  const handleGenerateFromDriveFile = useCallback(
    async (file: DrivePdfFile, temaOverride?: number, count = 15) => {
      if (!driveAccessToken) {
        onToast('Conecta Google Drive primero');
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
            count,
            existingStems,
          }),
        });
        const json = (await resp.json()) as {
          ok?: boolean;
          data?: { questions?: GeneratedQuestionDraft[] };
          error?: string;
        };
        if (!resp.ok || !json.ok || !json.data?.questions) {
          throw new Error(json.error || 'No se pudieron generar preguntas para este PDF.');
        }
        const res = await onAddGeneratedQuestionsBatch(json.data.questions);
        onMarkDriveFileProcessed(file.id, res.added);
        onToast(
          `Tema ${temaNum}: +${res.added} preguntas IA añadidas al banco (${res.duplicates} duplicadas)`
        );
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Error generando preguntas desde Drive.');
      } finally {
        setGeneratingFileId(null);
      }
    },
    [allQuestions, driveAccessToken, onAddGeneratedQuestionsBatch, onMarkDriveFileProcessed, onToast]
  );

  const handleGenerateBatchNewPdfs = useCallback(async () => {
    if (!driveAccessToken || driveFiles.length === 0) return;
    const unprocessed = driveFiles.filter((f) => !processedDriveFiles[f.id]);
    const queue = (unprocessed.length > 0 ? unprocessed : driveFiles).slice(0, 12);
    let addedTotal = 0;

    setBatchProgress({ current: 0, total: queue.length, addedTotal: 0 });
    try {
      for (let i = 0; i < queue.length; i++) {
        const file = queue[i];
        setBatchProgress({ current: i + 1, total: queue.length, addedTotal });
        const temaNum = file.matchedTema ?? 1;
        const temaObj = TEMARIO.find((t) => t.num === temaNum);
        const existingStems = allQuestions
          .filter((q) => q.tema === temaNum)
          .slice(0, 40)
          .map((q) => q.enunciado);

        try {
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
          };
          if (resp.ok && json.ok && json.data?.questions) {
            const res = await onAddGeneratedQuestionsBatch(json.data.questions);
            addedTotal += res.added;
            onMarkDriveFileProcessed(file.id, res.added);
            setBatchProgress({ current: i + 1, total: queue.length, addedTotal });
          }
        } catch {
          // Continue with next PDF if one fails
        }
      }
      onToast(`Banco actualizado automáticamente: +${addedTotal} preguntas nuevas desde Drive`);
    } finally {
      setBatchProgress(null);
    }
  }, [
    allQuestions,
    driveAccessToken,
    driveFiles,
    onAddGeneratedQuestionsBatch,
    onMarkDriveFileProcessed,
    onToast,
    processedDriveFiles,
  ]);

  const handleGenerateFromLocalPdf = useCallback(
    async (file: File, temaNum: number, count: number) => {
      if (file.size > 16 * 1024 * 1024) {
        onToast('El PDF supera los 16 MB permitidos');
        return;
      }
      const temaObj = TEMARIO.find((t) => t.num === temaNum);
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const pdfBase64 = btoa(binary);
      const existingStems = allQuestions
        .filter((q) => q.tema === temaNum)
        .slice(0, 40)
        .map((q) => q.enunciado);

      const resp = await fetch('/api/drive/generate-questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: file.name,
          tema: temaNum,
          temaTitle: temaObj?.titulo || '',
          count,
          existingStems,
          pdfBase64,
        }),
      });
      const json = (await resp.json()) as {
        ok?: boolean;
        data?: { questions?: GeneratedQuestionDraft[] };
        error?: string;
      };
      if (!resp.ok || !json.ok || !json.data?.questions) {
        onToast(json.error || 'No se pudieron generar preguntas del PDF local.');
        return;
      }
      const res = await onAddGeneratedQuestionsBatch(json.data.questions);
      onToast(`PDF local (T${temaNum}): +${res.added} preguntas IA añadidas`);
    },
    [allQuestions, onAddGeneratedQuestionsBatch, onToast]
  );

  const handleOpenTemaPdf = async (temaNum: number, temaTitle: string) => {
    if (!driveAccessToken) {
      setPendingViewTema(temaNum);
      await handleConnectDriveClick();
      return;
    }
    let files = driveFiles;
    if (files.length === 0) {
      files = await refreshDrivePdfs(driveAccessToken);
    }
    const map = buildTemaToDriveMap(files);
    const matched = map[temaNum];
    if (matched) {
      setViewingPdf({ file: matched, temaNum, temaTitle });
    } else {
      onToast(
        `No hay un PDF detectado como "Tema ${temaNum}" en TEMARIO EDUPOL. Revisa tus PDFs en Banco.`
      );
      setSubTab('banco');
    }
  };

  // Live countdown timer when quiz is active and timed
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
          void onRecordQuizCompletion(evaluated);
          return { ...prev, timeLeftSec: 0, finished: true, result: evaluated.record };
        }
        return { ...prev, timeLeftSec: prev.timeLeftSec - 1 };
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeQuiz, onRecordQuizCompletion]);

  const counts = useMemo(() => {
    const wrongCount = allQuestions.filter((q) => Boolean(studyState.wrongMap[q.id])).length;
    const favCount = allQuestions.filter((q) => Boolean(studyState.favMap[q.id])).length;
    const unseenCount = allQuestions.filter((q) => !(studyState.qStats[q.id]?.seen > 0)).length;
    return { wrongCount, favCount, unseenCount };
  }, [allQuestions, studyState.wrongMap, studyState.favMap, studyState.qStats]);

  const startQuizWithConfig = (cfg: StudyQuizConfig) => {
    const { questions, label } = buildStudyQuizQuestions(allQuestions, cfg, studyState);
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
      startTime: Date.now(),
      timeLimitSec,
      timeLeftSec: timeLimitSec,
      finished: false,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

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
    void onRecordQuizCompletion(evaluated);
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

  // Overall study KPIs
  const statsSummary = useMemo(() => {
    const count = history.length;
    const avg = count > 0 ? history.reduce((s, h) => s + h.score, 0) / count : 0;
    const best = count > 0 ? Math.max(...history.map((h) => h.score)) : 0;
    const aptos = history.filter((h) => h.score >= studyState.cutoff).length;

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

    return { count, avg, best, aptos, blockAgg, weakest };
  }, [history, studyState.cutoff, topicStats]);

  // If a quiz is active, render StudyQuizView directly
  if (activeQuiz) {
    return (
      <StudyQuizView
        quiz={activeQuiz}
        cutoff={studyState.cutoff}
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
        onExitQuiz={() => setActiveQuiz(null)}
        onMarkDominated={(id) => {
          onMarkDominated(id);
          onToast('Fallo marcado como dominado');
        }}
        onRetryFailed={() => {
          if (!activeQuiz) return;
          const failedQs = activeQuiz.questions.filter(
            (q, i) => activeQuiz.answers[i] !== null && activeQuiz.answers[i] !== q.correcta
          );
          if (failedQs.length === 0) return;
          setActiveQuiz({
            questions: failedQs,
            answers: new Array<number | null>(failedQs.length).fill(null),
            dudas: new Array<boolean>(failedQs.length).fill(false),
            idx: 0,
            mode: 'estudio',
            label: `Repaso fallos (${failedQs.length} preg.)`,
            startTime: Date.now(),
            timeLimitSec: 0,
            timeLeftSec: 0,
            finished: false,
          });
        }}
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Header + Sub-tabs */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-400">
            Edupol · Escala Básica BOE 2026 · {allQuestions.length} preguntas · Corte {studyState.cutoff.toFixed(2)}
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white mt-0.5">
            Estudio & Simulacros CNP
          </h1>
        </div>

        <div
          role="tablist"
          aria-label="Secciones de estudio"
          className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#111927] border border-[#223047] self-start sm:self-auto"
        >
          {(
            [
              { id: 'test', label: 'Test' },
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
              className={`min-h-[38px] px-3 sm:px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                subTab === t.id
                  ? 'bg-sky-400 text-slate-950 font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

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
              <div className="flex flex-wrap gap-2">
                {[10, 20, 50, 100, 0].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setConfig((c) => ({ ...c, count: n }))}
                    className={`min-h-[38px] px-4 rounded-xl border text-xs font-bold cursor-pointer ${
                      config.count === n
                        ? 'bg-sky-400 border-sky-400 text-slate-950'
                        : 'bg-[#090e17] border-[#223047] text-slate-300 hover:text-white'
                    }`}
                  >
                    {n === 0 ? 'Todas' : `${n} preg.`}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={() => startQuizWithConfig(config)}
              className="w-full min-h-[48px] rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Play className="w-4 h-4" /> Comenzar test ahora
            </button>
          </section>

          {/* Right Quick Summary Card */}
          <aside className="lg:col-span-4 rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
            <h2 className="font-display text-2xl font-bold text-white">Estado oposición</h2>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
                <div className="text-[11px] text-slate-400">Nota media</div>
                <div className="font-mono-num text-xl font-bold text-sky-400 mt-0.5">
                  {statsSummary.count > 0 ? statsSummary.avg.toFixed(2) : '—'}
                </div>
              </div>
              <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
                <div className="text-[11px] text-slate-400">Nota de corte</div>
                <div className="font-mono-num text-xl font-bold text-amber-300 mt-0.5">
                  {studyState.cutoff.toFixed(2)}
                </div>
              </div>
              <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
                <div className="text-[11px] text-slate-400">Fallos activos</div>
                <div className="font-mono-num text-xl font-bold text-rose-400 mt-0.5">
                  {counts.wrongCount}
                </div>
              </div>
              <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3">
                <div className="text-[11px] text-slate-400">Tests hechos</div>
                <div className="font-mono-num text-xl font-bold text-emerald-400 mt-0.5">
                  {statsSummary.count}
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-[#090e17] border border-[#223047] p-3.5 text-xs text-slate-300 leading-relaxed space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-white flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" /> Banco IA · Drive
                </span>
                <span className="font-mono-num text-[11px] text-sky-400">
                  {driveAccessToken ? `${driveFiles.length} PDFs` : 'Sin conectar'}
                </span>
              </div>
              <p className="text-slate-400">
                Conecta tu carpeta <strong className="text-slate-200">TEMARIO EDUPOL</strong> para crear preguntas automáticas de tus PDFs y ampliar tus simulacros.
              </p>
              <button
                type="button"
                onClick={() => setSubTab('banco')}
                className="w-full min-h-[36px] rounded-lg bg-sky-400/15 border border-sky-400/40 text-sky-300 hover:bg-sky-400 hover:text-slate-950 font-bold text-xs transition-colors cursor-pointer"
              >
                Abrir sincronización Drive IA
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* SUB-TAB 2: BANCO + DRIVE AUTO-QUIZ IA + IMPORTADOR */}
      {subTab === 'banco' && (
        <StudyBankView
          allQuestions={allQuestions}
          customQuestionsCount={customQuestions.length}
          deletedBaseCount={Object.keys(studyState.deletedQMap).length}
          onAddSingle={onAddSingleQuestion}
          onImportUniversal={onImportUniversalText}
          onDeleteQuestion={onDeleteQuestion}
          onRestoreBase={onRestoreBaseQuestions}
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
              driveFiles={driveFiles}
              driveFolderId={driveFolderId}
              driveFolderName={driveFolderName}
              driveRootFolders={driveRootFolders}
              driveScannedFoldersCount={driveScannedFoldersCount}
              driveLoading={driveLoading}
              driveError={driveError}
              processedDriveFiles={processedDriveFiles}
              generatingFileId={generatingFileId}
              batchProgress={batchProgress}
              onConnectDrive={handleConnectDriveClick}
              onRefreshDrive={async () => {
                await refreshDrivePdfs();
              }}
              onSelectDriveFolder={handleSelectDriveFolder}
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
      )}

      {/* SUB-TAB 3: 45 TEMAS OFICIALES BOE 2026 + VER TEMA PDF DRIVE */}
      {subTab === 'temario' && (
        <div className="space-y-4">
          {/* Drive TEMARIO EDUPOL Status Strip */}
          <div className="rounded-2xl bg-[#111927] border border-sky-400/30 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs">
              <FolderOpen className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="text-slate-300">
                {driveAccessToken ? (
                  <>
                    Carpeta <strong className="text-white">{driveFolderName || 'TEMARIO EDUPOL'}</strong> conectada ·{' '}
                    <strong className="text-emerald-400">
                      {Object.keys(temaToDriveMap).length} temas
                    </strong>{' '}
                    con PDF listo para abrir.
                  </>
                ) : (
                  <>
                    Conecta <strong className="text-white">Google Drive · TEMARIO EDUPOL</strong> para abrir los PDFs de cada tema con «Ver tema».
                  </>
                )}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {driveAccessToken ? (
                <>
                  <button
                    type="button"
                    disabled={driveLoading}
                    onClick={() => void refreshDrivePdfs()}
                    className="min-h-[34px] px-3 rounded-lg bg-[#090e17] border border-[#223047] text-xs font-semibold text-sky-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${driveLoading ? 'animate-spin' : ''}`} />
                    Actualizar PDFs
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubTab('banco')}
                    className="min-h-[34px] px-2.5 rounded-lg bg-[#090e17] border border-[#223047] text-xs font-semibold text-slate-300 hover:text-white cursor-pointer"
                  >
                    Cambiar carpeta
                  </button>
                  {driveError && (
                    <button
                      type="button"
                      disabled={authLoading}
                      onClick={() => void handleConnectDriveClick()}
                      className="min-h-[34px] px-3 rounded-lg bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer"
                    >
                      Reconectar Drive
                    </button>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  disabled={authLoading}
                  onClick={() => void handleConnectDriveClick()}
                  className="min-h-[36px] px-3.5 rounded-lg bg-white hover:bg-slate-100 text-slate-900 text-xs font-semibold inline-flex items-center gap-2 shrink-0 cursor-pointer"
                >
                  <svg width="15" height="15" viewBox="0 0 48 48" aria-hidden="true">
                    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                  </svg>
                  Conectar Drive
                </button>
              )}
            </div>
          </div>
          {driveError && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-3.5 py-2.5 text-xs text-amber-200">
              {driveError}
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
              return (
                <article
                  key={t.num}
                  className="rounded-xl bg-[#111927] border border-[#223047] p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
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
                        <span className="text-emerald-400 font-semibold">· PDF Drive</span>
                      )}
                    </div>
                    <h3 className="text-sm font-bold text-white leading-snug">{t.titulo}</h3>
                    <p className="text-[11px] text-slate-400 truncate">{t.norm}</p>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleOpenTemaPdf(t.num, t.titulo)}
                      className={`flex-1 min-h-[38px] px-3 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                        pdfMatch
                          ? 'bg-emerald-500/12 border-emerald-400/45 text-emerald-300 hover:bg-emerald-400 hover:text-slate-950'
                          : 'bg-[#090e17] border-[#223047] text-slate-200 hover:border-amber-400 hover:text-amber-300'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5" /> Ver tema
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
                      className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#090e17] border border-[#223047] hover:border-sky-400 text-sky-400 text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      Practicar <ArrowRight className="w-3.5 h-3.5" />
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
          {/* Top KPI Row + Cutoff Editor */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <section className="lg:col-span-8 rounded-2xl bg-[#111927] border border-[#223047] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-2xl font-bold text-white">
                  Evolución de notas vs corte ({studyState.cutoff.toFixed(2)})
                </h2>
                <span className="text-xs font-mono-num text-emerald-400 font-semibold">
                  {statsSummary.aptos}/{statsSummary.count} aptos
                </span>
              </div>

              {history.length === 0 ? (
                <p className="text-xs text-slate-400 py-8 text-center">
                  Completa tu primer test o simulacro para ver tu curva de evolución frente a la nota de corte.
                </p>
              ) : (
                (() => {
                  const pts = history.slice(0, 15).reverse();
                  const left = 28;
                  const right = 340;
                  const top = 12;
                  const bottom = 104;
                  const cutoffY = bottom - (studyState.cutoff / 10) * (bottom - top);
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
                        <line
                          x1={left}
                          y1={cutoffY}
                          x2={right}
                          y2={cutoffY}
                          stroke="#f59e0b"
                          strokeDasharray="4,3"
                          strokeWidth="1.4"
                        />
                        <text x="4" y={cutoffY + 3} fill="#fbbf24" fontSize="9" fontWeight="700">
                          {studyState.cutoff.toFixed(1)}
                        </text>
                        <text x="4" y={top + 4} fill="#64748b" fontSize="9">
                          10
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
                            fill={c.score >= studyState.cutoff ? '#34d399' : '#f87171'}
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
              <h3 className="font-display text-xl font-bold text-white">Nota de corte objetivo</h3>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const v = parseFloat(cutoffInput);
                  if (!Number.isFinite(v) || v < 1 || v > 10) return;
                  onSetCutoff(v);
                  onToast(`Nota de corte fijada en ${v.toFixed(2)}`);
                }}
                className="flex items-center gap-2"
              >
                <label htmlFor="cutoff-input" className="sr-only">
                  Nota de corte objetivo
                </label>
                <input
                  id="cutoff-input"
                  type="number"
                  step="0.05"
                  min="1"
                  max="10"
                  value={cutoffInput}
                  onChange={(e) => setCutoffInput(e.target.value)}
                  className="w-24 min-h-[40px] rounded-xl bg-[#090e17] border border-[#223047] px-3 text-center font-mono-num text-sm font-bold text-white outline-none focus:border-amber-400"
                />
                <button
                  type="submit"
                  className="flex-1 min-h-[40px] rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs cursor-pointer"
                >
                  Guardar corte
                </button>
              </form>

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
                    const ok = h.score >= studyState.cutoff;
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
                              ok ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {h.score.toFixed(2)}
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
      {/* In-App PDF Viewer Modal for TEMARIO EDUPOL */}
      {viewingPdf && (
        <StudyPdfViewerModal
          file={viewingPdf.file}
          temaNum={viewingPdf.temaNum}
          temaTitle={viewingPdf.temaTitle}
          accessToken={driveAccessToken}
          generating={generatingFileId === viewingPdf.file.id}
          onGenerateMoreQuestions={() =>
            void handleGenerateFromDriveFile(
              viewingPdf.file,
              viewingPdf.temaNum ?? undefined,
              15
            )
          }
          onClose={() => setViewingPdf(null)}
        />
      )}
    </div>
  );
};
