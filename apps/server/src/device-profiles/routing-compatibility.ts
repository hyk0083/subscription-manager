import { DeviceClient } from "@prisma/client";
import { PrismaService } from "../prisma.service";
import { SecretCryptoService } from "../security/secret-crypto.service";
import { canRenderVless } from "./replace-airport";

type DeviceInput = {
  id: string;
  client: DeviceClient;
  sourceGroups: unknown;
  enableVless?: boolean;
};
type CompatibilityResult = {
  skipped: { protocol: string; count: number }[];
  warnings: string[];
};
type Binding = { airportId: string };

const yamlClients = new Set<DeviceClient>([
  DeviceClient.OPENCLASH,
  DeviceClient.CLASH_VERGE,
  DeviceClient.STASH,
  DeviceClient.SHADOWROCKET,
]);
const yamlProtocols = new Set(["anytls", "ss", "vmess", "vless", "trojan"]);
const importantTlsOptions = new Set([
  "alpn",
  "client-fingerprint",
  "ech-opts",
  "fingerprint",
  "reality-opts",
]);
function bindings(value: unknown): Binding[] | undefined {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value)) return undefined;
  const ids = new Set<string>();
  const result: Binding[] = [];
  for (const item of value) {
    const airportId = item?.airportId;
    if (typeof airportId !== "string" || !airportId || ids.has(airportId))
      return undefined;
    ids.add(airportId);
    result.push({ airportId });
  }
  return result;
}
const addWarning = (result: CompatibilityResult, warning: string) => {
  if (!result.warnings.includes(warning)) result.warnings.push(warning);
};
const addSkipped = (
  counts: Map<string, number>,
  protocol: string,
) => counts.set(protocol, (counts.get(protocol) || 0) + 1);

export async function compatibilityReport(
  db: PrismaService,
  crypto: SecretCryptoService,
  devices: DeviceInput[],
): Promise<Map<string, CompatibilityResult>> {
  const reports = new Map<string, CompatibilityResult>();
  const links = new Map<string, Binding[]>();
  for (const device of devices) {
    const result = { skipped: [], warnings: [] };
    reports.set(device.id, result);
    const value = bindings(device.sourceGroups);
    if (value) links.set(device.id, value);
    else addWarning(result, "设备订阅源绑定无效");
  }
  const airportIds = [...new Set([...links.values()].flat().map(link => link.airportId))];
  if (!airportIds.length) return reports;

  const [airports, nodes] = await Promise.all([
    db.airport.findMany({
      where: { id: { in: airportIds } },
      select: {
        id: true,
        status: true,
        lastSyncStatus: true,
        deletedAt: true,
      },
    }),
    db.proxyNode.findMany({
      where: {
        airportId: { in: airportIds },
        sourceType: "AIRPORT",
        status: "ACTIVE",
      },
      select: { airportId: true, protocol: true, configCiphertext: true },
    }),
  ]);
  const airportsById = new Map(airports.map(airport => [airport.id, airport]));
  const nodesByAirport = new Map<string, typeof nodes>();
  for (const node of nodes) {
    if (!node.airportId) continue;
    const group = nodesByAirport.get(node.airportId) || [];
    group.push(node);
    nodesByAirport.set(node.airportId, group);
  }

  for (const device of devices) {
    const result = reports.get(device.id)!;
    const skipped = new Map<string, number>();
    const optionNames = new Set<string>();
    for (const link of links.get(device.id) || []) {
      const airport = airportsById.get(link.airportId);
      if (!airport) {
        addWarning(result, "关联的订阅源不存在");
        continue;
      }
      if (airport.deletedAt) addWarning(result, "关联的订阅源已删除");
      if (airport.status === "DISABLED") addWarning(result, "关联的订阅源已停用");
      if (airport.status === "ERROR" || airport.lastSyncStatus === "FAILED")
        addWarning(result, "订阅源最近同步失败，当前可能使用上次成功的节点快照");
      const linkedNodes = nodesByAirport.get(link.airportId) || [];
      if (!linkedNodes.length) addWarning(result, "关联的订阅源没有可用节点");
      for (const node of linkedNodes) {
        const protocol = String(node.protocol || "unknown").toLowerCase();
        if (yamlClients.has(device.client)) {
          if (!yamlProtocols.has(protocol)) addSkipped(skipped, protocol);
          continue;
        }
        let config: Record<string, unknown> | undefined;
        try {
          const value = JSON.parse(crypto.decrypt(node.configCiphertext));
          if (value && typeof value === "object" && !Array.isArray(value)) config = value;
        } catch {
          addWarning(result, "部分节点配置无法读取，已跳过兼容性检查");
        }
        const supported = protocol === "anytls" ||
          (protocol === "vless" && device.enableVless === true && config && canRenderVless(config));
        if (!supported) {
          addSkipped(skipped, protocol);
          continue;
        }
        if (config)
          for (const key of Object.keys(config))
            if (importantTlsOptions.has(key)) optionNames.add(key);
      }
    }
    result.skipped = [...skipped.entries()]
      .map(([protocol, count]) => ({ protocol, count }))
      .sort((left, right) => left.protocol.localeCompare(right.protocol));
    if (optionNames.size)
      addWarning(
        result,
        `Surge 未映射 TLS 选项：${[...optionNames].sort().join("、")}`,
      );
  }
  return reports;
}
