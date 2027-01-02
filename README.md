# BEATVERSE — AI-Powered Next-Gen Web Rhythm Game Platform

세로형 노트 낙하 리듬게임, **YouTube 배경 영상 연동**, **Gemini AI 자동 채보 생성**, **수동 채보 스튜디오**, **커뮤니티 공유**, **레벨/스킨/업적 성장 시스템**을 결합한 웹 리듬게임 플랫폼입니다.

## 주요 기능

- **Canvas 2D + `requestAnimationFrame` 리듬게임 엔진**
  - React 렌더링 루프와 분리된 독립 게임 루프
  - Web Audio API 고정 타임라인 + YouTube 재생 위치 드리프트 보정(PLL)
  - `4K / 6K / 7K / 8K`, 키 리매핑, 업스크롤/다운스크롤
  - 일반 노트, 롱 노트(Hold), 동시 입력 노트(Chord)
  - `PERFECT (100%)` / `GOOD (70%)` / `OFFBEAT (30%)` / `MISS (0%)` 커스텀 판정 구간
- **YouTube IFrame Player API 배경 연동**
  - URL ID 자동 추출 및 oEmbed 메타데이터 프록시
  - YouTube 이용약관 준수(필수 컨트롤/표시 요소 유지)
  - 배경 표시 토글, 어둡기/크기/위치 조절
- **Gemini AI 자동 채보 생성 (서버 프록시 보안 구조)**
  - YouTube URL만으로 오디오를 직접 분석한다고 가정하지 않고, **권한이 확인된 오디오 파일 입력**과 **플레이 영상 URL**을 명확히 분리
  - 브라우저 `AudioBuffer` 기반 실제 신호 분석(BPM, 온셋, 구간 에너지)
  - 백엔드 `/api/ai/analyze-and-chart` 및 Supabase Edge Function에서 `GEMINI_API_KEY` 서버 전용 호출
  - Strict JSON Schema + 채보 검증/자동 보정 + 1회 재요청 루프
  - Gemini 키 미설정 시 투명하게 분리된 **로컬 DSP 자동 채보(베타)** 제공
- **맵 제작 스튜디오**
  - BPM · 자동 BPM 추정 · 박자 스냅(`1/1 ~ 1/16`) · 줌 · 실행 취소/다시 실행 · 복사/붙여넣기 · 롱 노트 드래그 · 실시간 검증 · JSON 저장/불러오기 · 즉시 게임 테스트
- **계정 · 커뮤니티 · 랭킹 · 성장 시스템**
  - Supabase Auth + PostgreSQL 14개 테이블 + RLS + 서버 검증 RPC (`submit_play_record`)
  - 7종 스킨 × 6개 카테고리 (잠금 스킨 미리보기 가능, 착용 불가)
  - 10종 업적 & 반복 플레이 경험치 어뷰징 방지

## 실행 방법

```bash
npm install
# .env.example을 .env로 복사하고 필요한 키 입력
npm run dev       # Vite 프론트엔드(5173) + Express API 서버(8787) 동시 실행
```

개별 명령:
```bash
npm run dev:web   # 프론트엔드만 실행
npm run dev:api   # API 서버만 실행
npm test          # Vitest 단위 테스트
npm run typecheck # TypeScript 검사
npm run build     # 프로덕션 빌드 (dist/)
npm start         # 프로덕션 서버 실행 (dist/ + /api/*)
```

## 환경 변수 (`.env`)

| 변수명 | 공개 여부 | 설명 |
|---|---|---|
| `VITE_SUPABASE_URL` | 공개 | Supabase 프로젝트 URL |
| `VITE_SUPABASE_ANON_KEY` | 공개 | Supabase public anon key |
| `VITE_API_BASE_URL` | 공개 (선택) | 백엔드 서버 분리 배포 시 URL |
| `GEMINI_API_KEY` | **서버 전용** | Google AI Studio에서 발급한 Gemini API 키 (`VITE_` 접두사 금지) |
| `GEMINI_MODEL` | 서버 전용 | 1단계 곡 청취·분석 모델 (기본 `gemini-helium`) |
| `GEMINI_CHART_MODEL` | 서버 전용 (선택) | 2단계 고속 채보 생성 모델 (하이브리드 기본 `gemini-3.5-flash-lite`) |
| `GEMINI_THINKING_LEVEL` | 서버 전용 (선택) | `gemini-helium` 사고 강도 (기본 `MINIMAL`, `LOW`/`MEDIUM`/`HIGH` 조정 가능) |
| `PORT` | 서버 전용 | 기본 `8787` |
| `CORS_ORIGIN` | 서버 전용 | 기본 `http://localhost:5173` |

## Supabase 데이터베이스 설정

1. Supabase 프로젝트 생성 후 **SQL Editor**에서 아래 순서로 실행:
   - `supabase/migrations/001_initial_schema.sql` (14개 테이블, 인덱스, 트리거, RLS, `submit_play_record` RPC)
   - `supabase/seed.sql` (스킨 7종 및 업적 10종 시드)
2. Supabase Edge Function 사용 시:
   ```bash
   supabase secrets set GEMINI_API_KEY=YOUR_KEY
   supabase functions deploy analyze-audio-chart
   supabase functions deploy submit-play
   ```
3. Authentication → Providers에서 Email 로그인을 활성화하세요.
