-- CreateTable
CREATE TABLE "claim_requests" (
    "id" BIGSERIAL NOT NULL,
    "eventId" BIGINT NOT NULL,
    "walletAddress" VARCHAR(42) NOT NULL,
    "userId" BIGINT NOT NULL,
    "signature" TEXT NOT NULL,
    "nonce" VARCHAR(78) NOT NULL,
    "deadline" TIMESTAMPTZ(3) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "failReason" VARCHAR(255),
    "chainId" INTEGER,
    "txHash" VARCHAR(66),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "claim_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "claim_requests_status_deadline_idx" ON "claim_requests"("status", "deadline");

-- CreateIndex
CREATE INDEX "claim_requests_eventId_walletAddress_idx" ON "claim_requests"("eventId", "walletAddress");

-- AddForeignKey
ALTER TABLE "claim_requests" ADD CONSTRAINT "claim_requests_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "betting_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "claim_requests" ADD CONSTRAINT "claim_requests_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 🔴 미결 접수는 (이벤트, 지갑) 당 하나다 (S15P21A503-693).
--
-- Prisma 스키마가 **부분 유니크를 표현하지 못해** 여기에 직접 쓴다. `bets` 의 음수 금지
-- CHECK 제약(`..._balance_integrity_constraints`, S15P21A503-445)과 같은 방식이다.
--
-- 없으면 접수 둘이 쌓여 배출기가 **같은 수령을 두 번 보낸다** — 릴레이어 가스를 두 번
-- 태우고 둘 다 "처리 중" 으로 보인다. 예전에는 요청 안에서 즉시 보내 구조적으로
-- 불가능했던 일이고, 큐가 새로 들이는 위험이다.
--
-- ⚠️ `ACCEPTED` 에만 건다. 실패(FAILED)로 끝난 접수가 남아 있어도 사용자가 **새 서명으로
-- 다시 접수**할 수 있어야 한다 — 서명 마감(10분)이 지나면 그 길밖에 없다.
CREATE UNIQUE INDEX "claim_requests_event_wallet_pending_unique"
    ON "claim_requests" ("eventId", "walletAddress")
    WHERE "status" = 'ACCEPTED';
