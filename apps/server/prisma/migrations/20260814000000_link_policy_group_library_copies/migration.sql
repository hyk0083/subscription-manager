ALTER TABLE "PolicyGroup" ADD COLUMN "sourcePolicyGroupId" TEXT;

CREATE INDEX "PolicyGroup_sourcePolicyGroupId_idx"
  ON "PolicyGroup"("sourcePolicyGroupId");

ALTER TABLE "PolicyGroup"
  ADD CONSTRAINT "PolicyGroup_sourcePolicyGroupId_fkey"
  FOREIGN KEY ("sourcePolicyGroupId") REFERENCES "PolicyGroup"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
