import { SubscriptionComposerService } from "./subscription-composer.service";

describe("SubscriptionComposerService node ordering", () => {
  const rows = [
    { proxyNodeId: "node-b", defaultSortOrder: 1 },
    { proxyNodeId: "node-a", defaultSortOrder: 0 },
  ];

  const createService = () => {
    const update = jest.fn().mockResolvedValue(undefined);
    const prisma = {
      subscriptionNode: { findMany: jest.fn().mockResolvedValue(rows) },
      subscriptionActivity: { create: jest.fn().mockResolvedValue(undefined) },
      $transaction: jest.fn((callback) => callback({ subscriptionNode: { update } })),
    };
    const service = new SubscriptionComposerService(prisma as never, {} as never);
    jest.spyOn(service, "get").mockResolvedValue({ id: "subscription" } as never);
    return { service, prisma, update };
  };

  it("persists a complete custom order", async () => {
    const { service, update } = createService();
    await service.reorderNodes("subscription", { proxyNodeIds: ["node-b", "node-a"] });

    expect(update).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: { subscriptionId_proxyNodeId: { subscriptionId: "subscription", proxyNodeId: "node-b" } },
      data: { sortOrder: 0 },
    }));
    expect(update).toHaveBeenNthCalledWith(2, expect.objectContaining({ data: { sortOrder: 1 } }));
  });

  it("restores the immutable import order", async () => {
    const { service, update } = createService();
    await service.reorderNodes("subscription", { restoreDefault: true });

    expect(update).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: { subscriptionId_proxyNodeId: { subscriptionId: "subscription", proxyNodeId: "node-a" } },
      data: { sortOrder: 0 },
    }));
  });
});

describe("SubscriptionComposerService airport imports", () => {
  it("updates the source scope before removing nodes excluded by a narrower re-import", async () => {
    const upsert = jest.fn().mockResolvedValue(undefined);
    const deleteMany = jest.fn().mockResolvedValue({ count: 2 });
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      airport: { findFirst: jest.fn().mockResolvedValue({ id: "airport-1" }) },
      proxyNode: {
        findMany: jest.fn().mockResolvedValue([
          { id: "hk-1", name: "香港节点", protocol: "vless", region: "香港" },
        ]),
      },
      subscription: { findUnique: jest.fn().mockResolvedValue({ id: "sub-1" }) },
      subscriptionActivity: { create: jest.fn().mockResolvedValue(undefined) },
      $transaction: jest.fn((callback) => callback({
        subscriptionAirport: { upsert },
        subscriptionNode: {
          deleteMany,
          count: jest.fn().mockResolvedValue(4),
          aggregate: jest.fn().mockResolvedValue({ _max: { defaultSortOrder: 7 } }),
          findMany: jest.fn().mockResolvedValue([]),
          createMany,
        },
      })),
    };
    const service = new SubscriptionComposerService(prisma as never, {} as never);
    jest.spyOn(service, "get").mockResolvedValue({ id: "sub-1" } as never);

    await service.import("sub-1", {
      airportId: "airport-1",
      mode: "REGIONS",
      regions: ["香港"],
    });

    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
      update: expect.objectContaining({ syncMode: "REGIONS", syncRegions: ["香港"] }),
    }));
    expect(deleteMany).toHaveBeenCalledWith({
      where: {
        subscriptionId: "sub-1",
        proxyNode: { airportId: "airport-1", id: { notIn: ["hk-1"] } },
      },
    });
    expect(upsert.mock.invocationCallOrder[0]).toBeLessThan(deleteMany.mock.invocationCallOrder[0]);
    expect(createMany).toHaveBeenCalledWith({
      data: [{ subscriptionId: "sub-1", proxyNodeId: "hk-1", sortOrder: 4, defaultSortOrder: 8 }],
    });
  });
});
