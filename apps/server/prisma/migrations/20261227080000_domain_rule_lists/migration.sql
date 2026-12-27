CREATE TABLE "DomainRuleList" (
    "scope" TEXT NOT NULL PRIMARY KEY,
    "rules" JSONB NOT NULL,
    "updatedAt" DATETIME NOT NULL
);
