import { DeviceClient } from "@prisma/client";
import { DeviceCatalogService } from "./device-catalog.service";

describe("DeviceCatalogService", () => {
  const updatedAt = new Date("2026-12-27T00:00:00Z");
  const rows = [
    {
      id: "openclash",
      name: "Home OpenClash",
      client: DeviceClient.OPENCLASH,
      token: "a".repeat(43),
      rules: [{ domain: "device.example", match: "DOMAIN", policy: "DIRECT" }],
      templateCiphertext: "yaml-ciphertext",
      createdAt: updatedAt,
      updatedAt,
    },
    {
      id: "surge",
      name: "Harry Surge Mac",
      client: DeviceClient.SURGE_MAC,
      token: "b".repeat(43),
      rules: [],
      templateCiphertext: "surge-ciphertext",
      createdAt: updatedAt,
      updatedAt,
    },
  ];
  const yaml = `proxies:
  - name: 🇭🇰 HK One
    type: anytls
    server: secret.example
    port: 443
    password: do-not-return
proxy-groups:
  - name: Proxy
    type: select
    proxies: [🇭🇰 HK One]
rules:
  - MATCH,Proxy
`;
  const surge = `[General]
ipv6 = false

[Proxy]
🇭🇰 HK One = anytls, secret.example, 443, password=do-not-return

[Proxy Group]
Proxy = select, 🇭🇰 HK One

[Rule]
FINAL,Proxy
`;
  const prisma = {
    deviceProfile: { findMany: jest.fn().mockResolvedValue(rows) },
    domainRuleList: {
      findMany: jest.fn().mockResolvedValue([
        { scope: "user:harry", rules: [{ domain: "personal.example", match: "DOMAIN", policy: "DIRECT" }] },
        { scope: "common", rules: [{ domain: "common.example", match: "DOMAIN-SUFFIX", policy: "REJECT" }] },
      ]),
    },
  };
  const crypto: { decrypt: jest.Mock<string, [string]> } = {
    decrypt: jest.fn((ciphertext: string): string =>
      ciphertext === "yaml-ciphertext" ? yaml : surge),
  };
  let service: DeviceCatalogService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.deviceProfile.findMany.mockResolvedValue(rows);
    service = new DeviceCatalogService(prisma as never, crypto as never, {current: async (row:any)=>({rows:[...row.rules, {}, {}],groups:[]})} as never);
  });

  it("lists enabled devices as airports without credentials", async () => {
    const result = await service.airportsForUser("harry");
    expect(prisma.deviceProfile.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: "harry", enabled: true } }),
    );
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      id: "openclash",
      nodeCount: 1,
      nodes: [{ name: "HK One", region: "香港", protocol: "anytls" }],
    });
    expect(JSON.stringify(result)).not.toContain("do-not-return");
    expect(JSON.stringify(result)).not.toContain("secret.example");
  });

  it("deduplicates stable node IDs across device formats and caches parsing", async () => {
    const first = await service.nodesForUser("harry");
    const second = await service.nodesForUser("harry");
    expect(first).toHaveLength(1);
    expect(second).toEqual(first);
    expect(crypto.decrypt).toHaveBeenCalledTimes(2);
  });

  it("returns device subscriptions with template, device, personal and common rule counts", async () => {
    const result = await service.subscriptionsForUser("harry");
    expect(result[0]).toMatchObject({
      id: "openclash",
      client: "OPENCLASH",
      status: "ACTIVE",
      stats: { proxies: 1, proxyGroups: 1, rules: 4 },
    });
    expect(result[1]).toMatchObject({
      client: "SURGE_MAC",
      stats: { proxies: 1, proxyGroups: 1, rules: 3 },
    });
  });

  it("keeps invalid legacy templates visible with empty metadata", async () => {
    crypto.decrypt.mockImplementationOnce(() => "invalid: [");
    const result = await service.airportsForUser("harry");
    expect(result[0]).toMatchObject({ id: "openclash", nodeCount: 0, nodes: [] });
  });
});
