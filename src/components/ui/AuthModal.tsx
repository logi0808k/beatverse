import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogIn,
  Mail,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { useDeviceMode } from '../../lib/device';
import { Button } from './Button';
import { Modal } from './Modal';
import { SlidingHighlight } from './SlidingHighlight';

type NicknameStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'available' }
  | { state: 'taken'; reason: string };

export function AuthModal() {
  const {
    isConfigured,
    authModalOpen,
    setAuthModalOpen,
    signIn,
    signUp,
    checkUsernameAvailable,
    checkEmailAlreadyRegistered,
    resetPassword,
    resendVerification,
  } = useAuth();
  const { pushToast } = useToast();
  const { isDesktopUi } = useDeviceMode();

  const usernameInputId = useId();
  const emailInputId = useId();
  const passwordInputId = useId();
  const usernameInputRef = useRef<HTMLInputElement | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const authModeTabRef = useRef<HTMLDivElement | null>(null);

  const [mode, setMode] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [username, setUsername] = useState('');
  const [isComposingNickname, setIsComposingNickname] = useState(false);
  const [nicknameStatus, setNicknameStatus] = useState<NicknameStatus>({ state: 'idle' });
  const [emailExistsInSignup, setEmailExistsInSignup] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [awaitingEmail, setAwaitingEmail] = useState<string | null>(null);

  const handleClose = useCallback(() => {
    setAuthModalOpen(false);
    setError(null);
    setInfoMsg(null);
    setShowPassword(false);
  }, [setAuthModalOpen]);

  const switchMode = useCallback(
    (nextMode: 'signin' | 'signup' | 'reset') => {
      setMode(nextMode);
      setError(null);
      setInfoMsg(null);
      setShowPassword(false);
      if (isDesktopUi) {
        window.requestAnimationFrame(() => {
          const target = nextMode === 'signup' ? usernameInputRef.current : emailInputRef.current;
          target?.focus({ preventScroll: true });
        });
      }
    },
    [isDesktopUi]
  );

  const switchToSignInWithNotice = (noticeMessage?: string) => {
    setMode('signin');
    setAwaitingEmail(null);
    setInfoMsg(null);
    setEmailExistsInSignup(false);
    setShowPassword(false);
    setError(
      noticeMessage ??
        '이미 가입된 계정입니다. 회원가입이 거부되었으니 비밀번호를 입력해 로그인해 주세요.'
    );
    if (isDesktopUi) {
      window.requestAnimationFrame(() => {
        passwordInputRef.current?.focus({ preventScroll: true });
      });
    }
  };

  useEffect(() => {
    if (!authModalOpen || mode !== 'signup' || !isConfigured) {
      setEmailExistsInSignup(false);
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setEmailExistsInSignup(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const exists = await checkEmailAlreadyRegistered(cleanEmail);
      if (!cancelled) {
        setEmailExistsInSignup(exists);
      }
    }, 420);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [authModalOpen, checkEmailAlreadyRegistered, email, isConfigured, mode]);

  useEffect(() => {
    if (!authModalOpen || mode !== 'signup' || !isConfigured) {
      setNicknameStatus({ state: 'idle' });
      return;
    }
    // Wait until Korean/CJK IME composition finishes so mid-syllable input never flickers
    if (isComposingNickname) return;

    const trimmed = username.trim();
    if (!trimmed) {
      setNicknameStatus({ state: 'idle' });
      return;
    }

    let cancelled = false;
    if (trimmed.length < 2 || trimmed.length > 24) {
      const shortTimer = window.setTimeout(() => {
        if (!cancelled) {
          setNicknameStatus({
            state: 'taken',
            reason: '닉네임은 2자 이상 24자 이하로 입력해 주세요.',
          });
        }
      }, 450);
      return () => {
        cancelled = true;
        window.clearTimeout(shortTimer);
      };
    }

    setNicknameStatus({ state: 'checking' });
    const timer = window.setTimeout(async () => {
      try {
        const res = await checkUsernameAvailable(trimmed);
        if (cancelled) return;
        if (res.available) {
          setNicknameStatus({ state: 'available' });
        } else {
          setNicknameStatus({
            state: 'taken',
            reason: res.reason || '이미 사용 중인 닉네임입니다. 다른 닉네임을 입력해 주세요.',
          });
        }
      } catch {
        if (!cancelled) {
          setNicknameStatus({ state: 'idle' });
        }
      }
    }, 380);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [authModalOpen, checkUsernameAvailable, isComposingNickname, isConfigured, mode, username]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError('이메일 주소를 입력해 주세요.');
      emailInputRef.current?.focus({ preventScroll: true });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('올바른 이메일 주소 형식으로 입력해 주세요.');
      emailInputRef.current?.focus({ preventScroll: true });
      return;
    }

    if (mode === 'reset') {
      setSubmitting(true);
      try {
        await resetPassword(cleanEmail);
        setInfoMsg('비밀번호 재설정 링크를 이메일로 전송했습니다. 받은 편지함을 확인해 주세요.');
      } catch (err) {
        setError(err instanceof Error ? err.message : '재설정 요청 실패');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!password) {
      setError('비밀번호를 입력해 주세요.');
      passwordInputRef.current?.focus({ preventScroll: true });
      return;
    }
    if (password.length < 6) {
      setError('비밀번호는 6자 이상 입력해 주세요.');
      passwordInputRef.current?.focus({ preventScroll: true });
      return;
    }
    if (mode === 'signup') {
      if (emailExistsInSignup) {
        pushToast('warning', '이미 가입된 계정입니다', '회원가입이 거부되었습니다. 로그인 화면에서 로그인해 주세요.');
        switchToSignInWithNotice(
          '이미 가입된 이메일 계정입니다. 회원가입이 거부되었으니 로그인해 주세요.'
        );
        return;
      }
      const cleanName = username.trim();
      if (cleanName.length < 2 || cleanName.length > 24) {
        setError('닉네임은 2자 이상 24자 이하로 입력해 주세요.');
        usernameInputRef.current?.focus({ preventScroll: true });
        return;
      }
    }

    setSubmitting(true);
    try {
      if (mode === 'signin') {
        await signIn(cleanEmail, password);
        pushToast('success', '로그인되었습니다', '클라우드 기록 및 커뮤니티 기능이 활성화되었습니다.');
        setAuthModalOpen(false);
        setPassword('');
        setShowPassword(false);
      } else {
        const res = await signUp(cleanEmail, password, username.trim());
        setPassword('');
        setShowPassword(false);
        if (res.sessionCreated) {
          pushToast('success', '회원가입 완료!', '자동으로 로그인되었습니다.');
          setAuthModalOpen(false);
        } else {
          setAwaitingEmail(cleanEmail);
          setInfoMsg(
            '회원가입 요청이 완료되었습니다. 받은 편지함에서 인증 메일 링크를 클릭하면 바로 가입이 완료됩니다.'
          );
        }
      }
    } catch (err) {
      const errCode = (err as { code?: string })?.code;
      const msg = err instanceof Error ? err.message : '인증 처리 중 오류가 발생했습니다.';
      if (
        mode === 'signup' &&
        (errCode === 'EMAIL_ALREADY_EXISTS' ||
          /이미 가입된|already registered|already exists/i.test(msg))
      ) {
        pushToast('warning', '이미 가입된 계정입니다', '회원가입이 거부되었습니다. 로그인 화면에서 로그인해 주세요.');
        switchToSignInWithNotice(
          '이미 가입된 계정입니다. 회원가입이 거부되었으니 비밀번호를 입력해 로그인해 주세요.'
        );
        return;
      }
      if (msg.toLowerCase().includes('email not confirmed')) {
        setAwaitingEmail(cleanEmail);
      }
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResend = async () => {
    if (!awaitingEmail) return;
    setSubmitting(true);
    setError(null);
    try {
      await resendVerification(awaitingEmail);
      setInfoMsg(`${awaitingEmail} 주소로 인증 메일을 다시 전송했습니다.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '재전송 실패');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={authModalOpen}
      onClose={handleClose}
      title={
        mode === 'signin'
          ? '로그인'
          : mode === 'signup'
            ? '회원가입'
            : '비밀번호 재설정'
      }
    >
      {!isConfigured ? (
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-xl border border-[#FFBE3B]/40 bg-[#FFBE3B]/10 p-4 text-sm">
            <Database className="mt-0.5 h-5 w-5 shrink-0 text-[#FFBE3B]" />
            <div className="space-y-1.5 text-xs leading-relaxed text-[var(--bv-text-muted)]">
              <p className="font-semibold text-[#FFBE3B]">현재 Supabase가 연결되지 않았습니다</p>
              <p>
                가짜 로그인 계정을 생성하지 않습니다. 프로젝트 루트의 <code>.env</code> 파일에 아래
                환경변수를 설정하고 SQL 마이그레이션(<code>001_initial_schema.sql</code>,{' '}
                <code>002_phase2_hardening.sql</code>, <code>seed.sql</code>)을 실행해 주세요.
              </p>
              <pre className="mt-2 overflow-x-auto rounded-lg bg-black/45 p-2.5 text-[11px] text-[#00D9FF]">
{`VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_PUBLIC_ANON_KEY`}
              </pre>
            </div>
          </div>
          <p className="text-xs text-[var(--bv-text-muted)]">
            연결 전에도 스튜디오 채보 편집, 로컬 임시 저장(브라우저), 테스트 플레이 체험은
            정상적으로 가능합니다.
          </p>
          <div className="flex justify-end">
            <Button variant="secondary" onClick={handleClose}>
              닫기
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div
            ref={authModeTabRef}
            className="relative grid grid-cols-3 gap-1 rounded-xl bg-white/5 p-1"
          >
            <SlidingHighlight
              containerRef={authModeTabRef}
              activeKey={mode}
              className="rounded-lg bg-[var(--bv-primary)] shadow-sm"
            />
            {([
              { id: 'signin', label: '로그인' },
              { id: 'signup', label: '회원가입' },
              { id: 'reset', label: '비밀번호 찾기' },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                data-slide-active={mode === t.id ? 'true' : undefined}
                onClick={() => switchMode(t.id)}
                className={`relative z-10 rounded-lg py-2 text-xs font-semibold transition-colors duration-200 ${
                  mode === t.id
                    ? 'text-[#071118]'
                    : 'text-[var(--bv-text-muted)] hover:text-[var(--bv-text)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-[#FF4F7D]/40 bg-[#FF4F7D]/10 px-3 py-2.5 text-xs text-[#FF7A9C]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {infoMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-[#2DE0A0]/40 bg-[#2DE0A0]/10 px-3 py-2.5 text-xs text-[#2DE0A0]">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{infoMsg}</span>
            </div>
          )}

          {awaitingEmail && (
            <button
              type="button"
              onClick={handleResend}
              disabled={submitting}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#00D9FF]/35 bg-[#00D9FF]/10 py-2 text-xs font-semibold text-[#00D9FF] transition hover:bg-[#00D9FF]/20"
            >
              <Mail className="h-3.5 w-3.5" />
              인증 이메일 다시 보내기 ({awaitingEmail})
            </button>
          )}

          {mode === 'signup' && (
            <div className="space-y-1.5 text-xs">
              <label
                htmlFor={usernameInputId}
                className="block font-medium text-[var(--bv-text-muted)]"
              >
                닉네임 (중복 불가)
              </label>
              <input
                ref={usernameInputRef}
                id={usernameInputId}
                name="username"
                type="text"
                data-autofocus="true"
                value={username}
                onCompositionStart={() => setIsComposingNickname(true)}
                onCompositionEnd={(e) => {
                  setIsComposingNickname(false);
                  setUsername(e.currentTarget.value);
                }}
                onChange={(e) => {
                  setUsername(e.target.value);
                  if (error && /닉네임/.test(error)) setError(null);
                }}
                placeholder="BEAT_Runner"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                minLength={2}
                maxLength={24}
                required
                className={`w-full rounded-xl border bg-[var(--bv-bg-elevated)] px-3.5 py-2.5 text-[16px] leading-snug text-[var(--bv-text)] outline-none transition sm:text-sm ${
                  nicknameStatus.state === 'taken'
                    ? 'border-[#FF4F7D] focus:border-[#FF4F7D]'
                    : nicknameStatus.state === 'available'
                      ? 'border-[#2DE0A0]/60 focus:border-[#2DE0A0]'
                      : 'border-[var(--bv-border)] focus:border-[var(--bv-primary)]'
                }`}
              />
              {nicknameStatus.state === 'checking' && (
                <div className="flex items-center gap-1.5 text-[11px] text-[var(--bv-text-muted)]">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  닉네임 중복 확인 중...
                </div>
              )}
              {nicknameStatus.state === 'available' && (
                <div className="flex items-center gap-1.5 text-[11px] text-[#2DE0A0]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  사용 가능한 닉네임입니다.
                </div>
              )}
              {nicknameStatus.state === 'taken' && (
                <div className="flex items-center gap-1.5 text-[11px] text-[#FF7A9C]">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  {nicknameStatus.reason}
                </div>
              )}
            </div>
          )}

          <div className="space-y-1.5 text-xs">
            <label
              htmlFor={emailInputId}
              className="block font-medium text-[var(--bv-text-muted)]"
            >
              이메일
            </label>
            <input
              ref={emailInputRef}
              id={emailInputId}
              name="email"
              type="email"
              inputMode="email"
              data-autofocus={mode !== 'signup' ? 'true' : undefined}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (error && /이메일|이미 가입된/.test(error)) setError(null);
              }}
              placeholder="player@beatverse.app"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint={mode === 'reset' ? 'send' : 'next'}
              required
              className={`w-full rounded-xl border bg-[var(--bv-bg-elevated)] px-3.5 py-2.5 text-[16px] leading-snug text-[var(--bv-text)] outline-none transition sm:text-sm ${
                mode === 'signup' && emailExistsInSignup
                  ? 'border-[#FF4F7D] focus:border-[#FF4F7D]'
                  : 'border-[var(--bv-border)] focus:border-[var(--bv-primary)]'
              }`}
            />
            {mode === 'signup' && emailExistsInSignup && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#FF4F7D]/45 bg-[#FF4F7D]/12 px-3 py-2 text-[11px] text-[#FF8CA8]">
                <span className="flex items-center gap-1.5">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  이미 가입된 계정입니다. 회원가입할 수 없으니 로그인해 주세요.
                </span>
                <button
                  type="button"
                  onClick={() =>
                    switchToSignInWithNotice(
                      '이미 가입된 계정입니다. 비밀번호를 입력해 로그인해 주세요.'
                    )
                  }
                  className="rounded-lg bg-[#9B6CFF] px-2.5 py-1 font-bold text-white transition hover:bg-[#8A56FF]"
                >
                  로그인하러 가기
                </button>
              </div>
            )}
          </div>

          {mode !== 'reset' && (
            <div className="space-y-1.5 text-xs">
              <label
                htmlFor={passwordInputId}
                className="block font-medium text-[var(--bv-text-muted)]"
              >
                비밀번호
              </label>
              <div className="relative">
                <input
                  ref={passwordInputRef}
                  id={passwordInputId}
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error && /비밀번호/.test(error)) setError(null);
                  }}
                  placeholder="6자 이상 입력"
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="done"
                  minLength={6}
                  required
                  className="w-full rounded-xl border border-[var(--bv-border)] bg-[var(--bv-bg-elevated)] py-2.5 pl-3.5 pr-11 text-[16px] leading-snug text-[var(--bv-text)] outline-none transition focus:border-[var(--bv-primary)] sm:text-sm"
                />
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 보기'}
                  className="absolute inset-y-0 right-1.5 my-auto flex h-8 w-8 items-center justify-center rounded-lg text-[var(--bv-text-muted)] transition hover:bg-white/10 hover:text-[var(--bv-text)]"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          )}

          <Button
            type="submit"
            loading={submitting}
            disabled={
              mode === 'signup' &&
              !emailExistsInSignup &&
              (nicknameStatus.state === 'taken' || nicknameStatus.state === 'checking')
            }
            className="w-full"
            icon={
              mode === 'signin' ? (
                <LogIn className="h-4 w-4" />
              ) : mode === 'signup' ? (
                <UserPlus className="h-4 w-4" />
              ) : (
                <KeyRound className="h-4 w-4" />
              )
            }
          >
            {mode === 'signin'
              ? '로그인'
              : mode === 'signup'
                ? '계정 생성'
                : '재설정 이메일 전송'}
          </Button>
        </form>
      )}
    </Modal>
  );
}
