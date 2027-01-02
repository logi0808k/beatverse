import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Ban,
  Bell,
  Bug,
  Disc3,
  Globe,
  Headphones,
  Home,
  Loader2,
  LogIn,
  Maximize2,
  Minimize2,
  Search,
  Settings,
  Shield,
  Swords,
  Target,
  Trophy,
  User,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import { useAiGeneration } from '../../contexts/AiGenerationContext';
import { useAuth } from '../../contexts/AuthContext';
import { useSettings } from '../../contexts/SettingsContext';
import { sharedAudioEngine } from '../../lib/audioSynth';
import { useDeviceMode } from '../../lib/device';
import { SPRING_CHEWY, SPRING_SNAPPY } from '../../lib/motion';
import { getPlateById, getTierByLp } from '../../lib/pvpLadder';
import { installDesktopSmoothScroll } from '../../lib/smoothScroll';
import { acknowledgeOwnWarningApi, fetchOwnModerationNotice } from '../../services/apiClient';
import { APP_BETA_VERSION, type UserWarningItem } from '../../types/beta';
import { cn } from '../../lib/utils';
import type { AppRoute, Chart } from '../../types/game';
import { AmbientBackdrop } from './AmbientBackdrop';
import { Button } from '../ui/Button';
import { HeaderScrollProgress, ScrollToTopButton } from '../ui/MotionPrimitives';
import { SlidingHighlight } from '../ui/SlidingHighlight';

type PrimaryHubId = 'home' | 'play' | 'studio' | 'arena' | 'account';

const PRIMARY_HUBS: {
  id: PrimaryHubId;
  targetRoute: AppRoute;
  label: string;
  icon: typeof Home;
}[] = [
  { id: 'home', targetRoute: 'home', label: '홈', icon: Home },
  { id: 'play', targetRoute: 'play', label: '곡 선택', icon: Disc3 },
  { id: 'studio', targetRoute: 'studio', label: '내 스튜디오', icon: Wrench },
  { id: 'arena', targetRoute: 'pvp', label: '아레나', icon: Swords },
  { id: 'account', targetRoute: 'profile', label: '계정', icon: User },
];

const ARENA_SUB_TABS: { id: AppRoute; label: string; icon: typeof Swords }[] = [
  { id: 'pvp', label: '1:1 대전', icon: Swords },
  { id: 'mission', label: '미션', icon: Target },
  { id: 'ranking', label: '랭킹', icon: Trophy },
];

const ACCOUNT_SUB_TABS: { id: AppRoute; label: string; icon: typeof User }[] = [
  { id: 'profile', label: '계정 & 스킨', icon: User },
  { id: 'collection', label: '기록 분석 & OST', icon: Headphones },
  { id: 'community', label: '커뮤니티', icon: Globe },
  { id: 'settings', label: '설정', icon: Settings },
];

function resolvePrimaryHub(route: AppRoute): PrimaryHubId | 'admin' {
  if (route === 'admin') return 'admin';
  if (route === 'home') return 'home';
  if (route === 'play' || route === 'song') return 'play';
  if (route === 'studio') return 'studio';
  if (route === 'pvp' || route === 'mission' || route === 'ranking') return 'arena';
  return 'account';
}

export function AppShell({
  route,
  ambientChart = null,
  ladderLp = 1050,
  scrollLocked = false,
  pvpQueued = false,
  pvpQueueElapsedSec = 0,
  onCancelQueue,
  onInstantAiMatch,
  onNavigate,
  onOpenStudioAi,
  onQuickSearch,
  onOpenBugReport,
  onOpenBetaNotice,
  children,
}: {
  route: AppRoute;
  ambientChart?: Chart | null;
  ladderLp?: number;
  scrollLocked?: boolean;
  pvpQueued?: boolean;
  pvpQueueElapsedSec?: number;
  onCancelQueue?: () => void;
  onInstantAiMatch?: () => void;
  onNavigate: (r: AppRoute) => void;
  onOpenStudioAi?: () => void;
  onQuickSearch?: () => void;
  onOpenBugReport: () => void;
  onOpenBetaNotice: () => void;
  children: ReactNode;
}) {
  void pvpQueued;
  void pvpQueueElapsedSec;
  void onCancelQueue;
  void onInstantAiMatch;

  const { profile, user, session, isConfigured, setAuthModalOpen } = useAuth();
  const { settings, updateSettings } = useSettings();
  const { isMobileUi } = useDeviceMode();
  const {
    generating: aiGenerating,
    genProgress: aiGenProgress,
    jobMeta: aiJobMeta,
    hasUnreadResult: aiHasUnreadResult,
    hasUnreadError: aiHasUnreadError,
    cancelGeneration: cancelAiGeneration,
    dismissUnreadStatus: dismissAiUnreadStatus,
  } = useAiGeneration();

  const [volumePopoverOpen, setVolumePopoverOpen] = useState(false);
  const [noticePopoverOpen, setNoticePopoverOpen] = useState(false);
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement)
  );
  const [unreadWarnings, setUnreadWarnings] = useState<UserWarningItem[]>([]);
  const [banInfo, setBanInfo] = useState<{
    isBanned: boolean;
    bannedUntil: string | null;
    banReason: string;
  }>({
    isBanned: false,
    bannedUntil: null,
    banReason: '',
  });

  const utilDockRef = useRef<HTMLDivElement | null>(null);
  const desktopNavRef = useRef<HTMLElement | null>(null);
  const subNavRef = useRef<HTMLDivElement | null>(null);
  const mobileNavRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // Silky Desktop PC inertial wheel scrolling (strictly PC-only; Mobile keeps 100% native touch inertia)
  useEffect(() => {
    if (isMobileUi || !settings.animationsEnabled || scrollLocked) return;
    return installDesktopSmoothScroll();
  }, [isMobileUi, scrollLocked, settings.animationsEnabled]);

  // Subtle header surface elevation once scrolled past top
  useEffect(() => {
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        ticking = false;
        setHeaderScrolled(window.scrollY > 12);
      });
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!volumePopoverOpen && !noticePopoverOpen) return;
    const onOutside = (e: MouseEvent | PointerEvent) => {
      if (utilDockRef.current && !utilDockRef.current.contains(e.target as Node)) {
        setVolumePopoverOpen(false);
        setNoticePopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('pointerdown', onOutside);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('pointerdown', onOutside);
    };
  }, [noticePopoverOpen, volumePopoverOpen]);

  useEffect(() => {
    if (!session?.access_token) {
      setUnreadWarnings([]);
      setBanInfo({ isBanned: false, bannedUntil: null, banReason: '' });
      return;
    }
    fetchOwnModerationNotice(session.access_token)
      .then((res) => {
        setUnreadWarnings(res.warnings.filter((w) => !w.acknowledged));
        setBanInfo({
          isBanned: res.isBanned,
          bannedUntil: res.bannedUntil,
          banReason: res.banReason,
        });
      })
      .catch(() => {});
  }, [session?.access_token]);

  const handleAckWarning = async (id: string) => {
    setUnreadWarnings((prev) => prev.filter((w) => w.id !== id));
    if (session?.access_token) {
      await acknowledgeOwnWarningApi(id, session.access_token).catch(() => {});
    }
  };

  const toggleFullscreen = () => {
    sharedAudioEngine.playClickSfx(false);
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  const activeBan = profile.isBanned || banInfo.isBanned;
  const activeBanReason = profile.banReason || banInfo.banReason;
  const activeBanUntil = profile.bannedUntil || banInfo.bannedUntil;
  const isVerifiedAdmin = Boolean(user && !profile.isLocalGuest && profile.isAdmin);
  const myTier = getTierByLp(ladderLp);
  const myPlate = getPlateById(settings.djPlateId);
  const activeHub = resolvePrimaryHub(route);

  const handleNavClick = (target: AppRoute) => {
    sharedAudioEngine.playUiNavSfx();
    onNavigate(target);
  };

  const subTabs =
    activeHub === 'arena'
      ? ARENA_SUB_TABS
      : activeHub === 'account'
        ? ACCOUNT_SUB_TABS
        : null;

  return (
    <div className="relative flex min-h-screen flex-col">
      {/* Dynamic Living Aurora & Selected Song Album-Art Backdrop */}
      <AmbientBackdrop activeChart={ambientChart} />

      {/* Top Bar: Dedicated Desktop Launcher Bar vs Compact Mobile Header */}
      <header
        className={cn(
          'sticky top-0 z-40 border-b backdrop-blur-2xl transition-[background-color,border-color,box-shadow] duration-300',
          headerScrolled
            ? 'border-white/[0.11] bg-[#080B13]/88 shadow-[0_10px_30px_-12px_rgba(0,0,0,0.7)]'
            : 'border-white/[0.07] bg-[#080B13]/72'
        )}
      >
        <div
          className={cn(
            'mx-auto flex max-w-[1440px] items-center justify-between',
            isMobileUi ? 'h-14 gap-2 px-3' : 'h-16 gap-3 px-6'
          )}
        >
          {/* Left: Brand Logo + Desktop Primary Launcher Hubs */}
          <div className="flex items-center gap-4 lg:gap-7">
            <motion.button
              type="button"
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.96 }}
              transition={SPRING_SNAPPY}
              onClick={() => handleNavClick('home')}
              className="flex shrink-0 items-center gap-2.5 focus:outline-none"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/[0.06]">
                <div className="flex h-3.5 items-end gap-[2.5px]">
                  <span className="bv-eq-bar-1 h-3 w-[2px] rounded-full bg-white" />
                  <span className="bv-eq-bar-2 h-3.5 w-[2px] rounded-full bg-[#2DD4BF]" />
                  <span className="bv-eq-bar-3 h-2 w-[2px] rounded-full bg-white/80" />
                </div>
              </div>
              {!isMobileUi && (
                <span className="font-display text-sm font-black tracking-wider text-white">
                  BEATVERSE
                </span>
              )}
            </motion.button>

            {/* Desktop PC-ONLY Primary Launcher Pills (Smooth persistent sliding pill!) */}
            {!isMobileUi && (
              <nav
                ref={desktopNavRef}
                className="relative flex items-center gap-0.5 rounded-full border border-white/[0.08] bg-white/[0.035] p-1"
                aria-label="메인 런처 메뉴"
              >
                <SlidingHighlight
                  containerRef={desktopNavRef}
                  activeKey={`${activeHub}:${isVerifiedAdmin ? 'adm' : 'usr'}`}
                  className={cn(
                    'rounded-full border shadow-[0_2px_12px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.16)]',
                    activeHub === 'admin'
                      ? 'border-[var(--bv-primary)]/45 bg-[var(--bv-primary-soft)]'
                      : 'border-white/22 bg-white/[0.14]'
                  )}
                />
                {PRIMARY_HUBS.map((hub) => {
                  const Icon = hub.icon;
                  const isActive = activeHub === hub.id;
                  return (
                    <button
                      key={hub.id}
                      type="button"
                      data-slide-active={isActive ? 'true' : undefined}
                      onClick={() => handleNavClick(hub.targetRoute)}
                      className={cn(
                        'relative z-10 flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-semibold transition-colors duration-200 active:opacity-80',
                        isActive ? 'text-white' : 'text-white/55 hover:text-white/90'
                      )}
                    >
                      <Icon
                        className={cn(
                          'h-3.5 w-3.5 transition-colors duration-200',
                          isActive && 'text-[var(--bv-primary)]'
                        )}
                      />
                      <span>{hub.label}</span>
                    </button>
                  );
                })}

                {isVerifiedAdmin && (
                  <button
                    type="button"
                    data-slide-active={activeHub === 'admin' ? 'true' : undefined}
                    onClick={() => handleNavClick('admin')}
                    className={cn(
                      'relative z-10 flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors duration-200 active:opacity-80',
                      activeHub === 'admin'
                        ? 'text-[var(--bv-primary)]'
                        : 'text-[var(--bv-primary)]/80 hover:text-[var(--bv-primary)]'
                    )}
                  >
                    <Shield className="h-3.5 w-3.5" />
                    <span>Admin</span>
                  </button>
                )}
              </nav>
            )}
          </div>

          {/* Right: Launcher Utility Icon Dock + DJMAX Player Plate Pill */}
          <div ref={utilDockRef} className="relative flex items-center gap-1.5 sm:gap-2">
            {onQuickSearch && route !== 'play' && (
              <motion.button
                type="button"
                whileHover={{ scale: 1.08 }}
                whileTap={{ scale: 0.92 }}
                transition={SPRING_SNAPPY}
                onClick={() => {
                  sharedAudioEngine.playUiNavSfx();
                  onQuickSearch();
                }}
                title="곡 검색 및 추천 (Ctrl+K)"
                aria-label="곡 검색 열기"
                className="flex h-9 w-9 items-center justify-center rounded-full text-white/70 transition hover:bg-white/[0.09] hover:text-white"
              >
                <Search className="h-4 w-4" />
              </motion.button>
            )}

            {/* Quick Volume Mixer Icon + Popover */}
            <motion.button
              type="button"
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.92 }}
              transition={SPRING_SNAPPY}
              onClick={() => {
                setNoticePopoverOpen(false);
                setVolumePopoverOpen((v) => !v);
              }}
              title="사운드 볼륨 조절"
              aria-label="볼륨 조절"
              className={cn(
                'flex h-9 w-9 items-center justify-center rounded-full transition',
                volumePopoverOpen
                  ? 'bg-white/15 text-[var(--bv-primary)]'
                  : 'text-white/70 hover:bg-white/[0.09] hover:text-white'
              )}
            >
              {settings.musicVolume === 0 ? (
                <VolumeX className="h-4 w-4 text-[var(--bv-danger)]" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </motion.button>

            {/* Fullscreen Toggle */}
            <motion.button
              type="button"
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.92 }}
              transition={SPRING_SNAPPY}
              onClick={toggleFullscreen}
              title="전체화면 전환"
              aria-label="전체화면 전환"
              className="hidden h-9 w-9 items-center justify-center rounded-full text-white/70 transition hover:bg-white/[0.09] hover:text-white sm:flex"
            >
              {isFullscreen ? (
                <Minimize2 className="h-4 w-4" />
              ) : (
                <Maximize2 className="h-4 w-4" />
              )}
            </motion.button>

            {/* Beta / Bug Report Bell Menu */}
            <motion.button
              type="button"
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.92 }}
              transition={SPRING_SNAPPY}
              onClick={() => {
                setVolumePopoverOpen(false);
                setNoticePopoverOpen((v) => !v);
              }}
              title="베타 소식 및 버그 제보"
              aria-label="알림 및 버그 제보"
              className={cn(
                'relative flex h-9 w-9 items-center justify-center rounded-full transition',
                noticePopoverOpen
                  ? 'bg-white/15 text-[var(--bv-gold)]'
                  : 'text-white/70 hover:bg-white/[0.09] hover:text-white'
              )}
            >
              <Bell className="h-4 w-4" />
              {unreadWarnings.length > 0 && (
                <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[var(--bv-danger)]" />
              )}
            </motion.button>

            {/* Floating Volume Mixer Popover */}
            <AnimatePresence>
              {volumePopoverOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 8, scale: 0.94 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.95 }}
                  transition={SPRING_CHEWY}
                  className={cn(
                    'absolute top-12 z-50 space-y-3 rounded-2xl border border-white/18 bg-[#0E1526] p-4 text-xs shadow-[0_24px_60px_rgba(0,0,0,0.9)]',
                    isMobileUi ? 'right-0 w-[min(16rem,calc(100vw-1.5rem))]' : 'right-14 w-64'
                  )}
                >
                  <div className="flex items-center justify-between font-bold text-white">
                    <span>사운드 믹서</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateSettings({ musicVolume: settings.musicVolume > 0 ? 0 : 0.72 })
                      }
                      className="text-[11px] font-semibold text-[var(--bv-primary)] hover:underline"
                    >
                      {settings.musicVolume === 0 ? '음소거 해제' : '음소거'}
                    </button>
                  </div>
                  <label className="block space-y-1">
                    <div className="flex justify-between text-white/75 bv-tabular">
                      <span>음악 볼륨</span>
                      <span>{Math.round(settings.musicVolume * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={settings.musicVolume}
                      onChange={(e) => updateSettings({ musicVolume: Number(e.target.value) })}
                      className="h-1.5 w-full accent-[var(--bv-primary)]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <div className="flex justify-between text-white/75 bv-tabular">
                      <span>타격 / UI 효과음</span>
                      <span>{Math.round(settings.sfxVolume * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={settings.sfxVolume}
                      onChange={(e) => updateSettings({ sfxVolume: Number(e.target.value) })}
                      className="h-1.5 w-full accent-[var(--bv-secondary)]"
                    />
                  </label>
                </motion.div>
              )}

              {noticePopoverOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 8, scale: 0.94 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.95 }}
                  transition={SPRING_CHEWY}
                  className="absolute right-4 top-12 z-50 w-64 space-y-1.5 rounded-2xl border border-white/18 bg-[#0E1526] p-2.5 text-xs shadow-[0_24px_60px_rgba(0,0,0,0.9)]"
                >
                  <div className="px-2.5 py-1 text-[11px] font-bold text-white/55">
                    BEATVERSE {APP_BETA_VERSION} {!isConfigured ? '· 로컬 체험 모드' : ''}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setNoticePopoverOpen(false);
                      onOpenBugReport();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left font-semibold text-white transition hover:bg-white/10"
                  >
                    <Bug className="h-4 w-4 text-[var(--bv-gold)]" />
                    버그 제보 및 내 상태 조회
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNoticePopoverOpen(false);
                      onOpenBetaNotice();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left font-medium text-white/80 transition hover:bg-white/10 hover:text-white"
                  >
                    <Bell className="h-4 w-4 text-[var(--bv-primary)]" />
                    오픈 베타 안내 보기
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Player Avatar + Nickname + Level DJ Plate Capsule (Images 1, 4, 5, 7) */}
            {user ? (
              <motion.button
                type="button"
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.96 }}
                transition={SPRING_SNAPPY}
                onClick={() => handleNavClick('profile')}
                style={{
                  background: myPlate.gradient,
                  borderColor: myPlate.borderColor,
                }}
                className="ml-1 flex items-center gap-2.5 rounded-full border py-1 pl-1.5 pr-3.5 shadow-lg"
              >
                {profile.avatarUrl ? (
                  <img
                    src={profile.avatarUrl}
                    alt={profile.username}
                    className="h-8 w-8 rounded-full border border-white/25 object-cover"
                  />
                ) : (
                  <div
                    className="flex h-8 w-8 items-center justify-center rounded-full text-xs font-black text-white shadow"
                    style={{ background: myTier.tier.bgGradient }}
                  >
                    {profile.username.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="hidden text-left leading-tight sm:block">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                    <span className="max-w-[96px] truncate">{profile.username}</span>
                    {isVerifiedAdmin && (
                      <span className="rounded bg-[var(--bv-primary)]/25 px-1 py-0.2 font-display text-[8px] font-black text-[var(--bv-primary)]">
                        ADM
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 font-display text-[10px] text-white/75 bv-tabular">
                    <span>Lv.{profile.level}</span>
                    <span style={{ color: myTier.tier.color }}>{myTier.tier.shortLabel}</span>
                  </div>
                </div>
              </motion.button>
            ) : (
              <div className="ml-1 flex items-center gap-2">
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.03 }}
                  whileTap={{ scale: 0.96 }}
                  transition={SPRING_SNAPPY}
                  onClick={() => handleNavClick('profile')}
                  className="hidden items-center gap-2 rounded-full border border-white/12 bg-white/[0.06] py-1 pl-1.5 pr-3 lg:flex"
                >
                  <div className="bv-gradient-bg flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-black text-[#060911]">
                    {profile.username.slice(0, 2)}
                  </div>
                  <div className="text-left leading-tight">
                    <div className="text-[11px] font-bold text-white">{profile.username}</div>
                    <div className="font-display text-[9px] text-white/60">Lv.{profile.level}</div>
                  </div>
                </motion.button>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<LogIn className="h-3.5 w-3.5" />}
                  onClick={() => setAuthModalOpen(true)}
                  className="rounded-full"
                >
                  <span>{isConfigured ? '로그인' : '계정 연결'}</span>
                </Button>
              </div>
            )}
          </div>
        </div>

        {/* Contextual Secondary Sub-Navigation Strip (only inside Arena or Account hub) */}
        <AnimatePresence>
          {subTabs && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={SPRING_CHEWY}
              className="overflow-hidden border-t border-white/[0.05] bg-black/25"
            >
              <div
                ref={subNavRef}
                className="relative mx-auto flex max-w-[1440px] items-center gap-1.5 overflow-x-auto px-4 py-2 sm:px-6"
              >
                <SlidingHighlight
                  containerRef={subNavRef}
                  activeKey={`${activeHub}:${route}`}
                  className="rounded-full border border-white/22 bg-white/[0.12] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]"
                />
                {subTabs.map((sub) => {
                  const SubIcon = sub.icon;
                  const active = route === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      data-slide-active={active ? 'true' : undefined}
                      onClick={() => handleNavClick(sub.id)}
                      className={cn(
                        'relative z-10 flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors duration-200 active:opacity-80',
                        active ? 'font-semibold text-white' : 'text-white/55 hover:text-white'
                      )}
                    >
                      <SubIcon className="h-3.5 w-3.5" />
                      <span>{sub.label}</span>
                    </button>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <HeaderScrollProgress hidden={scrollLocked} />
      </header>

      {/* Background AI Chart Generation Status Bar (survives route switches) */}
      <AnimatePresence>
        {route !== 'studio' && (aiGenerating || aiHasUnreadResult || aiHasUnreadError) && (
          <motion.div
            key="ai-bg-status"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={SPRING_CHEWY}
            className="relative z-10 mx-auto w-full max-w-[1440px] px-4 pt-4 sm:px-6"
          >
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-white/12 bg-[#11151E]/92 px-3.5 py-2 text-xs backdrop-blur-xl">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              {aiGenerating ? (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-white/80" />
              ) : (
                <span
                  className={cn(
                    'h-2 w-2 shrink-0 rounded-full',
                    aiHasUnreadResult ? 'bg-[#34D399]' : 'bg-[#F43F5E]'
                  )}
                />
              )}
              <span className="truncate font-medium text-white">
                {aiGenerating
                  ? `채보 생성 중 · ${aiJobMeta?.title || 'AI 채보'}`
                  : aiHasUnreadResult
                    ? `채보 생성 완료 · ${aiJobMeta?.title || 'AI 채보'}`
                    : `채보 생성 실패 · ${aiJobMeta?.title || 'AI 채보'}`}
              </span>
              {aiGenerating && (
                <>
                  <div className="hidden h-1 w-24 overflow-hidden rounded-full bg-white/10 sm:block">
                    <div
                      className="h-full rounded-full bg-white transition-all duration-300"
                      style={{ width: `${aiGenProgress}%` }}
                    />
                  </div>
                  <span className="shrink-0 font-display font-bold text-white/80 bv-tabular">
                    {aiGenProgress}%
                  </span>
                </>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                size="sm"
                variant={aiHasUnreadResult ? 'secondary' : 'ghost'}
                onClick={() => {
                  sharedAudioEngine.playUiNavSfx();
                  if (onOpenStudioAi) onOpenStudioAi();
                  else onNavigate('studio');
                }}
              >
                {aiGenerating ? '보기' : aiHasUnreadResult ? '결과 보기' : '확인'}
              </Button>
              {aiGenerating ? (
                <button
                  type="button"
                  onClick={cancelAiGeneration}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-white/70 transition hover:border-white/25 hover:text-white"
                >
                  취소
                </button>
              ) : (
                <button
                  type="button"
                  onClick={dismissAiUnreadStatus}
                  aria-label="상태 알림 닫기"
                  className="rounded-lg p-1.5 text-white/50 transition hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Account Ban / Warning Notice Banners */}
      {(activeBan || unreadWarnings.length > 0) && (
        <div className="relative z-10 mx-auto w-full max-w-[1440px] space-y-2 px-4 pt-4 sm:px-6">
          {activeBan && (
            <div className="flex flex-wrap items-start gap-3 rounded-2xl border border-[var(--bv-danger)]/55 bg-[var(--bv-danger)]/14 px-4 py-3 text-xs text-[#FDA4AF]">
              <Ban className="mt-0.5 h-4 w-4 shrink-0 text-[var(--bv-danger)]" />
              <div className="flex-1">
                <span className="font-bold text-white">계정 이용이 정지(밴)되었습니다.</span>{' '}
                <span>
                  사유: {activeBanReason || '운영 정책 위반'} · 해제:{' '}
                  {activeBanUntil
                    ? new Date(activeBanUntil).toLocaleString('ko-KR')
                    : '영구 정지'}
                </span>
              </div>
            </div>
          )}

          {unreadWarnings.slice(0, 2).map((w) => (
            <div
              key={w.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--bv-gold)]/50 bg-[var(--bv-gold)]/12 px-4 py-3 text-xs text-[#FDE68A]"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--bv-gold)]" />
                <div>
                  <span className="font-bold text-white">관리자 경고가 접수되었습니다</span>{' '}
                  <span className="text-white/75">({w.issuedByName})</span>
                  <p className="mt-0.5 text-white/90">{w.reason}</p>
                </div>
              </div>
              <Button size="sm" variant="secondary" onClick={() => handleAckWarning(w.id)}>
                확인했습니다
              </Button>
            </div>
          ))}
        </div>
      )}

      {/* Main Content Container */}
      <main
        className={cn(
          'relative z-10 mx-auto w-full max-w-[1440px] flex-1',
          isMobileUi ? 'px-3.5 py-5 pb-24' : 'px-6 py-7 pb-12'
        )}
      >
        {children}
      </main>

      {/* Minimal Launcher Footer */}
      <footer
        className={cn(
          'relative z-10 border-t border-white/[0.06] py-5 text-center text-[11px] text-[var(--bv-text-subtle)]',
          isMobileUi ? 'pb-28' : 'pb-6'
        )}
      >
        <div
          className={cn(
            'mx-auto flex max-w-[1440px] flex-col items-center justify-between gap-2 px-6 sm:flex-row',
            !isMobileUi && 'pr-32'
          )}
        >
          <div className="flex items-center gap-2">
            <span className="font-display font-bold tracking-wider text-white/70">BEATVERSE</span>
            <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 font-display text-[9px] font-bold text-[var(--bv-primary)]">
              {APP_BETA_VERSION}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <button
              type="button"
              onClick={onOpenBetaNotice}
              className="text-white/55 transition hover:text-white"
            >
              베타 안내
            </button>
            <button
              type="button"
              onClick={onOpenBugReport}
              className="text-[var(--bv-gold)] transition hover:underline"
            >
              버그 제보
            </button>
            <button
              type="button"
              onClick={() => handleNavClick('community')}
              className="text-white/55 transition hover:text-white"
            >
              커뮤니티
            </button>
            <button
              type="button"
              onClick={() => handleNavClick('ranking')}
              className="text-white/55 transition hover:text-white"
            >
              랭킹
            </button>
            {isVerifiedAdmin && (
              <button
                type="button"
                onClick={() => handleNavClick('admin')}
                className="inline-flex items-center gap-1 text-[var(--bv-primary)] hover:underline"
              >
                <Shield className="h-3 w-3" /> Admin
              </button>
            )}
          </div>
        </div>
      </footer>

      {/* Floating Scroll-to-Top Button */}
      <ScrollToTopButton isMobileUi={isMobileUi} hidden={route === 'studio' || scrollLocked} />

      {/* Subtle Floating Bug Report Button */}
      {route !== 'studio' && (
        <motion.button
          type="button"
          whileHover={{ scale: 1.04 }}
          whileTap={{ scale: 0.95 }}
          transition={SPRING_SNAPPY}
          onClick={onOpenBugReport}
          aria-label="버그 제보 열기"
          className={cn(
            'fixed inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-[#11151E]/90 px-3 py-1.5 text-[11px] font-medium text-white/70 shadow-lg backdrop-blur-xl transition hover:border-white/25 hover:text-white',
            isMobileUi ? 'bottom-[4.6rem] right-3.5 z-30' : 'bottom-5 right-5 z-40'
          )}
        >
          <Bug className="h-3.5 w-3.5 text-white/60" />
          {!isMobileUi && <span>버그 제보</span>}
        </motion.button>
      )}

      {/* Mobile-ONLY Bottom Navigation Bar (NEVER rendered on Desktop PC) */}
      {isMobileUi && (
        <nav
          ref={mobileNavRef}
          aria-label="모바일 하단 메뉴"
          className="bv-glass fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-white/10 px-1.5 py-1.5 pb-[max(0.4rem,env(safe-area-inset-bottom))]"
        >
          <SlidingHighlight
            containerRef={mobileNavRef}
            activeKey={activeHub}
            insetX={6}
            insetY={2}
            className="rounded-xl border border-white/14 bg-white/12"
          />
          {PRIMARY_HUBS.map((hub) => {
            const Icon = hub.icon;
            const isActive = activeHub === hub.id;
            return (
              <button
                key={hub.id}
                type="button"
                data-slide-active={isActive ? 'true' : undefined}
                onClick={() => handleNavClick(hub.targetRoute)}
                className={cn(
                  'relative z-10 flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 text-[10px] font-bold transition-colors duration-200 active:opacity-80',
                  isActive ? 'text-white' : 'text-white/55'
                )}
              >
                <Icon className={cn('h-4 w-4', isActive && 'text-[var(--bv-primary)]')} />
                <span className="truncate">{hub.label}</span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}
