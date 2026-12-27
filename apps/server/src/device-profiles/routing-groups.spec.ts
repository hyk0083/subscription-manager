import { BadRequestException } from "@nestjs/common";
import { DeviceClient } from "@prisma/client";
import { parse } from "yaml";
import { applyGroups } from "./routing-groups";

const yamlTemplate = `proxies:
  - { name: HK-A, type: anytls, server: hk-a.test, port: 443, password: secret }
  - { name: JP-A, type: anytls, server: jp-a.test, port: 443, password: secret }
  - { name: HK-B, type: anytls, server: hk-b.test, port: 443, password: secret }
proxy-groups:
  - { name: X-Air节点, type: select, proxies: [HK-A, JP-A] }
  - { name: Existing, type: select, proxies: [HK-B, DIRECT] }
rules: [MATCH,Existing]
dns: { enable: true }
`;

const surgeTemplate = `[General]
ipv6 = false
[Proxy]
HK-A = anytls, hk-a.test, 443, password=secret
JP-A = anytls, jp-a.test, 443, password=secret
HK-B = anytls, hk-b.test, 443, password=secret
[Proxy Group]
X-Air节点 = select, HK-A, JP-A
Existing = url-test, HK-B, url=http://old.test, interval=90, tolerance=10
[Rule]
FINAL,Existing
`;

describe.each([
  DeviceClient.OPENCLASH, DeviceClient.CLASH_VERGE,
  DeviceClient.STASH, DeviceClient.SHADOWROCKET,
])("YAML dynamic groups %s", (client) => {
  it("resolves airport and region filters with explicit member unions", () => {
    const result = parse(applyGroups(client, yamlTemplate, [{
      name: "SM-香港智能组",
      action: {
        type: "url-test", airports: ["X-Air节点"], regions: ["香港"],
        members: ["Existing", "HK-B"], interval: 600, tolerance: 50,
      },
    }]));
    const group = result["proxy-groups"].find((item: any) => item.name === "SM-香港智能组");
    expect(group).toMatchObject({
      type: "url-test", proxies: ["HK-A", "Existing", "HK-B"],
      interval: 600, tolerance: 50,
    });
    expect(result.proxies[0].password).toBe("secret");
    expect(result.rules).toEqual(["MATCH", "Existing"]);
    expect(result.dns).toEqual({ enable: true });
  });

  it("supports select, fallback and load-balance", () => {
    const result = parse(applyGroups(client, yamlTemplate, [
      { name: "SM-选择", action: { type: "select", members: ["Existing", "DIRECT"] } },
      { name: "SM-故障", action: { type: "fallback", regions: ["日本"], interval: 120 } },
      { name: "SM-均衡", action: { type: "load-balance", airports: ["X-Air节点"] } },
    ]));
    expect(result["proxy-groups"].slice(-3).map((group: any) => group.type))
      .toEqual(["select", "fallback", "load-balance"]);
    expect(result["proxy-groups"].at(-1).strategy).toBe("consistent-hashing");
  });
});

describe.each([DeviceClient.SURGE_MAC, DeviceClient.SURGE_IOS])(
  "Surge dynamic groups %s", (client) => {
    it("appends groups while preserving existing options and rules", () => {
      const result = applyGroups(client, surgeTemplate, [
        { name: "SM-选择", action: { type: "select", members: ["Existing", "DIRECT"] } },
        { name: "SM-香港测速", action: {
          type: "url-test", airports: ["X-Air节点"], regions: ["香港"], interval: 600, tolerance: 25,
        } },
      ]);
      expect(result).toContain("Existing = url-test, HK-B, url=http://old.test, interval=90, tolerance=10");
      expect(result).toContain("SM-选择 = select, Existing, DIRECT");
      expect(result).toContain("SM-香港测速 = url-test, HK-A, url=http://www.gstatic.com/generate_204, interval=600, tolerance=25");
      expect(result).toContain("[Rule]\nFINAL,Existing");
      expect(result).toContain("password=secret");
    });

    it("supports native Surge load balancing", () => {
      expect(applyGroups(client, surgeTemplate, [{
        name: "SM-均衡", action: { type: "load-balance", members: ["HK-A"] },
      }])).toContain("SM-均衡 = load-balance, HK-A");
    });
  },
);

it("supports references between generated groups and rejects cycles", () => {
  const result = parse(applyGroups(DeviceClient.OPENCLASH, yamlTemplate, [
    { name: "SM-基础", action: { type: "select", members: ["HK-A"] } },
    { name: "SM-上层", action: { type: "fallback", members: ["SM-基础", "JP-A"] } },
  ]));
  expect(result["proxy-groups"].at(-1).proxies).toEqual(["SM-基础", "JP-A"]);
  expect(() => applyGroups(DeviceClient.OPENCLASH, yamlTemplate, [
    { name: "SM-A", action: { type: "select", members: ["SM-B"] } },
    { name: "SM-B", action: { type: "select", members: ["SM-A"] } },
  ])).toThrow(/循环/);
});

it("does not implicitly add every node when only explicit members are provided", () => {
  const result = parse(applyGroups(DeviceClient.OPENCLASH, yamlTemplate, [{
    name: "SM-显式", action: { type: "select", members: ["Existing", "DIRECT"] },
  }]));
  expect(result["proxy-groups"].at(-1).proxies).toEqual(["Existing", "DIRECT"]);
});

it.each([
  [{ name: "Unsafe", action: { type: "select", members: ["HK-A"] } }],
  [{ name: "SM-Collision", action: { type: "policy", members: ["HK-A"] } }],
  [{ name: "SM-Collision", action: { type: "select", members: ["Missing"] } }],
  [{ name: "SM-Collision", action: { type: "select", airports: ["Missing"] } }],
  [{ name: "SM-Collision", action: { type: "select", regions: ["德国"] } }],
])("rejects unsafe or empty definitions", (groups) => {
  expect(() => applyGroups(DeviceClient.OPENCLASH, yamlTemplate, groups as any))
    .toThrow(BadRequestException);
});

it("rejects group name collisions and non-node airport groups", () => {
  expect(() => applyGroups(DeviceClient.OPENCLASH, yamlTemplate, [{
    name: "Existing", action: { type: "select", members: ["HK-A"] },
  }])).toThrow(/SM-/);
  const nested = yamlTemplate.replace("proxies: [HK-A, JP-A]", "proxies: [Existing]");
  expect(() => applyGroups(DeviceClient.OPENCLASH, nested, [{
    name: "SM-Nested", action: { type: "select", airports: ["X-Air节点"] },
  }])).toThrow(/真实节点/);
});

it("is an exact no-op for an empty custom group list", () => {
  expect(applyGroups(DeviceClient.OPENCLASH, yamlTemplate, [])).toBe(yamlTemplate);
  expect(applyGroups(DeviceClient.SURGE_MAC, surgeTemplate, [])).toBe(surgeTemplate);
});
