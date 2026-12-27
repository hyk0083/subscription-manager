import {
  generateSubscriptionToken,
  subscriptionBase,
  SubscriptionsService,
} from "./subscriptions.service";

describe("SubscriptionsService", () => {
  it("counts Clash YAML sections", () => {
    const service = new SubscriptionsService({} as never);
    expect(
      (service as any).stats({
        proxies: [{ name: "a" }],
        "proxy-groups": [{}],
        rules: ["MATCH,DIRECT"],
      }),
    ).toEqual({ proxies: 1, proxyGroups: 1, rules: 1 });
  });

  it("generates 256-bit URL-safe subscription tokens", () => {
    const first = generateSubscriptionToken();
    const second = generateSubscriptionToken();
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(second).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first).not.toBe(second);
  });

  it("uses the configured subscription domain and scheme", () => {
    const oldDomain = process.env.SUBSCRIPTION_DOMAIN;
    const oldScheme = process.env.SUBSCRIPTION_SCHEME;
    process.env.SUBSCRIPTION_DOMAIN = "sub.example.com";
    process.env.SUBSCRIPTION_SCHEME = "https";
    expect(subscriptionBase()).toBe("https://sub.example.com");
    if (oldDomain === undefined) delete process.env.SUBSCRIPTION_DOMAIN;
    else process.env.SUBSCRIPTION_DOMAIN = oldDomain;
    if (oldScheme === undefined) delete process.env.SUBSCRIPTION_SCHEME;
    else process.env.SUBSCRIPTION_SCHEME = oldScheme;
  });

  it("keeps legacy 32-character secure tokens readable after the upgrade", async () => {
    const prisma = {
      subscription: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new SubscriptionsService(prisma as never);
    await expect(service.publicFile("a".repeat(32))).rejects.toThrow(
      "订阅不存在",
    );
    expect(prisma.subscription.findFirst).toHaveBeenCalledWith({
      where: {
        status: "ACTIVE",
        OR: [{ token: "a".repeat(32) }, { customSlug: "a".repeat(32) }],
      },
    });
  });

  it("resolves a custom subscription address without a YAML suffix", async () => {
    const prisma = {
      subscription: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new SubscriptionsService(prisma as never);
    await expect(service.publicFile("tata")).rejects.toThrow("订阅不存在");
    expect(prisma.subscription.findFirst).toHaveBeenCalledWith({
      where: {
        status: "ACTIVE",
        OR: [{ token: "tata" }, { customSlug: "tata" }],
      },
    });
  });

  it("renders an uploaded YAML subscription with associated rule sets as an override", async () => {
    const prisma = {
      subscription: {
        findFirst: jest.fn().mockResolvedValue({
          id: "uploaded", token: "token", customSlug: "demo", renderMode: "LEGACY_FILE", filePath: "demo.yaml",
        }),
      },
      subscriptionRuleSet: { findFirst: jest.fn().mockResolvedValue({ subscriptionId: "uploaded" }) },
      subscriptionAccessLog: { create: jest.fn().mockResolvedValue(undefined) },
    };
    const renderer = { renderClashConfiguration: jest.fn().mockResolvedValue("proxies: []\nrules: [MATCH,DIRECT]\n") };
    const service = new SubscriptionsService(prisma as never, renderer as never);

    await expect(service.publicFile("demo")).resolves.toEqual({
      name: undefined,
      content: expect.stringContaining("MATCH,DIRECT"),
    });
    expect(renderer.renderClashConfiguration).toHaveBeenCalledWith("uploaded");
  });

  it("returns a YAML configuration from the canonical node-pool subscription URL", async () => {
    const prisma = {
      subscription: {
        findFirst: jest.fn().mockResolvedValue({
          id: "pool", token: "token", customSlug: "test", renderMode: "NODE_POOL", filePath: null,
        }),
      },
      subscriptionAccessLog: { create: jest.fn().mockResolvedValue(undefined) },
    };
    const renderer = {
      render: jest.fn().mockResolvedValue("base64-node-links"),
      renderClashConfiguration: jest.fn().mockResolvedValue("proxies: []\nrules: [MATCH,DIRECT]\n"),
    };
    const service = new SubscriptionsService(prisma as never, renderer as never);

    await expect(service.publicFile("test")).resolves.toEqual({
      name: undefined,
      content: expect.stringContaining("proxies: []"),
    });
    expect(renderer.renderClashConfiguration).toHaveBeenCalledWith("pool");
    expect(renderer.render).not.toHaveBeenCalled();
  });

  it("aggregates shared nodes once per region without leaking subscription details", async () => {
    const prisma = {
      subscription: {
        findMany: jest.fn().mockResolvedValue([
          { id: "sub-1", name: "香港线路" },
          { id: "sub-2", name: "综合订阅" },
        ]),
      },
      proxyNode: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: "node-1", name: "HK-01", protocol: "vless", region: "香港",
            subscriptions: [{ subscriptionId: "sub-1" }, { subscriptionId: "sub-2" }],
          },
          {
            id: "node-2", name: "HK-02", protocol: "trojan", region: "香港",
            subscriptions: [{ subscriptionId: "sub-1" }],
          },
          {
            id: "node-3", name: "Unknown", protocol: "ss", region: null,
            subscriptions: [{ subscriptionId: "sub-1" }],
          },
        ]),
      },
    };
    const service = new SubscriptionsService(prisma as never);

    await expect(service.regionDistribution("user-1", false)).resolves.toEqual([
      {
        region: "香港",
        nodeCount: 2,
        nodes: [
          { id: "node-1", name: "HK-01", protocol: "vless" },
          { id: "node-2", name: "HK-02", protocol: "trojan" },
        ],
      },
    ]);
    expect(prisma.subscription.findMany).toHaveBeenCalledWith({
      where: {
        status: "ACTIVE",
        assignments: { some: { userId: "user-1" } },
      },
      select: { id: true, name: true },
    });
  });

  it("recognizes region labels from existing node names when legacy data is unclassified", async () => {
    const prisma = {
      subscription: { findMany: jest.fn().mockResolvedValue([{ id: "sub-1", name: "综合订阅" }]) },
      proxyNode: {
        findMany: jest.fn().mockResolvedValue([
          { id: "sg", name: "新加坡 MPLS 专线 1", protocol: "trojan", region: "其他", subscriptions: [{ subscriptionId: "sub-1" }] },
          { id: "gb", name: "英国 MPLS 专线 1", protocol: "vless", region: "其他", subscriptions: [{ subscriptionId: "sub-1" }] },
          { id: "mo", name: "澳门 MPLS 专线 1", protocol: "ss", region: "其他", subscriptions: [{ subscriptionId: "sub-1" }] },
        ]),
      },
    };
    const service = new SubscriptionsService(prisma as never);

    await expect(service.regionDistribution("admin", true)).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ region: "新加坡", nodeCount: 1 }),
      expect.objectContaining({ region: "英国", nodeCount: 1 }),
      expect.objectContaining({ region: "澳门", nodeCount: 1 }),
    ]));
  });

  it("aggregates every enabled node in the resource pool for administrators", async () => {
    const prisma = {
      subscription: { findMany: jest.fn().mockResolvedValue([{ id: "sub-1", name: "旧订阅" }]) },
      proxyNode: {
        findMany: jest.fn().mockResolvedValue([
          { id: "airport-th", name: "泰国 MPLS 专线 1", protocol: "anytls", region: "泰国" },
          { id: "pool-au", name: "澳大利亚专线", protocol: "vless", region: null },
        ]),
      },
    };
    const service = new SubscriptionsService(prisma as never);

    await expect(service.regionDistribution("admin-1", true)).resolves.toEqual([
      expect.objectContaining({ region: "澳大利亚", nodeCount: 1 }),
      expect.objectContaining({ region: "泰国", nodeCount: 1 }),
    ]);
    expect(prisma.subscription.findMany).not.toHaveBeenCalled();
    expect(prisma.proxyNode.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { status: "ACTIVE" },
    }));
  });

  it("adds enabled device profiles to a user's subscriptions", async () => {
    const prisma = { subscription: { findMany: jest.fn().mockResolvedValue([]) } };
    const catalog = {
      subscriptionsForUser: jest.fn().mockResolvedValue([
        { id: "device", name: "Home OpenClash", status: "ACTIVE" },
      ]),
    };
    const service = new SubscriptionsService(
      prisma as never,
      undefined,
      undefined,
      undefined,
      catalog as never,
    );
    await expect(service.mine("user-1")).resolves.toEqual([
      { id: "device", name: "Home OpenClash", status: "ACTIVE" },
    ]);
  });

  it("uses device nodes for a user with no legacy subscriptions", async () => {
    const prisma = {
      subscription: { findMany: jest.fn().mockResolvedValue([]) },
      proxyNode: { findMany: jest.fn() },
    };
    const catalog = {
      nodesForUser: jest.fn().mockResolvedValue([
        { id: "device-hk", name: "HK One", protocol: "anytls", region: "香港" },
      ]),
    };
    const service = new SubscriptionsService(
      prisma as never,
      undefined,
      undefined,
      undefined,
      catalog as never,
    );
    await expect(service.regionDistribution("user-1", false)).resolves.toEqual([
      {
        region: "香港",
        nodeCount: 1,
        nodes: [{ id: "device-hk", name: "HK One", protocol: "anytls" }],
      },
    ]);
    expect(prisma.proxyNode.findMany).not.toHaveBeenCalled();
  });
});
