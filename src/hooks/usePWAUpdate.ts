import { useCallback, useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

const UPDATE_CHECK_MIN_INTERVAL_MS = 60 * 1000;
const UPDATE_POLL_INTERVAL_MS = 15 * 60 * 1000;
const PREVIEW_FLAG_KEY = 'plan_cnp_pwa_update_preview';

function isPreviewModeEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(PREVIEW_FLAG_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Registers the PWA Service Worker, checks for deployed updates whenever the
 * mobile/tablet app returns to the foreground or regains network, and exposes a
 * one-tap `applyUpdate()` action that activates the new bundle and reloads cleanly.
 */
export function usePWAUpdate() {
  const [needRefresh, setNeedRefresh] = useState<boolean>(() => isPreviewModeEnabled());
  const [updating, setUpdating] = useState(false);
  const updateFnRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const lastCheckRef = useRef<number>(0);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    const triggerUpdateCheck = () => {
      const reg = registrationRef.current;
      if (!reg || navigator.onLine === false) return;
      const now = Date.now();
      if (now - lastCheckRef.current < UPDATE_CHECK_MIN_INTERVAL_MS) return;
      lastCheckRef.current = now;
      void reg.update().catch(() => {
        // Ignore transient offline/network update check errors
      });
    };

    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        setNeedRefresh(true);
      },
      onRegisteredSW(_swUrl, registration) {
        if (!registration) return;
        registrationRef.current = registration;
        // If a waiting SW is already present on startup, surface the prompt immediately
        if (registration.waiting) {
          setNeedRefresh(true);
        }
        triggerUpdateCheck();
      },
    });

    updateFnRef.current = updateSW;

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        triggerUpdateCheck();
      }
    };

    const handleFocusOrOnline = () => {
      triggerUpdateCheck();
    };

    const intervalId = window.setInterval(triggerUpdateCheck, UPDATE_POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocusOrOnline);
    window.addEventListener('online', handleFocusOrOnline);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocusOrOnline);
      window.removeEventListener('online', handleFocusOrOnline);
    };
  }, []);

  const applyUpdate = useCallback(async () => {
    setUpdating(true);
    try {
      if (isPreviewModeEnabled()) {
        window.localStorage.removeItem(PREVIEW_FLAG_KEY);
        setNeedRefresh(false);
        setUpdating(false);
        return;
      }
      if (updateFnRef.current) {
        await updateFnRef.current(true);
      }
      // Fallback reload if controllerchange does not fire immediately (e.g. iOS Safari)
      window.setTimeout(() => {
        window.location.reload();
      }, 900);
    } catch {
      window.location.reload();
    }
  }, []);

  const dismissUpdate = useCallback(() => {
    setNeedRefresh(false);
  }, []);

  return {
    needRefresh,
    updating,
    applyUpdate,
    dismissUpdate,
  };
}
