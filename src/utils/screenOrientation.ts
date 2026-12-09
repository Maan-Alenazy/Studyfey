import { Capacitor } from '@capacitor/core';
import { ScreenOrientation } from '@capacitor/screen-orientation';
import { isAndroidNativeBridgeAvailable } from './nativeBridge';

export type OrientationLockMode = 'auto' | 'landscape' | 'portrait';

const LS_ORIENTATION_MODE = 'studyfey_orientation_lock_mode';
export const ORIENTATION_MODE_EVENT = 'studyfey-orientation-mode-changed';

export function loadOrientationMode(): OrientationLockMode {
  if (typeof localStorage === 'undefined') return 'auto';
  const raw = localStorage.getItem(LS_ORIENTATION_MODE);
  if (raw === 'landscape' || raw === 'portrait' || raw === 'auto') {
    return raw;
  }
  return 'auto';
}

export function saveOrientationMode(mode: OrientationLockMode): void {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(LS_ORIENTATION_MODE, mode);
  }
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.orientationLock = mode;
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent<OrientationLockMode>(ORIENTATION_MODE_EVENT, { detail: mode })
    );
  }
}

export function getNextOrientationMode(current: OrientationLockMode): OrientationLockMode {
  if (current === 'auto') return 'landscape';
  if (current === 'landscape') return 'portrait';
  return 'auto';
}

/**
 * Applies screen orientation lock across:
 * 1. StudyFey Android APK native bridge (`ActivityInfo.SCREEN_ORIENTATION_*`)
 * 2. Capacitor `@capacitor/screen-orientation` plugin
 * 3. Browser Screen Orientation API fallback
 */
export async function applyScreenOrientation(mode: OrientationLockMode): Promise<void> {
  saveOrientationMode(mode);

  // 1. Native Android APK bridge
  if (
    isAndroidNativeBridgeAvailable() &&
    typeof window !== 'undefined' &&
    typeof window.StudyFeyAndroid?.setScreenOrientation === 'function'
  ) {
    try {
      window.StudyFeyAndroid.setScreenOrientation(mode);
      return;
    } catch {
      // fall through
    }
  }

  // 2. Capacitor ScreenOrientation plugin
  try {
    if (
      Capacitor.isNativePlatform() &&
      Capacitor.isPluginAvailable('ScreenOrientation')
    ) {
      if (mode === 'auto') {
        await ScreenOrientation.unlock();
      } else {
        await ScreenOrientation.lock({ orientation: mode });
      }
      return;
    }
  } catch {
    // fall through to Web API
  }

  // 3. Standard Screen Orientation Web API fallback (works in fullscreen / PWA / supported browsers)
  try {
    const orientationApi =
      typeof screen !== 'undefined'
        ? (screen.orientation as ScreenOrientation & {
            lock?: (o: string) => Promise<void>;
            unlock?: () => void;
          })
        : null;
    if (!orientationApi) return;
    if (mode === 'auto') {
      orientationApi.unlock?.();
    } else if (typeof orientationApi.lock === 'function') {
      await orientationApi.lock(mode);
    }
  } catch {
    // Some desktop browsers ignore orientation.lock outside fullscreen; dataset.orientationLock still guides CSS layout
  }
}

export function restoreSavedOrientationOnStartup(): void {
  const saved = loadOrientationMode();
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.orientationLock = saved;
  }
  if (saved !== 'auto') {
    void applyScreenOrientation(saved);
  }
}
