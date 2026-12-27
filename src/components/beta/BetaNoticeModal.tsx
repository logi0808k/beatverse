import { AlertTriangle, Bug, CheckCircle2, Lock, Sparkles } from 'lucide-react';
import { APP_BETA_VERSION } from '../../types/beta';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

export function BetaNoticeModal({
  open,
  onClose,
  onOpenBugReport,
}: {
  open: boolean;
  onClose: () => void;
  onOpenBugReport: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="BEATVERSE 오픈 베타에 오신 것을 환영합니다"
      subtitle={`Open Beta · ${APP_BETA_VERSION}`}
      maxWidth="max-w-xl"
    >
      <div className="space-y-4 text-xs leading-relaxed text-[var(--bv-text-muted)]">
        {/* Stability Notice */}
        <div className="flex items-start gap-3 rounded-2xl border border-[#FFBE3B]/40 bg-[#FFBE3B]/10 p-4">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#FFBE3B]" />
          <div className="space-y-1">
            <p className="font-bold text-[#FFBE3B]">베타 테스트 운영 안내</p>
            <p>
              현재 BEATVERSE는 <strong className="text-[var(--bv-text)]">오픈 베타(BETA)</strong>{' '}
              기간입니다. 일부 기능(AI 자동 채보, YouTube 싱크, 커뮤니티 데이터 등)이
              불안정하거나 업데이트 과정에서 예고 없이 개선·변경될 수 있습니다.
            </p>
          </div>
        </div>

        {/* Guest vs Login clear distinction */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-[#2DE0A0]/30 bg-[#2DE0A0]/8 p-3.5">
            <div className="mb-1.5 flex items-center gap-1.5 font-bold text-[#2DE0A0]">
              <CheckCircle2 className="h-4 w-4" />
              로그인 없이 바로 이용 가능
            </div>
            <ul className="space-y-1 text-[11px]">
              <li>• 공식 오리지널 4곡 (4K/6K/7K/8K) 플레이</li>
              <li>• 스튜디오 수동 채보 편집 &amp; JSON 저장</li>
              <li>• 오디오 파일 DSP 분석 &amp; 로컬 테스트 플레이</li>
              <li>• 키 설정·노트 속도·오디오 싱크 측정</li>
            </ul>
          </div>

          <div className="rounded-2xl border border-[#9B6CFF]/35 bg-[#9B6CFF]/10 p-3.5">
            <div className="mb-1.5 flex items-center gap-1.5 font-bold text-[#C1A3FF]">
              <Lock className="h-4 w-4" />
              계정 로그인 시 이용 가능
            </div>
            <ul className="space-y-1 text-[11px]">
              <li>• 서버 검증 경험치·레벨·스킨 클라우드 동기화</li>
              <li>• 커뮤니티 맵 공개 게시 및 버전 관리</li>
              <li>• 댓글 작성, 부적절한 맵 신고, 글로벌 랭킹</li>
              <li>• 프로필 닉네임·아바타 이미지 저장</li>
            </ul>
          </div>
        </div>

        <div className="flex items-start gap-2.5 rounded-xl bg-[var(--bv-bg-elevated)] p-3 text-[11px]">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[#00D9FF]" />
          <span>
            플레이 중 오류나 불편한 점을 발견하시면 언제든지 상단 또는 우측 하단의{' '}
            <strong className="text-[var(--bv-text)]">버그 제보</strong> 버튼으로 알려주세요.
            제보 시 계정 정보나 민감한 키는 절대 수집하지 않습니다.
          </span>
        </div>

        <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button
            variant="secondary"
            size="sm"
            icon={<Bug className="h-3.5 w-3.5" />}
            onClick={() => {
              onClose();
              onOpenBugReport();
            }}
          >
            버그 제보 열기
          </Button>
          <Button size="md" onClick={onClose}>
            확인하고 시작하기
          </Button>
        </div>
      </div>
    </Modal>
  );
}
