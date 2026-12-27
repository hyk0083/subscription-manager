import { BadRequestException } from "@nestjs/common";
import { listSources, readSources, validateFlow } from "./routing-sources";

describe("routing sources", () => {
  it("lists enabled local ACL4SSR and TOWER policy groups with stable ids", async () => {
    const db = { ruleSet: { findMany: jest.fn().mockResolvedValue([
      {
        id: "acl-google", name: "Google", syncProvider: "ACL4SSR",
        updatedAt: new Date("2026-01-01T00:00:00Z"),
        lastSyncedAt: new Date("2026-02-01T00:00:00Z"),
        groups: [{ _count: { flows: 3 } }, { _count: { flows: 2 } }],
      },
      {
        id: "tower-empty", name: "Empty", syncProvider: "TOWER",
        updatedAt: new Date("2026-01-01T00:00:00Z"), lastSyncedAt: null,
        groups: [{ _count: { flows: 0 } }],
      },
    ]) } };
    await expect(listSources(db as never)).resolves.toEqual([{
      id: "acl-google", name: "Google", provider: "ACL4SSR", count: 5,
      updatedAt: "2026-02-01T00:00:00.000Z",
    }]);
    expect(db.ruleSet.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ kind: "POLICY_GROUP", enabled: true }),
    }));
  });

  it("reads ordered sources, normalizes, deduplicates and skips malformed external rows", async () => {
    const db = { ruleSet: { findMany: jest.fn().mockResolvedValue([{
      id: "source",
      groups: [
        { flows: [
          { type: "domain-suffix", value: ".Example.COM.", noResolve: false },
          { type: "IP-CIDR", value: "10.0.0.0/8", noResolve: true },
          { type: "MATCH", value: "anything", noResolve: false },
        ] },
        { flows: [{ type: "DOMAIN-SUFFIX", value: "example.com", noResolve: false }] },
      ],
    }]) } };
    const result = await readSources(db as never, ["source", "missing", "source"]);
    expect([...result]).toEqual([["source", [
      { match: "DOMAIN-SUFFIX", domain: "example.com" },
      { match: "IP-CIDR", domain: "10.0.0.0/8", noResolve: true },
    ]]]);
  });

  it.each([
    [{ match: "domain", domain: "WWW.Example.COM." }, { match: "DOMAIN", domain: "www.example.com" }],
    [{ match: "IP-CIDR6", domain: "2001:DB8::/32", noResolve: true }, { match: "IP-CIDR6", domain: "2001:db8::/32", noResolve: true }],
    [{ match: "GEOIP", domain: "cn" }, { match: "GEOIP", domain: "CN" }],
    [{ match: "GEOSITE", domain: "geolocation-!cn" }, { match: "GEOSITE", domain: "geolocation-!cn" }],
    [{ match: "DOMAIN-KEYWORD", domain: "Google" }, { match: "DOMAIN-KEYWORD", domain: "google" }],
    [{ match: "IP", domain: "192.0.2.8" }, { match: "IP-CIDR", domain: "192.0.2.8/32" }],
    [{ match: "PROCESS-NAME", domain: "Google Chrome Helper" }, { match: "PROCESS-NAME", domain: "Google Chrome Helper" }],
  ])("validates and normalizes %o", (input, output) => {
    expect(validateFlow(input)).toEqual(output);
  });

  it.each([
    { match: "MATCH", domain: "anything" },
    { match: "DOMAIN", domain: "example.com,DIRECT" },
    { match: "DOMAIN-SUFFIX", domain: "bad\nREJECT" },
    { match: "IP-CIDR", domain: "10.0.0.0/99" },
    { match: "IP-CIDR6", domain: "10.0.0.0/8" },
    { match: "GEOIP", domain: "../../CN" },
    { match: "GEOSITE", domain: "category ads" },
    { match: "PROCESS-NAME", domain: "/usr/bin/curl" },
    { match: "DOMAIN", domain: "example.com", noResolve: true },
    { match: "DOMAIN", domain: "example.com", noResolve: "true" as never },
  ])("rejects unsafe or unsupported manual flow %o", (flow) => {
    expect(() => validateFlow(flow)).toThrow(BadRequestException);
  });

  it("rejects injected source ids before querying", async () => {
    const db = { ruleSet: { findMany: jest.fn() } };
    await expect(readSources(db as never, ["ok\nother"])).rejects.toThrow(BadRequestException);
    expect(db.ruleSet.findMany).not.toHaveBeenCalled();
  });
});
