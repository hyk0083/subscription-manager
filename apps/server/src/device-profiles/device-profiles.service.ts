import { reusableTemplate } from "./client-template";
import { downloadAgent, eventView, fileStats, successful, versionOf } from "./device-usage";
import { DeviceSyncService, validateSources } from "./device-sync.service";
import { RoutingService } from "./routing.service";
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { DeviceClient, Prisma, UserRole, UserStatus } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { AuthUser } from "../auth/auth.types";
import { PrismaService } from "../prisma.service";
import { SecretCryptoService } from "../security/secret-crypto.service";
import { subscriptionBase } from "../subscriptions/subscriptions.service";
import {
  CreateDeviceProfileDto, SaveClientTemplateDto,
  UpdateDeviceProfileDto,
} from "./dto/device-profile.dto";
import {
  deviceExtension,
  normalizeDeviceRules,
  validateDeviceTemplate,
} from "./device-profile-renderer";
import { DeviceRule } from "./device-profile.types";

const newToken = () => randomBytes(32).toString("base64url");
const select = {
  id: true,
  userId: true,
  name: true,
  client: true,
  enabled: true,
  token: true,
  sourceGroups: true,
  enableVless: true,
  planId: true,
  rules: true,
  updatedAt: true,
  user: { select: { username: true } },
} satisfies Prisma.DeviceProfileSelect;

@Injectable()
export class DeviceProfilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: SecretCryptoService,
    private readonly routing: RoutingService,
    private readonly sync: DeviceSyncService,
  ) {}

  templates() {
    return this.prisma.clientTemplate.findMany({
      select:{userId:true,client:true,sourceGroups:true,updatedAt:true},
      orderBy:[{userId:"asc"},{client:"asc"}],
    });
  }

  async saveTemplate(dto:SaveClientTemplateDto) {
    const {userId,client,template}=dto;
    if(!await this.prisma.user.findUnique({where:{id:userId}}))
      throw new NotFoundException("用户不存在");
    if(!reusableTemplate(template))
      throw new BadRequestException("请移除私有代理、代理链或原订阅地址后再保存基础模板");
    validateDeviceTemplate(client,template);
    if(client===DeviceClient.SURGE_IOS && /^\s*[^#;=\r\n]+?=\s*vless\s*,/im.test(template))
      throw new BadRequestException("Surge 旧版模板不能包含 VLESS 节点");
    const sourceGroups=await validateSources(this.prisma,client,template,dto.sourceGroups??[]);
    const data={sourceGroups,templateCiphertext:this.crypto.encrypt(template),enableVless:client===DeviceClient.SURGE_MAC};
    await this.prisma.clientTemplate.upsert({
      where:{userId_client:{userId,client}},create:{userId,client,...data},update:data,
    });
    return {success:true};
  }

  // Upgrade enabled legacy profiles once per owner and format. No URL, plan,
  // private proxy or download history is part of the independent template.
  async onModuleInit() {
    const profiles=await this.prisma.deviceProfile.findMany({
      where:{enabled:true},orderBy:{updatedAt:"desc"},
      select:{client:true,userId:true,templateCiphertext:true,sourceGroups:true,enableVless:true},
    });
    const existing=new Set((await this.templates()).map(t=>t.userId+":"+t.client));
    for(const row of profiles) {
      const key=row.userId+":"+row.client;
      if(existing.has(key)) continue;
      const template=this.crypto.decrypt(row.templateCiphertext);
      if(!reusableTemplate(template)) continue;
      await this.prisma.clientTemplate.upsert({
        where:{userId_client:{userId:row.userId,client:row.client}},
        create:{...row,sourceGroups:row.sourceGroups??Prisma.DbNull},update:{},
      });
      existing.add(key);
    }
  }

  private serialize(row: Prisma.DeviceProfileGetPayload<{ select: typeof select }>, admin = false) {
    return {
      id: row.id,
      userId: row.userId,
      username: row.user.username,
      planId: row.planId,
      enableVless: row.enableVless,
      ...(admin ? { sourceGroups: row.sourceGroups || [] } : {}),
      name: row.name,
      client: row.client,
      enabled: row.enabled,
      url: `${subscriptionBase()}/sub/${row.token}`,
      rules: row.rules as DeviceRule[],
      updatedAt: row.updatedAt,
    };
  }

  async list(actor: AuthUser) {
    const rows = await this.prisma.deviceProfile.findMany({
      where: actor.role === UserRole.ADMIN ? undefined : { userId: actor.id },
      select,
      orderBy: [{ user: { username: "asc" } }, { name: "asc" }],
    });
    return rows.map((row) => this.serialize(row, actor.role === UserRole.ADMIN));
  }

  async create(dto: CreateDeviceProfileDto) {
    const user = await this.prisma.user.findUnique({ where: { id: dto.userId } });
    if (!user) throw new NotFoundException("用户不存在");
    if (user.status !== UserStatus.ACTIVE) throw new BadRequestException("目标用户已停用");
    if (dto.planId && !await this.prisma.routingPlan.findFirst({ where: { id: dto.planId, userId: dto.userId } }))
      throw new BadRequestException("请选择所属用户的子规则");
    validateDeviceTemplate(dto.client, dto.template);
    if(dto.client===DeviceClient.SURGE_IOS && /^\s*[^#;=\r\n]+?=\s*vless\s*,/im.test(dto.template))
      throw new BadRequestException("Surge 旧版模板不能包含 VLESS 节点");
    const rules = normalizeDeviceRules(dto.rules ?? []);
    if (rules.length) throw new BadRequestException("请在规则管理中添加规则");
    const sourceGroups = await validateSources(this.prisma, dto.client, dto.template, dto.sourceGroups ?? []);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const token = newToken();
      const collision = await this.prisma.subscription.findUnique({ where: { token } });
      if (collision) continue;
      try {
        const row = await this.prisma.deviceProfile.create({
          data: {
            userId: dto.userId,
            planId: dto.planId,
            name: dto.name.trim(),
            client: dto.client,
            templateCiphertext: this.crypto.encrypt(dto.template),
            token,
            enabled: false,
            enableVless: dto.client === DeviceClient.SURGE_MAC,
            sourceGroups,
            rules,
          },
          select,
        });
        return this.serialize(row, true);
      } catch (error) {
        if ((error as { code?: string }).code !== "P2002") throw error;
      }
    }
    throw new BadRequestException("无法生成唯一设备链接，请重试");
  }

  private async owned(id: string, actor: AuthUser) {
    const row = await this.prisma.deviceProfile.findUnique({ where: { id } });
    if (!row) throw new NotFoundException("设备配置不存在");
    if (actor.role !== UserRole.ADMIN && row.userId !== actor.id)
      throw new ForbiddenException("无权访问该设备配置");
    return row;
  }

  async update(id: string, dto: UpdateDeviceProfileDto, actor: AuthUser) {
    const current = await this.owned(id, actor);
    if (
      actor.role !== UserRole.ADMIN &&
      (dto.enableVless !== undefined || dto.sourceGroups !== undefined ||
        dto.name !== undefined ||
        dto.template !== undefined ||
        dto.enabled !== undefined)
    )
      throw new ForbiddenException("用户只能修改自己的域名规则");
    if (dto.rules !== undefined) throw new BadRequestException("请在规则管理中编辑子方案");
    let template=dto.template;
    if(template!==undefined) validateDeviceTemplate(current.client,template);
    const sourceGroups = dto.sourceGroups !== undefined || template !== undefined
      ? await validateSources(this.prisma, current.client, template ?? this.crypto.decrypt(current.templateCiphertext), dto.sourceGroups ?? current.sourceGroups ?? [])
      : undefined;
    if(current.client===DeviceClient.SURGE_IOS && template && /^\s*[^#;=\r\n]+?=\s*vless\s*,/im.test(template))
      throw new BadRequestException("Surge 旧版模板不能包含 VLESS 节点");
    if(dto.enableVless!==undefined && dto.enableVless!==current.enableVless)
      throw new BadRequestException("协议兼容性由所选版本决定，请刷新页面");
    if(template!==undefined) await this.routing.download(current,template);
    const row = await this.prisma.deviceProfile.update({
      where: { id },
      data: {
        ...(sourceGroups !== undefined ? { sourceGroups } : {}),
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
        ...(template !== undefined
          ? { templateCiphertext: this.crypto.encrypt(template) }
          : {}),
      },
      select,
    });
    return this.serialize(row, actor.role === UserRole.ADMIN);
  }

  async rotate(id: string, actor: AuthUser) {
    await this.owned(id, actor);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const token = newToken();
      if (await this.prisma.subscription.findUnique({ where: { token } })) continue;
      try {
        const row = await this.prisma.deviceProfile.update({
          where: { id },
          data: { token, downloads: { deleteMany: {} } },
          select,
        });
        return this.serialize(row, actor.role === UserRole.ADMIN);
      } catch (error) {
        if ((error as { code?: string }).code !== "P2002") throw error;
      }
    }
    throw new BadRequestException("无法生成唯一设备链接，请重试");
  }

  async usage(id: string, actor: AuthUser) {
    const row = await this.owned(id, actor);
    const where = { deviceId: id };
    const [total, success, rows] = await this.prisma.$transaction([
      this.prisma.deviceDownload.count({ where }),
      this.prisma.deviceDownload.count({ where: { ...where, status: { in: successful } } }),
      this.prisma.deviceDownload.findMany({ where, orderBy: { createdAt: "desc" }, take: 50 }),
    ]);
    let current: string | undefined;
    if (rows.length && row.enabled) {
      try {
        const file = await this.publicFile(row.token);
        if (file) current = versionOf(file.content);
      } catch { /* Keep history available even when current rendering fails. */ }
    }
    const events = rows.map(event => eventView(event, current));
    return { total, success, events, latest: events[0] ?? null };
  }

  async recordDownload(token: string, agent: string | undefined, httpStatus: number,
    file?: { content: string; client: DeviceClient }) {
    const status = !httpStatus ? "INTERRUPTED" : httpStatus === 304 ? "NOT_MODIFIED"
      : file && httpStatus === 200 ? "SENT" : "FAILED";
    const stats = file && (status === "SENT" || status === "NOT_MODIFIED") ? fileStats(file.client, file.content) : {};
    // Resolve the current token and append in a single write, avoiding SQLite lock upgrades.
    try {
      await this.prisma.deviceDownload.create({ data: {
        device: { connect: { token } }, status, httpStatus, agent: downloadAgent(agent),
        bytes: status === "SENT" && file ? Buffer.byteLength(file.content) : 0, ...stats,
      } });
    } catch (error) {
      // Invalid or already rotated links have no current device.
      if ((error as {code?:string}).code !== "P2025") throw error;
    }
  }

  async publicFile(token: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return undefined;
    const row = await this.prisma.deviceProfile.findUnique({
      where: { token },
      include: { user: { select: { status: true } } },
    });
    if (!row) return undefined;
    if (!row.enabled || row.user.status !== UserStatus.ACTIVE)
      throw new NotFoundException("设备配置不可用");
    const template = this.crypto.decrypt(row.templateCiphertext);
    return {
      content: await this.routing.download(row,template),
      name: row.name,
      client: row.client as DeviceClient,
      extension: deviceExtension(row.client),
    };
  }
}
