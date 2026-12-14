import confetti, { type CreateTypes, type Options } from 'canvas-confetti';

let mainThreadConfetti: CreateTypes | null = null;

function getSafeConfetti(): CreateTypes | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }

  if (!mainThreadConfetti) {
    // Disable OffscreenCanvas/Blob Web Worker to prevent white canvas flashes or stuck overlays on Android WebView
    mainThreadConfetti = confetti.create(undefined, {
      resize: true,
      useWorker: false,
      disableForReducedMotion: true
    });
  }

  return mainThreadConfetti;
}

export function triggerConfetti(options?: Options): void {
  try {
    const fire = getSafeConfetti();
    if (!fire) return;
    const result = fire({
      disableForReducedMotion: true,
      ...options
    });
    if (result && typeof result.catch === 'function') {
      result.catch(() => {});
    }
  } catch {
    // Ignore canvas allocation failures on constrained WebViews
  }
}
