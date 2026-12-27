import { ManagedPolicyGroup, RoutingPlan } from "@prisma/client";
import type { ManagedPolicy } from "./managed-policy";
import type { Override } from "./routing-types";
import { reject } from "./routing-input";

export function asPolicy(row:ManagedPolicyGroup):ManagedPolicy {
  return {...(row.config as unknown as ManagedPolicy),id:row.id,ownerId:row.ownerId,name:row.name};
}

export const dependencies=(g:ManagedPolicy)=>[...g.refs,g.via,g.backup].filter((name):name is string=>!!name);
export function ruleUsers(name:string,plans:RoutingPlan[],groups:ManagedPolicy[]){
  const users:string[]=[];
  for(const plan of plans){
    if(plan.fallback===name)users.push(plan.name+" · 兜底");
    for(const rule of plan.rules as unknown as Override[]){
      const action=rule.action;
      if(action?.policy===name || action?.members?.includes(name)) users.push(plan.name+" · "+(rule.name||"分流规则"));
    }
  }
  for(const g of groups)if(dependencies(g).includes(name))users.push("策略组 · "+g.name);
  return users;
}

// Only materialize groups used by this output, plus managed template replacements.
export function neededPolicies(groups:ManagedPolicy[],names:Set<string>,templateNames:string[]){
  const catalog=new Map(groups.map(g=>[g.name,g]));
  const result:ManagedPolicy[]=[],done=new Set<string>(),pending=new Set<string>();
  const visit=(name:string)=>{
    const g=catalog.get(name);
    if(!g||done.has(name))return;
    if(pending.has(name))reject("策略组存在循环引用");
    pending.add(name);
    for(const child of dependencies(g))visit(child);
    pending.delete(name);done.add(name);result.push(g);
  };
  for(const name of templateNames){
    const g=catalog.get(name);
    if(!g)continue;
    if(!g.template||g.ownerId)reject("策略组与模板重名，请检查："+name);
    visit(name);
  }
  for(const name of names)visit(name);
  return result;
}

// Include original client groups in the graph: a managed group can otherwise
// point back to itself via a group that has never been edited on the server.
export function checkTemplateGraph(
  groups:ManagedPolicy[],original:Record<string,{members:string[]}>,
  nodes: {name:string;region:string}[]
){
  const graph=new Map(Object.entries(original).map(([name,g])=>[name,g.members]));
  const exits=new Map<string,string[]>();
  for(const g of groups){
    const airports=new Set(g.airports.flatMap(name=>original[name]?.members??[]));
    const dynamic=g.regions.length||g.airports.length?nodes.filter(n=>
      (!g.regions.length||g.regions.includes(n.region))&&(!g.airports.length||airports.has(n.name))).map(n=>n.name):[];
    const members=[...g.members,...g.refs,...dynamic];
    graph.set(g.name,[...members,...(g.via?[g.via]:[]),...(g.backup?[g.backup]:[])]);
    exits.set(g.name,members);
  }
  const seen=new Set<string>(),stack=new Set<string>();
  function visit(name:string){
    if(seen.has(name)||!graph.has(name))return;
    if(stack.has(name))reject('通过客户端模板产生循环引用：'+name);
    stack.add(name);
    for(const member of graph.get(name)!)visit(member);
    stack.delete(name);seen.add(name);
  }
  groups.forEach(g=>visit(g.name));
  function collect(names:string[],result=new Set<string>()){
    for(const name of names){
      if(result.has(name))continue;
      result.add(name);
      collect(exits.get(name)??graph.get(name)??[],result);
    }
    return result;
  }
  for(const g of groups)if(g.via){
    const upstream=collect([g.via]),out=collect(exits.get(g.name)!);
    if(nodes.some(n=>out.has(n.name)&&upstream.has(n.name)))reject('前置代理与出口包含相同节点：'+g.name);
  }
}
