import { compileRules } from "./routing-compiler";
import { Flow, Override, Rule } from "./routing-types";

const action = { type: "policy" as const, policy: "Proxies" };
const master = (changes: Partial<Rule> = {}): Rule => ({
  id: "master", name: "基础", enabled: true, action,
  flows: [
    { match: "DOMAIN-SUFFIX", domain: "example.com" },
    { match: "IP-CIDR", domain: "10.0.0.0/8", noResolve: true },
  ],
  refs: [], excluded: [], ...changes,
});

describe("compileRules", () => {
  it("keeps addition-only child rules above inherited master rules", () => {
    const child: Override = { id: "master", flows: [{ match: "DOMAIN", domain: "api.example.com" }] };
    const result = compileRules([master()], [child], new Map());
    expect(result.rows.map(row => [row.domain, row.origin])).toEqual([
      ["api.example.com", "用户 · 基础"],
      ["example.com", "管理员 · 基础"],
      ["10.0.0.0/8", "管理员 · 基础"],
    ]);
  });

  it("promotes inherited domains when the child overrides the action", () => {
    const result = compileRules([master()], [{ id: "master", action: { type: "DIRECT" } }], new Map());
    expect(result.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ domain: "example.com", policy: "DIRECT", origin: "用户 · 基础" }),
      expect.objectContaining({ domain: "10.0.0.0/8", policy: "DIRECT", origin: "用户 · 基础" }),
    ]));
    expect(result.rows.every(row => row.origin.startsWith("用户"))).toBe(true);
  });

  it("supports exclusions, disabled inheritance and a standalone child rule", () => {
    const result = compileRules(
      [master(), master({ id: "off", name: "关闭" })],
      [
        { id: "master", excluded: ["example.com"] },
        { id: "off", enabled: false },
        { id: "local", name: "本地", action: { type: "REJECT" }, flows: [{ match: "DOMAIN", domain: "ads.test" }] },
      ],
      new Map(),
    );
    expect(result.rows.map(row => row.domain)).toEqual(["ads.test", "10.0.0.0/8"]);
  });

  it("resolves dynamic live sources, static snapshots, source and local exclusions", () => {
    const live: Flow[] = [
      { match: "DOMAIN-SUFFIX", domain: "live.test" },
      { match: "DOMAIN", domain: "skip.test" },
    ];
    const rule = master({
      flows: [], excluded: ["snapshot.test"],
      refs: [
        { sourceId: "dynamic", mode: "dynamic", excluded: ["skip.test"], snapshot: [{ match: "DOMAIN", domain: "old.test" }] },
        { sourceId: "static", mode: "static", excluded: [], snapshot: [{ match: "DOMAIN", domain: "snapshot.test" }] },
        { sourceId: "missing", mode: "dynamic", excluded: [], snapshot: [{ match: "DOMAIN", domain: "fallback.test" }] },
      ],
    });
    const result = compileRules([rule], [], new Map([["dynamic", live]]));
    expect(result.rows.map(row => row.domain)).toEqual(["fallback.test", "live.test"]);
    expect(result.warnings).toContainEqual(expect.stringMatching(/动态规则源不可用/));
  });

  it("reports same-layer duplicates while allowing child to shadow master", () => {
    const result = compileRules(
      [master({ flows: [
        { match: "DOMAIN", domain: "same.test" },
        { match: "DOMAIN", domain: "same.test" },
      ] })],
      [{ id: "new", name: "覆盖", action: { type: "DIRECT" }, flows: [{ match: "DOMAIN", domain: "same.test" }] }],
      new Map(),
    );
    expect(result.rows).toEqual([expect.objectContaining({ domain: "same.test", policy: "DIRECT" })]);
    expect(result.conflicts).toContain("管理员层存在重复规则：DOMAIN,same.test");
  });

  it("sorts narrower domains first, preserves non-domain order and warns containment", () => {
    const result = compileRules([master({ flows: [
      { match: "IP-CIDR", domain: "10.0.0.0/8" },
      { match: "DOMAIN-SUFFIX", domain: "example.com" },
      { match: "GEOIP", domain: "CN" },
      { match: "DOMAIN", domain: "api.dev.example.com" },
      { match: "DOMAIN-SUFFIX", domain: "dev.example.com" },
    ] })], [], new Map());
    expect(result.rows.map(row => row.domain)).toEqual([
      "api.dev.example.com", "dev.example.com", "example.com", "10.0.0.0/8", "CN",
    ]);
    expect(result.warnings).toEqual(expect.arrayContaining([
      expect.stringContaining("dev.example.com"), expect.stringContaining("example.com"),
    ]));
  });

  it("creates custom groups and detects incompatible group-name reuse", () => {
    const custom = { type: "url-test" as const, members: ["香港节点"], interval: 300 };
    const result = compileRules(
      [master({ name: "AI", action: custom, flows: [{ match: "DOMAIN", domain: "ai.test" }] })],
      [{ id: "new", name: "AI", action: { type: "select", members: ["美国节点"] }, flows: [{ match: "DOMAIN", domain: "other.test" }] }],
      new Map(),
    );
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0]).toEqual({ name: "SM-AI", action: custom });
    expect(result.rows.every(row => row.policy === "SM-AI")).toBe(true);
    expect(result.conflicts).toContain("策略组「SM-AI」被定义为不同动作");
  });

  it("compiles 14k ACL-like flows without quadratic duplicate checks", () => {
    const flows = Array.from({ length: 14_000 }, (_, index) => ({
      match: "DOMAIN" as const, domain: `host-${index}.example.net`,
    }));
    const started = Date.now();
    const result = compileRules([master({ flows })], [], new Map());
    expect(result.rows).toHaveLength(14_000);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

it("moves only the selected match from a static reference without copying or editing its source",()=>{
 const entry=master({flows:[],refs:[{id:"s",sourceId:"lib",mode:"static",excluded:["DOMAIN|a.example"],snapshot:[
  {match:"DOMAIN",domain:"a.example"},{match:"DOMAIN-SUFFIX",domain:"a.example"}]}]});
 const result=compileRules([entry],[{id:"personal",name:"Personal",action:{type:"DIRECT"},flows:[{match:"DOMAIN",domain:"a.example"}]}],new Map());
 expect(result.conflicts).toEqual([]);
 expect(result.rows.map(r=>[r.match,r.policy])).toEqual([["DOMAIN","DIRECT"],["DOMAIN-SUFFIX","Proxies"]]);
});
