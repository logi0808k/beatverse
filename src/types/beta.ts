export const APP_BETA_VERSION = '0.9.0-beta';

export type BugReportCategory =
  | 'gameplay_sync'
  | 'audio_youtube'
  | 'studio_ai'
  | 'account_community'
  | 'ui_mobile'
  | 'other';

export type BugReportStatus = 'received' | 'investigating' | 'resolved';

export const BUG_CATEGORY_LABELS: Record<BugReportCategory, string> = {
  gameplay_sync: '게임 플레이 / 노트 싱크',
  audio_youtube: '오디오 / YouTube 배경',
  studio_ai: '스튜디오 / AI 자동 채보',
  account_community: '계정 / 커뮤니티 / 랭킹',
  ui_mobile: '화면 / 모바일 UI 깨짐',
  other: '기타 오류',
};

export const BUG_STATUS_META: Record<
  BugReportStatus,
  { label: string; color: string; bg: string }
> = {
  received: { label: '접수', color: '#FFBE3B', bg: 'rgba(255, 190, 59, 0.16)' },
  investigating: { label: '확인 중', color: '#00D9FF', bg: 'rgba(0, 217, 255, 0.16)' },
  resolved: { label: '수정 완료', color: '#2DE0A0', bg: 'rgba(45, 224, 160, 0.16)' },
};

export interface BugReportItem {
  id: string;
  category: BugReportCategory;
  title: string;
  description: string;
  pageRoute: string;
  browserInfo: string;
  viewport: string;
  theme: 'dark' | 'light';
  appVersion: string;
  status: BugReportStatus;
  adminNote: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserFeedbackItem {
  id: string;
  playSessionId: string;
  chartId: string;
  chartTitle: string;
  difficulty: string;
  keyCount: number;
  rating: number;
  tags: string[];
  comment: string;
  appVersion: string;
  createdAt: string;
}
