-- CreateIndex
CREATE INDEX "bets_status_batchId_createdAt_idx" ON "bets"("status", "batchId", "createdAt");

-- CreateIndex
CREATE INDEX "point_transactions_direction_status_updatedAt_idx" ON "point_transactions"("direction", "status", "updatedAt");

-- CreateIndex
CREATE INDEX "point_transactions_direction_status_createdAt_idx" ON "point_transactions"("direction", "status", "createdAt");

-- CreateIndex
CREATE INDEX "raffle_entries_userId_createdAt_idx" ON "raffle_entries"("userId", "createdAt");
