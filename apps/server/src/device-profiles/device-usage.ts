import { DeviceClient, DeviceDownload, PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";
import { inspectTemplate } from "./routing-format";

export const versionOf = (content: string) =>
  createHash("sha256").update(content).digest("hex").slice(0, 16);

export function downloadAgent(raw = "") {
  // Never persist arbitrary headers, addresses, URLs or credentials.
  return raw.slice(0, 256).match(/\b(?:openclash|clash-verge|clash\.meta|clash|mihomo|surge|stash|shadowrocket|curl|wget|mozilla)(?:\/v?\d{1,5}(?:\.\d{1,5}){0,3})?\b/i)?.[0] ?? "未知客户端";
}

export function fileStats(client: DeviceClient, content: string) {
  const version = versionOf(content);
  try {
    const info = inspectTemplate(client, content);
    return { version, nodes: info.nodes.length, groups: info.policies.length - 2, rules: info.rules.length };
  } catch {
    return { version };
  }
}

export function eventView({ deviceId, ...event }: DeviceDownload, current?: string) {
  return { ...event, isCurrent: current && event.version ? current === event.version : null };
}

export const successful = ["SENT", "VERIFIED", "NOT_MODIFIED"];

export async function summaries(db: PrismaClient, ids: string[]) {
  const rows = await db.deviceDownload.groupBy({
    by: ["deviceId", "status"], where: { deviceId: { in: ids } }, _count: true,
  });
  const totals = new Map<string, { total: number; success: number }>();
  for (const row of rows) {
    const counts = totals.get(row.deviceId) ?? { total: 0, success: 0 };
    counts.total += row._count;
    if (successful.includes(row.status)) counts.success += row._count;
    totals.set(row.deviceId, counts);
  }
  return totals;
}
