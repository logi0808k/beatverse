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
import { SPRING_CHEWY } from '../lib/motion';
import { buildFullEquippedSkins, getSkinById, SKIN_CATEGORIES, SKINS } from '../lib/skins';
import { fetchCreatorProfile } from '../services/repository';
import { cn, formatNumber } from '../lib/utils';
import type { UserProfile } from '../types/database';
import type { AppRoute, Chart, DifficultyKey, PlayResult, SkinCategory } from '../types/game';
import { SkinPreview } from '../components/profile/SkinPreview';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DifficultyBadge } from '../components/ui/Badge';
import { ProgressBar } from '../components/ui/ProgressBar';
import { SlidingHighlight } from '../components/ui/SlidingHighlight';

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
  const workspaceTabRef = useRef<HTMLDivElement | null>(null);
  const skinCatRef = useRef<HTMLDivElement | null>(null);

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
  const [skinCategory, setSkinCategory] = useState<SkinCategory>('laneBg');
  const [previewSkinId, setPreviewSkinId] = useState<string>(settings.equippedSkins.laneBg);
  const [previewMixMode, setPreviewMixMode] = useState(false);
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
    sharedAudioEngine.playClickSfx(false);
    const nextEquipped = { ...settings.equippedSkins, [skinCategory]: skinId };
    updateSettings({ equippedSkins: nextEquipped });
    if (user) {
      await persistToRemote(user.id, { ...settings, equippedSkins: nextEquipped }).catch(() => {});
    }
    pushToast(
      'success',
      '스킨 부위가 적용되었습니다',
      `${skin.name} → ${SKIN_CATEGORIES.find((c) => c.id === skinCategory)?.label}`
    );
  };

  const equipFullSkinSet = async (skinId: string) => {
    const skin = SKINS.find((s) => s.id === skinId);
    if (!skin) return;
    if (!unlockedSkinSet.has(skinId) && ownProfile.level < skin.unlockLevel) {
      pushToast('warning', '잠긴 스킨입니다', `${skin.unlockHint}`);
      return;
    }
    sharedAudioEngine.playUiNavSfx();
    const nextEquipped = buildFullEquippedSkins(skinId);
    updateSettings({ equippedSkins: nextEquipped });
    setPreviewSkinId(skinId);
    setPreviewMixMode(false);
    if (user) {
      await persistToRemote(user.id, { ...settings, equippedSkins: nextEquipped }).catch(() => {});
    }
    pushToast(
      'success',
      `${skin.name} 세트 전체 적용 완료`,
      '기어 프레임·노트·판정선·이펙트·UI 테마가 모두 반영되었습니다.'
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

        {/* 2x3 Clean Matte Bento Grid (Rhythm Plus V2 Account Hub Style) */}
        {!isViewingOther && (
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              {
                id: 'settings',
                title: '설정',
                icon: Settings,
                onClick: () => {
                  sharedAudioEngine.playUiNavSfx();
                  onNavigate?.('settings');
                },
              },
              {
                id: 'skins',
                title: '스킨',
                icon: Palette,
                onClick: () => openWorkspaceTab('skins'),
              },
              {
                id: 'results',
                title: '내 게임 결과',
                icon: Headphones,
                onClick: () => {
                  sharedAudioEngine.playUiNavSfx();
                  if (onNavigate) onNavigate('collection');
                },
              },
              {
                id: 'achievements',
                title: '내 업적',
                icon: Trophy,
                onClick: () => openWorkspaceTab('achievements'),
              },
              {
                id: 'community',
                title: '제작한 맵',
                icon: Globe,
                onClick: () => openWorkspaceTab('created'),
              },
              {
                id: 'auth',
                title: user ? '로그아웃' : '로그인',
                icon: user ? LogOut : LogIn,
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
                  whileHover={{ y: -2 }}
                  whileTap={{ scale: 0.98 }}
                  transition={SPRING_CHEWY}
                  onClick={tile.onClick}
                  className="bv-panel flex min-h-[104px] flex-col justify-between rounded-2xl p-5 text-left transition hover:border-white/20 hover:bg-white/[0.06]"
                >
                  <Icon className="h-5 w-5 text-white/75" />
                  <div className="mt-3 text-sm font-bold text-white">{tile.title}</div>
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
        <div
          ref={workspaceTabRef}
          className="relative inline-flex flex-wrap items-center gap-1 rounded-full border border-white/12 bg-[#0B101D]/80 p-1"
        >
          <SlidingHighlight
            containerRef={workspaceTabRef}
            activeKey={`${isViewingOther ? 'other' : 'own'}:${tab}`}
            className="rounded-full border border-white/22 bg-white/[0.1] shadow-[0_6px_16px_rgba(0,0,0,0.3)]"
          />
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
                data-slide-active={active ? 'true' : undefined}
                onClick={() => {
                  sharedAudioEngine.playClickSfx(false);
                  setTab(t.id as typeof tab);
                }}
                className={cn(
                  'relative z-10 inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition-colors duration-150',
                  active ? 'text-white' : 'text-white/60 hover:text-white'
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab: Skins */}
        {!isViewingOther && tab === 'skins' && (() => {
          const previewSkin = getSkinById(previewSkinId);
          const previewUnlocked =
            unlockedSkinSet.has(previewSkin.id) || ownProfile.level >= previewSkin.unlockLevel;
          const isPreviewFullSetActive = SKIN_CATEGORIES.every(
            (cat) => settings.equippedSkins[cat.id] === previewSkin.id
          );
          const activeCategoryLabel =
            SKIN_CATEGORIES.find((c) => c.id === skinCategory)?.label ?? '기어 프레임';

          const rarityStyle = (rarity: string) => {
            if (rarity === 'legendary') return 'border-[#F59E0B]/45 bg-[#F59E0B]/15 text-[#FDE68A]';
            if (rarity === 'epic') return 'border-[#A78BFA]/45 bg-[#A78BFA]/15 text-[#DDD6FE]';
            if (rarity === 'rare') return 'border-[#38BDF8]/40 bg-[#38BDF8]/15 text-[#BAE6FD]';
            return 'border-white/15 bg-white/[0.08] text-white/70';
          };

          return (
            <div className="grid gap-6 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-8">
                {/* Category Filter Strip (for optional part-by-part mix & match) */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    ref={skinCatRef}
                    className="relative inline-flex flex-wrap gap-1 rounded-full border border-white/10 bg-white/[0.03] p-1"
                  >
                    <SlidingHighlight
                      containerRef={skinCatRef}
                      activeKey={skinCategory}
                      className="rounded-full border border-[var(--bv-primary)]/50 bg-[var(--bv-primary)]/20"
                    />
                    {SKIN_CATEGORIES.map((cat) => {
                      const active = skinCategory === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          data-slide-active={active ? 'true' : undefined}
                          onClick={() => {
                            sharedAudioEngine.playClickSfx(false);
                            setSkinCategory(cat.id);
                            setPreviewSkinId(settings.equippedSkins[cat.id]);
                            setPreviewMixMode(false);
                          }}
                          className={cn(
                            'relative z-10 rounded-full px-3 py-1.5 text-xs font-bold transition-colors duration-150',
                            active
                              ? 'text-[var(--bv-primary)]'
                              : 'text-white/65 hover:text-white'
                          )}
                        >
                          {cat.label}
                        </button>
                      );
                    })}
                  </div>
                  {SKIN_CATEGORIES.some((cat) => settings.equippedSkins[cat.id] !== 'default') ? (
                    <button
                      type="button"
                      onClick={() => equipFullSkinSet('default')}
                      className="rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-[11px] font-semibold text-white/80 transition hover:border-white/30 hover:bg-white/[0.12] hover:text-white"
                    >
                      기본 스킨으로 복원
                    </button>
                  ) : (
                    <span className="text-[11px] text-white/50">
                      현재 기본 스킨 적용 중
                    </span>
                  )}
                </div>

                {/* Classic Default + 10 Arcade Gear Skin Cards */}
                <div className="grid gap-3.5 sm:grid-cols-2">
                  {SKINS.map((skin) => {
                    const unlocked =
                      unlockedSkinSet.has(skin.id) || ownProfile.level >= skin.unlockLevel;
                    const partEquipped = settings.equippedSkins[skinCategory] === skin.id;
                    const fullSetEquipped = SKIN_CATEGORIES.every(
                      (cat) => settings.equippedSkins[cat.id] === skin.id
                    );
                    const isSelected = !previewMixMode && previewSkinId === skin.id;

                    return (
                      <Card
                        key={skin.id}
                        hoverable
                        onClick={() => {
                          setPreviewSkinId(skin.id);
                          setPreviewMixMode(false);
                        }}
                        className={cn(
                          'flex gap-3.5 p-3.5 transition-colors',
                          isSelected && 'border-[var(--bv-primary)]/65 bg-white/[0.04]'
                        )}
                      >
                        {/* Crisp Static Vertical Gear Cabinet Thumbnail */}
                        <div className="relative shrink-0">
                          <SkinPreview
                            skinId={skin.id}
                            width={116}
                            height={154}
                            animated={false}
                            className="rounded-xl"
                          />
                          {!unlocked && (
                            <span className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-[#FBBF24]/45 bg-black/75 text-[#FBBF24] backdrop-blur-sm">
                              <Lock className="h-3 w-3" />
                            </span>
                          )}
                          {fullSetEquipped && (
                            <span className="absolute bottom-1.5 left-1.5 right-1.5 rounded-md bg-[#10B981]/90 py-0.5 text-center text-[9px] font-black tracking-wider text-[#04120D]">
                              SET ACTIVE
                            </span>
                          )}
                        </div>

                        {/* Skin Metadata & Quick Apply Controls */}
                        <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
                          <div>
                            <div className="flex items-center justify-between gap-1.5">
                              <h3 className="truncate text-sm font-bold text-white">{skin.name}</h3>
                              <span
                                className={cn(
                                  'shrink-0 rounded-md border px-1.5 py-0.5 font-display text-[9px] font-bold uppercase',
                                  rarityStyle(skin.rarity)
                                )}
                              >
                                {skin.rarity}
                              </span>
                            </div>
                            {skin.subtitle && (
                              <div className="mt-0.5 truncate font-display text-[10px] font-semibold tracking-wider text-white/45">
                                {skin.subtitle}
                              </div>
                            )}
                            <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-white/60">
                              {skin.description}
                            </p>
                          </div>

                          <div className="space-y-2">
                            <div className="flex items-center gap-1.5">
                              {[
                                skin.gear.frameAccent,
                                skin.gear.frameAccentAlt,
                                skin.colors.notePrimary,
                                skin.colors.judgeLine,
                              ].map((hex, i) => (
                                <span
                                  key={i}
                                  className="h-3.5 w-3.5 rounded-full border border-white/25"
                                  style={{ backgroundColor: hex }}
                                />
                              ))}
                              <span className="ml-auto text-[10px] font-semibold text-white/50">
                                {unlocked ? '해금됨' : `Lv.${skin.unlockLevel}`}
                              </span>
                            </div>

                            <div className="flex gap-1.5">
                              <Button
                                size="sm"
                                variant={
                                  fullSetEquipped ? 'secondary' : unlocked ? 'primary' : 'outline'
                                }
                                className="flex-1 px-2.5 text-[11px]"
                                disabled={!unlocked}
                                icon={
                                  fullSetEquipped ? (
                                    <Check className="h-3.5 w-3.5 text-[#34D399]" />
                                  ) : !unlocked ? (
                                    <Lock className="h-3 w-3" />
                                  ) : undefined
                                }
                                onClick={(e) => {
                                  e.stopPropagation();
                                  equipFullSkinSet(skin.id);
                                }}
                              >
                                {fullSetEquipped
                                  ? '세트 적용 중'
                                  : unlocked
                                    ? '세트 전체 적용'
                                    : `잠김 (Lv.${skin.unlockLevel})`}
                              </Button>

                              {unlocked && !fullSetEquipped && (
                                <button
                                  type="button"
                                  title={`${activeCategoryLabel} 부위만 적용`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    equipSkin(skin.id);
                                  }}
                                  className={cn(
                                    'shrink-0 rounded-xl border px-2.5 text-[11px] font-semibold transition',
                                    partEquipped
                                      ? 'border-[#34D399]/50 bg-[#34D399]/15 text-[#6EE7B7]'
                                      : 'border-white/15 bg-white/[0.05] text-white/75 hover:border-white/30 hover:text-white'
                                  )}
                                >
                                  {partEquipped ? '부위 ON' : '부위만'}
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </Card>
                    );
                  })}
                </div>
              </div>

              {/* Sticky Right Live Animated Gear Showcase */}
              <Card className="h-fit space-y-4 p-5 lg:col-span-4 lg:sticky lg:top-24">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-white">실시간 기어 미리보기</h2>
                    <div className="truncate text-xs font-semibold text-[var(--bv-primary)]">
                      {previewMixMode
                        ? '현재 장착 조합'
                        : `${previewSkin.name}${previewSkin.subtitle ? ` · ${previewSkin.subtitle}` : ''}`}
                    </div>
                  </div>
                  <div className="flex shrink-0 rounded-lg border border-white/10 bg-black/35 p-0.5 text-[10px] font-bold">
                    <button
                      type="button"
                      onClick={() => setPreviewMixMode(false)}
                      className={cn(
                        'rounded-md px-2 py-1 transition',
                        !previewMixMode ? 'bg-white text-[#080B12]' : 'text-white/60 hover:text-white'
                      )}
                    >
                      선택 스킨
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewMixMode(true)}
                      className={cn(
                        'rounded-md px-2 py-1 transition',
                        previewMixMode ? 'bg-white text-[#080B12]' : 'text-white/60 hover:text-white'
                      )}
                    >
                      내 조합
                    </button>
                  </div>
                </div>

                <div className="flex justify-center">
                  <SkinPreview
                    skinId={previewSkin.id}
                    mixSkins={previewMixMode ? settings.equippedSkins : undefined}
                    width={276}
                    height={352}
                    animated
                  />
                </div>

                {!previewMixMode && (
                  <div className="space-y-2.5">
                    <p className="text-xs leading-relaxed text-white/65">
                      {previewSkin.description}
                    </p>
                    <Button
                      size="sm"
                      variant={
                        isPreviewFullSetActive ? 'secondary' : previewUnlocked ? 'primary' : 'outline'
                      }
                      className="w-full"
                      disabled={!previewUnlocked}
                      icon={
                        isPreviewFullSetActive ? (
                          <Check className="h-3.5 w-3.5 text-[#34D399]" />
                        ) : !previewUnlocked ? (
                          <Lock className="h-3.5 w-3.5" />
                        ) : undefined
                      }
                      onClick={() => equipFullSkinSet(previewSkin.id)}
                    >
                      {isPreviewFullSetActive
                        ? '현재 전체 세트 적용 중'
                        : previewUnlocked
                          ? `${previewSkin.name} 세트 전체 적용`
                          : `레벨 ${previewSkin.unlockLevel} 달성 시 해금 (현재 Lv.${ownProfile.level})`}
                    </Button>
                  </div>
                )}

                {/* Current Equipped 6-Part Summary */}
                <div className="space-y-1.5 border-t border-white/10 pt-3">
                  <div className="text-[11px] font-bold text-white/60">현재 적용된 부위별 스킨</div>
                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    {SKIN_CATEGORIES.map((cat) => {
                      const s = getSkinById(settings.equippedSkins[cat.id]);
                      return (
                        <div
                          key={cat.id}
                          className="flex items-center justify-between gap-1.5 rounded-lg bg-black/30 px-2.5 py-1.5"
                        >
                          <span className="truncate text-white/50">{cat.label}</span>
                          <span className="truncate font-semibold text-white/90">{s.name}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </Card>
            </div>
          );
        })()}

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
