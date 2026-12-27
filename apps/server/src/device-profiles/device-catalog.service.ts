import { Injectable } from "@nestjs/common";
import { DeviceClient } from "@prisma/client";
import { createHash } from "node:crypto";
import { parse } from "yaml";
import { PrismaService } from "../prisma.service";
import { regionForNodeName } from "../proxy-nodes/region-detector";
import { SecretCryptoService } from "../security/secret-crypto.service";
import { subscriptionBase } from "../subscriptions/subscription-base";
import { RoutingService } from "./routing.service";

type SafeNode = { id: string; name: string; region: string; protocol: string };
type TemplateMetadata = {
  nodes: SafeNode[];
  stats: { proxies: number; proxyGroups: number; rules: number };
};
type DeviceRow = {
  planId:string|null; userId:string;
  id: string;
  name: string;
  client: DeviceClient;
  token: string;
  rules: unknown;
  templateCiphertext: string;
  createdAt: Date;
  updatedAt: Date;
};

const surgeClients = new Set<DeviceClient>([DeviceClient.SURGE_MAC, DeviceClient.SURGE_IOS]);
const flagPrefix = /^(?:[\u{1F1E6}-\u{1F1FF}]{2})\s*/u;
const safeName = (value: unknown) =>
  String(value || "").replace(flagPrefix, "").replace(/\s+/g, " ").trim();
const safeNode = (nameValue: unknown, protocolValue: unknown): SafeNode | undefined => {
  const originalName = String(nameValue || "").trim();
  const name = safeName(originalName);
  const protocol = String(protocolValue || "").trim().toLowerCase();
  if (!name || !protocol) return undefined;
  const id = createHash("sha256")
    .update(`${protocol}|${name.toLocaleLowerCase("en-US")}`)
    .digest("hex")
    .slice(0, 24);
  return { id: `device-node-${id}`, name, region: regionForNodeName(originalName), protocol };
};
const sectionLines = (content: string, target: string) => {
  let section = "";
  const lines: string[] = [];
  for (const source of content.split(/\r?\n/)) {
    const line = source.trim();
    const heading = line.match(/^\[([^\]]+)\]$/)?.[1];
    if (heading !== undefined) {
      section = heading.toLowerCase();
      continue;
    }
    if (section === target.toLowerCase() && line && !line.startsWith("#") && !line.startsWith(";"))
      lines.push(line);
  }
  return lines;
};
const parseSurge = (content: string): TemplateMetadata => {
  const proxies = sectionLines(content, "Proxy");
  const nodes = proxies.map((line) => {
    const separator = line.indexOf("=");
    if (separator < 1) return undefined;
    return safeNode(line.slice(0, separator), line.slice(separator + 1).split(",", 1)[0]);
  }).filter((node): node is SafeNode => Boolean(node));
  return {
    nodes,
    stats: {
      proxies: proxies.length,
      proxyGroups: sectionLines(content, "Proxy Group").length,
      rules: sectionLines(content, "Rule").length,
    },
  };
};
const parseYaml = (content: string): TemplateMetadata => {
  const value = parse(content);
  const doc = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const proxies = Array.isArray(doc.proxies) ? doc.proxies : [];
  const nodes = proxies.map((proxy) => {
    if (!proxy || typeof proxy !== "object") return undefined;
    const source = proxy as Record<string, unknown>;
    return safeNode(source.name, source.type);
  }).filter((node): node is SafeNode => Boolean(node));
  return {
    nodes,
    stats: {
      proxies: proxies.length,
      proxyGroups: Array.isArray(doc["proxy-groups"]) ? doc["proxy-groups"].length : 0,
      rules: Array.isArray(doc.rules) ? doc.rules.length : 0,
    },
  };
};

@Injectable()
export class DeviceCatalogService {
  private readonly cache = new Map<string, TemplateMetadata>();
  private readonly cacheLimit = 64;
  constructor(private readonly prisma: PrismaService, private readonly crypto: SecretCryptoService, private readonly routing: RoutingService) {}

  private async rows(userId: string): Promise<DeviceRow[]> {
    return this.prisma.deviceProfile.findMany({
      where: { userId, enabled: true },
      select: {
        id: true, name: true, client: true, token: true, rules: true, planId:true,userId:true,
        templateCiphertext: true, createdAt: true, updatedAt: true,
      },
      orderBy: { updatedAt: "desc" },
    });
  }
  private metadata(row: DeviceRow): TemplateMetadata {
    const key = `${row.id}:${row.updatedAt.getTime()}`;
    const cached = this.cache.get(key);
    if (cached) return cached;
    let metadata: TemplateMetadata = { nodes: [], stats: { proxies: 0, proxyGroups: 0, rules: 0 } };
    try {
      const content = this.crypto.decrypt(row.templateCiphertext);
      metadata = surgeClients.has(row.client) ? parseSurge(content) : parseYaml(content);
    } catch {
      // Keep corrupt legacy templates visible without retaining decrypted data.
    }
    metadata = { ...metadata, nodes: [...new Map(metadata.nodes.map(node => [node.id, node])).values()] };
    for (const existing of this.cache.keys())
      if (existing.startsWith(`${row.id}:`) && existing !== key) this.cache.delete(existing);
    this.cache.set(key, metadata);
    while (this.cache.size > this.cacheLimit) {
      const oldest = this.cache.keys().next().value as string | undefined;
      if (!oldest) break;
      this.cache.delete(oldest);
    }
    return metadata;
  }

  async airportsForUser(userId: string) {
    return (await this.rows(userId)).map(row => {
      const metadata = this.metadata(row);
      return { id: row.id, name: row.name, updatedAt: row.updatedAt, nodeCount: metadata.nodes.length, nodes: metadata.nodes };
    });
  }
  async subscriptionsForUser(userId: string) {
    const rows = await this.rows(userId);
    return Promise.all(rows.map(async row => {
      const metadata = this.metadata(row);
      const output = await this.routing.current(row);
      const originalCount=output.baseline?.reduce((sum,rule)=>sum+rule.flows.length,0)??0;
      const insertedRuleCount=output.rows.length-originalCount;
      return {
        id: row.id,
        name: row.name,
        client: row.client,
        url: `${subscriptionBase()}/sub/${row.token}`,
        status: "ACTIVE" as const,
        stats: { ...metadata.stats, proxyGroups:metadata.stats.proxyGroups + output.groups.length, rules: metadata.stats.rules + insertedRuleCount },
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
    }));
  }
  async nodesForUser(userId: string) {
    const airports = await this.airportsForUser(userId);
    return [...new Map(airports.flatMap(airport => airport.nodes).map(node => [node.id, node])).values()];
  }
}
