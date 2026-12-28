import {
  ProxyNodeSourceType,
  SubscriptionActivityType,
} from "@prisma/client";
import { ProxyNodesService } from "./proxy-nodes.service";

describe("ProxyNodesService source cleanup", () => {
  it("updates the existing airport node when the latest snapshot keeps its protocol and name", async () => {
    const tx = {
      proxyNode: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: "existing-node",
            name: "HK-01",
            protocol: "vless",
            fingerprint: "old-fingerprint",
            status: "ACTIVE",
            lastSyncedAt: new Date("2026-08-20T00:00:00.000Z"),
            updatedAt: new Date("2026-08-20T00:00:00.000Z"),
          },
        ]),
        update: jest.fn().mockResolvedValue(undefined),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue(undefined),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      subscriptionNode: {
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      subscriptionActivity: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
    const prisma = {
      proxyNode: {
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn().mockResolvedValue(undefined),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      subscriptionAirport: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((callback) => callback(tx)),
    };
    const service = new ProxyNodesService(
      prisma as any,
      { encrypt: jest.fn().mockReturnValue("encrypted") } as any,
      { fingerprint: jest.fn().mockReturnValue("new-fingerprint") } as any,
    );

    await service.upsertAirportNodes("airport-1", [{
      name: "HK-01",
      protocol: "vless" as const,
      server: "18.141.168.28",
      port: 443,
      config: { uuid: "new-uuid" },
      region: "香港",
      country: "香港",
    }]);

    expect(tx.proxyNode.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "existing-node" },
      data: expect.objectContaining({
        server: "18.141.168.28",
        fingerprint: "new-fingerprint",
        status: "ACTIVE",
      }),
    }));
    expect(tx.proxyNode.create).not.toHaveBeenCalled();
  });

  it("keeps the previous snapshot stale when the upstream renames the same connection", async () => {
    const tx = {
      proxyNode: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: "existing-node",
            name: "香港专线 01",
            protocol: "vless",
            server: "18.141.168.28",
            port: 443,
            region: "香港",
            country: "香港",
            configCiphertext: "old-encrypted",
            fingerprint: "same-fingerprint",
            status: "ACTIVE",
            lastSyncedAt: new Date("2026-08-20T00:00:00.000Z"),
            updatedAt: new Date("2026-08-20T00:00:00.000Z"),
          },
        ]),
        update: jest.fn().mockResolvedValue(undefined),
        create: jest.fn().mockResolvedValue(undefined),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      subscriptionNode: {
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      subscriptionActivity: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
    const prisma = {
      proxyNode: { findMany: jest.fn().mockResolvedValue([]) },
      subscriptionAirport: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((callback) => callback(tx)),
    };
    const service = new ProxyNodesService(
      prisma as any,
      { encrypt: jest.fn().mockReturnValue("encrypted") } as any,
      { fingerprint: jest.fn().mockReturnValue("same-fingerprint") } as any,
    );

    await service.upsertAirportNodes("airport-1", [{
      name: "HK IPLC 专线",
      protocol: "vless",
      server: "18.141.168.28",
      port: 443,
      config: { uuid: "unchanged-uuid" },
      region: "香港",
      country: "香港",
    }]);

    expect(tx.proxyNode.update).toHaveBeenCalledWith({
      where: { id: "existing-node" },
      data: { fingerprint: expect.stringMatching(/^removed:/), status: "STALE" },
    });
    expect(tx.proxyNode.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        name: "HK IPLC 专线",
        fingerprint: "same-fingerprint",
        status: "ACTIVE",
      }),
    });
  });

  it("marks missing airport nodes stale and preserves their subscription references", async () => {
    const tx = {
      proxyNode: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: "removed-node",
            name: "JP-01",
            protocol: "vless",
            fingerprint: "old-fingerprint",
            status: "ACTIVE",
            lastSyncedAt: null,
            updatedAt: new Date("2026-08-20T00:00:00.000Z"),
          },
        ]),
        update: jest.fn().mockResolvedValue(undefined),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn().mockResolvedValue(undefined),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      subscriptionNode: {
        findMany: jest.fn().mockResolvedValue([{ subscriptionId: "sub-1" }]),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      subscriptionActivity: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      proxyNode: {
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn().mockResolvedValue(undefined),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      subscriptionAirport: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((callback) => callback(tx)),
    };
    const service = new ProxyNodesService(
      prisma as any,
      { encrypt: jest.fn().mockReturnValue("encrypted") } as any,
      { fingerprint: jest.fn().mockReturnValue("new-fingerprint") } as any,
    );

    await service.upsertAirportNodes("airport-1", [{
      name: "HK-01",
      protocol: "vless",
      server: "18.141.168.28",
      port: 443,
      config: { uuid: "new-uuid" },
      region: "香港",
      country: "香港",
    }]);

    expect(tx.proxyNode.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["removed-node"] }, status: "ACTIVE" },
      data: { status: "STALE" },
    });
    expect(tx.subscriptionNode.deleteMany).not.toHaveBeenCalled();
    expect(tx.proxyNode.deleteMany).not.toHaveBeenCalled();
  });

  it("leaves user-retained nodes untouched when they remain absent upstream", async () => {
    const tx = {
      proxyNode: {
        findMany: jest.fn().mockResolvedValue([{
          id: "retained-node", name: "JP-01", protocol: "vless",
          fingerprint: "retained-fingerprint", status: "RETAINED",
          lastSyncedAt: null, updatedAt: new Date("2026-08-20T00:00:00.000Z"),
        }]),
        update: jest.fn(), updateMany: jest.fn(), create: jest.fn(), deleteMany: jest.fn(),
      },
      subscriptionNode: { findMany: jest.fn(), createMany: jest.fn(), deleteMany: jest.fn() },
      subscriptionActivity: { createMany: jest.fn() },
    };
    const prisma = {
      proxyNode: { findMany: jest.fn().mockResolvedValue([]) },
      subscriptionAirport: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((callback) => callback(tx)),
    };
    const service = new ProxyNodesService(
      prisma as any,
      { encrypt: jest.fn().mockReturnValue("encrypted") } as any,
      { fingerprint: jest.fn().mockReturnValue("new-fingerprint") } as any,
    );

    await service.upsertAirportNodes("airport-1", [{
      name: "HK-01", protocol: "vless", server: "18.141.168.28", port: 443,
      config: { uuid: "new-uuid" }, region: "香港", country: "香港",
    }]);

    expect(tx.proxyNode.updateMany).not.toHaveBeenCalled();
    expect(tx.subscriptionNode.deleteMany).not.toHaveBeenCalled();
  });

  it("restores a stale node to active when it reappears upstream", async () => {
    const tx = {
      proxyNode: {
        findMany: jest.fn().mockResolvedValue([{
          id: "stale-node", name: "HK-01", protocol: "vless",
          fingerprint: "same-fingerprint", status: "STALE",
          lastSyncedAt: null, updatedAt: new Date("2026-08-20T00:00:00.000Z"),
        }]),
        update: jest.fn(), updateMany: jest.fn(), create: jest.fn(), deleteMany: jest.fn(),
      },
      subscriptionNode: { findMany: jest.fn().mockResolvedValue([]), createMany: jest.fn(), deleteMany: jest.fn() },
      subscriptionActivity: { createMany: jest.fn() },
    };
    const prisma = {
      proxyNode: { findMany: jest.fn().mockResolvedValue([]) },
      subscriptionAirport: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((callback) => callback(tx)),
    };
    const service = new ProxyNodesService(
      prisma as any,
      { encrypt: jest.fn().mockReturnValue("encrypted") } as any,
      { fingerprint: jest.fn().mockReturnValue("same-fingerprint") } as any,
    );

    await service.upsertAirportNodes("airport-1", [{
      name: "HK-01", protocol: "vless", server: "18.141.168.28", port: 443,
      config: { uuid: "new-uuid" }, region: "香港", country: "香港",
    }]);

    expect(tx.proxyNode.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "stale-node" },
      data: expect.objectContaining({ status: "ACTIVE" }),
    }));
  });

  it("collapses duplicate connection fingerprints from one airport snapshot", async () => {
    const tx = {
      proxyNode: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue(undefined),
        update: jest.fn().mockResolvedValue(undefined),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      subscriptionNode: {
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      subscriptionActivity: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
    const prisma = {
      proxyNode: {
        upsert: jest.fn(),
        updateMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      subscriptionAirport: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((callback) => callback(tx)),
    };
    const service = new ProxyNodesService(
      prisma as any,
      { encrypt: jest.fn().mockReturnValue("encrypted") } as any,
      { fingerprint: jest.fn().mockReturnValue("fingerprint") } as any,
    );

    const first = {
      name: "HK-01",
      protocol: "vless" as const,
      server: "18.141.168.28",
      port: 443,
      config: { uuid: "uuid" },
      region: "香港",
      country: "香港",
    };
    const duplicate = { ...first, name: "HK-01 备用" };

    await expect(service.upsertAirportNodes("airport-1", [first, duplicate]))
      .resolves.toEqual({ nodeCount: 1, skippedDuplicates: 1 });
    expect(tx.proxyNode.create).toHaveBeenCalledTimes(1);
  });

  it("rejects an empty airport snapshot before opening a transaction", async () => {
    const prisma = {
      proxyNode: { findMany: jest.fn().mockResolvedValue([]) },
      subscriptionAirport: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(),
    };
    const service = new ProxyNodesService(prisma as any, {} as any, {} as any);

    await expect(service.upsertAirportNodes("airport-1", []))
      .rejects.toThrow("节点为空");
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("backfills legacy Taiwan nodes that were previously stored as 其他", async () => {
    const prisma = {
      proxyNode: {
        findMany: jest.fn().mockResolvedValue([
          { id: "taiwan", name: "TW+05", country: "其他" },
          { id: "unknown", name: "Airport node", country: "其他" },
        ]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const service = new ProxyNodesService(prisma as any, {} as any, {} as any);

    await service.onModuleInit();

    expect(prisma.proxyNode.findMany).toHaveBeenCalledWith({
      where: { region: "其他" },
      select: { id: true, name: true, country: true },
    });
    expect(prisma.proxyNode.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["taiwan"] } },
      data: { region: "台湾", country: "台湾" },
    });
  });

  it("deletes airport nodes and detaches their subscription references", async () => {
    const tx = {
      proxyNode: {
        findMany: jest.fn().mockResolvedValue([{ id: "node-1" }, { id: "node-2" }]),
        deleteMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
      subscriptionNode: {
        findMany: jest.fn().mockResolvedValue([{ subscriptionId: "sub-1" }]),
        deleteMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
      subscriptionActivity: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = { $transaction: jest.fn((callback) => callback(tx)) };
    const service = new ProxyNodesService(prisma as any, {} as any, {} as any);

    await expect(service.removeAirportNodes("airport-1")).resolves.toEqual({
      deletedCount: 2,
      detachedCount: 2,
    });
    expect(tx.proxyNode.findMany).toHaveBeenCalledWith({
      where: { sourceType: ProxyNodeSourceType.AIRPORT, airportId: "airport-1" },
      select: { id: true },
    });
    expect(tx.subscriptionNode.deleteMany).toHaveBeenCalledWith({
      where: { proxyNodeId: { in: ["node-1", "node-2"] } },
    });
    expect(tx.subscriptionActivity.createMany).toHaveBeenCalledWith({
      data: [{ subscriptionId: "sub-1", type: SubscriptionActivityType.UPDATED }],
    });
  });

  it("collapses a historical stale duplicate into the current airport node", async () => {
    const tx = {
      proxyNode: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: "current-node",
            name: "MY-01",
            protocol: "anytls",
            fingerprint: "current-fingerprint",
            status: "ACTIVE",
            lastSyncedAt: new Date("2026-08-21T00:00:00.000Z"),
            updatedAt: new Date("2026-08-21T00:00:00.000Z"),
          },
          {
            id: "stale-duplicate",
            name: "MY-01",
            protocol: "anytls",
            fingerprint: "old-fingerprint",
            status: "STALE",
            lastSyncedAt: new Date("2026-08-20T00:00:00.000Z"),
            updatedAt: new Date("2026-08-20T00:00:00.000Z"),
          },
        ]),
        update: jest.fn().mockResolvedValue(undefined),
        create: jest.fn().mockResolvedValue(undefined),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      subscriptionNode: {
        findMany: jest.fn()
          .mockResolvedValueOnce([
            {
              subscriptionId: "sub-1",
              enabled: true,
              sortOrder: 3,
              defaultSortOrder: 3,
            },
          ])
          .mockResolvedValue([]),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      subscriptionActivity: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      proxyNode: { findMany: jest.fn().mockResolvedValue([]) },
      subscriptionAirport: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((callback) => callback(tx)),
    };
    const service = new ProxyNodesService(
      prisma as any,
      { encrypt: jest.fn().mockReturnValue("encrypted") } as any,
      { fingerprint: jest.fn().mockReturnValue("current-fingerprint") } as any,
    );

    await service.upsertAirportNodes("airport-1", [{
      name: "MY-01",
      protocol: "anytls",
      server: "18.141.168.28",
      port: 443,
      config: { password: "new-password" },
      region: "马来西亚",
      country: "马来西亚",
    }]);

    expect(tx.subscriptionNode.createMany).toHaveBeenCalledWith({
      data: [{
        subscriptionId: "sub-1",
        proxyNodeId: "current-node",
        enabled: true,
        sortOrder: 3,
        defaultSortOrder: 3,
      }],
    });
    expect(tx.proxyNode.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ["stale-duplicate"] } },
    });
  });
});
