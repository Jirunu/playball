-- Soft/Hard Balance 원장 모델 도입 (S15P21A503-355, ADR-0009)
--
-- `users.pointBalance` 한 칸을 네 칸(soft/hard × balance/reserved)으로 쪼개고,
-- 예약 출처를 `bets` 와 `point_transactions` 줄에 남긴다.
--
-- ## 순서가 곧 정확성이다
--
--   ① 컬럼 추가 → ② 백필(pointBalance 를 읽는다) → ③ 자기검증 → ④ pointBalance 제거
--
-- ④를 앞으로 옮기면 ②가 읽을 값이 사라져 **기존 사용자 전원의 잔액이 0 이 된다.**
-- ③은 ②가 옳았음을 증명하기 전에는 ④로 넘어가지 않게 하는 관문이다.
--
-- ## 왜 단순 대입이 아닌가
--
-- 지금의 `pointBalance` 는 **이미 예약분이 빠진 값**이다 — 접수가 즉시 차감하기 때문이다.
-- 새 모델은 총액(`hardBalance`)과 잠금(`hardReserved`)을 따로 두므로, 빼기 전 값을
-- 복원한 뒤 같은 금액을 다시 잠가야 가용액이 보존된다.
--
--   hardBalance  := pointBalance + 미결예약
--   hardReserved := 미결예약
--
-- ## Soft 는 전부 0 이다
--
-- 미확정 충전(`PAID`)은 지금 `pointBalance` 에 반영되지 않는다 — 잔액이 느는 지점이
-- 민팅 확정 하나뿐이라서다. 그래서 이관 시점의 Soft 는 0 이고, 떠 있던 `PAID` 줄의
-- `softGranted` 도 0 이다. 그러면 확정 때 `soft −= 0` · `hard += value` 가 되어
-- 옛 동작과 정확히 같아진다 — 옛 줄을 위한 특별 취급 코드가 필요 없다.
--
-- ## 롤백
--
-- 같은 폴더의 `rollback.sql` 에 있다. Prisma 는 down 마이그레이션을 실행하지 않으므로
-- **운영이 손으로 돌리는 파일**이고, 전제조건이 붙는다. 그 파일 첫머리를 읽을 것.

-- ─────────────────────────────────────────────────────────────
-- ① 컬럼 추가
-- ─────────────────────────────────────────────────────────────

ALTER TABLE "users"
  ADD COLUMN "softBalance"  BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "hardBalance"  BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "softReserved" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "hardReserved" BIGINT NOT NULL DEFAULT 0;

ALTER TABLE "bets"
  ADD COLUMN "reservedSoft" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "reservedHard" BIGINT NOT NULL DEFAULT 0;

ALTER TABLE "point_transactions"
  ADD COLUMN "softGranted"  BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "reservedHard" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "blockHash"    VARCHAR(66);

-- ─────────────────────────────────────────────────────────────
-- ② 백필
-- ─────────────────────────────────────────────────────────────

-- 사용자 집계. 미결 베팅(QUEUED)과 미결 인출(REQUESTED·BURNED)이 hardReserved 를 나눠 쓴다.
WITH pending AS (
  SELECT u."id" AS user_id,
         COALESCE(b.total, 0) + COALESCE(w.total, 0) AS reserved
  FROM "users" u
  LEFT JOIN (
    SELECT "userId", SUM("amount") AS total
    FROM "bets"
    WHERE "status" = 'QUEUED'
    GROUP BY "userId"
  ) b ON b."userId" = u."id"
  LEFT JOIN (
    SELECT "userId", SUM("amount") AS total
    FROM "point_transactions"
    WHERE "direction" = 'WITHDRAW' AND "status" IN ('REQUESTED', 'BURNED')
    GROUP BY "userId"
  ) w ON w."userId" = u."id"
)
UPDATE "users" u
   SET "hardBalance"  = u."pointBalance" + p.reserved,
       "hardReserved" = p.reserved
  FROM pending p
 WHERE p.user_id = u."id";

-- 예약 출처. 접수 시점에 Hard 만 있었으므로 전액 Hard 다.
UPDATE "bets"
   SET "reservedHard" = "amount",
       "reservedSoft" = 0
 WHERE "status" = 'QUEUED';

UPDATE "point_transactions"
   SET "reservedHard" = "amount"
 WHERE "direction" = 'WITHDRAW' AND "status" IN ('REQUESTED', 'BURNED');

-- softBalance · softReserved · softGranted 는 기본값 0 그대로 둔다 (위 주석 참고).

-- ─────────────────────────────────────────────────────────────
-- ③ 자기검증 — 하나라도 어긋나면 마이그레이션 전체를 되감는다
-- ─────────────────────────────────────────────────────────────

DO $$
DECLARE
  bad BIGINT;
BEGIN
  -- 가용액 불변: 이관이 사용자가 쓸 수 있는 금액을 바꾸지 않았는가.
  -- 이것이 티켓 완료 기준의 "중복 계산 없이 이관" 그 자체다.
  SELECT COUNT(*) INTO bad
    FROM "users"
   WHERE ("softBalance" - "softReserved") + ("hardBalance" - "hardReserved")
         <> "pointBalance";
  IF bad > 0 THEN
    RAISE EXCEPTION '이관 검증 실패: 가용액이 달라진 사용자 %건', bad;
  END IF;

  -- I1 · I2 — 가진 것보다 많이 잠글 수 없다.
  SELECT COUNT(*) INTO bad
    FROM "users"
   WHERE "softReserved" < 0 OR "softReserved" > "softBalance"
      OR "hardReserved" < 0 OR "hardReserved" > "hardBalance";
  IF bad > 0 THEN
    RAISE EXCEPTION '이관 검증 실패: 예약이 잔액을 넘는 사용자 %건 (I1/I2)', bad;
  END IF;

  -- I4 — softReserved = Σ(미결 bets.reservedSoft). 이관 시점에는 양변이 0 이다.
  SELECT COUNT(*) INTO bad
    FROM "users" u
   WHERE u."softReserved" <> COALESCE((
           SELECT SUM(b."reservedSoft") FROM "bets" b
            WHERE b."userId" = u."id" AND b."status" = 'QUEUED'
         ), 0);
  IF bad > 0 THEN
    RAISE EXCEPTION '이관 검증 실패: softReserved 가 베팅 합과 다른 사용자 %건 (I4)', bad;
  END IF;

  -- I5 — hardReserved = Σ(미결 bets.reservedHard) + Σ(미결 WITHDRAW reservedHard).
  SELECT COUNT(*) INTO bad
    FROM "users" u
   WHERE u."hardReserved" <> COALESCE((
           SELECT SUM(b."reservedHard") FROM "bets" b
            WHERE b."userId" = u."id" AND b."status" = 'QUEUED'
         ), 0) + COALESCE((
           SELECT SUM(p."reservedHard") FROM "point_transactions" p
            WHERE p."userId" = u."id" AND p."direction" = 'WITHDRAW'
              AND p."status" IN ('REQUESTED', 'BURNED')
         ), 0);
  IF bad > 0 THEN
    RAISE EXCEPTION '이관 검증 실패: hardReserved 가 예약 합과 다른 사용자 %건 (I5)', bad;
  END IF;
END $$;

-- ─────────────────────────────────────────────────────────────
-- ④ pointBalance 제거 — ②③이 끝난 뒤에만
-- ─────────────────────────────────────────────────────────────

ALTER TABLE "users" DROP COLUMN "pointBalance";
