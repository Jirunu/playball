-- 되돌리기 — Soft/Hard Balance 원장 모델 (S15P21A503-355)
--
-- 🔴 **Prisma 는 이 파일을 실행하지 않는다.** down 마이그레이션이라는 개념이 없다.
-- 운영자가 psql 로 직접 돌리는 파일이고, 돌리기 전에 아래 전제조건을 읽어야 한다.
--
-- ## 전제조건 — 미확정 Soft 가 남아 있으면 되돌릴 수 없다
--
-- 옛 `pointBalance` 는 **체인에 실재하는 확정 잔액**이었다. Soft 는 체인에 아직 없는
-- 포인트다. 그대로 합쳐 넣으면 체인에 없는 돈이 확정 잔액이 되고, 그 사용자의 다음
-- 인출이 온체인에서 거절된다.
--
-- 그래서 아래 순서를 지킨다.
--
--   1. 충전 API 를 막아 신규 Soft 유입을 멈춘다
--   2. 미확정 충전이 전부 확정 또는 실패로 정리될 때까지 기다린다 (softBalance = 0)
--   3. 이 파일을 실행한다
--
-- 2를 기다릴 수 없는 긴급 상황이면 Soft 를 버리는(회수하는) 선택이 남는다. 그 사용자들에게는
-- `REFUND_REQUIRED` 가 남고 운영이 결제 환불로 처리한다. 이때 **그 Soft 로 접수된 베팅이
-- 전부 죽는다.** 감수해야 하는 대가이고, 그래서 1~3 이 기본 절차다.
--
-- ## 마이그레이션 이력도 함께 지워야 한다
--
-- 이 파일만 돌리면 스키마는 옛 모양이 되지만 `_prisma_migrations` 에는 적용 기록이 남아,
-- 다음 `migrate deploy` 가 이 마이그레이션을 건너뛴다. 맨 아래 DELETE 가 그 기록을 지운다.

-- ─────────────────────────────────────────────────────────────
-- ① 전제조건 검사 — 통과하지 못하면 아무것도 하지 않는다
-- ─────────────────────────────────────────────────────────────

DO $$
DECLARE
  bad BIGINT;
BEGIN
  SELECT COUNT(*) INTO bad FROM "users" WHERE "softBalance" <> 0;
  IF bad > 0 THEN
    RAISE EXCEPTION
      '롤백 중단: 미확정 Soft 가 남은 사용자 %건. 충전을 막고 softBalance 가 0 이 될 때까지 기다릴 것', bad;
  END IF;
END $$;

-- ─────────────────────────────────────────────────────────────
-- ② pointBalance 복원 — 가용 베팅액이 곧 옛 pointBalance 다
-- ─────────────────────────────────────────────────────────────

ALTER TABLE "users" ADD COLUMN "pointBalance" BIGINT NOT NULL DEFAULT 0;

UPDATE "users"
   SET "pointBalance" = ("softBalance" - "softReserved")
                      + ("hardBalance" - "hardReserved");

-- ─────────────────────────────────────────────────────────────
-- ③ 새 컬럼 제거
-- ─────────────────────────────────────────────────────────────

ALTER TABLE "users"
  DROP COLUMN "softBalance",
  DROP COLUMN "hardBalance",
  DROP COLUMN "softReserved",
  DROP COLUMN "hardReserved";

ALTER TABLE "bets"
  DROP COLUMN "reservedSoft",
  DROP COLUMN "reservedHard";

ALTER TABLE "point_transactions"
  DROP COLUMN "softGranted",
  DROP COLUMN "reservedHard",
  DROP COLUMN "blockHash";

-- ─────────────────────────────────────────────────────────────
-- ④ 적용 기록 삭제 (위 주석 참고)
-- ─────────────────────────────────────────────────────────────

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20260908070142_soft_hard_balance';
