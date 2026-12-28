import {
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from "@nestjs/common";
import {
  Prisma,
  ProxyNodeSourceType,
  ProxyNodeStatus,
  SubscriptionActivityType,
} from "@prisma/client";
import { createHash } from "node:crypto";
import { SecretCryptoService } from "../security/secret-crypto.service";
import { PrismaService } from "../prisma.service";
import { NodeParserService, ParsedNode } from "./node-parser.service";
import { regionForNodeName } from "./region-detector";
import { CreateProxyNodeDto } from "./dto/create-proxy-node.dto";
import { UpdateProxyNodeDto } from "./dto/update-proxy-node.dto";
import { createSubscriptionNodesIfMissing } from "../prisma-helpers";

const safeNode = (node: {
  configCiphertext: string;
  fingerprint: string;
  [key: string]: unknown;
}) => {
  const { configCiphertext, fingerprint, ...safe } = node;
  return {
    ...safe,
    fingerprint: `${fingerprint.slice(0, 12)}…`,
    configSummary: "配置已加密",
  };
};

@Injectable()
export class ProxyNodesService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: SecretCryptoService,
    private readonly parser: NodeParserService,
  ) {}

  async onModuleInit() {
    // Older imports keep their detected region as a stored value. Correct only
    // previously unclassified nodes so labels such as "TW+05" join Taiwan
    // policy groups without overwriting deliberate manual classifications.
    const unclassified = await this.prisma.proxyNode.findMany({
      where: { region: "其他" },
      select: { id: true, name: true, country: true },
    });
    const taiwanNodeIds = unclassified
      .filter((node) => regionForNodeName(node.name) === "台湾")
      .map((node) => node.id);
    if (!taiwanNodeIds.length) return;
    await this.prisma.proxyNode.updateMany({
      where: { id: { in: taiwanNodeIds } },
      data: { region: "台湾", country: "台湾" },
    });
  }

  async upsertAirportNodes(airportId: string, nodes: ParsedNode[]) {
    if (!nodes.length) throw new ConflictException("机场订阅节点为空");
    // The upstream occasionally sends the same connection under different
    // display names. `sourceKey + fingerprint` is intentionally unique, so
    // collapse those aliases before opening the transaction instead of making
    // the whole airport snapshot fail on the second insert.
    const fingerprints = new Set<string>();
    const snapshot = nodes.flatMap((node) => {
      const fingerprint = this.parser.fingerprint(node);
      if (fingerprints.has(fingerprint)) return [];
      fingerprints.add(fingerprint);
      return [{ node, fingerprint }];
    });
    const snapshotKeys = snapshot.map(({ node }) => this.airportSnapshotKey(node));
    if (new Set(snapshotKeys).size !== snapshotKeys.length)
      throw new ConflictException("机场订阅中存在重复节点");

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const existingNodes = await tx.proxyNode.findMany({
        where: { sourceType: ProxyNodeSourceType.AIRPORT, airportId },
        select: {
          id: true,
          name: true,
          protocol: true,
          server: true,
          port: true,
          region: true,
          country: true,
          configCiphertext: true,
          fingerprint: true,
          status: true,
          lastSyncedAt: true,
          updatedAt: true,
        },
      });
      const existingByKey = new Map<string, typeof existingNodes>();
      const existingByFingerprint = new Map<string, (typeof existingNodes)[number]>();
      for (const node of existingNodes) {
        const key = this.airportSnapshotKey(node);
        existingByKey.set(key, [...(existingByKey.get(key) || []), node]);
        existingByFingerprint.set(node.fingerprint, node);
      }

      const affectedSubscriptions = new Set<string>();
      const retainedExistingNodeIds = new Set<string>();
      for (const { node, fingerprint } of snapshot) {
        const key = this.airportSnapshotKey(node);
        const matches = existingByKey.get(key) || [];
        // A provider can rename a node while leaving its connection unchanged.
        // Reuse that row first: the database treats this fingerprint as the
        // stable source identity and will reject creating a second row for it.
        const canonical = existingByFingerprint.get(fingerprint)
          || this.selectAirportSnapshotNode(matches, fingerprint);

        if (!canonical) {
          await tx.proxyNode.create({
            data: {
              sourceType: ProxyNodeSourceType.AIRPORT,
              sourceId: airportId,
              sourceKey: `airport:${airportId}`,
              airportId,
              name: node.name,
              protocol: node.protocol,
              server: node.server,
              port: node.port,
              region: node.region,
              country: node.country,
              configCiphertext: this.crypto.encrypt(JSON.stringify(node.config)),
              fingerprint,
              status: ProxyNodeStatus.ACTIVE,
              lastSyncedAt: now,
            },
          });
          continue;
        }

        retainedExistingNodeIds.add(canonical.id);
        const duplicateIds = matches
          .filter((match) =>
            match.id !== canonical.id &&
            match.status !== ProxyNodeStatus.RETAINED,
          )
          .map((match) => match.id);
        await this.mergeAirportNodeDuplicates(
          tx,
          canonical.id,
          duplicateIds,
          affectedSubscriptions,
        );
        if (canonical.fingerprint === fingerprint && canonical.name !== node.name) {
          await tx.proxyNode.update({
            where: { id: canonical.id },
            data: {
              fingerprint: this.removedFingerprint(airportId, canonical),
              status: ProxyNodeStatus.STALE,
            },
          });
          await tx.proxyNode.create({
            data: {
              sourceType: ProxyNodeSourceType.AIRPORT,
              sourceId: airportId,
              sourceKey: `airport:${airportId}`,
              airportId,
              name: node.name,
              protocol: node.protocol,
              server: node.server,
              port: node.port,
              region: node.region,
              country: node.country,
              configCiphertext: this.crypto.encrypt(JSON.stringify(node.config)),
              fingerprint,
              status: ProxyNodeStatus.ACTIVE,
              lastSyncedAt: now,
            },
          });
          continue;
        }
        await tx.proxyNode.update({
          where: { id: canonical.id },
          data: {
            name: node.name,
            protocol: node.protocol,
            server: node.server,
            port: node.port,
            region: node.region,
            country: node.country,
            configCiphertext: this.crypto.encrypt(JSON.stringify(node.config)),
            fingerprint,
            status: ProxyNodeStatus.ACTIVE,
            lastSyncedAt: now,
          },
        });
      }

      const removedNodeIds = existingNodes
        .filter((node) =>
          node.status === ProxyNodeStatus.ACTIVE &&
          !retainedExistingNodeIds.has(node.id),
        )
        .map((node) => node.id);
      if (removedNodeIds.length) {
        await tx.proxyNode.updateMany({
          where: { id: { in: removedNodeIds }, status: ProxyNodeStatus.ACTIVE },
          data: { status: ProxyNodeStatus.STALE },
        });
      }

      if (affectedSubscriptions.size) {
        await tx.subscriptionActivity.createMany({
          data: [...affectedSubscriptions].map((subscriptionId) => ({
            subscriptionId,
            type: SubscriptionActivityType.UPDATED,
          })),
        });
      }
    });
    await this.refreshAirportSubscriptionNodes(airportId);
    return { nodeCount: snapshot.length, skippedDuplicates: nodes.length - snapshot.length };
  }

  async upsertYamlNodes(subscriptionId: string, nodes: ParsedNode[]) {
    await this.upsertSourceNodes(
      {
        sourceType: ProxyNodeSourceType.YAML_UPLOAD,
        sourceId: subscriptionId,
        sourceKey: `yaml:${subscriptionId}`,
      },
      nodes,
    );
  }

  private async upsertSourceNodes(
    source: {
      sourceType: ProxyNodeSourceType;
      sourceId: string;
      sourceKey: string;
      airportId?: string;
    },
    nodes: ParsedNode[],
  ) {
    const fingerprints = nodes.map((node) => this.parser.fingerprint(node));
    const { sourceKey } = source;
    for (const node of nodes) {
      const fingerprint = this.parser.fingerprint(node);
      await this.prisma.proxyNode.upsert({
        where: { sourceKey_fingerprint: { sourceKey, fingerprint } },
        create: {
          sourceType: source.sourceType,
          sourceId: source.sourceId,
          sourceKey,
          airportId: source.airportId,
          name: node.name,
          protocol: node.protocol,
          server: node.server,
          port: node.port,
          region: node.region,
          country: node.country,
          configCiphertext: this.crypto.encrypt(JSON.stringify(node.config)),
          fingerprint,
          status: ProxyNodeStatus.ACTIVE,
          lastSyncedAt: new Date(),
        },
        update: {
          name: node.name,
          protocol: node.protocol,
          server: node.server,
          port: node.port,
          region: node.region,
          country: node.country,
          configCiphertext: this.crypto.encrypt(JSON.stringify(node.config)),
          status: ProxyNodeStatus.ACTIVE,
          lastSyncedAt: new Date(),
        },
      });
    }
    await this.prisma.proxyNode.updateMany({
      where: {
        sourceKey,
        fingerprint: { notIn: fingerprints },
        status: { not: ProxyNodeStatus.DISABLED },
      },
      data: { status: ProxyNodeStatus.STALE },
    });
  }

  private airportNodeKey(node: { name: string; protocol: string; region?: string | null }) {
    return `${node.protocol.toLowerCase()}|${(node.region || "其他").trim().toLowerCase()}|${node.name.trim().toLowerCase()}`;
  }

  /**
   * Airport synchronization treats one protocol/name pair as one logical
   * upstream node. The latest successful source response is its full snapshot.
   */
  private airportSnapshotKey(node: { name: string; protocol: string }) {
    return `${node.protocol.trim().toLowerCase()}|${node.name.trim().toLowerCase()}`;
  }

  private removedFingerprint(
    airportId: string,
    node: { name: string; protocol: string; fingerprint: string },
  ) {
    return `removed:${createHash("sha256")
      .update(`${airportId}\0${node.protocol}\0${node.name}\0${node.fingerprint}`)
      .digest("hex")}`;
  }

  private selectAirportSnapshotNode<T extends {
    id: string;
    fingerprint: string;
    status: ProxyNodeStatus;
    lastSyncedAt: Date | null;
    updatedAt: Date;
  }>(nodes: T[], fingerprint: string) {
    const exactMatch = nodes.find((node) => node.fingerprint === fingerprint);
    if (exactMatch) return exactMatch;
    return [...nodes].sort((left, right) => {
      const activeOrder = Number(right.status === ProxyNodeStatus.ACTIVE)
        - Number(left.status === ProxyNodeStatus.ACTIVE);
      if (activeOrder) return activeOrder;
      const syncedOrder = (right.lastSyncedAt?.getTime() || 0)
        - (left.lastSyncedAt?.getTime() || 0);
      if (syncedOrder) return syncedOrder;
      const updatedOrder = right.updatedAt.getTime() - left.updatedAt.getTime();
      if (updatedOrder) return updatedOrder;
      return left.id.localeCompare(right.id);
    })[0];
  }

  private async mergeAirportNodeDuplicates(
    tx: Prisma.TransactionClient,
    canonicalNodeId: string,
    duplicateNodeIds: string[],
    affectedSubscriptions: Set<string>,
  ) {
    if (!duplicateNodeIds.length) return;
    const duplicateLinks = await tx.subscriptionNode.findMany({
      where: { proxyNodeId: { in: duplicateNodeIds } },
      select: {
        subscriptionId: true,
        enabled: true,
        sortOrder: true,
        defaultSortOrder: true,
      },
    });
    duplicateLinks.forEach((link) => affectedSubscriptions.add(link.subscriptionId));
    if (duplicateLinks.length) {
      await createSubscriptionNodesIfMissing(
        tx,
        duplicateLinks.map((link) => ({
          subscriptionId: link.subscriptionId,
          proxyNodeId: canonicalNodeId,
          enabled: link.enabled,
          sortOrder: link.sortOrder,
          defaultSortOrder: link.defaultSortOrder,
        })),
      );
      await tx.subscriptionNode.deleteMany({
        where: { proxyNodeId: { in: duplicateNodeIds } },
      });
    }
    await tx.proxyNode.deleteMany({ where: { id: { in: duplicateNodeIds } } });
  }

  private legacyAirportNodeKey(node: { name: string; protocol: string }) {
    return `${node.protocol.toLowerCase()}|${node.name.trim().toLowerCase()}`;
  }

  private isSelectedNode(
    selectedKeys: Set<string>,
    node: { name: string; protocol: string; region?: string | null },
  ) {
    return selectedKeys.has(this.airportNodeKey(node))
      || selectedKeys.has(this.legacyAirportNodeKey(node));
  }

  private stringList(value: unknown) {
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  }

  /**
   * Airport nodes are immutable snapshots keyed by their connection
   * fingerprint. When an upstream changes credentials or a port, the old
   * snapshot becomes STALE and a new ACTIVE row is created. Re-materialize
   * each airport source link so subscriptions keep following the source.
   */
  private async refreshAirportSubscriptionNodes(airportId: string) {
    const [links, activeNodes] = await Promise.all([
      this.prisma.subscriptionAirport.findMany({
        where: { airportId },
        select: {
          subscriptionId: true,
          syncMode: true,
          syncRegions: true,
          syncNodeKeys: true,
          updatedAt: true,
        },
      }),
      this.prisma.proxyNode.findMany({
        where: { airportId, status: ProxyNodeStatus.ACTIVE },
        select: { id: true, name: true, protocol: true, region: true },
        orderBy: [{ name: "asc" }, { protocol: "asc" }, { id: "asc" }],
      }),
    ]);
    if (!links.length) return;

    for (const link of links) {
      const current = await this.prisma.subscriptionNode.findMany({
        where: { subscriptionId: link.subscriptionId, proxyNode: { airportId } },
        select: {
          subscriptionId: true,
          proxyNodeId: true,
          enabled: true,
          sortOrder: true,
          defaultSortOrder: true,
          proxyNode: { select: { name: true, protocol: true, region: true, status: true } },
        },
        orderBy: [{ sortOrder: "asc" }, { proxyNodeId: "asc" }],
      });
      const storedKeys = this.stringList(link.syncNodeKeys);
      // Existing links created before selection persistence have no stored
      // scope yet. Their current links are a safe fallback, provided we never
      // delete an unmatched row during a refresh.
      const legacyKeys = new Set(storedKeys.length
        ? storedKeys
        : current.map((node) => this.airportNodeKey(node.proxyNode)));
      const selectedRegions = new Set(this.stringList(link.syncRegions));
      const selectedNodeKeys = new Set(storedKeys);
      const activeByKey = new Map<string, typeof activeNodes>();
      for (const node of activeNodes) {
        const key = this.legacyAirportNodeKey(node);
        activeByKey.set(key, [...(activeByKey.get(key) || []), node]);
      }
      const targets = activeNodes.filter((node) => {
        if (link.syncMode === "ALL") return true;
        if (link.syncMode === "REGIONS") return selectedRegions.has(node.region || "其他");
        const selected = link.syncMode === "NODES"
          ? this.isSelectedNode(selectedNodeKeys, node)
          : this.isSelectedNode(legacyKeys, node);
        // Explicit-node and legacy selections have no reliable way to decide
        // between two current airport rows sharing a display identity. Leave
        // the previous reference untouched until the ambiguity is resolved.
        return selected && activeByKey.get(this.legacyAirportNodeKey(node))?.length === 1;
      });
      const currentByKey = new Map<string, typeof current>();
      for (const node of current) {
        const key = this.legacyAirportNodeKey(node.proxyNode);
        currentByKey.set(key, [...(currentByKey.get(key) || []), node]);
      }
      const currentIds = new Set(current.map((node) => node.proxyNodeId));
      const nextSortOrder = Math.max(-1, ...current.map((node) => node.sortOrder)) + 1;
      const nextDefaultSortOrder = Math.max(-1, ...current.map((node) => node.defaultSortOrder)) + 1;
      const replacementIds: string[] = [];
      const inserts: Array<{
        id: string;
        enabled: boolean;
        sortOrder: number;
        defaultSortOrder: number;
      }> = [];

      for (const target of targets) {
        if (currentIds.has(target.id)) continue;
        const key = this.legacyAirportNodeKey(target);
        const matchingCurrent = currentByKey.get(key) || [];
        const isUniqueReplacement = activeByKey.get(key)?.length === 1
          && matchingCurrent.length === 1;
        if (isUniqueReplacement) {
          const previous = matchingCurrent[0];
          replacementIds.push(previous.proxyNodeId);
          inserts.push({
            id: target.id,
            enabled: previous.enabled,
            sortOrder: previous.sortOrder,
            defaultSortOrder: previous.defaultSortOrder,
          });
          continue;
        }
        // ALL / REGIONS deliberately tracks every current airport node. When
        // a source contains identically named nodes, append the new active
        // rows rather than guessing which stale reference to replace.
        if (!matchingCurrent.length || link.syncMode === "ALL" || link.syncMode === "REGIONS") {
          inserts.push({
            id: target.id,
            enabled: true,
            sortOrder: nextSortOrder + inserts.length,
            defaultSortOrder: nextDefaultSortOrder + inserts.length,
          });
        }
      }
      if (!replacementIds.length && !inserts.length) continue;

      await this.prisma.$transaction(async (tx) => {
        // Claim the source-link revision before writing nodes. A concurrent
        // re-import updates this timestamp; whichever operation commits last
        // then owns the selection, so an older sync cannot restore rows that
        // the user just excluded.
        const claimed = await tx.subscriptionAirport.updateMany({
          where: {
            subscriptionId: link.subscriptionId,
            airportId,
            updatedAt: link.updatedAt,
          },
          data: { updatedAt: new Date() },
        });
        if (claimed.count !== 1) return;
        if (replacementIds.length) {
          await tx.subscriptionNode.deleteMany({
            where: { subscriptionId: link.subscriptionId, proxyNodeId: { in: replacementIds } },
          });
        }
        if (inserts.length) {
          await createSubscriptionNodesIfMissing(
            tx,
            inserts.map((node) => ({
              subscriptionId: link.subscriptionId,
              proxyNodeId: node.id,
              enabled: node.enabled,
              sortOrder: node.sortOrder,
              defaultSortOrder: node.defaultSortOrder,
            })),
          );
        }
        await tx.subscriptionActivity.createMany({
          data: [{ subscriptionId: link.subscriptionId, type: SubscriptionActivityType.UPDATED }],
        });
      });
    }
  }

  async list(query: {
    airportId?: string;
    sourceType?: ProxyNodeSourceType;
    region?: string;
    protocol?: string;
    status?: ProxyNodeStatus;
    search?: string;
    page?: number;
    pageSize?: number;
  }) {
    const page = Math.max(1, query.page || 1);
    const pageSize = [10, 20, 50, 100].includes(query.pageSize || 20)
      ? query.pageSize || 20
      : 20;
    const where = {
      ...(query.airportId ? { airportId: query.airportId } : {}),
      ...(query.sourceType ? { sourceType: query.sourceType } : {}),
      ...(query.region ? { region: query.region } : {}),
      ...(query.protocol ? { protocol: query.protocol } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.search
        ? {
            OR: [
              {
                name: { contains: query.search },
              },
              {
                server: {
                  contains: query.search,
                },
              },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.proxyNode.findMany({
        where,
        include: {
          airport: { select: { id: true, name: true, deletedAt: true } },
          _count: { select: { subscriptions: true } },
        },
        orderBy: { updatedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.proxyNode.count({ where }),
    ]);
    return { items: items.map(safeNode), total, page, pageSize };
  }

  async filterOptions() {
    const [regions, protocols] = await Promise.all([
      this.prisma.proxyNode.findMany({
        where: { region: { not: null } },
        select: { region: true },
        distinct: ["region"],
        orderBy: { region: "asc" },
      }),
      this.prisma.proxyNode.findMany({
        select: { protocol: true },
        distinct: ["protocol"],
        orderBy: { protocol: "asc" },
      }),
    ]);
    return {
      regions: regions
        .map((item) => item.region)
        .filter((value): value is string => Boolean(value)),
      protocols: protocols.map((item) => item.protocol),
    };
  }

  async detail(id: string) {
    const node = await this.prisma.proxyNode.findUnique({
      where: { id },
      include: {
        airport: { select: { id: true, name: true, deletedAt: true } },
        subscriptions: {
          include: { subscription: { select: { id: true, name: true } } },
          orderBy: { sortOrder: "asc" },
        },
      },
    });
    if (!node) throw new NotFoundException("节点不存在");
    return {
      ...safeNode(node),
      subscriptions: node.subscriptions.map((item) => item.subscription),
    };
  }

  async createManual(dto: CreateProxyNodeDto) {
    const parsed: ParsedNode = {
      ...dto,
      region: dto.region || "其他",
      country: dto.country || dto.region || "其他",
    };
    const fingerprint = this.parser.fingerprint(parsed);
    try {
      const node = await this.prisma.proxyNode.create({
        data: {
          sourceType: ProxyNodeSourceType.MANUAL,
          sourceKey: "manual",
          name: dto.name,
          protocol: dto.protocol,
          server: dto.server,
          port: dto.port,
          region: parsed.region,
          country: parsed.country,
          configCiphertext: this.crypto.encrypt(JSON.stringify(dto.config)),
          fingerprint,
          status: ProxyNodeStatus.UNKNOWN,
        },
      });
      return safeNode(node);
    } catch (error: any) {
      if (error?.code === "P2002")
        throw new ConflictException("节点核心配置已存在");
      throw error;
    }
  }

  async update(id: string, dto: UpdateProxyNodeDto) {
    const current = await this.prisma.proxyNode.findUnique({ where: { id } });
    if (!current) throw new NotFoundException("节点不存在");
    if (current.airportId && (current.status === "STALE" || current.status === "RETAINED"))
      throw new ConflictException("不能通过修改状态覆盖订阅已删除或本地保留的节点");
    if (
      current.sourceType !== ProxyNodeSourceType.MANUAL &&
      (dto.name || dto.region || dto.country)
    )
      throw new ConflictException("机场节点不可直接修改来源配置");
    const node = await this.prisma.proxyNode.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.region !== undefined ? { region: dto.region } : {}),
        ...(dto.country !== undefined ? { country: dto.country } : {}),
        ...(dto.status ? { status: dto.status as ProxyNodeStatus } : {}),
      },
    });
    return safeNode(node);
  }

  async remove(id: string) {
    const node = await this.prisma.proxyNode.findUnique({
      where: { id },
      include: { _count: { select: { subscriptions: true } } },
    });
    if (!node) throw new NotFoundException("节点不存在");
    if (node.sourceType !== ProxyNodeSourceType.MANUAL)
      throw new ConflictException("仅手动添加的节点可从资源池删除");
    if (node._count.subscriptions)
      throw new ConflictException("节点已被订阅引用，请先解除引用");
    await this.prisma.proxyNode.delete({ where: { id } });
    return { success: true };
  }

  async removeMany(ids: string[]) {
    const uniqueIds = [...new Set(ids)];
    const nodes = await this.prisma.proxyNode.findMany({
      where: { id: { in: uniqueIds } },
      include: { _count: { select: { subscriptions: true } } },
    });
    if (nodes.length !== uniqueIds.length)
      throw new NotFoundException("部分节点不存在");
    if (nodes.some((node) => node.sourceType !== ProxyNodeSourceType.MANUAL))
      throw new ConflictException("仅手动添加的节点可从资源池删除");
    if (nodes.some((node) => node._count.subscriptions > 0))
      throw new ConflictException("选中的节点已被订阅引用，请先解除引用");

    await this.prisma.proxyNode.deleteMany({
      where: { id: { in: uniqueIds }, sourceType: ProxyNodeSourceType.MANUAL },
    });
    return { success: true, deletedCount: uniqueIds.length };
  }

  async removeAirportNodes(airportId: string) {
    return this.removeSourceNodes({
      sourceType: ProxyNodeSourceType.AIRPORT,
      airportId,
    });
  }

  async removeYamlNodes(subscriptionId: string) {
    return this.removeSourceNodes({
      sourceType: ProxyNodeSourceType.YAML_UPLOAD,
      sourceId: subscriptionId,
    });
  }

  /** Remove source nodes and their composition links to prevent orphan data. */
  private async removeSourceNodes(where: {
    sourceType: ProxyNodeSourceType;
    airportId?: string;
    sourceId?: string;
  }) {
    return this.prisma.$transaction(async (tx) => {
      const nodes = await tx.proxyNode.findMany({
        where,
        select: { id: true },
      });
      const nodeIds = nodes.map((node) => node.id);
      if (!nodeIds.length) return { deletedCount: 0, detachedCount: 0 };

      const links = await tx.subscriptionNode.findMany({
        where: { proxyNodeId: { in: nodeIds } },
        select: { subscriptionId: true },
        distinct: ["subscriptionId"],
      });
      const subscriptionIds = links.map((link) => link.subscriptionId);
      const detached = await tx.subscriptionNode.deleteMany({
        where: { proxyNodeId: { in: nodeIds } },
      });
      await tx.proxyNode.deleteMany({ where: { id: { in: nodeIds } } });
      if (subscriptionIds.length) {
        await tx.subscriptionActivity.createMany({
          data: subscriptionIds.map((subscriptionId) => ({
            subscriptionId,
            type: SubscriptionActivityType.UPDATED,
          })),
        });
      }
      return { deletedCount: nodeIds.length, detachedCount: detached.count };
    });
  }

  decryptConfig(node: { configCiphertext: string }) {
    return JSON.parse(this.crypto.decrypt(node.configCiphertext)) as Record<
      string,
      unknown
    >;
  }
}
