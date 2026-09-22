-- S15P21A503-902 — 알림 중복 방지 유니크 키 강화
--
-- 🔴 순서가 전부다. 유니크 인덱스(4)는 기존 중복이 남아 있으면 실패하므로,
--    반드시 백필(2)과 정리(3)를 먼저 끝낸 뒤에 만든다.
--
-- 🔴 **`BEGIN`/`COMMIT` 이 반드시 필요하다. Prisma 는 마이그레이션을 트랜잭션으로
--    감싸지 않는다** (실험으로 확인했다 — 뒤 문장이 실패해도 앞 문장은 커밋된 채 남는다).
--    감싸지 않으면 두 가지가 터진다.
--
--    ① 4)가 실패하면 1~3)만 적용된 **반쪽 상태**로 남는다. 제약은 없는데 3)의 DELETE 는
--       이미 실행됐다 — 되돌릴 수 없는 삭제만 하고 얻은 것이 없다.
--    ② 1)의 ACCESS EXCLUSIVE 락이 그 문장에서 바로 풀려, 3)과 4) 사이에 **아직 교체되지
--       않은 구버전 백엔드**가 중복을 INSERT 할 수 있다. 그러면 4)가 실패한다
--       (배포는 마이그레이션 컨테이너를 먼저 돌리고 백엔드를 나중에 바꾼다 —
--       `infra/deploy/deploy-compose.sh`).
--
--    한 트랜잭션으로 묶으면 1)의 락이 4)까지 유지돼 그 창 자체가 사라지고, 실패하면
--    전부 되돌아간다. PostgreSQL 은 DDL 도 트랜잭션 안에서 롤백된다.
BEGIN;

-- 1) 중복 판정 키를 가르는 칸. 기존 행은 전부 '' 로 채워진다.
--    NULL 이 아니라 '' 인 이유 — PostgreSQL 은 유니크 인덱스에서 NULL 을 서로 다르게 봐서,
--    nullable 이면 그 줄들에 제약이 아무것도 걸리지 않는다.
-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "dedupeKey" VARCHAR(78) NOT NULL DEFAULT '';

-- 2) 🔴 기존 BET_REJECTED 는 `id` 를 키로 채워 **서로 충돌하지 않게** 만든다.
--
--    베팅 재활용(S15P21A503-315)은 같은 `bets.id` 를 되살리므로 같은 3튜플의 알림 둘이
--    **정상적으로** 존재할 수 있다. 그런데 그 알림이 어느 시도(nonce)의 것이었는지는
--    재활용이 `bets.nonce` 를 이미 덮어써서 되짚을 수 없다 — 정상과 중복을 가를 근거가
--    남아 있지 않다. '' 로 두면 3) 이 정상 알림을 지운다.
--
--    앞으로 들어오는 줄은 그 시도의 `nonce` 를 넣으므로 `id::text` 와 겹치지 않는다.
UPDATE "notifications" SET "dedupeKey" = "id"::text WHERE "type" = 'BET_REJECTED';

-- 3) 나머지 네 종류의 실제 중복 제거 — 같은 키에서 **가장 오래된 줄만** 남긴다.
--    id 오름차순이 곧 시간순이라(BIGSERIAL) 목록 커서(-876)의 순서가 흔들리지 않는다.
--    한쪽만 읽은 상태였다면 읽은 쪽(먼저 온 줄)이 남아 안 읽음 개수가 늘지 않는다.
DELETE FROM "notifications" a
USING "notifications" b
WHERE a."id" > b."id"
  AND a."userId"    = b."userId"
  AND a."type"      = b."type"
  AND a."targetId"  = b."targetId"
  AND a."dedupeKey" = b."dedupeKey";

-- 4) 마지막 방어선. 적재는 `ON CONFLICT DO NOTHING` 으로만 들어온다
--    (`notification-log.ts` 의 `createMany({ skipDuplicates: true })`).
-- CreateIndex
CREATE UNIQUE INDEX "notifications_userId_type_targetId_dedupeKey_key" ON "notifications"("userId", "type", "targetId", "dedupeKey");

COMMIT;
