import { reusableTemplate, selectTemplate } from "./client-template";
import type {ManagedPolicy} from "./managed-policy";
import {applyPolicies} from "./policy-output";
import {validatePolicyGraph,parseManagedPolicy} from "./policy-validation";
import {checkTemplateGraph,asPolicy,dependencies,ruleUsers,neededPolicies} from "./policy-catalog";
import {applyNetwork, validateNetwork, NetworkSettings} from "./client-network";
import { eventView, summaries } from "./device-usage";
import { reconcileLibrary } from "./routing-library";
import { LIBRARY_SCOPE } from "./routing-bootstrap";
import { describeGroups } from "./routing-metadata";
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DeviceClient, DeviceProfile, Prisma, RoutingPlan, UserRole } from '@prisma/client';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AuthUser } from '../auth/auth.types';
import { PrismaService } from '../prisma.service';
import { regionForNodeName } from '../proxy-nodes/region-detector';
import { SecretCryptoService } from '../security/secret-crypto.service';
import { subscriptionBase } from '../subscriptions/subscription-base';
import { applyGroups } from './routing-groups';
import { compileRules } from './routing-compiler';
import { inspectTemplate, renderRouting } from './routing-format';
import { compatibilityReport } from './routing-compatibility';
import { listSources, readSources } from './routing-sources';
import { parseEdits, reject, safeLabel } from './routing-input';
import { Override, Rule, Flow } from './routing-types';

const DEFAULT_BASE = 'master';
const isBase = (plan:RoutingPlan) => plan.userId === null;
function findBase(plans:RoutingPlan[], id:string) {
  const base = plans.find(p => p.id === id && isBase(p));
  if (!base) reject('基础规则不存在，请重新选择');
  return base;
}

const user = {select:{username:true,status:true}} as const;
const visibleTo = (actor:AuthUser) => actor.role===UserRole.ADMIN ? {} : { userId:actor.id };
const json = (input:unknown) => input as Prisma.InputJsonValue;
const rulesOf = (plan?: RoutingPlan) => (plan?.rules || []) as unknown as Override[];
const idsOf = (entries:Override[]) => [...new Set(entries.flatMap(r => (r.refs||[]).filter(x=>x.mode==='dynamic').map(x=>x.sourceId)))];
const publicRules = (plan:RoutingPlan, sources:Map<string, Flow[]>) => rulesOf(plan).map(r=>({
  ...r,refs:r.refs?.map(({snapshot,...ref})=>{
    const resolved=(ref.mode==="dynamic"?sources.get(ref.sourceId):undefined)??snapshot??[];
    return {...ref,count:resolved.length,resolved};
  })
}));
type ClientOptions = Partial<Record<DeviceClient,NetworkSettings>>;
const optionsOf=(p?:RoutingPlan):ClientOptions=>(p?.network??{}) as ClientOptions;
type Version = {network?:ClientOptions;baseId?:string|null;order?:string[];id:string;createdAt:string;name:string;rules:Override[];fallback:string|null};
type Profile = Pick<DeviceProfile,'id'|'planId'|'userId'|'client'|'templateCiphertext'|'token'|'updatedAt'> & {sourceGroups?:unknown};
type Output = ReturnType<typeof compileRules> & {catalog?:ManagedPolicy[];fallback:string|null;baseline?:Rule[];network:ClientOptions};

export function compilePlan(master:RoutingPlan,plan:RoutingPlan|undefined,flows:Map<string,Flow[]>,strict=true):Output {
  const order = new Map((Array.isArray(plan?.groupOrder)?plan.groupOrder:[]).map((id,i)=>[id,i]));
  const arranged = (items:Override[])=>items.slice().sort((a,b)=>(order.get(a.id)??Infinity)-(order.get(b.id)??Infinity));
  const result=compileRules(arranged(rulesOf(master)) as Rule[], arranged(rulesOf(plan)),flows);
  if(strict && result.conflicts.length) reject(result.conflicts.slice(0,4).join('；'));
  return {...result,network:optionsOf(plan),fallback:plan?.fallback ?? master.fallback};
}
function render(profile:Profile,template:string,compiled:Output) {
  if(compiled.catalog?.length){
    const names=new Set(compiled.rows.map(r=>r.policy));
    if(compiled.fallback)names.add(compiled.fallback);
    for(const g of compiled.groups)for(const name of g.action.members||[])names.add(name);
    const info=inspectTemplate(profile.client,template);
    const needed=neededPolicies(compiled.catalog,names,info.policies);
    if(needed.length){
      const meta=describeGroups(profile.client,template,info.nodes,profile.sourceGroups);
      checkTemplateGraph(needed,meta.groupInfo,meta.nodeInfo);
    }
    if(needed.length)template=applyPolicies(profile.client,template,needed);
  }
  const reconciled=reconcileLibrary(profile.client,template,compiled.baseline||[],compiled.rows);
  template=reconciled.template;
  const lines=reconciled.rows.map(r=>[r.match,r.domain,r.policy,...(r.noResolve?['no-resolve']:[])].join(','));
  const withGroups=compiled.groups.length ? applyGroups(profile.client,template,compiled.groups) : template;
  const content=renderRouting(profile.client,withGroups,lines,compiled.fallback,subscriptionBase()+'/sub/'+profile.token);
  return applyNetwork(profile.client,content,compiled.network[profile.client]);
}
function asList(input:unknown):string[] {
  if(!Array.isArray(input) || input.some(s=>typeof s!=='string'))reject('请选择有效订阅');
  return [...new Set(input as string[])];
}
@Injectable()
export class RoutingService {
  constructor(private readonly db:PrismaService, private readonly crypto:SecretCryptoService) {}

  private readonly metadata = new Map<string, Omit<ReturnType<typeof inspectTemplate>, "rules"> & ReturnType<typeof describeGroups>>();
  private inspect(d:Pick<Profile,"id"|"updatedAt"|"client"|"templateCiphertext"|"sourceGroups">) {
    const key = d.id + ":" + d.updatedAt.getTime();
    const cached = this.metadata.get(key);
    if (cached) return cached;
    const text=this.crypto.decrypt(d.templateCiphertext);
    const {policies, nodes, fallback} = inspectTemplate(d.client,text);
    const result={policies,nodes,fallback,...describeGroups(d.client,text,nodes,d.sourceGroups)};
    if(this.metadata.size>=64)this.metadata.delete(this.metadata.keys().next().value!);
    this.metadata.set(key,result);
    return result;
  }

  private async state(actor:AuthUser) {
    const own=visibleTo(actor);
    const [plans,devices,policies,templates]=await Promise.all([
      this.db.routingPlan.findMany({where:actor.role==='ADMIN'?{}:{OR:[{userId:null},own]},include:{user},orderBy:{id:'asc'}}),
      this.db.deviceProfile.findMany({where:own,include:{user,downloads:{orderBy:{createdAt:"desc"},take:1}},orderBy:{id:'asc'}}),
      this.db.managedPolicyGroup.findMany({where:actor.role==='ADMIN'?{}:{OR:[{ownerId:null},{ownerId:actor.id}]},orderBy:{id:'asc'}}),
      this.db.clientTemplate.findMany({where:own,orderBy:[{userId:"asc"},{client:"asc"}]}),
    ]);
    const master=plans.find(p=>p.id==='master');
    if(!master)throw new NotFoundException("未初始化默认基础规则");
    const revision=createHash('sha256').update(JSON.stringify([
      templates.map(t=>[t.userId,t.client,t.updatedAt]),policies.map(g=>[g.id,g.version]),plans.map(p=>[p.id,p.baseId,p.version]),devices.map(d=>[d.id,d.updatedAt,d.planId])
    ])).digest('hex');
    return {master,plans,devices,policies,revision,templates};
  }

  private async editable(actor:AuthUser,body:any) {
    const state=await this.state(actor);
    if (!body || state.revision!==body.revision) throw new ConflictException('配置已更新，请刷新后重试');
    return state;
  }

  async workspace(actor:AuthUser) {
    const {plans,master,devices,policies,revision,templates}=await this.state(actor);
    const [users,sources,compat,counts]=await Promise.all([
      this.db.user.findMany({where:{...(actor.role==='ADMIN'?{}:{id:actor.id}),status:'ACTIVE'},select:{id:true,username:true}}),
      listSources(this.db),compatibilityReport(this.db,this.crypto,devices),summaries(this.db,devices.map(d=>d.id))
    ]);
    const airports=new Set<string>(),regions=new Set<string>();
    const links=devices.map(d=>{
      const info=this.inspect(d);
      if(Array.isArray(d.sourceGroups)) for(const b of d.sourceGroups as any[]) if(b?.group)airports.add(b.group);
      info.nodes.forEach(n=>regions.add(regionForNodeName(n)));
      return {network:optionsOf(plans.find(p=>p.id===d.planId&&p.userId===d.userId))[d.client],id:d.id,name:d.name,username:d.user.username,client:d.client,enabled:d.enabled,planId:d.planId,
        usage:{...(counts.get(d.id)??{total:0,success:0}),latest:d.downloads?.[0]?eventView(d.downloads[0]):null},

        ...info,url:subscriptionBase()+'/sub/'+d.token,
        compatibility:{output:info.nodes.length,...compat.get(d.id)}};
    });
    const sourceIds=idsOf(plans.flatMap(p=>rulesOf(p)));
    const activeSources=new Map<string,Flow[]>();
    for(let i=0;i<sourceIds.length;i+=128){
      const batch=await readSources(this.db,sourceIds.slice(i,i+128));
      for(const [id,flows] of batch)activeSources.set(id,flows);
    }
    const bases = [master, ...plans.filter(p=>isBase(p) && p.id!==DEFAULT_BASE)].map(p=>({
      id:p.id, name:p.name, rules:publicRules(p,activeSources), fallback:p.fallback,
    }));
    const catalog=policies.map(asPolicy);
    const managed=catalog.map(g=>({...g,usage:ruleUsers(g.name,plans,catalog)}));
    const clientTemplates=templates.map(t=>{
      const info=this.inspect({...t,id:"seed:"+t.userId+":"+t.client});
      for(const n of info.nodeInfo){
        regions.add(n.region);
        if(n.airport!=="其他节点")airports.add(n.airport);
      }
      return {userId:t.userId,client:t.client,...info};
    });
    return {clientTemplates,managed,revision,actorId:actor.id,bases,users,sources,devices:links,airports:[...airports],regions:[...regions],
      common:bases[0].rules,fallback:master.fallback,plans:plans.filter(p=>p.userId).map(p=>({
        network:optionsOf(p),id:p.id,baseId:p.baseId??DEFAULT_BASE,name:p.name,userId:p.userId,username:p.user?.username,order:p.groupOrder||[],rules:publicRules(p,activeSources),fallback:p.fallback
      }))};
  }

  async source(id:string) {
    const flows=(await readSources(this.db,[id])).get(id);
    if(!flows)throw new NotFoundException('规则库不可用');
    return flows;
  }

  private baseline?:Rule[];
  private async library(){
    if(!this.baseline){
      const stored=await this.db.domainRuleList.findUnique({where:{scope:LIBRARY_SCOPE}});
      this.baseline=(stored?.rules||[]) as unknown as Rule[];
    }
    return this.baseline;
  }

  private async compile(master:RoutingPlan,plan?:RoutingPlan,strict=true,provided?:ManagedPolicy[]){
    const refs=idsOf([...rulesOf(master),...rulesOf(plan)]);
    const visible={OR:[{ownerId:null},{ownerId:plan?.userId??null}]};
    const catalog=provided?provided.filter(g=>!g.ownerId||g.ownerId===plan?.userId):
      (await this.db.managedPolicyGroup.findMany({where:visible})).map(asPolicy);
    return {...compilePlan(master,plan,await readSources(this.db,refs),strict),catalog,baseline:await this.library()};
  }

  async current(profile:Profile) {
    if(profile.planId) {
      const child=await this.db.routingPlan.findFirst({
        where:{id:profile.planId,userId:profile.userId}, include:{base:true},
      });
      if(!child?.base || !isBase(child.base)) throw new NotFoundException('订阅的基础规则不可用');
      return this.compile(child.base,child,false);
    }
    const root=await this.db.routingPlan.findUnique({where:{id:DEFAULT_BASE}});
    if(!root) throw new NotFoundException();
    return this.compile(root,undefined,false);
  }

  async download(profile:Profile,template:string){
    return render(profile,template,await this.current(profile));
  }

  async preview(actor:AuthUser,id:string){
    const profile=await this.db.deviceProfile.findFirst({where:{id,...visibleTo(actor)}});
    if(!profile) throw new NotFoundException('未找到该订阅');
    const compiled=await this.current(profile);
    const result=inspectTemplate(profile.client,await this.renderForPreview(profile,compiled));
    const seen=new Set<string>();
    const byKey=new Map(compiled.rows.map(r=>[r.match+"|"+r.domain,r]));
    const rows=result.rules.map((line)=>{
      const [match,domain,policy]=line.split(',').map(x=>x.trim());
      const key=match+'|'+domain;
      const shadowed=seen.has(key);
      seen.add(key);
      if (!shadowed && byKey.has(key))return {...byKey.get(key)!,shadowed};
      const final=match==='FINAL'||match==='MATCH';
      return {match,domain:final?'全部未匹配流量':domain,policy:final?domain:policy,origin:final?'默认兜底':'原始模板',shadowed};
    });
    return {rows,fallback:result.fallback,warnings:[...compiled.conflicts,...compiled.warnings]};
  }

  private renderForPreview(d:Profile,output:Output){
    return render(d,this.crypto.decrypt(d.templateCiphertext),output);
  }

  async changePolicy(actor:AuthUser, body:any, remove=false){
    const {plans,devices,policies,master,templates}=await this.editable(actor,body);
    const admin=actor.role===UserRole.ADMIN;
    const id=body.group?.id;
    const old=id?policies.find(g=>g.id===id):undefined;
    if((id&&!old)||(remove&&!old))throw new NotFoundException('策略组不存在');
    const ownerId=old?old.ownerId:(admin?null:actor.id);
    if(ownerId===null?!admin:ownerId!==actor.id)throw new ForbiddenException('只有管理员可维护公共组，个人组仅本人可改');
    const known=policies.map(asPolicy);
    if(!old&&body.group?.ownerId!==undefined&&body.group.ownerId!==ownerId)throw new ForbiddenException("无权为其他账户创建策略组");
    const {id: ignoredId,ownerId: ignoredOwner,usage: ignoredUsage,template: ignoredTemplate,...config}=body.group??{};
    const g=remove?asPolicy(old!):parseManagedPolicy(config);
    g.id=old?.id??randomUUID();
    g.ownerId=ownerId;
    if(old&&old.name!==g.name)reject('使用中的策略组不允许改名，请复制后重新引用');
    if(!old&&known.some(x=>x.name===g.name))reject('已有同名策略组');
    const eligible=devices.filter(d=>!ownerId||d.userId===ownerId);
    const sources=[...eligible,...templates.filter(t=>!ownerId||t.userId===ownerId).map(t=>({...t,id:"seed:"+t.userId+":"+t.client}))];
    const catalog=sources.map(d=>this.inspect(d));
    if(['DIRECT','REJECT','PROXY'].includes(g.name.toUpperCase())||g.name.startsWith('SM-')||catalog.some(m=>m.nodes.includes(g.name)))reject('策略组名与保留名称或节点冲突');
    const inTemplate=catalog.some(m=>Object.hasOwn(m.groupInfo,g.name));
    g.template=old?Boolean(asPolicy(old).template):inTemplate;
    if(!admin&&inTemplate)throw new ForbiddenException('请复制公共组并使用新名称');
    if(!old&&inTemplate&&!body.group.template)reject('该名称已被模板使用，请从公共组列表编辑');
    if(!remove && !old && inTemplate && ownerId===null && !catalog.every(c=>Object.hasOwn(c.groupInfo,g.name)))reject('并非所有模板都包含此组，请新建独立策略组');
    const others=known.filter(x=>x.id!==g.id);
    if(remove&&!g.template&&ruleUsers(g.name,plans,others).length)reject('请先解除规则或其他策略组对它的引用');
    const next=remove?others:[...others,g];
    const owners=new Set([ownerId,...next.map(x=>x.ownerId)]);
    for(const owner of owners)validatePolicyGraph(next.filter(x=>!x.ownerId||x.ownerId===owner));
    if(!remove){
      if(g.via&&['DIRECT','REJECT'].includes(g.via))reject('请选择节点或组作为前置代理');
      if(g.airports.some(name=>!catalog.some(c=>Object.hasOwn(c.groupInfo,name))))reject('找不到所选机场组');
      if(g.regions.some(name=>!catalog.some(c=>c.nodeInfo.some(n=>n.region===name))))reject('找不到所选地区');
      const names=new Set(next.filter(x=>!x.ownerId||x.ownerId===ownerId).map(x=>x.name));
      const isNode=(name:string)=>catalog.some(c=>c.nodes.includes(name));
      const isGroup=(name:string)=>names.has(name)||catalog.some(c=>Object.hasOwn(c.groupInfo,name));
      if(g.refs.some(x=>!isGroup(x))||g.members.some(x=>!isNode(x)&&!['DIRECT','REJECT'].includes(x)))reject('成员不存在或无权使用');
      if(g.via&&!isNode(g.via)&&!isGroup(g.via))reject('前置线路不存在');
      if(g.backup&&!isGroup(g.backup))reject('备用策略组不存在');
      if(sources.some(d=>Array.isArray(d.sourceGroups)&&d.sourceGroups.some(x=>x&&typeof x==='object'&&!Array.isArray(x)&&x.group===g.name)))reject('机场同步来源组不能直接编辑，请复制为新组');
    }
    // Rehearse all affected existing links before committing any group change.
    for(const d of eligible){
      const plan=plans.find(p=>p.id===d.planId);
      const base=plan?findBase(plans,plan.baseId??DEFAULT_BASE):master;
      const output=await this.compile(base,plan,false,next);
      const uses=output.rows.some(r=>r.policy===g.name)||output.fallback===g.name;
      if(!uses&&!inTemplate&&!known.some(x=>dependencies(x).includes(g.name)))continue;
      this.renderForPreview(d,output);
    }
    await this.db.$transaction(async tx=>{
      const rows=await tx.managedPolicyGroup.findMany({where:admin?{}:{OR:[{ownerId:null},{ownerId:actor.id}]},orderBy:{id:'asc'},select:{id:true,version:true}});
      if(JSON.stringify(rows)!==JSON.stringify(policies.map(({id,version})=>({id,version}))))throw new ConflictException('策略组已更新，请刷新');
      if(remove)await tx.managedPolicyGroup.delete({where:{id:g.id}});
      else if(old)await tx.managedPolicyGroup.update({where:{id:g.id},data:{config:json(g),version:{increment:1}}});
      else await tx.managedPolicyGroup.create({data:{id:g.id,name:g.name,ownerId,config:json(g)}});
    });
    return this.workspace(actor);
  }

  async createBase(actor:AuthUser,body:any){
    if(actor.role!=='ADMIN')throw new ForbiddenException('仅管理员可创建基础规则');
    const {plans}=await this.editable(actor,body);
    const name=safeLabel(body.name);
    if(plans.some(p=>isBase(p)&&p.name===name))reject('基础规则名称重复');
    const from=body.copyFrom?findBase(plans,safeLabel(body.copyFrom)):undefined;
    await this.db.routingPlan.create({data:{
      name,rules:json(rulesOf(from)),fallback:from?.fallback??null,
    }});
    return this.workspace(actor);
  }

  async removeBase(actor:AuthUser,id:string,body:any){
    if(actor.role!=='ADMIN')throw new ForbiddenException('仅管理员可删除基础规则');
    const {plans}=await this.editable(actor,body);
    const base=findBase(plans,id);
    if(base.id===DEFAULT_BASE)reject('默认基础规则不能删除');
    if(plans.some(p=>p.baseId===id))reject('请先将子规则移至其他基础规则');
    const result=await this.db.routingPlan.deleteMany({where:{
      id,userId:null,version:base.version,children:{none:{}},devices:{none:{}},
    }});
    if(!result.count)throw new ConflictException('基础规则正在使用或已更新，请刷新');
    return this.workspace(actor);
  }

  async removePlan(actor:AuthUser,id:string,body:any) {
    const {plans,devices}=await this.editable(actor,body);
    const plan=plans.find(p=>p.id===id);
    if(!plan?.userId || (actor.role!=='ADMIN' && actor.id!==plan.userId))
      throw new ForbiddenException('无权删除该子规则');
    const userId=plan.userId;
    const links=devices.filter(d=>d.planId===id);
    if(links.length && body.deleteLinks!==true)
      throw new ConflictException('请确认同时删除订阅链接和下载记录');
    await this.db.$transaction(async tx=>{
      if(links.length){
        // DeviceDownload cascades with its device. A changed or unexpected link
        // must abort the entire operation, including the plan deletion.
        const removed=await tx.deviceProfile.deleteMany({where:{
          planId:id,userId,OR:links.map(({id,updatedAt})=>({id,updatedAt})),
        }});
        if(removed.count!==links.length)throw new ConflictException('订阅链接已变化，请刷新后重试');
      }
      const result=await tx.routingPlan.deleteMany({where:{
        id,userId,version:plan.version,children:{none:{}},devices:{none:{}},
      }});
      if(!result.count)throw new ConflictException('规则或订阅链接已变化，请刷新后重试');
    });
    return this.workspace(actor);
  }

  async create(actor:AuthUser,body:any){
    const {plans}=await this.editable(actor,body);
    const base=findBase(plans,body.baseId??DEFAULT_BASE);
    const userId=body.userId||actor.id;
    if(actor.role!=='ADMIN'&&actor.id!==userId)throw new ForbiddenException();
    const owner=await this.db.user.findFirst({where:{id:safeLabel(userId),status:'ACTIVE'}});
    if(!owner) reject('用户不存在或已停用');
    const name=safeLabel(body.name);
    if(await this.db.routingPlan.findFirst({where:{userId,name}}))reject('该用户已有同名方案');
    await this.db.routingPlan.create({data:{userId,baseId:base.id,name,rules:[]}});
    return this.workspace(actor);
  }

  async history(actor:AuthUser,id:string){
    const plan=await this.db.routingPlan.findFirst({where:{id,...visibleTo(actor)}});
    if(!plan)throw new NotFoundException('未找到方案');
    return (plan.history as unknown as Version[]).map(v=>({id:v.id,createdAt:v.createdAt,count:v.rules.length}));
  }

  async save(actor:AuthUser,id:string,body:any,restore=false){
    const {plans,devices,policies}=await this.editable(actor,body);
    const plan=plans.find(p=>p.id===id);
    if(!plan) throw new NotFoundException('无权使用该方案');
    const history=plan.history as unknown as Version[];
    const old=restore?history.find(x=>x.id===body.id):undefined;
    if(restore&&!old)reject('未找到历史版本');
    const common=isBase(plan);
    if(common && actor.role!=='ADMIN') throw new ForbiddenException('只有管理员可以修改基础规则');
    if(common && body.baseId)reject('基础规则不能继承另一套基础规则');
    const baseId=common?null:(old ? old.baseId??DEFAULT_BASE : body.baseId??plan.baseId??DEFAULT_BASE);
    const master=common?plan:findBase(plans,baseId!);
    if(!common && baseId!==plan.baseId) {
      const previous=rulesOf(findBase(plans,plan.baseId??DEFAULT_BASE));
      const inheritedIds=new Set(previous.map(r=>r.id));
      const nextIds=new Set(rulesOf(master).map(r=>r.id));
      const invalid=rulesOf(plan).some(r=>inheritedIds.has(r.id)!==nextIds.has(r.id));
      if(!restore && invalid)reject('新基础规则与现有覆盖不兼容，请先恢复相关节点组的继承或选择同源副本');
    }
    const rules=old?.rules ?? await parseEdits(this.db,body.rules,rulesOf(plan),common?[]:rulesOf(master));
    if(common){
      const personal=new Set(policies.filter(g=>g.ownerId).map(g=>g.name));
      if(rules.some(r=>r.action?.policy&&personal.has(r.action.policy))||personal.has(old?old.fallback:body.fallback))reject('基础规则不能引用个人策略组');
    }
    const fallback=old?old.fallback:body.fallback?safeLabel(body.fallback,128):null;
    const name=safeLabel(old?.name??body.name??plan.name);
    if(plans.some(p=>p.userId===plan.userId&&p.id!==id&&p.name===name))reject(common?'基础规则名称重复':'该用户已有同名方案');
    const nextOrder=common?[]:old?old.order||[]:body.order!==undefined?asList(body.order):asList(plan.groupOrder||[]);
    const validIds=new Set([...rulesOf(master),...rules].map(r=>r.id));
    const groupOrder=nextOrder.filter(k=>validIds.has(k));
    const network:ClientOptions={...(old?.network??optionsOf(plan))};
    if(body.clientSettings!==undefined){
      const client=body.clientSettings?.client;
      if(common || restore || !Object.values(DeviceClient).includes(client))reject('请选择子规则的有效客户端');
      network[client as DeviceClient]=validateNetwork(client,body.clientSettings.settings);
    }
    const draft:RoutingPlan={...plan,network:network as Prisma.JsonValue,baseId,name,groupOrder,rules:rules as unknown as Prisma.JsonValue,fallback};
    const root=common?draft:master;
    const next=common?undefined:draft;
    if(common) {
      const removed=new Set(rulesOf(master).filter(r=>!rules.some(item=>item.id===r.id)).map(r=>r.id));
      if(plans.some(p=>p.baseId===id && rulesOf(p).some(r=>removed.has(r.id))))reject('有子规则正在覆盖该节点组，请先恢复继承或停用该组');
    }
    const check=await this.compile(root,next);
    if (!common && !devices.some(d=>d.planId===id)) {
      const available = devices.filter(d=>d.userId===plan.userId && d.enabled);
      if (available.length && !available.some(d=>{
        try { this.renderForPreview(d,check); return true; } catch { return false; }
      })) reject("当前用户的客户端模板均不支持此策略或节点，请检查设置");
    }
    const variants=new Map<string,Output>();
    for(const d of devices){
      if(!common && d.planId!==id) continue;
      const sub=common?plans.find(p=>p.id===d.planId):next;
      if(common && (sub?.baseId??DEFAULT_BASE)!==id)continue;
      let output:Output=check;
      if(common&&sub){
        if(!variants.has(sub.id))variants.set(sub.id,await this.compile(root,sub));
        output=variants.get(sub.id)!;
      }
      this.renderForPreview(d,output);
    }
    const snapshot={network:optionsOf(plan),baseId:plan.baseId,order:plan.groupOrder||[],id:randomUUID(),createdAt:new Date().toISOString(),name:plan.name,rules:rulesOf(plan),fallback:plan.fallback};
    const update=await this.db.routingPlan.updateMany({where:{id,version:plan.version},data:{
      network:json(network),baseId,name,fallback,groupOrder,rules:json(rules),history:json([snapshot,...history].slice(0,10)),version:{increment:1}
    }});
    if(!update.count)throw new ConflictException('页面已过期，请刷新');
    return this.workspace(actor);
  }

  async generate(actor:AuthUser,id:string,body:any){
    const {plans,devices,templates}=await this.editable(actor,body);
    const plan=plans.find(p=>p.id===id&&p.userId);
    if(!plan || !plan.userId || plan.user?.status!=='ACTIVE')throw new ForbiddenException('未找到可用的子方案');
    const userId=plan.userId;
    const current=devices.filter(d=>d.userId===userId);
    const selected=asList(body.deviceIds??[]), clients=asList(body.clients??[]);
    if(selected.some(key=>!current.some(d=>d.id===key&&d.planId===id)))throw new ForbiddenException('不能移动其他规则的链接，请刷新页面');
    const compiled=await this.compile(findBase(plans,plan.baseId??DEFAULT_BASE),plan);
    if(clients.length!==1)reject('每次请选择一个客户端生成链接');
    const client=clients[0] as DeviceClient;
    if(!Object.values(DeviceClient).includes(client))reject('客户端类型无效');
    if(current.some(d=>d.planId===id&&d.client===client))return this.workspace(actor);
    const seed=selectTemplate(templates,userId,client);
    if(!seed)reject("请先在系统设置中为该用户添加对应客户端的基础模板");
    const template=this.crypto.decrypt(seed.templateCiphertext);
    if(!reusableTemplate(template))reject("请先移除基础模板中的私有代理或订阅地址");
    const token=randomBytes(32).toString('base64url');
    render({...seed,id:"new",planId:id,token},template,compiled);
    await this.db.$transaction(async tx=>{
      const currentTemplate=await tx.clientTemplate.findFirst({where:{userId,client,updatedAt:seed.updatedAt},select:{client:true}});
      if(!currentTemplate)throw new ConflictException("客户端模板已变化，请刷新后重试");
      const bindings=Array.isArray(seed.sourceGroups)?seed.sourceGroups:[];
      const airportIds=bindings.map((b:any)=>b.airportId);
      if(airportIds.length && await tx.airport.count({where:{id:{in:airportIds},deletedAt:null,status:{not:"DISABLED"}}})!==airportIds.length)
        reject("模板绑定的机场已删除或停用，请先更新基础模板");
      const changed=await tx.routingPlan.updateMany({where:{id,userId,version:plan.version,devices:{none:{client}}},data:{version:{increment:1}}});
      if(!changed.count)throw new ConflictException('页面已过期，请刷新');
      await tx.deviceProfile.create({data:{
        userId,client,name:nameFor(client,plan.name),templateCiphertext:this.crypto.encrypt(template),
        token,enabled:true,planId:id,rules:[],sourceGroups:seed.sourceGroups??Prisma.DbNull,enableVless:seed.enableVless,
      }});
    });
    return this.workspace(actor);
  }
}

function nameFor(client:DeviceClient,name:string){
  const labels={OPENCLASH:'OpenClash',CLASH_VERGE:'Clash Verge',SURGE_MAC:'Surge 新版',SURGE_IOS:'Surge 旧版',STASH:'Stash',SHADOWROCKET:'Shadowrocket'};
  return name.slice(0,60)+' · '+labels[client];
}
