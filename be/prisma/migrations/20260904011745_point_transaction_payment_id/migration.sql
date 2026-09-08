-- AlterTable
ALTER TABLE "point_transactions" ADD COLUMN     "paymentId" VARCHAR(64);

-- CreateIndex
CREATE UNIQUE INDEX "point_transactions_paymentId_key" ON "point_transactions"("paymentId");
