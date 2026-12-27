CREATE TABLE "ManagedPolicyGroup" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "ownerId" TEXT REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "config" JSONB NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX "ManagedPolicyGroup_ownerId_name_key" ON "ManagedPolicyGroup"("ownerId","name");
CREATE UNIQUE INDEX "ManagedPolicyGroup_public_name" ON "ManagedPolicyGroup"("name") WHERE "ownerId" IS NULL;
