import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  db,
  isFirestoreQuotaPaused,
  OperationType,
  raceWithFirestoreQuotaPause,
  reportFirestoreError,
} from '../lib/firebase';
import {
  normalizeExternalExamDraft,
  sortPendingExamDrafts,
  type ExternalExamDraft,
} from '../utils/examDraftInbox';

const PREVIEW_DRAFTS_KEY = 'plan_cnp_exam_drafts_preview_v1';

function readPreviewDraftsFromStorage(): ExternalExamDraft[] {
  try {
    const raw = window.localStorage.getItem(PREVIEW_DRAFTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const normalized: ExternalExamDraft[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const draft = normalizeExternalExamDraft(String(rec.id || rec.fileId || ''), rec);
      if (draft) normalized.push(draft);
    }
    return sortPendingExamDrafts(normalized);
  } catch {
    return [];
  }
}

function updatePreviewDraftStatusInStorage(
  draftId: string,
  nextStatus: 'IMPORTADO' | 'DESCARTADO'
): ExternalExamDraft[] {
  try {
    const raw = window.localStorage.getItem(PREVIEW_DRAFTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const updated = parsed.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const rec = item as Record<string, unknown>;
      const id = String(rec.id || rec.fileId || '');
      if (id === draftId) {
        return { ...rec, estado: nextStatus };
      }
      return rec;
    });
    window.localStorage.setItem(PREVIEW_DRAFTS_KEY, JSON.stringify(updated));
    return readPreviewDraftsFromStorage();
  } catch {
    return [];
  }
}

/**
 * Subscribes in real time to `users/{uid}/borradores_examenes` filtering documents
 * with `estado === "LISTO_PARA_REVISION"` (written asynchronously by Google Apps Script).
 */
export function useExamDraftsInbox(user: User | null, authReady: boolean) {
  const [pendingDrafts, setPendingDrafts] = useState<ExternalExamDraft[]>([]);
  const [loading, setLoading] = useState(false);
  const [updatingDraftId, setUpdatingDraftId] = useState<string | null>(null);

  useEffect(() => {
    if (!authReady) return;

    // Offline / signed-out mode: no Firestore subscription (read opt-in local preview key only if present)
    if (!user) {
      setPendingDrafts(readPreviewDraftsFromStorage());
      setLoading(false);
      return;
    }

    setLoading(true);
    const colPath = `users/${user.uid}/borradores_examenes`;
    const draftsQuery = query(
      collection(db, 'users', user.uid, 'borradores_examenes'),
      where('estado', '==', 'LISTO_PARA_REVISION'),
      limit(50)
    );

    const unsubscribe = onSnapshot(
      draftsQuery,
      (snapshot) => {
        const list: ExternalExamDraft[] = [];
        snapshot.forEach((docSnap) => {
          const normalized = normalizeExternalExamDraft(
            docSnap.id,
            docSnap.data() as Record<string, unknown>
          );
          if (normalized && normalized.estado === 'LISTO_PARA_REVISION') {
            list.push(normalized);
          }
        });
        setPendingDrafts(sortPendingExamDrafts(list));
        setLoading(false);
      },
      (error) => {
        setLoading(false);
        reportFirestoreError(error, OperationType.LIST, colPath);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [user, authReady]);

  const markDraftStatus = useCallback(
    async (
      draftId: string,
      nextStatus: 'IMPORTADO' | 'DESCARTADO'
    ): Promise<boolean> => {
      if (!draftId) return false;
      setUpdatingDraftId(draftId);
      try {
        if (!user) {
          setPendingDrafts(updatePreviewDraftStatusInStorage(draftId, nextStatus));
          return true;
        }
        if (isFirestoreQuotaPaused()) {
          return false;
        }
        await raceWithFirestoreQuotaPause(
          updateDoc(doc(db, 'users', user.uid, 'borradores_examenes', draftId), {
            estado: nextStatus,
          })
        );
        // Optimistically remove immediately while onSnapshot syncs
        setPendingDrafts((prev) => prev.filter((d) => d.id !== draftId));
        return true;
      } catch (error) {
        if (user) {
          reportFirestoreError(
            error,
            OperationType.UPDATE,
            `users/${user.uid}/borradores_examenes/${draftId}`
          );
        }
        return false;
      } finally {
        setUpdatingDraftId(null);
      }
    },
    [user]
  );

  return {
    pendingDrafts,
    loading,
    updatingDraftId,
    markDraftStatus,
  };
}
