import { DeviceClient } from "@prisma/client";
import { ruleImpact } from "./rule-impact";

const profile = {
  id: "device-1",
  userId: "user-1",
  name: "Home",
  client: DeviceClient.OPENCLASH,
  templateCiphertext: "encrypted",
  token: "token",
  enabled: true,
  planId: "plan-1",
  sourceGroups: [{ airportId: "airport-1", group: "Airport" }],
  rules: [],
  enableVless: false,
  createdAt: new Date(),
  updatedAt: new Date(),
};

const template = `proxies:
  - {name: old-node, type: anytls, server: old.test, port: 443, password: secret}
  - {name: safe-node, type: anytls, server: safe.test, port: 443, password: secret}
proxy-groups:
  - {name: Airport, type: select, proxies: [old-node]}
  - {name: Template Parent, type: select, proxies: [Airport]}
rules:
  - DOMAIN,template.example,Template Parent
  - DOMAIN-SUFFIX,direct-node.example,old-node
  - DOMAIN,unrelated-template.example,DIRECT
  - MATCH,DIRECT
`;

it("finds effective and original rules through nested affected groups", async () => {
  const routing = {
    current: jest.fn().mockResolvedValue({
      rows: [
        { match: "DOMAIN", domain: "managed.example", policy: "Outer", origin: "用户 · Managed" },
        { match: "DOMAIN", domain: "generated.example", policy: "SM-Custom", origin: "用户 · Custom" },
        { match: "DOMAIN", domain: "safe.example", policy: "Safe", origin: "管理员 · Safe" },
      ],
      groups: [
        { name: "SM-Custom", action: { type: "select", members: ["Outer"] } },
      ],
      catalog: [
        { id: "inner", ownerId: null, name: "Inner", type: "select", members: ["old-node"], refs: [], airports: [], regions: [], interval: 600, tolerance: 100 },
        { id: "outer", ownerId: null, name: "Outer", type: "select", members: [], refs: ["Inner"], airports: [], regions: [], interval: 600, tolerance: 100 },
        { id: "safe", ownerId: null, name: "Safe", type: "select", members: ["safe-node"], refs: [], airports: [], regions: [], interval: 600, tolerance: 100 },
      ],
    }),
  };

  await expect(ruleImpact(routing as never, profile, template, ["Airport"], ["old-node"]))
    .resolves.toEqual([
      { match: "DOMAIN", domain: "managed.example", policy: "Outer" },
      { match: "DOMAIN", domain: "generated.example", policy: "SM-Custom" },
      { match: "DOMAIN", domain: "template.example", policy: "Template Parent" },
      { match: "DOMAIN-SUFFIX", domain: "direct-node.example", policy: "old-node" },
    ]);
});

it("deduplicates effective rows already present in the template", async () => {
  const routing = {
    current: jest.fn().mockResolvedValue({
      rows: [{ match: "DOMAIN", domain: "template.example", policy: "Template Parent", origin: "用户 · Override" }],
      groups: [],
      catalog: [],
    }),
  };

  const result = await ruleImpact(routing as never, profile, template, ["Airport"], []);
  expect(result).toEqual([{ match: "DOMAIN", domain: "template.example", policy: "Template Parent" }]);
});
