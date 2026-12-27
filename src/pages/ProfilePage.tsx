import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Award,
  Bookmark,
  Camera,
  Check,
  Lock,
  LogOut,
  Palette,
  Sparkles,
  Trophy,
  User,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { useToast } from '../contexts/ToastContext';
import { DIFFICULTY_META } from '../data/keyLayouts';
import { ACHIEVEMENTS } from '../lib/achievements';
import { loadLocalRecords } from '../lib/localStore';
import { SKIN_CATEGORIES, SKINS } from '../lib/skins';
import { fetchCreatorProfile } from '../services/repository';
import { formatNumber } from '../lib/utils';
import type { UserProfile } from '../types/database';
import type { Chart, DifficultyKey, PlayResult, SkinCategory } from '../types/game';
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
}: {
  charts: Chart[];
  favoriteIds: string[];
  recentRecords?: PlayResult[];
  viewingCreatorId?: string | null;
  onClearCreatorView?: () => void;
  onSelectChart: (c: Chart) => void;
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

  // Difficulty-by-difficulty record breakdown from cloud + local history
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

  if (isViewingOther && loadingCreator) {
    return (
      <Card className="p-12 text-center text-sm text-[var(--bv-text-muted)]">
        제작자 프로필을 불러오는 중...
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {isViewingOther && onClearCreatorView && (
        <Button
          variant="ghost"
          size="sm"
          icon={<ArrowLeft className="h-4 w-4" />}
          onClick={onClearCreatorView}
        >
          내 프로필로 돌아가기
        </Button>
      )}

      {/* Profile Banner */}
      <Card className="p-6 sm:p-8">
        <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-5">
            <div className="relative shrink-0">
              {profile.avatarUrl ? (
                <img
                  src={profile.avatarUrl}
                  alt={profile.username}
                  className="h-20 w-20 rounded-3xl border border-[var(--bv-border-strong)] object-cover shadow-[var(--bv-glow-primary)]"
                />
              ) : (
                <div className="bv-gradient-bg flex h-20 w-20 items-center justify-center rounded-3xl text-3xl font-black text-white shadow-[var(--bv-glow-primary)]">
                  {profile.username.slice(0, 1).toUpperCase()}
                </div>
              )}

              {!isViewingOther && user && (
                <label
                  title="프로필 이미지 변경 (2MB 이하)"
                  className="absolute -bottom-1.5 -right-1.5 flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-white/20 bg-[var(--bv-panel)] text-white shadow-lg transition hover:bg-[var(--bv-primary)]"
                >
                  <Camera className={`h-4 w-4 ${uploadingAvatar ? 'animate-pulse' : ''}`} />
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

            <div className="space-y-1.5">
              {!isViewingOther && editing ? (
                <form onSubmit={handleSaveProfile} className="w-full max-w-md space-y-2">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-[var(--bv-text-muted)]">
                      닉네임 (2~24자)
                    </label>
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
                      placeholder="닉네임 입력"
                      className={`w-full rounded-xl border bg-[var(--bv-bg-elevated)] px-3 py-1.5 text-sm text-[var(--bv-text)] outline-none ${
                        editNameTaken
                          ? 'border-[#FF4F7D] focus:border-[#FF4F7D]'
                          : 'border-[var(--bv-border)] focus:border-[var(--bv-primary)]'
                      }`}
                    />
                    {editNameTaken && (
                      <p className="text-[11px] text-[#FF88A8]">{editNameTaken}</p>
                    )}
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-[var(--bv-text-muted)]">
                      자기소개 (최대 240자)
                    </label>
                    <input
                      value={nextBio}
                      onChange={(e) => setNextBio(e.target.value)}
                      maxLength={240}
                      disabled={savingProfile}
                      placeholder="자기소개를 입력하세요"
                      className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] px-3 py-1.5 text-xs text-[var(--bv-text)] outline-none focus:border-[var(--bv-primary)]"
                    />
                  </div>
                  {profileError && (
                    <p className="rounded-lg border border-[#FF4F7D]/40 bg-[#FF4F7D]/10 px-2.5 py-1.5 text-xs text-[#FF88A8]">
                      {profileError}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <Button
                      type="submit"
                      size="sm"
                      loading={savingProfile}
                      disabled={Boolean(editNameTaken)}
                    >
                      저장
                    </Button>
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
                  </div>
                </form>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h1 className="text-2xl font-black text-[var(--bv-text)]">
                      {profile.username}
                    </h1>
                    <span className="rounded-full bg-[var(--bv-secondary-soft)] px-2.5 py-0.5 font-display text-xs font-bold text-[var(--bv-secondary)]">
                      Lv.{profile.level}
                    </span>
                  </div>
                  <p className="max-w-lg text-xs text-[var(--bv-text-muted)]">
                    {profile.bio || '자기소개가 없습니다.'}
                  </p>
                  <p className="text-[11px] text-[var(--bv-text-subtle)]">
                    가입일 {new Date(profile.createdAt).toLocaleDateString('ko-KR')} · 총 경험치{' '}
                    {formatNumber(profile.totalXp)} XP
                  </p>
                </>
              )}
            </div>
          </div>

          {!isViewingOther && (
            <div className="flex flex-wrap gap-2">
              {user ? (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<User className="h-3.5 w-3.5" />}
                    onClick={() => {
                      setNextName(profile.username);
                      setNextBio(profile.bio ?? '');
                      setProfileError(null);
                      setEditing(true);
                    }}
                  >
                    프로필 수정
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<LogOut className="h-3.5 w-3.5" />}
                    onClick={signOut}
                  >
                    로그아웃
                  </Button>
                </>
              ) : (
                <Button size="sm" onClick={() => setAuthModalOpen(true)}>
                  계정 로그인 / 연결
                </Button>
              )}
            </div>
          )}
        </div>

        {/* XP Bar */}
        <div className="mt-6 space-y-1.5">
          <div className="flex justify-between text-xs">
            <span className="font-semibold text-[var(--bv-text-muted)]">
              다음 레벨(Lv.{profile.level + 1})까지
            </span>
            <span className="font-display text-[var(--bv-text)]">
              {formatNumber(profile.currentXp)} / {formatNumber(profile.xpToNextLevel)} XP
            </span>
          </div>
          <ProgressBar value={profile.currentXp} max={profile.xpToNextLevel} heightClass="h-2.5" />
        </div>

        {/* Stats row */}
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: '총 플레이', value: profile.totalPlays },
            { label: '총 클리어', value: profile.totalClears },
            { label: '최고 점수', value: formatNumber(profile.bestScore) },
            { label: '평균 정확도', value: `${profile.averageAccuracy.toFixed(1)}%` },
            { label: '최고 콤보', value: formatNumber(profile.maxComboEver) },
            {
              label: isViewingOther ? '제작 맵' : '보유 스킨',
              value: isViewingOther ? createdCharts.length : `${unlockedSkins.length}/${SKINS.length}`,
            },
          ].map((s) => (
            <div key={s.label} className="rounded-2xl bg-[var(--bv-bg-elevated)] p-3.5 text-center">
              <div className="text-[11px] text-[var(--bv-text-subtle)]">{s.label}</div>
              <div className="mt-1 font-display text-lg font-extrabold text-[var(--bv-text)]">
                {s.value}
              </div>
            </div>
          ))}
        </div>

        {/* Difficulty-by-difficulty record breakdown (own profile) */}
        {!isViewingOther && (
          <div className="mt-5 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            {difficultyStats.map((ds) => {
              const meta = DIFFICULTY_META[ds.difficulty];
              return (
                <div
                  key={ds.difficulty}
                  className="rounded-2xl border border-white/6 bg-black/25 p-3 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold" style={{ color: meta.color }}>
                      {meta.label}
                    </span>
                    <span className="text-[10px] text-[var(--bv-text-subtle)]">
                      {ds.clears}/{ds.plays} 클리어
                    </span>
                  </div>
                  <div className="mt-1.5 font-display text-sm font-bold text-[var(--bv-text)]">
                    {formatNumber(ds.best)}
                  </div>
                  <div className="text-[10px] text-[var(--bv-text-muted)]">
                    평균 정확도 {ds.avg.toFixed(1)}%
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        {(isViewingOther
          ? [{ id: 'created', label: `제작한 맵 (${createdCharts.length})`, icon: Sparkles }]
          : [
              { id: 'skins', label: '스킨 커스터마이징', icon: Palette },
              { id: 'achievements', label: `업적 (${unlockedAchievements.length}/${ACHIEVEMENTS.length})`, icon: Award },
              { id: 'created', label: `제작한 맵 (${createdCharts.length})`, icon: Sparkles },
              { id: 'favorites', label: `즐겨찾기 (${favoriteCharts.length})`, icon: Bookmark },
            ]
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
                tab === t.id
                  ? 'border-[var(--bv-primary)] bg-[var(--bv-primary-soft)] text-[var(--bv-text)]'
                  : 'border-[var(--bv-border)] bg-[var(--bv-panel)] text-[var(--bv-text-muted)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Tab: Skins */}
      {!isViewingOther && tab === 'skins' && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <div className="flex flex-wrap gap-2">
              {SKIN_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setSkinCategory(cat.id);
                    setPreviewSkinId(settings.equippedSkins[cat.id]);
                  }}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                    skinCategory === cat.id
                      ? 'border-[var(--bv-secondary)] bg-[var(--bv-secondary-soft)] text-[var(--bv-secondary)]'
                      : 'border-[var(--bv-border)] bg-[var(--bv-panel)] text-[var(--bv-text-muted)]'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <div className="grid gap-3.5 sm:grid-cols-2">
              {SKINS.map((skin) => {
                const unlocked = unlockedSkinSet.has(skin.id) || ownProfile.level >= skin.unlockLevel;
                const equipped = settings.equippedSkins[skinCategory] === skin.id;
                return (
                  <Card
                    key={skin.id}
                    onClick={() => setPreviewSkinId(skin.id)}
                    className={`cursor-pointer space-y-3 p-4 transition ${
                      previewSkinId === skin.id ? 'border-[var(--bv-secondary)]' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-bold text-[var(--bv-text)]">{skin.name}</h3>
                          <span className="rounded bg-white/8 px-1.5 py-0.5 text-[10px] uppercase text-[var(--bv-text-subtle)]">
                            {skin.rarity}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-[var(--bv-text-muted)]">
                          {skin.description}
                        </p>
                      </div>
                      {!unlocked && <Lock className="h-4 w-4 shrink-0 text-[#FFBE3B]" />}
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
                          className="h-4 w-4 rounded-full border border-white/20"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                      <span className="ml-auto text-[10px] text-[var(--bv-text-subtle)]">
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
                            <Check className="h-3.5 w-3.5 text-[#2DE0A0]" />
                          ) : !unlocked ? (
                            <Lock className="h-3.5 w-3.5" />
                          ) : undefined
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          equipSkin(skin.id);
                        }}
                      >
                        {equipped ? '적용 중' : unlocked ? '적용하기' : `잠김 (Lv.${skin.unlockLevel})`}
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          </div>

          <Card className="h-fit space-y-4 p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[var(--bv-text)]">실시간 스킨 미리보기</h2>
              <span className="text-xs text-[var(--bv-secondary)]">
                {SKINS.find((s) => s.id === previewSkinId)?.name}
              </span>
            </div>
            <SkinPreview skinId={previewSkinId} height={220} />
            <p className="text-xs leading-relaxed text-[var(--bv-text-muted)]">
              잠긴 스킨도 미리보기로 디자인을 확인할 수 있으며, 해당 레벨 달성 시 실제 게임에
              적용할 수 있습니다.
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
                className={`flex items-start gap-3.5 p-4 ${done ? 'border-[#2DE0A0]/40' : 'opacity-75'}`}
              >
                <div
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                    done
                      ? 'bg-[#2DE0A0]/20 text-[#2DE0A0]'
                      : 'bg-white/6 text-[var(--bv-text-subtle)]'
                  }`}
                >
                  <Trophy className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-[var(--bv-text)]">{ach.title}</h3>
                    <span className="font-display text-[11px] font-bold text-[#00D9FF]">
                      +{ach.xpReward} XP
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[var(--bv-text-muted)]">{ach.description}</p>
                  <div className="mt-2 text-[10px] font-semibold">
                    {done ? (
                      <span className="text-[#2DE0A0]">✓ 달성 완료</span>
                    ) : (
                      <span className="text-[var(--bv-text-subtle)]">진행 중</span>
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
            <Card className="col-span-full p-10 text-center text-sm text-[var(--bv-text-muted)]">
              아직 제작한 맵이 없습니다. 스튜디오에서 첫 맵을 만들어 보세요!
            </Card>
          ) : (
            createdCharts.map((c) => (
              <Card key={c.id} hoverable onClick={() => onSelectChart(c)} className="space-y-2 p-4">
                <DifficultyBadge difficulty={c.difficulty} rating={c.levelRating} />
                <h3 className="text-base font-bold text-[var(--bv-text)]">{c.title}</h3>
                <p className="text-xs text-[var(--bv-text-muted)]">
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
            <Card className="col-span-full p-10 text-center text-sm text-[var(--bv-text-muted)]">
              아직 즐겨찾기한 맵이 없습니다.
            </Card>
          ) : (
            favoriteCharts.map((c) => (
              <Card key={c.id} hoverable onClick={() => onSelectChart(c)} className="space-y-2 p-4">
                <DifficultyBadge difficulty={c.difficulty} rating={c.levelRating} />
                <h3 className="text-base font-bold text-[var(--bv-text)]">{c.title}</h3>
                <p className="text-xs text-[var(--bv-text-muted)]">
                  {c.keyCount}K · {c.song?.artist || c.creatorName}
                </p>
              </Card>
            ))
          )}
        </div>
      )}
    </div>
  );
}
