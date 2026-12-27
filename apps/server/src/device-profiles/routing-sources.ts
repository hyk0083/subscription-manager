import { BadRequestException } from "@nestjs/common";
import { isIP } from "node:net";
import { PrismaService } from "../prisma.service";

export type SourceFlow = {
  match: string;
  domain: string;
  noResolve?: boolean;
};

const providers = ["ACL4SSR", "TOWER"] as const;
const matches = new Set([
  "DOMAIN",
  "DOMAIN-SUFFIX",
  "DOMAIN-KEYWORD",
  "IP-CIDR",
  "IP-CIDR6",
  "GEOIP",
  "GEOSITE",
  "PROCESS-NAME",
]);
const unsafeValue = /[,\r\n\0]/;
const domainLabel = /^(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?)$/i;

const invalid = (message: string): never => {
  throw new BadRequestException(message);
};

const normalizeDomain = (input: string) => {
  const value = input.toLowerCase().replace(/^\+?\./, "").replace(/\.$/, "");
  if (
    !value ||
    value.length > 253 ||
    value.includes("..") ||
    !value.split(".").every((label) => domainLabel.test(label))
  )
    invalid("域名规则值无效");
  return value;
};

const normalizeCidr = (input: string, family: 4 | 6) => {
  const parts = input.split("/");
  if (parts.length !== 2 || isIP(parts[0]) !== family) invalid("CIDR 规则值无效");
  const prefix = Number(parts[1]);
  const maximum = family === 4 ? 32 : 128;
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > maximum)
    invalid("CIDR 前缀无效");
  return `${parts[0].toLowerCase()}/${prefix}`;
};

/** Validate one manual or imported rule before it is rendered as CSV syntax. */
export const validateFlow = (input: SourceFlow): SourceFlow => {
  if (!input || typeof input !== "object") invalid("规则格式无效");
  const match = String(input.match || "").trim().toUpperCase();
  let domain = String(input.domain || "").trim();
  if (!matches.has(match)) invalid("规则匹配类型不支持");
  if (!domain || domain.length > 512 || unsafeValue.test(domain))
    invalid("规则值包含不安全字符");

  switch (match) {
    case "DOMAIN":
    case "DOMAIN-SUFFIX":
      domain = normalizeDomain(domain);
      break;
    case "IP-CIDR":
      domain = normalizeCidr(domain, 4);
      break;
    case "IP-CIDR6":
      domain = normalizeCidr(domain, 6);
      break;
    case "GEOIP":
      domain = domain.toUpperCase();
      if (!/^(?:[A-Z]{2}|LAN|PRIVATE)$/.test(domain)) invalid("GEOIP 规则值无效");
      break;
    case "GEOSITE":
      domain = domain.toLowerCase();
      if (!/^[a-z0-9][a-z0-9_@.!+.-]{0,127}$/.test(domain))
        invalid("GEOSITE 规则值无效");
      break;
    case "DOMAIN-KEYWORD":
      domain = domain.toLowerCase();
      if (/^\s|\s$/.test(domain)) invalid("域名关键词无效");
      break;
    case "PROCESS-NAME":
      if (/[\\/]/.test(domain)) invalid("进程名称规则值无效");
      break;
  }

  const noResolve = input.noResolve === true;
  if (input.noResolve !== undefined && typeof input.noResolve !== "boolean")
    invalid("no-resolve 标记无效");
  if (noResolve && !["IP-CIDR", "IP-CIDR6", "GEOIP"].includes(match))
    invalid("该规则类型不支持 no-resolve");
  return { match, domain, ...(noResolve ? { noResolve: true } : {}) };
};

const sourceWhere = {
  enabled: true,
  kind: "POLICY_GROUP" as const,
  syncProvider: { in: [...providers] },
  groups: { some: { enabled: true, flows: { some: { enabled: true } } } },
};

export async function listSources(db: PrismaService) {
  const rows = await db.ruleSet.findMany({
    where: sourceWhere,
    select: {
      id: true,
      name: true,
      syncProvider: true,
      updatedAt: true,
      lastSyncedAt: true,
      groups: {
        where: { enabled: true },
        select: { _count: { select: { flows: { where: { enabled: true } } } } },
      },
    },
    orderBy: [{ syncProvider: "asc" }, { name: "asc" }],
  });
  return rows.flatMap((row) => {
    const count = row.groups.reduce((sum, group) => sum + group._count.flows, 0);
    return count > 0 && row.syncProvider
      ? [{
          id: row.id,
          name: row.name,
          provider: row.syncProvider,
          count,
          updatedAt: (row.lastSyncedAt || row.updatedAt).toISOString(),
        }]
      : [];
  });
}

export async function readSources(db: PrismaService, inputIds: string[]) {
  if (!Array.isArray(inputIds) || inputIds.length > 128 || inputIds.some((id) =>
    typeof id !== "string" || !id || id.length > 128 || unsafeValue.test(id)))
    invalid("规则源 ID 无效");
  const ids = [...new Set(inputIds)];
  const rows = ids.length
    ? await db.ruleSet.findMany({
        where: { ...sourceWhere, id: { in: ids } },
        select: {
          id: true,
          groups: {
            where: { enabled: true },
            orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
            select: {
              flows: {
                where: { enabled: true },
                orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
                select: { type: true, value: true, noResolve: true },
              },
            },
          },
        },
      })
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const result = new Map<string, SourceFlow[]>();
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) continue;
    const seen = new Set<string>();
    const flows = row.groups.flatMap((group) => group.flows).flatMap((flow) => {
      try {
        const value = validateFlow({
          match: flow.type,
          domain: flow.value,
          ...(flow.noResolve ? { noResolve: true } : {}),
        });
        const key = `${value.match}|${value.domain}|${value.noResolve === true}`;
        if (seen.has(key)) return [];
        seen.add(key);
        return [value];
      } catch {
        // A malformed external entry is ignored without making the whole source unusable.
        return [];
      }
    });
    if (flows.length) result.set(id, flows);
  }
  return result;
}
