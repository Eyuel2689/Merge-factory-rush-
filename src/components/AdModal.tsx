import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ShieldCheck,
  X,
  CheckCircle2,
  PlayCircle,
  Lock,
  Zap,
  Coins,
  Gem,
  Film,
  Sparkles,
  RefreshCw,
  Loader2,
  Dices
} from 'lucide-react';
import {
  isInterstitialReady,
  isNativeAdMob,
  isRewardedReady,
  showNativeInterstitialAd,
  showNativeRewardedAd
} from '../services/admob';

export type AdRewardType =
  | 'energy'
  | 'coins'
  | 'gems'
  | 'double_earnings'
  | 'consumable_refill'
  | 'interstitial'
  | 'arcade_spin'
  | 'arcade_spins'
  | 'arcade_safe';

interface AdModalProps {
  rewardType: AdRewardType;
  adDetail?: string;
  onComplete: () => void;
  onClose: () => void;
}

const AD_DURATION_SECONDS = 4;

export const AdModal: React.FC<AdModalProps> = ({ rewardType, adDetail, onComplete, onClose }) => {
  const nativeMode = isNativeAdMob();
  const totalSeconds = rewardType === 'interstitial' ? 2 : AD_DURATION_SECONDS;

  const [countdown, setCountdown] = useState(totalSeconds);
  const [hasClaimed, setHasClaimed] = useState(false);
  const [nativeStatus, setNativeStatus] = useState<'loading' | 'error' | 'cancelled'>('loading');
  const [nativeErrorMsg, setNativeErrorMsg] = useState<string>('');
  const [showSlowLoadBanner, setShowSlowLoadBanner] = useState(false);

  const onCompleteRef = useRef(onComplete);
  const onCloseRef = useRef(onClose);
  const dismissedRef = useRef(false);

  useEffect(() => {
    onCompleteRef.current = onComplete;
    onCloseRef.current = onClose;
  }, [onComplete, onClose]);

  useEffect(() => {
    dismissedRef.current = false;
    return () => {
      dismissedRef.current = true;
    };
  }, []);

  const handleDismiss = useCallback(() => {
    dismissedRef.current = true;
    onCloseRef.current();
  }, []);

  const handleClaimReward = useCallback(() => {
    if (hasClaimed || dismissedRef.current) return;
    setHasClaimed(true);
    setTimeout(() => {
      if (!dismissedRef.current) {
        onCompleteRef.current();
      }
    }, 120);
  }, [hasClaimed]);

  const runNativeAd = useCallback(async () => {
    if (dismissedRef.current) return;
    setNativeStatus('loading');
    setNativeErrorMsg('');
    setShowSlowLoadBanner(false);

    if (rewardType === 'interstitial') {
      if (!isInterstitialReady()) {
        // Skip silently so no white loading cover ever interrupts gameplay
        onCompleteRef.current();
        return;
      }
      await showNativeInterstitialAd();
      if (!dismissedRef.current) {
        onCompleteRef.current();
      }
      return;
    }

    const wasReady = isRewardedReady();
    const slowTimer = !wasReady
      ? setTimeout(() => {
          if (!dismissedRef.current) {
            setShowSlowLoadBanner(true);
          }
        }, 650)
      : null;

    try {
      const result = await showNativeRewardedAd();
      if (dismissedRef.current) return;

      if (result.completed) {
        onCompleteRef.current();
        return;
      }

      setNativeStatus(result.cancelled ? 'cancelled' : 'error');
      setNativeErrorMsg(
        result.error || 'Ad could not be loaded right now. Please try again.'
      );
    } finally {
      if (slowTimer) clearTimeout(slowTimer);
      if (!dismissedRef.current) {
        setShowSlowLoadBanner(false);
      }
    }
  }, [rewardType]);

  // Native Android AdMob path
  useEffect(() => {
    if (!nativeMode) return;
    void runNativeAd();
  }, [nativeMode, runNativeAd]);

  // Web / PWA fallback countdown path
  useEffect(() => {
    if (nativeMode || hasClaimed) return;

    if (countdown > 0) {
      const timer = setTimeout(() => {
        setCountdown(prev => prev - 1);
      }, 1000);
      return () => clearTimeout(timer);
    } else {
      handleClaimReward();
    }
  }, [nativeMode, countdown, hasClaimed, handleClaimReward]);

  const isInterstitial = rewardType === 'interstitial';
  const isGems = rewardType === 'gems';
  const isDoubleEarnings = rewardType === 'double_earnings';
  const isConsumableRefill = rewardType === 'consumable_refill';
  const isArcade =
    rewardType === 'arcade_spin' ||
    rewardType === 'arcade_spins' ||
    rewardType === 'arcade_safe';
  const canClaimEarly = isInterstitial;
  const progressPct = Math.min(100, Math.round(((totalSeconds - countdown) / totalSeconds) * 100));

  if (nativeMode) {
    // Never render a white cover box over the game while native interstitials or ready rewarded ads open
    if (isInterstitial) {
      return null;
    }

    if (nativeStatus === 'loading') {
      if (!showSlowLoadBanner) {
        return null;
      }
      return (
        <div className="fixed inset-x-0 bottom-20 z-50 flex justify-center px-4 pointer-events-none select-none">
          <div className="pointer-events-auto bg-slate-900/90 text-white border border-slate-700 rounded-full px-4 py-2 shadow-xl flex items-center gap-3 text-xs font-bold">
            <Loader2 className="w-4 h-4 animate-spin text-sky-400 shrink-0" />
            <span>Loading ad...</span>
            <button
              type="button"
              onClick={handleDismiss}
              className="text-slate-300 hover:text-white underline cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4 select-none">
        <div className="bg-white border border-indigo-200 rounded-2xl p-6 max-w-sm w-full text-slate-900 text-center shadow-2xl flex flex-col items-center gap-4 animate-scaleIn relative">
          <button
            onClick={handleDismiss}
            className="absolute top-3 right-3 bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 rounded-lg p-1.5 transition cursor-pointer border border-slate-200"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-2 bg-emerald-50 px-3 py-1 rounded-md text-[10px] font-bold tracking-wider uppercase text-emerald-700 border border-emerald-200">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>Google AdMob</span>
          </div>

          <div className="w-14 h-14 rounded-xl bg-amber-100 border border-amber-300 flex items-center justify-center text-amber-700">
            <PlayCircle className="w-7 h-7" />
          </div>
          <div>
            <h3 className="text-base font-extrabold text-slate-900">
              {nativeStatus === 'cancelled' ? 'Reward Not Claimed' : 'Ad Unavailable'}
            </h3>
            <p className="text-xs text-slate-600 mt-1">{nativeErrorMsg}</p>
          </div>
          <div className="flex items-center gap-2 w-full">
            <button
              onClick={handleDismiss}
              className="flex-1 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs cursor-pointer transition"
            >
              Cancel
            </button>
            <button
              onClick={() => void runNativeAd()}
              className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition shadow-sm"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Try Again</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-sm z-50 flex items-center justify-center p-4 select-none">
      <div
        className={`bg-white border rounded-2xl p-6 max-w-sm w-full text-slate-900 text-center shadow-2xl flex flex-col items-center gap-4 animate-scaleIn relative overflow-hidden ${
          isDoubleEarnings
            ? 'border-amber-400'
            : isGems
            ? 'border-cyan-300'
            : isConsumableRefill
            ? 'border-violet-300'
            : isArcade
            ? 'border-rose-300'
            : 'border-indigo-200'
        }`}
      >
        <button
          onClick={handleDismiss}
          className="absolute top-3 right-3 bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 rounded-lg p-1.5 transition cursor-pointer z-20 border border-slate-200"
          title={countdown > 0 && !isInterstitial ? 'Cancel Ad (No Reward)' : 'Close'}
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-2 bg-emerald-50 px-3 py-1 rounded-md text-[10px] font-bold tracking-wider uppercase text-emerald-700 border border-emerald-200">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          <span>Sponsored Partner Brief</span>
        </div>

        <div
          className={`w-14 h-14 rounded-xl flex items-center justify-center border shadow-xs ${
            isDoubleEarnings
              ? 'bg-amber-100 border-amber-300 text-amber-700 font-mono-num font-extrabold text-xl'
              : isGems
              ? 'bg-cyan-100 border-cyan-300 text-cyan-600'
              : isConsumableRefill
              ? 'bg-violet-100 border-violet-300 text-violet-600'
              : isArcade
              ? 'bg-rose-100 border-rose-300 text-rose-600'
              : 'bg-emerald-100 border-emerald-300 text-emerald-600'
          }`}
        >
          {rewardType === 'energy' ? (
            <Zap className="w-6 h-6" />
          ) : rewardType === 'coins' ? (
            <Coins className="w-6 h-6 text-amber-500" />
          ) : rewardType === 'gems' ? (
            <Gem className="w-6 h-6 text-cyan-500" />
          ) : rewardType === 'double_earnings' ? (
            '2x'
          ) : rewardType === 'consumable_refill' ? (
            <Sparkles className="w-6 h-6" />
          ) : isArcade ? (
            <Dices className="w-6 h-6" />
          ) : (
            <Film className="w-6 h-6" />
          )}
        </div>

        <div>
          <h3
            className={`text-base font-extrabold uppercase tracking-wider ${
              isDoubleEarnings
                ? 'text-amber-700'
                : isGems
                ? 'text-cyan-700'
                : isConsumableRefill
                ? 'text-violet-700'
                : isArcade
                ? 'text-rose-700'
                : 'text-slate-900'
            }`}
          >
            {isInterstitial
              ? 'Operational Transition'
              : isDoubleEarnings
              ? '2x Revenue Sponsor Ad'
              : isGems
              ? adDetail || 'Sponsored Gem Grant'
              : isConsumableRefill
              ? adDetail || 'Consumable Refill Ad'
              : isArcade
              ? adDetail || (rewardType === 'arcade_spins' ? 'Unlock +1 Entertainment Spin' : 'Entertainment Bonus Entry')
              : adDetail || 'Sponsored Grant'}
          </h3>
          <p className="text-xs text-slate-600 mt-1">
            {isInterstitial
              ? 'Brief logistics sync between contract batches.'
              : isDoubleEarnings
              ? 'Complete the full brief to unlock the 2x payout multiplier.'
              : isGems
              ? 'Watch the short sponsor brief to earn rare Gems.'
              : isConsumableRefill
              ? 'Watch the short sponsor brief to refill +1 consumable charge.'
              : isArcade
              ? rewardType === 'arcade_spins'
                ? 'Watch the short sponsor brief to unlock +1 Entertainment Spin.'
                : 'Complete the short sponsor brief to unlock your free Entertainment play.'
              : 'Complete the full brief to receive your supply grant.'}
          </p>
        </div>

        {!isInterstitial && (
          <div className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-center gap-3 text-left">
            <div className="w-10 h-10 rounded-lg bg-amber-100 border border-amber-200 flex items-center justify-center shrink-0">
              <PlayCircle className="w-5 h-5 text-amber-600" />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="text-xs font-bold text-slate-900 truncate">
                Industrial Logistics Showcase
              </span>
              <span className="text-[10px] text-slate-500">
                Sponsored preview · Unlocks at 0s
              </span>
            </div>
          </div>
        )}

        <div className="w-full bg-slate-50 rounded-xl p-4 border border-slate-200 flex flex-col items-center gap-2.5">
          <div className="text-2xl font-mono-num tabular-nums font-extrabold text-amber-600">
            {countdown > 0 ? `${countdown}s` : 'Ready'}
          </div>
          <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-1000 ${
                isDoubleEarnings
                  ? 'bg-amber-400'
                  : isGems
                  ? 'bg-cyan-500'
                  : isConsumableRefill
                  ? 'bg-violet-500'
                  : isArcade
                  ? 'bg-rose-500'
                  : 'bg-emerald-500'
              }`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        <button
          onClick={handleClaimReward}
          disabled={!canClaimEarly && countdown > 0}
          className={`w-full py-2.5 rounded-xl font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition ${
            !canClaimEarly && countdown > 0
              ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
              : isDoubleEarnings
              ? 'bg-amber-400 hover:bg-amber-300 text-slate-950 shadow-sm cursor-pointer'
              : isGems
              ? 'bg-cyan-600 hover:bg-cyan-500 text-white shadow-sm cursor-pointer'
              : isConsumableRefill
              ? 'bg-violet-600 hover:bg-violet-500 text-white shadow-sm cursor-pointer'
              : isArcade
              ? 'bg-rose-600 hover:bg-rose-500 text-white shadow-sm cursor-pointer'
              : 'bg-emerald-500 hover:bg-emerald-600 text-white shadow-sm cursor-pointer'
          }`}
        >
          {!canClaimEarly && countdown > 0 ? (
            <>
              <Lock className="w-3.5 h-3.5" />
              <span className="tabular-nums">Wait ({countdown}s)</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {isInterstitial
                  ? countdown > 0
                    ? 'Skip Transition'
                    : 'Continue'
                  : isDoubleEarnings
                  ? 'Claim 2x Payout'
                  : isGems
                  ? 'Claim Gems'
                  : isConsumableRefill
                  ? 'Claim +1 Charge'
                  : isArcade
                  ? 'Claim Free Play'
                  : 'Claim Grant'}
              </span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};
