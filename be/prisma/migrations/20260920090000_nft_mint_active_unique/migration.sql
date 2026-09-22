-- 🔴 진행 중인 발행은 사용자당 하나다 (S15P21A503-758).
--
-- 기존 `nft_mints_user_pinned_unique`(S15P21A503-715)와 **축이 다르다.** 그쪽은
-- `WHERE "imageCid" IS NOT NULL` 이라 **핀을 마친 행**끼리만 겹치는 것을 막는다. 핀 전
-- 구간은 비어 있어서, 사용자가 업로드를 동시에 두 번 보내면 `GENERATING` 행이 둘 생기고
-- GPU 작업이 두 번 돈다. 이 인덱스가 그 구간을 막는다.
--
-- **범위는 "동시에 하나" 이지 "평생 하나" 가 아니다.** `FAILED`·`EXPIRED` 를 조건에서 빼
-- 두었으므로 생성이 실패하거나 30분이 지나 폐기된 사용자는 다시 올릴 수 있다 — ADR-0014 가
-- 대안 F(`userId @unique`)를 기각하며 정한 *"핀 전이면 몇 번이든 다시 시도할 수 있다"* 를
-- 그대로 지킨다.
--
-- `MINTING` 은 조건에 넣지 않는다. 관문이 `imageCid` 기록과 `MINTING` 전이를 **한
-- 트랜잭션**에서 하므로 `imageCid` 없는 `MINTING` 행은 존재할 수 없고, 그런 행은 기존
-- 인덱스가 이미 덮는다.
--
-- Prisma 스키마가 **부분 유니크를 표현하지 못해** 여기에 직접 쓴다. `claim_requests` 의
-- 미결 접수 유니크(S15P21A503-693, `WHERE "status" = 'ACCEPTED'`)와 같은 방식이다.
--
-- ⚠️ **상태 문자열 두 개가 여기에 박힌다.** 정본은 `@app/shared` 의 `NFT_MINT_STATUSES`
-- 이고, 그 값을 바꾸면 이 인덱스도 함께 고쳐야 한다. `claim_requests` 가 이미 같은 상태다.
CREATE UNIQUE INDEX "nft_mints_user_active_unique"
    ON "nft_mints" ("userId")
    WHERE "status" IN ('GENERATING', 'DECIDING');
