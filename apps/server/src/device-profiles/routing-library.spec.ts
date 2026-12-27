import { DeviceClient } from "@prisma/client";
import { buildLibrary, reconcileLibrary } from "./routing-library";
import { Rule } from "./routing-types";

const yaml = (google = "Google") => `proxies: []
proxy-groups:
  - {name: Google, type: select, proxies: [DIRECT]}
  - {name: YouTube, type: select, proxies: [DIRECT]}
rules:
  - DOMAIN-SUFFIX,google.com,${google}
  - DOMAIN,www.youtube.com,YouTube
  - DOMAIN-SUFFIX,example.lan,DIRECT
  - DOMAIN,only-yaml.example,Google
  - MATCH,Google
`;
const surge = `[General]
ipv6 = false
[Proxy Group]
Google = select, DIRECT
YouTube = select, DIRECT
[Rule]
DOMAIN-SUFFIX,google.com,"Google"
DOMAIN,www.youtube.com,YouTube
DOMAIN-SUFFIX,example.lan,DIRECT
FINAL,Google
`;
const templates = [
  { client: DeviceClient.OPENCLASH, template: yaml() },
  { client: DeviceClient.CLASH_VERGE, template: yaml() },
  { client: DeviceClient.STASH, template: yaml() },
  { client: DeviceClient.SHADOWROCKET, template: yaml() },
  { client: DeviceClient.SURGE_MAC, template: surge },
  { client: DeviceClient.SURGE_IOS, template: surge },
];

it("lifts only common public domain rules into stable policy groups", () => {
  const first = buildLibrary(templates), second = buildLibrary([...templates].reverse());
  expect(first.map((rule) => [rule.name, rule.flows])).toEqual([
    ["Google", [{ match: "DOMAIN-SUFFIX", domain: "google.com" }]],
    ["YouTube", [{ match: "DOMAIN", domain: "www.youtube.com" }]],
  ]);
  expect(new Map(second.map((rule) => [rule.name, rule.id])))
    .toEqual(new Map(first.map((rule) => [rule.name, rule.id])));
  expect(JSON.stringify(first)).not.toContain("example.lan");
  expect(JSON.stringify(first)).not.toContain("only-yaml");
});

it("excludes policy disagreements and repeated domains", () => {
  expect(buildLibrary(templates.map((item, index) => index === 1
    ? { ...item, template: yaml("DIRECT") } : item))).toEqual([
    expect.objectContaining({ name: "YouTube" }),
  ]);
  const repeated = templates.map((item) => ({
    ...item,
    template: item.client === DeviceClient.SURGE_MAC || item.client === DeviceClient.SURGE_IOS
      ? item.template.replace('DOMAIN-SUFFIX,google.com,"Google"',
        'DOMAIN-SUFFIX,google.com,"Google"\nDOMAIN,google.com,Google')
      : item.template.replace("  - DOMAIN-SUFFIX,google.com,Google",
        "  - DOMAIN-SUFFIX,google.com,Google\n  - DOMAIN,google.com,Google"),
  }));
  expect(buildLibrary(repeated).flatMap((rule) => rule.flows)
    .some((flow) => flow.domain === "google.com")).toBe(false);
});

const baseline: Rule[] = [{
  id: "google", name: "Google", enabled: true,
  flows: [{ match: "DOMAIN-SUFFIX", domain: "google.com" }], refs: [], excluded: [],
  action: { type: "policy", policy: "Google" },
}];

it("keeps a matching administrator rule byte-identical and removes its duplicate row", () => {
  const rows = [{ match: "DOMAIN-SUFFIX", domain: "google.com", policy: "Google", origin: "管理员 · Google" }];
  expect(reconcileLibrary(DeviceClient.OPENCLASH, yaml(), baseline, rows))
    .toEqual({ template: yaml(), rows: [] });
  expect(reconcileLibrary(DeviceClient.SURGE_MAC, surge, baseline, rows))
    .toEqual({ template: surge, rows: [] });
});

it("removes the old baseline when overridden, disabled or excluded", () => {
  const override = [{ match: "DOMAIN-SUFFIX", domain: "google.com", policy: "DIRECT", origin: "用户 · Google" }];
  const yamlResult = reconcileLibrary(DeviceClient.STASH, yaml(), baseline, override);
  expect(yamlResult.template).not.toContain("DOMAIN-SUFFIX,google.com,Google");
  expect(yamlResult.rows).toEqual(override);
  const removed = reconcileLibrary(DeviceClient.SURGE_IOS, surge, baseline, []);
  expect(removed.template).not.toContain('DOMAIN-SUFFIX,google.com,"Google"');
  expect(removed.template).toContain("DOMAIN,www.youtube.com,YouTube");
});

it("leaves a compiled row when the baseline line is absent from that client", () => {
  const missing = yaml().replace("  - DOMAIN-SUFFIX,google.com,Google\n", "");
  const rows = [{ match: "DOMAIN-SUFFIX", domain: "google.com", policy: "Google", origin: "管理员 · Google" }];
  expect(reconcileLibrary(DeviceClient.CLASH_VERGE, missing, baseline, rows))
    .toEqual({ template: missing, rows });
});
