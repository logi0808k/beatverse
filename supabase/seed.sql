-- ============================================================================
-- BEATVERSE Seed Data — Skins & Achievements Catalog
-- ============================================================================

insert into public.skins (id, name, description, unlock_level, rarity, config) values
  ('default', '사이버 서킷', '다크 티타늄 샤시와 시안·마젠타 회로 패턴이 어우러진 BEATVERSE 기본 기어', 1, 'common', '{"noteShape":"rounded","style":"cyber_circuit"}'::jsonb),
  ('pastel', '파스텔 리본', '파스텔 핑크·스카이블루 아케이드 프레임과 별·하트 참이 반짝이는 팝 기어', 1, 'common', '{"noteShape":"pill","style":"pastel_ribbon"}'::jsonb),
  ('neon', '네온 웨이브', '레트로 신스웨이브 원근 그리드와 카세트 이퀄라이저 사이드 레일 아케이드 기어', 2, 'common', '{"noteShape":"pill","style":"synthwave"}'::jsonb),
  ('minimal', '인더스트리얼 스틸', '브러시드 건메탈 리벳 프레임과 아날로그 VU 미터, 따뜻한 앰버 판정선의 프로 콘솔', 3, 'common', '{"noteShape":"bar","style":"industrial"}'::jsonb),
  ('blue', '프로스트 크리스탈', '얼음 결정 세공 프레임과 사파이어 빙하 광채가 흐르는 크리스탈 기어', 4, 'rare', '{"noteShape":"diamond","style":"frost_crystal"}'::jsonb),
  ('purple', '아스트랄 천체', '깊은 밤하늘 별자리 궤도와 앤틱 골드 초승달 프레임의 천체 관측 기어', 5, 'rare', '{"noteShape":"diamond","style":"astral_gold"}'::jsonb),
  ('crimson', '홍매 자개', '붉은 옻칠 목재 프레임에 금박 장식과 매화·구름 문양을 수놓은 동양풍 기어', 6, 'rare', '{"noteShape":"rounded","style":"crimson_lacquer"}'::jsonb),
  ('cyber', '매트릭스 터미널', '전술 스캔라인과 형광 에메랄드 터미널 와이어프레임으로 무장한 해커 HUD 기어', 7, 'epic', '{"noteShape":"sharp","style":"matrix_hud"}'::jsonb),
  ('street', '스트리트 붐박스', '그래피티 스플래시와 BPM에 맞춰 울리는 트윈 사이드 스피커의 스트리트 기어', 8, 'epic', '{"noteShape":"bar","style":"street_graffiti"}'::jsonb),
  ('glow', '고딕 생추어리', '다크 아이언워크 아치와 스테인드글라스 랜턴, 황금빛 성배 광채의 레전더리 기어', 10, 'legendary', '{"noteShape":"pill","style":"gothic_sanctuary"}'::jsonb)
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
