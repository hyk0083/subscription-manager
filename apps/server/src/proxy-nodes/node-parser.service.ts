import { Injectable } from "@nestjs/common";
import { createHmac } from "node:crypto";
import { parse } from "yaml";
import { regionForNodeName } from "./region-detector";

export type ParsedNode = {
  name: string;
  protocol: "anytls" | "ss" | "vmess" | "vless" | "trojan";
  server: string;
  port: number;
  config: Record<string, unknown>;
  region?: string;
  country?: string;
};
const protocols = new Set(["anytls", "ss", "vmess", "vless", "trojan"]);

const base64 = (value: string) =>
  Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString(
    "utf8",
  );
const asPort = (value: unknown) => Number(value);
const valid = (node: Partial<ParsedNode>): node is ParsedNode =>
  Boolean(
    node.name &&
    node.server &&
    Number.isInteger(node.port) &&
    node.port! > 0 &&
    node.port! <= 65535 &&
    node.protocol &&
    protocols.has(node.protocol),
  );

@Injectable()
export class NodeParserService {
  fingerprint(node: ParsedNode) {
    const credential = String(
      node.config.uuid || node.config.password || node.config.cipher || "",
    );
    const value = [
      node.protocol,
      node.server.toLowerCase(),
      node.port,
      credential,
      node.config.tls || "",
      node.config.network || "",
    ].join("|");
    return createHmac(
      "sha256",
      process.env.NODE_FINGERPRINT_SECRET ||
        process.env.AIRPORT_ENCRYPTION_KEY ||
        "dev-node-fingerprint",
    )
      .update(value)
      .digest("hex");
  }

  parseDocument(content: string) {
    const yaml = this.parseClashYaml(content);
    if (yaml.length) return { nodes: yaml, skipped: 0 };
    const decoded = this.decodeIfBase64(content);
    const lines = decoded
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const nodes = lines
      .map((line) => this.parseUri(line))
      .filter((node): node is ParsedNode => Boolean(node));
    return { nodes, skipped: Math.max(0, lines.length - nodes.length) };
  }

  private parseClashYaml(content: string): ParsedNode[] {
    try {
      const doc = parse(content) as Record<string, unknown>;
      const proxies = Array.isArray(doc?.proxies) ? doc.proxies : [];
      return proxies
        .map((value) => this.fromClash(value))
        .filter((node): node is ParsedNode => Boolean(node));
    } catch {
      return [];
    }
  }

  private fromClash(value: unknown): ParsedNode | null {
    if (!value || typeof value !== "object") return null;
    const source = value as Record<string, unknown>;
    const protocol = String(source.type || "").toLowerCase();
    const node: Partial<ParsedNode> = {
      name: String(source.name || ""),
      protocol: protocol as ParsedNode["protocol"],
      server: String(source.server || ""),
      port: asPort(source.port),
      config: { ...source, type: protocol },
    };
    if (!valid(node)) return null;
    return {
      ...node,
      region: regionForNodeName(node.name),
      country: regionForNodeName(node.name),
    };
  }

  private decodeIfBase64(content: string) {
    const value = content.trim();
    if (/^(anytls|ss|vmess|vless|trojan):\/\//im.test(value) || value.includes("\n"))
      return value;
    try {
      const decoded = base64(value);
      return /^(anytls|ss|vmess|vless|trojan):\/\//im.test(decoded) ? decoded : value;
    } catch {
      return value;
    }
  }

  private parseUri(value: string): ParsedNode | null {
    try {
      if (value.startsWith("vmess://")) return this.parseVmess(value);
      if (value.startsWith("ss://")) return this.parseSs(value);
      const url = new URL(value);
      const protocol = url.protocol.slice(0, -1).toLowerCase();
      if (!protocols.has(protocol) || !url.hostname || !url.port) return null;
      const name = decodeURIComponent(
        url.hash.slice(1) || `${protocol}-${url.hostname}`,
      );
      const credential = decodeURIComponent(url.username);
      const option = (key: string) => url.searchParams.get(key) || undefined;
      const realityOptions = {
        ...(option("pbk") ? { "public-key": option("pbk") } : {}),
        ...(option("sid") ? { "short-id": option("sid") } : {}),
      };
      const common = {
        ...(protocol !== "anytls" && (option("sni") || option("servername"))
          ? { servername: option("sni") || option("servername") }
          : {}),
        ...(option("fp") ? { "client-fingerprint": option("fp") } : {}),
        ...(option("allowInsecure")
          ? { "skip-cert-verify": option("allowInsecure") === "1" || option("allowInsecure") === "true" }
          : {}),
        ...(option("alpn") ? { alpn: option("alpn")?.split(",").filter(Boolean) } : {}),
        ...(option("serviceName") ? { "grpc-opts": { "grpc-service-name": option("serviceName") } } : {}),
        ...(Object.keys(realityOptions).length ? { "reality-opts": realityOptions } : {}),
      };
      const config =
        protocol === "anytls"
          ? {
              password: credential,
              ...(option("sni") ? { sni: option("sni") } : {}),
              ...(option("insecure")
                ? { "skip-cert-verify": option("insecure") === "1" || option("insecure") === "true" }
                : {}),
              ...common,
            }
          : protocol === "trojan"
          ? {
              password: credential,
              tls: url.searchParams.get("security") || "tls",
              network: url.searchParams.get("type") || "tcp",
              ...common,
            }
          : {
              uuid: credential,
              tls: url.searchParams.get("security") || "",
              network: url.searchParams.get("type") || "tcp",
              flow: url.searchParams.get("flow") || undefined,
              ...(option("host") ? { host: option("host") } : {}),
              ...(option("path") ? { path: option("path") } : {}),
              ...common,
            };
      const node: Partial<ParsedNode> = {
        name,
        protocol: protocol as ParsedNode["protocol"],
        server: url.hostname,
        port: Number(url.port),
        config,
      };
      return valid(node)
        ? { ...node, region: regionForNodeName(name), country: regionForNodeName(name) }
        : null;
    } catch {
      return null;
    }
  }

  private parseVmess(value: string): ParsedNode | null {
    try {
      const config = JSON.parse(
        base64(value.slice("vmess://".length)),
      ) as Record<string, unknown>;
      const name = String(config.ps || config.name || "vmess");
      const node: Partial<ParsedNode> = {
        name,
        protocol: "vmess",
        server: String(config.add || ""),
        port: asPort(config.port),
        config: {
          ...config,
          uuid: config.id,
          network: config.net,
          tls: config.tls,
        },
      };
      return valid(node)
        ? { ...node, region: regionForNodeName(name), country: regionForNodeName(name) }
        : null;
    } catch {
      return null;
    }
  }

  private parseSs(value: string): ParsedNode | null {
    try {
      const raw = value.slice(5);
      const [beforeHash, hash = ""] = raw.split("#");
      const name = decodeURIComponent(hash || "ss");
      const [authority] = beforeHash.split("?");
      const at = authority.lastIndexOf("@");
      const decoded =
        at >= 0
          ? `${base64(authority.slice(0, at))}@${authority.slice(at + 1)}`
          : base64(authority);
      const url = new URL(`ss://${decoded}`);
      const cipher = decodeURIComponent(url.username);
      const password = decodeURIComponent(url.password);
      if (!cipher) return null;
      if (!password) return null;
      const node: Partial<ParsedNode> = {
        name,
        protocol: "ss",
        server: url.hostname,
        port: Number(url.port),
        config: { cipher, password },
      };
      return valid(node)
        ? { ...node, region: regionForNodeName(name), country: regionForNodeName(name) }
        : null;
    } catch {
      return null;
    }
  }
}
