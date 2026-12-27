import {
  createSilentWavDataUri,
  type LockScreenTimerPayload,
} from './seriesTimerClock';

export interface LockScreenActionHandlers {
  onNextAction?: () => void;
}

export interface LockScreenSessionStatus {
  wakeLockActive: boolean;
  wakeLockSupported: boolean;
  mediaSessionActive: boolean;
  notificationPermission: NotificationPermission | 'unsupported';
}

let cachedSilentWavUri: string | null = null;
function getSilentWavUri(): string {
  if (!cachedSilentWavUri) {
    cachedSilentWavUri = createSilentWavDataUri(2, 8000);
  }
  return cachedSilentWavUri;
}

/**
 * Coordinates mobile keep-awake (Screen Wake Lock with automatic visibilitychange re-acquire)
 * and lock-screen live counter display (Media Session widget via silent audio keep-alive +
 * silent updating Notification when permitted).
 */
export class TrainingLockScreenController {
  private wakeLockSentinel: {
    released?: boolean;
    release: () => Promise<void>;
    addEventListener?: (type: 'release', listener: () => void) => void;
  } | null = null;
  private keepAwakeDesired = false;
  private lockScreenDesired = false;
  private silentAudio: HTMLAudioElement | null = null;
  private mediaSessionActive = false;
  private originalDocumentTitle: string | null = null;
  private activeNotificationTag: string | null = null;
  private lastNotificationPushMs = 0;
  private lastNotificationKey = '';
  private handlers: LockScreenActionHandlers = {};
  private onStatusChange?: (status: LockScreenSessionStatus) => void;
  private visibilityListenerBound: (() => void) | null = null;

  constructor(onStatusChange?: (status: LockScreenSessionStatus) => void) {
    this.onStatusChange = onStatusChange;
    if (typeof document !== 'undefined') {
      this.visibilityListenerBound = () => {
        if (document.visibilityState === 'visible') {
          if (this.keepAwakeDesired) {
            void this.acquireWakeLock();
          }
          if (this.lockScreenDesired && this.silentAudio && this.silentAudio.paused) {
            void this.silentAudio.play().catch(() => {});
          }
        }
      };
      document.addEventListener('visibilitychange', this.visibilityListenerBound);
    }
  }

  public setActionHandlers(handlers: LockScreenActionHandlers): void {
    this.handlers = handlers;
    this.bindMediaSessionHandlers();
  }

  public getStatus(): LockScreenSessionStatus {
    const wakeLockSupported =
      typeof navigator !== 'undefined' && 'wakeLock' in navigator;
    const notificationPermission: NotificationPermission | 'unsupported' =
      typeof window !== 'undefined' && 'Notification' in window
        ? Notification.permission
        : 'unsupported';

    return {
      wakeLockActive: Boolean(this.wakeLockSentinel && !this.wakeLockSentinel.released),
      wakeLockSupported,
      mediaSessionActive: this.mediaSessionActive,
      notificationPermission,
    };
  }

  private emitStatus(): void {
    this.onStatusChange?.(this.getStatus());
  }

  /**
   * Must be called synchronously inside a user tap/click handler (e.g. "Iniciar Serie")
   * so iOS Safari and Android Chrome unlock both Wake Lock and silent background audio.
   */
  public activateFromUserGesture(options?: {
    keepAwake?: boolean;
    lockScreen?: boolean;
  }): void {
    const keepAwake = options?.keepAwake ?? true;
    const lockScreen = options?.lockScreen ?? true;

    this.keepAwakeDesired = keepAwake;
    this.lockScreenDesired = lockScreen;

    if (keepAwake) {
      void this.acquireWakeLock();
    }
    if (lockScreen) {
      this.startSilentAudioForMediaSession();
    }
  }

  public async setKeepAwake(enabled: boolean): Promise<boolean> {
    this.keepAwakeDesired = enabled;
    if (!enabled) {
      await this.releaseWakeLock();
      return false;
    }
    return this.acquireWakeLock();
  }

  public async requestLockScreenNotifications(): Promise<
    NotificationPermission | 'unsupported'
  > {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    try {
      const perm =
        Notification.permission === 'default'
          ? await Notification.requestPermission()
          : Notification.permission;
      this.emitStatus();
      return perm;
    } catch {
      return Notification.permission;
    }
  }

  private async acquireWakeLock(): Promise<boolean> {
    if (typeof navigator === 'undefined') return false;
    if (this.wakeLockSentinel && !this.wakeLockSentinel.released) {
      this.emitStatus();
      return true;
    }

    const nav = navigator as Navigator & {
      wakeLock?: {
        request: (type: 'screen') => Promise<{
          released?: boolean;
          release: () => Promise<void>;
          addEventListener?: (type: 'release', listener: () => void) => void;
        }>;
      };
    };
    if (!nav.wakeLock) {
      this.emitStatus();
      return false;
    }

    try {
      const sentinel = await nav.wakeLock.request('screen');
      this.wakeLockSentinel = sentinel;
      sentinel.addEventListener?.('release', () => {
        if (this.wakeLockSentinel === sentinel) {
          this.wakeLockSentinel = null;
        }
        this.emitStatus();
      });
      this.emitStatus();
      return true;
    } catch {
      this.emitStatus();
      return false;
    }
  }

  private async releaseWakeLock(): Promise<void> {
    const sentinel = this.wakeLockSentinel;
    this.wakeLockSentinel = null;
    if (sentinel) {
      try {
        await sentinel.release();
      } catch {
        // Ignore already-released sentinel
      }
    }
    this.emitStatus();
  }

  private startSilentAudioForMediaSession(): void {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return;
    try {
      if (!this.silentAudio) {
        const audio = new Audio(getSilentWavUri());
        audio.loop = true;
        audio.preload = 'auto';
        audio.volume = 0.01;
        // Plays inline on iOS Safari without fullscreen player
        audio.setAttribute('playsinline', 'true');
        this.silentAudio = audio;
      }
      const playPromise = this.silentAudio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            this.mediaSessionActive = true;
            this.bindMediaSessionHandlers();
            this.emitStatus();
          })
          .catch(() => {
            // Autoplay blocked outside user gesture — will retry on next tap
            this.mediaSessionActive = false;
            this.emitStatus();
          });
      } else {
        this.mediaSessionActive = true;
        this.bindMediaSessionHandlers();
        this.emitStatus();
      }
    } catch {
      this.mediaSessionActive = false;
      this.emitStatus();
    }
  }

  private stopSilentAudioForMediaSession(): void {
    if (this.silentAudio) {
      try {
        this.silentAudio.pause();
        this.silentAudio.currentTime = 0;
      } catch {
        // Ignore audio stop errors
      }
    }
    this.mediaSessionActive = false;
    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = 'none';
        navigator.mediaSession.metadata = null;
      } catch {
        // Ignore MediaSession cleanup errors
      }
    }
    this.emitStatus();
  }

  private bindMediaSessionHandlers(): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler('play', () => {
        if (this.silentAudio && this.lockScreenDesired) {
          void this.silentAudio.play().catch(() => {});
        }
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        // Keep session alive when user accidentally taps lock-screen pause;
        // silent audio stays active only if desired.
        if (this.silentAudio && this.lockScreenDesired) {
          void this.silentAudio.play().catch(() => {});
        }
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        this.handlers.onNextAction?.();
      });
    } catch {
      // Some browsers don't support all action handlers
    }
  }

  /**
   * Pushes a live timer tick to document.title, Media Session lock-screen widget,
   * and silent Service Worker / Browser lock-screen notification (when permitted).
   */
  public syncLivePayload(
    payload: LockScreenTimerPayload,
    options?: { forceNotification?: boolean; notificationsEnabled?: boolean }
  ): void {
    if (typeof document !== 'undefined') {
      if (this.originalDocumentTitle === null) {
        this.originalDocumentTitle = document.title;
      }
      document.title = payload.documentTitle;
    }

    if (
      this.lockScreenDesired &&
      typeof navigator !== 'undefined' &&
      'mediaSession' in navigator
    ) {
      try {
        if (typeof MediaMetadata !== 'undefined') {
          const origin =
            typeof window !== 'undefined' && window.location?.origin
              ? window.location.origin
              : '';
          navigator.mediaSession.metadata = new MediaMetadata({
            title: payload.mediaTitle,
            artist: payload.mediaArtist,
            album: payload.mediaAlbum,
            artwork: [
              {
                src: `${origin}/pwa-192x192.png`,
                sizes: '192x192',
                type: 'image/png',
              },
              {
                src: `${origin}/pwa-512x512.png`,
                sizes: '512x512',
                type: 'image/png',
              },
            ],
          });
        }
        navigator.mediaSession.playbackState = 'playing';
        if (typeof navigator.mediaSession.setPositionState === 'function') {
          navigator.mediaSession.setPositionState(payload.positionState);
        }
      } catch {
        // Ignore partial MediaSession implementations
      }
    }

    const notificationsEnabled = options?.notificationsEnabled ?? true;
    if (
      notificationsEnabled &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      const now = Date.now();
      const isHidden =
        typeof document !== 'undefined' && document.visibilityState === 'hidden';
      const payloadKey = `${payload.notificationTitle}|${payload.notificationBody}`;
      const minIntervalMs = isHidden ? 950 : 2500;
      const shouldPush =
        Boolean(options?.forceNotification) ||
        (payloadKey !== this.lastNotificationKey &&
          now - this.lastNotificationPushMs >= minIntervalMs);

      if (shouldPush) {
        this.lastNotificationPushMs = now;
        this.lastNotificationKey = payloadKey;
        this.activeNotificationTag = payload.notificationTag;
        void this.showSilentLockScreenNotification(payload);
      }
    }
  }

  private async showSilentLockScreenNotification(
    payload: LockScreenTimerPayload
  ): Promise<void> {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    const notifOptions: NotificationOptions & { renotify?: boolean } = {
      body: payload.notificationBody,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: payload.notificationTag,
      silent: true,
      renotify: false,
      requireInteraction: false,
    };

    try {
      if ('serviceWorker' in navigator) {
        const reg = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 800)),
        ]);
        if (reg && 'showNotification' in reg) {
          await reg.showNotification(payload.notificationTitle, notifOptions);
          return;
        }
      }
    } catch {
      // Fallback to direct Notification API
    }

    try {
      new Notification(payload.notificationTitle, notifOptions);
    } catch {
      // Ignore notification construction errors on restricted mobile browsers
    }
  }

  public async clearLockScreenNotification(): Promise<void> {
    const tag = this.activeNotificationTag;
    this.activeNotificationTag = null;
    this.lastNotificationKey = '';
    if (!tag || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }
    try {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 600)),
      ]);
      if (reg && typeof reg.getNotifications === 'function') {
        const existing = await reg.getNotifications({ tag });
        existing.forEach((n) => n.close());
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  public async stopAll(options?: { releaseWakeLock?: boolean }): Promise<void> {
    const shouldReleaseWakeLock = options?.releaseWakeLock ?? true;
    this.lockScreenDesired = false;
    this.stopSilentAudioForMediaSession();
    void this.clearLockScreenNotification();

    if (typeof document !== 'undefined' && this.originalDocumentTitle !== null) {
      document.title = this.originalDocumentTitle;
      this.originalDocumentTitle = null;
    }

    if (shouldReleaseWakeLock) {
      this.keepAwakeDesired = false;
      await this.releaseWakeLock();
    } else {
      this.emitStatus();
    }
  }

  public dispose(): void {
    if (typeof document !== 'undefined' && this.visibilityListenerBound) {
      document.removeEventListener('visibilitychange', this.visibilityListenerBound);
      this.visibilityListenerBound = null;
    }
    void this.stopAll({ releaseWakeLock: true });
    this.silentAudio = null;
  }
}
