import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PrismaService } from "../prisma.service";
import { ProxyNodesService } from "../proxy-nodes/proxy-nodes.service";
import { ClashRenderer } from "./clash.renderer";
import { ClientAdapter, RenderConfig, RenderNode } from "./client-adapter";
import { StashRenderer } from "./stash.renderer";
import { UniversalRenderer } from "./universal.renderer";
import {
  ConfigurationRenderer,
  composeGeneratedConfigFromRulePlan,
  generatedConfigFrom,
} from "./configuration.renderer";

@Injectable()
export class SubscriptionRendererService {
  private readonly adapters = new Map<string, ClientAdapter>([
    ["UNIVERSAL", new UniversalRenderer()],
    ["CLASH_META", new ClashRenderer()],
    ["STASH", new StashRenderer()],
  ]);
  constructor(
    private readonly prisma: PrismaService,
    private readonly nodes: ProxyNodesService,
  ) {}

  async render(subscriptionId: string) {
    const { subscription, nodes } = await this.renderableNodes(subscriptionId);
    const adapter = this.adapters.get(subscription.format);
    if (!adapter) throw new BadRequestException("不支持的订阅客户端格式");
    return adapter.render(
      nodes,
      subscription.renderConfig as RenderConfig | undefined,
    );
  }

  async renderClashConfiguration(subscriptionId: string) {
    const { subscription, nodes } = await this.renderableNodes(subscriptionId);
    const renderConfig = subscription.renderConfig && typeof subscription.renderConfig === "object"
      ? (subscription.renderConfig as Record<string, unknown>)
      : {};
    // A configuration saved from node composition is subscription-scoped and
    // deliberately replaces reusable rule-set groups and flows instead of merging.
    if (renderConfig.useCustomRules === true) {
      return new ConfigurationRenderer().render(nodes, generatedConfigFrom(renderConfig));
    }
    return new ConfigurationRenderer().render(nodes, composeGeneratedConfigFromRulePlan(
      subscription.name,
      subscription.selectedRulePlan || undefined,
      subscription.policyGroups.map((entry) => entry.policyGroup),
    ).definition);
  }

  private async renderableNodes(subscriptionId: string) {
    const subscription = await this.prisma.subscription.findUnique({
      where: { id: subscriptionId },
      include: {
        selectedRulePlan: {
          include: {
            groups: {
              orderBy: { sortOrder: "asc" },
              include: { flows: { orderBy: { sortOrder: "asc" } } },
            },
          },
        },
        policyGroups: {
          orderBy: { sortOrder: "asc" },
          include: {
            policyGroup: {
              include: { flows: { orderBy: { sortOrder: "asc" } } },
            },
          },
        },
        nodes: {
          where: { enabled: true },
          orderBy: { sortOrder: "asc" },
          include: {
            proxyNode: {
              include: {
                airport: { select: { status: true, deletedAt: true } },
              },
            },
          },
        },
      },
    });
    if (!subscription) throw new NotFoundException("订阅不存在");
    const nodes: RenderNode[] = subscription.nodes
      .filter(
        ({ proxyNode }) =>
          (proxyNode.status === "ACTIVE" || proxyNode.status === "RETAINED" ||
            (proxyNode.status === "STALE" && !!proxyNode.airport)) &&
          (!proxyNode.airport ||
            (proxyNode.airport.status === "ACTIVE" &&
              !proxyNode.airport.deletedAt)),
      )
      .map(({ proxyNode }) => ({
        id: proxyNode.id,
        name: proxyNode.name,
        protocol: proxyNode.protocol,
        server: proxyNode.server,
        port: proxyNode.port,
        region: proxyNode.region,
        config: this.nodes.decryptConfig(proxyNode),
      }));
    const names = new Set<string>();
    const unique = nodes.map((node) => {
      let name = node.name;
      let suffix = 2;
      while (names.has(name)) name = `${node.name} ${suffix++}`;
      names.add(name);
      return { ...node, name };
    });
    return { subscription, nodes: unique };
  }
}
