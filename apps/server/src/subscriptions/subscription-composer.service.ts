import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  ProxyNodeSourceType,
  ProxyNodeStatus,
  Prisma,
  SubscriptionActivityType,
  SubscriptionFormat,
  SubscriptionRenderMode,
  RuleSetKind,
  SubscriptionAirportSyncMode,
} from "@prisma/client";
import { PrismaService } from "../prisma.service";
import { CreateNodePoolSubscriptionDto } from "./dto/create-node-pool-subscription.dto";
import { ImportSubscriptionNodesDto } from "./dto/import-subscription-nodes.dto";
import { UpdateRenderConfigDto } from "./dto/update-render-config.dto";
import { UpdateSubscriptionNodeDto } from "./dto/update-subscription-node.dto";
import { ReorderSubscriptionNodesDto } from "./dto/reorder-subscription-nodes.dto";
import { UpdateGeneratedConfigDto } from "./dto/update-generated-config.dto";
import {
  generateSubscriptionToken,
  subscriptionBase,
} from "./subscriptions.service";
import { SubscriptionRendererService } from "../subscription-renderer/subscription-renderer.service";
import { composeGeneratedConfigFromRulePlan, generatedConfigFrom } from "../subscription-renderer/configuration.renderer";
import { createSubscriptionNodesIfMissing } from "../prisma-helpers";

@Injectable()
export class SubscriptionComposerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly renderer: SubscriptionRendererService,
  ) {}
  private url(token: string, customSlug?: string | null) {
    return customSlug
      ? `${subscriptionBase()}/sub/${customSlug}`
      : `${subscriptionBase()}/sub/${token}.yaml`;
  }
  private async activity(subscriptionId: string) {
    await this.prisma.subscriptionActivity.create({
      data: { subscriptionId, type: SubscriptionActivityType.UPDATED },
    });
  }
  private airportNodeKey(node: { name: string; protocol: string }) {
    return `${node.protocol.toLowerCase()}|${node.name.trim().toLowerCase()}`;
  }

  async create(dto: CreateNodePoolSubscriptionDto) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const subscription = await this.prisma.subscription.create({
          data: {
            name: dto.name,
            customSlug: dto.customSlug || undefined,
            token: generateSubscriptionToken(),
            renderMode: SubscriptionRenderMode.NODE_POOL,
            format: SubscriptionFormat.UNIVERSAL,
          },
          include: { nodes: true },
        });
        await this.prisma.subscriptionActivity.create({
          data: {
            subscriptionId: subscription.id,
            type: SubscriptionActivityType.CREATED,
          },
        });
        return {
          ...subscription,
          url: this.url(subscription.token, subscription.customSlug),
          filePath: undefined,
        };
      } catch (error: any) {
        if (error?.code !== "P2002" || attempt === 2) throw error;
      }
    }
    throw new ConflictException("无法生成唯一订阅地址");
  }

  async get(subscriptionId: string) {
    const subscription = await this.prisma.subscription.findUnique({
      where: { id: subscriptionId },
      include: {
        airports: {
          orderBy: { createdAt: "asc" },
          include: { airport: { select: { id: true, name: true, status: true, deletedAt: true } } },
        },
        yamlSources: {
          orderBy: { createdAt: "asc" },
          include: { sourceSubscription: { select: { id: true, name: true, status: true } } },
        },
        nodes: {
          orderBy: { sortOrder: "asc" },
          include: {
            proxyNode: {
              include: {
                airport: { select: { id: true, name: true, deletedAt: true } },
              },
            },
          },
        },
      },
    });
    if (!subscription) throw new NotFoundException("订阅不存在");
    return {
      id: subscription.id,
      name: subscription.name,
      renderMode: subscription.renderMode,
      format: subscription.format,
      renderConfig: subscription.renderConfig,
      nodeCount: subscription.nodes.length,
      airports: subscription.airports.map((link) => ({
        id: link.airport.id,
        name: link.airport.name,
        status: link.airport.status,
        deletedAt: link.airport.deletedAt,
        linkedAt: link.createdAt,
        nodeCount: subscription.nodes.filter((node) => node.proxyNode.airport?.id === link.airportId).length,
      })),
      yamlSources: subscription.yamlSources.map((link) => ({
        id: link.sourceSubscription.id,
        name: link.sourceSubscription.name,
        status: link.sourceSubscription.status,
        linkedAt: link.createdAt,
        nodeCount: subscription.nodes.filter((node) =>
          node.proxyNode.sourceType === ProxyNodeSourceType.YAML_UPLOAD
          && node.proxyNode.sourceId === link.sourceSubscriptionId).length,
      })),
      nodes: subscription.nodes.map(({ proxyNode, ...link }) => ({
        ...link,
        proxyNode: {
          id: proxyNode.id,
          name: proxyNode.name,
          protocol: proxyNode.protocol,
          server: proxyNode.server,
          port: proxyNode.port,
          region: proxyNode.region,
          status: proxyNode.status,
          sourceType: proxyNode.sourceType,
          sourceId: proxyNode.sourceId,
          airport: proxyNode.airport,
        },
      })),
    };
  }

  async add(subscriptionId: string, proxyNodeIds: string[]) {
    const subscription = await this.prisma.subscription.findUnique({
      where: { id: subscriptionId },
      include: { _count: { select: { nodes: true } } },
    });
    if (!subscription) throw new NotFoundException("订阅不存在");
    const nodes = await this.prisma.proxyNode.findMany({
      where: {
        id: { in: proxyNodeIds },
        status: { in: [ProxyNodeStatus.ACTIVE, ProxyNodeStatus.UNKNOWN] },
      },
      select: { id: true },
    });
    if (nodes.length !== [...new Set(proxyNodeIds)].length)
      throw new NotFoundException("存在不可用节点");
    const maximum = await this.prisma.subscriptionNode.aggregate({
      where: { subscriptionId }, _max: { defaultSortOrder: true },
    });
    const defaultSortStart = (maximum._max.defaultSortOrder ?? -1) + 1;
    await this.prisma.$transaction((tx) =>
      createSubscriptionNodesIfMissing(
        tx,
        nodes.map((node, index) => ({
          subscriptionId,
          proxyNodeId: node.id,
          sortOrder: subscription._count.nodes + index,
          defaultSortOrder: defaultSortStart + index,
        })),
      ),
    );
    await this.activity(subscriptionId);
    return this.get(subscriptionId);
  }

  async import(subscriptionId: string, dto: ImportSubscriptionNodesDto) {
    const airport = await this.prisma.airport.findFirst({
      where: { id: dto.airportId, deletedAt: null },
    });
    if (!airport) throw new NotFoundException("机场不存在");
    const where = {
      airportId: dto.airportId,
      status: ProxyNodeStatus.ACTIVE,
      ...(dto.mode === "REGIONS" ? { region: { in: dto.regions || [] } } : {}),
      ...(dto.mode === "NODES" ? { id: { in: dto.proxyNodeIds || [] } } : {}),
    };
    const nodes = await this.prisma.proxyNode.findMany({
      where,
      select: { id: true, name: true, protocol: true, region: true },
      orderBy: [{ name: "asc" }, { protocol: "asc" }, { id: "asc" }],
    });
    if (!nodes.length) throw new NotFoundException("未找到可导入节点");
    const subscription = await this.prisma.subscription.findUnique({
      where: { id: subscriptionId }, select: { id: true },
    });
    if (!subscription) throw new NotFoundException("订阅不存在");
    await this.prisma.$transaction(async (tx) => {
      // Update the source scope before touching its nodes. This row update is
      // the synchronization revision lock: a background refresh that read an
      // older revision cannot claim it while this transaction narrows the
      // selected node set below.
      await tx.subscriptionAirport.upsert({
        where: { subscriptionId_airportId: { subscriptionId, airportId: dto.airportId } },
        create: {
          subscriptionId,
          airportId: dto.airportId,
          syncMode: dto.mode as SubscriptionAirportSyncMode,
          ...(dto.mode === "REGIONS" ? { syncRegions: [...new Set(dto.regions || [])] } : {}),
          ...(dto.mode === "NODES" ? { syncNodeKeys: nodes.map((node) => this.airportNodeKey(node)) } : {}),
        },
        update: {
          syncMode: dto.mode as SubscriptionAirportSyncMode,
          syncRegions: dto.mode === "REGIONS" ? [...new Set(dto.regions || [])] : Prisma.JsonNull,
          syncNodeKeys: dto.mode === "NODES" ? nodes.map((node) => this.airportNodeKey(node)) : Prisma.JsonNull,
        },
      });
      // Re-importing an airport changes this source's selection. Remove the
      // old source-managed rows first so an earlier broad import cannot leak
      // outside a later region/node selection. YAML and manual nodes are not
      // affected because they do not belong to this airport.
      await tx.subscriptionNode.deleteMany({
        where: {
          subscriptionId,
          proxyNode: {
            airportId: dto.airportId,
            id: { notIn: nodes.map((node) => node.id) },
          },
        },
      });
      const nodeCount = await tx.subscriptionNode.count({ where: { subscriptionId } });
      const maximum = await tx.subscriptionNode.aggregate({
        where: { subscriptionId }, _max: { defaultSortOrder: true },
      });
      const defaultSortStart = (maximum._max.defaultSortOrder ?? -1) + 1;
      await createSubscriptionNodesIfMissing(
        tx,
        nodes.map((node, index) => ({
          subscriptionId, proxyNodeId: node.id, sortOrder: nodeCount + index, defaultSortOrder: defaultSortStart + index,
        })),
      );
    });
    await this.activity(subscriptionId);
    return this.get(subscriptionId);
  }

  async importYaml(subscriptionId: string, sourceSubscriptionId: string) {
    if (subscriptionId === sourceSubscriptionId)
      throw new ConflictException("不能导入订阅自身的 YAML 节点");
    const [subscription, source] = await Promise.all([
      this.prisma.subscription.findUnique({ where: { id: subscriptionId }, select: { id: true } }),
      this.prisma.subscription.findUnique({
        where: { id: sourceSubscriptionId },
        select: { id: true, filePath: true, renderMode: true },
      }),
    ]);
    if (!subscription) throw new NotFoundException("订阅不存在");
    if (!source || !source.filePath || source.renderMode !== SubscriptionRenderMode.LEGACY_FILE)
      throw new NotFoundException("可导入的 YAML 订阅不存在");
    const nodes = await this.prisma.proxyNode.findMany({
      where: {
        sourceType: ProxyNodeSourceType.YAML_UPLOAD,
        sourceId: sourceSubscriptionId,
        status: { in: [ProxyNodeStatus.ACTIVE, ProxyNodeStatus.UNKNOWN] },
      },
      select: { id: true },
    });
    if (!nodes.length) throw new NotFoundException("该 YAML 中没有可导入节点");
    await this.prisma.$transaction(async (tx) => {
      const nodeCount = await tx.subscriptionNode.count({ where: { subscriptionId } });
      const maximum = await tx.subscriptionNode.aggregate({
        where: { subscriptionId }, _max: { defaultSortOrder: true },
      });
      const defaultSortStart = (maximum._max.defaultSortOrder ?? -1) + 1;
      await tx.subscriptionYamlSource.upsert({
        where: { subscriptionId_sourceSubscriptionId: { subscriptionId, sourceSubscriptionId } },
        create: { subscriptionId, sourceSubscriptionId }, update: {},
      });
      await createSubscriptionNodesIfMissing(
        tx,
        nodes.map((node, index) => ({ subscriptionId, proxyNodeId: node.id, sortOrder: nodeCount + index, defaultSortOrder: defaultSortStart + index })),
      );
    });
    await this.activity(subscriptionId);
    return this.get(subscriptionId);
  }

  async updateNode(
    subscriptionId: string,
    proxyNodeId: string,
    dto: UpdateSubscriptionNodeDto,
  ) {
    await this.prisma.subscriptionNode.update({
      where: { subscriptionId_proxyNodeId: { subscriptionId, proxyNodeId } },
      data: dto,
    });
    await this.activity(subscriptionId);
    return this.get(subscriptionId);
  }
  async reorderNodes(subscriptionId: string, dto: ReorderSubscriptionNodesDto) {
    const rows = await this.prisma.subscriptionNode.findMany({
      where: { subscriptionId },
      select: { proxyNodeId: true, defaultSortOrder: true },
    });
    if (!rows.length) throw new NotFoundException("当前订阅没有可排序节点");
    const proxyNodeIds = dto.restoreDefault
      ? [...rows].sort((left, right) => left.defaultSortOrder - right.defaultSortOrder).map((row) => row.proxyNodeId)
      : dto.proxyNodeIds || [];
    if (proxyNodeIds.length !== rows.length || new Set(proxyNodeIds).size !== rows.length || proxyNodeIds.some((id) => !rows.some((row) => row.proxyNodeId === id)))
      throw new ConflictException("节点排序必须包含当前订阅的全部节点");
    await this.prisma.$transaction((tx) => Promise.all(proxyNodeIds.map((proxyNodeId, sortOrder) =>
      tx.subscriptionNode.update({
        where: { subscriptionId_proxyNodeId: { subscriptionId, proxyNodeId } },
        data: { sortOrder },
      }),
    )));
    await this.activity(subscriptionId);
    return this.get(subscriptionId);
  }
  async removeNode(subscriptionId: string, proxyNodeId: string) {
    await this.prisma.subscriptionNode.delete({
      where: { subscriptionId_proxyNodeId: { subscriptionId, proxyNodeId } },
    });
    await this.activity(subscriptionId);
    return { success: true };
  }
  async removeNodes(subscriptionId: string, proxyNodeIds: string[]) {
    const uniqueIds = [...new Set(proxyNodeIds)];
    if (!uniqueIds.length) return { success: true, removedCount: 0 };
    const removed = await this.prisma.subscriptionNode.deleteMany({
      where: { subscriptionId, proxyNodeId: { in: uniqueIds } },
    });
    if (removed.count !== uniqueIds.length)
      throw new NotFoundException("部分节点未在当前订阅编排中");
    await this.activity(subscriptionId);
    return { success: true, removedCount: removed.count };
  }
  async removeAirport(subscriptionId: string, airportId: string) {
    const link = await this.prisma.subscriptionAirport.findUnique({
      where: { subscriptionId_airportId: { subscriptionId, airportId } },
      select: { subscriptionId: true },
    });
    if (!link) throw new NotFoundException("该机场未关联到当前订阅");
    const removedNodeCount = await this.prisma.$transaction(async (tx) => {
      const detached = await tx.subscriptionNode.deleteMany({
        where: { subscriptionId, proxyNode: { airportId } },
      });
      await tx.subscriptionAirport.delete({
        where: { subscriptionId_airportId: { subscriptionId, airportId } },
      });
      return detached.count;
    });
    await this.activity(subscriptionId);
    return { success: true, removedNodeCount };
  }
  async removeYamlSource(subscriptionId: string, sourceSubscriptionId: string) {
    const link = await this.prisma.subscriptionYamlSource.findUnique({
      where: { subscriptionId_sourceSubscriptionId: { subscriptionId, sourceSubscriptionId } },
      select: { subscriptionId: true },
    });
    if (!link) throw new NotFoundException("该 YAML 未关联到当前订阅");
    const removedNodeCount = await this.prisma.$transaction(async (tx) => {
      const detached = await tx.subscriptionNode.deleteMany({
        where: { subscriptionId, proxyNode: { sourceType: ProxyNodeSourceType.YAML_UPLOAD, sourceId: sourceSubscriptionId } },
      });
      await tx.subscriptionYamlSource.delete({
        where: { subscriptionId_sourceSubscriptionId: { subscriptionId, sourceSubscriptionId } },
      });
      return detached.count;
    });
    await this.activity(subscriptionId);
    return { success: true, removedNodeCount };
  }
  async renderConfig(subscriptionId: string, dto: UpdateRenderConfigDto) {
    const subscription = await this.prisma.subscription.update({
      where: { id: subscriptionId },
      data: {
        ...(dto.renderMode
          ? { renderMode: dto.renderMode as SubscriptionRenderMode }
          : {}),
        ...(dto.format ? { format: dto.format as SubscriptionFormat } : {}),
          ...(dto.renderConfig !== undefined
            ? { renderConfig: dto.renderConfig as any }
          : {}),
      },
    });
    await this.activity(subscriptionId);
    return {
      id: subscription.id,
      renderMode: subscription.renderMode,
      format: subscription.format,
      renderConfig: subscription.renderConfig,
    };
  }

  async configuration(subscriptionId: string) {
    const subscription = await this.prisma.subscription.findUnique({
      where: { id: subscriptionId },
      select: { id: true, token: true, customSlug: true, renderMode: true, renderConfig: true },
    });
    if (!subscription) throw new NotFoundException("订阅不存在");
    if (subscription.renderMode !== SubscriptionRenderMode.NODE_POOL)
      throw new ConflictException("仅节点池订阅支持配置生成");
    const composition = await this.get(subscriptionId);
    const renderConfig = subscription.renderConfig && typeof subscription.renderConfig === "object"
      ? (subscription.renderConfig as Record<string, unknown>)
      : {};
    return {
      config: generatedConfigFrom(renderConfig),
      usesCustomRules: renderConfig.useCustomRules === true,
      configUrl: subscription.customSlug
        ? `${subscriptionBase()}/sub/${subscription.customSlug}/config`
        : `${subscriptionBase()}/sub/${subscription.token}/config`,
      nodes: composition.nodes.map((node) => node.proxyNode),
      preview: await this.renderer.renderClashConfiguration(subscriptionId),
    };
  }

  async updateConfiguration(
    subscriptionId: string,
    dto: UpdateGeneratedConfigDto,
  ) {
    const subscription = await this.prisma.subscription.findUnique({
      where: { id: subscriptionId },
      select: { renderMode: true, renderConfig: true },
    });
    if (!subscription) throw new NotFoundException("订阅不存在");
    if (subscription.renderMode !== SubscriptionRenderMode.NODE_POOL)
      throw new ConflictException("仅节点池订阅支持配置生成");
    const existing =
      subscription.renderConfig && typeof subscription.renderConfig === "object"
        ? (subscription.renderConfig as Record<string, unknown>)
        : {};
    await this.prisma.subscription.update({
      where: { id: subscriptionId },
      data: { renderConfig: { ...existing, generatedConfig: dto.config, useCustomRules: true } as any },
    });
    await this.activity(subscriptionId);
    return this.configuration(subscriptionId);
  }

  async clearGeneratedConfiguration(subscriptionId: string) {
    const subscription = await this.prisma.subscription.findUnique({
      where: { id: subscriptionId },
      select: { renderMode: true, renderConfig: true },
    });
    if (!subscription) throw new NotFoundException("订阅不存在");
    if (subscription.renderMode !== SubscriptionRenderMode.NODE_POOL)
      throw new ConflictException("仅节点池订阅支持配置生成");
    const existing = subscription.renderConfig && typeof subscription.renderConfig === "object"
      ? (subscription.renderConfig as Record<string, unknown>)
      : {};
    const { generatedConfig: _generatedConfig, useCustomRules: _useCustomRules, ...remaining } = existing;
    await this.prisma.subscription.update({
      where: { id: subscriptionId },
      data: { renderConfig: remaining as any },
    });
    await this.activity(subscriptionId);
    return this.configuration(subscriptionId);
  }

  async ruleSets(subscriptionId: string) {
    const result = await this.ruleConfiguration(subscriptionId);
    return { ...result, assigned: result.selection.planId ? [{ ruleSetId: result.selection.planId, enabled: true, sortOrder: 0 }] : [], available: result.plans };
  }

  async ruleConfiguration(subscriptionId: string) {
    const subscription = await this.prisma.subscription.findUnique({
      where: { id: subscriptionId },
      include: {
        selectedRulePlan: { include: { groups: { orderBy: { sortOrder: "asc" }, include: { flows: { orderBy: { sortOrder: "asc" } } } } } },
        policyGroups: {
          orderBy: { sortOrder: "asc" },
          include: {
            policyGroup: {
              include: { ruleSet: true, flows: { orderBy: { sortOrder: "asc" } } },
            },
          },
        },
      },
    });
    if (!subscription) throw new NotFoundException("订阅不存在");
    const [plans, groups] = await Promise.all([
      this.prisma.ruleSet.findMany({
        where: { kind: RuleSetKind.PLAN, enabled: true }, orderBy: [{ updatedAt: "desc" }],
        include: { _count: { select: { groups: true } }, groups: { include: { _count: { select: { flows: true } } } } },
      }),
      this.prisma.policyGroup.findMany({
        where: { enabled: true, ruleSet: { enabled: true, kind: RuleSetKind.POLICY_GROUP } }, orderBy: [{ ruleSet: { updatedAt: "desc" } }, { sortOrder: "asc" }],
        include: { ruleSet: { select: { id: true, name: true, kind: true } }, _count: { select: { flows: true } } },
      }),
    ]);
    const plan = subscription.selectedRulePlan || undefined;
    const appended = subscription.policyGroups.map((entry) => entry.policyGroup);
    const composed = composeGeneratedConfigFromRulePlan(subscription.name, plan, appended);
    return {
      selection: { planId: subscription.selectedRulePlanId || undefined, policyGroupIds: subscription.policyGroups.map((entry) => entry.policyGroupId) },
      configUrl: subscription.renderMode === SubscriptionRenderMode.NODE_POOL
        ? `${subscriptionBase()}/sub/${subscription.customSlug || subscription.token}/config`
        : `${subscriptionBase()}/sub/${subscription.customSlug || `${subscription.token}.yaml`}`,
      usesCustomRules: subscription.renderConfig !== null && typeof subscription.renderConfig === "object" && (subscription.renderConfig as Record<string, unknown>).useCustomRules === true,
      preview: await this.renderer.renderClashConfiguration(subscriptionId),
      conflicts: composed.conflicts,
      plans: plans.map(({ groups: planGroups, _count, ...item }) => ({ ...item, groupCount: _count.groups, flowCount: planGroups.reduce((total, group) => total + group._count.flows, 0) })),
      policyGroups: groups.map(({ _count, ...item }) => ({ ...item, flowCount: _count.flows })),
    };
  }

  async assignRuleConfiguration(subscriptionId: string, planId: string | undefined, policyGroupIds: string[]) {
    const subscription = await this.prisma.subscription.findUnique({ where: { id: subscriptionId }, select: { id: true } });
    if (!subscription) throw new NotFoundException("订阅不存在");
    if (planId) {
      const plan = await this.prisma.ruleSet.findFirst({ where: { id: planId, kind: RuleSetKind.PLAN, enabled: true }, select: { id: true } });
      if (!plan) throw new NotFoundException("规则方案不存在或已停用");
    }
    const uniqueGroupIds = [...new Set(policyGroupIds)];
    const groups = await this.prisma.policyGroup.findMany({
      where: { id: { in: uniqueGroupIds }, enabled: true, ruleSet: { enabled: true, kind: RuleSetKind.POLICY_GROUP } },
      select: { id: true },
    });
    if (groups.length !== uniqueGroupIds.length) throw new NotFoundException("存在不存在或已停用的策略分组");
    await this.prisma.$transaction(async (tx) => {
      await tx.subscription.update({ where: { id: subscriptionId }, data: { selectedRulePlanId: planId || null } });
      await tx.subscriptionPolicyGroup.deleteMany({ where: { subscriptionId } });
      if (uniqueGroupIds.length) await tx.subscriptionPolicyGroup.createMany({ data: uniqueGroupIds.map((policyGroupId, sortOrder) => ({ subscriptionId, policyGroupId, sortOrder })) });
    });
    await this.activity(subscriptionId);
    return this.ruleConfiguration(subscriptionId);
  }

  async assignRuleSets(subscriptionId: string, ruleSetIds: string[]) {
    if (ruleSetIds.length > 1) throw new ConflictException("规则方案只能选择一个；请使用策略分组追加功能");
    return this.assignRuleConfiguration(subscriptionId, ruleSetIds[0], []);
  }
}
