import { BadRequestException } from "@nestjs/common";
import { DeviceClient } from "@prisma/client";
import { parse } from "yaml";
import { inspectTemplate, renderRouting } from "./routing-format";

const yamlBlock = `proxies:
  - { name: HK, type: anytls, server: hk.test, port: 443, password: secret }
proxy-groups:
  - { name: Proxy, type: select, proxies: [HK, DIRECT] }
rules:
  - DOMAIN,old.example,Proxy
  - MATCH,Proxy
dns: { enable: true }
`;
const yamlInline = `proxies: [{name: HK, type: anytls, server: hk.test, port: 443, password: secret}]
proxy-groups: [{name: Proxy, type: select, proxies: [HK, DIRECT]}]
rules: ["DOMAIN,old.example,Proxy", "MATCH,Proxy"]
`;
const surge = `#!MANAGED-CONFIG https://old.example/sub interval=3600 strict=true
[General]
ipv6 = false
[Proxy]
HK = anytls, hk.test, 443, password=secret
[Proxy Group]
Proxy = select, HK, DIRECT
[Rule]
; keep this comment
DOMAIN,old.example,Proxy
FINAL,Proxy
[Host]
router.test = 10.0.0.1
`;

describe.each([DeviceClient.OPENCLASH, DeviceClient.STASH, DeviceClient.SHADOWROCKET])(
  "YAML routing adapter %s", (client) => {
    it("inspects policies, nodes, rules and fallback without credentials", () => {
      const result = inspectTemplate(client, yamlBlock);
      expect(result).toEqual({
        policies: ["DIRECT", "REJECT", "Proxy"], nodes: ["HK"],
        rules: ["DOMAIN,old.example,Proxy", "MATCH,Proxy"], fallback: "Proxy",
      });
      expect(JSON.stringify(result)).not.toContain("secret");
      expect(JSON.stringify(result)).not.toContain("hk.test");
    });

    it("prepends compiled rules, replaces only fallback, and preserves properties", () => {
      const result = parse(renderRouting(
        client, yamlBlock, ["DOMAIN,new.example,DIRECT"], "REJECT",
      ));
      expect(result.rules).toEqual([
        "DOMAIN,new.example,DIRECT", "DOMAIN,old.example,Proxy", "MATCH,REJECT",
      ]);
      expect(result.proxies[0].password).toBe("secret");
      expect(result.dns).toEqual({ enable: true });
    });
  },
);

it("supports inline YAML and preserves exact text for a no-op", () => {
  expect(inspectTemplate(DeviceClient.STASH, yamlInline).fallback).toBe("Proxy");
  expect(renderRouting(DeviceClient.STASH, yamlInline, [], null)).toBe(yamlInline);
});

it("supports rules-only YAML, safe block insertion and no-resolve suffixes", () => {
  const template = "rules:\n  - MATCH,DIRECT\n";
  expect(inspectTemplate(DeviceClient.OPENCLASH, template)).toMatchObject({
    policies: ["DIRECT", "REJECT"], nodes: [], fallback: "DIRECT",
  });
  const rendered = renderRouting(DeviceClient.OPENCLASH, template,
    ["IP-CIDR,192.0.2.0/24,DIRECT,no-resolve"], null);
  expect(rendered).toBe(
    'rules:\n  - "IP-CIDR,192.0.2.0/24,DIRECT,no-resolve"\n  - MATCH,DIRECT\n',
  );
});

describe.each([DeviceClient.SURGE_MAC, DeviceClient.SURGE_IOS])(
  "Surge routing adapter %s", (client) => {
    it("inspects and renders while preserving non-rule sections", () => {
      const inspected = inspectTemplate(client, surge);
      expect(inspected).toMatchObject({
        policies: ["DIRECT", "REJECT", "Proxy"], nodes: ["HK"], fallback: "Proxy",
      });
      const result = renderRouting(
        client, surge, ["DOMAIN,new.example,DIRECT"], "REJECT", "https://new.example/sub",
      );
      expect(result).toContain("[Rule]\nDOMAIN,new.example,DIRECT\n; keep this comment\nDOMAIN,old.example,Proxy\nFINAL,REJECT\n[Host]");
      expect(result).toContain("HK = anytls, hk.test, 443, password=secret");
      expect(result).toMatch(/^#!MANAGED-CONFIG https:\/\/new\.example\/sub interval=86400 strict=false/);
    });

    it("changes only the managed header on an otherwise empty update", () => {
      const result = renderRouting(client, surge, [], null, "https://new.example/sub");
      expect(result.replace("https://new.example/sub interval=86400 strict=false",
        "https://old.example/sub interval=3600 strict=true")).toBe(surge);
    });
  },
);

it("rejects unknown policies, fallback injection, unsafe managed URLs and malformed templates", () => {
  expect(() => renderRouting(DeviceClient.OPENCLASH, yamlBlock,
    ["DOMAIN,example.com,Missing"], null)).toThrow(BadRequestException);
  expect(() => renderRouting(DeviceClient.OPENCLASH, yamlBlock,
    ["MATCH,DIRECT"], null)).toThrow(BadRequestException);
  expect(() => renderRouting(DeviceClient.SURGE_MAC, surge, [], "Missing"))
    .toThrow(BadRequestException);
  expect(() => renderRouting(DeviceClient.SURGE_MAC, surge, [], null,
    "https://ok.example/\nBAD")) .toThrow(BadRequestException);
  expect(() => inspectTemplate(DeviceClient.OPENCLASH,
    "proxies: []\nproxy-groups: []\nrules: [{bad: value}]"))
    .toThrow(BadRequestException);
});

it("renders client-specific special match names and rejects unsupported matches", () => {
  const surgeRule = renderRouting(DeviceClient.SURGE_MAC, surge,
    ["DST-PORT,443,DIRECT", "NETWORK,UDP,DIRECT", "SRC-IP-CIDR,192.0.2.0/24,DIRECT"], null);
  expect(surgeRule).toContain("DEST-PORT,443,DIRECT");
  expect(surgeRule).toContain("PROTOCOL,UDP,DIRECT");
  expect(surgeRule).toContain("SRC-IP,192.0.2.0/24,DIRECT");
  expect(() => renderRouting(DeviceClient.SURGE_IOS, surge,
    ["DOMAIN-REGEX,^api[0-9]+[.]example[.]com$,DIRECT"], null)).toThrow(/Surge/);
  expect(() => renderRouting(DeviceClient.SHADOWROCKET, yamlBlock,
    ["IP-ASN,13335,DIRECT,no-resolve"], null)).toThrow(/Shadowrocket/);
});

it('inserts at the actual top-level rules key, not dns.respect-rules',()=>{
  const template = 'dns:\n  respect-rules: false\nrules:\n  - MATCH,DIRECT\n';
  const result = parse(renderRouting(DeviceClient.OPENCLASH,template,['DOMAIN-SUFFIX,example.com,DIRECT'],null));
  expect(result.dns['respect-rules']).toBe(false);
  expect(result.rules).toEqual(['DOMAIN-SUFFIX,example.com,DIRECT','MATCH,DIRECT']);
})
