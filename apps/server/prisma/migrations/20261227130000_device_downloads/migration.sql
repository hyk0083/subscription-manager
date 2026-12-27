CREATE TABLE "DeviceDownload" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "deviceId" TEXT NOT NULL REFERENCES "DeviceProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "status" TEXT NOT NULL,
  "httpStatus" INTEGER NOT NULL,
  "agent" TEXT NOT NULL,
  "bytes" INTEGER NOT NULL,
  "version" TEXT,
  "nodes" INTEGER,
  "groups" INTEGER,
  "rules" INTEGER
);
CREATE INDEX "DeviceDownload_deviceId_createdAt_idx" ON "DeviceDownload"("deviceId", "createdAt");
