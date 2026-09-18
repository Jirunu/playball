-- AlterTable
ALTER TABLE "nft_mints" ADD COLUMN     "mintAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "mintFailReason" VARCHAR(200),
ADD COLUMN     "mintRawTx" TEXT,
ADD COLUMN     "mintSignature" VARCHAR(132),
ADD COLUMN     "signatureDeadline" TIMESTAMPTZ(3),
ADD COLUMN     "signatureNonce" VARCHAR(78);
