-- 쓰기 비용을 줄이기 위해 앱이 실질적으로 쓰지 않는 보조 인덱스를 뺀다.
-- D1 무료 플랜은 인덱스 항목도 '쓴 행'으로 세므로, 행마다 인덱스 하나가 쓰기 한 번이다. (인덱스 삭제 자체는 쓰기 0)
--  - press_releases(source), press_releases(status): 관리자 목록의 선택 필터와 미처리 건 조회뿐이라 전체 훑기로도 충분하다.
--  - articles(category), articles(source): 선택 필터이고 목록은 (status, created_at) 인덱스로 최신순을 읽는다.
DROP INDEX IF EXISTS idx_press_releases_source;
DROP INDEX IF EXISTS idx_press_releases_status;
DROP INDEX IF EXISTS idx_articles_category;
DROP INDEX IF EXISTS idx_articles_source;
