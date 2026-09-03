-- AlterTable
ALTER TABLE "pending_event_metadata" ADD COLUMN     "chainId" INTEGER,
ADD COLUMN     "txHash" VARCHAR(66);
