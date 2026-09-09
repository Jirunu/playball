-- AlterTable
ALTER TABLE "betting_events" ADD COLUMN     "rake" BIGINT,
ADD COLUMN     "totalPool" BIGINT,
ADD COLUMN     "winnerPool" BIGINT;
