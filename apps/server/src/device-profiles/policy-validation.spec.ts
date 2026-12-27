import { BadRequestException } from "@nestjs/common";
import type { ManagedPolicy } from "./managed-policy";
import { parseManagedPolicy, validatePolicyGraph } from "./policy-validation";

const input = (extra: Record<string, unknown> = {}) => ({
  name: "美国优选", type: "url-test", members: ["US 01"], refs: [], airports: [], regions: [],
  interval: 600, tolerance: 100, ...extra,
});
const policy = (id: string, name: string, ownerId: string | null, extra: Partial<ManagedPolicy> = {}): ManagedPolicy => ({
  id, name, ownerId, type: "select", members: [name + " node"], refs: [], airports: [], regions: [],
  interval: 600, tolerance: 100, ...extra,
});

describe("managed policy validation", () => {
  it("parses every supported type, defaults timing and normalizes chain fallback", () => {
    for (const type of ["select", "url-test", "fallback", "load-balance", "smart", "random"])
      expect(parseManagedPolicy(input({ type, interval: undefined, tolerance: undefined }))).toMatchObject({
        id: "", ownerId: null, type, interval: 600, tolerance: 100,
      });
    expect(parseManagedPolicy(input({ via: "入口组", fail: "backup", backup: "备用组" }))).toMatchObject({
      via: "入口组", fail: "backup", backup: "备用组",
    });
  });

  it("requires complete subnet settings whose routes are current members", () => {
    expect(parseManagedPolicy(input({ type: "subnet", refs: ["家庭", "默认"], wifi: "Home WiFi", wifiRoute: "家庭", defaultRoute: "默认" })))
      .toMatchObject({ type: "subnet", wifi: "Home WiFi", wifiRoute: "家庭", defaultRoute: "默认" });
    expect(() => parseManagedPolicy(input({ type: "subnet", wifi: "Home" }))).toThrow(BadRequestException);
    expect(() => parseManagedPolicy(input({ type: "select", wifi: "Home", wifiRoute: "US 01", defaultRoute: "US 02" }))).toThrow();
  });

  it("rejects unknown fields, unsafe labels, duplicates, invalid timing and incomplete chains", () => {
    expect(() => parseManagedPolicy(input({ secret: "hidden" }))).toThrow(/不支持/);
    expect(() => parseManagedPolicy(input({ members: ["node=secret"] }))).toThrow(/不安全/);
    expect(() => parseManagedPolicy(input({ refs: ["A", "A"] }))).toThrow(/重复/);
    expect(() => parseManagedPolicy(input({ interval: 1 }))).toThrow(/测速间隔/);
    expect(() => parseManagedPolicy(input({ via: "入口", fail: "backup" }))).toThrow(/备用/);
  });

  it("rejects duplicate names, self/cyclic references, public-to-personal edges and shared exits", () => {
    const shared = policy("shared", "公共", null);
    const mine = policy("mine", "个人", "user");
    expect(() => validatePolicyGraph([{ ...shared }, { ...mine, name: "公共" }])).toThrow(/名称重复/);
    expect(() => validatePolicyGraph([{ ...shared, refs: ["公共"] }])).toThrow(/自己/);
    expect(() => validatePolicyGraph([{ ...shared, refs: ["个人"] }, mine])).toThrow(/公共策略组/);
    expect(() => validatePolicyGraph([{ ...shared, refs: ["个人"] }, { ...mine, ownerId: null, refs: ["公共"] }])).toThrow(/循环/);
    expect(() => validatePolicyGraph([{ ...shared, via: "公共 node" }])).toThrow(/出口成员/);
  });

  it("permits external template names while checking known managed graph edges", () => {
    expect(() => validatePolicyGraph([
      policy("a", "A", "user", { refs: ["模板组"], via: "外部入口", fail: "stop" }),
      policy("b", "B", "user", { refs: ["A"] }),
    ])).not.toThrow();
  });
});
