CREATE TABLE "RoutingPlan" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "userId" TEXT REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "rules" JSONB NOT NULL,
  "fallback" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "history" JSONB NOT NULL DEFAULT '[]',
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "RoutingPlan_userId_idx" ON "RoutingPlan"("userId");
ALTER TABLE "DeviceProfile" ADD COLUMN "planId" TEXT REFERENCES "RoutingPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "DeviceProfile_planId_idx" ON "DeviceProfile"("planId");

-- Preserve already-issued links. Every existing link starts with an independent child.
INSERT INTO RoutingPlan (id,name,rules)
SELECT 'master','总规则',json_group_array(json_object(
  'id','common-'||r.key,'name',json_extract(r.value,'$.domain'),'enabled',json('true'),
  'action',json_object('type',json_extract(r.value,'$.policy')),
  'flows',json_array(json_object('match',json_extract(r.value,'$.match'),'domain',json_extract(r.value,'$.domain'))),
  'refs',json('[]'),'excluded',json('[]')
)) FROM DomainRuleList d, json_each(d.rules) r WHERE d.scope='common';
INSERT INTO RoutingPlan (id,userId,name,rules)
SELECT 'p-'||d.id,d.userId,d.name,(
  SELECT json_group_array(json_object(
    'id','local-'||layer||'-'||idx,'name',json_extract(entry,'$.domain'),'enabled',json('true'),
    'action',json_object('type',json_extract(entry,'$.policy')),
    'flows',json_array(json_object('match',json_extract(entry,'$.match'),'domain',json_extract(entry,'$.domain'))),
    'refs',json('[]'),'excluded',json('[]')
  )) FROM (
    SELECT value AS entry,key AS idx,0 AS layer FROM json_each(d.rules)
    UNION ALL
    SELECT r.value,r.key,1 FROM DomainRuleList l,json_each(l.rules) r WHERE l.scope='user:'||d.userId
    AND NOT EXISTS (SELECT 1 FROM json_each(d.rules) x
       WHERE json_extract(x.value,'$.match')=json_extract(r.value,'$.match')
       AND json_extract(x.value,'$.domain')=json_extract(r.value,'$.domain'))
    ORDER BY layer,idx
  )
) FROM DeviceProfile d;
UPDATE DeviceProfile SET planId='p-'||id, rules='[]';
ALTER TABLE "DeviceProfile" ADD COLUMN "enableVless" BOOLEAN NOT NULL DEFAULT false;
UPDATE DeviceProfile SET enableVless=1 WHERE client='SURGE_MAC';
