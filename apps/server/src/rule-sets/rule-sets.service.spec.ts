import { RuleSetsService } from "./rule-sets.service";

describe("RuleSetsService library copies", () => {
  it("links and refreshes a legacy plan copy after its library group changes type", async () => {
    const flow = { id: "flow", type: "DOMAIN-SUFFIX", value: "intranet.example.com", noResolve: false, enabled: true, sortOrder: 0 };
    const source = {
      id: "library-group", ruleSetId: "library", name: "🏢 公司访问", type: "select",
      nodeIds: null, regions: null, protocols: null, groupRefs: null, isFinal: false,
      testUrl: null, interval: null, tolerance: null, enabled: true, sortOrder: 0, flows: [flow],
    };
    const legacyCopy = {
      ...source, id: "plan-group", ruleSetId: "plan", type: "direct", sourcePolicyGroupId: null,
    };
    const prisma = {
      policyGroup: {
        findMany: jest.fn()
          .mockResolvedValueOnce([source])
          .mockResolvedValueOnce([legacyCopy])
          .mockResolvedValueOnce([source])
          .mockResolvedValueOnce([{ id: "plan-group", sourcePolicyGroupId: "library-group", sortOrder: 4 }]),
        update: jest.fn().mockResolvedValue({}),
      },
      trafficRule: { deleteMany: jest.fn().mockResolvedValue({}) },
    };
    const service = new RuleSetsService(prisma as any);

    await (service as any).linkLegacyLibraryCopies();

    expect(prisma.policyGroup.findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: { ruleSet: { kind: "POLICY_GROUP", syncProvider: null } },
    }));
    expect(prisma.policyGroup.findMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: { sourcePolicyGroupId: null, ruleSet: { kind: "PLAN", syncProvider: null } },
    }));
    expect(prisma.policyGroup.update).toHaveBeenNthCalledWith(1, {
      where: { id: "plan-group" }, data: { sourcePolicyGroupId: "library-group" },
    });
    expect(prisma.policyGroup.update).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: { id: "plan-group" },
      data: expect.objectContaining({ type: "select", sourcePolicyGroupId: "library-group", sortOrder: 4 }),
    }));
  });
});
