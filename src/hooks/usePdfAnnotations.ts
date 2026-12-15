import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  auth,
  clearFirestoreSyncError,
  db,
  isFirestoreQuotaPaused,
  OperationType,
  raceWithFirestoreQuotaPause,
  reportFirestoreError,
} from '../lib/firebase';
import {
  parsePagesJson,
  sanitizeAnnotationDocId,
  serializePagesToJson,
  type PdfAnnotationsByPage,
  type PdfAnnotationStroke,
} from '../utils/pdfAnnotations';

const LOCAL_PREFIX = 'plan_cnp_pdf_annotations_v1_';
const DEBOUNCE_SAVE_MS = 1500;
const MAX_UNDO_HISTORY_PER_PAGE = 30;

interface LocalAnnotationCache {
  pagesJson: string;
  updatedAtMs: number;
  dirty?: boolean;
}

function getStorageKey(docId: string): string {
  return `${LOCAL_PREFIX}${docId}`;
}

function readLocalCache(docId: string): LocalAnnotationCache | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getStorageKey(docId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalAnnotationCache>;
    if (typeof parsed.pagesJson !== 'string') return null;
    return {
      pagesJson: parsed.pagesJson,
      updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : 0,
      dirty: Boolean(parsed.dirty),
    };
  } catch {
    return null;
  }
}

function writeLocalCache(docId: string, pagesJson: string, dirty: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: LocalAnnotationCache = {
      pagesJson,
      updatedAtMs: Date.now(),
      dirty,
    };
    window.localStorage.setItem(getStorageKey(docId), JSON.stringify(payload));
  } catch {
    // Ignore private browsing / storage quota errors
  }
}

export interface UsePdfAnnotationsOptions {
  temaNum?: number | null;
  fileId?: string | null;
  fileName?: string | null;
}

export function usePdfAnnotations({ temaNum, fileId, fileName }: UsePdfAnnotationsOptions) {
  const docId = sanitizeAnnotationDocId(temaNum, fileId, fileName);
  const docKey = docId.slice(0, 160);

  const [user, setUser] = useState<User | null>(() => auth.currentUser);
  const [pages, setPages] = useState<PdfAnnotationsByPage>(() => {
    const cached = readLocalCache(docId);
    return cached ? parsePagesJson(cached.pagesJson) : {};
  });
  const [undoStacks, setUndoStacks] = useState<Record<string, PdfAnnotationStroke[][]>>({});
  const [redoStacks, setRedoStacks] = useState<Record<string, PdfAnnotationStroke[][]>>({});

  const pagesRef = useRef<PdfAnnotationsByPage>(pages);
  pagesRef.current = pages;

  const userRef = useRef<User | null>(user);
  userRef.current = user;

  const docIdRef = useRef<string>(docId);
  docIdRef.current = docId;

  const docKeyRef = useRef<string>(docKey);
  docKeyRef.current = docKey;

  const dirtyRef = useRef<boolean>(Boolean(readLocalCache(docId)?.dirty));
  const lastSyncedJsonRef = useRef<string | null>(null);
  const debounceTimerRef = useRef<number | null>(null);

  // Subscribe to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
    });
    return () => unsub();
  }, []);

  // Reload local cache when switching to a different PDF document
  useEffect(() => {
    const cached = readLocalCache(docId);
    const initialPages = cached ? parsePagesJson(cached.pagesJson) : {};
    setPages(initialPages);
    pagesRef.current = initialPages;
    setUndoStacks({});
    setRedoStacks({});
    dirtyRef.current = Boolean(cached?.dirty);
    lastSyncedJsonRef.current = null;
  }, [docId]);

  const persistToFirestoreNow = useCallback(async (overridePages?: PdfAnnotationsByPage) => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    const activeUser = userRef.current || auth.currentUser;
    const activeDocId = docIdRef.current;
    const activeDocKey = docKeyRef.current;
    const currentPages = overridePages ?? pagesRef.current;
    const pagesJson = serializePagesToJson(currentPages);

    if (!dirtyRef.current && lastSyncedJsonRef.current === pagesJson) {
      return;
    }

    // Always persist locally immediately
    writeLocalCache(activeDocId, pagesJson, true);

    if (!activeUser || isFirestoreQuotaPaused()) {
      return;
    }

    if (lastSyncedJsonRef.current === pagesJson) {
      dirtyRef.current = false;
      writeLocalCache(activeDocId, pagesJson, false);
      return;
    }

    const path = `users/${activeUser.uid}/pdfAnnotations/${activeDocId}`;
    try {
      await raceWithFirestoreQuotaPause(
        setDoc(doc(db, `users/${activeUser.uid}/pdfAnnotations`, activeDocId), {
          userId: activeUser.uid,
          docKey: activeDocKey,
          pagesJson,
          updatedAt: serverTimestamp(),
        })
      );
      lastSyncedJsonRef.current = pagesJson;
      dirtyRef.current = false;
      writeLocalCache(activeDocId, pagesJson, false);
      clearFirestoreSyncError();
    } catch (error) {
      reportFirestoreError(error, OperationType.WRITE, path);
    }
  }, []);

  const scheduleDebouncedSave = useCallback(
    (nextPages: PdfAnnotationsByPage) => {
      const activeDocId = docIdRef.current;
      const pagesJson = serializePagesToJson(nextPages);
      dirtyRef.current = true;
      writeLocalCache(activeDocId, pagesJson, true);

      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        void persistToFirestoreNow();
      }, DEBOUNCE_SAVE_MS);
    },
    [persistToFirestoreNow]
  );

  // Load cloud annotations once when docId or authenticated user becomes available
  useEffect(() => {
    if (!user || isFirestoreQuotaPaused()) return;
    let active = true;
    const path = `users/${user.uid}/pdfAnnotations/${docId}`;

    void getDoc(doc(db, `users/${user.uid}/pdfAnnotations`, docId))
      .then((snap) => {
        if (!active) return;
        if (!snap.exists()) {
          // If we already have local unsynced strokes, push them up once
          if (dirtyRef.current && Object.keys(pagesRef.current).length > 0) {
            void persistToFirestoreNow(pagesRef.current);
          }
          return;
        }

        const data = snap.data() as { pagesJson?: string } | undefined;
        const cloudJson = typeof data?.pagesJson === 'string' ? data.pagesJson : '{}';
        lastSyncedJsonRef.current = cloudJson;

        // Respect unsynced local edits if user drew offline before sign-in; otherwise hydrate from cloud
        if (dirtyRef.current && Object.keys(pagesRef.current).length > 0) {
          void persistToFirestoreNow(pagesRef.current);
          return;
        }

        const cloudPages = parsePagesJson(cloudJson);
        setPages(cloudPages);
        pagesRef.current = cloudPages;
        dirtyRef.current = false;
        writeLocalCache(docId, serializePagesToJson(cloudPages), false);
      })
      .catch((error) => {
        if (active) {
          reportFirestoreError(error, OperationType.GET, path);
        }
      });

    return () => {
      active = false;
    };
  }, [docId, user, persistToFirestoreNow]);

  // Flush any pending unsynced annotations when closing the viewer / unmounting
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (dirtyRef.current) {
        void persistToFirestoreNow(pagesRef.current);
      }
    };
  }, [persistToFirestoreNow]);

  const mutatePageStrokes = useCallback(
    (
      pageNumber: number,
      updater: (prevPageStrokes: PdfAnnotationStroke[]) => PdfAnnotationStroke[]
    ) => {
      const key = String(pageNumber);
      const prevMap = pagesRef.current;
      const prevStrokes = prevMap[key] ?? [];
      const nextStrokes = updater(prevStrokes);

      if (nextStrokes === prevStrokes) return;

      // Push snapshot to per-page undo stack
      setUndoStacks((prev) => {
        const stack = prev[key] ?? [];
        const trimmed =
          stack.length >= MAX_UNDO_HISTORY_PER_PAGE
            ? stack.slice(stack.length - MAX_UNDO_HISTORY_PER_PAGE + 1)
            : stack;
        return { ...prev, [key]: [...trimmed, prevStrokes] };
      });

      // Clear per-page redo stack on new mutation
      setRedoStacks((prev) => {
        if (!prev[key] || prev[key].length === 0) return prev;
        return { ...prev, [key]: [] };
      });

      const nextMap: PdfAnnotationsByPage = { ...prevMap };
      if (nextStrokes.length > 0) {
        nextMap[key] = nextStrokes;
      } else {
        delete nextMap[key];
      }

      pagesRef.current = nextMap;
      setPages(nextMap);
      scheduleDebouncedSave(nextMap);
    },
    [scheduleDebouncedSave]
  );

  const addStroke = useCallback(
    (pageNumber: number, stroke: PdfAnnotationStroke) => {
      mutatePageStrokes(pageNumber, (prev) => [...prev, stroke]);
    },
    [mutatePageStrokes]
  );

  const eraseStroke = useCallback(
    (pageNumber: number, strokeId: string) => {
      mutatePageStrokes(pageNumber, (prev) => {
        if (!prev.some((s) => s.id === strokeId)) return prev;
        return prev.filter((s) => s.id !== strokeId);
      });
    },
    [mutatePageStrokes]
  );

  const eraseStrokes = useCallback(
    (pageNumber: number, strokeIds: string[]) => {
      if (strokeIds.length === 0) return;
      const idSet = new Set(strokeIds);
      mutatePageStrokes(pageNumber, (prev) => {
        const next = prev.filter((s) => !idSet.has(s.id));
        return next.length === prev.length ? prev : next;
      });
    },
    [mutatePageStrokes]
  );

  const replacePageStrokes = useCallback(
    (pageNumber: number, nextStrokes: PdfAnnotationStroke[]) => {
      mutatePageStrokes(pageNumber, () => nextStrokes);
    },
    [mutatePageStrokes]
  );

  const clearPage = useCallback(
    (pageNumber: number) => {
      mutatePageStrokes(pageNumber, (prev) => (prev.length === 0 ? prev : []));
    },
    [mutatePageStrokes]
  );

  const undoPage = useCallback(
    (pageNumber: number) => {
      const key = String(pageNumber);
      setUndoStacks((prevUndo) => {
        const stack = prevUndo[key] ?? [];
        if (stack.length === 0) return prevUndo;
        const previousStrokes = stack[stack.length - 1];
        const currentStrokes = pagesRef.current[key] ?? [];

        setRedoStacks((prevRedo) => ({
          ...prevRedo,
          [key]: [...(prevRedo[key] ?? []), currentStrokes],
        }));

        const nextMap: PdfAnnotationsByPage = { ...pagesRef.current };
        if (previousStrokes.length > 0) {
          nextMap[key] = previousStrokes;
        } else {
          delete nextMap[key];
        }
        pagesRef.current = nextMap;
        setPages(nextMap);
        scheduleDebouncedSave(nextMap);

        return { ...prevUndo, [key]: stack.slice(0, -1) };
      });
    },
    [scheduleDebouncedSave]
  );

  const redoPage = useCallback(
    (pageNumber: number) => {
      const key = String(pageNumber);
      setRedoStacks((prevRedo) => {
        const stack = prevRedo[key] ?? [];
        if (stack.length === 0) return prevRedo;
        const restoredStrokes = stack[stack.length - 1];
        const currentStrokes = pagesRef.current[key] ?? [];

        setUndoStacks((prevUndo) => ({
          ...prevUndo,
          [key]: [...(prevUndo[key] ?? []), currentStrokes],
        }));

        const nextMap: PdfAnnotationsByPage = { ...pagesRef.current };
        if (restoredStrokes.length > 0) {
          nextMap[key] = restoredStrokes;
        } else {
          delete nextMap[key];
        }
        pagesRef.current = nextMap;
        setPages(nextMap);
        scheduleDebouncedSave(nextMap);

        return { ...prevRedo, [key]: stack.slice(0, -1) };
      });
    },
    [scheduleDebouncedSave]
  );

  const flushNow = useCallback(() => {
    if (dirtyRef.current) {
      void persistToFirestoreNow(pagesRef.current);
    }
  }, [persistToFirestoreNow]);

  const canUndoPage = useCallback(
    (pageNumber: number) => (undoStacks[String(pageNumber)]?.length ?? 0) > 0,
    [undoStacks]
  );

  const canRedoPage = useCallback(
    (pageNumber: number) => (redoStacks[String(pageNumber)]?.length ?? 0) > 0,
    [redoStacks]
  );

  return {
    docId,
    pages,
    addStroke,
    eraseStroke,
    eraseStrokes,
    replacePageStrokes,
    clearPage,
    undoPage,
    redoPage,
    canUndoPage,
    canRedoPage,
    flushNow,
  };
}
