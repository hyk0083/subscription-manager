import { ClientAdapter, RenderNode } from "./client-adapter";

const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";
const encodedName = (name: string) => encodeURIComponent(name);
const host = (server: string) => (server.includes(":") ? `[${server}]` : server);
const tlsSecurity = (config: Record<string, unknown>) => {
  const value = text(config.security || config.tls).toLowerCase();
  return value === "true" ? "tls" : value;
};

/** Standard Base64 URI subscription accepted by common proxy clients. */
export class UniversalRenderer implements ClientAdapter {
  format: "UNIVERSAL" = "UNIVERSAL";

  render(nodes: RenderNode[]) {
    const content = nodes
      .map((node) => this.toUri(node))
      .filter((value): value is string => Boolean(value))
      .join("\n");
    return Buffer.from(content, "utf8").toString("base64");
  }

  private toUri(node: RenderNode) {
    switch (node.protocol) {
      case "ss":
        return this.shadowsocks(node);
      case "vmess":
        return this.vmess(node);
      case "vless":
      case "trojan":
        return this.urlProtocol(node);
      case "anytls":
        return this.anytls(node);
      default:
        return undefined;
    }
  }

  private shadowsocks(node: RenderNode) {
    const cipher = text(node.config.cipher);
    const password = text(node.config.password);
    if (!cipher || !password) return undefined;
    const credential = Buffer.from(`${cipher}:${password}`, "utf8").toString("base64");
    const query = new URLSearchParams();
    const plugin = text(node.config.plugin);
    if (plugin) query.set("plugin", plugin);
    const suffix = query.size ? `?${query}` : "";
    return `ss://${credential}@${host(node.server)}:${node.port}${suffix}#${encodedName(node.name)}`;
  }

  private vmess(node: RenderNode) {
    const config = node.config;
    const network = text(config.network || config.net) || "tcp";
    const ws = (config["ws-opts"] || {}) as Record<string, unknown>;
    const headers = (ws.headers || {}) as Record<string, unknown>;
    const value = {
      v: "2",
      ps: node.name,
      add: node.server,
      port: String(node.port),
      id: text(config.uuid || config.id),
      aid: text(config.alterId || config.aid) || "0",
      scy: text(config.cipher) || "auto",
      net: network,
      type: text(config.type) || "none",
      host: text(config.host || headers.Host || headers.host),
      path: text(config.path || ws.path),
      tls: tlsSecurity(config),
      sni: text(config.sni || config.servername),
    };
    if (!value.id) return undefined;
    return `vmess://${Buffer.from(JSON.stringify(value), "utf8").toString("base64")}`;
  }

  private urlProtocol(node: RenderNode) {
    const credential = text(node.config.uuid || node.config.password);
    if (!credential) return undefined;
    const query = new URLSearchParams();
    const security = tlsSecurity(node.config);
    // Clash stores the protocol itself in `type` (for example `vless`), while
    // URI subscriptions use `type` for the transport. Only `network` is safe
    // to reuse here; otherwise fall back to the standard TCP transport.
    const network = text(node.config.network) || "tcp";
    if (node.protocol === "vless") query.set("encryption", text(node.config.encryption) || "none");
    if (security) query.set("security", security);
    query.set("type", network);
    for (const [source, target] of [
      ["flow", "flow"],
      ["sni", "sni"],
      ["servername", "sni"],
      ["host", "host"],
      ["path", "path"],
      ["serviceName", "serviceName"],
    ] as const) {
      const value = text(node.config[source]);
      if (value && !query.has(target)) query.set(target, value);
    }
    return `${node.protocol}://${encodeURIComponent(credential)}@${host(node.server)}:${node.port}?${query}#${encodedName(node.name)}`;
  }

  private anytls(node: RenderNode) {
    const password = text(node.config.password);
    if (!password) return undefined;
    const query = new URLSearchParams();
    const sni = text(node.config.sni || node.config.servername);
    if (sni) query.set("sni", sni);
    if (node.config["skip-cert-verify"] === true) query.set("insecure", "1");
    const suffix = query.size ? `?${query}` : "";
    return `anytls://${encodeURIComponent(password)}@${host(node.server)}:${node.port}${suffix}#${encodedName(node.name)}`;
  }
}
