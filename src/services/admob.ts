import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import {
  AdMob,
  AdmobConsentStatus,
  InterstitialAdPluginEvents,
  RewardAdPluginEvents
} from '@capacitor-community/admob';

export const ADMOB_CONFIG = {
  appId: 'ca-app-pub-7953133690157762~2151559499',
  rewardedAdUnitId:
    import.meta.env.VITE_ADMOB_REWARDED_ID || 'ca-app-pub-7953133690157762/9569517536',
  interstitialAdUnitId:
    import.meta.env.VITE_ADMOB_INTERSTITIAL_ID || 'ca-app-pub-7953133690157762/5330889623'
} as const;

export interface NativeAdResult {
  completed: boolean;
  cancelled?: boolean;
  error?: string;
}

const IS_TEST_MODE = import.meta.env.VITE_ADMOB_TEST_MODE === 'true';
const PREPARE_TIMEOUT_MS = 8000;
const INTERSTITIAL_CLOSE_TIMEOUT_MS = 10000;
const INITIAL_INTERSTITIAL_GRACE_MS = 25000;
const INTERSTITIAL_COOLDOWN_MS = 45000;
const PRIORITY_INTERSTITIAL_COOLDOWN_MS = 25000;

let initPromise: Promise<void> | null = null;
let rewardedLoadPromise: Promise<string | null> | null = null;
let interstitialLoadPromise: Promise<string | null> | null = null;
let preparedRewardedUnitId: string | null = null;
let preparedInterstitialUnitId: string | null = null;
let isAdCurrentlyOpen = false;
const appSessionStartedAt = Date.now();
let lastInterstitialShownAt = 0;
let preloadRetryTimer: ReturnType<typeof setTimeout> | null = null;
let webInterstitialHandler: (() => void) | null = null;

function withTimeout<T>(promise: Promise<T>, ms: number, timeoutMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, ms);
    promise.then(
      val => {
        clearTimeout(timer);
        resolve(val);
      },
      err => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export function isNativeAdMob(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isInterstitialReady(): boolean {
  if (!isNativeAdMob()) return false;
  return Boolean(preparedInterstitialUnitId);
}

export function isRewardedReady(): boolean {
  if (!isNativeAdMob()) return false;
  return Boolean(preparedRewardedUnitId);
}

export function registerWebInterstitialHandler(handler: (() => void) | null): void {
  webInterstitialHandler = handler;
}

export function markAdShown(): void {
  lastInterstitialShownAt = Date.now();
}

function scheduleInterstitialPreload(delayMs = 1000): void {
  if (!isNativeAdMob() || preparedInterstitialUnitId) return;
  if (preloadRetryTimer) clearTimeout(preloadRetryTimer);
  preloadRetryTimer = setTimeout(() => {
    preloadRetryTimer = null;
    void preloadInterstitialAd();
  }, delayMs);
}

export async function initAdMob(): Promise<void> {
  if (!isNativeAdMob()) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      await withTimeout(
        AdMob.initialize({
          initializeForTesting: IS_TEST_MODE
        }),
        6000,
        'AdMob initialization timed out'
      );

      // Run UMP consent with a short timeout so slow network responses do not delay ad preloading
      try {
        const consentInfo = await Promise.race([
          AdMob.requestConsentInfo(),
          new Promise<null>(resolve => setTimeout(() => resolve(null), 2500))
        ]);
        if (
          consentInfo &&
          consentInfo.isConsentFormAvailable &&
          consentInfo.status === AdmobConsentStatus.REQUIRED
        ) {
          await withTimeout(AdMob.showConsentForm(), 8000, 'Consent form timed out').catch(() => {});
        }
      } catch (consentErr) {
        console.warn('AdMob UMP consent check skipped:', consentErr);
      }

      void preloadRewardedAd();
      void preloadInterstitialAd();
    } catch (err) {
      initPromise = null;
      console.warn('AdMob initialization error:', err);
    }
  })();

  return initPromise;
}

let lastRewardedLoadError: string | null = null;

export async function preloadRewardedAd(): Promise<string | null> {
  if (!isNativeAdMob()) return null;
  if (preparedRewardedUnitId) return preparedRewardedUnitId;
  if (rewardedLoadPromise) return rewardedLoadPromise;

  rewardedLoadPromise = (async () => {
    try {
      await initAdMob();
      const info = await withTimeout(
        AdMob.prepareRewardVideoAd({
          adId: ADMOB_CONFIG.rewardedAdUnitId,
          isTesting: IS_TEST_MODE,
          immersiveMode: false
        }),
        PREPARE_TIMEOUT_MS,
        'AdMob took too long to respond. Please check your connection and try again.'
      );
      preparedRewardedUnitId = info?.adUnitId || ADMOB_CONFIG.rewardedAdUnitId;
      lastRewardedLoadError = null;
      return preparedRewardedUnitId;
    } catch (err: unknown) {
      preparedRewardedUnitId = null;
      const errObj = err as { message?: string } | undefined;
      lastRewardedLoadError = errObj?.message || 'Unable to load ad from AdMob.';
      console.warn('Rewarded ad preload failed:', err);
      return null;
    } finally {
      rewardedLoadPromise = null;
    }
  })();

  return rewardedLoadPromise;
}

export async function preloadInterstitialAd(): Promise<string | null> {
  if (!isNativeAdMob()) return null;
  if (preparedInterstitialUnitId) return preparedInterstitialUnitId;
  if (interstitialLoadPromise) return interstitialLoadPromise;

  interstitialLoadPromise = (async () => {
    try {
      await initAdMob();
      const info = await withTimeout(
        AdMob.prepareInterstitial({
          adId: ADMOB_CONFIG.interstitialAdUnitId,
          isTesting: IS_TEST_MODE,
          immersiveMode: false
        }),
        PREPARE_TIMEOUT_MS,
        'Interstitial preload timed out'
      );
      preparedInterstitialUnitId = info?.adUnitId || ADMOB_CONFIG.interstitialAdUnitId;
      return preparedInterstitialUnitId;
    } catch (err) {
      preparedInterstitialUnitId = null;
      console.warn('Interstitial ad preload failed:', err);
      scheduleInterstitialPreload(2500);
      return null;
    } finally {
      interstitialLoadPromise = null;
    }
  })();

  return interstitialLoadPromise;
}

export async function showNativeRewardedAd(): Promise<NativeAdResult> {
  if (!isNativeAdMob()) {
    return { completed: false, error: 'Not running in native Android app' };
  }

  await initAdMob();

  let unitIdToShow = preparedRewardedUnitId;
  if (!unitIdToShow) {
    unitIdToShow = await preloadRewardedAd();
    if (!unitIdToShow) {
      return {
        completed: false,
        error:
          lastRewardedLoadError ||
          'Ad could not be loaded yet. Check your internet connection and tap Try Again.'
      };
    }
  }

  preparedRewardedUnitId = null;
  isAdCurrentlyOpen = true;

  let dismissedHandle: PluginListenerHandle | null = null;
  let failedHandle: PluginListenerHandle | null = null;

  let dismissedPromiseResolve: (() => void) | null = null;
  const dismissedPromise = new Promise<void>(resolve => {
    dismissedPromiseResolve = resolve;
  });

  try {
    dismissedHandle = await AdMob.addListener(RewardAdPluginEvents.Dismissed, () => {
      dismissedPromiseResolve?.();
    });
    failedHandle = await AdMob.addListener(RewardAdPluginEvents.FailedToShow, () => {
      dismissedPromiseResolve?.();
    });

    await AdMob.showRewardVideoAd({
      adId: unitIdToShow
    });

    await Promise.race([
      dismissedPromise,
      new Promise<void>(resolve => setTimeout(resolve, 15000))
    ]);

    lastInterstitialShownAt = Date.now();
    void preloadRewardedAd();
    return { completed: true };
  } catch (err: unknown) {
    const errObj = err as { code?: string; message?: string } | undefined;
    const isCancelled =
      errObj?.code === 'REWARDED_AD_CANCELLED' ||
      (typeof errObj?.message === 'string' && errObj.message.toLowerCase().includes('dismissed'));

    void preloadRewardedAd();

    if (isCancelled) {
      return {
        completed: false,
        cancelled: true,
        error: 'Watch the full ad to claim your reward.'
      };
    }

    return {
      completed: false,
      error: errObj?.message || 'Unable to show ad right now. Please try again.'
    };
  } finally {
    isAdCurrentlyOpen = false;
    await dismissedHandle?.remove().catch(() => {});
    await failedHandle?.remove().catch(() => {});
  }
}

export async function showNativeInterstitialAd(): Promise<NativeAdResult> {
  if (!isNativeAdMob()) {
    return { completed: true };
  }

  if (isAdCurrentlyOpen) {
    return { completed: true };
  }

  // Never block gameplay waiting to download an interstitial: only show if already preloaded
  const unitIdToShow = preparedInterstitialUnitId;
  if (!unitIdToShow) {
    void preloadInterstitialAd();
    return { completed: true };
  }

  preparedInterstitialUnitId = null;
  isAdCurrentlyOpen = true;

  let dismissedHandle: PluginListenerHandle | null = null;
  let failedHandle: PluginListenerHandle | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  let settled = false;
  let resolveClose: (() => void) | null = null;
  const waitForClose = new Promise<void>(resolve => {
    resolveClose = resolve;
  });
  const finish = () => {
    if (settled) return;
    settled = true;
    if (timer) clearTimeout(timer);
    resolveClose?.();
  };

  try {
    dismissedHandle = await AdMob.addListener(InterstitialAdPluginEvents.Dismissed, finish);
    failedHandle = await AdMob.addListener(InterstitialAdPluginEvents.FailedToShow, finish);
    timer = setTimeout(finish, INTERSTITIAL_CLOSE_TIMEOUT_MS);

    await AdMob.showInterstitial({
      adId: unitIdToShow
    });
    await waitForClose;
    lastInterstitialShownAt = Date.now();
    scheduleInterstitialPreload(300);
    return { completed: true };
  } catch (err) {
    finish();
    console.warn('Interstitial show skipped:', err);
    scheduleInterstitialPreload(1200);
    return { completed: true };
  } finally {
    isAdCurrentlyOpen = false;
    if (timer) clearTimeout(timer);
    await dismissedHandle?.remove().catch(() => {});
    await failedHandle?.remove().catch(() => {});
  }
}

export function triggerFrequentInterstitial(isPriorityBreak = false): boolean {
  if (isAdCurrentlyOpen) return false;
  const now = Date.now();

  // Give players a short uninterrupted grace window right after opening the game
  if (lastInterstitialShownAt === 0 && now - appSessionStartedAt < INITIAL_INTERSTITIAL_GRACE_MS) {
    if (isNativeAdMob() && !preparedInterstitialUnitId) {
      void preloadInterstitialAd();
    }
    return false;
  }

  const requiredCooldown = isPriorityBreak
    ? PRIORITY_INTERSTITIAL_COOLDOWN_MS
    : INTERSTITIAL_COOLDOWN_MS;

  if (lastInterstitialShownAt > 0 && now - lastInterstitialShownAt < requiredCooldown) {
    if (isNativeAdMob() && !preparedInterstitialUnitId) {
      void preloadInterstitialAd();
    }
    return false;
  }

  if (isNativeAdMob()) {
    if (!preparedInterstitialUnitId) {
      void preloadInterstitialAd();
      return false;
    }
    lastInterstitialShownAt = now;
    void showNativeInterstitialAd();
    return true;
  }

  if (webInterstitialHandler) {
    lastInterstitialShownAt = now;
    webInterstitialHandler();
    return true;
  }

  return false;
}
