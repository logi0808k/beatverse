import { useEffect, useState, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  Ban,
  Bot,
  Bug,
  Compass,
  Disc3,
  Globe,
  Headphones,
  Home,
  LogIn,
  Menu,
  Radar,
  Search,
  Settings,
  Shield,
  Sliders,
  Swords,
  Target,
  Trophy,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { sharedAudioEngine } from '../../lib/audioSynth';
import { getTierByLp } from '../../lib/pvpLadder';
import { acknowledgeOwnWarningApi, fetchOwnModerationNotice } from '../../services/apiClient';
import { APP_BETA_VERSION, type UserWarningItem } from '../../types/beta';
import { cn } from '../../lib/utils';
import type { AppRoute } from '../../types/game';
import { Button } from '../ui/Button';

const NAV_ITEMS: { id: AppRoute; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'play', label: 'Play', icon: Disc3 },
  { id: 'pvp', label: 'PvP', icon: Swords },
  { id: 'mission', label: 'Mission', icon: Target },
  { id: 'studio', label: 'Studio', icon: Sliders },
  { id: 'community', label: 'Community', icon: Globe },
  { id: 'collection', label: 'Collection', icon: Headphones },
  { id: 'ranking', label: 'Ranking', icon: Trophy },
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function AppShell({
  route,
  ladderLp = 1050,
  pvpQueued = false,
  pvpQueueElapsedSec = 0,
  onCancelQueue,
  onInstantAiMatch,
  onNavigate,
  onQuickSearch,
  onOpenBugReport,
  onOpenBetaNotice,
  children,
}: {
  route: AppRoute;
  ladderLp?: number;
  pvpQueued?: boolean;
  pvpQueueElapsedSec?: number;
  onCancelQueue?: () => void;
  onInstantAiMatch?: () => void;
  onNavigate: (r: AppRoute) => void;
  onQuickSearch?: () => void;
  onOpenBugReport: () => void;
  onOpenBetaNotice: () => void;
  children: ReactNode;
}) {
  const { profile, user, session, isConfigured, setAuthModalOpen } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [unreadWarnings, setUnreadWarnings] = useState<UserWarningItem[]>([]);
  const [banInfo, setBanInfo] = useState<{ isBanned: boolean; bannedUntil: string | null; banReason: string }>({
    isBanned: false,
    bannedUntil: null,
    banReason: '',
  });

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

  const activeBan = profile.isBanned || banInfo.isBanned;
  const activeBanReason = profile.banReason || banInfo.banReason;
  const activeBanUntil = profile.bannedUntil || banInfo.bannedUntil;
  const isVerifiedAdmin = Boolean(user && !profile.isLocalGuest && profile.isAdmin);
  const myTier = getTierByLp(ladderLp);

  const activeNav = route === 'song' ? 'play' : route;

  const handleNavClick = (target: AppRoute) => {
    sharedAudioEngine.playUiNavSfx();
    onNavigate(target);
  };

  return (
    <div className="flex min-h-screen flex-col">
      {/* Top Navigation */}
      <header className="bv-glass sticky top-0 z-40 border-b border-[var(--bv-border)]">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          {/* Logo */}
          <button
            type="button"
            onClick={() => handleNavClick('home')}
            className="flex shrink-0 items-center gap-2.5 focus:outline-none"
          >
            <div className="bv-gradient-bg flex h-9 w-9 items-center justify-center rounded-xl shadow-[var(--bv-glow-primary)]">
              <div className="flex h-5 items-end gap-[3px]">
                <span className="bv-eq-bar-1 h-4 w-[3px] rounded-full bg-white/90" />
                <span className="bv-eq-bar-2 h-5 w-[3px] rounded-full bg-white" />
                <span className="bv-eq-bar-3 h-3.5 w-[3px] rounded-full bg-white/85" />
              </div>
            </div>
            <div className="text-left leading-none">
              <div className="flex items-center gap-1.5">
                <span className="font-display text-base font-extrabold tracking-wider bv-gradient-text">
                  BEATVERSE
                </span>
                <span
                  title={`오픈 베타 (${APP_BETA_VERSION})`}
                  className="rounded-md border border-[#00D9FF]/45 bg-[#00D9FF]/15 px-1.5 py-0.5 font-display text-[9px] font-extrabold tracking-wider text-[#00D9FF]"
                >
                  BETA
                </span>
              </div>
              <div className="mt-0.5 text-[10px] font-medium tracking-widest text-[var(--bv-text-subtle)]">
                AI RHYTHM PLATFORM
              </div>
            </div>
          </button>

          {/* Desktop Navigation */}
          <nav className="hidden items-center gap-0.5 xl:flex" aria-label="주요 메뉴">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  className={cn(
                    'relative flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold transition-colors',
                    isActive
                      ? 'text-[var(--bv-text)]'
                      : 'text-[var(--bv-text-muted)] hover:bg-white/5 hover:text-[var(--bv-text)]'
                  )}
                >
                  {isActive && (
                    <motion.span
                      layoutId="nav-active-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 30 }}
                      className="absolute inset-0 rounded-xl border border-[var(--bv-border-strong)] bg-[var(--bv-primary-soft)]"
                    />
                  )}
                  <Icon className="relative z-10 h-3.5 w-3.5" />
                  <span className="relative z-10">{item.label}</span>
                </button>
              );
            })}
            {isVerifiedAdmin && (
              <button
                type="button"
                onClick={() => handleNavClick('admin')}
                className={cn(
                  'relative flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-bold transition-colors',
                  activeNav === 'admin'
                    ? 'text-[#00D9FF]'
                    : 'text-[#00D9FF]/85 hover:bg-[#00D9FF]/10 hover:text-[#00D9FF]'
                )}
              >
                {activeNav === 'admin' && (
                  <motion.span
                    layoutId="nav-active-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 30 }}
                    className="absolute inset-0 rounded-xl border border-[#00D9FF]/55 bg-[#00D9FF]/15"
                  />
                )}
                <Shield className="relative z-10 h-3.5 w-3.5" />
                <span className="relative z-10">Admin</span>
              </button>
            )}
          </nav>

          {/* Right User / Auth controls */}
          <div className="flex items-center gap-2">
            {onQuickSearch && route !== 'play' && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  sharedAudioEngine.playUiNavSfx();
                  onQuickSearch();
                }}
                icon={<Search className="h-3.5 w-3.5 text-[#00D9FF]" />}
                title="곡 검색 & 맞춤 추천 열기 (Ctrl+K)"
                className="border border-white/10"
              >
                <span className="hidden lg:inline">검색</span>
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={onOpenBugReport}
              icon={<Bug className="h-3.5 w-3.5 text-[#FFBE3B]" />}
              title="버그 제보하기"
              className="border border-white/10"
            >
              <span className="hidden md:inline">버그 제보</span>
            </Button>

            {!isConfigured && (
              <span
                title="Supabase 미연결: 로컬 체험 모드로 실행 중"
                className="hidden shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-[#FFBE3B]/35 bg-[#FFBE3B]/10 px-2.5 py-1 text-[10px] font-semibold text-[#FFBE3B] xl:inline-flex"
              >
                <Compass className="h-3 w-3 shrink-0" />
                로컬 체험
              </span>
            )}

            {user ? (
              <button
                type="button"
                onClick={() => onNavigate('profile')}
                className="flex items-center gap-2.5 rounded-xl border border-[var(--bv-border)] bg-[var(--bv-panel)] py-1.5 pl-2 pr-3 transition hover:border-[var(--bv-border-strong)]"
              >
                <div className="bv-gradient-bg flex h-7 w-7 items-center justify-center rounded-lg text-xs font-bold text-white">
                  {profile.username.slice(0, 1).toUpperCase()}
                </div>
                <div className="hidden text-left leading-tight sm:block">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--bv-text)]">
                    <span>{profile.username}</span>
                    {isVerifiedAdmin && (
                      <span className="rounded bg-[#00D9FF]/20 px-1 py-0.5 font-display text-[9px] font-extrabold tracking-wider text-[#00D9FF]">
                        ADMIN
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 font-display text-[10px] text-[var(--bv-secondary)]">
                    <span>Lv.{profile.level}</span>
                    <span
                      className="rounded px-1 py-0.2 text-[9px] font-black"
                      style={{
                        backgroundColor: `${myTier.tier.color}22`,
                        color: myTier.tier.color,
                      }}
                    >
                      {myTier.tier.shortLabel}
                    </span>
                  </div>
                </div>
              </button>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                icon={<LogIn className="h-3.5 w-3.5" />}
                onClick={() => setAuthModalOpen(true)}
              >
                <span className="hidden sm:inline">{isConfigured ? '로그인' : '계정 연결'}</span>
              </Button>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="rounded-xl p-2 text-[var(--bv-text-muted)] transition hover:bg-white/6 hover:text-[var(--bv-text)] xl:hidden"
              aria-label="메뉴 열기"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {/* Mobile / Tablet drawer nav */}
        {mobileMenuOpen && (
          <nav className="grid grid-cols-2 gap-1.5 border-t border-[var(--bv-border)] bg-[var(--bv-panel)] p-3 sm:grid-cols-5 xl:hidden">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    handleNavClick(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={cn(
                    'flex items-center gap-2 rounded-xl px-3 py-2.5 text-xs font-semibold transition',
                    isActive
                      ? 'border border-[var(--bv-border-strong)] bg-[var(--bv-primary-soft)] text-[var(--bv-text)]'
                      : 'text-[var(--bv-text-muted)] hover:bg-white/5'
                  )}
                >
                  <Icon className="h-4 w-4" />
                  <span>{item.label}</span>
                </button>
              );
            })}
            {isVerifiedAdmin && (
              <button
                type="button"
                onClick={() => {
                  onNavigate('admin');
                  setMobileMenuOpen(false);
                }}
                className={cn(
                  'flex items-center gap-2 rounded-xl px-3 py-2.5 text-xs font-bold transition',
                  activeNav === 'admin'
                    ? 'border border-[#00D9FF]/55 bg-[#00D9FF]/15 text-[#00D9FF]'
                    : 'text-[#00D9FF] hover:bg-[#00D9FF]/10'
                )}
              >
                <Shield className="h-4 w-4" />
                <span>Admin</span>
              </button>
            )}
          </nav>
        )}
      </header>

      {/* Global Live PvP Ladder Matchmaking Radar Bar (shown when queued outside PvP page) */}
      {pvpQueued && route !== 'pvp' && (
        <div className="mx-auto w-full max-w-7xl px-4 pt-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#00D9FF]/45 bg-[#00D9FF]/12 px-4 py-2.5 text-xs shadow-lg">
            <div className="flex items-center gap-2.5">
              <Radar className="h-4 w-4 animate-spin text-[#00D9FF]" />
              <span className="font-display font-black text-white">
                LADDER MATCH 탐색 중 · {String(Math.floor(pvpQueueElapsedSec / 60)).padStart(2, '0')}:
                {String(pvpQueueElapsedSec % 60).padStart(2, '0')}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {onInstantAiMatch && (
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Bot className="h-3.5 w-3.5 text-[#00D9FF]" />}
                  onClick={onInstantAiMatch}
                >
                  AI 라이벌 즉시 대전
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => handleNavClick('pvp')}>
                아레나로 이동
              </Button>
              {onCancelQueue && (
                <Button size="sm" variant="danger" onClick={onCancelQueue}>
                  취소
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Account Ban / Warning Notice Banners */}
      {(activeBan || unreadWarnings.length > 0) && (
        <div className="mx-auto w-full max-w-7xl space-y-2 px-4 pt-4 sm:px-6">
          {activeBan && (
            <div className="flex flex-wrap items-start gap-3 rounded-2xl border border-[#FF3B6B]/55 bg-[#FF1E56]/14 px-4 py-3 text-xs text-[#FF9BB4]">
              <Ban className="mt-0.5 h-4 w-4 shrink-0 text-[#FF3B6B]" />
              <div className="flex-1">
                <span className="font-bold text-white">계정 이용이 정지(밴)되었습니다.</span>{' '}
                <span>
                  사유: {activeBanReason || '운영 정책 위반'} · 해제:{' '}
                  {activeBanUntil
                    ? new Date(activeBanUntil).toLocaleString('ko-KR')
                    : '영구 정지'}
                </span>
                <p className="mt-0.5 text-[11px] text-white/70">
                  정지 기간 중에는 댓글 작성 및 커뮤니티 맵 게시가 제한됩니다.
                </p>
              </div>
            </div>
          )}

          {unreadWarnings.slice(0, 2).map((w) => (
            <div
              key={w.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#FFBE3B]/50 bg-[#FFBE3B]/12 px-4 py-3 text-xs text-[#FFE08A]"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FFBE3B]" />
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

      {/* Main Content */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 pb-24 sm:px-6 sm:py-8 md:pb-12">
        {children}
      </main>

      {/* Subtle Footer */}
      <footer className="border-t border-[var(--bv-border)] py-5 pb-24 text-center text-[11px] text-[var(--bv-text-subtle)] md:pb-6">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-6 sm:flex-row">
          <div className="flex items-center gap-2">
            <span className="font-display tracking-wider text-[var(--bv-text-muted)]">
              BEATVERSE
            </span>
            <span className="rounded bg-[#00D9FF]/12 px-1.5 py-0.5 font-display text-[9px] font-bold text-[#00D9FF]">
              OPEN BETA · {APP_BETA_VERSION}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 sm:pr-28">
            <button
              type="button"
              onClick={onOpenBetaNotice}
              className="text-[var(--bv-text-muted)] transition hover:text-[var(--bv-text)] hover:underline"
            >
              베타 안내
            </button>
            <button
              type="button"
              onClick={onOpenBugReport}
              className="text-[#FFBE3B] transition hover:underline"
            >
              버그 제보
            </button>
            {isVerifiedAdmin && (
              <button
                type="button"
                onClick={() => onNavigate('admin')}
                className="inline-flex items-center gap-1 text-[#00D9FF] transition hover:underline"
              >
                <Shield className="h-3 w-3" /> Admin
              </button>
            )}
          </div>
        </div>
      </footer>

      {/* Always-accessible Floating Bug Report Pill (lifted above mobile bottom nav) */}
      <button
        type="button"
        onClick={onOpenBugReport}
        aria-label="버그 제보 열기"
        className="bv-glass fixed bottom-20 right-4 z-40 inline-flex items-center gap-2 rounded-full border border-[var(--bv-warning)]/40 px-3 py-2 text-xs font-semibold text-[var(--bv-text)] shadow-xl transition hover:border-[var(--bv-warning)] md:bottom-5 md:right-5"
      >
        <Bug className="h-4 w-4 text-[var(--bv-warning)]" />
        <span className="hidden sm:inline">버그 제보</span>
      </button>

      {/* Mobile Bottom Navigation Bar (360px ~ 767px) */}
      <nav
        aria-label="모바일 하단 메뉴"
        className="bv-glass fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-[var(--bv-border)] px-1 py-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] md:hidden"
      >
        {(
          [
            { id: 'home' as AppRoute, label: '홈', icon: Home },
            { id: 'play' as AppRoute, label: '탐색·검색', icon: Search },
            { id: 'studio' as AppRoute, label: '스튜디오', icon: Sliders },
            { id: 'pvp' as AppRoute, label: '아레나', icon: Swords },
            { id: 'profile' as AppRoute, label: '프로필', icon: User },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const isActive = activeNav === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavClick(item.id)}
              className={cn(
                'flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 text-[10px] font-semibold transition',
                isActive ? 'text-[var(--bv-primary)]' : 'text-[var(--bv-text-muted)]'
              )}
            >
              <Icon className="h-4 w-4" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
