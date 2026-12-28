import { BadRequestException, ConflictException, Injectable, Optional } from "@nestjs/common";
import { DeviceClient, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma.service";
import { SecretCryptoService } from "../security/secret-crypto.service";
import { RoutingService } from "./routing.service";
import { replaceAirport, validateAirportGroup } from "./replace-airport";
import { templateImpact } from "./template-impact";
import { validateDeviceTemplate } from "./device-profile-renderer";

type Binding = { airportId: string; group: string };

function bindings(value: unknown): Binding[] {
  if (!Array.isArray(value)) throw new BadRequestException("订阅源绑定必须为列表");
  const ids = new Set<string>();
  const names = new Set<string>();
  return value.map(item => {
    const airportId = item?.airportId;
    const group = typeof item?.group === "string" ? item.group.trim() : "";
    if (typeof airportId !== "string" || !airportId || !group || /[\r\n]/.test(group)
      || ids.has(airportId) || names.has(group))
      throw new BadRequestException("机场和专属分组均须填写且不能重复");
    ids.add(airportId);
    names.add(group);
    return { airportId, group };
  });
}

export async function validateSources(
  prisma: PrismaService,
  client: DeviceClient,
  template: string,
  input: unknown,
) {
  const links = bindings(input);
  if (!links.length) return [];
  const count = await prisma.airport.count({
    where: { deletedAt: null, id: { in: links.map(x => x.airportId) } },
  });
  if (count !== links.length) throw new BadRequestException("所选机场不存在或已删除");
  for (const link of links) {
    try {
      validateAirportGroup(client, template, link.group);
    } catch {
      throw new BadRequestException("模板中必须包含对应机场的独立节点分组：" + link.group);
    }
  }
  return links;
}

@Injectable()
export class DeviceSyncService {
  constructor(private readonly db: PrismaService, private readonly crypto: SecretCryptoService, @Optional() private readonly routing?: RoutingService) {}

  async airportNodes(airportId:string) {
    const rows = await this.db.proxyNode.findMany({
      where: { airportId, status: { in: ["ACTIVE", "RETAINED"] }, sourceType: "AIRPORT" },
      select: { name: true, server: true, port: true, protocol: true, configCiphertext: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return rows.map(row => {
      const config = JSON.parse(this.crypto.decrypt(row.configCiphertext));
      // An upstream cannot introduce client-side routing, scripts or provider references.
      for (const key of ["dialer-proxy", "interface-name", "routing-mark", "underlying-proxy"])
        delete config[key];
      return { ...config, name: row.name, server: row.server, port: row.port, type: row.protocol };
    });
  }

  async updateCompatibility(client:DeviceClient, input:unknown, template:string, enabled:boolean) {
    let next=template;
    for(const {airportId,group} of bindings(input ?? [])) {
      const nodes=await this.airportNodes(airportId);
      if(!nodes.length) throw new ConflictException("没有可用快照，不能切换兼容版本");
      next=replaceAirport(client,next,group,nodes,enabled);
    }
    return next;
  }

  async refreshForAirport(airportId: string, replacements?: Record<string, string>) {
    const profiles = await this.db.deviceProfile.findMany({
      where: { sourceGroups: { not: Prisma.DbNull } },
      select: { id: true, updatedAt: true, planId:true, userId:true, token:true, client: true, enableVless:true, sourceGroups: true, templateCiphertext: true },
    });
    const templates = await this.db.clientTemplate.findMany({where:{sourceGroups:{not:Prisma.DbNull}}});
    const sources: Array<(typeof profiles)[number] | (typeof templates)[number]> = [...profiles,...templates];
    const targets = sources.flatMap(profile => {
      const link = bindings(profile.sourceGroups ?? []).find(x => x.airportId === airportId);
      return link ? [{ profile, group: link.group }] : [];
    });
    if (!targets.length) return;
    const nodes = await this.airportNodes(airportId);
    const updates = [];
    for (const {profile,group} of targets) {
      const original = this.crypto.decrypt(profile.templateCiphertext);
      const impact = templateImpact(profile.client, original, group, nodes, profile.enableVless);
      if (replacements === undefined && (impact.removed.length || impact.added.length))
        throw new ConflictException("节点发生变化，请在节点资源池确认后更新配置");
      let next: string;
      try {
        next = replaceAirport(profile.client, original, group, nodes, profile.enableVless, replacements);
        if (next === original) continue;
        validateDeviceTemplate(profile.client, next);
        if (this.routing && "id" in profile) await this.routing.download(profile,next);
      } catch (error) {
        const reason = error instanceof BadRequestException && error.message.startsWith("更新会使策略组") ? error.message : "请检查策略组成员及规则引用";
        throw new ConflictException(`客户端转换失败，保留原设备配置：${profile.client}；${reason}`);
      }
      updates.push({profile, templateCiphertext: this.crypto.encrypt(next)});
    }
    if (!updates.length) return;
    // Commit all device conversions together. A concurrent edit invalidates the batch.
    const writes = updates.map(({profile,templateCiphertext}) => {
      const {userId,client,updatedAt}=profile;
      return "id" in profile
        ? this.db.deviceProfile.update({where:{id:profile.id,updatedAt},data:{templateCiphertext},select:{client:true}})
        : this.db.clientTemplate.update({where:{userId_client:{userId,client},updatedAt},data:{templateCiphertext},select:{client:true}});
    });
    if (typeof this.db.$transaction === "function") await this.db.$transaction(writes);
    else await Promise.all(writes);
  }
}
