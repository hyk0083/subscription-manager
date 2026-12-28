import {DomainView} from "./DomainView";
import {PolicyManager, PolicyDialog, policyChoices} from "./PolicyManager";
import type {ManagedPolicy,PolicyProps} from "./managed-policy";
import { MigrationAssistant } from "./MigrationAssistant";
import { savePlanImport, omitResolved } from "./save-plan-import";
import { useEffect, useState, useMemo, type ReactNode } from "react";
import { Alert, Button, Dropdown, Empty, Input, List, Modal, Select, Spin, Switch, Table, Tabs, Tag, Tooltip, message } from "antd";
import { ApartmentOutlined, AppleFilled, ArrowLeftOutlined, ArrowDownOutlined, ArrowUpOutlined, CheckCircleFilled, CloudOutlined, CopyOutlined, DatabaseOutlined, DeleteOutlined, DesktopOutlined, EyeOutlined, GlobalOutlined, GoogleOutlined, HistoryOutlined, HomeOutlined, LinkOutlined, MobileOutlined, MoreOutlined, PlayCircleFilled, PlusOutlined, ReloadOutlined, RightOutlined, RobotOutlined, SearchOutlined, SendOutlined, SettingOutlined, SwapOutlined, ThunderboltFilled, WarningFilled, YoutubeFilled } from "@ant-design/icons";
import type { Action, BasePlan, ClientCatalog, Link, Override, Plan, Preview, RequestFn, Rule, Workspace } from "./routing-types";
import type { NodeImpact } from "./NodeChanges";
import { RuleEditor } from "./RuleEditor";
import { PlanLinks } from "./PlanLinks";
import "./routing.css";

type Props = {isAdmin:boolean; request:RequestFn; onChanged:()=>void; publishedReview?:number; impacts?:NodeImpact[]; legacy?:ReactNode; renderSettings?:(id:string,done:()=>void,plan:{id:string;userId:string})=>ReactNode};
type HistoryItem={id:string;createdAt:string;count:number};
type Group={id:string; value:Override; base?:Rule; name:string;enabled:boolean;action:Action;state:string;size:number};
type Tab="groups"|"domains"|"policies"|"links"|"settings";
const uid=()=>globalThis.crypto?.randomUUID?.() || "local-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2);
const methods:Record<string,string>={DIRECT:"直接连接", REJECT:"拦截请求",select:"手动选择",fallback:"故障转移","url-test":"自动测速","load-balance":"负载均衡",policy:"指定策略"};
const groupIcons:[RegExp,typeof GoogleOutlined,string][]=[
 [/youtube/i,YoutubeFilled,"red"],[/google|gemini/i,GoogleOutlined,"blue"],[/openai|ai平台|claude/i,RobotOutlined,"mint"],
 [/netflix|disney|net[eE]ase|影音|TV/i,PlayCircleFilled,"pink"],[/telegram/i,SendOutlined,"blue"],[/apple/i,AppleFilled,"dark"],
 [/direct|直连|domestic/i,GlobalOutlined,"mint"],[/代理|proxies/i,CloudOutlined,"purple"],[/流量|兜底/i,SwapOutlined,"purple"],
];
function Tile({name,plan=false,master=false}:{name:string;plan?:boolean;master?:boolean}){
  let [_,Icon,tint]=groupIcons.find(([test])=>test.test(name))||[/./,ThunderboltFilled,"blue"] as const;
  if(master){Icon=ApartmentOutlined;tint="master"}
  else if(plan){
    const phone=/手机|移动|ios|stash|shadowrocket/i.test(name),home=/home|家庭|路由/i.test(name);
    Icon=phone?MobileOutlined:home?HomeOutlined:DesktopOutlined;
    tint=phone?"purple":home?"blue":"mint";
  }
  return <span className={'rp-icon rp-'+tint}><Icon/></span>;
}
function rowsOf(base:BasePlan,plan?:Plan):Group[]{
  const map=new Map(base.rules.map(r=>[r.id,r]));
  const local=new Map(plan?.rules.map(r=>[r.id,r]));
  const ids=[...map.keys(),...[...local.keys()].filter(id=>!map.has(id))];
  const order=plan?.order||[];
  const priorities=new Map(order.map((id,i)=>[id,i]));
  if(order.length)ids.sort((a,b)=>(priorities.get(a)??Infinity)-(priorities.get(b)??Infinity));
  return ids.map(id=>{
    const base=map.get(id), delta=local.get(id), value=plan?(delta||{id}):base!;
    const except=new Set([...(base?.excluded||[]),...(delta?.excluded||[])].map(s=>s.toLowerCase()));
    const refs=[...(base?.refs||[]),...(delta?.refs||[])];
    const active=(f:{domain:string;match:string})=>!except.has(f.domain.toLowerCase())&&!except.has((f.match+"|"+f.domain).toLowerCase());
    const size=(base?.flows||[]).filter(active).length+(delta?.flows||[]).filter(x=>base||active(x)).length+refs.reduce((n,r)=>n+(r.resolved?r.resolved.filter(f=>!r.excluded.includes(f.domain)&&!r.excluded.includes(f.match+"|"+f.domain)&&(base&&delta?.refs?.includes(r)||active(f))).length:Math.max(0,(r.count||0)-r.excluded.length)),0);
    const enabled=delta?.enabled??base?.enabled??true;
    const state=!plan?"基础":!base?"新增":!delta?"继承":!enabled?"已停用":"已修改";
    return {id,value,base:plan?base:undefined,enabled,state,name:delta?.name||base?.name||"未命名",action:delta?.action||base?.action||{type:"DIRECT"},size};
  });
}
function groupStats(g:Group,devices:ClientCatalog[]){
  const a=g.action;
  if(a.type==="DIRECT"||a.type==="REJECT")return {method:methods[a.type],count:"—"};
  if(a.type==="select"&&a.members?.length===1&&!a.airports?.length&&!a.regions?.length&&devices.some(d=>d.nodes.includes(a.members![0]))) return {method:"指定节点",count:1};
  const counts=devices.map(d=>{
    if(a.type==="policy"){
      const members=d.groupInfo?.[a.policy||""]?.members||[];
      return new Set(members.filter(x=>d.nodes.includes(x))).size;
    }
    const pinned=new Set(a.members||[]);
    if(a.airports?.length||a.regions?.length)for(const n of d.nodeInfo||[]){
      if((!a.airports?.length||a.airports.includes(n.airport))&&(!a.regions?.length||a.regions.includes(n.region))&&!a.excludedMembers?.includes(n.name))pinned.add(n.name);
    }
    return pinned.size;
  });
  const type=a.type==="policy"?devices.find(d=>d.groupInfo?.[a.policy||""])?.groupInfo?.[a.policy||""]?.type:a.type;
  const low=Math.min(...counts),high=Math.max(...counts);
  return {method:methods[type||a.type]||type||a.policy,count:!counts.length||high===0?"—":low===high?low:low+"–"+high};
}
const date=(s:string)=>new Date(s).toLocaleString("zh-CN",{hour12:false});
const linkSet=(w:Workspace,plan:Plan|undefined,base?:BasePlan)=> {
  if(!plan&&base){
    const childIds=new Set(w.plans.filter(p=>p.baseId===base.id).map(p=>p.id));
    const scoped=w.devices.filter(d=>childIds.has(d.planId||"")||(base.id===w.bases[0]?.id&&!d.planId));
    return scoped.length?scoped:w.clientTemplates||[];
  }
  if(!plan)return [];
  const assigned=w.devices.filter(d=>d.planId===plan.id);
  return assigned.length?assigned:(w.clientTemplates||[]).filter(t=>t.userId===plan.userId);
};
function rowKeyHandler(f:()=>void){return (e:React.KeyboardEvent)=>{if(e.key==="Enter"&&e.target===e.currentTarget)f()}}

export function RoutingPage({request,isAdmin,onChanged,publishedReview,impacts=[],legacy}:Props){
 const [w,setW]=useState<Workspace>();
 const [selected,setSelected]=useState("");
 const [tab,setTab]=useState<Tab>("groups");
 const [inspected,setInspected]=useState<ManagedPolicy>();
 const [editing,setEditing]=useState<Group>();
 const [query,setQuery]=useState(""),[filter,setFilter]=useState("all");
 const [error,setError]=useState(""),[saving,setSaving]=useState(false);
 const [showNew,setShowNew]=useState(false),[owner,setOwner]=useState<string>(),[newName,setNewName]=useState("");
 const [newBaseId,setNewBaseId]=useState<string>();
 const [showNewBase,setShowNewBase]=useState(false),[newBaseName,setNewBaseName]=useState(""),[copyFrom,setCopyFrom]=useState<string>();
 const [collapsed,setCollapsed]=useState<Set<string>>(new Set());
 const [pendingBaseId,setPendingBaseId]=useState<string>();
 const [importing,setImporting]=useState(false);
 const [history,setHistory]=useState<HistoryItem[]>();
 const [name,setName]=useState(""),[fallback,setFallback]=useState<string|null>(null);
 const [preview,setPreview]=useState<Preview>(),[lookup,setLookup]=useState(""),[loading,setLoading]=useState(false);
 const [showTools,setShowTools]=useState(false);
 const [dirty,setDirty]=useState(false);
 useEffect(()=>{
   const prevent=(e:BeforeUnloadEvent)=>{ if(dirty){e.preventDefault();e.returnValue=true} };
   window.addEventListener("beforeunload",prevent);
   return ()=>window.removeEventListener("beforeunload",prevent)
 },[dirty]);
 const [confirm,holder]=Modal.useModal();
 const plan=w?.plans.find(p=>p.id===selected);
 const selectedBase=w?.bases.find(b=>b.id===selected);
 const base=selectedBase||w?.bases.find(b=>b.id===plan?.baseId)||w?.bases[0];
 const master=Boolean(selectedBase),readOnly=master&&!isAdmin;
 const groups=useMemo(()=>base?rowsOf(base,plan):[],[base,plan]);
 const planImpacts=useMemo(()=>{
   if(plan)return impacts.filter(item=>item.planId===plan.id);
   if(selectedBase&&w){
     const childIds=new Set(w.plans.filter(item=>item.baseId===selectedBase.id).map(item=>item.id));
     return impacts.filter(item=>childIds.has(item.planId));
   }
   return [];
 },[impacts,plan,selectedBase,w]);
 const affectedPolicies=useMemo(()=>new Set(planImpacts.flatMap(item=>[
   ...item.groups.map(group=>group.name),...item.rules.map(rule=>rule.policy),...item.removed,
 ])),[planImpacts]);
 const affectedGroup=(group:Group)=>affectedPolicies.has(group.name)
   || Boolean(group.action.policy&&affectedPolicies.has(group.action.policy))
   || Boolean(group.action.members?.some(member=>affectedPolicies.has(member)));
 const devices=useMemo(()=>w?linkSet(w,plan,selectedBase):[],[w,plan,selectedBase]);
 const assigned=w?.devices.filter(d=>d.planId===plan?.id)||[];
 const clear=()=>{setDirty(false);setQuery("");setFilter("all");setPreview(undefined);setLookup("");setEditing(undefined);window.scrollTo(0,0)};
 const open=(id="",next:Tab="groups")=>{if(dirty&&!window.confirm("放弃当前未保存的修改？"))return;clear();setSelected(id);setTab(next);setError("")};
 const load=async()=>{try{setError("");const next=await request<Workspace>("/routing");setW(next);
   try {
     const stored=JSON.parse(localStorage.getItem(`routing-collapsed:${next.actorId}`)||"[]");
     if(Array.isArray(stored))setCollapsed(new Set(stored.filter(id=>next.bases.some(base=>base.id===id))));
   } catch {setCollapsed(new Set())}}catch(e){setError((e as Error).message)}};
 useEffect(()=>{if(!dirty)void load()},[publishedReview]);
 useEffect(()=>{setName(plan?.name||base?.name||"基础规则");setFallback(plan?plan.fallback??null:base?.fallback??null);setPendingBaseId(plan?.baseId)},[selected,plan,base,tab]);
 const change=async(path:string,method:string,body:object,done:(next:Workspace)=>void)=>{
   if(!w||saving)return;
   setSaving(true);
   try{
     const next=await request<Workspace>("/routing"+path,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify({...body,revision:w.revision},omitResolved)});
     setW(next);setError("");done(next);onChanged()
   }catch(e){const msg=(e as Error).message;message.error(msg);setError(msg)}finally{setSaving(false)}
 };
 if(!w)return error?<Alert type="error" message={error} action={<Button onClick={load}>重试</Button>}/>:<div className="rp-loading"><Spin size="large"/> 正在加载规则…</div>;
 const own=plan?plan.rules:base?.rules||[];
 const save=(rules:Override[],success="已保存修改",extra:object={})=>change("/plans/"+selected,"PUT",{
   rules,name,fallback,order:plan?.order,...extra
 },()=>{clear();message.success(success)});
 function updateGroup(g:Override){
   const replaced=own.filter(item=>item.id!==g.id);
   if(Object.keys(g).some(k=>k!=="id"))replaced.splice(own.some(r=>r.id===g.id)?own.findIndex(r=>r.id===g.id):own.length,0,g);
   return save(replaced);
 }
 const reset=(id:string)=>save(own.filter(r=>r.id!==id),"已恢复基础规则设置");
 const launch=(g?:Group)=>{setError("");setEditing(g??{id:"new",value:{id:uid(),enabled:true},name:"新建分流规则",action:{type:"policy"},size:0,enabled:true,state:"新增"});window.scrollTo(0,0)};
 const toggle=(g:Group,on:boolean)=>{
   const value={...g.value,enabled:on} as Override;
   if(g.base?.enabled===on)delete value.enabled;
   void updateGroup(value);
 };
 const move=(i:number,diff:number)=>{
   const arr=groups.map(g=>g.id);[arr[i],arr[i+diff]]=[arr[i+diff],arr[i]];
   if(master)void save(arr.map(id=>base!.rules.find(r=>r.id===id)!),"已调整分流规则顺序");
   else void save(own,"已调整分流规则顺序",{order:arr});
 };
 const remove=(g:Group)=>confirm.confirm({title:"删除分流规则「"+g.name+"」？",content:master?"此操作将影响继承它的子规则。":"仅移除当前规则下的分流规则。",okText:"删除",cancelText:"取消",okButtonProps:{danger:true},onOk:()=>save(own.filter(x=>x.id!==g.id),"已删除分流规则")});
 const showHistory=async()=>{try{setHistory(await request<HistoryItem[]>("/routing/history?planId="+encodeURIComponent(selected)))}catch(e){message.error((e as Error).message)}};
 const create=()=>{if(!newName.trim())return message.error("请填写规则名称");
   if(!owner)return message.error("请选择所属用户");
   if(!newBaseId)return message.error("请选择继承的基础规则");
   void change("/plans","POST",{name:newName.trim(),userId:owner,baseId:newBaseId},next=>{
     const created=next.plans.find(p=>!w.plans.some(s=>s.id===p.id));
     setShowNew(false);persistCollapsed(new Set([...collapsed].filter(id=>id!==newBaseId)));open(created?.id);message.success("已创建，分流规则默认继承所选基础规则");
   })};
 const createBase=()=>{if(!newBaseName.trim())return message.error("请填写基础规则名称");
   void change("/bases","POST",{name:newBaseName.trim(),...(copyFrom?{copyFrom}:{})},next=>{
     const created=next.bases.find(item=>!w.bases.some(previous=>previous.id===item.id));
     setShowNewBase(false);open(created?.id);message.success(copyFrom?"已复制基础规则":"已创建空白基础规则");
   })};
 const removePlan=(child:Plan,links:Link[])=>confirm.confirm({
   title:`删除子规则「${child.name}」？`,
   content:<>
     <p>所属用户 · {child.username}</p>
     {links.length>0 && <>
       <p>将同时永久删除 {links.length} 条订阅链接和 {links.reduce((n,d)=>n+(d.usage?.total||0),0)} 条下载记录。</p>
       <ul>{links.map(link=><li key={link.id}>{link.name}{link.enabled?"":"（已停用）"}</li>)}</ul>
       <p>旧链接将立即失效，设备已下载的配置仍会保留。</p><p>各客户端的独立基础模板会保留，可以用于其他子规则。</p>
     </>}
     <p>此操作无法撤销。基础规则和其他子规则不受影响。</p>
   </>,
   okText:links.length?"删除规则及关联数据":"删除子规则",cancelText:"取消",okButtonProps:{danger:true},
   onOk:()=>change(`/plans/${child.id}`,"DELETE",{deleteLinks:links.length>0},()=>{
     message.success("已删除子规则「"+child.name+"」");
   }),
 });
 const removeBase=(target:BasePlan)=>confirm.confirm({title:`删除基础规则「${target.name}」？`,content:"只允许删除没有子规则的非默认基础规则。",okText:"删除",okButtonProps:{danger:true},onOk:()=>change(`/bases/${target.id}`,"DELETE",{},next=>{open();message.success("已删除基础规则")})});
 const q=query.trim().toLowerCase();
 const impactedPlanIds=new Set(impacts.map(item=>item.planId).filter(Boolean));
 const matchingBases=w.bases.flatMap(item=>{
   const allChildren=w.plans.filter(plan=>plan.baseId===item.id);
   const children=filter==="affected"?allChildren.filter(plan=>impactedPlanIds.has(plan.id)):allChildren;
   const baseHit=item.name.toLowerCase().includes(q);
   const matchingChildren=children.filter(plan=>[plan.username,plan.name].some(value=>value.toLowerCase().includes(q)));
   if(q&&!baseHit&&!matchingChildren.length)return [];
   if(filter==="base"&&!baseHit&&q)return [];
   if((filter==="child"||filter==="affected")&&!children.length)return [];
   return [{base:item,children:q&&!baseHit?matchingChildren:children}];
 });
 const matchingCount=matchingBases.reduce((count,item)=>count+1+(filter==="base"?0:item.children.length),0);
 const persistCollapsed=(next:Set<string>)=>{
   setCollapsed(next);
   try {localStorage.setItem(`routing-collapsed:${w.actorId}`,JSON.stringify([...next]))} catch { /* Session-only when storage is unavailable. */ }
 };
 const toggleBase=(id:string)=>{const next=new Set(collapsed);if(next.has(id))next.delete(id);else next.add(id);persistCollapsed(next)};
 const expandable=matchingBases.filter(x=>x.children.length).map(x=>x.base.id);
 const allExpanded=expandable.every(id=>!collapsed.has(id));
 const newChild=(baseId:string)=>{
   setOwner(isAdmin?(w.users.length===1?w.users[0].id:undefined):w.actorId);
   setNewBaseId(baseId);setNewName("");setShowNew(true);
 };
 const title=plan?.name||base?.name||"基础规则";
 const mutatePolicy=async(group:ManagedPolicy,method:"PUT"|"DELETE")=>{
   const next=await request<Workspace>("/routing/policies",{method,headers:{"Content-Type":"application/json"},body:JSON.stringify({group,revision:w.revision})});
   setW(next);setError("");onChanged();
 };
 const policyProps:PolicyProps={
   workspace:w,devices,plan,isAdmin,
   refresh:async()=>{
     const next=await request<Workspace>("/routing");
     const before=plan||selectedBase;
     const after=[...next.bases,...next.plans].find(p=>p.id===selected);
     if(editing&&JSON.stringify(before?.rules)!==JSON.stringify(after?.rules))throw new Error("规则内容已在其他页面修改，请退出编辑后刷新");
     setW(next);message.success("已刷新策略组及可选节点");
   },
   savePolicy:g=>mutatePolicy(g,"PUT"),removePolicy:g=>mutatePolicy(g,"DELETE")
 };
 const availableGroups=policyChoices(policyProps);
 const policies=[...new Set(["DIRECT","REJECT",...availableGroups.map(g=>g.name),...(devices[0]?.policies||[]).filter(n=>devices.every(d=>d.policies.includes(n)))])];
 const previewLink=async(id:string)=>{
   setLoading(true);try{setPreview(await request<Preview>("/routing/preview/"+id))}catch(e){message.error((e as Error).message)}finally{setLoading(false)}
 };
 const matches=(g:Group)=>(filter==="all"||filter===g.state||(filter==="affected"&&affectedGroup(g)))&&(!q||g.name.toLowerCase().includes(q)||[...(g.base?.flows||[]),...(g.value.flows||[])].some(f=>f.domain.toLowerCase().includes(q)));
 const back=()=>{if(editing){if(dirty&&!window.confirm("放弃当前未保存的修改？"))return;setDirty(false);setEditing(undefined);setError("");window.scrollTo(0,0)}else open()};
 return <div className="rule-ui">
   {holder}
   <div className="rp-crumb"><button onClick={()=>open()}>规则管理</button>{selected&&<><RightOutlined/><button onClick={()=>open(selected)}>{title}</button></>}{editing&&<><RightOutlined/><strong>{editing.name}</strong></>}</div>
   <div className="rp-heading">
     <div className="rp-title">{selected&&<Button icon={<ArrowLeftOutlined/>} aria-label="返回上一级" onClick={back}/>}
       <div><h1>{editing?.name||(!selected?"规则管理":title)}</h1>
       <p>{!selected?"按基础规则分组。点击箭头展开子规则，点击名称维护规则，也可按域名查看。":editing?title+" · "+(editing.base?"继承自 "+base?.name+" / "+editing.base.name:master?"基础规则":"自定义分流规则"):master?"当前基础规则及其子规则的公共设置":plan?.username+" · 继承自 "+base?.name+" · "+groups.length+" 条分流规则"}</p></div>
     </div>
     <SpaceBox>
       {!selected&&<>{isAdmin&&<Button icon={<PlusOutlined/>} onClick={()=>{setNewBaseName("");setCopyFrom(undefined);setShowNewBase(true)}}>新建基础规则</Button>}<Button type="primary" icon={<PlusOutlined/>} onClick={()=>newChild(w.bases[0].id)}>新建子规则</Button></>}
       {selected&&!editing&&tab==="groups"&&<Button icon={<ReloadOutlined/>} onClick={()=>void policyProps.refresh().catch(e=>message.error(e.message))}>刷新策略组</Button>}
       {plan&&!editing&&(tab==="groups"||tab==="domains"||tab==="links")&&<Button disabled={dirty} onClick={()=>setImporting(true)}>导入域名</Button>}
       {selected&&!editing&&tab==="groups"&&!readOnly&&<Button type="primary" icon={<PlusOutlined/>} onClick={()=>launch()}>新建分流规则</Button>}
       {editing?.base&&editing.state!=="继承"&&<Button icon={<ReloadOutlined/>} onClick={()=>{if(window.confirm("恢复这个分流规则的基础规则设置，放弃本组的个人修改？"))void reset(editing.id)}} disabled={saving}>恢复继承</Button>}
     </SpaceBox>
   </div>
   {error&&<Alert type="error" message={error} showIcon className="rp-alert" closable onClose={()=>setError("")}/>}
   {!selected?<section className="rp-panel">
    <div className="rp-tools"><h2>规则列表 <span>{matchingCount} 套</span></h2>
      <SpaceBox>
        {!q && filter!=="base" && expandable.length>0 &&
          <Button size="small" type="link" onClick={()=>persistCollapsed(allExpanded?new Set(expandable):new Set())}>
            {allExpanded?"全部折叠":"全部展开"}
          </Button>}
        <Input prefix={<SearchOutlined/>} placeholder="搜索基础规则、子规则或用户" allowClear value={query} onChange={e=>setQuery(e.target.value)}/>
        <Select aria-label="筛选规则" value={filter} onChange={setFilter} options={[{value:"all",label:"全部规则"},{value:"affected",label:`受节点变化影响（${impactedPlanIds.size}）`},{value:"base",label:"仅基础规则"},{value:"child",label:"含子规则"}]}/>
      </SpaceBox>
    </div>
    <div className="rp-scroll"><table className="rp-table rp-plans"><thead><tr><th>规则名称</th><th>所属用户</th><th>继承自</th><th>分流规则</th><th>订阅链接</th><th>操作</th></tr></thead>
    <tbody>{matchingBases.flatMap(({base:baseRow,children})=>{
      const expanded=Boolean(q)||!collapsed.has(baseRow.id),childRows=expanded&&filter!=="base"?children:[];
      const baseChildren=w.plans.filter(item=>item.baseId===baseRow.id);
      const baseLinks=w.devices.filter(device=>baseChildren.some(child=>child.id===device.planId));
      const baseImpact=impacts.filter(item=>baseChildren.some(child=>child.id===item.planId));
      const canCollapse=filter!=="base" && !q && baseChildren.length>0;
      const rows=[<tr key={baseRow.id} className="rp-primary" onClick={()=>open(baseRow.id)} tabIndex={0} onKeyDown={rowKeyHandler(()=>open(baseRow.id))}>
       <td><div className="rp-entry">
         {canCollapse ? <Button type="text" className="rp-chevron"
           icon={<RightOutlined rotate={expanded?90:0}/>} aria-expanded={expanded}
           aria-label={(expanded?"折叠":"展开")+baseRow.name}
           onClick={event=>{event.stopPropagation();toggleBase(baseRow.id)}}/>
           :<span className="rp-arrow-space" />}
         <Tile master name={baseRow.name}/><div>
           <button>{baseRow.name}</button>{baseImpact.length>0&&<Tooltip title={`${baseImpact.length} 个客户端受到节点变化影响`}><WarningFilled className="rp-impact-icon" aria-label="包含受节点变化影响的子规则"/></Tooltip>}
           <Tag color="blue">{baseRow.id==="master"?"默认":"基础"}</Tag>
           <small>{baseChildren.length} 条子规则</small>
         </div>
       </div></td>
       <td><span className="rp-owner">管</span>管理员</td><td>—</td><td>{baseRow.rules.length} 个</td><td>{baseLinks.length} 条</td>
       <td onClick={e=>e.stopPropagation()}><SpaceBox>
         <Button type="link" className="rp-child-new" onClick={()=>newChild(baseRow.id)}>新建子规则</Button>
         <Dropdown trigger={["click"]} menu={{items:[
           {key:"open",label:isAdmin?"管理基础规则":"查看基础规则"},
           ...(isAdmin?[{key:"copy",label:"复制为新基础规则"}]:[]),
           ...(isAdmin&&baseRow.id!=="master"?[{key:"delete",label:baseChildren.length?"移出子规则后可删除":"删除基础规则",danger:true,disabled:!!baseChildren.length}]:[])
         ],onClick:({key})=>{
           if(key==="open")open(baseRow.id);
           if(key==="copy"){setNewBaseName("");setCopyFrom(baseRow.id);setShowNewBase(true)}
           if(key==="delete")void removeBase(baseRow);
         }}}><Button type="text" aria-label={baseRow.name+" 更多操作"} icon={<MoreOutlined/>}/></Dropdown>
       </SpaceBox></td></tr>];
      return rows.concat(childRows.map((child,i)=>{const links=w.devices.filter(device=>device.planId===child.id),childImpact=impacts.filter(item=>item.planId===child.id);return <tr key={child.id} className={(i===childRows.length-1?"rp-end ":"")+(childImpact.length?"rp-affected":"")} onClick={()=>open(child.id)} tabIndex={0} onKeyDown={rowKeyHandler(()=>open(child.id))}>
       <td><div className="rp-entry rp-indent"><Tile plan name={child.name}/><div><button>{child.name}</button>{childImpact.length>0&&<Tooltip title={`${childImpact.length} 个客户端受到节点变化影响`}><WarningFilled className="rp-impact-icon" aria-label="受到节点变化影响"/></Tooltip>}<small>{child.rules.length} 条自定义分流规则</small></div></div></td>
       <td><span className="rp-owner">{child.username.slice(0,1).toUpperCase()}</span>{child.username}</td><td>{baseRow.name}</td><td>{rowsOf(baseRow,child).length} 个</td>
       <td><button className="rp-link" onClick={event=>{event.stopPropagation();open(child.id,"links")}}><LinkOutlined/> {links.length} 条</button></td>
       <td onClick={event=>event.stopPropagation()}><SpaceBox>
         <button className="rp-link" onClick={()=>open(child.id,"links")}>订阅链接</button>
         {(isAdmin||child.userId===w.actorId)&&<Dropdown trigger={["click"]} menu={{items:[
           {key:"delete",label:"删除子规则",icon:<DeleteOutlined/>,danger:true},
         ],onClick:()=>void removePlan(child,links)}}>
           <Button type="text" disabled={saving} aria-label={child.name+" 更多操作"} icon={<MoreOutlined/>}/>
         </Dropdown>}
       </SpaceBox></td></tr>}));
    })}</tbody></table></div>{!matchingBases.length&&<Empty description="没有找到匹配的规则"/>}<div className="rp-caption">{w.bases.length} 套基础规则 · {w.plans.length} 条子规则</div>
   </section>:editing?
   <RuleEditor policyProps={policyProps} key={editing.id} open isMaster={master} readOnly={readOnly} busy={saving} value={editing.value} base={editing.base}
     peers={own.filter(r=>r.id!==editing.id).map(r=>({...r,name:r.name||base?.rules.find(c=>c.id===r.id)?.name}))} workspace={{...w,common:base?.rules||[],fallback:base?.fallback??null}} devices={devices} request={request} onDirty={setDirty} onClose={back} onSave={rule=>void updateGroup(rule)} />
   :<>
    <Tabs activeKey={tab} onChange={k=>{if(dirty&&!window.confirm("放弃当前行的修改？"))return;clear();setTab(k as Tab)}} items={[{key:"groups",label:"分流规则"},{key:"domains",label:"域名视图"},{key:"policies",label:"策略组"},...(!master?[{key:"links",label:"订阅链接"}]:[]),{key:"settings",label:"基础设置"}]}/>
    {tab==="domains"&&base&&<DomainView key={selected} base={base} plan={plan} impacts={planImpacts} readOnly={readOnly} onDirty={setDirty}
      save={async rules=>{
        if(readOnly)throw new Error("基础规则只读");
        const target=plan??base;
        const next=await savePlanImport(request,w,target,rules,"");
        setW(next);setError("");onChanged();
      }}/>}
    {tab==="policies"&&<PolicyManager {...policyProps} affected={affectedPolicies}/>}
    {tab==="groups"&&<>
     {readOnly&&<Alert className="rp-alert" showIcon type="info" message="基础规则只读。请在自己的子规则中修改继承的分流规则。"/>}
     <section className="rp-panel">
       <div className="rp-tools"><h2>分流规则 <span>{groups.length}</span></h2><SpaceBox><Input value={query} allowClear prefix={<SearchOutlined/>} onChange={e=>setQuery(e.target.value)} placeholder="搜索规则或匹配内容"/>
       <Select aria-label="规则状态" value={filter} onChange={setFilter} options={[
         {value:"all",label:"全部状态"},...(planImpacts.length?[{value:"affected",label:`受节点变化影响（${groups.filter(affectedGroup).length}）`}]:[]),
         ...(!master?["继承","已修改","新增","已停用"].map(value=>({value,label:value})):[]),
       ]}/></SpaceBox></div>
       <div className="rp-scroll"><table className="rp-table"><thead><tr>{["规则名称","处理方式","匹配条目","目标策略","状态","启用","操作"].map(n=><th key={n}>{n}</th>)}</tr></thead>
       <tbody>{groups.filter(matches).map(g=>{
        const s=groupStats(g,devices),i=groups.indexOf(g);
        const target=g.action.type==="policy"?availableGroups.find(t=>t.name===g.action.policy):undefined;
        const fixed=s.method==="指定节点"?g.action.members?.[0]:g.action.type==="policy"&&!target?g.action.policy:undefined;
        const impacted=affectedGroup(g);
        return <tr key={g.id} className={impacted?"rp-affected":""} onClick={()=>launch(g)} tabIndex={0} onKeyDown={e=>{if(e.target===e.currentTarget)rowKeyHandler(()=>launch(g))(e)}}>
        <td><div className="rp-entry"><Tile name={g.name}/><button>{g.name}</button>{impacted&&<Tooltip title="引用的策略组或节点发生变化，请确认"><WarningFilled className="rp-impact-icon" aria-label="受到节点变化影响"/></Tooltip>}</div></td><td>{target?"指定策略组":fixed?"指定节点":s.method}</td><td>{g.size}</td><td>{target?<Button className="rp-target" size="small" type="text" onClick={e=>{e.stopPropagation();setInspected(target)}}>
          <Tag color={target.ownerId?"purple":"blue"}>{target.ownerId?(target.ownerId===w.actorId?"我的组":"个人组"):"公共组"}</Tag>{target.name}
          {target.ownerId===w.actorId||(!target.ownerId&&isAdmin)?<SettingOutlined/>:<EyeOutlined/>}
        </Button>:fixed||(["DIRECT","REJECT"].includes(g.action.type)?g.action.type:"规则内策略 · "+s.count+" 个节点")}</td>
        <td><Tag color={g.state==="已修改"?"blue":g.state==="新增"?"green":undefined}>{g.state}</Tag></td>
        <td onClick={e=>e.stopPropagation()}><Switch size="small" aria-label={g.name+" 启用"} checked={g.enabled} disabled={readOnly||saving} onChange={v=>toggle(g,v)}/></td>
        <td onClick={e=>e.stopPropagation()}><SpaceBox><Button type="link" onClick={()=>launch(g)}>{readOnly?"查看":"编辑"}</Button>{!readOnly&&<Dropdown trigger={["click"]} menu={{onClick:({key})=>{
          if(key==="up")move(i,-1);if(key==="down")move(i,1);if(key==="restore")void reset(g.id);if(key==="delete")void remove(g);
        },items:[{key:"up",label:"上移",disabled:i===0||!!query||filter!=="all"},{key:"down",label:"下移",disabled:i===groups.length-1||!!query||filter!=="all"},g.base?{key:"restore",label:"恢复继承",disabled:g.state==="继承"}:{key:"delete",label:"删除分流规则",danger:true}]}}><Button type="text" aria-label={g.name+" 更多操作"} icon={<MoreOutlined/>}/></Dropdown>}</SpaceBox></td></tr>
       })}</tbody></table></div>
       {!groups.some(matches)&&<Empty description="没有匹配的分流规则"/>}
       <div className="rp-caption">默认兜底 · {plan?.fallback||base?.fallback||devices[0]?.fallback||"沿用客户端设置"}　<button className="rp-link" onClick={()=>setTab("settings")}>基础设置</button></div>
     </section>
    </>}
    {tab==="links"&&plan&&<PlanLinks key={plan.id} workspace={w} plan={plan} request={request} isAdmin={isAdmin} onUpdate={next=>{setW(next);onChanged()}}/>}
    {tab==="settings"&&<section className="rp-panel rp-settings">
      <h2>基础设置</h2>
      <label>规则名称<Input maxLength={80} disabled={readOnly} value={name} onChange={e=>setName(e.target.value)}/></label>
      {!master&&<label>继承自<Select disabled={readOnly} value={pendingBaseId} onChange={setPendingBaseId} options={w.bases.map(item=>({value:item.id,label:item.name}))}/></label>}
      <label>默认兜底策略<Select allowClear disabled={readOnly} placeholder="沿用原有设置" value={fallback||undefined} onChange={v=>setFallback(v??null)} options={policies.map(n=>({value:n,label:n}))}/></label>
      <p>未命中的请求会继续匹配客户端原始规则，最后才使用兜底策略。</p>
      <SpaceBox>{!readOnly&&<Button type="primary" loading={saving} onClick={()=>{
        const changed=Boolean(plan&&pendingBaseId&&pendingBaseId!==plan.baseId);
        if(changed&&!window.confirm("更换基础规则会改变所有继承内容；若当前覆盖项在新基础中不存在，保存会被拒绝。确定继续吗？"))return;
        void save(own,"基础设置已更新",{name,fallback,...(changed?{baseId:pendingBaseId}:{})});
      }}>保存设置</Button>}
      {!readOnly&&<Button icon={<HistoryOutlined/>} onClick={showHistory}>版本记录</Button>}
      {master&&isAdmin&&<Button icon={<DatabaseOutlined/>} onClick={()=>setShowTools(true)}>外部规则库与兼容工具</Button>}
      </SpaceBox>
      {!master&&<><h2>最终规则预览</h2><SpaceBox>{assigned.map(d=><Button key={d.id} loading={loading} onClick={()=>previewLink(d.id)}>{d.name}</Button>)}</SpaceBox>
      {preview&&<><Input.Search placeholder="搜索域名或策略" value={lookup} onChange={e=>setLookup(e.target.value)}/><Table size="small" rowKey={(_,i)=>String(i)} pagination={{pageSize:15}} dataSource={preview.rows.filter(r=>(r.domain+' '+r.policy).toLowerCase().includes(lookup.toLowerCase()))} columns={[{title:"条件",render:(_,r)=>r.match+" · "+r.domain},{title:"策略",dataIndex:"policy"},{title:"来源",dataIndex:"origin"}]}/></>}</>}
    </section>}
   </>}
   {inspected&&<PolicyDialog {...policyProps} group={inspected} onClose={()=>setInspected(undefined)}/>}
   {importing&&plan&&<MigrationAssistant key={plan.id} workspace={w} plan={plan} client={null}
     close={()=>setImporting(false)} generate={async()=>{}}
     save={async rules=>{const next=await savePlanImport(request,w,plan,rules,"");setW(next);setError("");onChanged()}}/>}
   <Modal title="新建规则" open={showNew} okText="创建规则" cancelText="取消" confirmLoading={saving} onOk={create} onCancel={()=>setShowNew(false)}>
     <div className="rp-settings"><label>规则名称<Input placeholder="例如 手机端" maxLength={80} value={newName} onChange={e=>setNewName(e.target.value)}/></label>
     <label>继承自<Select value={newBaseId} onChange={setNewBaseId} options={w.bases.map(item=>({value:item.id,label:item.name}))}/></label>
     <label>所属用户<Select disabled={!isAdmin} placeholder="选择所属用户" value={owner} onChange={setOwner} options={w.users.map(u=>({label:u.username,value:u.id}))}/></label>
     <p>新规则继承所选基础规则。创建后可在「订阅链接」中生成各端地址。</p></div>
   </Modal>
   <Modal title="新建基础规则" open={showNewBase} okText="创建基础规则" cancelText="取消" confirmLoading={saving} onOk={createBase} onCancel={()=>setShowNewBase(false)}>
     <div className="rp-settings"><label>基础规则名称<Input placeholder="例如 家庭基础规则" maxLength={80} value={newBaseName} onChange={event=>setNewBaseName(event.target.value)}/></label>
     <label>初始内容<Select allowClear placeholder="空白基础规则" value={copyFrom} onChange={setCopyFrom} options={w.bases.map(item=>({value:item.id,label:"复制 · "+item.name}))}/></label>
     <p>可以从空白开始，也可以复制现有基础规则后独立维护。</p></div>
   </Modal>
   <Modal title="规则版本" open={!!history} footer={null} onCancel={()=>setHistory(undefined)}><List dataSource={history||[]} renderItem={v=><List.Item actions={[<Button key="restore" onClick={()=>void change("/restore","POST",{id:v.id,planId:selected},()=>{setHistory(undefined);message.success("已恢复")})}>恢复</Button>]}>{date(v.createdAt)} · {v.count} 条分流规则</List.Item>}/></Modal>
   <Modal title="外部规则库与兼容工具" open={showTools} onCancel={()=>setShowTools(false)} footer={null} width="90%" destroyOnHidden>{showTools&&legacy}</Modal>
 </div>
}
function SpaceBox({children}:{children:ReactNode}){return <div className="rp-actions">{children}</div>}
