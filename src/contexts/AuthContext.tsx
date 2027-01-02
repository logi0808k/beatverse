import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { getLevelStateFromTotalXp } from '../lib/progression';
import { getUnlockedSkinIds } from '../lib/skins';
import {
  loadLocalAchievements,
  loadLocalRecords,
  loadLocalTotalXp,
} from '../lib/localStore';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  checkServerUsernameAvailability,
  fetchServerProfileMe,
  patchServerProfileMe,
  precheckServerSignup,
  uploadServerProfileAvatar,
  type RawProfileRow,
} from '../services/apiClient';
import type { UserProfile } from '../types/database';
import type { GameSettings } from '../types/game';
import { useSettings } from './SettingsContext';

interface AuthContextValue {
  isConfigured: boolean;
  loading: boolean;
  session: Session | null;
  user: User | null;
  profile: UserProfile;
  unlockedSkins: string[];
  unlockedAchievements: string[];
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (
    email: string,
    password: string,
    username: string
  ) => Promise<{ sessionCreated: boolean }>;
  checkUsernameAvailable: (
    username: string,
    excludeUserId?: string | null
  ) => Promise<{ available: boolean; reason?: string }>;
  checkEmailAlreadyRegistered: (email: string) => Promise<boolean>;
  resetPassword: (email: string) => Promise<void>;
  resendVerification: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateLocalProfileState: (nextXp: number, achievements: string[]) => void;
  updateUsernameBio: (username: string, bio: string, avatarUrl?: string | null) => Promise<void>;
  uploadAvatar: (file: File) => Promise<string>;
  authModalOpen: boolean;
  setAuthModalOpen: (open: boolean) => void;
}

function fileToBase64(file: File): Promise<string> {
  return file.arrayBuffer().then((buf) => {
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  });
}

function formatSupabaseProfileError(err: { code?: string; message?: string } | null | undefined): string {
  const code = err?.code || '';
  const msg = err?.message || '';
  if (code === '23505' || /duplicate key/i.test(msg)) {
    return '이미 사용 중인 닉네임입니다. 다른 닉네임을 입력해 주세요.';
  }
  if (code === '23514' || /check constraint/i.test(msg)) {
    return '닉네임은 2자 이상 24자 이하로 입력해 주세요.';
  }
  if (code === '42501' || /row-level security/i.test(msg)) {
    return '프로필 수정 권한(RLS)을 확인할 수 없습니다. 다시 로그인한 뒤 시도해 주세요.';
  }
  return msg || '프로필 저장 중 오류가 발생했습니다.';
}

function shouldFallbackToDirectSupabase(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  const code = (err as { code?: string })?.code;
  const msg = err instanceof Error ? err.message : '';
  if (
    status === 503 ||
    status === 502 ||
    status === 404 ||
    status === 403 ||
    code === 'SUPABASE_SERVER_UNCONFIGURED' ||
    code === 'DB_PERMISSION_DENIED' ||
    /Invalid path specified in request URL|permission denied/i.test(msg)
  ) {
    return true;
  }
  if (status === undefined) return true; // network/unreachable backend
  return false;
}

function buildGuestProfile(totalXp: number): UserProfile {
  const lvl = getLevelStateFromTotalXp(totalXp);
  const recs = loadLocalRecords();
  const clears = recs.filter((r) => r.cleared).length;
  const best = recs.reduce((m, r) => Math.max(m, r.score), 0);
  const avgAcc =
    recs.length > 0
      ? Math.round((recs.reduce((s, r) => s + r.accuracy, 0) / recs.length) * 100) / 100
      : 0;
  const maxCombo = recs.reduce((m, r) => Math.max(m, r.maxCombo), 0);

  return {
    id: 'local-guest',
    username: '게스트 플레이어',
    avatarUrl: null,
    bio: isSupabaseConfigured
      ? '로그인하면 클라우드 저장, 커뮤니티 게시, 랭킹에 참여할 수 있습니다.'
      : '로컬 체험 모드 (Supabase 미연결). 기록은 이 브라우저에 저장됩니다.',
    level: lvl.level,
    totalXp,
    currentXp: lvl.currentXp,
    xpToNextLevel: lvl.xpToNextLevel,
    totalPlays: recs.length,
    totalClears: clears,
    bestScore: best,
    averageAccuracy: avgAcc,
    maxComboEver: maxCombo,
    unlockedSkinsCount: getUnlockedSkinIds(lvl.level).length,
    createdAt: new Date().toISOString(),
    isLocalGuest: true,
  };
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const { syncFromRemote } = useSettings();
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [localXp, setLocalXp] = useState(() => loadLocalTotalXp());
  const [localAch, setLocalAch] = useState<string[]>(() => loadLocalAchievements());
  const [remoteProfile, setRemoteProfile] = useState<UserProfile | null>(null);
  const [remoteSkins, setRemoteSkins] = useState<string[] | null>(null);
  const [remoteAch, setRemoteAch] = useState<string[] | null>(null);

  const applyProfileRow = useCallback(
    (p: RawProfileRow, skinIds?: string[], achIds?: string[]) => {
      const lvl = getLevelStateFromTotalXp(Number(p.total_xp) || 0);
      const levelSkins = getUnlockedSkinIds(lvl.level);
      const resolvedSkins =
        skinIds && skinIds.length > 0
          ? Array.from(new Set([...levelSkins, ...skinIds]))
          : levelSkins;
      if (skinIds !== undefined) {
        setRemoteSkins(resolvedSkins);
      }
      if (achIds !== undefined) {
        setRemoteAch(achIds);
      }
      const banActive =
        Boolean(p.is_banned) &&
        (!p.banned_until || new Date(p.banned_until).getTime() > Date.now());
      setRemoteProfile({
        id: p.id,
        username: p.username,
        avatarUrl: p.avatar_url,
        bio: p.bio ?? '',
        level: lvl.level,
        totalXp: Number(p.total_xp) || 0,
        currentXp: lvl.currentXp,
        xpToNextLevel: lvl.xpToNextLevel,
        totalPlays: Number(p.total_plays) || 0,
        totalClears: Number(p.total_clears) || 0,
        bestScore: Number(p.best_score) || 0,
        averageAccuracy: Number(p.average_accuracy) || 0,
        maxComboEver: Number(p.max_combo_ever) || 0,
        unlockedSkinsCount: Math.max(1, resolvedSkins.length),
        createdAt: p.created_at,
        isAdmin: Boolean(p.is_admin),
        warningCount: Number(p.warning_count) || 0,
        isBanned: banActive,
        bannedUntil: p.banned_until ?? null,
        banReason: p.ban_reason ?? '',
        isLocalGuest: false,
      });
      if (p.settings && typeof p.settings === 'object' && Object.keys(p.settings).length > 0) {
        syncFromRemote(p.settings as Partial<GameSettings>);
      }
    },
    [syncFromRemote]
  );

  const loadRemoteProfile = useCallback(
    async (userId: string, accessTokenOverride?: string | null) => {
      if (!isSupabaseConfigured || !supabase) return;
      const [{ data: p }, { data: skins }, { data: achs }] = await Promise.all([
        supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
        supabase.from('user_skins').select('skin_id').eq('user_id', userId),
        supabase.from('user_achievements').select('achievement_id').eq('user_id', userId),
      ]);

      if (p) {
        const skinIds = (skins ?? []).map((s: { skin_id: string }) => s.skin_id);
        const achIds = (achs ?? []).map((a: { achievement_id: string }) => a.achievement_id);
        applyProfileRow(p as RawProfileRow, skinIds, achIds);
        return;
      }

      // If profile row was missing (e.g., user registered before SQL trigger ran), bootstrap via backend API
      const token =
        accessTokenOverride ??
        (await supabase.auth.getSession().then((r) => r.data.session?.access_token ?? null));
      if (token) {
        try {
          const bundle = await fetchServerProfileMe(token);
          if (bundle?.profile) {
            applyProfileRow(bundle.profile, bundle.skins, bundle.achievements);
          }
        } catch {
          // Fall back silently to guest view until user saves or refreshes
        }
      }
    },
    [applyProfileRow]
  );

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setLoading(false);
      return;
    }

    let mounted = true;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!mounted) return;
        setSession(data.session);
        setUser(data.session?.user ?? null);
        if (data.session?.user) {
          loadRemoteProfile(data.session.user.id, data.session.access_token).finally(() => {
            if (mounted) setLoading(false);
          });
        } else {
          setLoading(false);
        }
      })
      .catch(() => {
        if (mounted) setLoading(false);
      });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      if (nextSession?.user) {
        if (
          typeof window !== 'undefined' &&
          /access_token=|refresh_token=/.test(window.location.hash)
        ) {
          window.history.replaceState(null, '', `${window.location.pathname}#/home`);
        }
        loadRemoteProfile(nextSession.user.id, nextSession.access_token);
      } else {
        setRemoteProfile(null);
        setRemoteSkins(null);
        setRemoteAch(null);
      }
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [loadRemoteProfile]);

  const signIn = useCallback(async (email: string, password: string) => {
    if (!isSupabaseConfigured || !supabase) {
      throw new Error('Supabase가 연결되지 않았습니다. .env에 VITE_SUPABASE_URL 및 VITE_SUPABASE_ANON_KEY를 설정해 주세요.');
    }
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw new Error(error.message);
  }, []);

  const checkUsernameAvailable = useCallback(
    async (
      rawUsername: string,
      excludeUserId?: string | null
    ): Promise<{ available: boolean; reason?: string }> => {
      const cleanName = rawUsername.trim();
      if (cleanName.length < 2 || cleanName.length > 24) {
        return {
          available: false,
          reason: '닉네임은 2자 이상 24자 이하로 입력해 주세요.',
        };
      }
      if (/[\r\n\t]/.test(cleanName)) {
        return {
          available: false,
          reason: '닉네임에 줄바꿈이나 제어 문자는 사용할 수 없습니다.',
        };
      }

      if (!isSupabaseConfigured || !supabase) {
        return { available: true };
      }

      const tokenForSelf =
        excludeUserId && user?.id === excludeUserId ? session?.access_token ?? null : null;

      // Primary path: backend server case-insensitive check (service role)
      try {
        const res = await checkServerUsernameAvailability(cleanName, tokenForSelf);
        return {
          available: Boolean(res.available),
          reason: res.reason,
        };
      } catch (serverErr) {
        if (!shouldFallbackToDirectSupabase(serverErr)) {
          throw serverErr;
        }
      }

      // Fallback path: direct Supabase case-insensitive query
      const escaped = cleanName
        .replace(/\\/g, '\\\\')
        .replace(/%/g, '\\%')
        .replace(/_/g, '\\_');
      const { data: rows, error } = await supabase
        .from('profiles')
        .select('id, username')
        .ilike('username', escaped)
        .limit(20);

      if (error) {
        throw new Error('닉네임 중복 여부를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      }

      const taken = (rows ?? []).some((r: { id: string; username: string }) => {
        const sameName = String(r.username || '').trim().toLowerCase() === cleanName.toLowerCase();
        const sameUser = Boolean(excludeUserId && r.id === excludeUserId);
        return sameName && !sameUser;
      });

      if (taken) {
        return {
          available: false,
          reason: '이미 사용 중인 닉네임입니다. 다른 닉네임을 입력해 주세요.',
        };
      }
      return { available: true };
    },
    [session?.access_token, user?.id]
  );

  const checkEmailAlreadyRegistered = useCallback(async (rawEmail: string): Promise<boolean> => {
    const cleanEmail = rawEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) return false;
    if (!isSupabaseConfigured) return false;
    try {
      const res = await precheckServerSignup({ email: cleanEmail });
      return Boolean(res.emailRegistered);
    } catch {
      return false;
    }
  }, []);

  const signUp = useCallback(
    async (email: string, password: string, username: string) => {
      if (!isSupabaseConfigured || !supabase) {
        throw new Error(
          'Supabase가 연결되지 않았습니다. .env에 VITE_SUPABASE_URL 및 VITE_SUPABASE_ANON_KEY를 설정해 주세요.'
        );
      }

      const cleanEmail = email.trim().toLowerCase();
      const cleanName = username.trim();

      const makeCodedError = (message: string, code: string) => {
        const err = new Error(message) as Error & { code?: string };
        err.code = code;
        return err;
      };

      // 1. Server pre-check: check existing email FIRST so existing users are directed to Sign In
      try {
        const precheck = await precheckServerSignup({ email: cleanEmail, username: cleanName });
        if (precheck.emailRegistered || precheck.code === 'EMAIL_ALREADY_EXISTS') {
          throw makeCodedError(
            '이미 가입된 계정입니다. 회원가입이 거부되었으니 로그인 화면에서 로그인해 주세요.',
            'EMAIL_ALREADY_EXISTS'
          );
        }
        if (precheck.usernameAvailable === false) {
          throw makeCodedError(
            precheck.reason || '이미 사용 중인 닉네임입니다. 다른 닉네임을 입력해 주세요.',
            precheck.code || 'USERNAME_TAKEN'
          );
        }
      } catch (preErr) {
        const code = (preErr as { code?: string })?.code;
        if (code === 'EMAIL_ALREADY_EXISTS' || code === 'USERNAME_TAKEN' || code === 'INVALID_USERNAME') {
          throw preErr;
        }
        if (!shouldFallbackToDirectSupabase(preErr)) {
          throw preErr;
        }
        // Fallback when backend server is unreachable: check nickname directly via Supabase
        const availability = await checkUsernameAvailable(cleanName);
        if (!availability.available) {
          throw makeCodedError(
            availability.reason || '이미 사용 중인 닉네임입니다. 다른 닉네임을 입력해 주세요.',
            'USERNAME_TAKEN'
          );
        }
      }

      // 2. Supabase Auth signUp + explicit emailRedirectTo so verification mail returns to BEATVERSE
      const redirectOrigin =
        typeof window !== 'undefined' && window.location?.origin
          ? `${window.location.origin}/`
          : undefined;
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          ...(redirectOrigin ? { emailRedirectTo: redirectOrigin } : {}),
          data: { username: cleanName },
        },
      });

      if (error) {
        if (
          /user already registered|already been registered|user_already_exists|email.*already|already exists/i.test(
            error.message
          )
        ) {
          throw makeCodedError(
            '이미 가입된 계정입니다. 회원가입이 거부되었으니 로그인 화면에서 로그인해 주세요.',
            'EMAIL_ALREADY_EXISTS'
          );
        }
        if (
          /23505|duplicate|이미 사용 중인 닉네임|database error saving new user/i.test(
            error.message
          )
        ) {
          const recheck = await checkUsernameAvailable(cleanName).catch(() => null);
          if (recheck && !recheck.available) {
            throw makeCodedError(
              recheck.reason || '이미 사용 중인 닉네임입니다. 다른 닉네임을 입력해 주세요.',
              'USERNAME_TAKEN'
            );
          }
        }
        throw new Error(error.message);
      }

      // When Supabase "Confirm email" is enabled, signing up with an existing email returns user with identities: []
      if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        throw makeCodedError(
          '이미 가입된 계정입니다. 회원가입이 거부되었으니 로그인 화면에서 로그인해 주세요.',
          'EMAIL_ALREADY_EXISTS'
        );
      }

      return { sessionCreated: Boolean(data?.session) };
    },
    [checkUsernameAvailable]
  );

  const resetPassword = useCallback(async (email: string) => {
    if (!isSupabaseConfigured || !supabase) {
      throw new Error('Supabase가 연결되지 않았습니다.');
    }
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/#/settings`,
    });
    if (error) throw new Error(error.message);
  }, []);

  const resendVerification = useCallback(async (email: string) => {
    if (!isSupabaseConfigured || !supabase) {
      throw new Error('Supabase가 연결되지 않았습니다.');
    }
    const redirectOrigin =
      typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}/`
        : undefined;
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: email.trim(),
      ...(redirectOrigin ? { options: { emailRedirectTo: redirectOrigin } } : {}),
    });
    if (error) throw new Error(error.message);
  }, []);

  const signOut = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) return;
    await supabase.auth.signOut();
    setRemoteProfile(null);
    setRemoteSkins(null);
    setRemoteAch(null);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (user && isSupabaseConfigured && supabase) {
      await loadRemoteProfile(user.id, session?.access_token);
    } else {
      setLocalXp(loadLocalTotalXp());
      setLocalAch(loadLocalAchievements());
    }
  }, [user, session?.access_token, loadRemoteProfile]);

  const updateLocalProfileState = useCallback((nextXp: number, achievements: string[]) => {
    setLocalXp(nextXp);
    setLocalAch(achievements);
  }, []);

  const updateUsernameBio = useCallback(
    async (username: string, bio: string, avatarUrl?: string | null) => {
      if (!user || !isSupabaseConfigured || !supabase) {
        throw new Error('프로필 변경은 Supabase 로그인 상태에서 지원됩니다.');
      }

      const cleanName = username.trim();
      const cleanBio = bio.trim();
      if (cleanName.length < 2 || cleanName.length > 24) {
        throw new Error('닉네임은 2자 이상 24자 이하로 입력해 주세요.');
      }
      if (cleanBio.length > 240) {
        throw new Error('자기소개는 240자 이하로 입력해 주세요.');
      }

      const freshToken =
        session?.access_token ??
        (await supabase.auth.getSession().then((r) => r.data.session?.access_token ?? null));

      // Primary path: JWT-verified server endpoint (auto-bootstraps missing profile rows & avoids RLS edge cases)
      if (freshToken) {
        try {
          const { profile: updatedRow } = await patchServerProfileMe(freshToken, {
            username: cleanName,
            bio: cleanBio,
            ...(avatarUrl !== undefined ? { avatarUrl } : {}),
          });
          if (updatedRow) {
            applyProfileRow(updatedRow);
            return;
          }
        } catch (serverErr) {
          if (!shouldFallbackToDirectSupabase(serverErr)) {
            throw serverErr;
          }
        }
      }

      // Fallback path: direct Supabase client update (verifies case-insensitive uniqueness & updated row)
      const avail = await checkUsernameAvailable(cleanName, user.id);
      if (!avail.available) {
        throw new Error(
          avail.reason || '이미 사용 중인 닉네임입니다. 다른 닉네임을 입력해 주세요.'
        );
      }

      const patch: Record<string, unknown> = {
        username: cleanName,
        bio: cleanBio,
        updated_at: new Date().toISOString(),
      };
      if (avatarUrl !== undefined) patch.avatar_url = avatarUrl;
      const { data: updatedRow, error } = await supabase
        .from('profiles')
        .update(patch)
        .eq('id', user.id)
        .select('*')
        .maybeSingle();

      if (error) throw new Error(formatSupabaseProfileError(error));
      if (!updatedRow) {
        throw new Error(
          '데이터베이스에서 프로필 정보를 찾을 수 없습니다. Supabase SQL 설정(ALL_IN_ONE_SETUP.sql)이 적용되었는지 확인해 주세요.'
        );
      }
      applyProfileRow(updatedRow as RawProfileRow);
    },
    [user, session?.access_token, applyProfileRow, checkUsernameAvailable]
  );

  const uploadAvatar = useCallback(
    async (file: File): Promise<string> => {
      if (!user || !isSupabaseConfigured || !supabase) {
        throw new Error('프로필 이미지 업로드는 Supabase 로그인 상태에서 지원됩니다.');
      }
      if (!file.type.startsWith('image/')) {
        throw new Error('이미지 파일(PNG, JPG, WEBP, GIF)만 업로드할 수 있습니다.');
      }
      if (file.size > 2 * 1024 * 1024) {
        throw new Error('프로필 이미지는 2MB 이하만 업로드할 수 있습니다.');
      }

      const freshToken =
        session?.access_token ??
        (await supabase.auth.getSession().then((r) => r.data.session?.access_token ?? null));

      if (freshToken) {
        try {
          const dataBase64 = await fileToBase64(file);
          const res = await uploadServerProfileAvatar(freshToken, {
            dataBase64,
            mimeType: file.type,
          });
          if (res.profile) {
            applyProfileRow(res.profile);
          } else {
            await loadRemoteProfile(user.id, freshToken);
          }
          return res.avatarUrl;
        } catch (serverErr) {
          if (!shouldFallbackToDirectSupabase(serverErr)) {
            throw serverErr;
          }
        }
      }

      // Direct Supabase Storage fallback
      const ext = file.name.split('.').pop()?.toLowerCase() || 'png';
      const path = `${user.id}/avatar_${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage.from('avatars').upload(path, file, {
        upsert: true,
        contentType: file.type,
      });
      if (upErr) throw new Error(`이미지 업로드 실패: ${upErr.message}`);
      const { data } = supabase.storage.from('avatars').getPublicUrl(path);
      const url = data.publicUrl;
      const { data: updatedRow, error: patchErr } = await supabase
        .from('profiles')
        .update({ avatar_url: url, updated_at: new Date().toISOString() })
        .eq('id', user.id)
        .select('*')
        .maybeSingle();
      if (patchErr) throw new Error(formatSupabaseProfileError(patchErr));
      if (!updatedRow) {
        throw new Error('프로필 행을 찾을 수 없어 이미지를 저장하지 못했습니다.');
      }
      applyProfileRow(updatedRow as RawProfileRow);
      return url;
    },
    [user, session?.access_token, applyProfileRow, loadRemoteProfile]
  );

  const profile = remoteProfile ?? buildGuestProfile(localXp);
  const unlockedSkins = remoteSkins ?? getUnlockedSkinIds(profile.level);
  const unlockedAchievements = remoteAch ?? localAch;

  return (
    <AuthContext.Provider
      value={{
        isConfigured: isSupabaseConfigured,
        loading,
        session,
        user,
        profile,
        unlockedSkins,
        unlockedAchievements,
        signIn,
        signUp,
        checkUsernameAvailable,
        checkEmailAlreadyRegistered,
        resetPassword,
        resendVerification,
        signOut,
        refreshProfile,
        updateLocalProfileState,
        updateUsernameBio,
        uploadAvatar,
        authModalOpen,
        setAuthModalOpen,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
