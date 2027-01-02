-- ============================================================================
-- BEATVERSE Seed Data — Skins & Achievements Catalog
-- ============================================================================

insert into public.skins (id, name, description, unlock_level, rarity, config) values
  ('default', '기본', '스킨 미선택 시 적용되는 깔끔한 BEATVERSE 오리지널 반투명 레인', 1, 'common', '{"noteShape":"rounded","style":"classic_default"}'::jsonb),
  ('circuit', '사이버 펄스', '다크 메탈 프레임과 시안·마젠타 회로 라인이 어우러진 기어', 1, 'common', '{"noteShape":"rounded","style":"cyber_circuit"}'::jsonb),
  ('pastel', '파스텔 팝', '부드러운 파스텔 핑크·스카이블루 톤과 리본 포인트 기어', 1, 'common', '{"noteShape":"pill","style":"pastel_ribbon"}'::jsonb),
  ('neon', '레트로 웨이브', '신스웨이브 원근 그리드와 네온 핑크·시안 레일 기어', 2, 'common', '{"noteShape":"pill","style":"synthwave"}'::jsonb),
  ('minimal', '스튜디오 스틸', '브러시드 메탈 프레임과 아날로그 VU 미터 콘솔 기어', 3, 'common', '{"noteShape":"bar","style":"industrial"}'::jsonb),
  ('blue', '아이스 크리스탈', '맑은 얼음 결정과 실버 블루 광채의 크리스탈 기어', 4, 'rare', '{"noteShape":"diamond","style":"frost_crystal"}'::jsonb),
  ('purple', '미드나잇 골드', '깊은 밤하늘 별자리와 앤틱 골드 라인이 빛나는 기어', 5, 'rare', '{"noteShape":"diamond","style":"astral_gold"}'::jsonb),
  ('crimson', '블러썸 레드', '깊은 크림슨 프레임에 골드 장식과 꽃잎 포인트를 더한 기어', 6, 'rare', '{"noteShape":"rounded","style":"crimson_lacquer"}'::jsonb),
  ('cyber', '터미널 그린', '에메랄드 스캔라인과 디지털 와이어프레임 감성의 기어', 7, 'epic', '{"noteShape":"sharp","style":"matrix_hud"}'::jsonb),
  ('street', '어반 스트리트', '컬러풀한 그래피티와 비트에 울리는 트윈 스피커 기어', 8, 'epic', '{"noteShape":"bar","style":"street_graffiti"}'::jsonb),
  ('glow', '누아르 골드', '블랙 아치 프레임과 앰버 스테인드글라스 포인트의 레전드 기어', 10, 'legendary', '{"noteShape":"pill","style":"gothic_sanctuary"}'::jsonb)
on conflict (id) do update set
  name = excluded.name,
  description = excluded.description,
  unlock_level = excluded.unlock_level,
  rarity = excluded.rarity,
  config = excluded.config;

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
