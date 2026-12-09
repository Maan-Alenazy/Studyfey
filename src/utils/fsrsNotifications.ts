import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { isAndroidNativeBridgeAvailable } from './nativeBridge';

export const FSRS_REMINDER_CHANNEL_ID = 'studyfey_fsrs_reminders';
export const STUDY_REMINDERS_EVENT = 'studyfey-study-reminders-changed';

const LS_STUDY_REMINDERS_ENABLED = 'studyfey_study_reminders_enabled';
const LS_SCHEDULED_FSRS_MAP = 'studyfey_scheduled_fsrs_notifications_v1';
const SS_PROMPTED_THIS_SESSION = 'studyfey_notif_prompted_session';

export interface FsrsReminderTarget {
  deckId: string;
  cardId: string;
}

export interface ScheduleCardReminderInput {
  cardId: string;
  deckId: string;
  deckTitle: string;
  cardNumber: number;
  dueTimestamp: number;
}

export type ReminderPermissionStatus = 'granted' | 'denied' | 'prompt' | 'unsupported';

interface TrackedReminderEntry {
  deckId: string;
  notificationId: number;
  dueTimestamp: number;
}

// In-tab fallback timers for desktop/mobile web browsers
const webReminderTimers = new Map<string, number>();
let capacitorChannelEnsured = false;

/**
 * Deterministic positive 31-bit integer notification ID derived from a card's unique string ID.
 * Re-scheduling the same card always reuses its exact notification ID so Android replaces it cleanly.
 */
export function getCardNotificationId(cardId: string): number {
  let hash = 2166136261;
  for (let i = 0; i < cardId.length; i++) {
    hash ^= cardId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const positive = (hash >>> 0) % 2_000_000_000;
  return 100_000 + positive;
}

export function loadStudyRemindersEnabled(): boolean {
  if (typeof localStorage === 'undefined') return true;
  const raw = localStorage.getItem(LS_STUDY_REMINDERS_ENABLED);
  if (raw === null) return true;
  return raw === 'true';
}

export function saveStudyRemindersEnabled(enabled: boolean): boolean {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(LS_STUDY_REMINDERS_ENABLED, String(enabled));
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(STUDY_REMINDERS_EVENT, { detail: enabled }));
  }
  return enabled;
}

function readTrackedReminders(): Record<string, TrackedReminderEntry> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(LS_SCHEDULED_FSRS_MAP);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, TrackedReminderEntry>) : {};
  } catch {
    return {};
  }
}

function writeTrackedReminders(map: Record<string, TrackedReminderEntry>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LS_SCHEDULED_FSRS_MAP, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function isCapacitorLocalNotificationsNative(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LocalNotifications');
  } catch {
    return false;
  }
}

async function ensureCapacitorChannel(): Promise<void> {
  if (capacitorChannelEnsured || !isCapacitorLocalNotificationsNative()) return;
  capacitorChannelEnsured = true;
  try {
    await LocalNotifications.createChannel({
      id: FSRS_REMINDER_CHANNEL_ID,
      name: 'FSRS Study Reminders',
      description: 'Exact spaced-repetition flashcard review notifications',
      importance: 4,
      visibility: 1,
      vibration: true,
    });
  } catch {
    // Non-Android platforms or unsupported channel APIs safely ignore this
  }
}

export async function getStudyReminderPermissionStatus(): Promise<ReminderPermissionStatus> {
  if (typeof window === 'undefined') return 'unsupported';

  // 1. StudyFey Android native WebView bridge
  if (
    isAndroidNativeBridgeAvailable() &&
    window.StudyFeyAndroid &&
    typeof window.StudyFeyAndroid.hasNotificationPermission === 'function'
  ) {
    try {
      return window.StudyFeyAndroid.hasNotificationPermission() ? 'granted' : 'prompt';
    } catch {
      return 'prompt';
    }
  }

  // 2. Capacitor LocalNotifications plugin
  if (isCapacitorLocalNotificationsNative()) {
    try {
      const status = await LocalNotifications.checkPermissions();
      if (status.display === 'granted') return 'granted';
      if (status.display === 'denied') return 'denied';
      return 'prompt';
    } catch {
      return 'unsupported';
    }
  }

  // 3. Browser Web Notifications API
  if ('Notification' in window) {
    if (Notification.permission === 'granted') return 'granted';
    if (Notification.permission === 'denied') return 'denied';
    return 'prompt';
  }

  return 'unsupported';
}

export async function requestStudyReminderPermissions(): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  // 1. StudyFey Android native WebView bridge
  if (
    isAndroidNativeBridgeAvailable() &&
    window.StudyFeyAndroid &&
    typeof window.StudyFeyAndroid.requestNotificationPermission === 'function'
  ) {
    try {
      if (window.StudyFeyAndroid.hasNotificationPermission?.()) {
        return true;
      }
      return await new Promise<boolean>((resolve) => {
        const timeoutId = window.setTimeout(() => {
          window.removeEventListener('studyfey-notification-permission', onResult);
          resolve(Boolean(window.StudyFeyAndroid?.hasNotificationPermission?.()));
        }, 25_000);

        const onResult = (ev: Event) => {
          const detail = (ev as CustomEvent<{ granted?: boolean }>).detail;
          window.clearTimeout(timeoutId);
          window.removeEventListener('studyfey-notification-permission', onResult);
          resolve(Boolean(detail?.granted));
        };

        window.addEventListener('studyfey-notification-permission', onResult);
        const alreadyGranted = window.StudyFeyAndroid!.requestNotificationPermission!();
        if (alreadyGranted) {
          window.clearTimeout(timeoutId);
          window.removeEventListener('studyfey-notification-permission', onResult);
          resolve(true);
        }
      });
    } catch {
      return false;
    }
  }

  // 2. Capacitor LocalNotifications plugin
  if (isCapacitorLocalNotificationsNative()) {
    try {
      await ensureCapacitorChannel();
      const current = await LocalNotifications.checkPermissions();
      if (current.display === 'granted') return true;
      const requested = await LocalNotifications.requestPermissions();
      return requested.display === 'granted';
    } catch {
      return false;
    }
  }

  // 3. Browser Web Notifications API
  if ('Notification' in window) {
    if (Notification.permission === 'granted') return true;
    if (Notification.permission === 'denied') return false;
    try {
      const result = await Notification.requestPermission();
      return result === 'granted';
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Cleanly prompts for notification permission once per session when the user opens Flashcards
 * and Study Reminders are enabled.
 */
export async function maybeRequestStudyReminderPermissionsOnCardsOpen(): Promise<void> {
  if (typeof window === 'undefined' || !loadStudyRemindersEnabled()) return;
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(SS_PROMPTED_THIS_SESSION) === '1') {
      return;
    }
    const status = await getStudyReminderPermissionStatus();
    if (status === 'granted' || status === 'denied' || status === 'unsupported') {
      return;
    }
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(SS_PROMPTED_THIS_SESSION, '1');
    }
    await requestStudyReminderPermissions();
  } catch {
    // Never interrupt Flashcards workspace load
  }
}

export async function cancelCardFsrsReminder(cardId: string): Promise<void> {
  if (!cardId) return;
  const notificationId = getCardNotificationId(cardId);

  const existingTimer = webReminderTimers.get(cardId);
  if (existingTimer !== undefined && typeof window !== 'undefined') {
    window.clearTimeout(existingTimer);
    webReminderTimers.delete(cardId);
  }

  // 1. StudyFey Android native bridge
  if (
    isAndroidNativeBridgeAvailable() &&
    window.StudyFeyAndroid &&
    typeof window.StudyFeyAndroid.cancelFsrsReminder === 'function'
  ) {
    try {
      window.StudyFeyAndroid.cancelFsrsReminder(notificationId);
    } catch {
      // ignore
    }
  }

  // 2. Capacitor LocalNotifications plugin
  if (isCapacitorLocalNotificationsNative()) {
    try {
      await LocalNotifications.cancel({ notifications: [{ id: notificationId }] });
    } catch {
      // ignore
    }
  }

  const tracked = readTrackedReminders();
  if (tracked[cardId]) {
    delete tracked[cardId];
    writeTrackedReminders(tracked);
  }
}

export async function cancelDeckFsrsReminders(
  deckId: string,
  knownCardIds: string[] = []
): Promise<void> {
  const tracked = readTrackedReminders();
  const idsToCancel = new Set<string>(knownCardIds);
  for (const [cardId, entry] of Object.entries(tracked)) {
    if (entry.deckId === deckId) {
      idsToCancel.add(cardId);
    }
  }
  await Promise.all(Array.from(idsToCancel).map((id) => cancelCardFsrsReminder(id)));
}

export async function cancelAllFsrsReminders(): Promise<void> {
  const tracked = readTrackedReminders();
  const allCardIds = Object.keys(tracked);
  await Promise.all(allCardIds.map((id) => cancelCardFsrsReminder(id)));
  writeTrackedReminders({});
}

/**
 * Schedules (or updates by card ID) an exact FSRS review notification at the card's due timestamp
 * with `allowWhileIdle: true` so short learning intervals (1m, 6m, 10m) and multi-day intervals
 * fire on time even when the screen is off.
 */
export async function scheduleCardFsrsReminder(
  input: ScheduleCardReminderInput
): Promise<boolean> {
  const { cardId, deckId, deckTitle, cardNumber, dueTimestamp } = input;
  if (!cardId || !deckId) return false;

  // Always cancel any existing pending reminder for this card first (handles early review / reschedule)
  await cancelCardFsrsReminder(cardId);

  if (!loadStudyRemindersEnabled()) return false;
  if (!Number.isFinite(dueTimestamp)) return false;

  const now = Date.now();
  const triggerAt = Math.max(dueTimestamp, now + 1500);
  // Skip stale past timestamps (> 30s ago) that shouldn't fire an old reminder
  if (dueTimestamp < now - 30_000) return false;

  const notificationId = getCardNotificationId(cardId);
  const safeDeckName = (deckTitle || 'Flashcards').trim() || 'Flashcards';
  const safeCardNum = Math.max(1, Math.floor(cardNumber || 1));
  const title = 'StudyFey Review Due';
  const body = `${safeDeckName} • Card #${safeCardNum} is ready to review`;

  let scheduled = false;

  // 1. StudyFey Android native WebView bridge (AlarmManager.setExactAndAllowWhileIdle)
  if (
    isAndroidNativeBridgeAvailable() &&
    window.StudyFeyAndroid &&
    typeof window.StudyFeyAndroid.scheduleFsrsReminder === 'function'
  ) {
    try {
      const hasPerm = window.StudyFeyAndroid.hasNotificationPermission?.() ?? true;
      if (hasPerm) {
        scheduled = window.StudyFeyAndroid.scheduleFsrsReminder(
          notificationId,
          Math.round(triggerAt),
          title,
          body,
          deckId,
          cardId
        );
      }
    } catch {
      scheduled = false;
    }
  } else if (isCapacitorLocalNotificationsNative()) {
    // 2. Capacitor @capacitor/local-notifications plugin
    try {
      await ensureCapacitorChannel();
      const perm = await LocalNotifications.checkPermissions();
      if (perm.display === 'granted') {
        await LocalNotifications.schedule({
          notifications: [
            {
              id: notificationId,
              title,
              body,
              channelId: FSRS_REMINDER_CHANNEL_ID,
              schedule: {
                at: new Date(triggerAt),
                allowWhileIdle: true,
              },
              extra: {
                deckId,
                cardId,
              },
              autoCancel: true,
            },
          ],
        });
        scheduled = true;
      }
    } catch {
      scheduled = false;
    }
  } else if (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    Notification.permission === 'granted'
  ) {
    // 3. Browser fallback for short intra-day reviews while tab is open (<= 24h)
    const delayMs = triggerAt - now;
    if (delayMs > 0 && delayMs <= 24 * 60 * 60 * 1000) {
      const timerId = window.setTimeout(() => {
        webReminderTimers.delete(cardId);
        try {
          const notif = new Notification(title, {
            body,
            tag: `studyfey-card-${cardId}`,
          });
          notif.onclick = () => {
            window.focus();
            window.dispatchEvent(
              new CustomEvent<FsrsReminderTarget>('studyfey-open-flashcard', {
                detail: { deckId, cardId },
              })
            );
            notif.close();
          };
        } catch {
          // ignore browser notification errors
        }
      }, delayMs);
      webReminderTimers.set(cardId, timerId);
      scheduled = true;
    }
  }

  if (scheduled) {
    const tracked = readTrackedReminders();
    tracked[cardId] = {
      deckId,
      notificationId,
      dueTimestamp: triggerAt,
    };
    writeTrackedReminders(tracked);
  }

  return scheduled;
}

/**
 * Registers listeners for FSRS notification taps across:
 * - StudyFey Android native bridge (`studyfey-open-flashcard` + cold-launch pending target)
 * - Capacitor `@capacitor/local-notifications` (`localNotificationActionPerformed`)
 * - Web Notification clicks
 */
export function registerFsrsNotificationTapListener(
  onOpenTarget: (target: FsrsReminderTarget) => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  let disposed = false;
  let capHandle: PluginListenerHandle | null = null;

  const emit = (deckId?: unknown, cardId?: unknown) => {
    if (disposed) return;
    const d = typeof deckId === 'string' ? deckId.trim() : '';
    const c = typeof cardId === 'string' ? cardId.trim() : '';
    if (!d) return;
    onOpenTarget({ deckId: d, cardId: c });
  };

  // 1. Custom DOM event from native Android bridge or browser notification click
  const onDomEvent = (ev: Event) => {
    const detail = (ev as CustomEvent<Partial<FsrsReminderTarget>>).detail;
    if (detail) {
      emit(detail.deckId, detail.cardId);
    }
  };
  window.addEventListener('studyfey-open-flashcard', onDomEvent);

  // 2. Drain any cold-start notification tap queued by MainActivity before React mounted
  if (
    isAndroidNativeBridgeAvailable() &&
    window.StudyFeyAndroid &&
    typeof window.StudyFeyAndroid.consumePendingNotificationTarget === 'function'
  ) {
    try {
      const raw = window.StudyFeyAndroid.consumePendingNotificationTarget();
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<FsrsReminderTarget>;
        emit(parsed.deckId, parsed.cardId);
      }
    } catch {
      // ignore malformed JSON
    }
  }

  // 3. Capacitor LocalNotifications tap listener
  if (isCapacitorLocalNotificationsNative()) {
    void LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
      const extra = action.notification?.extra as Record<string, unknown> | undefined;
      if (extra) {
        emit(extra.deckId, extra.cardId);
      }
    })
      .then((handle) => {
        if (disposed) {
          void handle.remove();
        } else {
          capHandle = handle;
        }
      })
      .catch(() => {
        // ignore if unavailable
      });
  }

  return () => {
    disposed = true;
    window.removeEventListener('studyfey-open-flashcard', onDomEvent);
    if (capHandle) {
      void capHandle.remove();
      capHandle = null;
    }
  };
}
