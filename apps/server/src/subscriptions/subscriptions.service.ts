import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  SubscriptionActivityType,
  SubscriptionStatus,
  UserRole,
} from "@prisma/client";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { PrismaService } from "../prisma.service";
import { CreateSubscriptionDto } from "./dto/create-subscription.dto";
import { UpdateSubscriptionDto } from "./dto/update-subscription.dto";
import { SubscriptionRendererService } from "../subscription-renderer/subscription-renderer.service";
import { ProxyNodesService } from "../proxy-nodes/proxy-nodes.service";
import { NodeParserService } from "../proxy-nodes/node-parser.service";
import { DeviceCatalogService } from "../device-profiles/device-catalog.service";
import { subscriptionBase } from "./subscription-base";

export { subscriptionBase } from "./subscription-base";

const uploadDir = join(process.cwd(), "uploads");
export const generateSubscriptionToken = () =>
  randomBytes(32).toString("base64url");
const isTokenCollision = (error: unknown) => {
  const prismaError = error as {
    code?: string;
    meta?: { target?: string | string[] };
  };
  const target = Array.isArray(prismaError.meta?.target)
    ? prismaError.meta.target.join(",")
    : prismaError.meta?.target || "";
  return prismaError.code === "P2002" && /token/i.test(target);
};
type UploadedYaml = { buffer: Buffer; originalname: string };
const dashboardRegionPatterns: Array<[string, RegExp]> = [
  ["香港", /香港|\bHK\b|🇭🇰/i], ["日本", /日本|\bJP\b|🇯🇵/i],
  ["新加坡", /新加坡|\bSG\b|🇸🇬/i], ["台湾", /台湾|台灣|\bTW\b|🇹🇼/i],
  ["美国", /美国|美國|\bUS\b|\bUSA\b|🇺🇸/i], ["韩国", /韩国|韓國|\bKR\b|🇰🇷/i],
  ["英国", /英国|英國|\bUK\b|\bGB\b|🇬🇧/i], ["德国", /德国|德國|\bDE\b|🇩🇪/i],
  ["法国", /法国|法國|\bFR\b|🇫🇷/i], ["荷兰", /荷兰|荷蘭|\bNL\b|🇳🇱/i],
  ["瑞士", /瑞士|\bCH\b|🇨🇭/i], ["意大利", /意大利|義大利|\bIT\b|🇮🇹/i],
  ["西班牙", /西班牙|\bES\b|🇪🇸/i], ["加拿大", /加拿大|\bCA\b|🇨🇦/i],
  ["澳大利亚", /澳大利亚|澳洲|\bAU\b|🇦🇺/i], ["新西兰", /新西兰|紐西蘭|\bNZ\b|🇳🇿/i],
  ["印度", /印度|\bIN\b|🇮🇳/i], ["泰国", /泰国|泰國|\bTH\b|🇹🇭/i],
  ["越南", /越南|\bVN\b|🇻🇳/i], ["马来西亚", /马来西亚|馬來西亞|\bMY\b|🇲🇾/i],
  ["菲律宾", /菲律宾|菲律賓|\bPH\b|🇵🇭/i], ["印度尼西亚", /印度尼西亚|印尼|\bID\b|🇮🇩/i],
  ["俄罗斯", /俄罗斯|俄羅斯|\bRU\b|🇷🇺/i], ["土耳其", /土耳其|\bTR\b|🇹🇷/i],
  ["巴西", /巴西|\bBR\b|🇧🇷/i], ["阿根廷", /阿根廷|\bAR\b|🇦🇷/i],
  ["墨西哥", /墨西哥|\bMX\b|🇲🇽/i], ["澳门", /澳门|澳門|\bMO\b|🇲🇴/i],
  ["阿联酋", /阿联酋|阿聯酋|\bAE\b|🇦🇪/i], ["以色列", /以色列|\bIL\b|🇮🇱/i],
  ["南非", /南非|\bZA\b|🇿🇦/i], ["智利", /智利|\bCL\b|🇨🇱/i],
];
const dashboardRegionFor = (region: string | null, name: string) =>
  region && region !== "其他"
    ? region
    : dashboardRegionPatterns.find(([, pattern]) => pattern.test(name))?.[0] || "其他";

@Injectable()
export class SubscriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly renderer?: SubscriptionRendererService,
    private readonly nodes?: ProxyNodesService,
    private readonly nodeParser?: NodeParserService,
    private readonly deviceCatalog?: DeviceCatalogService,
  ) {}

  private readonly usersInclude = {
    assignments: {
      include: { user: { select: { id: true, username: true } } },
    },
  } as const;
  private serialize(row: {
    token: string;
    customSlug: string | null;
    filePath: string | null;
    assignments?: { user: { id: string; username: string } }[];
  }) {
    const { assignments, filePath, ...subscription } = row;
    return {
      ...subscription,
      users: assignments?.map((assignment) => assignment.user) || [],
      url: this.url(row.token, row.customSlug),
      filePath: undefined,
    };
  }
  private async ensureUsersExist(userIds: string[]) {
    if (!userIds.length) return;
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds }, role: UserRole.USER },
      select: { id: true },
    });
    if (users.length !== userIds.length)
      throw new NotFoundException("存在无效的普通用户");
  }
  private async recordActivity(
    subscriptionId: string,
    type: SubscriptionActivityType,
  ) {
    await this.prisma.subscriptionActivity.create({
      data: { subscriptionId, type },
    });
  }

  private url(token: string, customAddress?: string | null) {
    return customAddress
      ? `${subscriptionBase()}/sub/${customAddress}`
      : `${subscriptionBase()}/sub/${token}.yaml`;
  }
  private stats(value: unknown) {
    const doc =
      value && typeof value === "object"
        ? (value as Record<string, unknown>)
        : {};
    return {
      proxies: Array.isArray(doc.proxies) ? doc.proxies.length : 0,
      proxyGroups: Array.isArray(doc["proxy-groups"])
        ? doc["proxy-groups"].length
        : 0,
      rules: Array.isArray(doc.rules) ? doc.rules.length : 0,
    };
  }
  private async generatedConfigurationStats(subscriptionId: string) {
    const content = await this.renderer?.renderClashConfiguration(subscriptionId);
    if (!content) return undefined;
    try {
      return this.stats(parse(content));
    } catch {
      return undefined;
    }
  }
  private async hasActiveRuleSets(subscriptionId: string) {
    return Boolean(await this.prisma.subscription.findFirst({
      where: {
        id: subscriptionId,
        OR: [
          { selectedRulePlan: { enabled: true } },
          { policyGroups: { some: { policyGroup: { enabled: true } } } },
        ],
      },
      select: { id: true },
    }));
  }
  private async currentStats(row: { id: string; renderMode: string; filePath: string | null }) {
    const shouldRender = row.renderMode === "NODE_POOL" || await this.hasActiveRuleSets(row.id);
    if (shouldRender) return this.generatedConfigurationStats(row.id);
    if (!row.filePath) return undefined;
    try {
      return this.stats(parse(await readFile(join(uploadDir, row.filePath), "utf8")));
    } catch {
      return undefined;
    }
  }
  async list() {
    const rows = await this.prisma.subscription.findMany({
      include: this.usersInclude,
      orderBy: { updatedAt: "desc" },
    });
    return Promise.all(rows.map(async (row) => {
      const stats = await this.currentStats(row);
      return { ...this.serialize(row), ...(stats ? { stats } : {}) };
    }));
  }
  async mine(userId: string) {
    const rows = await this.prisma.subscription.findMany({
      where: {
        assignments: { some: { userId } },
        status: SubscriptionStatus.ACTIVE,
      },
      orderBy: { updatedAt: "desc" },
    });
    const subscriptions = await Promise.all(rows.map(async (row) => {
      const stats = await this.currentStats(row);
      return {
        id: row.id,
        name: row.name,
        url: this.url(row.token, row.customSlug),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        ...(stats ? { stats } : {}),
      };
    }));
    const devices = (await this.deviceCatalog?.subscriptionsForUser(userId)) || [];
    return [...devices, ...subscriptions];
  }
  async activities(userId: string, isAdmin: boolean) {
    const rows = await this.prisma.subscriptionActivity.findMany({
      where: isAdmin
        ? undefined
        : { subscription: { assignments: { some: { userId } } } },
      include: { subscription: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 4,
    });
    return rows.map((row) => ({
      id: row.id,
      type: row.type,
      createdAt: row.createdAt,
      subscription: row.subscription,
    }));
  }
  async regionDistribution(userId: string, isAdmin: boolean) {
    let subscriptionIds: string[] = [];
    if (!isAdmin) {
      const subscriptions = await this.prisma.subscription.findMany({
        where: {
          status: SubscriptionStatus.ACTIVE,
          assignments: { some: { userId } },
        },
        select: { id: true, name: true },
      });
      subscriptionIds = subscriptions.map((subscription) => subscription.id);
    }

    const legacyNodes =
      isAdmin || subscriptionIds.length
        ? await this.prisma.proxyNode.findMany({
            where: isAdmin
              ? { status: "ACTIVE" }
              : {
                  region: { not: null },
                  status: { in: ["ACTIVE", "UNKNOWN"] },
                  subscriptions: { some: { subscriptionId: { in: subscriptionIds }, enabled: true } },
                },
            select: { id: true, name: true, protocol: true, region: true },
            orderBy: [{ region: "asc" }, { name: "asc" }],
          })
        : [];
    const deviceNodes =
      !isAdmin && this.deviceCatalog
        ? await this.deviceCatalog.nodesForUser(userId)
        : [];
    const nodes = [
      ...new Map([...legacyNodes, ...deviceNodes].map((node) => [node.id, node])).values(),
    ];

    const regions = new Map<string, {
      nodeIds: Set<string>;
      nodes: { id: string; name: string; protocol: string }[];
    }>();
    for (const node of nodes) {
      const region = dashboardRegionFor(node.region, node.name);
      if (region === "其他") continue;
      const group = regions.get(region) || {
        nodeIds: new Set<string>(),
        nodes: [],
      };
      if (group.nodeIds.has(node.id)) continue;
      group.nodeIds.add(node.id);
      group.nodes.push({ id: node.id, name: node.name, protocol: node.protocol });
      regions.set(region, group);
    }
    return [...regions.entries()]
      .map(([region, group]) => ({
        region,
        nodeCount: group.nodeIds.size,
        nodes: group.nodes,
      }))
      .sort((left, right) => right.nodeCount - left.nodeCount || left.region.localeCompare(right.region, "zh-CN"));
  }
  async create(file: UploadedYaml | undefined, dto: CreateSubscriptionDto) {
    if (!file) throw new BadRequestException("请上传 YAML 文件");
    if (!/\.(ya?ml)$/i.test(file.originalname))
      throw new BadRequestException("仅支持 YAML 文件");
    let parsed: unknown;
    try {
      parsed = parse(file.buffer.toString("utf8"));
    } catch {
      throw new BadRequestException("YAML 格式无效");
    }
    if (dto.userId) await this.ensureUsersExist([dto.userId]);
    await mkdir(uploadDir, { recursive: true });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const token = generateSubscriptionToken();
      const fileName = `${token}.yaml`;
      await writeFile(join(uploadDir, fileName), file.buffer);
      try {
        const row = await this.prisma.subscription.create({
          data: {
            name: dto.name || file.originalname.replace(/\.(ya?ml)$/i, ""),
            customSlug: dto.customSlug || undefined,
            token,
            filePath: fileName,
            ...(dto.userId
              ? { assignments: { create: { userId: dto.userId } } }
              : {}),
          },
          include: this.usersInclude,
        });
        await this.nodes?.upsertYamlNodes(
          row.id,
          this.nodeParser?.parseDocument(file.buffer.toString("utf8")).nodes ||
            [],
        );
        await this.recordActivity(row.id, SubscriptionActivityType.CREATED);
        return { ...this.serialize(row), stats: this.stats(parsed) };
      } catch (error) {
        await unlink(join(uploadDir, fileName)).catch(() => undefined);
        if (!isTokenCollision(error)) throw error;
      }
    }
    throw new ConflictException("无法生成唯一订阅地址，请重试");
  }
  async assign(id: string, userIds: string[]) {
    await this.ensureUsersExist(userIds);
    const row = await this.prisma.subscription.update({
      where: { id },
      data: {
        assignments: {
          deleteMany: {},
          create: userIds.map((userId) => ({ userId })),
        },
      },
      include: this.usersInclude,
    });
    await this.recordActivity(row.id, SubscriptionActivityType.ASSIGNED);
    return this.serialize(row);
  }
  async update(
    id: string,
    file: UploadedYaml | undefined,
    dto: UpdateSubscriptionDto,
  ) {
    const existing = await this.prisma.subscription.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException("订阅不存在");
    let parsed: unknown;
    if (file) {
      if (!/\.(ya?ml)$/i.test(file.originalname))
        throw new BadRequestException("仅支持 YAML 文件");
      try {
        parsed = parse(file.buffer.toString("utf8"));
      } catch {
        throw new BadRequestException("YAML 格式无效");
      }
      await mkdir(uploadDir, { recursive: true });
      if (!existing.filePath)
        throw new BadRequestException("节点池订阅不能直接替换 YAML 文件");
      const destination = join(uploadDir, existing.filePath);
      const temporary = `${destination}.${randomBytes(8).toString("hex")}.tmp`;
      await writeFile(temporary, file.buffer);
      await rename(temporary, destination);
    }
    const row = await this.prisma.subscription.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name || existing.name } : {}),
        ...(dto.customSlug !== undefined
          ? { customSlug: dto.customSlug || null }
          : {}),
      },
      include: this.usersInclude,
    });
    if (file)
      await this.nodes?.upsertYamlNodes(
        row.id,
        this.nodeParser?.parseDocument(file.buffer.toString("utf8")).nodes ||
          [],
      );
    await this.recordActivity(row.id, SubscriptionActivityType.UPDATED);
    return {
      ...this.serialize(row),
      stats: file ? this.stats(parsed) : undefined,
    };
  }
  async setStatus(id: string, status: SubscriptionStatus) {
    const row = await this.prisma.subscription.update({
      where: { id },
      data: { status },
      include: this.usersInclude,
    });
    await this.recordActivity(row.id, SubscriptionActivityType.STATUS_CHANGED);
    return this.serialize(row);
  }
  async remove(id: string) {
    const row = await this.prisma.subscription.findUnique({ where: { id } });
    if (!row) throw new NotFoundException("订阅不存在");
    const cleanup = await this.nodes?.removeYamlNodes(id);
    await this.prisma.subscription.delete({ where: { id } });
    if (row.filePath)
      await unlink(join(uploadDir, row.filePath)).catch(() => undefined);
    return { success: true, ...(cleanup || {}) };
  }
  async publicFile(identifier: string, ip?: string, userAgent?: string) {
    const key = identifier.replace(/\.ya?ml$/i, "");
    // Tokens created before the 256-bit upgrade are 32-char Base64URL values
    // backed by 192 bits of crypto randomness. Keep them valid so replacing a
    // YAML file never breaks an already distributed subscription address.
    const isToken = /^[A-Za-z0-9_-]{32,43}$/.test(key);
    const isCustomAddress = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(identifier);
    if (!isToken && !isCustomAddress) throw new NotFoundException("订阅不存在");
    const row = await this.prisma.subscription.findFirst({
      where: {
        status: SubscriptionStatus.ACTIVE,
        // A custom address can happen to be 32–43 Base64URL characters long.
        // Search both fields so such a valid address is not mistaken for a token.
        OR: [{ token: key }, { customSlug: identifier }],
      },
    });
    if (!row) throw new NotFoundException("订阅不存在");
    const useRuleSetOverride = row.renderMode !== "NODE_POOL" && await this.hasActiveRuleSets(row.id);
    // Node-pool subscriptions are exposed as a complete Clash-compatible YAML
    // configuration.  Returning the "UNIVERSAL" Base64 URI list here makes a
    // URL look like YAML (via the response header) while configuration clients
    // cannot parse it.  Keep the canonical /sub/:identifier address directly
    // importable, and retain /config as an equivalent explicit configuration
    // endpoint.
    const content = row.renderMode === "NODE_POOL"
      ? await this.renderer?.renderClashConfiguration(row.id)
      : useRuleSetOverride
        ? await this.renderer?.renderClashConfiguration(row.id)
        : row.filePath
          ? await readFile(join(uploadDir, row.filePath), "utf8")
          : undefined;
    if (!content) throw new NotFoundException("订阅内容尚未生成");
    await this.prisma.subscriptionAccessLog.create({
      data: { subscriptionId: row.id, ip, userAgent },
    });
    return { content, name: row.name };
  }
  async publicConfiguration(identifier: string, ip?: string, userAgent?: string) {
    const isToken = /^[A-Za-z0-9_-]{32,43}$/.test(identifier);
    const isCustomAddress = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(identifier);
    if (!isToken && !isCustomAddress) throw new NotFoundException("订阅不存在");
    const row = await this.prisma.subscription.findFirst({
      where: {
        status: SubscriptionStatus.ACTIVE,
        renderMode: "NODE_POOL",
        OR: [{ token: identifier }, { customSlug: identifier }],
      },
    });
    if (!row) throw new NotFoundException("配置订阅不存在");
    const content = await this.renderer?.renderClashConfiguration(row.id);
    if (!content) throw new NotFoundException("配置内容尚未生成");
    await this.prisma.subscriptionAccessLog.create({
      data: { subscriptionId: row.id, ip, userAgent },
    });
    return { content, name: row.name };
  }
}
