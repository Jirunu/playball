-- 랭킹 집계의 기간 필터를 덮는 인덱스 (S15P21A503-795).
--
-- `fetchAggregates` 의 좁힘 조건은 `status = 'SETTLED' AND settledAt >= ? AND settledAt < ?`
-- 뿐이다. 기존 `betting_events_status_closesAt_idx` 는 둘째 칸이 달라 `status` 까지만
-- 쓰이고, 정산된 이벤트 전체를 읽은 뒤 `settledAt` 을 걸러야 했다. 일간처럼 창이 좁을수록
-- 버리는 줄이 많아진다.
--
-- 인덱스 추가만 하므로 되돌리기도 `DROP INDEX` 한 줄이고 기존 데이터를 건드리지 않는다.
CREATE INDEX "betting_events_status_settledAt_idx" ON "betting_events"("status", "settledAt");
