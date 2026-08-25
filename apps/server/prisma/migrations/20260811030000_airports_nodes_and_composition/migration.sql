CREATE TYPE "AirportStatus" AS ENUM ('ACTIVE', 'SYNCING', 'ERROR', 'DISABLED');
CREATE TYPE "AirportSyncStatus" AS ENUM ('SUCCESS', 'FAILED');
CREATE TYPE "ProxyNodeSourceType" AS ENUM ('AIRPORT', 'YAML_UPLOAD', 'MANUAL');
CREATE TYPE "ProxyNodeStatus" AS ENUM ('ACTIVE', 'DISABLED', 'STALE', 'UNKNOWN');
CREATE TYPE "SubscriptionRenderMode" AS ENUM ('LEGACY_FILE', 'NODE_POOL');
CREATE TYPE "SubscriptionFormat" AS ENUM ('CLASH_META', 'STASH');

ALTER TABLE "Subscription" ALTER COLUMN "filePath" DROP NOT NULL;
ALTER TABLE "Subscription" ADD COLUMN "renderMode" "SubscriptionRenderMode" NOT NULL DEFAULT 'LEGACY_FILE';
ALTER TABLE "Subscription" ADD COLUMN "format" "SubscriptionFormat" NOT NULL DEFAULT 'CLASH_META';
ALTER TABLE "Subscription" ADD COLUMN "renderConfig" JSONB;

CREATE TABLE "Airport" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "subscribeUrlCiphertext" TEXT NOT NULL,
  "urlFingerprint" TEXT NOT NULL,
  "status" "AirportStatus" NOT NULL DEFAULT 'ERROR',
  "remark" TEXT,
  "trafficTotal" BIGINT,
  "trafficUsed" BIGINT,
  "trafficRemaining" BIGINT,
  "trafficResetAt" TIMESTAMP(3),
  "planName" TEXT,
  "expireAt" TIMESTAMP(3),
  "lastSyncAt" TIMESTAMP(3),
  "lastSyncStatus" "AirportSyncStatus",
  "lastSyncError" TEXT,
  "deletedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Airport_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Airport_deletedAt_status_idx" ON "Airport"("deletedAt", "status");
CREATE INDEX "Airport_urlFingerprint_idx" ON "Airport"("urlFingerprint");

CREATE TABLE "AirportSyncLog" (
  "id" TEXT NOT NULL,
  "airportId" TEXT NOT NULL,
  "status" "AirportSyncStatus" NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL,
  "finishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "nodeCount" INTEGER NOT NULL DEFAULT 0,
  "skippedCount" INTEGER NOT NULL DEFAULT 0,
  "message" TEXT,
  CONSTRAINT "AirportSyncLog_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AirportSyncLog_airportId_finishedAt_idx" ON "AirportSyncLog"("airportId", "finishedAt");
ALTER TABLE "AirportSyncLog" ADD CONSTRAINT "AirportSyncLog_airportId_fkey" FOREIGN KEY ("airportId") REFERENCES "Airport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ProxyNode" (
  "id" TEXT NOT NULL,
  "sourceType" "ProxyNodeSourceType" NOT NULL,
  "sourceId" TEXT,
  "sourceKey" TEXT NOT NULL,
  "airportId" TEXT,
  "name" TEXT NOT NULL,
  "protocol" TEXT NOT NULL,
  "server" TEXT NOT NULL,
  "port" INTEGER NOT NULL,
  "region" TEXT,
  "country" TEXT,
  "configCiphertext" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "status" "ProxyNodeStatus" NOT NULL DEFAULT 'UNKNOWN',
  "lastSyncedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProxyNode_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProxyNode_sourceKey_fingerprint_key" ON "ProxyNode"("sourceKey", "fingerprint");
CREATE INDEX "ProxyNode_airportId_status_idx" ON "ProxyNode"("airportId", "status");
CREATE INDEX "ProxyNode_protocol_region_status_idx" ON "ProxyNode"("protocol", "region", "status");
ALTER TABLE "ProxyNode" ADD CONSTRAINT "ProxyNode_airportId_fkey" FOREIGN KEY ("airportId") REFERENCES "Airport"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "SubscriptionNode" (
  "subscriptionId" TEXT NOT NULL,
  "proxyNodeId" TEXT NOT NULL,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SubscriptionNode_pkey" PRIMARY KEY ("subscriptionId", "proxyNodeId")
);
CREATE INDEX "SubscriptionNode_proxyNodeId_idx" ON "SubscriptionNode"("proxyNodeId");
CREATE INDEX "SubscriptionNode_subscriptionId_sortOrder_idx" ON "SubscriptionNode"("subscriptionId", "sortOrder");
ALTER TABLE "SubscriptionNode" ADD CONSTRAINT "SubscriptionNode_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SubscriptionNode" ADD CONSTRAINT "SubscriptionNode_proxyNodeId_fkey" FOREIGN KEY ("proxyNodeId") REFERENCES "ProxyNode"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
