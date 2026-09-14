/*
  Warnings:

  - You are about to drop the column `chainEventId` on the `pending_event_metadata` table. All the data in the column will be lost.

*/
-- DropIndex
DROP INDEX "pending_event_metadata_chainEventId_key";

-- AlterTable
ALTER TABLE "pending_event_metadata" DROP COLUMN "chainEventId";
