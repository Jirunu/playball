-- 인출 논스 UNIQUE (S15P21A503-446, 감사 WD-01 · DB-04 · HND-06)
--
-- ## 왜 필요한가 — 이것이 없으면 인덱서가 영구히 멈춘다
--
-- 사용자가 인출 버튼을 두 번 누르면 서명된 페이로드가 그대로 재전송된다. 논스도 같고
-- 서명도 유효하므로 앞단 검증은 두 번 다 통과해 REQUESTED 줄이 두 개 생긴다.
--
--   REQUESTED 두 줄
--     └─ 소각 로그 하나 도착
--          └─ indexer/handlers/withdraw.ts 의 updateMany where 에 두 줄이 모두 매칭
--               └─ 두 줄에 **같은** chainId·txHash·logIndex 를 쓴다
--                    └─ UNIQUE(chainId, txHash, logIndex) 위반 → P2002
--                         └─ 인덱서 틱 전체 롤백 → 커서 영구 정지
--
-- 걸리는 UNIQUE 는 논스 쪽이 아니라 **좌표 쪽**이다. 그리고 멈추는 것은 인출만이 아니다 —
-- 커서가 서면 충전 확정·베팅 확정·정산·수령이 전부 멈춘다.
--
-- ## CHARGE 줄은 왜 안 걸리는가
--
-- `nonce` 가 nullable 이고 PostgreSQL 은 NULL 을 서로 다른 값으로 취급한다. 충전 줄은
-- 논스가 없으므로 아무리 많아도 이 제약에 닿지 않는다 — `paymentId` UNIQUE 가 인출 줄을
-- 비껴가는 것과 정확히 같은 원리다(schema.prisma 의 그 컬럼 주석).
--
-- ## 되돌리기
--
-- `DROP INDEX "point_transactions_userId_nonce_key";` 한 줄이고 전제조건이 없다.
-- 그래서 rollback.sql 을 따로 두지 않았다 — 20260908070142_soft_hard_balance 가 그 파일을
-- 둔 것은 데이터 이관이 있어 되돌리는 순서가 정확성을 좌우했기 때문이다.

-- ─────────────────────────────────────────────────────────────
-- ① 선행 검사 — 기존 중복이 있으면 아무것도 하지 않는다
-- ─────────────────────────────────────────────────────────────
--
-- 자동으로 정리하지 않는다. 중복 두 줄 중 어느 것이 살아야 하는지는 예약·체인 좌표·상태를
-- 함께 봐야 정해지고, 마이그레이션이 임의로 고르면 **사용자 돈이 걸린 판단을 조용히 내리는
-- 것**이 된다. 사람이 보고 정한다.
--
-- 예외 메시지에 조사용 질의를 그대로 실어 둔다 — 실패한 사람이 로그에서 복사해 psql 에
-- 바로 붙여 넣을 수 있어야 한다.

DO $$
DECLARE
  dup BIGINT;
BEGIN
  SELECT COUNT(*) INTO dup FROM (
    SELECT "userId", "nonce"
      FROM "point_transactions"
     WHERE "nonce" IS NOT NULL
     GROUP BY "userId", "nonce"
    HAVING COUNT(*) > 1
  ) d;

  IF dup > 0 THEN
    RAISE EXCEPTION
      '마이그레이션 중단: (userId, nonce) 중복 %건 발견. 확인 질의: SELECT "userId", "nonce", COUNT(*), array_agg(id ORDER BY id) FROM "point_transactions" WHERE "nonce" IS NOT NULL GROUP BY "userId", "nonce" HAVING COUNT(*) > 1;', dup;
  END IF;
END $$;

-- ─────────────────────────────────────────────────────────────
-- ② 제약 추가
-- ─────────────────────────────────────────────────────────────

CREATE UNIQUE INDEX "point_transactions_userId_nonce_key"
    ON "point_transactions"("userId", "nonce");
