-- CreateTable
CREATE TABLE "nft_mints" (
    "id" BIGSERIAL NOT NULL,
    "userId" BIGINT NOT NULL,
    "sourceImage" BYTEA,
    "generatedImage" BYTEA,
    "imageCid" VARCHAR(100),
    "pinataFileId" VARCHAR(64),
    "status" VARCHAR(20) NOT NULL,
    "spentMileage" BIGINT,
    "tokenId" BIGINT,
    "chainId" INTEGER,
    "txHash" VARCHAR(66),
    "logIndex" INTEGER,
    "blockNumber" BIGINT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "nft_mints_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "nft_mints_status_createdAt_idx" ON "nft_mints"("status", "createdAt");

-- AddForeignKey
ALTER TABLE "nft_mints" ADD CONSTRAINT "nft_mints_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 🔴 발행은 사용자당 1회다 (S15P21A503-715, ADR-0014).
--
-- 기준은 **행의 존재가 아니라 `imageCid` 의 존재**다. 생성 실패·폐기·만료로 행은 여러 개
-- 생기고, 사용자는 핀 전이면 몇 번이든 다시 시도할 수 있어야 한다. ADR-0014 가
-- `userId @unique`(대안 F)를 기각한 이유가 그것이다 — 행 하나가 기회를 영영 소모한다.
--
-- Prisma 스키마가 **부분 유니크를 표현하지 못해** 여기에 직접 쓴다.
-- `claim_requests` 의 미결 접수 유니크(S15P21A503-693)와 같은 방식이고, 더 거슬러
-- 올라가면 `users` 의 잔액 CHECK 제약(S15P21A503-445, ADR-0010)이 같은 이유로 여기 있다.
--
-- ⚠️ **`schema.prisma` 만 읽는 사람에게는 이 제약이 보이지 않는다.** `NftMint` 모델 주석에
-- 짝이 되는 설명을 남겨 두었다. 지우려면 이 파일을 봐야 한다.
--
-- 이 인덱스가 곧 파이프라인의 **관문**이다 — 핀 → `imageCid` 기록 → 체인 전송 순서에서
-- 두 번째가 여기이고, 통과한 행에서만 전송이 나가므로 이중 민팅이 성립하지 않는다.
CREATE UNIQUE INDEX "nft_mints_user_pinned_unique"
    ON "nft_mints" ("userId")
    WHERE "imageCid" IS NOT NULL;
