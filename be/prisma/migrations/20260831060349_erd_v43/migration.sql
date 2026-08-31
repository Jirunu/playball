/*
  Warnings:

  - You are about to drop the `demo_items` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropTable
DROP TABLE "demo_items";

-- CreateTable
CREATE TABLE "users" (
    "id" BIGSERIAL NOT NULL,
    "loginId" VARCHAR(50) NOT NULL,
    "passwordHash" VARCHAR(255) NOT NULL,
    "nickname" VARCHAR(50) NOT NULL,
    "role" VARCHAR(20) NOT NULL DEFAULT 'USER',
    "walletAddress" VARCHAR(42) NOT NULL,
    "pointBalance" BIGINT NOT NULL DEFAULT 0,
    "mileageBalance" BIGINT NOT NULL DEFAULT 0,
    "address" VARCHAR(255) NOT NULL,
    "email" VARCHAR(100) NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_contents" (
    "id" BIGSERIAL NOT NULL,
    "type" VARCHAR(30) NOT NULL,
    "eventId" BIGINT,
    "userId" BIGINT,
    "content" TEXT NOT NULL,
    "eventKey" BIGINT NOT NULL DEFAULT 0,
    "ownerKey" BIGINT NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ai_contents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pending_event_metadata" (
    "id" BIGSERIAL NOT NULL,
    "chainEventId" VARCHAR(100) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "labels" TEXT NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "createdBy" BIGINT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pending_event_metadata_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "betting_events" (
    "id" BIGSERIAL NOT NULL,
    "chainEventId" VARCHAR(100) NOT NULL,
    "category" VARCHAR(50) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "metadataHash" VARCHAR(66) NOT NULL,
    "minBet" BIGINT NOT NULL,
    "maxBet" BIGINT NOT NULL,
    "closesAt" TIMESTAMPTZ(3) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "winningOptionIndex" INTEGER,
    "settledAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),
    "createdBy" BIGINT NOT NULL,
    "chainId" INTEGER NOT NULL,
    "txHash" VARCHAR(66) NOT NULL,
    "logIndex" INTEGER NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "betting_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "betting_options" (
    "id" BIGSERIAL NOT NULL,
    "eventId" BIGINT NOT NULL,
    "optionIndex" INTEGER NOT NULL,
    "label" VARCHAR(100) NOT NULL,
    "chainId" INTEGER NOT NULL,
    "txHash" VARCHAR(66) NOT NULL,
    "logIndex" INTEGER NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "betting_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bets" (
    "id" BIGSERIAL NOT NULL,
    "eventId" BIGINT NOT NULL,
    "walletAddress" VARCHAR(42) NOT NULL,
    "userId" BIGINT NOT NULL,
    "optionIndex" INTEGER NOT NULL,
    "amount" BIGINT NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "signature" TEXT NOT NULL,
    "nonce" VARCHAR(78) NOT NULL,
    "deadline" TIMESTAMPTZ(3) NOT NULL,
    "batchId" BIGINT,
    "failReason" VARCHAR(255),
    "payoutAmount" BIGINT,
    "claimedAt" TIMESTAMPTZ(3),
    "claimTxHash" VARCHAR(66),
    "chainId" INTEGER,
    "txHash" VARCHAR(66),
    "logIndex" INTEGER,
    "blockNumber" BIGINT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "bets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "point_transactions" (
    "id" BIGSERIAL NOT NULL,
    "userId" BIGINT NOT NULL,
    "direction" VARCHAR(20) NOT NULL,
    "amount" BIGINT NOT NULL,
    "status" VARCHAR(30) NOT NULL,
    "signature" TEXT,
    "nonce" VARCHAR(78),
    "deadline" TIMESTAMPTZ(3),
    "failReason" VARCHAR(255),
    "chainId" INTEGER,
    "txHash" VARCHAR(66),
    "logIndex" INTEGER,
    "blockNumber" BIGINT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "point_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tx_batches" (
    "id" BIGSERIAL NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "chainId" INTEGER NOT NULL,
    "txHash" VARCHAR(66),
    "blockNumber" BIGINT,
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "submittedAt" TIMESTAMPTZ(3),
    "minedAt" TIMESTAMPTZ(3),
    "confirmedAt" TIMESTAMPTZ(3),
    "failReason" VARCHAR(255),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tx_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mileage_grants" (
    "id" BIGSERIAL NOT NULL,
    "betId" BIGINT NOT NULL,
    "userId" BIGINT NOT NULL,
    "amount" BIGINT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "mileage_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "raffle_events" (
    "id" BIGSERIAL NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "opensAt" TIMESTAMPTZ(3) NOT NULL,
    "closesAt" TIMESTAMPTZ(3) NOT NULL,
    "entryPrice" BIGINT NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "randomValue" VARCHAR(66),
    "formula" TEXT,
    "drawnAt" TIMESTAMPTZ(3),
    "createdBy" BIGINT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "raffle_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "raffle_prizes" (
    "id" BIGSERIAL NOT NULL,
    "raffleEventId" BIGINT NOT NULL,
    "rank" INTEGER NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "description" TEXT,
    "imageUrl" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "raffle_prizes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "raffle_entries" (
    "id" BIGSERIAL NOT NULL,
    "requestId" VARCHAR(36) NOT NULL,
    "raffleEventId" BIGINT NOT NULL,
    "userId" BIGINT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "raffle_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "raffle_winners" (
    "id" BIGSERIAL NOT NULL,
    "raffleEventId" BIGINT NOT NULL,
    "userId" BIGINT NOT NULL,
    "rank" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "raffle_winners_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_loginId_key" ON "users"("loginId");

-- CreateIndex
CREATE UNIQUE INDEX "users_nickname_key" ON "users"("nickname");

-- CreateIndex
CREATE UNIQUE INDEX "users_walletAddress_key" ON "users"("walletAddress");

-- CreateIndex
CREATE INDEX "ai_contents_eventId_type_idx" ON "ai_contents"("eventId", "type");

-- CreateIndex
CREATE INDEX "ai_contents_userId_type_idx" ON "ai_contents"("userId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "ai_contents_type_eventKey_ownerKey_key" ON "ai_contents"("type", "eventKey", "ownerKey");

-- CreateIndex
CREATE UNIQUE INDEX "pending_event_metadata_chainEventId_key" ON "pending_event_metadata"("chainEventId");

-- CreateIndex
CREATE UNIQUE INDEX "betting_events_chainEventId_key" ON "betting_events"("chainEventId");

-- CreateIndex
CREATE INDEX "betting_events_status_closesAt_idx" ON "betting_events"("status", "closesAt");

-- CreateIndex
CREATE INDEX "betting_events_createdAt_idx" ON "betting_events"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "betting_events_chainId_txHash_logIndex_key" ON "betting_events"("chainId", "txHash", "logIndex");

-- CreateIndex
CREATE UNIQUE INDEX "betting_options_eventId_optionIndex_key" ON "betting_options"("eventId", "optionIndex");

-- CreateIndex
CREATE INDEX "bets_eventId_status_batchId_idx" ON "bets"("eventId", "status", "batchId");

-- CreateIndex
CREATE INDEX "bets_userId_createdAt_idx" ON "bets"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "bets_batchId_idx" ON "bets"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "bets_eventId_walletAddress_key" ON "bets"("eventId", "walletAddress");

-- CreateIndex
CREATE UNIQUE INDEX "bets_chainId_txHash_logIndex_key" ON "bets"("chainId", "txHash", "logIndex");

-- CreateIndex
CREATE INDEX "point_transactions_userId_createdAt_idx" ON "point_transactions"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "point_transactions_chainId_txHash_logIndex_key" ON "point_transactions"("chainId", "txHash", "logIndex");

-- CreateIndex
CREATE UNIQUE INDEX "tx_batches_txHash_key" ON "tx_batches"("txHash");

-- CreateIndex
CREATE INDEX "tx_batches_status_createdAt_idx" ON "tx_batches"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "mileage_grants_betId_key" ON "mileage_grants"("betId");

-- CreateIndex
CREATE INDEX "mileage_grants_userId_createdAt_idx" ON "mileage_grants"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "raffle_events_status_closesAt_idx" ON "raffle_events"("status", "closesAt");

-- CreateIndex
CREATE UNIQUE INDEX "raffle_prizes_raffleEventId_rank_key" ON "raffle_prizes"("raffleEventId", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "raffle_entries_requestId_key" ON "raffle_entries"("requestId");

-- CreateIndex
CREATE INDEX "raffle_entries_raffleEventId_userId_idx" ON "raffle_entries"("raffleEventId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "raffle_winners_raffleEventId_userId_key" ON "raffle_winners"("raffleEventId", "userId");

-- AddForeignKey
ALTER TABLE "ai_contents" ADD CONSTRAINT "ai_contents_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "betting_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_contents" ADD CONSTRAINT "ai_contents_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pending_event_metadata" ADD CONSTRAINT "pending_event_metadata_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "betting_events" ADD CONSTRAINT "betting_events_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "betting_options" ADD CONSTRAINT "betting_options_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "betting_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bets" ADD CONSTRAINT "bets_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "betting_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bets" ADD CONSTRAINT "bets_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bets" ADD CONSTRAINT "bets_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "tx_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "point_transactions" ADD CONSTRAINT "point_transactions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mileage_grants" ADD CONSTRAINT "mileage_grants_betId_fkey" FOREIGN KEY ("betId") REFERENCES "bets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mileage_grants" ADD CONSTRAINT "mileage_grants_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raffle_events" ADD CONSTRAINT "raffle_events_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raffle_prizes" ADD CONSTRAINT "raffle_prizes_raffleEventId_fkey" FOREIGN KEY ("raffleEventId") REFERENCES "raffle_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raffle_entries" ADD CONSTRAINT "raffle_entries_raffleEventId_fkey" FOREIGN KEY ("raffleEventId") REFERENCES "raffle_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raffle_entries" ADD CONSTRAINT "raffle_entries_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raffle_winners" ADD CONSTRAINT "raffle_winners_raffleEventId_fkey" FOREIGN KEY ("raffleEventId") REFERENCES "raffle_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raffle_winners" ADD CONSTRAINT "raffle_winners_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
