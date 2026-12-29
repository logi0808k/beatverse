import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  Award,
  Bookmark,
  Camera,
  Check,
  Globe,
  Headphones,
  Lock,
  LogIn,
  LogOut,
  Palette,
  Settings,
  Sparkles,
  Trophy,
  User,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { useToast } from '../contexts/ToastContext';
import { DIFFICULTY_META } from '../data/keyLayouts';
import { ACHIEVEMENTS } from '../lib/achievements';
import { sharedAudioEngine } from '../lib/audioSynth';
import { loadLocalRecords } from '../lib/localStore';
import { SPRING_CHEWY, SPRING_SNAPPY } from '../lib/motion';
import { SKIN_CATEGORIES, SKINS } from '../lib/skins';
import { fetchCreatorProfile } from '../services/repository';
import { cn, formatNumber } from '../lib/utils';
import type { UserProfile } from '../types/database';
import type { AppRoute, Chart, DifficultyKey, PlayResult, SkinCategory } from '../types/game';
import { SkinPreview } from '../components/profile/SkinPreview';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DifficultyBadge } from '../components/ui/Badge';
import { ProgressBar } from '../components/ui/ProgressBar';

export function ProfilePage({
  charts,
  favoriteIds,
  recentRecords,
  viewingCreatorId,
  onClearCreatorView,
  onSelectChart,
  onNavigate,
}: {
  charts: Chart[];
  favoriteIds: string[];
  recentRecords?: PlayResult[];
  viewingCreatorId?: string | null;
  onClearCreatorView?: () => void;
  onSelectChart: (c: Chart) => void;
  onNavigate?: (r: AppRoute) => void;
}) {
  const {
    profile: ownProfile,
    user,
    unlockedSkins,
    unlockedAchievements,
    signOut,
    updateUsernameBio,
    checkUsernameAvailable,
    uploadAvatar,
    setAuthModalOpen,
  } = useAuth();
  const { settings, updateSettings, persistToRemote } = useSettings();
  const { pushToast } = useToast();

  const workspaceRef = useRef<HTMLDivElement | null>(null);

  const isViewingOther = Boolean(viewingCreatorId && viewingCreatorId !== user?.id);
  const [creatorProfile, setCreatorProfile] = useState<UserProfile | null>(null);
  const [loadingCreator, setLoadingCreator] = useState(false);

  useEffect(() => {
    if (!isViewingOther || !viewingCreatorId) {
      setCreatorProfile(null);
      return;
    }
    setLoadingCreator(true);
    fetchCreatorProfile(viewingCreatorId).then((p) => {
      setCreatorProfile(p);
      setLoadingCreator(false);
    });
  }, [isViewingOther, viewingCreatorId]);

  const profile = isViewingOther ? creatorProfile ?? ownProfile : ownProfile;

  const [tab, setTab] = useState<'skins' | 'achievements' | 'created' | 'favorites'>(
    isViewingOther ? 'created' : 'skins'
  );
  const [skinCategory, setSkinCategory] = useState<SkinCategory>('note');
  const [previewSkinId, setPreviewSkinId] = useState<string>(settings.equippedSkins.note);
  const [editing, setEditing] = useState(false);
  const [nextName, setNextName] = useState(ownProfile.username);
  const [nextBio, setNextBio] = useState(ownProfile.bio ?? '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [editNameTaken, setEditNameTaken] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  useEffect(() => {
    if (!editing || !user) {
      setEditNameTaken(null);
      return;
    }
    const trimmed = nextName.trim();
    if (!trimmed || trimmed.toLowerCase() === ownProfile.username.trim().toLowerCase()) {
      setEditNameTaken(null);
      return;
    }
    if (trimmed.length < 2 || trimmed.length > 24) {
      setEditNameTaken('닉네임은 2자 이상 24자 이하로 입력해 주세요.');
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await checkUsernameAvailable(trimmed, user.id);
        if (!cancelled) {
          setEditNameTaken(
            res.available ? null : res.reason || '이미 사용 중인 닉네임입니다.'
          );
        }
      } catch {
        if (!cancelled) setEditNameTaken(null);
      }
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [checkUsernameAvailable, editing, nextName, ownProfile.username, user]);

  useEffect(() => {
    if (isViewingOther) setTab('created');
  }, [isViewingOther]);

  const unlockedSkinSet = new Set(unlockedSkins);
  const unlockedAchSet = new Set(unlockedAchievements);

  const createdCharts = useMemo(() => {
    if (isViewingOther && viewingCreatorId) {
      return charts.filter((c) => c.creatorId === viewingCreatorId);
    }
    return charts.filter((c) =>
      user ? c.creatorId === user.id : !c.isBuiltin && c.creatorId === 'local-guest'
    );
  }, [charts, isViewingOther, user, viewingCreatorId]);

  const favoriteCharts = charts.filter((c) => favoriteIds.includes(c.id));

  const difficultyStats = useMemo(() => {
    const records = recentRecords && recentRecords.length > 0 ? recentRecords : loadLocalRecords();
    return (['easy', 'normal', 'hard', 'expert'] as DifficultyKey[]).map((d) => {
      const list = records.filter((r) => r.difficulty === d);
      const clears = list.filter((r) => r.cleared).length;
      const best = list.reduce((m, r) => Math.max(m, r.score), 0);
      const avg =
        list.length > 0 ? list.reduce((s, r) => s + r.accuracy, 0) / list.length : 0;
      return { difficulty: d, plays: list.length, clears, best, avg };
    });
  }, [recentRecords]);

  const equipSkin = async (skinId: string) => {
    const skin = SKINS.find((s) => s.id === skinId);
    if (!skin) return;
    if (!unlockedSkinSet.has(skinId) && ownProfile.level < skin.unlockLevel) {
      pushToast('warning', '잠긴 스킨입니다', `${skin.unlockHint}`);
      return;
    }
    const nextEquipped = { ...settings.equippedSkins, [skinCategory]: skinId };
    updateSettings({ equippedSkins: nextEquipped });
    if (user) {
      await persistToRemote(user.id, { ...settings, equippedSkins: nextEquipped }).catch(() => {});
    }
    pushToast(
      'success',
      '스킨이 적용되었습니다',
      `${skin.name} → ${SKIN_CATEGORIES.find((c) => c.id === skinCategory)?.label}`
    );
  };

  const handleSaveProfile = async (e?: FormEvent) => {
    e?.preventDefault();
    setProfileError(null);
    const trimmedName = nextName.trim();
    if (trimmedName.length < 2 || trimmedName.length > 24) {
      setProfileError('닉네임은 2자 이상 24자 이하로 입력해 주세요.');
      return;
    }
    if (nextBio.trim().length > 240) {
      setProfileError('자기소개는 240자 이하로 입력해 주세요.');
      return;
    }
    setSavingProfile(true);
    try {
      await updateUsernameBio(trimmedName, nextBio);
      setEditing(false);
      pushToast('success', '프로필이 저장되었습니다');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '프로필 저장 중 오류가 발생했습니다.';
      setProfileError(msg);
      pushToast('error', '프로필 변경 실패', msg);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAvatarChange = async (file: File | null) => {
    if (!file) return;
    setUploadingAvatar(true);
    try {
      await uploadAvatar(file);
      pushToast('success', '프로필 이미지가 업데이트되었습니다');
    } catch (err) {
      pushToast('error', '이미지 업로드 실패', err instanceof Error ? err.message : undefined);
    } finally {
      setUploadingAvatar(false);
    }
  };

  const openWorkspaceTab = (target: typeof tab) => {
    sharedAudioEngine.playUiNavSfx();
    setTab(target);
    workspaceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (isViewingOther && loadingCreator) {
    return (
      <Card className="p-12 text-center text-sm text-white/65">
        제작자 프로필을 불러오는 중...
      </Card>
    );
  }

  return (
    <div className="mx-auto max-w-[1140px] space-y-8">
      {isViewingOther && onClearCreatorView && (
        <Button
          variant="ghost"
          size="sm"
          icon={<ArrowLeft className="h-4 w-4" />}
          onClick={onClearCreatorView}
        >
          내 계정 허브로 돌아가기
        </Button>
      )}

      {/* ===================================================================== */}
      {/* RHYTHM PLUS V2 ACCOUNT HERO + 2x3 TACTILE GLASS BENTO LAUNCHPAD       */}
      {/* ===================================================================== */}
      <div className="mx-auto max-w-[820px] space-y-6">
        {/* Centered Player Identity Header */}
        <div className="bv-glass rounded-3xl p-6 sm:p-7">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4 sm:gap-5">
              <div className="relative shrink-0">
                {profile.avatarUrl ? (
                  <img
                    src={profile.avatarUrl}
                    alt={profile.username}
                    className="h-18 w-18 rounded-full border-2 border-white/25 object-cover shadow-[var(--bv-glow-primary)] sm:h-20 sm:w-20"
                  />
                ) : (
                  <div className="bv-gradient-bg flex h-18 w-18 items-center justify-center rounded-full text-2xl font-black text-[#050912] shadow-[var(--bv-glow-primary)] sm:h-20 sm:w-20">
                    {profile.username.slice(0, 2).toUpperCase()}
                  </div>
                )}

                {!isViewingOther && user && (
                  <label
                    title="프로필 이미지 변경 (2MB 이하)"
                    className="absolute -bottom-1 -right-1 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-white/25 bg-[#0F172A] text-white shadow-lg transition hover:bg-[var(--bv-primary)] hover:text-[#050912]"
                  >
                    <Camera className={cn('h-3.5 w-3.5', uploadingAvatar && 'animate-pulse')} />
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      className="hidden"
                      disabled={uploadingAvatar}
                      onChange={(e) => {
                        const file = e.target.files?.[0] ?? null;
                        e.target.value = '';
                        handleAvatarChange(file);
                      }}
                    />
                  </label>
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-baseline gap-2">
                  <h1 className="truncate text-2xl font-black tracking-tight text-white">
                    {profile.username}
                  </h1>
                  {user?.email && !isViewingOther && (
                    <span className="truncate text-xs text-white/45">({user.email})</span>
                  )}
                </div>

                <div className="flex items-center gap-3 bv-tabular">
                  <span className="font-display text-sm font-black text-[var(--bv-gold)]">
                    Lv.{profile.level}
                  </span>
                  <div className="w-40 max-w-full sm:w-52">
                    <ProgressBar
                      value={profile.currentXp}
                      max={profile.xpToNextLevel}
                      heightClass="h-2"
                    />
                  </div>
                  <span className="hidden font-display text-[11px] text-white/60 sm:inline">
                    {formatNumber(profile.currentXp)} / {formatNumber(profile.xpToNextLevel)} XP
                  </span>
                </div>

                {profile.bio && (
                  <p className="line-clamp-2 text-xs text-white/65">{profile.bio}</p>
                )}
              </div>
            </div>

            {!isViewingOther && (
              <div className="flex shrink-0 items-center gap-2">
                {user ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<User className="h-3.5 w-3.5" />}
                    onClick={() => {
                      setNextName(profile.username);
                      setNextBio(profile.bio ?? '');
                      setProfileError(null);
                      setEditing((v) => !v);
                    }}
                    className="rounded-full px-4"
                  >
                    {editing ? '편집 닫기' : '프로필 편집'}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    icon={<LogIn className="h-3.5 w-3.5" />}
                    onClick={() => setAuthModalOpen(true)}
                    className="rounded-full px-4"
                  >
                    계정 로그인
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* Inline Profile Edit Form */}
          {!isViewingOther && editing && (
            <form
              onSubmit={handleSaveProfile}
              className="mt-5 space-y-3 border-t border-white/10 pt-4"
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-white/70">닉네임 (2~24자)</span>
                  <input
                    value={nextName}
                    onChange={(e) => {
                      setNextName(e.target.value);
                      if (profileError) setProfileError(null);
                    }}
                    minLength={2}
                    maxLength={24}
                    required
                    disabled={savingProfile}
                    className={cn(
                      'w-full rounded-xl border bg-black/45 px-3 py-2 text-sm text-white outline-none',
                      editNameTaken
                        ? 'border-[#FB7185] focus:border-[#FB7185]'
                        : 'border-white/15 focus:border-[var(--bv-primary)]'
                    )}
                  />
                  {editNameTaken && <p className="text-[11px] text-[#FDA4AF]">{editNameTaken}</p>}
                </label>

                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-white/70">자기소개 (최대 240자)</span>
                  <input
                    value={nextBio}
                    onChange={(e) => setNextBio(e.target.value)}
                    maxLength={240}
                    disabled={savingProfile}
                    placeholder="선호하는 장르나 키 모드를 소개해 보세요"
                    className="w-full rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-sm text-white outline-none focus:border-[var(--bv-primary)]"
                  />
                </label>
              </div>

              {profileError && (
                <p className="rounded-xl border border-[#FB7185]/40 bg-[#FB7185]/10 px-3 py-2 text-xs text-[#FDA4AF]">
                  {profileError}
                </p>
              )}

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={savingProfile}
                  onClick={() => {
                    setProfileError(null);
                    setEditing(false);
                  }}
                >
                  취소
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  loading={savingProfile}
                  disabled={Boolean(editNameTaken)}
                >
                  변경사항 저장
                </Button>
              </div>
            </form>
          )}
        </div>

        {/* 2x3 Tactile Glass Bento Launchpad Grid (Own Account Hub) */}
        {!isViewingOther && (
          <div className="grid gap-3.5 sm:grid-cols-2">
            {[
              {
                id: 'settings',
                title: '설정',
                sub: `노트 속도 x${settings.noteSpeed.toFixed(1)} · 키보드 & 오디오 보정`,
                icon: Settings,
                color: '#38BDF8',
                onClick: () => {
                  sharedAudioEngine.playUiNavSfx();
                  onNavigate?.('settings');
                },
              },
              {
                id: 'skins',
                title: '스킨',
                sub: `보유 스킨 ${unlockedSkins.length}/${SKINS.length} · 노트 & 판정선 테마`,
                icon: Palette,
                color: '#C084FC',
                onClick: () => openWorkspaceTab('skins'),
              },
              {
                id: 'results',
                title: '내 게임 결과 & 레이더',
                sub: `플레이 ${profile.totalPlays}회 · 최고 ${formatNumber(profile.bestScore)} · 정확도 ${profile.averageAccuracy.toFixed(1)}%`,
                icon: Headphones,
                color: '#34D399',
                onClick: () => {
                  sharedAudioEngine.playUiNavSfx();
                  if (onNavigate) onNavigate('collection');
                },
              },
              {
                id: 'achievements',
                title: '내 업적',
                sub: `달성 ${unlockedAchievements.length}/${ACHIEVEMENTS.length} · 총 ${formatNumber(profile.totalXp)} XP`,
                icon: Trophy,
                color: '#FBBF24',
                onClick: () => openWorkspaceTab('achievements'),
              },
              {
                id: 'community',
                title: '내 제작 맵 & 커뮤니티',
                sub: `제작 채보 ${createdCharts.length}개 · 즐겨찾기 ${favoriteCharts.length}개`,
                icon: Globe,
                color: '#60A5FA',
                onClick: () => {
                  if (createdCharts.length > 0) openWorkspaceTab('created');
                  else if (onNavigate) {
                    sharedAudioEngine.playUiNavSfx();
                    onNavigate('community');
                  } else {
                    openWorkspaceTab('created');
                  }
                },
              },
              {
                id: 'auth',
                title: user ? '로그아웃' : '계정 로그인 / 동기화',
                sub: user
                  ? '현재 클라우드 계정에서 안전하게 로그아웃'
                  : '클라우드에 레벨·스킨·기록을 영구 보관하세요',
                icon: user ? LogOut : LogIn,
                color: user ? '#FB7185' : '#38BDF8',
                onClick: () => {
                  sharedAudioEngine.playClickSfx(false);
                  if (user) signOut();
                  else setAuthModalOpen(true);
                },
              },
            ].map((tile) => {
              const Icon = tile.icon;
              return (
                <motion.button
                  key={tile.id}
                  type="button"
                  whileHover={{ y: -3, scale: 1.012 }}
                  whileTap={{ scale: 0.975 }}
                  transition={SPRING_CHEWY}
                  onClick={tile.onClick}
                  className="bv-panel bv-spotlight group flex min-h-[108px] flex-col justify-between rounded-2xl p-5 text-left"
                >
                  <div
                    className="flex h-9 w-9 items-center justify-center rounded-xl transition-transform group-hover:scale-110"
                    style={{ backgroundColor: `${tile.color}1E`, color: tile.color }}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="mt-3">
                    <div className="text-base font-extrabold text-white">{tile.title}</div>
                    <div className="mt-0.5 truncate text-xs text-white/55">{tile.sub}</div>
                  </div>
                </motion.button>
              );
            })}
          </div>
        )}
      </div>

      {/* ===================================================================== */}
      {/* SUMMARY STATS & DIFFICULTY BREAKDOWN                                  */}
      {/* ===================================================================== */}
      <Card className="p-5 sm:p-6">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 bv-tabular">
          {[
            { label: '총 플레이', value: profile.totalPlays },
            { label: '총 클리어', value: profile.totalClears },
            { label: '최고 점수', value: formatNumber(profile.bestScore) },
            { label: '평균 정확도', value: `${profile.averageAccuracy.toFixed(1)}%` },
            { label: '최고 콤보', value: formatNumber(profile.maxComboEver) },
            {
              label: isViewingOther ? '제작 맵' : '보유 스킨',
              value: isViewingOther
                ? createdCharts.length
                : `${unlockedSkins.length}/${SKINS.length}`,
            },
          ].map((s) => (
            <div key={s.label} className="rounded-2xl bg-black/30 p-3.5 text-center">
              <div className="text-[11px] text-white/50">{s.label}</div>
              <div className="mt-1 font-display text-lg font-extrabold text-white">{s.value}</div>
            </div>
          ))}
        </div>

        {!isViewingOther && (
          <div className="mt-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4 bv-tabular">
            {difficultyStats.map((ds) => {
              const meta = DIFFICULTY_META[ds.difficulty];
              return (
                <div
                  key={ds.difficulty}
                  className="rounded-2xl border border-white/[0.07] bg-black/25 p-3 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold" style={{ color: meta.color }}>
                      {meta.label}
                    </span>
                    <span className="text-[10px] text-white/50">
                      {ds.clears}/{ds.plays} 클리어
                    </span>
                  </div>
                  <div className="mt-1.5 font-display text-sm font-bold text-white">
                    {formatNumber(ds.best)}
                  </div>
                  <div className="text-[10px] text-white/55">
                    평균 정확도 {ds.avg.toFixed(1)}%
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* ===================================================================== */}
      {/* CUSTOMIZATION & CONTENT WORKSPACE (Skins · Achievements · Maps)       */}
      {/* ===================================================================== */}
      <div ref={workspaceRef} className="space-y-5 scroll-mt-24">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-full border border-white/12 bg-[#0B101D]/80 p-1">
          {(isViewingOther
            ? [{ id: 'created', label: `제작한 맵 (${createdCharts.length})`, icon: Sparkles }]
            : [
                { id: 'skins', label: '스킨 커스터마이징', icon: Palette },
                {
                  id: 'achievements',
                  label: `업적 (${unlockedAchievements.length}/${ACHIEVEMENTS.length})`,
                  icon: Award,
                },
                { id: 'created', label: `제작한 맵 (${createdCharts.length})`, icon: Sparkles },
                { id: 'favorites', label: `즐겨찾기 (${favoriteCharts.length})`, icon: Bookmark },
              ]
          ).map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  sharedAudioEngine.playClickSfx(false);
                  setTab(t.id as typeof tab);
                }}
                className={cn(
                  'relative inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold transition',
                  active ? 'text-[#050912]' : 'text-white/65 hover:text-white'
                )}
              >
                {active && (
                  <motion.span
                    layoutId="profile-workspace-tab-pill"
                    transition={SPRING_CHEWY}
                    className="bv-gradient-bg absolute inset-0 rounded-full shadow"
                  />
                )}
                <Icon className="relative z-10 h-3.5 w-3.5" />
                <span className="relative z-10">{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab: Skins */}
        {!isViewingOther && tab === 'skins' && (
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="space-y-4 lg:col-span-2">
              <div className="flex flex-wrap gap-1.5">
                {SKIN_CATEGORIES.map((cat) => (
                  <motion.button
                    key={cat.id}
                    type="button"
                    whileTap={{ scale: 0.95 }}
                    transition={SPRING_SNAPPY}
                    onClick={() => {
                      setSkinCategory(cat.id);
                      setPreviewSkinId(settings.equippedSkins[cat.id]);
                    }}
                    className={cn(
                      'rounded-full border px-3.5 py-1.5 text-xs font-bold transition',
                      skinCategory === cat.id
                        ? 'border-[var(--bv-primary)] bg-[var(--bv-primary)]/18 text-[var(--bv-primary)]'
                        : 'border-white/10 bg-white/[0.04] text-white/65 hover:text-white'
                    )}
                  >
                    {cat.label}
                  </motion.button>
                ))}
              </div>

              <div className="grid gap-3.5 sm:grid-cols-2">
                {SKINS.map((skin) => {
                  const unlocked =
                    unlockedSkinSet.has(skin.id) || ownProfile.level >= skin.unlockLevel;
                  const equipped = settings.equippedSkins[skinCategory] === skin.id;
                  return (
                    <Card
                      key={skin.id}
                      hoverable
                      onClick={() => setPreviewSkinId(skin.id)}
                      className={cn(
                        'space-y-3 p-4',
                        previewSkinId === skin.id && 'border-[var(--bv-primary)]/60'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="text-sm font-bold text-white">{skin.name}</h3>
                            <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase text-white/60">
                              {skin.rarity}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-white/60">{skin.description}</p>
                        </div>
                        {!unlocked && <Lock className="h-4 w-4 shrink-0 text-[#FBBF24]" />}
                      </div>

                      <div className="flex items-center gap-1.5">
                        {[
                          skin.colors.notePrimary,
                          skin.colors.noteSecondary,
                          skin.colors.noteAccent,
                          skin.colors.judgeLine,
                        ].map((hex, i) => (
                          <span
                            key={i}
                            className="h-4 w-4 rounded-full border border-white/25"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                        <span className="ml-auto text-[10px] text-white/50">
                          {unlocked ? '해금 완료' : skin.unlockHint}
                        </span>
                      </div>

                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant={equipped ? 'secondary' : unlocked ? 'primary' : 'outline'}
                          className="flex-1"
                          disabled={!unlocked && equipped}
                          icon={
                            equipped ? (
                              <Check className="h-3.5 w-3.5 text-[#34D399]" />
                            ) : !unlocked ? (
                              <Lock className="h-3.5 w-3.5" />
                            ) : undefined
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            equipSkin(skin.id);
                          }}
                        >
                          {equipped
                            ? '적용 중'
                            : unlocked
                              ? '적용하기'
                              : `잠김 (Lv.${skin.unlockLevel})`}
                        </Button>
                      </div>
                    </Card>
                  );
                })}
              </div>
            </div>

            <Card className="h-fit space-y-4 p-5 lg:sticky lg:top-24">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-white">실시간 스킨 미리보기</h2>
                <span className="text-xs font-bold text-[var(--bv-primary)]">
                  {SKINS.find((s) => s.id === previewSkinId)?.name}
                </span>
              </div>
              <SkinPreview skinId={previewSkinId} height={220} />
              <p className="text-xs leading-relaxed text-white/60">
                잠긴 스킨도 미리보기로 디자인을 확인할 수 있으며, 레벨을 올려 해금하면 즉시 적용할 수 있습니다.
              </p>
            </Card>
          </div>
        )}

        {/* Tab: Achievements */}
        {!isViewingOther && tab === 'achievements' && (
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {ACHIEVEMENTS.map((ach) => {
              const done = unlockedAchSet.has(ach.id);
              return (
                <Card
                  key={ach.id}
                  className={cn(
                    'flex items-start gap-3.5 p-4',
                    done ? 'border-[#34D399]/45' : 'opacity-75'
                  )}
                >
                  <div
                    className={cn(
                      'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl',
                      done ? 'bg-[#34D399]/20 text-[#34D399]' : 'bg-white/[0.06] text-white/40'
                    )}
                  >
                    <Trophy className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-white">{ach.title}</h3>
                      <span className="font-display text-[11px] font-bold text-[var(--bv-primary)]">
                        +{ach.xpReward} XP
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-white/65">{ach.description}</p>
                    <div className="mt-2 text-[10px] font-semibold">
                      {done ? (
                        <span className="text-[#34D399]">✓ 달성 완료</span>
                      ) : (
                        <span className="text-white/45">진행 중</span>
                      )}
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}

        {/* Tab: Created */}
        {tab === 'created' && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {createdCharts.length === 0 ? (
              <Card className="col-span-full p-10 text-center text-sm text-white/60">
                아직 제작한 맵이 없습니다. 내 스튜디오에서 첫 맵을 만들어 보세요!
              </Card>
            ) : (
              createdCharts.map((c) => (
                <Card key={c.id} hoverable onClick={() => onSelectChart(c)} className="space-y-2 p-4">
                  <DifficultyBadge difficulty={c.difficulty} rating={c.levelRating} />
                  <h3 className="text-base font-bold text-white">{c.title}</h3>
                  <p className="text-xs text-white/60 bv-tabular">
                    {c.keyCount}K · {c.bpm} BPM · 노트 {c.noteCount}개
                  </p>
                </Card>
              ))
            )}
          </div>
        )}

        {/* Tab: Favorites */}
        {!isViewingOther && tab === 'favorites' && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {favoriteCharts.length === 0 ? (
              <Card className="col-span-full p-10 text-center text-sm text-white/60">
                아직 즐겨찾기한 맵이 없습니다.
              </Card>
            ) : (
              favoriteCharts.map((c) => (
                <Card key={c.id} hoverable onClick={() => onSelectChart(c)} className="space-y-2 p-4">
                  <DifficultyBadge difficulty={c.difficulty} rating={c.levelRating} />
                  <h3 className="text-base font-bold text-white">{c.title}</h3>
                  <p className="text-xs text-white/60">
                    {c.keyCount}K · {c.song?.artist || c.creatorName}
                  </p>
                </Card>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
