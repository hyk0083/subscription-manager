import { createSubscriptionNodesIfMissing } from "./prisma-helpers";

describe("createSubscriptionNodesIfMissing", () => {
  it("filters existing and repeated composite keys before a SQLite createMany", async () => {
    const findMany = jest.fn().mockResolvedValue([
      { subscriptionId: "sub-1", proxyNodeId: "node-1" },
    ]);
    const createMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = { subscriptionNode: { findMany, createMany } };

    await createSubscriptionNodesIfMissing(tx as never, [
      { subscriptionId: "sub-1", proxyNodeId: "node-1", sortOrder: 0, defaultSortOrder: 0 },
      { subscriptionId: "sub-1", proxyNodeId: "node-2", sortOrder: 1, defaultSortOrder: 1 },
      { subscriptionId: "sub-1", proxyNodeId: "node-2", sortOrder: 2, defaultSortOrder: 2 },
    ]);

    expect(createMany).toHaveBeenCalledWith({
      data: [{ subscriptionId: "sub-1", proxyNodeId: "node-2", sortOrder: 1, defaultSortOrder: 1 }],
    });
  });
});
