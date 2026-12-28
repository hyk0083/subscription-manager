import type {BasePlan,Plan,Override,Flow,Reference} from "./routing-types";

export const domainModes:Record<string,string>={
  "DOMAIN-SUFFIX":"根域及子域",DOMAIN:"精确域名","DOMAIN-KEYWORD":"域名关键词",
  "DOMAIN-WILDCARD":"域名通配符","DOMAIN-REGEX":"域名正则",
};
export type DomainLine={domain:string;type:string;ruleId:string;ruleName:string;inherited:boolean;external:boolean};
export type DomainEdit={before?:DomainLine;domain:string;type:string;ruleId:string};
const norm=(type:string,d:string)=>type==="DOMAIN-REGEX"?d.trim():d.trim().toLowerCase().replace(/\.$/,"");
export const domainKey=(type:string,d:string)=>type+"|"+norm(type,d);
const keyOf=(flow:Flow)=>domainKey(flow.match,flow.domain);
const exclusionSet=(values?:string[])=>new Set((values||[]).map(s=>s.toLowerCase()));
const excluded=(set:Set<string>,f:Flow)=>set.has(f.domain.toLowerCase())||set.has(keyOf(f).toLowerCase());
function editFlow(edit:DomainEdit):Flow {
  const match=edit.type,domain=norm(match,edit.domain);
  if(!Object.hasOwn(domainModes,match)||!domain||domain.length>512||/[,\x00-\x1f]/.test(domain))throw Error("请填写有效的匹配条件");
  if(match==="DOMAIN"||match==="DOMAIN-SUFFIX"){
    if(domain.length>253||/^\d+(?:\.\d+){3}$/.test(domain)||domain.split(".").some(label=>!/^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/i.test(label)))throw Error("请输入域名，不含协议、路径或端口");
  }else if(match==="DOMAIN-KEYWORD"&&/[\s/:]/.test(domain))throw Error("关键词不能包含空格、斜杠或冒号");
  else if(match==="DOMAIN-WILDCARD"&&(!/[?*]/.test(domain)||!/^[a-z0-9.*?-]+$/i.test(domain)))throw Error("通配符需要包含 * 或 ?");
  else if(match==="DOMAIN-REGEX"){
    if(domain.length>256)throw Error("正则表达式过长");
    try{new RegExp(domain)}catch{throw Error("正则表达式无效")}
  }
  return {match,domain};
}

export function domainIndex(base:BasePlan,plan?:Plan){
  const parents=new Map(base.rules.map(r=>[r.id,r]));
  const overrides=new Map(plan?.rules.map(r=>[r.id,r]));
  const ids=new Set([...parents.keys(),...overrides.keys()]);
  const choices:{id:string;name:string}[]=[];
  const found=new Map<string,DomainLine>();
  for(const id of ids){
    const parent=parents.get(id),child=overrides.get(id);
    if(parent?.enabled===false||child?.enabled===false)continue;
    const name=child?.name??parent?.name??id;
    choices.push({id,name});
    function add(rule:Override,inherited:boolean,exclude:Set<string>){
      function collect(flow:Flow,ref?:Reference){
        if(!Object.hasOwn(domainModes,flow.match)||excluded(exclude,flow))return;
        const key=keyOf(flow),prior=found.get(key);
        if(prior&&!prior.inherited)return;
        found.set(key,{type:flow.match,domain:flow.domain,ruleId:id,ruleName:name,inherited,external:!!ref});
      }
      for(const flow of rule.flows||[])collect(flow);
      for(const ref of rule.refs||[]){
        const skip=exclusionSet(ref.excluded);
        for(const flow of ref.resolved||[])if(!excluded(skip,flow))collect(flow,ref);
      }
    }
    if(parent)add(parent,!!plan,exclusionSet([...(parent.excluded||[]),...(child?.excluded||[])]));
    if(child)add(child,false,exclusionSet(parent?[]:child.excluded));
  }
  return {choices,rows:[...found.values()]};
}

// Inline edits and bulk imports move match conditions only. A child never copies
// its parent's action or complete rule list into a local override.
export function applyDomainEdits(base:BasePlan,plan:Plan|undefined,edits:DomainEdit[]):Override[]{
  const index=domainIndex(base,plan);
  const existing=new Map(index.rows.map(r=>[domainKey(r.type,r.domain),r]));
  const choices=new Set(index.choices.map(x=>x.id));
  const parents=new Map(base.rules.map(r=>[r.id,r]));
  const out:Override[]=structuredClone(plan?plan.rules:base.rules);
  const byId=new Map(out.map(r=>[r.id,r]));
  function ensure(id:string){
    if(!choices.has(id))throw Error("引用规则不存在或已停用");
    let r=byId.get(id);
    if(!r){r={id};out.push(r);byId.set(id,r)}
    return r;
  }
  const removals=new Map<string,Set<string>>(),seen=new Set<string>();
  const additions:{id:string;flow:Flow}[]=[];
  for(const edit of edits){
    const f=editFlow(edit),key=keyOf(f),before=edit.before;
    const oldKey=before&&domainKey(before.type,before.domain);
    if(before&&oldKey){
      const old=existing.get(oldKey);
      if(!old||old.ruleId!==before.ruleId)throw Error("原条目已变化，请刷新后重试");
      if(oldKey===key&&edit.ruleId===before.ruleId)continue;
      const keys=removals.get(before.ruleId)??new Set<string>();
      keys.add(oldKey);removals.set(before.ruleId,keys);
    }
    if(seen.has(key)||existing.has(key)&&oldKey!==key)throw Error("该匹配条件已存在于「"+(existing.get(key)?.ruleName||"本次导入")+"」");
    seen.add(key);
    additions.push({id:edit.ruleId,flow:f});
  }
  for(const [id,keys] of removals){
    const rule=ensure(id),parent=plan&&parents.get(id);
    if(rule.flows)rule.flows=rule.flows.filter(f=>!keys.has(keyOf(f)));
    const mask=(flows:Flow[]|undefined,holder:{excluded?:string[]})=>{
      const removed=(flows||[]).filter(f=>keys.has(keyOf(f))).map(keyOf);
      if(removed.length)holder.excluded=[...new Set([...(holder.excluded||[]),...removed])];
    };
    if(parent){
      mask(parent.flows,rule);
      for(const ref of parent.refs)mask(ref.resolved,rule);
    }
    for(const ref of rule.refs||[])mask(ref.resolved,ref);
  }
  // Moving a condition back to its original owner should undo its typed exclusion,
  // not leave a detached copy of an inherited entry.
  const inheritedKeys=new Map<string,Set<string>>();
  const restore=new Map<string,Set<string>>();
  for(const {id,flow} of additions){
    const rule=ensure(id);
    const parent=plan&&parents.get(id);
    if(parent){
      if(!inheritedKeys.has(id)){
        const excludedByBase=exclusionSet(parent.excluded);
        const keys=new Set(parent.flows.filter(f=>!excluded(excludedByBase,f)).map(keyOf));
        for(const ref of parent.refs){
          const skip=exclusionSet(ref.excluded);
          for(const f of ref.resolved||[])if(!excluded(skip,f)&&!excluded(excludedByBase,f))keys.add(keyOf(f));
        }
        inheritedKeys.set(id,keys);
      }
      if(inheritedKeys.get(id)!.has(keyOf(flow))&&!rule.excluded?.includes(flow.domain)){
        const keys=restore.get(id)??new Set<string>();
        keys.add(keyOf(flow));restore.set(id,keys);
        continue;
      }
    }else{
      const exclusions=exclusionSet(rule.excluded);
      if(excluded(exclusions,flow))throw Error("目标规则排除了此条件，请先在分流规则中恢复");
    }
    (rule.flows??=[]).push(flow);
  }
  if(!plan)return out;
  const touched=new Set([...removals.keys(),...additions.map(x=>x.id)]);
  return out.filter(r=>{
    if(!parents.has(r.id)||!touched.has(r.id))return true;
    const restoreKeys=restore.get(r.id);
    if(restoreKeys&&r.excluded)r.excluded=r.excluded.filter(k=>!restoreKeys.has(k));
    if(!r.flows?.length)delete r.flows;
    if(!r.excluded?.length)delete r.excluded;
    if(!r.refs?.length)delete r.refs;
    return Object.keys(r).some(k=>k!=="id");
  });
}
