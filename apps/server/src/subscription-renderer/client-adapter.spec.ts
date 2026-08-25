import { ClashRenderer } from './clash.renderer';
import { StashRenderer } from './stash.renderer';
import { UniversalRenderer } from './universal.renderer';

describe('Client adapters', () => {
  const nodes = [{ name: 'HK-01', protocol: 'vless', server: 'node.example.com', port: 443, config: { uuid: 'secret', tls: 'reality' } }];
  it.each([new ClashRenderer(), new StashRenderer()])('renders supported nodes for $format', (adapter) => {
    const content = adapter.render(nodes);
    expect(content).toContain('type: vless');
    expect(content).toContain('节点选择');
  });

  it.each([new ClashRenderer(), new StashRenderer()])("renders AnyTLS nodes with their TLS settings", (adapter) => {
    const content = adapter.render([{
      name: "HK-AnyTLS", protocol: "anytls", server: "anytls.example.com", port: 443,
      config: { password: "secret", sni: "cdn.example.com", "skip-cert-verify": true },
    }]);
    expect(content).toContain("type: anytls");
    expect(content).toContain("password: secret");
    expect(content).toContain("sni: cdn.example.com");
    expect(content).toContain("skip-cert-verify: true");
  });
});

describe("UniversalRenderer", () => {
  it("renders a Base64 subscription containing standard node URIs", () => {
    const content = new UniversalRenderer().render([
      {
        name: "香港 VLESS",
        protocol: "vless",
        server: "hk.example.com",
        port: 443,
        config: { uuid: "test-uuid", tls: "tls", network: "ws" },
      },
      {
        name: "日本 SS",
        protocol: "ss",
        server: "jp.example.com",
        port: 8388,
        config: { cipher: "aes-128-gcm", password: "test-password" },
      },
    ]);
    const decoded = Buffer.from(content, "base64").toString("utf8");
    expect(decoded).toContain("vless://test-uuid@hk.example.com:443");
    expect(decoded).toContain("type=ws");
    expect(decoded).toContain("ss://");
    expect(decoded).toContain("jp.example.com:8388");
  });

  it("renders AnyTLS nodes as standard AnyTLS URIs", () => {
    const content = new UniversalRenderer().render([{
      name: "香港 AnyTLS", protocol: "anytls", server: "hk.example.com", port: 443,
      config: { password: "test-password", sni: "cdn.example.com", "skip-cert-verify": true },
    }]);
    const decoded = Buffer.from(content, "base64").toString("utf8");
    expect(decoded).toContain("anytls://test-password@hk.example.com:443?sni=cdn.example.com&insecure=1");
  });
});
