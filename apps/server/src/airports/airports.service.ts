import {
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import {
  AirportStatus,
  AirportSyncStatus,
  ProxyNodeStatus,
} from "@prisma/client";
import { createHash } from "node:crypto";
import { PrismaService } from "../prisma.service";
import { SecretCryptoService } from "../security/secret-crypto.service";
import { OutboundRequestService } from "../security/outbound-request.service";
import { NodeParserService } from "../proxy-nodes/node-parser.service";
import { ProxyNodesService } from "../proxy-nodes/proxy-nodes.service";
import { CreateAirportDto } from "./dto/create-airport.dto";
import { UpdateAirportDto } from "./dto/update-airport.dto";
import { DeviceSyncService } from "../device-profiles/device-sync.service";

const fingerprintUrl = (url: string) =>
  createHash("sha256").update(url).digest("hex");
const maskUrl = (url: string) => {
  const value = new URL(url);
  return `${value.protocol}//${value.hostname}${value.pathname.slice(0, 8)}${value.pathname.length > 8 ? "…" : ""}`;
};
const asNullableNumber = (value?: bigint | null) =>
  value === null || value === undefined ? null : value.toString();

@Injectable()
export class AirportsService {
  private readonly syncingAirportIds = new Set<string>();
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: SecretCryptoService,
    private readonly outbound: OutboundRequestService,
    private readonly parser: NodeParserService,
    private readonly nodes: ProxyNodesService,
    @Optional() private readonly deviceSync?: DeviceSyncService,
  ) {}

  private async present(airport: any, includeNodes = false) {
    const url = this.crypto.decrypt(airport.subscribeUrlCiphertext);
    const nodeRows = includeNodes ? airport.nodes || [] : [];
    const active = nodeRows.filter(
      (node: any) => node.status === ProxyNodeStatus.ACTIVE,
    );
    return {
      id: airport.id,
      name: airport.name,
      subscribeUrl: maskUrl(url),
      status: airport.status,
      remark: airport.remark,
      syncIntervalMinutes: airport.syncIntervalMinutes,
      nodeCount: includeNodes ? active.length : airport._count?.nodes || 0,
      regions: includeNodes
        ? [...new Set(active.map((node: any) => node.region).filter(Boolean))]
        : undefined,
      protocols: includeNodes
        ? [...new Set(active.map((node: any) => node.protocol))]
        : undefined,
      traffic: {
        total: asNullableNumber(airport.trafficTotal),
        used: asNullableNumber(airport.trafficUsed),
        remaining: asNullableNumber(airport.trafficRemaining),
        resetAt: airport.trafficResetAt,
        planName: airport.planName,
      },
      expireAt: airport.expireAt,
      lastSyncAt: airport.lastSyncAt,
      lastSyncStatus: airport.lastSyncStatus,
      lastSyncError: airport.lastSyncError,
      createdAt: airport.createdAt,
      updatedAt: airport.updatedAt,
    };
  }

  async list() {
    const airports = await this.prisma.airport.findMany({
      where: { deletedAt: null },
      include: {
        nodes: { select: { status: true, region: true, protocol: true } },
        _count: { select: { nodes: true } },
      },
      orderBy: { updatedAt: "desc" },
    });
    return Promise.all(airports.map((airport) => this.present(airport, true)));
  }

  async detail(id: string) {
    const airport = await this.prisma.airport.findFirst({
      where: { id, deletedAt: null },
      include: {
        nodes: { select: { status: true, region: true, protocol: true } },
        syncLogs: { orderBy: { finishedAt: "desc" }, take: 10 },
      },
    });
    if (!airport) throw new NotFoundException("机场不存在");
    return {
      ...(await this.present(airport, true)),
      syncLogs: airport.syncLogs,
    };
  }

  async create(dto: CreateAirportDto) {
    const urlFingerprint = fingerprintUrl(dto.subscribeUrl);
    const duplicate = await this.prisma.airport.findFirst({
      where: { urlFingerprint, deletedAt: null },
    });
    if (duplicate) throw new ConflictException("该机场订阅地址已存在");
    const airport = await this.prisma.airport.create({
      data: {
        name: dto.name,
        subscribeUrlCiphertext: this.crypto.encrypt(dto.subscribeUrl),
        urlFingerprint,
        remark: dto.remark,
        syncIntervalMinutes: dto.syncIntervalMinutes ?? 0,
      },
    });
    await this.sync(airport.id);
    return this.detail(airport.id);
  }

  async update(id: string, dto: UpdateAirportDto) {
    const airport = await this.prisma.airport.findFirst({
      where: { id, deletedAt: null },
    });
    if (!airport) throw new NotFoundException("机场不存在");
    if (dto.subscribeUrl) {
      const urlFingerprint = fingerprintUrl(dto.subscribeUrl);
      const duplicate = await this.prisma.airport.findFirst({
        where: { id: { not: id }, urlFingerprint, deletedAt: null },
      });
      if (duplicate) throw new ConflictException("该机场订阅地址已存在");
      await this.prisma.airport.update({
        where: { id },
        data: {
          urlFingerprint,
          subscribeUrlCiphertext: this.crypto.encrypt(dto.subscribeUrl),
          ...(dto.name ? { name: dto.name } : {}),
          ...(dto.remark !== undefined ? { remark: dto.remark } : {}),
          ...(dto.syncIntervalMinutes !== undefined
            ? { syncIntervalMinutes: dto.syncIntervalMinutes }
            : {}),
          ...(dto.status ? { status: dto.status as AirportStatus } : {}),
        },
      });
      if (dto.status === AirportStatus.DISABLED) return this.detail(id);
      return this.sync(id);
    }
    await this.prisma.airport.update({
      where: { id },
      data: {
        ...(dto.name ? { name: dto.name } : {}),
        ...(dto.remark !== undefined ? { remark: dto.remark } : {}),
        ...(dto.syncIntervalMinutes !== undefined
          ? { syncIntervalMinutes: dto.syncIntervalMinutes }
          : {}),
        ...(dto.status ? { status: dto.status as AirportStatus } : {}),
      },
    });
    return this.detail(id);
  }

  async sync(id: string) {
    if (this.syncingAirportIds.has(id))
      throw new ConflictException("机场正在同步，请稍后再试");
    const airport = await this.prisma.airport.findFirst({
      where: { id, deletedAt: null },
    });
    if (!airport) throw new NotFoundException("机场不存在");
    if (airport.status === AirportStatus.DISABLED)
      throw new ConflictException("机场已禁用");
    this.syncingAirportIds.add(id);
    const startedAt = new Date();
    await this.prisma.airport.update({
      where: { id },
      data: { status: AirportStatus.SYNCING, lastSyncError: null },
    });
    try {
      const response = await this.outbound.get(
        this.crypto.decrypt(airport.subscribeUrlCiphertext),
        { userAgent: "clash.meta", transientRetries: 1 },
      );
      const parsed = this.parser.parseDocument(response.body.toString("utf8"));
      if (!parsed.nodes.length) throw new Error("未识别到 V1 支持的节点协议");
      const uniqueNodeCount = new Set(
        parsed.nodes.map((node) => this.parser.fingerprint(node)),
      ).size;
      const activeNodeCount = await this.prisma.proxyNode.count({
        where: { airportId: id, status: ProxyNodeStatus.ACTIVE },
      });
      if (activeNodeCount > 0 && uniqueNodeCount * 2 < activeNodeCount)
        throw new Error(
          `机场订阅节点数量异常：现有 ${activeNodeCount} 个，本次仅 ${uniqueNodeCount} 个；已保留原节点`,
        );
      const imported = await this.nodes.upsertAirportNodes(id, parsed.nodes);
      let pending: string | null = null;
      try {
        await this.deviceSync?.refreshForAirport(id);
      } catch (error) {
        if (!(error instanceof ConflictException) || !error.message.startsWith("节点发生变化")) throw error;
        pending = error.message;
      }
      const info = this.traffic(response.headers["subscription-userinfo"]);
      await this.prisma.airport.update({
        where: { id },
        data: {
          status: AirportStatus.ACTIVE,
          lastSyncAt: new Date(),
          lastSyncStatus: AirportSyncStatus.SUCCESS,
          lastSyncError: pending,
          ...info,
        },
      });
      await this.prisma.airportSyncLog.create({
        data: {
          airportId: id,
          status: AirportSyncStatus.SUCCESS,
          startedAt,
          ...(pending ? { message: pending } : {}),
          nodeCount: imported.nodeCount,
          skippedCount: parsed.skipped + imported.skippedDuplicates,
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "机场同步失败";
      await this.prisma.airport.update({
        where: { id },
        data: {
          status: AirportStatus.ERROR,
          lastSyncAt: new Date(),
          lastSyncStatus: AirportSyncStatus.FAILED,
          lastSyncError: message,
        },
      });
      await this.prisma.airportSyncLog.create({
        data: {
          airportId: id,
          status: AirportSyncStatus.FAILED,
          startedAt,
          message,
        },
      });
    } finally {
      this.syncingAirportIds.delete(id);
    }
    return this.detail(id);
  }

  async softDelete(id: string) {
    const airport = await this.prisma.airport.findFirst({
      where: { id, deletedAt: null },
    });
    if (!airport) throw new NotFoundException("机场不存在");
    const cleanup = await this.nodes.removeAirportNodes(id);
    await this.prisma.airport.update({
      where: { id },
      data: { deletedAt: new Date(), status: AirportStatus.DISABLED },
    });
    return { success: true, ...cleanup };
  }

  async logs(id: string) {
    await this.detail(id);
    return this.prisma.airportSyncLog.findMany({
      where: { airportId: id },
      orderBy: { finishedAt: "desc" },
      take: 30,
    });
  }
  async nodesForAirport(
    id: string,
    query: {
      page?: number;
      pageSize?: number;
      search?: string;
      region?: string;
      protocol?: string;
      status?: ProxyNodeStatus;
    },
  ) {
    await this.detail(id);
    return this.nodes.list({ ...query, airportId: id });
  }

  private traffic(value: string | string[] | undefined) {
    const raw = Array.isArray(value) ? value[0] : value;
    if (!raw) return {};
    const values = Object.fromEntries(
      raw
        .split(";")
        .map((part) =>
          part
            .trim()
            .split("=")
            .map((item) => item.trim()),
        )
        .filter(([key, item]) => key && item),
    );
    const upload = BigInt(values.upload || 0);
    const download = BigInt(values.download || 0);
    const total = values.total ? BigInt(values.total) : undefined;
    const expire = values.expire
      ? new Date(Number(values.expire) * 1000)
      : undefined;
    return {
      ...(total !== undefined
        ? {
            trafficTotal: total,
            trafficUsed: upload + download,
            trafficRemaining:
              total > upload + download ? total - upload - download : BigInt(0),
          }
        : {}),
      ...(expire && !Number.isNaN(expire.getTime())
        ? { expireAt: expire }
        : {}),
    };
  }
}
