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
  loadPdfAnnotationBackupFromIdb,
  loadPdfAnnotationFromIdb,
  savePdfAnnotationToIdb,
} from '../lib/localPdfAnnotationsDb';
import {
  countTotalImages,
  countTotalStrokes,
  parseAnnotationsPayload,
  pickBestLocalAnnotationCandidate,
  reconcileAnnotationSources,
  sanitizeAnnotationDocId,
  serializeAnnotationsForLocalStorage,
  serializeStrokesOnlyForCloud,
  type CloudAnnotationSnapshot,
  type LocalAnnotationSnapshot,
  type PdfAnnotationImage,
  type PdfAnnotationImagesByPage,
  type PdfAnnotationsByPage,
  type PdfAnnotationStroke,
} from '../utils/pdfAnnotations';

const LOCAL_PREFIX = 'plan_cnp_pdf_annotations_v1_';
// Coalesce stylus strokes into a single lightweight compact-v2 cloud write every 8s
// (plus immediate flush on exit annotating, backgrounding, or closing the viewer).
const DEBOUNCE_CLOUD_SAVE_MS = 8_000;
const DEBOUNCE_LOCAL_SAVE_MS = 80;
const LOCAL_STORAGE_MIRROR_MAX_CHARS = 280_000;
const MAX_UNDO_HISTORY_PER_PAGE = 40;

export type PdfAnnotationSaveStatus = 'idle' | 'saving' | 'saved_local' | 'saved_cloud';

interface LocalAnnotationCache {
  pagesJson: string;
  updatedAtMs: number;
  dirty?: boolean;
  truncatedMirror?: boolean;
}

interface PageUndoSnapshot {
  strokes: PdfAnnotationStroke[];
  images: PdfAnnotationImage[];
}

function getStorageKey(docId: string): string {
  return `${LOCAL_PREFIX}${docId}`;
}

function readLocalStorageCandidate(docId: string): LocalAnnotationSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getStorageKey(docId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalAnnotationCache>;
    if (typeof parsed.pagesJson !== 'string') return null;
    const payload = parsed.pagesJson ? parseAnnotationsPayload(parsed.pagesJson) : { pages: {}, images: {}, updatedAtMs: 0 };
    const updatedAtMs = Math.max(
      typeof parsed.updatedAtMs === 'number' && Number.isFinite(parsed.updatedAtMs) ? parsed.updatedAtMs : 0,
      payload.updatedAtMs ?? 0
    );
    return {
      pages: payload.pages,
      images: payload.images,
      updatedAtMs,
      dirty: Boolean(parsed.dirty),
      truncatedMirror: Boolean(parsed.truncatedMirror || payload.truncated || !parsed.pagesJson),
    };
  } catch {
    return null;
  }
}

function writeLocalDurableStorage(
  docId: string,
  pages: PdfAnnotationsByPage,
  images: PdfAnnotationImagesByPage,
  updatedAtMs: number,
  dirty: boolean
): Promise<boolean> {
  const strokeCount = countTotalStrokes(pages);
  const imageCount = countTotalImages(images);
  // Primary durable storage: IndexedDB with ZERO destructive size cap + rolling non-empty backup
  const fullLocalJson = serializeAnnotationsForLocalStorage(pages, images, updatedAtMs);
  const idbPromise = savePdfAnnotationToIdb(docId, fullLocalJson, dirty, {
    updatedAtMs,
    strokeCount,
    imageCount,
  });

  if (typeof window !== 'undefined') {
    try {
      // Fast synchronous localStorage mirror ONLY when full payload fits cleanly;
      // otherwise store a tiny sentinel pointing to IndexedDB so localStorage NEVER truncates strokes!
      if (fullLocalJson.length <= LOCAL_STORAGE_MIRROR_MAX_CHARS) {
        const payload: LocalAnnotationCache = {
          pagesJson: fullLocalJson,
          updatedAtMs,
          dirty,
          truncatedMirror: false,
        };
        window.localStorage.setItem(getStorageKey(docId), JSON.stringify(payload));
      } else {
        const strokesOnly = serializeAnnotationsForLocalStorage(pages, {}, updatedAtMs);
        const mirrorFits = strokesOnly.length <= LOCAL_STORAGE_MIRROR_MAX_CHARS;
        const payload: LocalAnnotationCache = {
          pagesJson: mirrorFits ? strokesOnly : '',
          updatedAtMs,
          dirty,
          truncatedMirror: true,
        };
        window.localStorage.setItem(getStorageKey(docId), JSON.stringify(payload));
      }
    } catch {
      // Ignore private browsing / localStorage 5 MB quota errors (IndexedDB holds the full lossless payload)
    }
  }

  return idbPromise;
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
  const initialCandidateRef = useRef<LocalAnnotationSnapshot>(
    readLocalStorageCandidate(docId) ?? {
      pages: {},
      images: {},
      updatedAtMs: 0,
      dirty: false,
    }
  );

  const [pages, setPages] = useState<PdfAnnotationsByPage>(() => initialCandidateRef.current.pages);
  const [imagesByPage, setImagesByPage] = useState<PdfAnnotationImagesByPage>(
    () => initialCandidateRef.current.images
  );
  const [undoStacks, setUndoStacks] = useState<Record<string, PageUndoSnapshot[]>>({});
  const [redoStacks, setRedoStacks] = useState<Record<string, PageUndoSnapshot[]>>({});
  const [saveStatus, setSaveStatus] = useState<PdfAnnotationSaveStatus>('idle');

  const pagesRef = useRef<PdfAnnotationsByPage>(pages);
  pagesRef.current = pages;

  const imagesRef = useRef<PdfAnnotationImagesByPage>(imagesByPage);
  imagesRef.current = imagesByPage;

  const userRef = useRef<User | null>(user);
  userRef.current = user;

  const activeDocIdRef = useRef<string>(docId);
  const activeDocKeyRef = useRef<string>(docKey);

  const updatedAtMsRef = useRef<number>(initialCandidateRef.current.updatedAtMs);
  const dirtyRef = useRef<boolean>(initialCandidateRef.current.dirty);
  const lastSyncedCloudJsonRef = useRef<string | null>(null);
  const debounceCloudTimerRef = useRef<number | null>(null);
  const localCacheTimerRef = useRef<number | null>(null);
  const localMutatedSinceDocOpenRef = useRef<boolean>(false);
  const hadLocalMarksBeforeOpenRef = useRef<boolean>(
    countTotalStrokes(initialCandidateRef.current.pages) > 0 ||
      countTotalImages(initialCandidateRef.current.images) > 0
  );
  const mountedRef = useRef<boolean>(true);
  const lastCloudWriteAtRef = useRef<number>(0);

  const setSaveStatusSafe = useCallback((next: PdfAnnotationSaveStatus) => {
    if (mountedRef.current) {
      setSaveStatus(next);
    }
  }, []);

  const persistSnapshotToCloud = useCallback(
    async (snapshot: {
      docId: string;
      docKey: string;
      pages: PdfAnnotationsByPage;
      images: PdfAnnotationImagesByPage;
      updatedAtMs: number;
      dirty: boolean;
    }): Promise<void> => {
      const targetDocId = snapshot.docId;
      const targetDocKey = snapshot.docKey;
      const ts = snapshot.updatedAtMs || Date.now();

      // Always ensure full lossless copy is written to IndexedDB first
      await writeLocalDurableStorage(
        targetDocId,
        snapshot.pages,
        snapshot.images,
        ts,
        snapshot.dirty
      );

      const cloudStrokesJson = serializeStrokesOnlyForCloud(
        snapshot.pages,
        undefined,
        ts
      );

      const isSameDoc = activeDocIdRef.current === targetDocId;
      if (isSameDoc && !snapshot.dirty && lastSyncedCloudJsonRef.current === cloudStrokesJson) {
        return;
      }

      const activeUser = userRef.current || auth.currentUser;
      if (!activeUser || isFirestoreQuotaPaused()) {
        if (isSameDoc) {
          setSaveStatusSafe('saved_local');
        }
        return;
      }

      // If only local base64 images changed and strokes match cloud, mark clean locally without spending a Firestore write
      if (isSameDoc && lastSyncedCloudJsonRef.current === cloudStrokesJson) {
        dirtyRef.current = false;
        await writeLocalDurableStorage(targetDocId, snapshot.pages, snapshot.images, ts, false);
        setSaveStatusSafe('saved_cloud');
        return;
      }

      if (isSameDoc) {
        setSaveStatusSafe('saving');
      }

      const path = `users/${activeUser.uid}/pdfAnnotations/${targetDocId}`;
      try {
        await raceWithFirestoreQuotaPause(
          setDoc(doc(db, `users/${activeUser.uid}/pdfAnnotations`, targetDocId), {
            userId: activeUser.uid,
            docKey: targetDocKey,
            pagesJson: cloudStrokesJson,
            updatedAt: serverTimestamp(),
          })
        );
        lastCloudWriteAtRef.current = Date.now();
        // Only clear dirty flag if user hasn't made even newer edits while setDoc was in flight!
        if (activeDocIdRef.current === targetDocId && updatedAtMsRef.current === ts) {
          lastSyncedCloudJsonRef.current = cloudStrokesJson;
          dirtyRef.current = false;
          await writeLocalDurableStorage(targetDocId, snapshot.pages, snapshot.images, ts, false);
          setSaveStatusSafe('saved_cloud');
        }
        clearFirestoreSyncError();
      } catch (error) {
        if (activeDocIdRef.current === targetDocId) {
          setSaveStatusSafe('saved_local');
        }
        reportFirestoreError(error, OperationType.WRITE, path);
      }
    },
    [setSaveStatusSafe]
  );

  const flushLocalCacheNow = useCallback(
    (
      overridePages?: PdfAnnotationsByPage,
      overrideImages?: PdfAnnotationImagesByPage
    ) => {
      if (localCacheTimerRef.current !== null) {
        window.clearTimeout(localCacheTimerRef.current);
        localCacheTimerRef.current = null;
      }
      const targetDocId = activeDocIdRef.current;
      const currentPages = overridePages ?? pagesRef.current;
      const currentImages = overrideImages ?? imagesRef.current;
      const ts = updatedAtMsRef.current || Date.now();
      void writeLocalDurableStorage(targetDocId, currentPages, currentImages, ts, dirtyRef.current);
    },
    []
  );

  const persistToFirestoreNow = useCallback(
    async (
      overridePages?: PdfAnnotationsByPage,
      overrideImages?: PdfAnnotationImagesByPage
    ) => {
      if (debounceCloudTimerRef.current !== null) {
        window.clearTimeout(debounceCloudTimerRef.current);
        debounceCloudTimerRef.current = null;
      }
      if (localCacheTimerRef.current !== null) {
        window.clearTimeout(localCacheTimerRef.current);
        localCacheTimerRef.current = null;
      }

      const currentPages = overridePages ?? pagesRef.current;
      const currentImages = overrideImages ?? imagesRef.current;
      const ts = updatedAtMsRef.current || Date.now();
      updatedAtMsRef.current = ts;

      await persistSnapshotToCloud({
        docId: activeDocIdRef.current,
        docKey: activeDocKeyRef.current,
        pages: currentPages,
        images: currentImages,
        updatedAtMs: ts,
        dirty: dirtyRef.current,
      });
    },
    [persistSnapshotToCloud]
  );

  const scheduleDebouncedSave = useCallback(
    (nextPages: PdfAnnotationsByPage, nextImages: PdfAnnotationImagesByPage) => {
      const now = Date.now();
      localMutatedSinceDocOpenRef.current = true;
      dirtyRef.current = true;
      updatedAtMsRef.current = now;
      setSaveStatusSafe('saving');

      // Fast durable local IndexedDB write (80ms coalescing so rapid stylus strokes never drop)
      if (localCacheTimerRef.current !== null) {
        window.clearTimeout(localCacheTimerRef.current);
      }
      const snapDocId = activeDocIdRef.current;
      localCacheTimerRef.current = window.setTimeout(() => {
        localCacheTimerRef.current = null;
        if (activeDocIdRef.current !== snapDocId) return;
        void writeLocalDurableStorage(
          snapDocId,
          pagesRef.current,
          imagesRef.current,
          updatedAtMsRef.current,
          dirtyRef.current
        ).then(() => {
          if (activeDocIdRef.current === snapDocId && dirtyRef.current) {
            setSaveStatusSafe('saved_local');
          }
        });
      }, DEBOUNCE_LOCAL_SAVE_MS);

      // Keep local snapshot in sync synchronously on the very first stroke of a session too
      if (countTotalStrokes(nextPages) === 1 && countTotalImages(nextImages) === 0) {
        void writeLocalDurableStorage(snapDocId, nextPages, nextImages, now, true);
      }

      if (debounceCloudTimerRef.current !== null) {
        window.clearTimeout(debounceCloudTimerRef.current);
      }
      debounceCloudTimerRef.current = window.setTimeout(() => {
        debounceCloudTimerRef.current = null;
        void persistToFirestoreNow();
      }, DEBOUNCE_CLOUD_SAVE_MS);
    },
    [persistToFirestoreNow, setSaveStatusSafe]
  );

  // Subscribe to Firebase Auth state
  useEffect(() => {
    mountedRef.current = true;
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
    });
    return () => {
      mountedRef.current = false;
      unsub();
    };
  }, []);

  // Hydrate atomically from localStorage + IndexedDB (+ rolling backup) + Firestore when docId or user changes.
  // Guarantees: switching docId flushes previous doc first; cloud NEVER wipes richer/dirty/in-progress local marks.
  useEffect(() => {
    let active = true;
    const targetDocId = docId;
    const targetDocKey = docKey;

    const switchedDoc = activeDocIdRef.current !== targetDocId;
    if (switchedDoc) {
      activeDocIdRef.current = targetDocId;
      activeDocKeyRef.current = targetDocKey;
      localMutatedSinceDocOpenRef.current = false;
      lastSyncedCloudJsonRef.current = null;
      setUndoStacks({});
      setRedoStacks({});
    }

    // Step 1: Immediate synchronous read from localStorage mirror (only if user hasn't drawn yet in this open session)
    const lsCandidate = readLocalStorageCandidate(targetDocId);
    if (!localMutatedSinceDocOpenRef.current && lsCandidate && !lsCandidate.truncatedMirror) {
      setPages(lsCandidate.pages);
      pagesRef.current = lsCandidate.pages;
      setImagesByPage(lsCandidate.images);
      imagesRef.current = lsCandidate.images;
      updatedAtMsRef.current = lsCandidate.updatedAtMs;
      dirtyRef.current = lsCandidate.dirty;
      hadLocalMarksBeforeOpenRef.current =
        countTotalStrokes(lsCandidate.pages) > 0 || countTotalImages(lsCandidate.images) > 0;
    } else if (switchedDoc) {
      setPages({});
      pagesRef.current = {};
      setImagesByPage({});
      imagesRef.current = {};
      updatedAtMsRef.current = 0;
      dirtyRef.current = false;
      hadLocalMarksBeforeOpenRef.current = false;
    }

    // Step 2: Load full lossless IndexedDB record (+ rolling safety backup) AND Cloud Firestore together
    const activeUser = user;
    const canFetchCloud = Boolean(activeUser && !isFirestoreQuotaPaused());
    const cloudPath = activeUser ? `users/${activeUser.uid}/pdfAnnotations/${targetDocId}` : null;

    const loadIdbBest = async (): Promise<LocalAnnotationSnapshot> => {
      const [idbRec, backupRec] = await Promise.all([
        loadPdfAnnotationFromIdb(targetDocId),
        loadPdfAnnotationBackupFromIdb(targetDocId),
      ]);

      const toCandidate = (
        rec: Awaited<ReturnType<typeof loadPdfAnnotationFromIdb>>
      ): LocalAnnotationSnapshot | null => {
        if (!rec) return null;
        const parsed = parseAnnotationsPayload(rec.pagesJson);
        return {
          pages: parsed.pages,
          images: parsed.images,
          updatedAtMs: Math.max(rec.updatedAtMs, parsed.updatedAtMs ?? 0),
          dirty: rec.dirty,
          truncatedMirror: false,
        };
      };

      const idbCandidate = toCandidate(idbRec);
      const backupCandidate = toCandidate(backupRec);

      // If main IndexedDB record is missing or unexpectedly empty while backup exists and main wasn't explicitly updated after backup,
      // treat backup as a safety net candidate when localStorage is also empty.
      const effectiveBackup =
        backupCandidate &&
        (countTotalStrokes(backupCandidate.pages) > 0 || countTotalImages(backupCandidate.images) > 0) &&
        (!idbCandidate ||
          (countTotalStrokes(idbCandidate.pages) === 0 &&
            countTotalImages(idbCandidate.images) === 0 &&
            idbCandidate.updatedAtMs === 0))
          ? backupCandidate
          : null;

      return pickBestLocalAnnotationCandidate(lsCandidate, idbCandidate, effectiveBackup);
    };

    void (async () => {
      // First apply IndexedDB immediately so offline/slow-network users see full lossless strokes + images right away
      const bestLocal = await loadIdbBest();
      if (!active || activeDocIdRef.current !== targetDocId) return;

      const localHasAny =
        countTotalStrokes(bestLocal.pages) > 0 || countTotalImages(bestLocal.images) > 0;
      if (localHasAny) {
        hadLocalMarksBeforeOpenRef.current = true;
      }

      if (!localMutatedSinceDocOpenRef.current) {
        setPages(bestLocal.pages);
        pagesRef.current = bestLocal.pages;
        setImagesByPage(bestLocal.images);
        imagesRef.current = bestLocal.images;
        updatedAtMsRef.current = bestLocal.updatedAtMs;
        dirtyRef.current = bestLocal.dirty;

        // Migrate legacy localStorage-only annotations into IndexedDB if IndexedDB was empty
        if (localHasAny) {
          void writeLocalDurableStorage(
            targetDocId,
            bestLocal.pages,
            bestLocal.images,
            bestLocal.updatedAtMs || Date.now(),
            bestLocal.dirty
          );
          setSaveStatusSafe(bestLocal.dirty ? 'saved_local' : 'saved_cloud');
        }
      }

      if (!canFetchCloud || !activeUser || !cloudPath) {
        return;
      }

      try {
        const snap = await getDoc(doc(db, `users/${activeUser.uid}/pdfAnnotations`, targetDocId));
        if (!active || activeDocIdRef.current !== targetDocId) return;

        let cloudSnapshot: CloudAnnotationSnapshot = {
          exists: false,
          pages: {},
          images: {},
          updatedAtMs: 0,
          truncated: false,
          version: 1,
        };

        if (snap.exists()) {
          const data = snap.data() as {
            pagesJson?: string;
            updatedAt?: { toMillis?: () => number };
          } | undefined;
          const cloudJson = typeof data?.pagesJson === 'string' ? data.pagesJson : '{}';
          const parsedCloud = parseAnnotationsPayload(cloudJson);
          // For v2 docs, prefer embedded client _ts; for legacy v1 docs keep 0 so reconciliation knows it may be a legacy 64 KB truncated doc!
          const cloudUpdatedAtMs =
            parsedCloud.version === 2
              ? parsedCloud.updatedAtMs || (typeof data?.updatedAt?.toMillis === 'function' ? data.updatedAt.toMillis() : 0)
              : 0;
          cloudSnapshot = {
            exists: true,
            pages: parsedCloud.pages,
            images: parsedCloud.images,
            updatedAtMs: cloudUpdatedAtMs,
            truncated: Boolean(parsedCloud.truncated),
            version: parsedCloud.version ?? 1,
          };
          lastSyncedCloudJsonRef.current = cloudJson;
        }

        const currentLocalSnapshot: LocalAnnotationSnapshot = localMutatedSinceDocOpenRef.current
          ? {
              pages: pagesRef.current,
              images: imagesRef.current,
              updatedAtMs: updatedAtMsRef.current,
              dirty: true,
            }
          : bestLocal;

        const reconciled = reconcileAnnotationSources({
          local: currentLocalSnapshot,
          cloud: cloudSnapshot,
          localMutatedSinceOpen: localMutatedSinceDocOpenRef.current,
          hadLocalMarksBeforeOpen: hadLocalMarksBeforeOpenRef.current,
        });

        setPages(reconciled.pages);
        pagesRef.current = reconciled.pages;
        setImagesByPage(reconciled.images);
        imagesRef.current = reconciled.images;
        updatedAtMsRef.current = reconciled.updatedAtMs;
        dirtyRef.current = reconciled.dirty;

        await writeLocalDurableStorage(
          targetDocId,
          reconciled.pages,
          reconciled.images,
          reconciled.updatedAtMs || Date.now(),
          reconciled.dirty
        );

        if (reconciled.shouldPushToCloud) {
          void persistSnapshotToCloud({
            docId: targetDocId,
            docKey: targetDocKey,
            pages: reconciled.pages,
            images: reconciled.images,
            updatedAtMs: reconciled.updatedAtMs || Date.now(),
            dirty: true,
          });
        } else if (countTotalStrokes(reconciled.pages) > 0 || countTotalImages(reconciled.images) > 0) {
          setSaveStatusSafe('saved_cloud');
        }
      } catch (error) {
        if (active) {
          reportFirestoreError(error, OperationType.GET, cloudPath);
        }
      }
    })();

    return () => {
      active = false;
      // Flush any unsaved mutations for THIS exact docId before switching PDFs or unmounting
      if (localCacheTimerRef.current !== null) {
        window.clearTimeout(localCacheTimerRef.current);
        localCacheTimerRef.current = null;
      }
      if (debounceCloudTimerRef.current !== null) {
        window.clearTimeout(debounceCloudTimerRef.current);
        debounceCloudTimerRef.current = null;
      }
      if (activeDocIdRef.current === targetDocId && dirtyRef.current) {
        void persistSnapshotToCloud({
          docId: targetDocId,
          docKey: targetDocKey,
          pages: pagesRef.current,
          images: imagesRef.current,
          updatedAtMs: updatedAtMsRef.current || Date.now(),
          dirty: true,
        });
      }
    };
  }, [docId, docKey, user, persistSnapshotToCloud, setSaveStatusSafe]);

  // Flush any pending unsynced annotations when backgrounding, hiding tab, or closing browser
  useEffect(() => {
    const flushOnLeave = () => {
      if (!dirtyRef.current) return;
      flushLocalCacheNow();
      void persistToFirestoreNow(pagesRef.current, imagesRef.current);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && dirtyRef.current) {
        flushOnLeave();
      }
    };
    window.addEventListener('pagehide', flushOnLeave);
    window.addEventListener('beforeunload', flushOnLeave);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.removeEventListener('pagehide', flushOnLeave);
      window.removeEventListener('beforeunload', flushOnLeave);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [flushLocalCacheNow, persistToFirestoreNow]);

  const mutatePageState = useCallback(
    (
      pageNumber: number,
      updater: (prev: PageUndoSnapshot) => PageUndoSnapshot
    ) => {
      const key = String(pageNumber);
      const prevPagesMap = pagesRef.current;
      const prevImagesMap = imagesRef.current;
      const prevSnapshot: PageUndoSnapshot = {
        strokes: prevPagesMap[key] ?? [],
        images: prevImagesMap[key] ?? [],
      };

      const nextSnapshot = updater(prevSnapshot);
      if (
        nextSnapshot.strokes === prevSnapshot.strokes &&
        nextSnapshot.images === prevSnapshot.images
      ) {
        return;
      }

      // Push snapshot to per-page undo stack
      setUndoStacks((prev) => {
        const stack = prev[key] ?? [];
        const trimmed =
          stack.length >= MAX_UNDO_HISTORY_PER_PAGE
            ? stack.slice(stack.length - MAX_UNDO_HISTORY_PER_PAGE + 1)
            : stack;
        return { ...prev, [key]: [...trimmed, prevSnapshot] };
      });

      // Clear per-page redo stack on new mutation
      setRedoStacks((prev) => {
        if (!prev[key] || prev[key].length === 0) return prev;
        return { ...prev, [key]: [] };
      });

      const nextPagesMap: PdfAnnotationsByPage = { ...prevPagesMap };
      if (nextSnapshot.strokes.length > 0) {
        nextPagesMap[key] = nextSnapshot.strokes;
      } else {
        delete nextPagesMap[key];
      }

      const nextImagesMap: PdfAnnotationImagesByPage = { ...prevImagesMap };
      if (nextSnapshot.images.length > 0) {
        nextImagesMap[key] = nextSnapshot.images;
      } else {
        delete nextImagesMap[key];
      }

      pagesRef.current = nextPagesMap;
      imagesRef.current = nextImagesMap;
      setPages(nextPagesMap);
      setImagesByPage(nextImagesMap);
      scheduleDebouncedSave(nextPagesMap, nextImagesMap);
    },
    [scheduleDebouncedSave]
  );

  const addStroke = useCallback(
    (pageNumber: number, stroke: PdfAnnotationStroke) => {
      mutatePageState(pageNumber, (prev) => ({
        ...prev,
        strokes: [...prev.strokes, stroke],
      }));
    },
    [mutatePageState]
  );

  const eraseStroke = useCallback(
    (pageNumber: number, strokeId: string) => {
      mutatePageState(pageNumber, (prev) => {
        if (!prev.strokes.some((s) => s.id === strokeId)) return prev;
        return {
          ...prev,
          strokes: prev.strokes.filter((s) => s.id !== strokeId),
        };
      });
    },
    [mutatePageState]
  );

  const eraseStrokes = useCallback(
    (pageNumber: number, strokeIds: string[]) => {
      if (strokeIds.length === 0) return;
      const idSet = new Set(strokeIds);
      mutatePageState(pageNumber, (prev) => {
        const next = prev.strokes.filter((s) => !idSet.has(s.id));
        return next.length === prev.strokes.length ? prev : { ...prev, strokes: next };
      });
    },
    [mutatePageState]
  );

  const replacePageStrokes = useCallback(
    (pageNumber: number, nextStrokes: PdfAnnotationStroke[]) => {
      mutatePageState(pageNumber, (prev) => ({ ...prev, strokes: nextStrokes }));
    },
    [mutatePageState]
  );

  const addImage = useCallback(
    (pageNumber: number, image: PdfAnnotationImage) => {
      mutatePageState(pageNumber, (prev) => ({
        ...prev,
        images: [...prev.images, image],
      }));
    },
    [mutatePageState]
  );

  const updateImage = useCallback(
    (
      pageNumber: number,
      imageId: string,
      patch: Partial<Pick<PdfAnnotationImage, 'x' | 'y' | 'width' | 'height' | 'naturalRatio'>>
    ) => {
      mutatePageState(pageNumber, (prev) => {
        let changed = false;
        const nextImages = prev.images.map((img) => {
          if (img.id !== imageId) return img;
          const updated = { ...img, ...patch };
          if (
            updated.x === img.x &&
            updated.y === img.y &&
            updated.width === img.width &&
            updated.height === img.height
          ) {
            return img;
          }
          changed = true;
          return updated;
        });
        return changed ? { ...prev, images: nextImages } : prev;
      });
    },
    [mutatePageState]
  );

  const removeImage = useCallback(
    (pageNumber: number, imageId: string) => {
      mutatePageState(pageNumber, (prev) => {
        if (!prev.images.some((img) => img.id === imageId)) return prev;
        return {
          ...prev,
          images: prev.images.filter((img) => img.id !== imageId),
        };
      });
    },
    [mutatePageState]
  );

  const clearPage = useCallback(
    (pageNumber: number) => {
      mutatePageState(pageNumber, (prev) =>
        prev.strokes.length === 0 && prev.images.length === 0
          ? prev
          : { strokes: [], images: [] }
      );
    },
    [mutatePageState]
  );

  const undoPage = useCallback(
    (pageNumber: number) => {
      const key = String(pageNumber);
      setUndoStacks((prevUndo) => {
        const stack = prevUndo[key] ?? [];
        if (stack.length === 0) return prevUndo;
        const previousSnap = stack[stack.length - 1];
        const currentSnap: PageUndoSnapshot = {
          strokes: pagesRef.current[key] ?? [],
          images: imagesRef.current[key] ?? [],
        };

        setRedoStacks((prevRedo) => ({
          ...prevRedo,
          [key]: [...(prevRedo[key] ?? []), currentSnap],
        }));

        const nextPagesMap: PdfAnnotationsByPage = { ...pagesRef.current };
        if (previousSnap.strokes.length > 0) {
          nextPagesMap[key] = previousSnap.strokes;
        } else {
          delete nextPagesMap[key];
        }

        const nextImagesMap: PdfAnnotationImagesByPage = { ...imagesRef.current };
        if (previousSnap.images.length > 0) {
          nextImagesMap[key] = previousSnap.images;
        } else {
          delete nextImagesMap[key];
        }

        pagesRef.current = nextPagesMap;
        imagesRef.current = nextImagesMap;
        setPages(nextPagesMap);
        setImagesByPage(nextImagesMap);
        scheduleDebouncedSave(nextPagesMap, nextImagesMap);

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
        const restoredSnap = stack[stack.length - 1];
        const currentSnap: PageUndoSnapshot = {
          strokes: pagesRef.current[key] ?? [],
          images: imagesRef.current[key] ?? [],
        };

        setUndoStacks((prevUndo) => ({
          ...prevUndo,
          [key]: [...(prevUndo[key] ?? []), currentSnap],
        }));

        const nextPagesMap: PdfAnnotationsByPage = { ...pagesRef.current };
        if (restoredSnap.strokes.length > 0) {
          nextPagesMap[key] = restoredSnap.strokes;
        } else {
          delete nextPagesMap[key];
        }

        const nextImagesMap: PdfAnnotationImagesByPage = { ...imagesRef.current };
        if (restoredSnap.images.length > 0) {
          nextImagesMap[key] = restoredSnap.images;
        } else {
          delete nextImagesMap[key];
        }

        pagesRef.current = nextPagesMap;
        imagesRef.current = nextImagesMap;
        setPages(nextPagesMap);
        setImagesByPage(nextImagesMap);
        scheduleDebouncedSave(nextPagesMap, nextImagesMap);

        return { ...prevRedo, [key]: stack.slice(0, -1) };
      });
    },
    [scheduleDebouncedSave]
  );

  const flushNow = useCallback(
    (options?: { forceCloud?: boolean }) => {
      if (!dirtyRef.current) return;
      flushLocalCacheNow();
      const forceCloud = options?.forceCloud !== false;
      const elapsedSinceCloud = Date.now() - lastCloudWriteAtRef.current;
      if (forceCloud || elapsedSinceCloud >= DEBOUNCE_CLOUD_SAVE_MS) {
        void persistToFirestoreNow(pagesRef.current, imagesRef.current);
      }
    },
    [flushLocalCacheNow, persistToFirestoreNow]
  );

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
    imagesByPage,
    saveStatus,
    addStroke,
    eraseStroke,
    eraseStrokes,
    replacePageStrokes,
    addImage,
    updateImage,
    removeImage,
    clearPage,
    undoPage,
    redoPage,
    canUndoPage,
    canRedoPage,
    flushNow,
  };
}
