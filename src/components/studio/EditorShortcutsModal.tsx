import { Keyboard, Music2, Play, Radio, SlidersHorizontal } from 'lucide-react';
import { Modal } from '../ui/Modal';

const SHORTCUT_GROUPS: { title: string; items: { keys: string; desc: string }[] }[] = [
  {
    title: '재생 및 녹화',
    items: [
      { keys: 'Space', desc: '재생 / 일시정지 (YouTube · 음원 동기화)' },
      { keys: 'R', desc: '실시간 키 입력 녹화 모드 전환' },
      { keys: 'D / F / J / K ...', desc: '녹화 모드 재생 중 실시간 노트 · 롱노트 입력' },
      { keys: 'M', desc: '메트로놈 온/오프' },
      { keys: 'H', desc: '노트 타격음 온/오프' },
    ],
  },
  {
    title: '도구 및 타임라인',
    items: [
      { keys: '1 / 2 / 3 / 4', desc: '선택 · 일반 노트 · 롱노트 · 지우개 도구' },
      { keys: '마우스 휠', desc: '타임라인 스크롤' },
      { keys: 'Shift + 휠', desc: '현재 박자 스냅(1/4 등) 단위로 정밀 이동' },
      { keys: 'Ctrl + 휠', desc: '타임라인 확대 / 축소' },
      { keys: '우클릭', desc: '빠른 편집 컨텍스트 메뉴 (삭제 · 반전 · 정렬 · 붙여넣기)' },
    ],
  },
  {
    title: '편집 및 테스트',
    items: [
      { keys: 'Ctrl + A', desc: '전체 노트 선택' },
      { keys: 'Ctrl + C / V', desc: '선택 노트 복사 / 현재 위치에 붙여넣기' },
      { keys: 'Ctrl + Z / Y', desc: '실행 취소 / 다시 실행' },
      { keys: 'Q', desc: '선택(또는 전체) 노트 현재 박자 그리드에 자동 정렬' },
      { keys: 'P / Shift + P', desc: '처음부터 테스트 / 현재 재생 위치에서 바로 테스트' },
      { keys: 'Delete', desc: '선택한 노트 삭제' },
    ],
  },
];

const QUICK_STEPS = [
  {
    icon: SlidersHorizontal,
    step: '1. 음원 · BPM · 오프셋 맞추기',
    body: 'YouTube 링크나 오디오 파일을 연결한 뒤 메트로놈(M)을 켜고 BPM과 첫 박자 오프셋을 음악에 맞춥니다.',
  },
  {
    icon: Radio,
    step: '2. 실시간 녹화 또는 그리드 배치',
    body: '녹화 모드(R)를 켜고 음악을 재생하며 키를 눌러 바로 채보를 찍거나, 마우스로 클릭·드래그해 정교하게 배치합니다.',
  },
  {
    icon: Music2,
    step: '3. 그리드 정렬 & 다중 편집',
    body: '녹화 후 그리드 정렬(Q)로 박자를 다듬고, 선택 도구(1)로 박스 드래그 이동·좌우 반전·롱노트 꼬리 길이 조절을 활용하세요.',
  },
  {
    icon: Play,
    step: '4. 구간 테스트 & 게시 / 버전 관리',
    body: '현재 위치 테스트(Shift+P)로 만든 구간을 바로 플레이해 검증한 뒤 게시하고, 내 작품 탭에서 난이도 추가와 버전을 관리합니다.',
  },
];

export function EditorShortcutsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="에디터 가이드 및 단축키"
      subtitle="채보 제작 흐름과 키보드 단축키를 한눈에 확인합니다."
      maxWidth="max-w-2xl"
    >
      <div className="space-y-5 text-xs">
        {/* 4-step workflow */}
        <div className="grid gap-2.5 sm:grid-cols-2">
          {QUICK_STEPS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className="rounded-xl border border-white/[0.08] bg-black/30 p-3"
              >
                <div className="flex items-center gap-1.5 font-bold text-white">
                  <Icon className="h-3.5 w-3.5 text-white/75" />
                  <span>{item.step}</span>
                </div>
                <p className="mt-1 leading-relaxed text-white/55">{item.body}</p>
              </div>
            );
          })}
        </div>

        {/* Shortcut Reference */}
        <div className="space-y-3 border-t border-white/[0.08] pt-4">
          <div className="flex items-center gap-1.5 font-bold text-white">
            <Keyboard className="h-4 w-4 text-white/70" />
            <span>단축키 목록</span>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {SHORTCUT_GROUPS.map((grp) => (
              <div
                key={grp.title}
                className="space-y-2 rounded-xl border border-white/[0.08] bg-black/25 p-3"
              >
                <div className="text-[11px] font-bold text-white/80">{grp.title}</div>
                <div className="space-y-1.5">
                  {grp.items.map((it) => (
                    <div key={it.keys} className="space-y-0.5">
                      <kbd className="inline-block rounded border border-white/15 bg-white/[0.07] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                        {it.keys}
                      </kbd>
                      <div className="text-[11px] text-white/55">{it.desc}</div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}
