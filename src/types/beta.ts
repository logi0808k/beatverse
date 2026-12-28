export const APP_BETA_VERSION = '0.9.0-beta';

export type BugReportCategory =
  | 'gameplay_sync'
  | 'audio_youtube'
  | 'studio_ai'
  | 'account_community'
  | 'ui_mobile'
  | 'other';

export type BugReportStatus =
  | 'received'
  | 'investigating'
  | 'fixing'
  | 'resolved'
  | 'cannot_reproduce'
  | 'deferred';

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
  received: { label: '접수', color: '#F2BC68', bg: 'rgba(242, 188, 104, 0.16)' },
  investigating: { label: '확인 중', color: '#58D5F7', bg: 'rgba(88, 213, 247, 0.16)' },
  fixing: { label: '수정 중', color: '#8B9BFF', bg: 'rgba(139, 155, 255, 0.18)' },
  resolved: { label: '수정 완료', color: '#56D6A0', bg: 'rgba(86, 214, 160, 0.16)' },
  cannot_reproduce: { label: '재현 불가', color: '#A3A9B5', bg: 'rgba(163, 169, 181, 0.16)' },
  deferred: { label: '보류', color: '#A78BFA', bg: 'rgba(167, 139, 250, 0.16)' },
};

export interface BugReportItem {
  id: string;
  category: BugReportCategory;
  title: string;
  description: string;
  stepsToReproduce?: string;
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

export type CommentReportReason = 'profanity' | 'spam_link' | 'harassment' | 'other';
export type MapReportReason = 'inappropriate' | 'copyright' | 'broken_chart' | 'spam' | 'other';
export type ModerationStatus = 'open' | 'reviewing' | 'resolved' | 'dismissed';

export const COMMENT_REPORT_REASON_LABELS: Record<CommentReportReason, string> = {
  profanity: '욕설 / 비하 표현',
  spam_link: '외부 링크 / 광고 / 스팸',
  harassment: '괴롭힘 / 혐오 표현',
  other: '기타 위반',
};

export const MAP_REPORT_REASON_LABELS: Record<MapReportReason, string> = {
  broken_chart: '채보 오류 / 플레이 불가',
  inappropriate: '부적절한 콘텐츠',
  copyright: '저작권 문제',
  spam: '스팸 / 도배',
  other: '기타',
};

export interface AdminMapReportItem {
  id: string;
  chartId: string;
  chartTitle: string;
  chartExists: boolean;
  chartDifficulty: string | null;
  chartKeyCount: number | null;
  creatorId: string | null;
  creatorName: string;
  creatorWarningCount: number;
  creatorIsBanned: boolean;
  reporterId: string;
  reporterName: string;
  reason: MapReportReason | string;
  details: string;
  status: ModerationStatus | string;
  adminAction: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminCommentReportItem {
  id: string;
  commentId: string | null;
  commentDeleted: boolean;
  chartId: string;
  chartTitle: string;
  authorId: string | null;
  authorName: string;
  authorWarningCount: number;
  authorIsBanned: boolean;
  commentSnapshot: string;
  reporterId: string;
  reporterName: string;
  reason: CommentReportReason | string;
  details: string;
  status: ModerationStatus | string;
  adminAction: string;
  createdAt: string;
  updatedAt: string;
}

export interface ModerationUserItem {
  id: string;
  username: string;
  level: number;
  isAdmin: boolean;
  warningCount: number;
  isBanned: boolean;
  bannedUntil: string | null;
  banReason: string;
  createdAt: string;
}

export interface UserWarningItem {
  id: string;
  userId?: string;
  username?: string;
  issuedByName: string;
  targetType: 'chart' | 'comment' | 'account' | string;
  targetId?: string;
  reason: string;
  acknowledged: boolean;
  createdAt: string;
}

export interface AdminModerationOverview {
  mapReports: AdminMapReportItem[];
  commentReports: AdminCommentReportItem[];
  users: ModerationUserItem[];
  warnings: UserWarningItem[];
}

export interface OwnModerationNotice {
  warningCount: number;
  isBanned: boolean;
  bannedUntil: string | null;
  banReason: string;
  warnings: UserWarningItem[];
}
