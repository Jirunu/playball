-- AlterTable
ALTER TABLE "pending_event_metadata" ADD COLUMN     "gameId" BIGINT;

-- CreateTable
CREATE TABLE "kbo_games" (
    "id" BIGSERIAL NOT NULL,
    "gameDate" DATE NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "awayTeam" VARCHAR(50) NOT NULL,
    "homeTeam" VARCHAR(50) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "bettingEventId" BIGINT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "kbo_games_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "kbo_games_bettingEventId_key" ON "kbo_games"("bettingEventId");

-- CreateIndex
CREATE INDEX "kbo_games_status_startsAt_idx" ON "kbo_games"("status", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "kbo_games_gameDate_awayTeam_homeTeam_key" ON "kbo_games"("gameDate", "awayTeam", "homeTeam");

-- AddForeignKey
ALTER TABLE "pending_event_metadata" ADD CONSTRAINT "pending_event_metadata_gameId_fkey" FOREIGN KEY ("gameId") REFERENCES "kbo_games"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kbo_games" ADD CONSTRAINT "kbo_games_bettingEventId_fkey" FOREIGN KEY ("bettingEventId") REFERENCES "betting_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;
