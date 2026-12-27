import { it } from "node:test";
import assert from "node:assert/strict";
import { migrationFile, parseMigration } from "./migration-parse.ts";

it("extracts safe Surge migration candidates and excludes credentials, paths and unsupported flags", () => {
  const parsed = parseMigration(`#!MANAGED-CONFIG https://secret.example/sub
[General]
dns-server = system
skip-proxy = 10.0.0.0/8, *.local
tun-excluded-routes = 192.168.0.0/16
[Proxy]
Secret = anytls, example.org, 443, password=NEVER
[Rule]
PROCESS-NAME,Telegram,DIRECT
PROCESS-PATH,/Applications/ChatGPT.app/,DIRECT
PROCESS-NAME,Child,DIRECT,include-children
DOMAIN,nas.home.arpa,DIRECT
DOMAIN-SUFFIX,video.example,Proxy
FINAL,Proxy`, "SURGE_MAC");
  assert.deepEqual(parsed.domains, [
    { type: "DOMAIN", domain: "nas.home.arpa", source: "DIRECT" },
    { type: "DOMAIN-SUFFIX", domain: "video.example", source: "Proxy" },
  ]);
  assert.deepEqual(parsed.apps, [{ type: "PROCESS-NAME", name: "Telegram", source: "DIRECT", selected: false }]);
  assert.deepEqual(parsed.settings.map((item) => item.key), ["dns", "skip-proxy", "tun-excluded-routes"]);
  const file = migrationFile("SURGE_MAC", [{ ...parsed.apps[0], selected: true, target: "DIRECT" }], parsed.settings.map((item) => ({ ...item, selected: true })));
  assert.equal(file?.name, "Personal.sgmodule");
  assert.ok(file?.body.includes("PROCESS-NAME,Telegram,DIRECT #!MACOS-ONLY"));
  assert.doesNotMatch(file?.body, /NEVER|MANAGED|PROCESS-PATH|include-children/);
});

it("accepts only a strict Stash resolver and extracts Shadowrocket IP rules", () => {
  const unsafe = parseMigration(`rules: ["DOMAIN,ok.example,DIRECT"]\ndns:\n  nameserver: ["https://secret.example/dns-query"]\n`, "STASH");
  assert.deepEqual(unsafe.settings, []);
  const stash = parseMigration(`rules: ["PROCESS-NAME,Telegram,DIRECT"]\ndns:\n  nameserver: [system]\n  ipv6: false\nipv6: false\n`, "STASH");
  assert.deepEqual(stash.settings.map((item) => [item.key, item.value]), [["dns", "system"], ["ipv6", "false"], ["dnsIpv6", "false"]]);
  const rocket = parseMigration(`rules:\n  - IP-CIDR,10.0.0.0/8,DIRECT,no-resolve\n  - IP-CIDR,999.0.0.0/8,DIRECT\n  - DOMAIN-SUFFIX,home.arpa,DIRECT\n`, "SHADOWROCKET");
  assert.deepEqual(rocket.settings, [{ key: "ips", label: "内网 IP 直连", value: "10.0.0.0/8", selected: false, localOnly: false }]);
  assert.equal(rocket.domains[0].domain, "home.arpa");
});
