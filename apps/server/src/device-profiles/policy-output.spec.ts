import { BadRequestException } from "@nestjs/common";
import { DeviceClient } from "@prisma/client";
import { parse } from "yaml";
import { ManagedPolicy } from "./managed-policy";
import { applyPolicies } from "./policy-output";

const yaml = `proxies:\n  - {name: Entry, type: anytls, server: entry.test, port: 443, password: entry-secret}\n  - {name: Exit, type: anytls, server: exit.test, port: 443, password: exit-secret}\n  - {name: JP, type: anytls, server: jp.test, port: 443, password: jp-secret}\nproxy-groups:\n  - {name: Airport, type: select, proxies: [Entry, Exit, JP]}\n  - {name: Existing, type: select, proxies: [JP]}\nrules: [MATCH,Existing]\n`;
const surge = `#!MANAGED-CONFIG https://example.test/sub interval=86400 strict=false\n[Proxy]\nEntry = anytls, entry.test, 443, password=entry-secret\nExit = anytls, exit.test, 443, password=exit-secret\nJP = anytls, jp.test, 443, password=jp-secret\n[Proxy Group]\nAirport = select, Entry, Exit, JP\nExisting = select, JP\n[Rule]\nFINAL,Existing\n`;
const group = (value: Partial<ManagedPolicy> = {}): ManagedPolicy => ({
  id: "g", ownerId: null, name: "Managed", type: "select", members: ["Exit"], refs: [], airports: [], regions: [],
  interval: 600, tolerance: 100, ...value,
});

describe("managed policy output", () => {
  it("is byte-identical without managed groups and replaces same-name groups", () => {
    expect(applyPolicies(DeviceClient.STASH, yaml, [])).toBe(yaml);
    const document = parse(applyPolicies(DeviceClient.STASH, yaml, [group({ name: "Existing", members: ["Exit"] })]));
    expect(document["proxy-groups"].filter((item: any) => item.name === "Existing")).toEqual([
      expect.objectContaining({ name: "Existing", type: "select", proxies: ["Exit"] }),
    ]);
    expect(document.proxies.find((item: any) => item.name === "Exit").password).toBe("exit-secret");
  });

  it("renders supported and downgraded group types without changing unrelated data", () => {
    const document = parse(applyPolicies(DeviceClient.OPENCLASH, yaml, [
      group({ name: "Smart", type: "smart" }), group({ name: "Random", type: "random" }),
      group({ name: "Network", type: "subnet", defaultRoute: "Exit", wifi: "Home", wifiRoute: "JP" }),
    ]));
    expect(document["proxy-groups"].find((item: any) => item.name === "Smart").type).toBe("url-test");
    expect(document["proxy-groups"].find((item: any) => item.name === "Random").type).toBe("load-balance");
    expect(document["proxy-groups"].find((item: any) => item.name === "Network")).toMatchObject({ type: "select", proxies: ["Exit"] });
    expect(document.rules).toEqual(["MATCH", "Existing"]);
  });

  it("keeps YAML chains private by cloning only the selected exits", () => {
    const document = parse(applyPolicies(DeviceClient.STASH, yaml, [group({ via: "Entry" })]));
    const managed = document["proxy-groups"].find((item: any) => item.name === "Managed");
    const alias = document.proxies.find((item: any) => item.name === managed.proxies[0]);
    expect(alias).toMatchObject({ server: "exit.test", password: "exit-secret", "dialer-proxy": "Entry" });
    expect(document.proxies.find((item: any) => item.name === "Exit")).not.toHaveProperty("dialer-proxy");
    expect(document.proxies.filter((item: any) => item.server === "exit.test")).toHaveLength(2);
  });

  it("uses Surge scoped aliases and native smart/subnet/load-balance types", () => {
    const result = applyPolicies(DeviceClient.SURGE_MAC, surge, [
      group({ name: "Chained", type: "smart", via: "Entry" }),
      group({ name: "Network", type: "subnet", defaultRoute: "Exit", wifi: "Home", wifiRoute: "JP" }),
      group({ name: "Balance", type: "load-balance", members: ["Exit", "JP"] }),
    ]);
    expect(result).toMatch(/Chained = smart, SM链路-[^,]+, url=/);
    expect(result).toMatch(/SM链路-[^=]+ = anytls, exit\.test, 443, password=exit-secret, underlying-proxy=Entry/);
    expect(result).toContain("Network = subnet, default=Exit, SSID:Home=JP");
    expect(result).toContain("Balance = load-balance, Exit, JP");
    expect(result).toContain("Entry = anytls, entry.test, 443, password=entry-secret");
  });

  it("chains nested managed groups and never rewrites equals signs outside Proxy Group", () => {
    const source = surge.replace("[Proxy]", "[General]\ndns-server = system\n[Proxy]")
      .replace("[Rule]", "[Script]\nexample = type=cron,script-path=test.js\n[Rule]");
    const childrenFirst = [
      group({ name: "Child", members: ["Exit", "JP"] }),
      group({ name: "Parent", members: [], refs: ["Child"], via: "Entry" }),
    ];
    const result = applyPolicies(DeviceClient.SURGE_MAC, source, childrenFirst);
    expect(result).toContain("dns-server = system");
    expect(result).toContain("example = type=cron,script-path=test.js");
    expect(result).toContain("Child = select, Exit, JP");
    expect(result).toMatch(/Parent = select, SM链路-[^,\n]+/);
    expect(result.match(/underlying-proxy=Entry/g)).toHaveLength(2);

    const document = parse(applyPolicies(DeviceClient.STASH, yaml, childrenFirst));
    expect(document["proxy-groups"].find((item: any) => item.name === "Child").proxies).toEqual(["Exit", "JP"]);
    const parent = document["proxy-groups"].find((item: any) => item.name === "Parent");
    const alias = document["proxy-groups"].find((item: any) => item.name === parent.proxies[0]);
    expect(alias.proxies).toHaveLength(2);
  });

  it("does not overwrite an existing private chain", () => {
    const chainedYaml = yaml.replace("name: Exit,", "name: Exit, dialer-proxy: JP,");
    expect(() => applyPolicies(DeviceClient.STASH, chainedYaml, [group({ via: "Entry" })])).toThrow("已有的前置代理");
    const chainedSurge = surge.replace("Exit = anytls, exit.test, 443, password=exit-secret",
      "Exit = anytls, exit.test, 443, password=exit-secret, underlying-proxy=JP");
    expect(() => applyPolicies(DeviceClient.SURGE_MAC, chainedSurge, [group({ via: "Entry" })])).toThrow("已有的前置代理");
    const groupedSurge = surge.replace("Existing = select, JP", "Existing = select, JP, underlying-proxy=JP");
    expect(() => applyPolicies(DeviceClient.SURGE_MAC, groupedSurge, [group({ members: ["Existing"], via: "Entry" })]))
      .toThrow("已有的前置代理");
  });

  it("blocks Shadowrocket chain weakening unless an explicit fallback is selected", () => {
    expect(() => applyPolicies(DeviceClient.SHADOWROCKET, yaml, [group({ via: "Entry" })])).toThrow(BadRequestException);
    const backup = parse(applyPolicies(DeviceClient.SHADOWROCKET, yaml, [group({ via: "Entry", fail: "backup", backup: "Existing" })]));
    expect(backup["proxy-groups"].find((item: any) => item.name === "Managed").proxies).toEqual(["Existing"]);
    const single = parse(applyPolicies(DeviceClient.SHADOWROCKET, yaml, [group({ via: "Entry", fail: "single" })]));
    expect(single["proxy-groups"].find((item: any) => item.name === "Managed").proxies).toEqual(["Exit"]);
    const reject = parse(applyPolicies(DeviceClient.SHADOWROCKET, yaml, [group({ via: "Entry", fail: "reject" })]));
    expect(reject["proxy-groups"].find((item: any) => item.name === "Managed").proxies).toEqual(["REJECT"]);
  });

  it("filters template-origin members per client but rejects explicit missing names and cycles", () => {
    const document = parse(applyPolicies(DeviceClient.STASH, yaml, [group({ template: true, members: ["Missing", "JP"] })]));
    expect(document["proxy-groups"].find((item: any) => item.name === "Managed").proxies).toEqual(["JP"]);
    expect(() => applyPolicies(DeviceClient.STASH, yaml, [group({ members: ["Missing"] })])).toThrow("不存在");
    expect(() => applyPolicies(DeviceClient.STASH, yaml, [
      group({ name: "A", refs: ["B"] }), group({ name: "B", refs: ["A"] }),
    ])).toThrow("循环");
  });
});
