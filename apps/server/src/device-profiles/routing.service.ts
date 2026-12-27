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

const user = {select:{username:true,status:true}} as const;
const visibleTo = (actor:AuthUser) => actor.role===UserRole.ADMIN ? {} : { userId:actor.id };
const json = (input:unknown) => input as Prisma.InputJsonValue;
const rulesOf = (plan?: RoutingPlan) => (plan?.rules || []) as unknown as Override[];
const idsOf = (entries:Override[]) => [...new Set(entries.flatMap(r => (r.refs||[]).filter(x=>x.mode==='dynamic').map(x=>x.sourceId)))];
const publicRules = (plan:RoutingPlan) => rulesOf(plan).map(r=>({...r,refs:r.refs?.map(({snapshot,...ref})=>({...ref,count:snapshot?.length}))}));
type Version = {order?:string[];id:string;createdAt:string;name:string;rules:Override[];fallback:string|null};
type Profile = Pick<DeviceProfile,'id'|'planId'|'userId'|'client'|'templateCiphertext'|'token'|'updatedAt'> & {sourceGroups?:unknown};
type Output = ReturnType<typeof compileRules> & {fallback:string|null;baseline?:Rule[]};

export function compilePlan(master:RoutingPlan,plan:RoutingPlan|undefined,flows:Map<string,Flow[]>,strict=true):Output {
  const order = new Map((Array.isArray(plan?.groupOrder)?plan.groupOrder:[]).map((id,i)=>[id,i]));
  const arranged = (items:Override[])=>items.slice().sort((a,b)=>(order.get(a.id)??Infinity)-(order.get(b.id)??Infinity));
  const result=compileRules(arranged(rulesOf(master)) as Rule[], arranged(rulesOf(plan)),flows);
  if(strict && result.conflicts.length) reject(result.conflicts.slice(0,4).join('；'));
  return {...result,fallback:plan?.fallback ?? master.fallback};
}
function render(profile:Profile,template:string,compiled:Output) {
  const reconciled=reconcileLibrary(profile.client,template,compiled.baseline||[],compiled.rows);
  template=reconciled.template;
  const lines=reconciled.rows.map(r=>[r.match,r.domain,r.policy,...(r.noResolve?['no-resolve']:[])].join(','));
  const withGroups=compiled.groups.length ? applyGroups(profile.client,template,compiled.groups) : template;
  return renderRouting(profile.client,withGroups,lines,compiled.fallback,subscriptionBase()+'/sub/'+profile.token);
}
function asList(input:unknown):string[] {
  if(!Array.isArray(input) || input.some(s=>typeof s!=='string'))reject('请选择有效订阅');
  return [...new Set(input as string[])];
}
@Injectable()
export class RoutingService {
  constructor(private readonly db:PrismaService, private readonly crypto:SecretCryptoService) {}

  private readonly metadata = new Map<string, Omit<ReturnType<typeof inspectTemplate>, "rules"> & ReturnType<typeof describeGroups>>();
  private inspect(d:Profile) {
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
    const [plans,devices]=await Promise.all([
      this.db.routingPlan.findMany({where:actor.role==='ADMIN'?{}:{OR:[{id:'master'},own]},include:{user},orderBy:{id:'asc'}}),
      this.db.deviceProfile.findMany({where:own,include:{user},orderBy:{id:'asc'}}),
    ]);
    const master=plans.find(p=>p.id==='master');
    if(!master)throw new NotFoundException("未初始化总规则");
    const revision=createHash('sha256').update(JSON.stringify([
      plans.map(p=>[p.id,p.version]),devices.map(d=>[d.id,d.updatedAt,d.planId])
    ])).digest('hex');
    return {master,plans,devices,revision};
  }

  private async editable(actor:AuthUser,body:any) {
    const state=await this.state(actor);
    if (!body || state.revision!==body.revision) throw new ConflictException('配置已更新，请刷新后重试');
    return state;
  }

  async workspace(actor:AuthUser) {
    const {plans,master,devices,revision}=await this.state(actor);
    const [users,sources,compat]=await Promise.all([
      this.db.user.findMany({where:{...(actor.role==='ADMIN'?{}:{id:actor.id}),status:'ACTIVE'},select:{id:true,username:true}}),
      listSources(this.db),compatibilityReport(this.db,this.crypto,devices)
    ]);
    const airports=new Set<string>(),regions=new Set<string>();
    const links=devices.map(d=>{
      const info=this.inspect(d);
      if(Array.isArray(d.sourceGroups)) for(const b of d.sourceGroups as any[]) if(b?.group)airports.add(b.group);
      info.nodes.forEach(n=>regions.add(regionForNodeName(n)));
      return {id:d.id,name:d.name,username:d.user.username,client:d.client,enabled:d.enabled,planId:d.planId,
        ...info,url:subscriptionBase()+'/sub/'+d.token,
        compatibility:{output:info.nodes.length,...compat.get(d.id)}};
    });
    return {revision,users,sources,devices:links,airports:[...airports],regions:[...regions],
      common:publicRules(master),fallback:master.fallback,plans:plans.filter(p=>p.userId).map(p=>({
        id:p.id,name:p.name,userId:p.userId,username:p.user?.username,order:p.groupOrder||[],rules:publicRules(p),fallback:p.fallback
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

  private async compile(master:RoutingPlan,plan?:RoutingPlan,strict=true){
    const refs=idsOf([...rulesOf(master),...rulesOf(plan)]);
    return {...compilePlan(master,plan,await readSources(this.db,refs),strict),baseline:await this.library()};
  }

  async current(profile:Profile) {
    const plans=await this.db.routingPlan.findMany({where:{OR:[{id:'master'},...(profile.planId?[{id:profile.planId,userId:profile.userId}]:[])]}});
    const master=plans.find(p=>p.id==='master');
    if(!master) throw new NotFoundException();
    return this.compile(master,plans.find(p=>p.id===profile.planId),false);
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

  async create(actor:AuthUser,body:any){
    await this.editable(actor,body);
    const userId=body.userId||actor.id;
    if(actor.role!=='ADMIN'&&actor.id!==userId)throw new ForbiddenException();
    const owner=await this.db.user.findFirst({where:{id:safeLabel(userId),status:'ACTIVE'}});
    if(!owner) reject('用户不存在或已停用');
    const name=safeLabel(body.name);
    if(await this.db.routingPlan.findFirst({where:{userId,name}}))reject('该用户已有同名方案');
    await this.db.routingPlan.create({data:{userId,name,rules:[]}});
    return this.workspace(actor);
  }

  async history(actor:AuthUser,id:string){
    const plan=await this.db.routingPlan.findFirst({where:{id,...visibleTo(actor)}});
    if(!plan)throw new NotFoundException('未找到方案');
    return (plan.history as unknown as Version[]).map(v=>({id:v.id,createdAt:v.createdAt,count:v.rules.length}));
  }

  async save(actor:AuthUser,id:string,body:any,restore=false){
    const {plans,master,devices}=await this.editable(actor,body);
    if(id==='master'&&actor.role!=='ADMIN') throw new ForbiddenException('只有管理员可以修改总规则');
    const plan=plans.find(p=>p.id===id);
    if(!plan) throw new NotFoundException('无权使用该方案');
    const history=plan.history as unknown as Version[];
    const old=restore?history.find(x=>x.id===body.id):undefined;
    if(restore&&!old)reject('未找到历史版本');
    const common=id==='master';
    const rules=old?.rules ?? await parseEdits(this.db,body.rules,rulesOf(plan),common?[]:rulesOf(master));
    const fallback=old?old.fallback:body.fallback?safeLabel(body.fallback,128):null;
    const name=common?'总规则':safeLabel(old?.name??body.name??plan.name);
    if(plans.some(p=>p.userId===plan.userId&&p.id!==id&&p.name===name))reject('该用户已有同名方案');
    const nextOrder=common?[]:old?old.order||[]:body.order!==undefined?asList(body.order):asList(plan.groupOrder||[]);
    const validIds=new Set([...rulesOf(master),...rules].map(r=>r.id));
    const groupOrder=nextOrder.filter(k=>validIds.has(k));
    const draft:RoutingPlan={...plan,name,groupOrder,rules:rules as unknown as Prisma.JsonValue,fallback};
    const root=common?draft:master;
    const next=common?undefined:draft;
    if(common) {
      const removed=new Set(rulesOf(master).filter(r=>!rules.some(item=>item.id===r.id)).map(r=>r.id));
      if(plans.some(p=>p.userId && rulesOf(p).some(r=>removed.has(r.id))))reject('有子方案正在覆盖这条规则，请先恢复继承或停用该总规则');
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
      let output:Output=check;
      if(common&&sub){
        if(!variants.has(sub.id))variants.set(sub.id,await this.compile(root,sub));
        output=variants.get(sub.id)!;
      }
      this.renderForPreview(d,output);
    }
    const snapshot={order:plan.groupOrder||[],id:randomUUID(),createdAt:new Date().toISOString(),name:plan.name,rules:rulesOf(plan),fallback:plan.fallback};
    const update=await this.db.routingPlan.updateMany({where:{id,version:plan.version},data:{
      name,fallback,groupOrder,rules:json(rules),history:json([snapshot,...history].slice(0,10)),version:{increment:1}
    }});
    if(!update.count)throw new ConflictException('页面已过期，请刷新');
    return this.workspace(actor);
  }

  async generate(actor:AuthUser,id:string,body:any){
    const {plans,master,devices}=await this.editable(actor,body);
    const plan=plans.find(p=>p.id===id&&p.userId);
    if(!plan || !plan.userId || plan.user?.status!=='ACTIVE')throw new ForbiddenException('未找到可用的子方案');
    const userId=plan.userId;
    const current=devices.filter(d=>d.userId===userId);
    const selected=asList(body.deviceIds), clients=asList(body.clients??[]);
    if(selected.some(key=>!current.some(d=>d.id===key)))throw new ForbiddenException('只能选择方案所属用户的链接');
    const compiled=await this.compile(master,plan);
    const root=await this.compile(master);
    for(const d of current){
      if(selected.includes(d.id))this.renderForPreview(d,compiled);
      else if(d.planId===id)this.renderForPreview(d,root);
    }
    const creates:Prisma.DeviceProfileUncheckedCreateInput[]=[];
    for(const raw of clients){
      if(!Object.values(DeviceClient).includes(raw as DeviceClient))reject('客户端类型无效');
      const client=raw as DeviceClient;
      if(current.some(d=>selected.includes(d.id)&&d.client===client))continue;
      const candidates=client.startsWith('SURGE')?[client]:[DeviceClient.STASH,DeviceClient.SHADOWROCKET,DeviceClient.CLASH_VERGE];
      const seed=[...current].sort((a,b)=>Number(b.client===client)-Number(a.client===client)).find(d=>d.enabled&&candidates.includes(d.client)&&!/(?:socks5|dialer-proxy|underlying-proxy)/i.test(this.crypto.decrypt(d.templateCiphertext)));
      if(!seed)reject('缺少可复用的非私有客户端模板，请先由管理员配置：'+client);
      const token=randomBytes(32).toString('base64url');
      this.renderForPreview({...seed,client,token},compiled);
      creates.push({userId:plan.userId,client,name:nameFor(client,plan.name),templateCiphertext:this.crypto.encrypt(this.crypto.decrypt(seed.templateCiphertext)),token,
        enabled:true,planId:id,rules:[],sourceGroups:seed.sourceGroups??Prisma.DbNull,enableVless:seed.enableVless});
    }
    await this.db.$transaction(async tx=>{
      await tx.deviceProfile.updateMany({where:{userId,planId:id,id:{notIn:selected}},data:{planId:null}});
      if(selected.length) await tx.deviceProfile.updateMany({where:{userId,id:{in:selected}},data:{planId:id}});
      for(const data of creates) await tx.deviceProfile.create({data});
      await tx.routingPlan.update({where:{id,version:plan.version},data:{version:{increment:1}}});
    });
    return this.workspace(actor);
  }
}

function nameFor(client:DeviceClient,name:string){
  const labels={OPENCLASH:'OpenClash',CLASH_VERGE:'Clash Verge',SURGE_MAC:'Surge Mac',SURGE_IOS:'Surge iOS',STASH:'Stash',SHADOWROCKET:'Shadowrocket'};
  return name.slice(0,60)+' · '+labels[client];
}
