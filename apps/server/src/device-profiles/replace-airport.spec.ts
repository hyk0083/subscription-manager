import { BadRequestException } from "@nestjs/common";
import { DeviceClient } from "@prisma/client";
import { parse } from "yaml";
import { replaceAirport, validateAirportGroup } from "./replace-airport";
import { templateImpact } from "./template-impact";

const fresh = (name: string, type = "anytls") => ({
  name, type, server: name + ".new", port: 8443, password: "new", sni: "sni.example",
});
const yamlTemplate = [
  "proxies:",
  "  - { name: Private, type: socks5, server: private, port: 1, password: secret }",
  "  - { name: A, type: anytls, server: a, port: 443, password: old }",
  "  - { name: B, type: anytls, server: b, port: 443, password: old }",
  "proxy-groups:",
  "  - { name: Source, type: select, proxies: [A, B] }",
  "  - { name: All, type: select, proxies: [Private, A, B, DIRECT] }",
  "  - { name: Partial, type: select, proxies: [A, Private] }",
  "rules: [MATCH,All]",
  "dns: { enable: true }",
].join("\n");
const surgeTemplate = [
  "[General]", "ipv6 = false", "[Proxy]",
  "Private = socks5, private, 1, password=secret",
  "A = anytls, a, 443, password=old",
  "B = anytls, b, 443, password=old",
  "[Proxy Group]", "Source = select, A, B",
  "All = select, Private, A, B, DIRECT",
  "Partial = select, A, Private",
  "[Rule]", "FINAL,All",
].join("\n");

describe.each([DeviceClient.OPENCLASH, DeviceClient.STASH, DeviceClient.SHADOWROCKET])(
  "YAML airport replacement %s", (client) => {
    it("replaces full references and preserves private settings, rules and DNS", () => {
      const result = parse(replaceAirport(client, yamlTemplate, "Source", [fresh("B"), fresh("C")]));
      expect(result.proxies.map((node: any) => node.name)).toEqual(["Private", "B", "C"]);
      expect(result.proxies[0].password).toBe("secret");
      expect(result["proxy-groups"].find((g: any) => g.name === "Source").proxies).toEqual(["B", "C"]);
      expect(result["proxy-groups"].find((g: any) => g.name === "All").proxies)
        .toEqual(["Private", "B", "C", "DIRECT"]);
      expect(result["proxy-groups"].find((g: any) => g.name === "Partial").proxies).toEqual(["Private"]);
      expect(result.rules).toEqual(["MATCH", "All"]);
      expect(result.dns).toEqual({ enable: true });
    });
  },
);

describe.each([DeviceClient.SURGE_MAC, DeviceClient.SURGE_IOS])(
  "Surge replacement %s", (client) => {
    it("renders AnyTLS only and preserves unrelated sections", () => {
      const result = replaceAirport(
        client, surgeTemplate, "Source", [fresh("B"), fresh("Ignored", "vless"), fresh("C")],
      );
      expect(result).toContain("Private = socks5, private, 1, password=secret");
      expect(result).toContain("B = anytls, B.new, 8443, password=new, sni=sni.example");
      expect(result).toContain("Source = select, B, C");
      expect(result).toContain("All = select, Private, B, C, DIRECT");
      expect(result).toContain("Partial = select, Private");
      expect(result).toContain("[Rule]\nFINAL,All");
      expect(result).not.toContain("Ignored");
    });
    it("preserves false TLS verification and quotes safe comma-containing values", () => {
      const template = surgeTemplate.replace("A = anytls", '"A, One" = anytls')
        .replace(/(?<=, )A(?=,|$)/g, '"A, One"');
      const result = replaceAirport(client, template, "Source", [{
        ...fresh("New"), password: "p,a", sni: "safe.example", "skip-cert-verify": "false",
      }]);
      expect(result).toContain('password="p,a"');
      expect(result).toContain("skip-cert-verify=false");
    });
  },
);

it("rejects missing, nested, empty, duplicate and colliding inputs", () => {
  expect(() => validateAirportGroup(DeviceClient.OPENCLASH, yamlTemplate, "Missing"))
    .toThrow(BadRequestException);
  expect(() => validateAirportGroup(
    DeviceClient.OPENCLASH, yamlTemplate.replace("[A, B]", "[All]"), "Source",
  )).toThrow(BadRequestException);
  expect(() => replaceAirport(DeviceClient.OPENCLASH, yamlTemplate, "Source", []))
    .toThrow(BadRequestException);
  expect(() => replaceAirport(DeviceClient.OPENCLASH, yamlTemplate, "Source", [fresh("Private")]))
    .toThrow(BadRequestException);
  expect(() => replaceAirport(DeviceClient.SURGE_MAC, surgeTemplate, "Source", [fresh("Private")]))
    .toThrow(BadRequestException);
  expect(() => replaceAirport(
    DeviceClient.OPENCLASH, yamlTemplate, "Source", [fresh("C"), fresh("C")],
  )).toThrow(BadRequestException);
});

it("preserves the old snapshot when a partial group would become empty", () => {
  expect(() => replaceAirport(DeviceClient.OPENCLASH, yamlTemplate.replace("[A, Private]", "[A]"), "Source", [fresh("B")])).toThrow();
  expect(() => replaceAirport(DeviceClient.SURGE_MAC, surgeTemplate.replace("Partial = select, A, Private", "Partial = fallback, A, interval=60"), "Source", [fresh("B")])).toThrow();
});

it("reports removed nodes and directly or indirectly affected YAML groups", () => {
  const template = yamlTemplate.replace("  - { name: Partial, type: select, proxies: [A, Private] }", [
    "  - { name: Partial, type: select, proxies: [A] }",
    "  - { name: Parent, type: select, proxies: [Partial, DIRECT] }",
  ].join("\n"));
  expect(templateImpact(DeviceClient.OPENCLASH, template, "Source", [fresh("B"), fresh("C")]))
    .toEqual({ removed: ["A"], added: ["C"], groups: [
      { name: "All", missing: ["A"] }, { name: "Partial", missing: ["A"], atRisk:true },
      { name: "Parent", missing: ["Partial"] },
    ] });
});

it("reports Surge impact and repairs an explicitly mapped removed node", () => {
  const impacted = surgeTemplate.replace("Partial = select, A, Private", [
    "Partial = fallback, A, interval=60", "Parent = select, Partial, DIRECT",
  ].join("\n"));
  expect(templateImpact(DeviceClient.SURGE_MAC, impacted, "Source", [fresh("B"), fresh("C")]))
    .toEqual({ removed: ["A"], added: ["C"], groups: [
      { name: "All", missing: ["A"] }, { name: "Partial", missing: ["A"], atRisk:true },
      { name: "Parent", missing: ["Partial"] },
    ] });
  const repaired = replaceAirport(
    DeviceClient.SURGE_MAC, impacted, "Source", [fresh("B"), fresh("C")], true, { A: "C" },
  );
  expect(repaired).toContain("Partial = fallback, C, interval=60");
  expect(repaired).toContain("Parent = select, Partial, DIRECT");
  expect(replaceAirport(
    DeviceClient.SURGE_MAC, impacted.replace("A, interval=60", "A, C, interval=60"),
    "Source", [fresh("B"), fresh("C")], true, { A: "C" },
  )).toContain("Partial = fallback, C, interval=60");
  expect(() => replaceAirport(
    DeviceClient.SURGE_MAC, impacted, "Source", [fresh("B"), fresh("C")], true, { A: "Private" },
  )).toThrow("节点替换映射无效");
});

it("retains an explicitly kept old node and its source membership", () => {
  const result = parse(replaceAirport(
    DeviceClient.OPENCLASH, yamlTemplate, "Source", [fresh("B"), fresh("C")], false, { A: "A" },
  ));
  expect(result.proxies.map((node: any) => node.name)).toEqual(["Private", "A", "B", "C"]);
  expect(result["proxy-groups"].find((group: any) => group.name === "Source").proxies)
    .toEqual(["B", "C", "A"]);
});

it("maps supported VLESS Vision to Surge Mac and keeps older iOS safe",()=>{
  const vision = { name:"Vision",type:"vless",server:"server.example",port:443,tls:true,
    uuid:"11111111-2222-4333-8444-555555555555",flow:"xtls-rprx-vision",servername:"tls.example" };
  const input=[fresh("A"),vision,{...vision,name:"unsupported",network:"ws"}];
  const mac=replaceAirport(DeviceClient.SURGE_MAC,surgeTemplate,"Source",input);
  expect(mac).toContain("Vision = vless, server.example, 443, username="+vision.uuid+", tls=true, flow=xtls-rprx-vision, sni=tls.example");
  expect(mac).not.toContain("unsupported");
  expect(replaceAirport(DeviceClient.SURGE_IOS,surgeTemplate,"Source",input)).not.toContain("Vision");
  expect(replaceAirport(DeviceClient.SURGE_IOS,surgeTemplate,"Source",input,true)).toContain("Vision = vless");
});
