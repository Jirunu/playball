-- CreateTable
CREATE TABLE "chain_events" (
    "id" BIGSERIAL NOT NULL,
    "chainId" INTEGER NOT NULL,
    "blockNumber" BIGINT NOT NULL,
    "blockHash" TEXT NOT NULL,
    "txHash" TEXT NOT NULL,
    "logIndex" INTEGER NOT NULL,
    "address" TEXT NOT NULL,
    "eventName" TEXT NOT NULL,
    "args" JSONB NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chain_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "indexer_cursors" (
    "id" TEXT NOT NULL,
    "lastProcessedBlock" BIGINT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "indexer_cursors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "demo_items" (
    "id" TEXT NOT NULL,
    "committedCount" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "demo_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "chain_events_eventName_blockNumber_idx" ON "chain_events"("eventName", "blockNumber");

-- CreateIndex
CREATE INDEX "chain_events_blockNumber_logIndex_idx" ON "chain_events"("blockNumber", "logIndex");

-- CreateIndex
CREATE UNIQUE INDEX "chain_events_chainId_txHash_logIndex_key" ON "chain_events"("chainId", "txHash", "logIndex");
