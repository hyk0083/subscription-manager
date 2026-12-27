import { DeviceClient } from "@prisma/client";
import { compatibilityReport } from "./routing-compatibility";

describe("compatibilityReport", () => {
  const airportRows = [
    { id: "active", status: "ACTIVE", lastSyncStatus: "SUCCESS", deletedAt: null },
    { id: "failed", status: "ERROR", lastSyncStatus: "FAILED", deletedAt: null },
    { id: "disabled", status: "DISABLED", lastSyncStatus: null, deletedAt: null },
  ];
  const configs: Record<string, Record<string, unknown>> = {
    anytls: { password: "never-return", "ech-opts": { enabled: true }, fingerprint: "chrome" },
    vision: { uuid: "12345678-1234-1234-1234-123456789abc", network: "tcp", tls: true, flow: "xtls-rprx-vision" },
    ws: { uuid: "12345678-1234-1234-1234-123456789abc", network: "ws", tls: true },
  };
  const nodeRows = [
    { airportId: "active", protocol: "anytls", configCiphertext: "anytls" },
    { airportId: "active", protocol: "vless", configCiphertext: "vision" },
    { airportId: "active", protocol: "vless", configCiphertext: "ws" },
    { airportId: "active", protocol: "hysteria2", configCiphertext: "broken" },
  ];
  const db = {
    airport: { findMany: jest.fn().mockResolvedValue(airportRows) },
    proxyNode: { findMany: jest.fn().mockResolvedValue(nodeRows) },
  };
  const crypto = {
    decrypt: jest.fn((value: string) => {
      if (value === "broken") throw new Error("secret should not escape");
      return JSON.stringify(configs[value]);
    }),
  };

  it("reports per-client skips and sanitized option names", async () => {
    const result = await compatibilityReport(db as never, crypto as never, [
      { id: "yaml", client: DeviceClient.STASH, sourceGroups: [{ airportId: "active" }] },
      { id: "surge", client: DeviceClient.SURGE_MAC, enableVless: true, sourceGroups: [{ airportId: "active" }] },
      { id: "ios", client: DeviceClient.SURGE_IOS, sourceGroups: [{ airportId: "active" }] },
    ]);

    expect(result.get("yaml")).toEqual({
      skipped: [{ protocol: "hysteria2", count: 1 }], warnings: [],
    });
    expect(result.get("surge")?.skipped).toEqual([
      { protocol: "hysteria2", count: 1 },
      { protocol: "vless", count: 1 },
    ]);
    expect(result.get("surge")?.warnings).toEqual(expect.arrayContaining([
      "部分节点配置无法读取，已跳过兼容性检查",
      "Surge 未映射 TLS 选项：ech-opts、fingerprint",
    ]));
    expect(result.get("ios")?.skipped).toEqual([
      { protocol: "hysteria2", count: 1 },
      { protocol: "vless", count: 2 },
    ]);
    expect(JSON.stringify([...result.values()])).not.toMatch(/never-return|secret should not escape|chrome/);
  });

  it("uses fixed source health warnings without exposing provider details", async () => {
    const result = await compatibilityReport(db as never, crypto as never, [
      { id: "health", client: DeviceClient.OPENCLASH, sourceGroups: [
        { airportId: "failed" }, { airportId: "disabled" }, { airportId: "missing" },
      ] },
      { id: "invalid", client: DeviceClient.OPENCLASH, sourceGroups: "private-url" },
    ]);
    expect(result.get("health")?.warnings).toEqual([
      "订阅源最近同步失败，当前可能使用上次成功的节点快照",
      "关联的订阅源没有可用节点",
      "关联的订阅源已停用",
      "关联的订阅源不存在",
    ]);
    expect(result.get("invalid")).toEqual({ skipped: [], warnings: ["设备订阅源绑定无效"] });
  });
});
