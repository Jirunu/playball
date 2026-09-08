-- CreateTable
CREATE TABLE "event_finalization_requests" (
    "id" BIGSERIAL NOT NULL,
    "chainEventId" VARCHAR(100) NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "winningOptionIndex" INTEGER,
    "chainId" INTEGER NOT NULL,
    "txHash" VARCHAR(66) NOT NULL,
    "nonce" INTEGER NOT NULL,
    "requestedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_finalization_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "event_finalization_requests_chainEventId_key" ON "event_finalization_requests"("chainEventId");
