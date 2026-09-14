-- 잔액·예약 무결성을 DB 층에서 강제한다 (S15P21A503-445, 감사 DB-01 · DB-11, ADR-0010)
--
-- ## 왜 필요한가
--
-- ADR-0009 의 I1·I2 를 지키는 층이 **앱 코드 하나뿐**이었다. 마이그레이션 18개 전체에
-- CHECK 가 0건이고, 갱신은 전부 타입 검사 밖의 `$executeRaw` 다. 게다가 감산 세 곳
-- (`consumeReservation` · `releaseReservation` · `clawbackSoft`)에는 **하한 조건이 없다.**
--
--   한 번 어긋난다
--     └─ hardReserved 나 hardBalance 가 조용히 음수가 된다 (오류 없음)
--          └─ reserveForBet 의 LEAST(amount, hardBalance − hardReserved) 가 음수 h 를 낸다
--               └─ s = amount − h > amount  → Soft 를 실제보다 많이 잠근다
--                    └─ 회계가 갈라진 뒤에도 아무도 모른다
--
-- ## 규칙마다 검사 시점이 다르다 — 그래서 두 종류를 쓴다
--
-- | 규칙 | 언제 정당한가 | 수단 |
-- |---|---|---|
-- | 음수 금지 | **어느 시점에도** 정당하지 않다 | 즉시 `CHECK` |
-- | 예약 ≤ 잔액 (I1·I2) | 트랜잭션 **중간**에는 깨져도 된다 | **지연** 제약 트리거 |
--
-- 정책 354 §8-2 가 *"①②③ 사이의 중간 상태(잔액만 옮기고 rebalance 전)는 I1·I9 가 깨져
-- 있는 것이 정상이다. 같은 트랜잭션 안에서 회복되므로 커밋 시점에는 언제나 성립한다"* 로
-- 정해 두었다. `confirmToHard` 가 정확히 그 모양이다 — `softBalance -= softGranted` 를
-- 먼저 하고 `rebalanceReservations` 를 그 뒤에 부른다.
--
-- **그래서 상한을 즉시 CHECK 로 넣으면 정상 동작이 거부된다.** PostgreSQL 의 CHECK 는
-- DEFERRABLE 이 될 수 없으므로, 상한은 커밋 시점에 도는 제약 트리거로 간다.
--
-- ## Prisma 는 이 제약들을 모른다 — 그래서 CI 가 깨지지 않는다
--
-- CI 가 `prisma migrate diff --from-migrations ... --to-schema ... --exit-code` 로
-- 드리프트를 잡는데(Jenkinsfile.be.ci), Prisma 스키마 언어는 CHECK 도 트리거도 표현하지
-- 못한다. 그러면 드리프트로 잡히지 않나?
--
-- **돌려서 확인했다.** 마이그레이션 사본에 CHECK 를 하나 넣고 같은 명령을 걸었더니
-- `No difference detected.` · exit 0 이었다. diff 엔진은 CHECK 를 아예 보지 않는다.
--
-- ⚠️ 뒤집으면 **`schema.prisma` 만 읽는 사람에게는 이 제약들이 존재하지 않는다**는 뜻이다.
-- 해당 컬럼 옆에 주석을 남겨 두었다. 지우려면 이 파일을 봐야 한다.
--
-- ## 되돌리기
--
-- 전제조건 없는 DROP 뿐이라 `rollback.sql` 을 따로 두지 않았다
-- (`20260908070142_soft_hard_balance` 가 그 파일을 둔 것은 데이터 이관이 있어 되돌리는
-- 순서가 정확성을 좌우했기 때문이다).
--
--   DROP TRIGGER "users_reservation_bounds" ON "users";
--   DROP FUNCTION "check_user_balance_bounds"();
--   ALTER TABLE "users" DROP CONSTRAINT "users_softBalance_nonneg", ... ;

-- ─────────────────────────────────────────────────────────────
-- ① 선행 검사 — 위반이 있으면 아무것도 하지 않는다
-- ─────────────────────────────────────────────────────────────
--
-- 자동으로 고치지 않는다. 음수 잔액을 0 으로 올릴지 다른 칸에서 뺄지는 **사용자 돈이 걸린
-- 판단**이고, 마이그레이션이 조용히 정할 일이 아니다. 446 과 같은 방침이다.
--
-- 예외 메시지에 조사용 질의를 그대로 실어 둔다 — 실패한 사람이 로그에서 복사해 psql 에
-- 바로 붙여 넣을 수 있어야 한다.
--
-- 🔴 **상한 위반도 함께 센다.** 트리거는 기존 행을 검사하지 않는다. 이미 깨진 사용자를
-- 두고 지나가면 그 사람은 다음 갱신 때 영문 모르고 막힌다 — 지금 걸러야 한다.

DO $$
DECLARE
  bad BIGINT;
BEGIN
  -- 음수 — 잔액 4칸 · 예약 4칸
  SELECT COUNT(*) INTO bad FROM (
    SELECT "id" FROM "users"
     WHERE "softBalance" < 0 OR "hardBalance" < 0
        OR "softReserved" < 0 OR "hardReserved" < 0
    UNION ALL
    SELECT "id" FROM "bets"
     WHERE "reservedSoft" < 0 OR "reservedHard" < 0
    UNION ALL
    SELECT "id" FROM "point_transactions"
     WHERE "softGranted" < 0 OR "reservedHard" < 0
  ) t;
  IF bad > 0 THEN
    RAISE EXCEPTION
      '마이그레이션 중단: 음수 잔액·예약 %건. 확인 질의: SELECT ''users'' AS t, "id", "softBalance", "hardBalance", "softReserved", "hardReserved" FROM "users" WHERE "softBalance" < 0 OR "hardBalance" < 0 OR "softReserved" < 0 OR "hardReserved" < 0 UNION ALL SELECT ''bets'', "id", NULL, NULL, "reservedSoft", "reservedHard" FROM "bets" WHERE "reservedSoft" < 0 OR "reservedHard" < 0 UNION ALL SELECT ''point_transactions'', "id", NULL, NULL, "softGranted", "reservedHard" FROM "point_transactions" WHERE "softGranted" < 0 OR "reservedHard" < 0;', bad;
  END IF;

  -- 상한 (I1 · I2) — 아래 트리거가 강제할 규칙
  SELECT COUNT(*) INTO bad
    FROM "users"
   WHERE "softReserved" > "softBalance" OR "hardReserved" > "hardBalance";
  IF bad > 0 THEN
    RAISE EXCEPTION
      '마이그레이션 중단: 예약이 잔액을 넘는 사용자 %건 (I1/I2). 확인 질의: SELECT "id", "softBalance", "softReserved", "hardBalance", "hardReserved" FROM "users" WHERE "softReserved" > "softBalance" OR "hardReserved" > "hardBalance";', bad;
  END IF;

  -- 지갑 주소 대소문자 (감사 DB-11)
  SELECT COUNT(*) INTO bad
    FROM "users"
   WHERE "walletAddress" IS NOT NULL AND "walletAddress" <> lower("walletAddress");
  IF bad > 0 THEN
    RAISE EXCEPTION
      '마이그레이션 중단: 소문자가 아닌 지갑 주소 %건. 확인 질의: SELECT "id", "walletAddress" FROM "users" WHERE "walletAddress" IS NOT NULL AND "walletAddress" <> lower("walletAddress");', bad;
  END IF;
END $$;

-- ─────────────────────────────────────────────────────────────
-- ② 음수 금지 — 즉시 CHECK 8개
-- ─────────────────────────────────────────────────────────────
--
-- `NOT VALID` 를 쓰지 않는다. 그것은 *"기존 위반은 눈감는다"* 는 뜻이라 위 ①과 목적이
-- 어긋나고, 이 규모에서는 전체 스캔이 순식간이다.

ALTER TABLE "users"
  ADD CONSTRAINT "users_softBalance_nonneg"  CHECK ("softBalance"  >= 0),
  ADD CONSTRAINT "users_hardBalance_nonneg"  CHECK ("hardBalance"  >= 0),
  ADD CONSTRAINT "users_softReserved_nonneg" CHECK ("softReserved" >= 0),
  ADD CONSTRAINT "users_hardReserved_nonneg" CHECK ("hardReserved" >= 0);

ALTER TABLE "bets"
  ADD CONSTRAINT "bets_reservedSoft_nonneg" CHECK ("reservedSoft" >= 0),
  ADD CONSTRAINT "bets_reservedHard_nonneg" CHECK ("reservedHard" >= 0);

ALTER TABLE "point_transactions"
  ADD CONSTRAINT "point_transactions_softGranted_nonneg"  CHECK ("softGranted"  >= 0),
  ADD CONSTRAINT "point_transactions_reservedHard_nonneg" CHECK ("reservedHard" >= 0);

-- ─────────────────────────────────────────────────────────────
-- ③ 지갑 주소는 소문자로만 (감사 DB-11)
-- ─────────────────────────────────────────────────────────────
--
-- 가입이 소문자로 저장하고(`auth.service.ts`) 체인 파서가 로그의 체크섬 주소를 낮춰서
-- 조회한다. 한쪽이라도 대문자로 들어오면 **조회가 0건이 되는데 오류는 나지 않는다** —
-- 인덱서가 사용자를 못 찾고 조용히 지나간다.
--
-- 이 컬럼은 `String @unique` 라 **NOT NULL** 이다 — CHECK 가 NULL 을 통과시키는 성질은
-- 여기서는 쓸 자리가 없다. 모든 행이 실제로 검사된다.

ALTER TABLE "users"
  ADD CONSTRAINT "users_walletAddress_lowercase"
  CHECK ("walletAddress" = lower("walletAddress"));

-- ─────────────────────────────────────────────────────────────
-- ④ 예약 상한 (I1 · I2) — 커밋 시점 지연 제약 트리거
-- ─────────────────────────────────────────────────────────────
--
-- 🔴 **`NEW` 를 쓰면 안 된다. 이 파일에서 가장 틀리기 쉬운 지점이다.**
--
-- 지연된 AFTER ROW 트리거는 커밋 때 **큐에 쌓인 이벤트를 하나씩** 발화하고, 각 이벤트는
-- 그것을 큐에 넣은 **문장 시점의 튜플**을 들고 온다. 그래서 `NEW` 를 믿으면 §8-2 가
-- 정상이라고 정의한 중간 상태에서 그대로 터진다. 실측했다.
--
--   BEGIN;
--     UPDATE t SET a = 0;    -- 중간: a=0, b=0
--     UPDATE t SET b = 5;    -- 중간: a=0, b=5   ← 위반
--     UPDATE t SET a = 10;   -- 최종: a=10, b=5  ← 정상
--   COMMIT;
--
--   NEW 사용   → ERROR: b(5) > a(0)  — 중간 이미지로 터지고 롤백
--   재조회     → 커밋 성공. 그리고 커밋 시점에도 깨져 있으면 그때는 제대로 거부한다
--
-- 그래서 `NEW` 에서는 **`id` 만** 꺼내 쓰고 값은 반드시 다시 읽는다.
--
-- 대상은 `users` 뿐이다. I1·I2 는 한 행 안에서 닫히는 규칙이다. I4·I5(집계 = 행 합)는
-- 여러 테이블을 가로질러 성격이 다르고, 그쪽은 테스트 층(461)과 대사 잡(462)이 본다.
--
-- ## 🔴 재조직 되돌림은 I2 의 예외다 — 그래서 면제 스위치가 있다
--
-- 정책 §5-1 ⑤ 가 이렇게 정해 두었고 `ReorgService.revertConfirmed` 가 그대로 구현했다.
--
-- > ⚠️ 후속 베팅·인출을 자동으로 죽이지 않는다. 되돌림이 가용 Hard 를 줄여
-- > `hardReserved > hardBalance` 가 될 수 있는데, 재조직은 드물고 잘못 죽이면
-- > 되살릴 수 없다. 경고만 남긴다.
--
-- 체인이 되감기면 지갑에 있던 토큰이 실제로 사라지는데 그 돈에 걸린 베팅은 살려 둔다.
-- **그 순간 I2 는 진짜로 성립하지 않는다.** 트리거를 무조건 걸면 되돌림 트랜잭션 자체가
-- 커밋에서 거부되어 충전이 `COMPLETED` 로 남는다 — 막으려던 것보다 나쁘다
-- (전체 e2e 815건 중 이 한 건이 실제로 깨졌다).
--
-- 그래서 **그 한 경로만** 트랜잭션 안에서 스스로를 면제한다.
--
--   SET LOCAL app.allow_over_reservation = 'on';
--
-- `SET LOCAL` 이라 커밋·롤백과 함께 사라지고 다음 트랜잭션으로 새지 않는다(실측). 켜는
-- 곳은 `reorg.service.ts` 한 곳뿐이고, 그 밖의 모든 경로에서 I2 는 그대로 강제된다.

CREATE FUNCTION "check_user_balance_bounds"() RETURNS trigger AS $$
DECLARE
  u RECORD;
BEGIN
  -- 재조직 되돌림만 스스로를 면제한다 (위 주석). 두 번째 인자 true 는
  -- *"설정이 없으면 오류 대신 NULL"* 이다 — 평소에는 설정 자체가 없다.
  IF current_setting('app.allow_over_reservation', true) = 'on' THEN
    RETURN NULL;
  END IF;

  SELECT "softBalance", "hardBalance", "softReserved", "hardReserved"
    INTO u
    FROM "users"
   WHERE "id" = NEW."id";

  -- 같은 트랜잭션에서 지워졌다면 검사할 것이 없다.
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- I1 — Soft 예약은 Soft 잔액을 넘을 수 없다.
  IF u."softReserved" > u."softBalance" THEN
    RAISE EXCEPTION
      'I1 위반: softReserved(%) > softBalance(%) — userId=%',
      u."softReserved", u."softBalance", NEW."id";
  END IF;

  -- I2 — Hard 예약은 Hard 잔액을 넘을 수 없다.
  IF u."hardReserved" > u."hardBalance" THEN
    RAISE EXCEPTION
      'I2 위반: hardReserved(%) > hardBalance(%) — userId=%',
      u."hardReserved", u."hardBalance", NEW."id";
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER "users_reservation_bounds"
  AFTER INSERT OR UPDATE ON "users"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION "check_user_balance_bounds"();
