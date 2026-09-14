-- DropForeignKey
ALTER TABLE "ai_contents" DROP CONSTRAINT "ai_contents_userId_fkey";

-- DropIndex
DROP INDEX "ai_contents_type_eventKey_ownerKey_key";

-- DropIndex
DROP INDEX "ai_contents_userId_type_idx";

-- AlterTable
ALTER TABLE "ai_contents" DROP COLUMN "ownerKey",
DROP COLUMN "userId",
ADD COLUMN     "gameId" BIGINT,
ADD COLUMN     "gameKey" BIGINT NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "ai_contents_gameId_type_idx" ON "ai_contents"("gameId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "ai_contents_type_eventKey_gameKey_key" ON "ai_contents"("type", "eventKey", "gameKey");

-- AddForeignKey
ALTER TABLE "ai_contents" ADD CONSTRAINT "ai_contents_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "kbo_games"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
