import { BadRequestException } from "@nestjs/common";
import { PrismaService } from "../prisma.service";
import { validateMatchFlow } from "./routing-match";

export type SourceFlow = {
  match: string;
  domain: string;
  noResolve?: boolean;
};

const providers = ["ACL4SSR", "TOWER"] as const;
const unsafeValue = /[,\r\n\0]/;

const invalid = (message: string): never => {
  throw new BadRequestException(message);
};

/** Validate one manual or imported rule before it is rendered as CSV syntax. */
export const validateFlow = (input: SourceFlow): SourceFlow => {
  return validateMatchFlow(input);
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
