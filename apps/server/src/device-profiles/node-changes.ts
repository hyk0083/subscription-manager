import { eligibleAirportNodeNames } from "./replace-airport";
import { parse } from "yaml";
import { Body, ConflictException, Controller, Get, Param, Post, Req, UseGuards } from "@nestjs/common";
import { DeviceProfile, Prisma, UserRole } from "@prisma/client";
import { createHash } from "node:crypto";
import { AuthUser, RequestWithUser } from "../auth/auth.types";
import { Roles } from "../auth/roles.decorator";
import { JwtGuard } from "../auth/jwt.guard";
import { PrismaService } from "../prisma.service";
import { createSubscriptionNodesIfMissing } from "../prisma-helpers";
import { SecretCryptoService } from "../security/secret-crypto.service";
import { NodeParserService } from "../proxy-nodes/node-parser.service";
import { DeviceSyncService } from "./device-sync.service";
import { RoutingService } from "./routing.service";
import { templateImpact } from "./template-impact";
import { ruleImpact, ImpactedRule } from "./rule-impact";

type Decision = { name:string; action:"keep"|"delete"|"replace"; target?:string };
type Change = {
  airportId:string; airportName:string; revision:string; client:string; planName:string; planId:string;
  added:string[]; removed:string[]; choices:string[]; unavailable?:boolean;
  groups:{name:string; missing:string[]}[]; rules:ImpactedRule[];
};
export function validateDecisions(changes:Pick<Change,"removed"|"choices">[], input:unknown):Decision[] {
  const pending = new Set(changes.flatMap(c=>c.removed));
  const error = new ConflictException("请逐一确认已删除节点，并选择各受影响客户端都可用的替代节点");
  if(!Array.isArray(input)) throw error;
  for(const row of input) {
    if(!row || !pending.delete(row.name) || !["keep","delete","replace"].includes(row.action)) throw error;
    if(row.action==="replace" && changes.some(c=>c.removed.includes(row.name) && !c.choices.includes(row.target))) throw error;
  }
  if(pending.size) throw error;
  return input;
}
const digest=(data:unknown)=>createHash("sha256").update(JSON.stringify(data)).digest("hex");
const binding=(p:Pick<DeviceProfile,"sourceGroups">,id:string)=>Array.isArray(p.sourceGroups)
  ? p.sourceGroups.find((x:any)=>x?.airportId===id) as {group:string}|undefined : undefined;

@Controller("routing/node-changes")
@UseGuards(JwtGuard)
export class NodeChangesController {
  constructor(private db:PrismaService, private crypto:SecretCryptoService, private parser:NodeParserService){}
  private cache = new Map<string, Change[]>();

  @Get()
  async list(@Req() req:RequestWithUser) {
    return (await this.inspect(this.db,req.user!)).changes;
  }

  private async inspect(db:PrismaService, actor:AuthUser, airportId?:string) {
    const admin=actor.role===UserRole.ADMIN;
    const profiles=await db.deviceProfile.findMany({
      where:{sourceGroups:{not:Prisma.DbNull},...admin?{}:{userId:actor.id}},
      include:{plan:{select:{name:true}}},orderBy:{id:"asc"}
    });
    const templates=admin?await db.clientTemplate.findMany({
      include:{user:{select:{username:true}}},orderBy:[{userId:"asc"},{client:"asc"}]
    }):[];
    const airports=await db.airport.findMany({where:{deletedAt:null,id:airportId},
      select:{id:true,name:true,status:true,updatedAt:true,lastSyncError:true,nodes:{
        select:{id:true,name:true,status:true,updatedAt:true},orderBy:{id:"asc"}
      }},orderBy:{id:"asc"}});
    const revision=digest([actor.id,actor.role,airports,templates.map(t=>[t.userId,t.client,t.updatedAt]),profiles.map(p=>[p.id,p.updatedAt]),
      await db.routingPlan.findMany({select:{id:true,version:true},orderBy:{id:"asc"}}),
      await db.managedPolicyGroup.findMany({select:{id:true,version:true},orderBy:{id:"asc"}})]);
    const cached=db===this.db && this.cache.get(revision);
    if(cached) return {changes:cached,profiles,airports};
    const changes:Change[]=[];
    const routing=new RoutingService(db,this.crypto);
    const sync=new DeviceSyncService(db,this.crypto,routing);
    for(const a of airports) {
      const bound=profiles.filter(p=>binding(p,a.id));
      if(!bound.length && !admin) continue;
      const nodes=await sync.airportNodes(a.id);
      const common={airportId:a.id,airportName:a.name,revision};
      const seen=new Set<string>();
      for(const p of bound) {
        const base={...common,client:p.client,planId:p.planId||"master",planName:p.plan?.name||p.name};
        try {
          const template=this.crypto.decrypt(p.templateCiphertext);
          const diff=templateImpact(p.client,template,binding(p,a.id)!.group,nodes,p.enableVless);
          if(!diff.added.length && !diff.removed.length) continue;
          const rules=await ruleImpact(routing,p,template,[...diff.groups.map(g=>g.name),binding(p,a.id)!.group],diff.removed,
            group=>{ if(!diff.groups.some(g=>g.name===group.name)) diff.groups.push(group); });
          diff.removed.forEach(name=>seen.add(name));
          changes.push({...base,...diff,rules,choices:eligibleAirportNodeNames(p.client,nodes,p.enableVless)});
        } catch {
          changes.push({...base,added:[],removed:[],groups:[],choices:[],rules:[],unavailable:true});
        }
      }
      // A template may outlive its last link. Check its bindings separately.
      for(const t of templates) {
        const source=binding(t,a.id);
        if(!source) continue;
        const base={...common,client:t.client,planId:"",planName:t.user.username+" · 基础模板"};
        try {
          const diff=templateImpact(t.client,this.crypto.decrypt(t.templateCiphertext),source.group,nodes,t.enableVless);
          if(!diff.added.length && !diff.removed.length) continue;
          diff.removed.forEach(name=>seen.add(name));
          if(changes.some(c=>c.airportId===a.id && c.client===t.client && c.planId &&
            JSON.stringify([c.removed,c.added,c.groups])===JSON.stringify([diff.removed,diff.added,diff.groups]))) continue;
          changes.push({...base,...diff,rules:[],choices:eligibleAirportNodeNames(t.client,nodes,t.enableVless)});
        } catch {
          changes.push({...base,added:[],removed:[],groups:[],choices:[],rules:[],unavailable:true});
        }
      }
      const removed=a.nodes.filter(n=>n.status==="STALE"&&!seen.has(n.name)).map(n=>n.name);
      if(admin && removed.length) changes.push({...common,planId:"",planName:"节点资源池",client:"",
        removed,added:[],groups:[],rules:[],choices:nodes.map(n=>n.name)});
    }
    if(db===this.db){
      if(this.cache.size>=8) this.cache.clear();
      this.cache.set(revision,changes);
    }
    return {changes,profiles,airports};
  }

  // Older versions physically removed the row. Recover only a node in the
  // affected airport's own client group, never a private or unrelated proxy.
  private async restore(tx:Prisma.TransactionClient, profiles:DeviceProfile[], id:string, name:string) {
    for(const p of profiles) {
      const link=binding(p,id);
      if(!link || p.client.startsWith("SURGE")) continue;
      const template=this.crypto.decrypt(p.templateCiphertext);
      const doc=parse(template);
      if(!doc["proxy-groups"]?.some((g:any)=>g.name===link.group && g.proxies?.includes(name))) continue;
      const node=this.parser.parseDocument(template).nodes.find(n=>n.name===name);
      if(!node) continue;
      const {config,...fields}=node;
      if(config["dialer-proxy"] || config["underlying-proxy"]) continue;
      await tx.proxyNode.create({data:{...fields,sourceType:"AIRPORT",sourceId:id,sourceKey:"airport:"+id,airportId:id,
        configCiphertext:this.crypto.encrypt(JSON.stringify(config)),fingerprint:"retained:"+digest([id,name]),status:"RETAINED"}});
      return;
    }
    throw new ConflictException("无法恢复旧节点，请选择替代节点或先调整引用");
  }

  @Post(":id")
  @Roles(UserRole.ADMIN)
  async apply(@Req() req:RequestWithUser,@Param("id") id:string,@Body() body:any) {
    return this.db.$transaction(async tx=>{
      const db=tx as PrismaService;
      const {changes,profiles,airports}=await this.inspect(db,req.user!);
      const airport=airports.find(a=>a.id===id);
      const batch=changes.filter(c=>c.airportId===id);
      if(!airport || !batch.length || batch.some(c=>c.unavailable || c.revision!==body?.revision)
        || ["SYNCING","DISABLED"].includes(airport.status)) throw new ConflictException("节点或规则已变化，或机场暂不可用，请刷新后重新确认");
      const decisions=validateDecisions(batch,body.decisions);
      const replacements:Record<string,string>=Object.create(null);
      for(const d of decisions) {
        const rows=airport.nodes.filter(n=>n.name===d.name && n.status==="STALE");
        if(d.action==="keep") {
          if(!rows.length) await this.restore(tx,profiles,id,d.name);
          for(const row of rows) await tx.proxyNode.update({where:{id:row.id},data:{status:"RETAINED"}});
          continue;
        }
        const direct = batch.flatMap(c=>c.rules).find(rule=>rule.policy===d.name);
        if(direct) throw new ConflictException(`请先修改直接指定「${d.name}」的规则「${direct.domain}」，或保留该节点`);
        if(d.action==="replace") replacements[d.name]=d.target!;
        for(const row of rows) {
          const target=airport.nodes.find(n=>n.name===d.target && ["ACTIVE","RETAINED"].includes(n.status));
          if(d.action==="replace" && target) {
            const links=await tx.subscriptionNode.findMany({where:{proxyNodeId:row.id}});
            await createSubscriptionNodesIfMissing(tx,links.map(link=>({...link,proxyNodeId:target.id})));
          }
          await tx.subscriptionNode.deleteMany({where:{proxyNodeId:row.id}});
          await tx.proxyNode.delete({where:{id:row.id}});
        }
      }
      const routing=new RoutingService(db,this.crypto);
      await new DeviceSyncService(db,this.crypto,routing).refreshForAirport(id,replacements);
      if(airport.lastSyncError?.startsWith("客户端转换失败") || airport.lastSyncError?.startsWith("节点发生变化"))
        await tx.airport.update({where:{id},data:{status:"ACTIVE",lastSyncStatus:"SUCCESS",lastSyncError:null}});
      return {success:true};
    },{timeout:60000});
  }
}
