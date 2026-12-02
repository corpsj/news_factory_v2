-- 보도자료 하나에 기사는 하나. 동시 실행 때 같은 기사가 두 번 저장되는 것을 막는다.
DROP INDEX IF EXISTS idx_articles_press_release_id;
CREATE UNIQUE INDEX idx_articles_press_release_id ON articles(press_release_id);
