-- CreateIndex
CREATE UNIQUE INDEX "bets_walletAddress_nonce_key" ON "bets"("walletAddress", "nonce");
