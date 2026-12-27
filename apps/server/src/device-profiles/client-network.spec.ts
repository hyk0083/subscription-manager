import { BadRequestException } from "@nestjs/common";
import { DeviceClient } from "@prisma/client";
import { parse } from "yaml";
import { applyNetwork, validateNetwork } from "./client-network";

describe("client network settings", () => {
  it("validates each client's supported settings and rejects injections", () => {
    expect(validateNetwork(DeviceClient.SURGE_MAC, { dns: "system", ipv6: true, excludeSimple: false, bypass: true }))
      .toEqual({ dns: "system", ipv6: true, excludeSimple: false, bypass: true });
    expect(validateNetwork(DeviceClient.STASH, { dns: "192.0.2.2", ipv6: false, dnsIpv6: false }))
      .toEqual({ dns: "192.0.2.2", ipv6: false, dnsIpv6: false });
    expect(validateNetwork(DeviceClient.SHADOWROCKET, { ips: ["192.0.2.89", "fd00::/8", "192.0.2.89"] }))
      .toEqual({ ips: ["192.0.2.89/32", "fd00::/8"] });
    expect(() => validateNetwork(DeviceClient.OPENCLASH, { bypass: true })).toThrow(BadRequestException);
    expect(() => validateNetwork(DeviceClient.SURGE_IOS, { dns: "1.1.1.1\nsecret=x" })).toThrow(BadRequestException);
    expect(() => validateNetwork(DeviceClient.SHADOWROCKET, { ips: ["10.0.0.0/99"] })).toThrow(BadRequestException);
    expect(() => validateNetwork(DeviceClient.STASH, { unknown: true })).toThrow(BadRequestException);
  });

  it("merges Surge general settings without removing existing values or sections", () => {
    const template = `#!MANAGED-CONFIG https://example.test/sub interval=86400 strict=false\r\n[General]\r\ndns-server = 8.8.8.8\r\nskip-proxy = localhost, *.local\r\n[Rule]\r\nFINAL,DIRECT\r\n`;
    const result = applyNetwork(DeviceClient.SURGE_MAC, template, {
      dns: "system", ipv6: true, excludeSimple: true, bypass: true,
    });
    expect(result).toContain("dns-server = system\r\n");
    expect(result).toContain("ipv6 = true\r\n");
    expect(result).toContain("exclude-simple-hostnames = true\r\n");
    expect(result).toContain("skip-proxy = localhost, *.local, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16\r\n");
    expect(result).toContain("tun-excluded-routes = 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16\r\n[Rule]");
    expect(result.match(/10\.0\.0\.0\/8/g)).toHaveLength(2);
    expect(applyNetwork(DeviceClient.SURGE_MAC, result, { bypass: true })).toBe(result);
  });

  it("adds a General section after a managed header when absent", () => {
    const result = applyNetwork(DeviceClient.SURGE_IOS,
      "#!MANAGED-CONFIG https://example.test/sub interval=86400 strict=false\n[Rule]\nFINAL,DIRECT\n",
      { ipv6: false });
    expect(result).toMatch(/^#!MANAGED-CONFIG .*\n\[General\]\nipv6 = false\n\[Rule\]/);
  });

  it("updates only requested Stash fields and preserves the remaining document", () => {
    const template = "proxies: [{name: HK, password: secret}]\ndns:\n  nameserver: [8.8.8.8]\n  enhanced-mode: fake-ip\nipv6: true\nrules: [\"MATCH,DIRECT\"]\n";
    const result = parse(applyNetwork(DeviceClient.STASH, template,
      { dns: "system", ipv6: false, dnsIpv6: false }));
    expect(result.dns).toEqual({ nameserver: ["system"], "enhanced-mode": "fake-ip", ipv6: false });
    expect(result.ipv6).toBe(false);
    expect(result.proxies[0].password).toBe("secret");
    expect(result.rules).toEqual(["MATCH,DIRECT"]);
  });

  it("prepends Shadowrocket IP rules without replacing unrelated rules", () => {
    const template = "proxies: []\nrules:\n  - DOMAIN,example.com,Proxy\n  - MATCH,Proxy\n";
    const result = parse(applyNetwork(DeviceClient.SHADOWROCKET, template,
      { ips: ["192.0.2.89", "192.168.0.0/16", "fd00::/8"] }));
    expect(result.rules).toEqual([
      "IP-CIDR,192.0.2.89/32,DIRECT,no-resolve",
      "IP-CIDR,192.168.0.0/16,DIRECT,no-resolve",
      "IP-CIDR6,fd00::/8,DIRECT,no-resolve",
      "DOMAIN,example.com,Proxy", "MATCH,Proxy",
    ]);
    expect(applyNetwork(DeviceClient.SHADOWROCKET, stringifyForTest(result), { ips: ["192.0.2.89"] }))
      .not.toContain("IP-CIDR,192.0.2.89/32,DIRECT,no-resolve\n  - IP-CIDR,192.0.2.89");
  });

  it("is byte-identical when settings are absent", () => {
    const content = "dns: {enable: true}\nrules: [MATCH,DIRECT]\n";
    expect(applyNetwork(DeviceClient.STASH, content)).toBe(content);
    expect(applyNetwork(DeviceClient.STASH, content, {})).toBe(content);
  });
});

const stringifyForTest = (value: unknown) => require("yaml").stringify(value, { lineWidth: 0 });
