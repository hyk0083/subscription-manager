import { BadRequestException } from "@nestjs/common";
import { DeviceClient } from "@prisma/client";
import { mapRuleLine, renderMatch, validateMatchFlow } from "./routing-match";

describe("routing match types", () => {
  it.each([
    ["DOMAIN", "WWW.Example.COM.", "DOMAIN", "www.example.com"],
    ["DOMAIN-SUFFIX", "+.Example.COM", "DOMAIN-SUFFIX", "example.com"],
    ["DOMAIN-KEYWORD", "Claude", "DOMAIN-KEYWORD", "claude"],
    ["DOMAIN-WILDCARD", "*.Example.?om", "DOMAIN-WILDCARD", "*.example.?om"],
    ["IP", "192.0.2.8", "IP-CIDR", "192.0.2.8/32"],
    ["IP-CIDR", "192.0.2.0/24", "IP-CIDR", "192.0.2.0/24"],
    ["IP-CIDR6", "2001:DB8::/32", "IP-CIDR6", "2001:db8::/32"],
    ["GEOIP", "cn", "GEOIP", "CN"],
    ["GEOSITE", "geolocation-!cn", "GEOSITE", "geolocation-!cn"],
    ["IP-ASN", "001335", "IP-ASN", "1335"],
    ["SRC-IP-CIDR", "192.0.2.0/24", "SRC-IP-CIDR", "192.0.2.0/24"],
    ["SRC-IP-CIDR", "192.0.2.9", "SRC-IP-CIDR", "192.0.2.9/32"],
    ["DST-PORT", "00443", "DST-PORT", "443"],
    ["SRC-PORT", "8080", "SRC-PORT", "8080"],
    ["NETWORK", "udp", "NETWORK", "UDP"],
    ["DOMAIN-REGEX", "^api[0-9]+[.]example[.]com$", "DOMAIN-REGEX", "^api[0-9]+[.]example[.]com$"],
    ["RULE-SET", "ACL4SSR Google", "RULE-SET", "ACL4SSR Google"],
    ["LOGIC", "AND,((NETWORK,TCP),(DST-PORT,443))", "LOGIC", "AND,((NETWORK,TCP),(DST-PORT,443))"],
  ])("normalizes %s", (match, domain, expectedMatch, expectedDomain) => {
    expect(validateMatchFlow({ match, domain })).toEqual({ match: expectedMatch, domain: expectedDomain });
  });

  it.each([
    ["DOMAIN", "http://example.com"], ["DOMAIN-WILDCARD", "example.com"],
    ["IP-CIDR", "192.0.2.1/33"], ["SRC-IP-CIDR", "bad/24"],
    ["IP-ASN", "0"], ["DST-PORT", "65536"], ["NETWORK", "ICMP"],
    ["DOMAIN-REGEX", "("], ["LOGIC", "AND,((SCRIPT,bad))"],
  ])("rejects invalid %s", (match, domain) => {
    expect(() => validateMatchFlow({ match, domain })).toThrow(BadRequestException);
  });

  it("maps Surge names without silently widening the rule", () => {
    expect(renderMatch(DeviceClient.SURGE_MAC, "SRC-IP-CIDR")).toBe("SRC-IP");
    expect(renderMatch(DeviceClient.SURGE_IOS, "DST-PORT")).toBe("DEST-PORT");
    expect(renderMatch(DeviceClient.SURGE_MAC, "NETWORK")).toBe("PROTOCOL");
    expect(mapRuleLine(DeviceClient.SURGE_MAC, "DST-PORT,443,Proxy")).toBe("DEST-PORT,443,Proxy");
    expect(mapRuleLine(DeviceClient.SURGE_MAC,
      "LOGIC,AND,((NETWORK,TCP),(DST-PORT,443)),Proxy"))
      .toBe("AND,((PROTOCOL,TCP),(DEST-PORT,443)),Proxy");
    expect(mapRuleLine(DeviceClient.SURGE_IOS, "PROCESS-NAME,Telegram,DIRECT"))
      .toBe("PROCESS-NAME,Telegram,DIRECT #!MACOS-ONLY");
    expect(() => renderMatch(DeviceClient.SURGE_MAC, "DOMAIN-REGEX")).toThrow(/Surge/);
  });

  it("rejects unverified Shadowrocket and free-form rule-set behavior", () => {
    expect(renderMatch(DeviceClient.SHADOWROCKET, "DOMAIN-KEYWORD")).toBe("DOMAIN-KEYWORD");
    expect(() => renderMatch(DeviceClient.SHADOWROCKET, "IP-ASN")).toThrow(/Shadowrocket/);
    expect(() => renderMatch(DeviceClient.STASH, "RULE-SET")).toThrow(/外部规则库/);
  });
});
