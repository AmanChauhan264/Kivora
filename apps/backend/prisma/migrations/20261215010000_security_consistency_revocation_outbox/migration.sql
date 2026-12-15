-- Kivora Migration: 20261215010000_security_consistency_revocation_outbox
-- Purpose: Establish PostgreSQL as the durable authority for session revocation,
-- tokenVersion cutoffs, individual JTI revocation, and transactional auth outbox events.

-- CreateEnum
CREATE TYPE "AuthOutboxStatus" AS ENUM ('PENDING', 'PROCESSED', 'FAILED');

-- AlterTable
ALTER TABLE "User"
ADD COLUMN "sessionsInvalidatedAt" TIMESTAMP(3),
ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "SessionFamily" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "isRevoked" BOOLEAN NOT NULL DEFAULT false,
    "revokedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SessionFamily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RevokedAccessToken" (
    "jti" TEXT NOT NULL,
    "userId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RevokedAccessToken_pkey" PRIMARY KEY ("jti")
);

-- CreateTable
CREATE TABLE "AuthOutboxEvent" (
    "id" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "AuthOutboxStatus" NOT NULL DEFAULT 'PENDING',
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "nextRetryAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AuthOutboxEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SessionFamily_userId_idx" ON "SessionFamily"("userId");

-- CreateIndex
CREATE INDEX "SessionFamily_isRevoked_idx" ON "SessionFamily"("isRevoked");

-- CreateIndex
CREATE INDEX "SessionFamily_expiresAt_idx" ON "SessionFamily"("expiresAt");

-- CreateIndex
CREATE INDEX "RevokedAccessToken_userId_idx" ON "RevokedAccessToken"("userId");

-- CreateIndex
CREATE INDEX "RevokedAccessToken_expiresAt_idx" ON "RevokedAccessToken"("expiresAt");

-- CreateIndex
CREATE INDEX "AuthOutboxEvent_status_nextRetryAt_idx" ON "AuthOutboxEvent"("status", "nextRetryAt");

-- CreateIndex
CREATE INDEX "AuthOutboxEvent_createdAt_idx" ON "AuthOutboxEvent"("createdAt");

-- Safe non-destructive backfill of existing RefreshToken families before adding FK
INSERT INTO "SessionFamily" ("id", "userId", "isRevoked", "revokedAt", "expiresAt", "createdAt", "updatedAt")
SELECT
    "familyId",
    MAX("userId") AS "userId",
    BOOL_AND("isRevoked") AS "isRevoked",
    CASE WHEN BOOL_AND("isRevoked") THEN MAX("updatedAt") ELSE NULL END AS "revokedAt",
    MAX("expiresAt") AS "expiresAt",
    MIN("createdAt") AS "createdAt",
    MAX("updatedAt") AS "updatedAt"
FROM "RefreshToken"
GROUP BY "familyId"
ON CONFLICT ("id") DO NOTHING;

-- AddForeignKey
ALTER TABLE "SessionFamily" ADD CONSTRAINT "SessionFamily_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefreshToken" ADD CONSTRAINT "RefreshToken_familyId_fkey" FOREIGN KEY ("familyId") REFERENCES "SessionFamily"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RevokedAccessToken" ADD CONSTRAINT "RevokedAccessToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
