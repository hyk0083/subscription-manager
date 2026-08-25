import { NodeParserService } from "./node-parser.service";

describe("NodeParserService", () => {
  const parser = new NodeParserService();

  it("parses the V1 Clash YAML protocols", () => {
    const result = parser.parseDocument(
      `proxies:\n  - { name: HK-SS, type: ss, server: ss.example.com, port: 443, cipher: aes-128-gcm, password: secret }\n  - { name: JP-VMess, type: vmess, server: vm.example.com, port: 443, uuid: uuid }\n  - { name: US-VLESS, type: vless, server: vl.example.com, port: 443, uuid: uuid }\n  - { name: SG-Trojan, type: trojan, server: tr.example.com, port: 443, password: secret }`,
    );
    expect(result.nodes.map((node) => node.protocol)).toEqual([
      "ss",
      "vmess",
      "vless",
      "trojan",
    ]);
    expect(result.nodes).toHaveLength(4);
  });

  it("recognizes Taiwan and Korea from common node labels", () => {
    const result = parser.parseDocument(
      `proxies:\n  - { name: \"🇹🇼 TW+01\", type: vless, server: tw.example.com, port: 443, uuid: uuid }\n  - { name: \"🇰🇷 KR+01\", type: trojan, server: kr.example.com, port: 443, password: secret }`,
    );

    expect(result.nodes.map((node) => node.region)).toEqual(["台湾", "韩国"]);
  });

  it("uses core configuration rather than a display name for fingerprints", () => {
    const first = {
      name: "HK-01",
      protocol: "vless" as const,
      server: "node.example.com",
      port: 443,
      config: { uuid: "same", tls: "reality", network: "tcp" },
    };
    const second = { ...first, name: "renamed-node" };
    expect(parser.fingerprint(first)).toBe(parser.fingerprint(second));
  });

  it("parses standard Base64 SS credentials with a separate host and port", () => {
    const credential = Buffer.from("aes-256-gcm:secret-password").toString(
      "base64url",
    );
    const result = parser.parseDocument(
      `ss://${credential}@ss.example.com:443#HK-SS`,
    );
    expect(result.nodes).toEqual([
      expect.objectContaining({
        protocol: "ss",
        server: "ss.example.com",
        port: 443,
        config: expect.objectContaining({
          cipher: "aes-256-gcm",
          password: "secret-password",
        }),
      }),
    ]);
  });

  it("keeps Reality options and client fingerprint from a VLESS URI", () => {
    const result = parser.parseDocument(
      "vless://test-uuid@reality.example.com:443?encryption=none&security=reality&type=tcp&flow=xtls-rprx-vision&sni=edge.example.com&pbk=public-key&sid=short-id&fp=chrome&allowInsecure=0#Reality",
    );

    expect(result.nodes).toEqual([
      expect.objectContaining({
        protocol: "vless",
        config: expect.objectContaining({
          uuid: "test-uuid",
          tls: "reality",
          servername: "edge.example.com",
          "client-fingerprint": "chrome",
          "skip-cert-verify": false,
          "reality-opts": {
            "public-key": "public-key",
            "short-id": "short-id",
          },
        }),
      }),
    ]);
  });

  it("parses Base64 AnyTLS subscription nodes and preserves TLS options", () => {
    const source = "anytls://password@anytls.example.com:443?sni=cdn.example.com&insecure=1#HK-AnyTLS";
    const result = parser.parseDocument(Buffer.from(source).toString("base64"));

    expect(result.nodes).toEqual([
      expect.objectContaining({
        protocol: "anytls",
        server: "anytls.example.com",
        port: 443,
        config: {
          password: "password",
          sni: "cdn.example.com",
          "skip-cert-verify": true,
        },
      }),
    ]);
  });
});
