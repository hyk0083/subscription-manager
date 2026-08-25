import { ConflictException, Injectable, NotFoundException, OnModuleInit } from "@nestjs/common";
import { PrismaService } from "../prisma.service";
import { SaveRuleSetDto } from "./dto/rule-set.dto";
import { towerBuiltinRuleSets } from "./builtin-rule-sets";
import { Prisma, RuleSetKind } from "@prisma/client";

const TOWER_PROVIDER = "TOWER";
const legacyTowerPrefix = "Tower 内置 · ";

const includeGroups = {
  groups: { orderBy: { sortOrder: "asc" as const }, include: { flows: { orderBy: { sortOrder: "asc" as const } } } },
};

@Injectable()
export class RuleSetsService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    for (const preset of towerBuiltinRuleSets) {
      const existing = await this.prisma.ruleSet.findFirst({
        where: { name: { in: [preset.name, `${legacyTowerPrefix}${preset.name}`] } },
        select: { id: true, name: true },
      });
      if (!existing) {
        const created = await this.create({ ...preset, kind: RuleSetKind.POLICY_GROUP });
        await this.prisma.ruleSet.update({ where: { id: created.id }, data: { syncProvider: TOWER_PROVIDER } });
      } else await this.prisma.ruleSet.update({
        where: { id: existing.id },
        data: { name: preset.name, kind: RuleSetKind.POLICY_GROUP, syncProvider: TOWER_PROVIDER },
      });
    }
    await this.linkLegacyLibraryCopies();
  }

  async list() {
    const rows = await this.prisma.ruleSet.findMany({
      orderBy: [{ updatedAt: "desc" }],
      include: {
        _count: { select: { groups: true, subscriptions: true, selectedBySubscriptions: true } },
        groups: {
          orderBy: { sortOrder: "asc" },
          select: {
            id: true, name: true, type: true, regions: true, groupRefs: true, isFinal: true,
            _count: { select: { flows: true, subscriptionSelections: true } },
          },
        },
      },
    });
    return rows.map(({ groups, _count, ...row }) => ({
      ...row,
      groupCount: _count.groups,
      flowCount: groups.reduce((sum, group) => sum + group._count.flows, 0),
      subscriptionCount: _count.selectedBySubscriptions + groups.reduce((sum, group) => sum + group._count.subscriptionSelections, 0) || _count.subscriptions,
      groupSummary: groups.map(({ _count: groupCount, ...group }) => ({ ...group, flowCount: groupCount.flows })),
    }));
  }

  async get(id: string) {
    const row = await this.prisma.ruleSet.findUnique({ where: { id }, include: includeGroups });
    if (!row) throw new NotFoundException("规则不存在");
    return row;
  }

  async create(dto: SaveRuleSetDto) {
    try {
      await this.assertLibrarySources(dto.groups);
      const row = await this.prisma.ruleSet.create({
        data: {
          ...this.ruleSetData(dto),
          groups: { create: dto.groups.map((group, index) => this.groupData(group, index, dto.kind === RuleSetKind.PLAN ? group.sourcePolicyGroupId : null)) },
        },
        include: includeGroups,
      });
      return row;
    } catch (error: any) {
      if (error?.code === "P2002") throw new ConflictException("规则名称已存在");
      throw error;
    }
  }

  async update(id: string, dto: SaveRuleSetDto) {
    const existing = await this.get(id);
    const existingIds = new Set(existing.groups.map((group) => group.id));
    const submittedIds = dto.groups.flatMap((group) => group.id ? [group.id] : []);
    if (submittedIds.some((groupId) => !existingIds.has(groupId)))
      throw new NotFoundException("策略分组不存在或不属于当前规则");
    if (new Set(submittedIds).size !== submittedIds.length)
      throw new ConflictException("策略分组不能重复提交");
    await this.assertLibrarySources(dto.groups);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        // Keep existing group IDs stable so subscriptions that append a library
        // group continue to reference it after its flows are edited.
        await tx.policyGroup.deleteMany({ where: { ruleSetId: id, id: { notIn: submittedIds } } });
        for (const [index, group] of dto.groups.entries()) {
          if (group.id) {
            await tx.trafficRule.deleteMany({ where: { policyGroupId: group.id } });
            const current = existing.groups.find((item) => item.id === group.id);
            const sourcePolicyGroupId = existing.kind === RuleSetKind.PLAN
              ? group.sourcePolicyGroupId === undefined ? current?.sourcePolicyGroupId || null : group.sourcePolicyGroupId
              : null;
            await tx.policyGroup.update({ where: { id: group.id }, data: this.groupData(group, index, sourcePolicyGroupId) });
          } else {
            await tx.policyGroup.create({
              data: { ...this.groupData(group, index, existing.kind === RuleSetKind.PLAN ? group.sourcePolicyGroupId : null), ruleSetId: id },
            });
          }
        }
        if (existing.kind === RuleSetKind.POLICY_GROUP)
          await this.syncLibraryCopies(tx, existing.groups.map((group) => group.id));
        return tx.ruleSet.update({ where: { id }, data: this.ruleSetData(dto, existing.kind), include: includeGroups });
      });
      return row;
    } catch (error: any) {
      if (error?.code === "P2002") throw new ConflictException("规则名称已存在");
      throw error;
    }
  }

  async remove(id: string) {
    await this.get(id);
    await this.prisma.ruleSet.delete({ where: { id } });
    return { success: true };
  }

  private ruleSetData(dto: SaveRuleSetDto, currentKind: RuleSetKind = RuleSetKind.PLAN) {
    return {
      name: dto.name.trim(),
      description: dto.description?.trim() || null,
      enabled: dto.enabled !== false,
      kind: dto.kind || currentKind,
    };
  }

  private async assertLibrarySources(groups: SaveRuleSetDto["groups"]) {
    const sourceIds = [...new Set(groups.flatMap((group) => group.sourcePolicyGroupId ? [group.sourcePolicyGroupId] : []))];
    if (!sourceIds.length) return;
    const sources = await this.prisma.policyGroup.findMany({
      where: { id: { in: sourceIds }, ruleSet: { kind: RuleSetKind.POLICY_GROUP } },
      select: { id: true },
    });
    if (sources.length !== sourceIds.length)
      throw new NotFoundException("策略分组库来源不存在或不可用");
  }

  private async syncLibraryCopies(tx: Prisma.TransactionClient, sourceIds: string[]) {
    if (!sourceIds.length) return;
    const [sources, copies] = await Promise.all([
      tx.policyGroup.findMany({
        where: { id: { in: sourceIds } },
        include: { flows: { orderBy: { sortOrder: "asc" } } },
      }),
      tx.policyGroup.findMany({
        where: { sourcePolicyGroupId: { in: sourceIds } },
        select: { id: true, sourcePolicyGroupId: true, sortOrder: true },
      }),
    ]);
    const byId = new Map(sources.map((group) => [group.id, group]));
    for (const copy of copies) {
      const source = copy.sourcePolicyGroupId ? byId.get(copy.sourcePolicyGroupId) : undefined;
      if (!source) continue;
      await tx.trafficRule.deleteMany({ where: { policyGroupId: copy.id } });
      await tx.policyGroup.update({
        where: { id: copy.id },
        data: {
          name: source.name,
          type: source.type,
          nodeIds: source.nodeIds ?? Prisma.JsonNull,
          regions: source.regions ?? Prisma.JsonNull,
          protocols: source.protocols ?? Prisma.JsonNull,
          groupRefs: source.groupRefs ?? Prisma.JsonNull,
          isFinal: source.isFinal,
          testUrl: source.testUrl,
          interval: source.interval,
          tolerance: source.tolerance,
          enabled: source.enabled,
          sortOrder: copy.sortOrder,
          sourcePolicyGroupId: source.id,
          flows: {
            create: source.flows.map((flow, index) => ({
              type: flow.type, value: flow.value, noResolve: flow.noResolve,
              dnsResolver: flow.dnsResolver,
              enabled: flow.enabled, sortOrder: index,
            })),
          },
        },
      });
    }
  }

  private async linkLegacyLibraryCopies() {
    // Only local libraries predate sourcePolicyGroupId. ACL4SSR/Tower groups
    // are already refreshed by their own sync jobs; scanning their complete
    // plans here would rewrite thousands of flows during every server boot.
    const localLibrary = { kind: RuleSetKind.POLICY_GROUP, syncProvider: null };
    const localPlan = { kind: RuleSetKind.PLAN, syncProvider: null };
    const [libraryGroups, planGroups] = await Promise.all([
      this.prisma.policyGroup.findMany({
        where: { ruleSet: localLibrary },
        include: { flows: { orderBy: { sortOrder: "asc" } } },
      }),
      this.prisma.policyGroup.findMany({
        where: { sourcePolicyGroupId: null, ruleSet: localPlan },
        include: { flows: { orderBy: { sortOrder: "asc" } } },
      }),
    ]);
    const sourcesByName = new Map<string, typeof libraryGroups>();
    for (const group of libraryGroups)
      sourcesByName.set(group.name, [...(sourcesByName.get(group.name) || []), group]);
    const sourceIds: string[] = [];
    for (const copy of planGroups) {
      const [source] = sourcesByName.get(copy.name) || [];
      if (!source || (sourcesByName.get(copy.name)?.length || 0) !== 1 || !this.hasSameFlows(source.flows, copy.flows)) continue;
      await this.prisma.policyGroup.update({ where: { id: copy.id }, data: { sourcePolicyGroupId: source.id } });
      sourceIds.push(source.id);
    }
    await this.syncLibraryCopies(this.prisma, [...new Set(sourceIds)]);
  }

  private hasSameFlows(
    left: Array<{ type: string; value: string; noResolve: boolean; dnsResolver: string | null; enabled: boolean }>,
    right: Array<{ type: string; value: string; noResolve: boolean; dnsResolver: string | null; enabled: boolean }>,
  ) {
    return left.length === right.length && left.every((flow, index) =>
      flow.type === right[index]?.type && flow.value === right[index]?.value &&
      flow.noResolve === right[index]?.noResolve && flow.dnsResolver === right[index]?.dnsResolver && flow.enabled === right[index]?.enabled,
    );
  }

  private groupData(group: SaveRuleSetDto["groups"][number], sortOrder: number, sourcePolicyGroupId: string | null | undefined = null) {
    return {
      name: group.name.trim(),
      type: group.type,
      nodeIds: group.nodeIds?.length ? group.nodeIds : Prisma.JsonNull,
      regions: group.regions?.length ? group.regions : Prisma.JsonNull,
      protocols: group.protocols?.length ? group.protocols : Prisma.JsonNull,
      groupRefs: group.groupRefs?.length ? group.groupRefs : Prisma.JsonNull,
      isFinal: group.isFinal === true,
      sourcePolicyGroupId: sourcePolicyGroupId || null,
      testUrl: group.testUrl?.trim() || null,
      interval: group.interval ?? null,
      tolerance: group.tolerance ?? null,
      enabled: group.enabled !== false,
      sortOrder,
      flows: {
        create: group.flows.map((flow, flowIndex) => ({
          type: flow.type,
          value: flow.value.trim(),
          noResolve: flow.noResolve === true,
          dnsResolver: flow.dnsResolver === "system" && ["DOMAIN", "DOMAIN-SUFFIX"].includes(flow.type)
            ? "system"
            : null,
          enabled: flow.enabled !== false,
          sortOrder: flowIndex,
        })),
      },
    };
  }
}
