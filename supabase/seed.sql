-- ============================================================================
-- BEATVERSE Seed Data — Skins & Achievements Catalog
-- ============================================================================

insert into public.skins (id, name, description, unlock_level, rarity, config) values
  ('default', '기본 스킨', 'BEATVERSE 시그니처 보라·시안 네온 밸런스 스타일', 1, 'common', '{"noteShape":"rounded"}'::jsonb),
  ('neon', '네온 스킨', '고대비 일렉트릭 마젠타 & 시안 아케이드 감성', 2, 'common', '{"noteShape":"pill"}'::jsonb),
  ('minimal', '미니멀 스킨', '가독성에 집중한 클린 모노크롬 디자인', 3, 'common', '{"noteShape":"bar"}'::jsonb),
  ('blue', '블루 스킨', '심해 사파이어와 아이스 블루 파장', 4, 'rare', '{"noteShape":"rounded"}'::jsonb),
  ('purple', '퍼플 스킨', '딥 바이올렛과 라벤더 오로라 테마', 5, 'rare', '{"noteShape":"diamond"}'::jsonb),
  ('cyber', '사이버 스킨', '샤프한 사이버펑크 라임·핫핑크 인터페이스', 7, 'epic', '{"noteShape":"sharp"}'::jsonb),
  ('glow', '글로우 스킨', '프리미엄 오로라 골드·로즈 발광 레전더리 스킨', 10, 'legendary', '{"noteShape":"pill"}'::jsonb)
on conflict (id) do update set
  name = excluded.name,
  description = excluded.description,
  unlock_level = excluded.unlock_level,
  rarity = excluded.rarity;

insert into public.achievements (id, code, title, description, xp_reward, category) values
  ('first_play', 'FIRST_PLAY', '첫 비트', 'BEATVERSE에서 첫 곡을 끝까지 플레이하세요.', 100, 'play'),
  ('first_clear', 'FIRST_CLEAR', '첫 클리어', '정확도 60% 이상으로 곡을 클리어하세요.', 150, 'play'),
  ('combo_100', 'COMBO_100', '리듬을 타다', '한 곡에서 100 콤보 이상 달성하세요.', 200, 'combo'),
  ('combo_300', 'COMBO_300', '플로우 상태', '한 곡에서 300 콤보 이상 달성하세요.', 350, 'combo'),
  ('combo_1000', 'COMBO_1000', '천재의 집중력', '누적 또는 단일 1,000 콤보를 달성하세요.', 600, 'combo'),
  ('full_combo', 'FULL_COMBO', '풀 콤보', 'MISS 없이 모든 노트를 성공적으로 처리하세요.', 300, 'skill'),
  ('expert_clear', 'EXPERT_CLEAR', '마스터 도전', '전문가(EXPERT) 난이도 곡을 클리어하세요.', 450, 'skill'),
  ('easy_all_clear', 'EASY_ALL_CLEAR', '워밍업 완료', '내장 곡의 쉬움(EASY) 난이도를 모두 클리어하세요.', 250, 'play'),
  ('ai_map_play', 'AI_MAP_PLAY', 'AI와 합주', 'AI가 생성한 맵을 플레이해 완료하세요.', 200, 'ai'),
  ('publish_map', 'PUBLISH_MAP', '차트 크리에이터', '직접 제작한 맵을 커뮤니티에 게시하세요.', 400, 'creator')
on conflict (id) do update set
  title = excluded.title,
  description = excluded.description,
  xp_reward = excluded.xp_reward;
