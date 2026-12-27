import { BadRequestException } from "@nestjs/common";
import { DeviceClient } from "@prisma/client";
import {
  deviceContentDisposition,
  normalizeDeviceRules,
  renderDeviceTemplate,
  validateDeviceTemplate,
} from "./device-profile-renderer";

describe("device profile rendering", () => {
  const rules = [
    { domain: "EXAMPLE.COM.", match: "DOMAIN-SUFFIX" as const, policy: "DIRECT" as const },
    { domain: "blocked.example", match: "DOMAIN" as const, policy: "REJECT" as const },
  ];

  it("prepends normalized rules to YAML without exposing a different format", () => {
    const rendered = renderDeviceTemplate(
      DeviceClient.OPENCLASH,
      "proxies: []\nrules:\n- MATCH,Proxy\n",
      rules,
    );
    expect(rendered).toContain(
      "rules:\n- DOMAIN-SUFFIX,example.com,DIRECT\n- DOMAIN,blocked.example,REJECT\n- MATCH,Proxy",
    );
  });

  it("prepends normalized rules to Surge profiles", () => {
    const rendered = renderDeviceTemplate(
      DeviceClient.SURGE_IOS,
      "[General]\nipv6 = false\n\n[Rule]\nFINAL,DIRECT\n",
      rules.slice(0, 1),
      "https://sub.example.com/sub/device-token",
    );
    expect(rendered).toContain(
      "[Rule]\nDOMAIN-SUFFIX,example.com,DIRECT\nFINAL,DIRECT",
    );
    expect(rendered).toMatch(
      /^#!MANAGED-CONFIG https:\/\/sub\.example\.com\/sub\/device-token interval=86400 strict=false/,
    );
  });

  it("rejects unsafe domains and unsuitable templates", () => {
    expect(() =>
      normalizeDeviceRules([
        { domain: "example.com,REJECT", match: "DOMAIN", policy: "DIRECT" },
      ]),
    ).toThrow(BadRequestException);
    expect(() =>
      validateDeviceTemplate(DeviceClient.STASH, "proxies: []\n"),
    ).toThrow(BadRequestException);
    expect(() => normalizeDeviceRules(null)).toThrow(BadRequestException);
  });

  it("preserves YAML list indentation", () => {
    expect(
      renderDeviceTemplate(
        DeviceClient.STASH,
        "rules:\n  - MATCH,DIRECT\n",
        rules.slice(0, 1),
      ),
    ).toContain("rules:\n  - DOMAIN-SUFFIX,example.com,DIRECT\n  - MATCH,DIRECT");
  });

  it("uses the right download names for ASCII and Unicode", () => {
    expect(deviceContentDisposition("Harry Mac", "conf")).toBe(
      'inline; filename="Harry Mac.conf"',
    );
    expect(deviceContentDisposition("家庭路由", "yaml")).toContain(
      "filename*=UTF-8''%E5%AE%B6%E5%BA%AD%E8%B7%AF%E7%94%B1.yaml",
    );
  });
});
