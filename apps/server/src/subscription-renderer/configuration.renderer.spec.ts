import { parse } from "yaml";
import { ConfigurationRenderer, composeGeneratedConfigFromRulePlan, generatedConfigFromRuleSets } from "./configuration.renderer";

describe("ConfigurationRenderer", () => {
  it("generates groups from region/protocol filters and writes custom rules", () => {
    const content = new ConfigurationRenderer().render(
      [
        {
          id: "hk-vless",
          name: "香港节点",
          protocol: "vless",
          server: "hk.example.com",
          port: 443,
          region: "香港",
          config: { uuid: "hk-uuid", tls: "tls" },
        },
        {
          id: "jp-trojan",
          name: "日本节点",
          protocol: "trojan",
          server: "jp.example.com",
          port: 443,
          region: "日本",
          config: { password: "jp-password", tls: "tls" },
        },
      ],
      {
        name: "测试配置",
        groups: [
          { id: "hk", name: "香港线路", type: "select", regions: ["香港"] },
          { id: "auto", name: "自动选择", type: "url-test", protocols: ["trojan"] },
        ],
        rules: [
          { id: "rule-1", type: "DOMAIN-SUFFIX", value: "openai.com", groupId: "hk" },
        ],
        finalGroupId: "auto",
      },
    );

    expect(content).toContain("name: 香港线路");
    expect(content).toContain("- 香港节点");
    expect(content).toContain("name: 自动选择");
    expect(content).toContain("- 日本节点");
    expect(content).toContain("DOMAIN-SUFFIX,openai.com,香港线路");
    expect(content).toContain("MATCH,自动选择");
    const document = parse(content) as {
      proxies: Array<Record<string, unknown>>;
      "proxy-groups": Array<Record<string, unknown>>;
    };
    expect(document.proxies[0].tls).toBe(true);
    expect(document.proxies[1].tls).toBe(true);
    const automaticGroup = (document["proxy-groups"] as Array<Record<string, unknown>>)
      .find((group) => group.name === "自动选择");
    expect(automaticGroup).toMatchObject({
      type: "url-test",
      url: "https://www.gstatic.com/generate_204",
      interval: 900,
      tolerance: 50,
      lazy: true,
    });
    expect(automaticGroup).not.toHaveProperty("hidden");
  });

  it("normalizes string TLS values to booleans for configuration clients", () => {
    const content = new ConfigurationRenderer().render([
      { name: "Reality", protocol: "vless", server: "reality.example.com", port: 443, config: { uuid: "id", tls: "reality", sni: "edge.example.com", "client-fingerprint": "chrome", "reality-opts": { "public-key": "public-key", "short-id": "short-id" }, "skip-cert-verify": false } },
      { name: "Plain", protocol: "vless", server: "plain.example.com", port: 80, config: { uuid: "id", tls: "" } },
    ], { name: "TLS test" });
    const document = parse(content) as { proxies: Array<Record<string, unknown>> };
    expect(document.proxies[0]).toMatchObject({ tls: true, servername: "edge.example.com", "client-fingerprint": "chrome", "reality-opts": { "public-key": "public-key", "short-id": "short-id" }, "skip-cert-verify": false });
    expect(document.proxies[1].tls).toBe(false);
  });

  it("keeps region leaf groups as the only place that lists their covered nodes", () => {
    const document = parse(new ConfigurationRenderer().render(
      [
        { id: "hk", name: "香港 01", protocol: "vless", server: "hk.example.com", port: 443, region: "香港", config: { uuid: "hk" } },
        { id: "jp", name: "日本 01", protocol: "vless", server: "jp.example.com", port: 443, region: "日本", config: { uuid: "jp" } },
        { id: "other", name: "欧洲 01", protocol: "vless", server: "eu.example.com", port: 443, region: "欧洲", config: { uuid: "eu" } },
      ],
      {
        name: "分层选择",
        groups: [
          { id: "main", name: "节点选择", type: "select", groupRefs: ["香港节点", "日本节点"] },
          { id: "hong-kong", name: "香港节点", type: "url-test", regions: ["香港"] },
          { id: "japan", name: "日本节点", type: "url-test", regions: ["日本"] },
        ],
        finalGroupId: "main",
      },
    )) as { "proxy-groups": Array<{ name: string; proxies: string[] }> };

    const main = document["proxy-groups"].find((group) => group.name === "节点选择");
    const hongKong = document["proxy-groups"].find((group) => group.name === "香港节点");
    expect(main?.proxies).toEqual(["香港节点", "日本节点", "欧洲 01"]);
    expect(hongKong?.proxies).toEqual(["香港 01"]);
  });

  it("renders DIRECT only once when a group references it repeatedly", () => {
    const document = parse(new ConfigurationRenderer().render([], {
      name: "去重配置",
      groups: [
        { id: "main", name: "全球直连", type: "select", groupRefs: ["DIRECT", "DIRECT", "自动选择"] },
        { id: "auto", name: "自动选择", type: "url-test" },
      ],
      finalGroupId: "main",
    })) as { "proxy-groups": Array<{ name: string; proxies: string[] }> };

    expect(document["proxy-groups"].find((group) => group.name === "全球直连")?.proxies)
      .toEqual(["DIRECT", "自动选择"]);
  });

  it("applies power-saving latency testing without lowering an explicit longer interval", () => {
    const document = parse(new ConfigurationRenderer().render([], {
      groups: [
        { id: "short", name: "短间隔", type: "url-test", interval: 300 },
        { id: "long", name: "长间隔", type: "url-test", interval: 1800 },
      ],
      finalGroupId: "short",
    })) as { "proxy-groups": Array<{ name: string; interval: number; lazy: boolean }> };

    expect(document["proxy-groups"].find((group) => group.name === "短间隔"))
      .toMatchObject({ interval: 900, lazy: true });
    expect(document["proxy-groups"].find((group) => group.name === "长间隔"))
      .toMatchObject({ interval: 1800, lazy: true });
  });

  it("uses the system resolver and disables Fake-IP for system DNS domain rules", () => {
    const document = parse(new ConfigurationRenderer().render([], {
      name: "公司网络",
      groups: [{ id: "company", name: "公司访问", type: "direct" }],
      rules: [
        { id: "suffix", type: "DOMAIN-SUFFIX", value: "dongjiang.com.cn", groupId: "company", dnsResolver: "system" },
        { id: "exact", type: "DOMAIN", value: "sso.dongjiang.com.cn", groupId: "company", dnsResolver: "system" },
      ],
      finalGroupId: "company",
    })) as { dns: { "nameserver-policy": Record<string, string>; "fake-ip-filter": string[] }; rules: string[] };

    expect(document.dns["nameserver-policy"]).toEqual({
      "+.dongjiang.com.cn": "system",
      "sso.dongjiang.com.cn": "system",
    });
    expect(document.dns["fake-ip-filter"]).toEqual(["+.dongjiang.com.cn", "sso.dongjiang.com.cn"]);
    expect(document.rules).toContain("DOMAIN-SUFFIX,dongjiang.com.cn,DIRECT");
  });

  it("matches Taiwan and Korea groups from legacy node names when the stored region is unknown", () => {
    const document = parse(new ConfigurationRenderer().render(
      [
        { id: "tw", name: "🇹🇼 TW+01", protocol: "vless", server: "tw.example.com", port: 443, region: "其他", config: { uuid: "tw" } },
        { id: "kr", name: "🇰🇷 KR+01", protocol: "vless", server: "kr.example.com", port: 443, region: "其他", config: { uuid: "kr" } },
      ],
      {
        name: "地区兼容",
        groups: [
          { id: "taiwan", name: "台湾节点", type: "url-test", regions: ["台湾"] },
          { id: "korea", name: "韩国节点", type: "url-test", regions: ["韩国"] },
        ],
        finalGroupId: "taiwan",
      },
    )) as { "proxy-groups": Array<{ name: string; proxies: string[] }> };

    expect(document["proxy-groups"].find((group) => group.name === "台湾节点")?.proxies).toEqual(["🇹🇼 TW+01"]);
    expect(document["proxy-groups"].find((group) => group.name === "韩国节点")?.proxies).toEqual(["🇰🇷 KR+01"]);
  });
});

describe("generatedConfigFromRuleSets", () => {
  it("keeps reusable rule-set groups isolated and routes flows to their policy group", () => {
    const definition = generatedConfigFromRuleSets("朋友订阅", [
      {
        id: "ai", name: "AI 分流", enabled: true,
        groups: [{
          id: "auto", name: "自动线路", type: "url-test", nodeIds: null, regions: ["香港"], protocols: null,
          testUrl: null, interval: 300, tolerance: 50, enabled: true,
          flows: [{ id: "openai", type: "DOMAIN-SUFFIX", value: "openai.com", noResolve: false, enabled: true }],
        }],
      },
    ]);
    const content = new ConfigurationRenderer().render([], definition);
    expect(content).not.toContain("name: 默认策略");
    expect(content).toContain("name: 自动线路");
    expect(content).not.toContain("AI 分流 · 自动线路");
    expect(content).toContain("DOMAIN-SUFFIX,openai.com,自动线路");
    expect(content).toContain("MATCH,自动线路");
  });

  it("keeps references between ACL-style policy groups and uses its final group", () => {
    const definition = generatedConfigFromRuleSets("朋友订阅", [
      {
        id: "acl", name: "ACL4SSR 全分组", enabled: true,
        groups: [
          {
            id: "auto", name: "♻️ 自动选择", type: "url-test", nodeIds: null, regions: null, protocols: null,
            groupRefs: [], isFinal: false, testUrl: null, interval: 300, tolerance: 50, enabled: true, flows: [],
          },
          {
            id: "final", name: "🐟 漏网之鱼", type: "select", nodeIds: null, regions: null, protocols: null,
            groupRefs: ["♻️ 自动选择", "DIRECT"], isFinal: true, testUrl: null, interval: null, tolerance: null, enabled: true,
            flows: [{ id: "final-flow", type: "DOMAIN-SUFFIX", value: "example.com", noResolve: false, enabled: true }],
          },
        ],
      },
    ]);
    const content = new ConfigurationRenderer().render([], definition);
    expect(content).toContain("name: 🐟 漏网之鱼");
    expect(content).not.toContain("ACL4SSR 全分组 ·");
    expect(content).toContain("- ♻️ 自动选择");
    expect(content).toContain("- DIRECT");
    expect(content).toContain("DOMAIN-SUFFIX,example.com,🐟 漏网之鱼");
    expect(content).toContain("MATCH,🐟 漏网之鱼");
  });

  it("preserves the saved policy-group order in generated YAML", () => {
    const definition = generatedConfigFromRuleSets("排序订阅", [
      {
        id: "ordered", name: "手动排序", enabled: true,
        groups: [
          { id: "first", name: "第一组", type: "select", nodeIds: null, regions: null, protocols: null, enabled: true, testUrl: null, interval: null, tolerance: null, flows: [] },
          { id: "second", name: "第二组", type: "url-test", nodeIds: null, regions: null, protocols: null, enabled: true, testUrl: null, interval: 300, tolerance: 50, flows: [] },
          { id: "third", name: "第三组", type: "direct", nodeIds: null, regions: null, protocols: null, enabled: true, testUrl: null, interval: null, tolerance: null, flows: [] },
        ],
      },
    ]);
    const document = parse(new ConfigurationRenderer().render([], definition)) as {
      "proxy-groups": Array<{ name: string }>;
    };

    expect(document["proxy-groups"].map((group) => group.name)).toEqual(["第一组", "第二组"]);
  });

  it("only qualifies duplicate policy-group names across rule sets", () => {
    const definition = generatedConfigFromRuleSets("朋友订阅", [
      { id: "first", name: "规则集 A", enabled: true, groups: [{ id: "select", name: "节点选择", type: "select", nodeIds: null, regions: null, protocols: null, enabled: true, testUrl: null, interval: null, tolerance: null, flows: [] }] },
      { id: "second", name: "规则集 B", enabled: true, groups: [{ id: "select", name: "节点选择", type: "select", nodeIds: null, regions: null, protocols: null, enabled: true, testUrl: null, interval: null, tolerance: null, flows: [] }] },
    ]);
    const content = new ConfigurationRenderer().render([], definition);
    expect(content).toContain("name: 节点选择（规则集 A）");
    expect(content).toContain("name: 节点选择（规则集 B）");
  });
});

describe("composeGeneratedConfigFromRulePlan", () => {
  const basePlan = {
    id: "acl", name: "ACL4SSR 全分组", enabled: true,
    groups: [{
      id: "google", name: "Google 服务", type: "url-test", nodeIds: null, regions: null, protocols: null,
      testUrl: null, interval: 300, tolerance: 50, enabled: true,
      flows: [
        { id: "google-suffix", type: "DOMAIN-SUFFIX", value: "google.com", noResolve: false, enabled: true },
        { id: "google-exact", type: "DOMAIN", value: "www.google.com", noResolve: false, enabled: true },
      ],
    }],
  };

  it("makes appended policy-group rules win conflicts and reports the override", () => {
    const result = composeGeneratedConfigFromRulePlan("朋友订阅", basePlan, [{
      id: "direct-google", name: "Google 直连", type: "direct", nodeIds: null, regions: null, protocols: null,
      testUrl: null, interval: null, tolerance: null, enabled: true,
      flows: [{ id: "google-direct", type: "DOMAIN-SUFFIX", value: "google.com", noResolve: false, enabled: true }],
    }]);

    expect(result.definition.rules).toEqual([
      expect.objectContaining({ type: "DOMAIN-SUFFIX", value: "google.com", groupId: "append:direct-google" }),
      expect.objectContaining({ type: "DOMAIN", value: "www.google.com", groupId: "plan:acl:google" }),
    ]);
    expect(result.conflicts).toContainEqual(expect.objectContaining({
      winnerGroupName: "Google 直连", overriddenGroupName: "Google 服务", reason: "OVERRIDDEN",
    }));
  });

  it("keeps exact domain rules before broader suffix rules and leaves MATCH to the renderer", () => {
    const result = composeGeneratedConfigFromRulePlan("朋友订阅", undefined, [{
      id: "mixed", name: "混合规则", type: "select", nodeIds: null, regions: null, protocols: null,
      testUrl: null, interval: null, tolerance: null, enabled: true,
      flows: [
        { id: "suffix", type: "DOMAIN-SUFFIX", value: "google.com", noResolve: false, enabled: true },
        { id: "exact", type: "DOMAIN", value: "www.google.com", noResolve: false, enabled: true },
      ],
    }]);

    expect(result.definition.rules?.map((rule) => rule.type)).toEqual(["DOMAIN", "DOMAIN-SUFFIX"]);
    expect(result.definition.rules).not.toContainEqual(expect.objectContaining({ type: "MATCH" }));
  });

  it("places specialist groups ahead of the node-selection catch-all", () => {
    const result = composeGeneratedConfigFromRulePlan("朋友订阅", {
      id: "acl", name: "ACL4SSR 全分组", enabled: true,
      groups: [
        {
          id: "select", name: "🚀 节点选择", type: "select", nodeIds: null, regions: null, protocols: null,
          testUrl: null, interval: null, tolerance: null, enabled: true,
          flows: [{ id: "select-openai", type: "DOMAIN-SUFFIX", value: "openai.com", noResolve: false, enabled: true }],
        },
        {
          id: "ai", name: "💬 Ai平台", type: "select", nodeIds: null, regions: null, protocols: null,
          testUrl: null, interval: null, tolerance: null, enabled: true,
          flows: [{ id: "ai-openai", type: "DOMAIN-KEYWORD", value: "openai", noResolve: false, enabled: true }],
        },
      ],
    }, []);

    expect(result.definition.rules?.map((rule) => [rule.type, rule.value, rule.groupId])).toEqual([
      ["DOMAIN-KEYWORD", "openai", "plan:acl:ai"],
      ["DOMAIN-SUFFIX", "openai.com", "plan:acl:select"],
    ]);
  });

  it("deduplicates identical flows with the same rendered target", () => {
    const result = composeGeneratedConfigFromRulePlan("朋友订阅", undefined, [
      {
        id: "first-direct", name: "国内直连", type: "direct", nodeIds: null, regions: null, protocols: null,
        testUrl: null, interval: null, tolerance: null, enabled: true,
        flows: [{ id: "first-flow", type: "DOMAIN-SUFFIX", value: "example.cn", noResolve: false, enabled: true }],
      },
      {
        id: "second-direct", name: "备用直连", type: "direct", nodeIds: null, regions: null, protocols: null,
        testUrl: null, interval: null, tolerance: null, enabled: true,
        flows: [{ id: "second-flow", type: "DOMAIN-SUFFIX", value: "example.cn", noResolve: false, enabled: true }],
      },
    ]);

    expect(result.definition.rules).toHaveLength(1);
    expect(result.conflicts).toContainEqual(expect.objectContaining({
      winnerGroupName: "国内直连", overriddenGroupName: "备用直连", reason: "DUPLICATE",
    }));
  });
});
