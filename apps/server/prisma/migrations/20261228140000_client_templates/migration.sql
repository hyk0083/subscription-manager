CREATE TABLE "ClientTemplate" (
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "client" TEXT NOT NULL,
  "templateCiphertext" TEXT NOT NULL,
  "sourceGroups" JSONB,
  "enableVless" BOOLEAN NOT NULL DEFAULT false,
  "updatedAt" DATETIME NOT NULL,
  PRIMARY KEY ("userId", "client")
);
