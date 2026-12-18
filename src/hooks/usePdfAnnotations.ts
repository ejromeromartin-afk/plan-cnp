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
  loadPdfAnnotationFromIdb,
  savePdfAnnotationToIdb,
} from '../lib/localPdfAnnotationsDb';
import {
  parseAnnotationsPayload,
  sanitizeAnnotationDocId,
  serializeAnnotationsPayload,
  serializeStrokesOnlyForCloud,
  type PdfAnnotationImage,
  type PdfAnnotationImagesByPage,
  type PdfAnnotationsByPage,
  type PdfAnnotationStroke,
} from '../utils/pdfAnnotations';

const LOCAL_PREFIX = 'plan_cnp_pdf_annotations_v1_';
// Coalesce stylus strokes into a single lightweight cloud write every 15s (and flush on close/unmount)
// to protect Firebase Firestore daily free-tier write quotas.
const DEBOUNCE_SAVE_MS = 15_000;
const LOCAL_STORAGE_MIRROR_MAX_CHARS = 220_000;
const MAX_UNDO_HISTORY_PER_PAGE = 30;

interface LocalAnnotationCache {
  pagesJson: string;
  updatedAtMs: number;
  dirty?: boolean;
}

interface PageUndoSnapshot {
  strokes: PdfAnnotationStroke[];
  images: PdfAnnotationImage[];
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
  // Primary durable storage: IndexedDB (supports large base64 esquemas without 5 MB localStorage limits)
  void savePdfAnnotationToIdb(docId, pagesJson, dirty);

  if (typeof window === 'undefined') return;
  try {
    // Only keep a fast synchronous mirror in localStorage when payload is modest;
    // otherwise store strokes-only metadata so localStorage never overflows.
    const mirrorJson =
      pagesJson.length <= LOCAL_STORAGE_MIRROR_MAX_CHARS
        ? pagesJson
        : serializeStrokesOnlyForCloud(parseAnnotationsPayload(pagesJson).pages);
    const payload: LocalAnnotationCache = {
      pagesJson: mirrorJson,
      updatedAtMs: Date.now(),
      dirty,
    };
    window.localStorage.setItem(getStorageKey(docId), JSON.stringify(payload));
  } catch {
    // Ignore private browsing / storage quota errors (IndexedDB holds the full payload)
  }
}

function mergeImageMaps(
  base: PdfAnnotationImagesByPage,
  override: PdfAnnotationImagesByPage
): PdfAnnotationImagesByPage {
  const merged: PdfAnnotationImagesByPage = { ...base };
  for (const [pageKey, list] of Object.entries(override)) {
    if (list && list.length > 0) {
      merged[pageKey] = list;
    }
  }
  return merged;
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
  const initialPayloadRef = useRef(
    (() => {
      const cached = readLocalCache(docId);
      return cached ? parseAnnotationsPayload(cached.pagesJson) : { pages: {}, images: {} };
    })()
  );

  const [pages, setPages] = useState<PdfAnnotationsByPage>(() => initialPayloadRef.current.pages);
  const [imagesByPage, setImagesByPage] = useState<PdfAnnotationImagesByPage>(
    () => initialPayloadRef.current.images
  );
  const [undoStacks, setUndoStacks] = useState<Record<string, PageUndoSnapshot[]>>({});
  const [redoStacks, setRedoStacks] = useState<Record<string, PageUndoSnapshot[]>>({});

  const pagesRef = useRef<PdfAnnotationsByPage>(pages);
  pagesRef.current = pages;

  const imagesRef = useRef<PdfAnnotationImagesByPage>(imagesByPage);
  imagesRef.current = imagesByPage;

  const userRef = useRef<User | null>(user);
  userRef.current = user;

  const docIdRef = useRef<string>(docId);
  docIdRef.current = docId;

  const docKeyRef = useRef<string>(docKey);
  docKeyRef.current = docKey;

  const dirtyRef = useRef<boolean>(Boolean(readLocalCache(docId)?.dirty));
  const lastSyncedCloudJsonRef = useRef<string | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const localCacheTimerRef = useRef<number | null>(null);
  const localMutatedSinceDocOpenRef = useRef<boolean>(false);

  const flushLocalCacheNow = useCallback(
    (
      overridePages?: PdfAnnotationsByPage,
      overrideImages?: PdfAnnotationImagesByPage
    ) => {
      if (localCacheTimerRef.current !== null) {
        window.clearTimeout(localCacheTimerRef.current);
        localCacheTimerRef.current = null;
      }
      const activeDocId = docIdRef.current;
      const currentPages = overridePages ?? pagesRef.current;
      const currentImages = overrideImages ?? imagesRef.current;
      const fullJson = serializeAnnotationsPayload(currentPages, currentImages);
      writeLocalCache(activeDocId, fullJson, dirtyRef.current);
      return fullJson;
    },
    []
  );

  // Subscribe to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
    });
    return () => unsub();
  }, []);

  // Reload local cache (localStorage fast path + IndexedDB full payload with images) when switching PDF
  useEffect(() => {
    let active = true;
    localMutatedSinceDocOpenRef.current = false;

    if (localCacheTimerRef.current !== null) {
      window.clearTimeout(localCacheTimerRef.current);
      localCacheTimerRef.current = null;
    }
    const cached = readLocalCache(docId);
    const parsed = cached ? parseAnnotationsPayload(cached.pagesJson) : { pages: {}, images: {} };
    setPages(parsed.pages);
    pagesRef.current = parsed.pages;
    setImagesByPage(parsed.images);
    imagesRef.current = parsed.images;
    setUndoStacks({});
    setRedoStacks({});
    dirtyRef.current = Boolean(cached?.dirty);
    lastSyncedCloudJsonRef.current = null;

    void loadPdfAnnotationFromIdb(docId).then((idbRec) => {
      if (!active || localMutatedSinceDocOpenRef.current) return;
      if (idbRec) {
        const idbParsed = parseAnnotationsPayload(idbRec.pagesJson);
        const idbIsNewerOrRicher =
          idbRec.updatedAtMs >= (cached?.updatedAtMs ?? 0) ||
          Object.keys(idbParsed.images).length > Object.keys(parsed.images).length;
        if (idbIsNewerOrRicher) {
          setPages(idbParsed.pages);
          pagesRef.current = idbParsed.pages;
          setImagesByPage(idbParsed.images);
          imagesRef.current = idbParsed.images;
          dirtyRef.current = Boolean(idbRec.dirty || cached?.dirty);
        }
      } else if (cached && cached.pagesJson) {
        // One-time migration from legacy localStorage into IndexedDB
        void savePdfAnnotationToIdb(docId, cached.pagesJson, Boolean(cached.dirty));
      }
    });

    return () => {
      active = false;
    };
  }, [docId]);

  const persistToFirestoreNow = useCallback(
    async (
      overridePages?: PdfAnnotationsByPage,
      overrideImages?: PdfAnnotationImagesByPage
    ) => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (localCacheTimerRef.current !== null) {
        window.clearTimeout(localCacheTimerRef.current);
        localCacheTimerRef.current = null;
      }

      const activeUser = userRef.current || auth.currentUser;
      const activeDocId = docIdRef.current;
      const activeDocKey = docKeyRef.current;
      const currentPages = overridePages ?? pagesRef.current;
      const currentImages = overrideImages ?? imagesRef.current;

      // Always persist FULL payload (strokes + images) locally in IndexedDB immediately
      const fullLocalJson = serializeAnnotationsPayload(currentPages, currentImages);
      // Cloud syncs ONLY lightweight strokes (<= 64 KiB, zero base64 images)
      const cloudStrokesJson = serializeStrokesOnlyForCloud(currentPages);

      if (!dirtyRef.current && lastSyncedCloudJsonRef.current === cloudStrokesJson) {
        return;
      }

      writeLocalCache(activeDocId, fullLocalJson, true);

      if (!activeUser || isFirestoreQuotaPaused()) {
        return;
      }

      // Skip cloud write completely if strokes did not change (e.g. only local image moved/added)
      if (lastSyncedCloudJsonRef.current === cloudStrokesJson) {
        dirtyRef.current = false;
        writeLocalCache(activeDocId, fullLocalJson, false);
        return;
      }

      const path = `users/${activeUser.uid}/pdfAnnotations/${activeDocId}`;
      try {
        await raceWithFirestoreQuotaPause(
          setDoc(doc(db, `users/${activeUser.uid}/pdfAnnotations`, activeDocId), {
            userId: activeUser.uid,
            docKey: activeDocKey,
            pagesJson: cloudStrokesJson,
            updatedAt: serverTimestamp(),
          })
        );
        lastSyncedCloudJsonRef.current = cloudStrokesJson;
        dirtyRef.current = false;
        writeLocalCache(activeDocId, fullLocalJson, false);
        clearFirestoreSyncError();
      } catch (error) {
        reportFirestoreError(error, OperationType.WRITE, path);
      }
    },
    []
  );

  const scheduleDebouncedSave = useCallback(
    (_nextPages: PdfAnnotationsByPage, _nextImages: PdfAnnotationImagesByPage) => {
      localMutatedSinceDocOpenRef.current = true;
      dirtyRef.current = true;

      // Defer local IndexedDB serialization by 250ms so rapid stylus strokes never stall the main thread.
      if (localCacheTimerRef.current !== null) {
        window.clearTimeout(localCacheTimerRef.current);
      }
      localCacheTimerRef.current = window.setTimeout(() => {
        localCacheTimerRef.current = null;
        flushLocalCacheNow();
      }, 250);

      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        void persistToFirestoreNow();
      }, DEBOUNCE_SAVE_MS);
    },
    [flushLocalCacheNow, persistToFirestoreNow]
  );

  // Load cloud annotations once when docId or authenticated user becomes available
  useEffect(() => {
    if (!user || isFirestoreQuotaPaused()) return;
    let active = true;
    const path = `users/${user.uid}/pdfAnnotations/${docId}`;

    void Promise.all([
      loadPdfAnnotationFromIdb(docId),
      getDoc(doc(db, `users/${user.uid}/pdfAnnotations`, docId)),
    ])
      .then(([idbRec, snap]) => {
        if (!active) return;

        // Preserve any locally stored base64 images from IndexedDB so cloud strokes-only docs never wipe them
        const idbParsed = idbRec ? parseAnnotationsPayload(idbRec.pagesJson) : { pages: {}, images: {} };
        const localImages = mergeImageMaps(idbParsed.images, imagesRef.current);
        const hasLocalStrokes = Object.keys(pagesRef.current).length > 0;

        if (!snap.exists()) {
          // If we already have local unsynced strokes, push lightweight strokes up once
          if (dirtyRef.current && hasLocalStrokes) {
            void persistToFirestoreNow(pagesRef.current, localImages);
          }
          return;
        }

        const data = snap.data() as { pagesJson?: string } | undefined;
        const cloudJson = typeof data?.pagesJson === 'string' ? data.pagesJson : '{}';
        const cloudPayload = parseAnnotationsPayload(cloudJson);
        lastSyncedCloudJsonRef.current = serializeStrokesOnlyForCloud(cloudPayload.pages);

        // Respect unsynced local stroke edits if user edited offline before sign-in
        if (dirtyRef.current && hasLocalStrokes) {
          void persistToFirestoreNow(pagesRef.current, localImages);
          return;
        }

        const mergedImages = mergeImageMaps(cloudPayload.images, localImages);
        setPages(cloudPayload.pages);
        pagesRef.current = cloudPayload.pages;
        setImagesByPage(mergedImages);
        imagesRef.current = mergedImages;
        dirtyRef.current = false;
        writeLocalCache(
          docId,
          serializeAnnotationsPayload(cloudPayload.pages, mergedImages),
          false
        );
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

  // Flush any pending unsynced annotations when closing the viewer, backgrounding, or unmounting
  useEffect(() => {
    const onPageHideOrHidden = () => {
      if (dirtyRef.current) {
        flushLocalCacheNow();
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && dirtyRef.current) {
        flushLocalCacheNow();
      }
    };
    window.addEventListener('pagehide', onPageHideOrHidden);
    window.addEventListener('beforeunload', onPageHideOrHidden);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.removeEventListener('pagehide', onPageHideOrHidden);
      window.removeEventListener('beforeunload', onPageHideOrHidden);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (localCacheTimerRef.current !== null) {
        window.clearTimeout(localCacheTimerRef.current);
        localCacheTimerRef.current = null;
      }
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (dirtyRef.current) {
        void persistToFirestoreNow(pagesRef.current, imagesRef.current);
      }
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

  const flushNow = useCallback(() => {
    if (dirtyRef.current) {
      void persistToFirestoreNow(pagesRef.current, imagesRef.current);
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
    imagesByPage,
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
