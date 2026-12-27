import { downloadAgent, fileStats, versionOf } from "./device-usage";

it("keeps only recognized product identifiers, never arbitrary header text", () => {
  expect(downloadAgent("clash-verge/v2.4.5 https://example.org/sub/secret")).toBe("clash-verge/v2.4.5");
  expect(downloadAgent("https://example.org/sub/secret")).toBe("未知客户端");
});

it("describes the actual response and distinguishes content changes", () => {
  const content = 'proxies: [{name: HK}]\nproxy-groups: [{name: Proxy}]\nrules: ["MATCH,Proxy"]\n';
  expect(fileStats("OPENCLASH",content)).toEqual({
    nodes:1, groups:1, rules:1, version:versionOf(content),
  });
  expect(versionOf(content)).not.toEqual(versionOf(content.replace("HK","JP")));
});
