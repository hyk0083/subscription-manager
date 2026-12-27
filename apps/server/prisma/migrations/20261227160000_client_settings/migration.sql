ALTER TABLE "RoutingPlan" ADD COLUMN "network" JSONB NOT NULL DEFAULT '{}';

-- Preserve the previous output capabilities and credentials when switching to version labels.
UPDATE "DeviceProfile" SET "client" = CASE WHEN "enableVless" THEN 'SURGE_MAC' ELSE 'SURGE_IOS' END
WHERE "client" IN ('SURGE_MAC','SURGE_IOS');
UPDATE "DeviceProfile" SET "name" = CASE WHEN "enableVless" THEN 'Surge 新版' ELSE 'Surge 旧版' END
WHERE "client" IN ('SURGE_MAC','SURGE_IOS') AND "name" IN ('Surge Mac','Surge iOS');
