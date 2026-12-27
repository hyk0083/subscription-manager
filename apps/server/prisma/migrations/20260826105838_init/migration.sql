-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'USER',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "lastLoginAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Subscription" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "name" TEXT NOT NULL,
    "filePath" TEXT,
    "token" TEXT NOT NULL,
    "customSlug" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "renderMode" TEXT NOT NULL DEFAULT 'LEGACY_FILE',
    "format" TEXT NOT NULL DEFAULT 'UNIVERSAL',
    "renderConfig" JSONB,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "selectedRulePlanId" TEXT,
    CONSTRAINT "Subscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Subscription_selectedRulePlanId_fkey" FOREIGN KEY ("selectedRulePlanId") REFERENCES "RuleSet" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RuleSet" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "syncProvider" TEXT,
    "syncSources" JSONB,
    "lastSyncedAt" DATETIME,
    "lastSyncError" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'PLAN'
);

-- CreateTable
CREATE TABLE "SubscriptionPolicyGroup" (
    "subscriptionId" TEXT NOT NULL,
    "policyGroupId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY ("subscriptionId", "policyGroupId"),
    CONSTRAINT "SubscriptionPolicyGroup_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SubscriptionPolicyGroup_policyGroupId_fkey" FOREIGN KEY ("policyGroupId") REFERENCES "PolicyGroup" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PolicyGroup" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ruleSetId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'select',
    "nodeIds" JSONB,
    "regions" JSONB,
    "protocols" JSONB,
    "groupRefs" JSONB,
    "isFinal" BOOLEAN NOT NULL DEFAULT false,
    "sourcePolicyGroupId" TEXT,
    "testUrl" TEXT,
    "interval" INTEGER,
    "tolerance" INTEGER,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "PolicyGroup_ruleSetId_fkey" FOREIGN KEY ("ruleSetId") REFERENCES "RuleSet" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PolicyGroup_sourcePolicyGroupId_fkey" FOREIGN KEY ("sourcePolicyGroupId") REFERENCES "PolicyGroup" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TrafficRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "policyGroupId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "noResolve" BOOLEAN NOT NULL DEFAULT false,
    "dnsResolver" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "TrafficRule_policyGroupId_fkey" FOREIGN KEY ("policyGroupId") REFERENCES "PolicyGroup" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SubscriptionRuleSet" (
    "subscriptionId" TEXT NOT NULL,
    "ruleSetId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY ("subscriptionId", "ruleSetId"),
    CONSTRAINT "SubscriptionRuleSet_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SubscriptionRuleSet_ruleSetId_fkey" FOREIGN KEY ("ruleSetId") REFERENCES "RuleSet" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Airport" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "subscribeUrlCiphertext" TEXT NOT NULL,
    "urlFingerprint" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ERROR',
    "remark" TEXT,
    "syncIntervalMinutes" INTEGER NOT NULL DEFAULT 0,
    "trafficTotal" BIGINT,
    "trafficUsed" BIGINT,
    "trafficRemaining" BIGINT,
    "trafficResetAt" DATETIME,
    "planName" TEXT,
    "expireAt" DATETIME,
    "lastSyncAt" DATETIME,
    "lastSyncStatus" TEXT,
    "lastSyncError" TEXT,
    "deletedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "AirportSyncLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "airportId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "startedAt" DATETIME NOT NULL,
    "finishedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "nodeCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "message" TEXT,
    CONSTRAINT "AirportSyncLog_airportId_fkey" FOREIGN KEY ("airportId") REFERENCES "Airport" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ProxyNode" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceType" TEXT NOT NULL,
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
    "status" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "lastSyncedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ProxyNode_airportId_fkey" FOREIGN KEY ("airportId") REFERENCES "Airport" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SubscriptionNode" (
    "subscriptionId" TEXT NOT NULL,
    "proxyNodeId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "defaultSortOrder" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("subscriptionId", "proxyNodeId"),
    CONSTRAINT "SubscriptionNode_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SubscriptionNode_proxyNodeId_fkey" FOREIGN KEY ("proxyNodeId") REFERENCES "ProxyNode" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SubscriptionAirport" (
    "subscriptionId" TEXT NOT NULL,
    "airportId" TEXT NOT NULL,
    "syncMode" TEXT NOT NULL DEFAULT 'LEGACY',
    "syncRegions" JSONB,
    "syncNodeKeys" JSONB,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,

    PRIMARY KEY ("subscriptionId", "airportId"),
    CONSTRAINT "SubscriptionAirport_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SubscriptionAirport_airportId_fkey" FOREIGN KEY ("airportId") REFERENCES "Airport" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SubscriptionYamlSource" (
    "subscriptionId" TEXT NOT NULL,
    "sourceSubscriptionId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("subscriptionId", "sourceSubscriptionId"),
    CONSTRAINT "SubscriptionYamlSource_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SubscriptionYamlSource_sourceSubscriptionId_fkey" FOREIGN KEY ("sourceSubscriptionId") REFERENCES "Subscription" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SubscriptionActivity" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "subscriptionId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SubscriptionActivity_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SubscriptionAssignment" (
    "subscriptionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "assignedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("subscriptionId", "userId"),
    CONSTRAINT "SubscriptionAssignment_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SubscriptionAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SubscriptionAccessLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "subscriptionId" TEXT NOT NULL,
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SubscriptionAccessLog_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_token_key" ON "Subscription"("token");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_customSlug_key" ON "Subscription"("customSlug");

-- CreateIndex
CREATE UNIQUE INDEX "RuleSet_name_key" ON "RuleSet"("name");

-- CreateIndex
CREATE INDEX "RuleSet_syncProvider_idx" ON "RuleSet"("syncProvider");

-- CreateIndex
CREATE INDEX "SubscriptionPolicyGroup_subscriptionId_sortOrder_idx" ON "SubscriptionPolicyGroup"("subscriptionId", "sortOrder");

-- CreateIndex
CREATE INDEX "PolicyGroup_ruleSetId_sortOrder_idx" ON "PolicyGroup"("ruleSetId", "sortOrder");

-- CreateIndex
CREATE INDEX "PolicyGroup_sourcePolicyGroupId_idx" ON "PolicyGroup"("sourcePolicyGroupId");

-- CreateIndex
CREATE INDEX "TrafficRule_policyGroupId_sortOrder_idx" ON "TrafficRule"("policyGroupId", "sortOrder");

-- CreateIndex
CREATE INDEX "SubscriptionRuleSet_ruleSetId_idx" ON "SubscriptionRuleSet"("ruleSetId");

-- CreateIndex
CREATE INDEX "SubscriptionRuleSet_subscriptionId_sortOrder_idx" ON "SubscriptionRuleSet"("subscriptionId", "sortOrder");

-- CreateIndex
CREATE INDEX "Airport_deletedAt_status_idx" ON "Airport"("deletedAt", "status");

-- CreateIndex
CREATE INDEX "Airport_deletedAt_syncIntervalMinutes_idx" ON "Airport"("deletedAt", "syncIntervalMinutes");

-- CreateIndex
CREATE INDEX "Airport_urlFingerprint_idx" ON "Airport"("urlFingerprint");

-- CreateIndex
CREATE INDEX "AirportSyncLog_airportId_finishedAt_idx" ON "AirportSyncLog"("airportId", "finishedAt");

-- CreateIndex
CREATE INDEX "ProxyNode_airportId_status_idx" ON "ProxyNode"("airportId", "status");

-- CreateIndex
CREATE INDEX "ProxyNode_protocol_region_status_idx" ON "ProxyNode"("protocol", "region", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ProxyNode_sourceKey_fingerprint_key" ON "ProxyNode"("sourceKey", "fingerprint");

-- CreateIndex
CREATE INDEX "SubscriptionNode_proxyNodeId_idx" ON "SubscriptionNode"("proxyNodeId");

-- CreateIndex
CREATE INDEX "SubscriptionNode_subscriptionId_sortOrder_idx" ON "SubscriptionNode"("subscriptionId", "sortOrder");

-- CreateIndex
CREATE INDEX "SubscriptionAirport_airportId_idx" ON "SubscriptionAirport"("airportId");

-- CreateIndex
CREATE INDEX "SubscriptionYamlSource_sourceSubscriptionId_idx" ON "SubscriptionYamlSource"("sourceSubscriptionId");

-- CreateIndex
CREATE INDEX "SubscriptionActivity_subscriptionId_createdAt_idx" ON "SubscriptionActivity"("subscriptionId", "createdAt");

-- CreateIndex
CREATE INDEX "SubscriptionActivity_createdAt_idx" ON "SubscriptionActivity"("createdAt");

-- CreateIndex
CREATE INDEX "SubscriptionAssignment_userId_idx" ON "SubscriptionAssignment"("userId");

-- CreateIndex
CREATE INDEX "SubscriptionAccessLog_subscriptionId_createdAt_idx" ON "SubscriptionAccessLog"("subscriptionId", "createdAt");
