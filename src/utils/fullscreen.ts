// Cross-platform Immersive Fullscreen helper (Desktop/Tablet Browsers + WebKit + Android APK Bridge)

interface WebkitFullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
  webkitFullscreenEnabled?: boolean;
}

interface WebkitFullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

interface StudyFeyFullscreenBridge {
  setImmersiveFullscreen?: (enabled: boolean) => boolean;
  isImmersiveFullscreen?: () => boolean;
}

function getNativeFullscreenBridge(): StudyFeyFullscreenBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { StudyFeyAndroid?: StudyFeyFullscreenBridge })
    .StudyFeyAndroid;
  if (bridge && typeof bridge.setImmersiveFullscreen === 'function') {
    return bridge;
  }
  return null;
}

export function isFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  if (getNativeFullscreenBridge()) return true;
  const el = document.documentElement as WebkitFullscreenElement;
  return Boolean(
    typeof el.requestFullscreen === 'function' ||
      typeof el.webkitRequestFullscreen === 'function'
  );
}

export function isAppFullscreen(): boolean {
  if (typeof document === 'undefined') return false;
  const nativeBridge = getNativeFullscreenBridge();
  if (nativeBridge && typeof nativeBridge.isImmersiveFullscreen === 'function') {
    try {
      return Boolean(nativeBridge.isImmersiveFullscreen());
    } catch {
      // fall through to DOM check
    }
  }
  const doc = document as WebkitFullscreenDocument;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
}

export async function enterAppFullscreen(): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  const nativeBridge = getNativeFullscreenBridge();
  if (nativeBridge && typeof nativeBridge.setImmersiveFullscreen === 'function') {
    try {
      nativeBridge.setImmersiveFullscreen(true);
      window.dispatchEvent(new CustomEvent('studyfey-fullscreen-changed', { detail: true }));
      return true;
    } catch {
      // fall through
    }
  }

  const el = document.documentElement as WebkitFullscreenElement;
  try {
    if (typeof el.requestFullscreen === 'function') {
      await el.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
      return true;
    }
    if (typeof el.webkitRequestFullscreen === 'function') {
      await Promise.resolve(el.webkitRequestFullscreen());
      return true;
    }
  } catch {
    try {
      if (typeof el.requestFullscreen === 'function') {
        await el.requestFullscreen();
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

export async function exitAppFullscreen(): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  const nativeBridge = getNativeFullscreenBridge();
  if (nativeBridge && typeof nativeBridge.setImmersiveFullscreen === 'function') {
    try {
      nativeBridge.setImmersiveFullscreen(false);
      window.dispatchEvent(new CustomEvent('studyfey-fullscreen-changed', { detail: false }));
      return true;
    } catch {
      // fall through
    }
  }

  const doc = document as WebkitFullscreenDocument;
  try {
    if (doc.fullscreenElement && typeof doc.exitFullscreen === 'function') {
      await doc.exitFullscreen();
      return true;
    }
    if (doc.webkitFullscreenElement && typeof doc.webkitExitFullscreen === 'function') {
      await Promise.resolve(doc.webkitExitFullscreen());
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export async function toggleAppFullscreen(): Promise<boolean> {
  if (isAppFullscreen()) {
    await exitAppFullscreen();
    return false;
  }
  await enterAppFullscreen();
  return isAppFullscreen();
}

export function subscribeFullscreenChange(callback: (isFullscreen: boolean) => void): () => void {
  if (typeof document === 'undefined') return () => {};
  const handleChange = () => callback(isAppFullscreen());
  const handleCustom = (ev: Event) => {
    const detail = (ev as CustomEvent<boolean>).detail;
    callback(typeof detail === 'boolean' ? detail : isAppFullscreen());
  };

  document.addEventListener('fullscreenchange', handleChange);
  document.addEventListener('webkitfullscreenchange', handleChange);
  window.addEventListener('studyfey-fullscreen-changed', handleCustom);

  return () => {
    document.removeEventListener('fullscreenchange', handleChange);
    document.removeEventListener('webkitfullscreenchange', handleChange);
    window.removeEventListener('studyfey-fullscreen-changed', handleCustom);
  };
}
