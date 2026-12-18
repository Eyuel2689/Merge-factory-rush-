import React, { useState, useEffect, useCallback } from 'react';
import { GameState, FloatingTextData } from './types';
import { createInitialState, preloadAllGameImages } from './data/gameData';
import { loadGame, saveGame } from './utils/storage';
import { soundManager } from './utils/audio';
import { checkAndResetDailyState } from './utils/dailyMissions';
import { getPlantIncomeMultiplier, getLocalTodayString, MAX_ENERGY_CAP } from './utils/economy';

import { TopBar } from './components/TopBar';
import { BottomNav, TabType } from './components/BottomNav';
import { FactoryBoard } from './components/FactoryBoard';
import { OrdersView } from './components/OrdersView';
import { MachinesView } from './components/MachinesView';
import { ShopView, MarketSubTab } from './components/ShopView';
import { ArcadeView } from './components/ArcadeView';
import { SettingsView } from './components/SettingsView';
import { OfflineModal } from './components/OfflineModal';
import { AdModal, AdRewardType } from './components/AdModal';
import { FloatingText } from './components/FloatingText';
import { OnlineRequiredOverlay } from './components/PWAInstallButton';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { initAdMob, isNativeAdMob, markAdShown, registerWebInterstitialHandler, triggerFrequentInterstitial } from './services/admob';

export default function App() {
  const { isOnline, isChecking, recheckConnection } = useOnlineStatus();
  const [gameState, setGameState] = useState<GameState>(() => createInitialState());
  const [activeTab, setActiveTab] = useState<TabType>('factory');
  const [marketSubTab, setMarketSubTab] = useState<MarketSubTab>('marketplace');

  // Modal States
  const [offlineData, setOfflineData] = useState<{ coins: number; seconds: number } | null>(null);
  const [activeAd, setActiveAd] = useState<{
    rewardType: AdRewardType;
    adDetail?: string;
    onComplete: () => void;
  } | null>(null);

  const [floatingTexts, setFloatingTexts] = useState<FloatingTextData[]>([]);

  // Maintain latest game state ref for robust auto-saving
  const gameStateRef = React.useRef(gameState);
  useEffect(() => {
    gameStateRef.current = gameState;
  }, [gameState]);

  const activeAdRef = React.useRef(activeAd);
  activeAdRef.current = activeAd;
  const offlineDataRef = React.useRef(offlineData);
  offlineDataRef.current = offlineData;
  const isOnlineRef = React.useRef(isOnline);
  isOnlineRef.current = isOnline;

  // Load saved state on mount & wire frequent interstitials
  useEffect(() => {
    preloadAllGameImages();
    const { state, offlineCoins, offlineSeconds } = loadGame();
    setGameState(state);

    if (state.settings.music) {
      soundManager.setMusicEnabled(true);
    }

    if (offlineCoins > 0 && offlineSeconds > 10) {
      setOfflineData({ coins: offlineCoins, seconds: offlineSeconds });
    }

    void initAdMob();

    registerWebInterstitialHandler(() => {
      if (isNativeAdMob() || !isOnlineRef.current || activeAdRef.current || offlineDataRef.current) return;
      setActiveAd({ rewardType: 'interstitial', onComplete: () => {} });
    });

    return () => {
      registerWebInterstitialHandler(null);
    };
  }, []);

  // Periodic Auto-Save (every 2s) & On Window Unload
  useEffect(() => {
    const timer = setInterval(() => {
      saveGame(gameStateRef.current);
    }, 2000);

    const handleBeforeUnload = () => {
      saveGame(gameStateRef.current);
    };

    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      clearInterval(timer);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);

  // Passive Machine Earnings Tick (every 1 sec, paused when offline)
  useEffect(() => {
    if (!isOnline) return;
    const timer = setInterval(() => {
      setGameState(prev => {
        let incomeThisSecond = 0;
        prev.machines.forEach(machine => {
          if (machine.unlocked && machine.level > 0) {
            let machineRate = (machine.baseProduction * machine.level) / machine.cycleTime;
            const worker = prev.workers.find(w => w.targetMachineId === machine.id);
            if (worker && worker.unlocked && worker.level > 0) {
              machineRate *= 1 + worker.boostMultiplier * worker.level;
            }
            incomeThisSecond += machineRate;
          }
        });

        if (incomeThisSecond <= 0) return prev;

        incomeThisSecond *= getPlantIncomeMultiplier(prev);
        if (prev.productionSurgeUntil && prev.productionSurgeUntil > Date.now()) {
          incomeThisSecond *= 1.5;
        }
        if (prev.doubleEarningsUntil && prev.doubleEarningsUntil > Date.now()) {
          incomeThisSecond *= 2;
        }

        const nextCoins = Math.round(prev.coins + incomeThisSecond);

        return {
          ...prev,
          coins: nextCoins,
          stats: {
            ...prev.stats,
            totalCoinsEarned: prev.stats.totalCoinsEarned + Math.round(incomeThisSecond)
          }
        };
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [isOnline]);

  // Energy Regeneration Tick driven by chosen Play Mode (Relaxed 5s / Express 6s / Standard 8s) & Turbo Energy Core
  const playMode = gameState.settings?.playMode || 'standard';
  const baseEnergyIntervalMs = playMode === 'relaxed' ? 5000 : playMode === 'express' ? 6000 : 8000;
  const energyCoreLevel = Math.max(0, Number(gameState.premiumPerks?.energyCoreUpgrades) || 0);
  const energyIntervalMs = Math.max(2500, baseEnergyIntervalMs - energyCoreLevel * 700);

  useEffect(() => {
    if (!isOnline) return;
    const timer = setInterval(() => {
      setGameState(prev => {
        const cap = Math.min(MAX_ENERGY_CAP, prev.maxEnergy || MAX_ENERGY_CAP);
        if (prev.energy >= cap) return prev;
        return {
          ...prev,
          maxEnergy: MAX_ENERGY_CAP,
          energy: Math.min(cap, prev.energy + 1)
        };
      });
    }, energyIntervalMs);

    return () => clearInterval(timer);
  }, [energyIntervalMs, isOnline]);

  // Periodic Calendar Midnight Daily Reset Check (every 10 sec)
  useEffect(() => {
    const timer = setInterval(() => {
      setGameState(prev => {
        const { dailyState: newDaily, wasReset } = checkAndResetDailyState(prev.dailyState, prev.level);
        const todayStr = getLocalTodayString();
        const spinReset = (prev.arcade?.lastSpinResetDate || '') !== todayStr;
        if (!wasReset && !spinReset) return prev;
        return {
          ...prev,
          dailyState: wasReset ? newDaily : prev.dailyState,
          arcade: spinReset
            ? {
                ...prev.arcade,
                dailyCasinoSpinsLeft: 3,
                lastSpinResetDate: todayStr
              }
            : prev.arcade
        };
      });
    }, 10000);

    return () => clearInterval(timer);
  }, []);

  // Handle floating text additions (respects user toggle)
  const addFloatingText = useCallback((text: string, x: number, y: number, color = '#F59E0B') => {
    if (gameStateRef.current.settings?.showFloatingRewards === false) return;
    setFloatingTexts(prev => [
      ...prev,
      { id: `ft_${Date.now()}_${Math.random()}`, text, x, y, color }
    ]);
  }, []);

  const removeFloatingText = useCallback((id: string) => {
    setFloatingTexts(prev => prev.filter(t => t.id !== id));
  }, []);

  // Handle offline rewards claim
  const handleClaimOfflineRewards = (doubleReward: boolean) => {
    if (!offlineData) return;
    const finalCoins = doubleReward ? offlineData.coins * 2 : offlineData.coins;

    setGameState(prev => ({
      ...prev,
      coins: prev.coins + finalCoins
    }));

    soundManager.playSound('coin', gameState.settings.soundFx);
    setOfflineData(null);
  };

  const unclaimedAchievementsCount = gameState.achievements.filter(
    a => !a.claimed && a.currentValue >= a.targetValue
  ).length;

  const unclaimedDailyCount = (gameState.dailyState?.missions || []).filter(
    m => m.completed && !m.claimed
  ).length;

  const unfulfilledOrdersCount = gameState.orders.length;
  const todayStr = getLocalTodayString();
  const hasFreeWheelSpin =
    (gameState.arcade?.lastFreeSpinDate || '') !== todayStr &&
    (gameState.arcade?.lastSpinResetDate !== todayStr ||
      (gameState.arcade?.dailyCasinoSpinsLeft ?? 3) > 0);

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#F2F6FF] via-[#FFFDF7] to-[#EFFAF6] text-slate-900 flex flex-col font-sans select-none relative overflow-x-hidden">
      {/* Top Bar Status */}
      <TopBar
        state={gameState}
        onUpdateState={setGameState}
        onOpenEnergyRefill={() => {
          setMarketSubTab('consumables');
          if (activeTab !== 'shop') {
            setActiveTab('shop');
            void triggerFrequentInterstitial();
          }
        }}
        onOpenCurrencyHub={() => {
          setMarketSubTab('currency');
          if (activeTab !== 'shop') {
            setActiveTab('shop');
            void triggerFrequentInterstitial();
          }
        }}
        onOpenSettings={() => {
          setActiveTab(prev => (prev === 'settings' ? 'factory' : 'settings'));
        }}
        isSettingsOpen={activeTab === 'settings'}
      />

      {/* Main View Area */}
      <main className="flex-1 pb-16 pt-2">
        {activeTab === 'factory' && (
          <FactoryBoard
            state={gameState}
            onUpdateState={setGameState}
            onAddFloatingText={addFloatingText}
            onTriggerRewardedAd={(rewardType, onComplete, adDetail) =>
              setActiveAd({ rewardType, onComplete, adDetail })
            }
            onGoToMarket={(subTab = 'marketplace') => {
              setMarketSubTab(subTab);
              setActiveTab('shop');
            }}
          />
        )}

        {activeTab === 'orders' && (
          <OrdersView
            state={gameState}
            onUpdateState={setGameState}
            onTriggerInterstitialAd={onComplete => {
              if (isNativeAdMob()) {
                onComplete();
                return;
              }
              setActiveAd({ rewardType: 'interstitial', onComplete });
            }}
            onTriggerRewardedAd={(rewardType, onComplete) =>
              setActiveAd({ rewardType, onComplete })
            }
            onAddFloatingText={addFloatingText}
          />
        )}

        {activeTab === 'machines' && (
          <MachinesView
            state={gameState}
            onUpdateState={setGameState}
            onTriggerRewardedAd={(rewardType, onComplete) =>
              setActiveAd({ rewardType, onComplete })
            }
            onAddFloatingText={addFloatingText}
          />
        )}

        {activeTab === 'shop' && (
          <ShopView
            state={gameState}
            onUpdateState={setGameState}
            onTriggerRewardedAd={(rewardType, onComplete, adDetail) =>
              setActiveAd({ rewardType, onComplete, adDetail })
            }
            onAddFloatingText={addFloatingText}
            onGoToWorkshop={() => setActiveTab('factory')}
            onGoToEntertainment={() => setActiveTab('arcade')}
            initialSubTab={marketSubTab}
          />
        )}

        {activeTab === 'arcade' && (
          <ArcadeView
            state={gameState}
            onUpdateState={setGameState}
            onTriggerRewardedAd={(rewardType, onComplete, adDetail) =>
              setActiveAd({ rewardType, onComplete, adDetail })
            }
            onAddFloatingText={addFloatingText}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            state={gameState}
            onUpdateState={setGameState}
            onResetGame={() => setGameState(createInitialState())}
            onBack={() => setActiveTab('factory')}
          />
        )}
      </main>

      {/* Bottom Navigation */}
      <BottomNav
        activeTab={activeTab}
        onChangeTab={tab => {
          soundManager.playSound('click', gameState.settings.soundFx);
          if (tab === 'shop') {
            setMarketSubTab('marketplace');
          }
          const isTabChange = tab !== activeTab;
          setActiveTab(tab);
          if (isTabChange) {
            void triggerFrequentInterstitial();
          }
        }}
        unclaimedAchievementsCount={unclaimedAchievementsCount}
        unfulfilledOrdersCount={unfulfilledOrdersCount}
        unclaimedDailyCount={unclaimedDailyCount}
        hasFreeWheelSpin={hasFreeWheelSpin}
      />

      {/* Offline Rewards Modal */}
      {offlineData && (
        <OfflineModal
          coins={offlineData.coins}
          seconds={offlineData.seconds}
          onClaim={handleClaimOfflineRewards}
          onTriggerRewardedAd={(rewardType, onComplete) =>
            setActiveAd({ rewardType, onComplete })
          }
        />
      )}

      {/* Rewarded & Interstitial Ad Modal */}
      {activeAd && (
        <AdModal
          rewardType={activeAd.rewardType}
          adDetail={activeAd.adDetail}
          onComplete={() => {
            const cb = activeAd.onComplete;
            markAdShown();
            setActiveAd(null);
            if (cb) cb();
          }}
          onClose={() => {
            markAdShown();
            setActiveAd(null);
          }}
        />
      )}

      {/* Floating Animated Reward Text */}
      <FloatingText items={floatingTexts} onRemoveItem={removeFloatingText} />
      <OnlineRequiredOverlay
        isOnline={isOnline}
        isChecking={isChecking}
        onRetry={() => void recheckConnection()}
      />
    </div>
  );
}
