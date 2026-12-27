import { useEffect, useState, useMemo, type ReactNode } from "react";
import { Alert, Button, Dropdown, Empty, Input, List, Modal, Select, Spin, Switch, Table, Tabs, Tag, Tooltip, message } from "antd";
import { ApartmentOutlined, AppleFilled, ArrowLeftOutlined, ArrowDownOutlined, ArrowUpOutlined, CheckCircleFilled, CloudOutlined, CopyOutlined, DatabaseOutlined, DeleteOutlined, DesktopOutlined, EyeOutlined, GlobalOutlined, GoogleOutlined, HistoryOutlined, HomeOutlined, LinkOutlined, MobileOutlined, MoreOutlined, PlayCircleFilled, PlusOutlined, ReloadOutlined, RightOutlined, RobotOutlined, SearchOutlined, SendOutlined, SettingOutlined, SwapOutlined, ThunderboltFilled, YoutubeFilled } from "@ant-design/icons";
import type { Action, Link, Override, Plan, Preview, RequestFn, Rule, Workspace } from "./routing-types";
import { RuleEditor } from "./RuleEditor";
import { PlanLinks } from "./PlanLinks";
import "./routing.css";

type Props = {isAdmin:boolean; request:RequestFn; onChanged:()=>void; legacy?:ReactNode; renderSettings?:(id:string,done:()=>void)=>ReactNode};
type HistoryItem={id:string;createdAt:string;count:number};
type Group={id:string; value:Override; base?:Rule; name:string;enabled:boolean;action:Action;state:string;size:number};
type Tab="groups"|"links"|"settings";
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
function rowsOf(w:Workspace,plan?:Plan):Group[]{
  const map=new Map(w.common.map(r=>[r.id,r]));
  const local=new Map(plan?.rules.map(r=>[r.id,r]));
  const ids=[...map.keys(),...[...local.keys()].filter(id=>!map.has(id))];
  const order=plan?.order||[];
  const priorities=new Map(order.map((id,i)=>[id,i]));
  if(order.length)ids.sort((a,b)=>(priorities.get(a)??Infinity)-(priorities.get(b)??Infinity));
  return ids.map(id=>{
    const base=map.get(id), delta=local.get(id), value=plan?(delta||{id}):base!;
    const except=new Set([...(base?.excluded||[]),...(delta?.excluded||[])].map(s=>s.toLowerCase()));
    const flows=[...(base?.flows||[]),...(delta?.flows||[])];
    const refs=[...(base?.refs||[]),...(delta?.refs||[])];
    const size=flows.filter(x=>!except.has(x.domain.toLowerCase())).length+refs.reduce((n,r)=>n+Math.max(0,(r.count||0)-r.excluded.length),0);
    const enabled=delta?.enabled??base?.enabled??true;
    const state=!plan?"总规则":!base?"新增":!delta?"继承":!enabled?"已停用":"已修改";
    return {id,value,base:plan?base:undefined,enabled,state,name:delta?.name||base?.name||"未命名",action:delta?.action||base?.action||{type:"DIRECT"},size};
  });
}
function groupStats(g:Group,devices:Link[]){
  const a=g.action;
  if(a.type==="DIRECT"||a.type==="REJECT")return {method:methods[a.type],count:"—"};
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
const linkSet=(w:Workspace,plan:Plan|undefined)=> {
  if(!plan)return w.devices;
  const assigned=w.devices.filter(d=>d.planId===plan.id);
  return assigned.length?assigned:w.devices.filter(d=>d.username===plan.username&&d.enabled);
};
function rowKeyHandler(f:()=>void){return (e:React.KeyboardEvent)=>{if(e.key==="Enter"&&e.target===e.currentTarget)f()}}

export function RoutingPage({request,isAdmin,onChanged,renderSettings,legacy}:Props){
 const [w,setW]=useState<Workspace>();
 const [selected,setSelected]=useState("");
 const [tab,setTab]=useState<Tab>("groups");
 const [editing,setEditing]=useState<Group>();
 const [query,setQuery]=useState(""),[filter,setFilter]=useState("all");
 const [error,setError]=useState(""),[saving,setSaving]=useState(false);
 const [showNew,setShowNew]=useState(false),[owner,setOwner]=useState<string>(),[newName,setNewName]=useState("");
 const [settingsId,setSettingsId]=useState<string>();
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
 const plan=w?.plans.find(p=>p.id===selected),master=selected==="master",readOnly=master&&!isAdmin;
 const groups=useMemo(()=>w?rowsOf(w,plan):[],[w,plan]);
 const devices=useMemo(()=>w?linkSet(w,plan):[],[w,plan]);
 const assigned=w?.devices.filter(d=>d.planId===plan?.id)||[];
 const clear=()=>{setDirty(false);setQuery("");setFilter("all");setPreview(undefined);setLookup("");setEditing(undefined);window.scrollTo(0,0)};
 const open=(id="",next:Tab="groups")=>{if(dirty&&!window.confirm("放弃当前未保存的修改？"))return;clear();setSelected(id);setTab(next);setError("")};
 const load=async()=>{try{setError("");setW(await request<Workspace>("/routing"))}catch(e){setError((e as Error).message)}};
 useEffect(()=>{void load()},[]);
 useEffect(()=>{setName(plan?.name||"总规则");setFallback(plan?plan.fallback??null:w?.fallback??null)},[selected,plan,w,tab]);
 const change=async(path:string,method:string,body:object,done:(next:Workspace)=>void)=>{
   if(!w||saving)return;
   setSaving(true);
   try{
     const next=await request<Workspace>("/routing"+path,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify({...body,revision:w.revision})});
     setW(next);setError("");done(next);onChanged()
   }catch(e){const msg=(e as Error).message;message.error(msg);setError(msg)}finally{setSaving(false)}
 };
 if(!w)return error?<Alert type="error" message={error} action={<Button onClick={load}>重试</Button>}/>:<div className="rp-loading"><Spin size="large"/> 正在加载规则…</div>;
 const own=plan?plan.rules:w.common;
 const save=(rules:Override[],success="已保存修改",extra:object={})=>change(master?"/common":"/plans/"+selected,"PUT",{
   rules,name:plan?.name,fallback:plan?plan.fallback??null:w.fallback,order:plan?.order,...extra
 },()=>{clear();message.success(success)});
 function updateGroup(g:Override){
   const replaced=own.filter(item=>item.id!==g.id);
   if(Object.keys(g).some(k=>k!=="id"))replaced.splice(own.some(r=>r.id===g.id)?own.findIndex(r=>r.id===g.id):own.length,0,g);
   return save(replaced);
 }
 const reset=(id:string)=>save(own.filter(r=>r.id!==id),"已恢复总规则设置");
 const launch=(g?:Group)=>{setError("");setEditing(g??{id:"new",value:{id:uid(),enabled:true},name:"新建节点组",action:{type:"select"},size:0,enabled:true,state:"新增"});window.scrollTo(0,0)};
 const toggle=(g:Group,on:boolean)=>{
   const value={...g.value,enabled:on} as Override;
   if(g.base?.enabled===on)delete value.enabled;
   void updateGroup(value);
 };
 const move=(i:number,diff:number)=>{
   const arr=groups.map(g=>g.id);[arr[i],arr[i+diff]]=[arr[i+diff],arr[i]];
   if(master)void save(arr.map(id=>w.common.find(r=>r.id===id)!),"已调整节点组顺序");
   else void save(own,"已调整节点组顺序",{order:arr});
 };
 const remove=(g:Group)=>confirm.confirm({title:"删除节点组「"+g.name+"」？",content:master?"此操作将影响继承它的子规则。":"仅移除当前规则下的节点组。",okText:"删除",cancelText:"取消",okButtonProps:{danger:true},onOk:()=>save(own.filter(x=>x.id!==g.id),"已删除节点组")});
 const showHistory=async()=>{try{setHistory(await request<HistoryItem[]>("/routing/history"+(plan?"?planId="+encodeURIComponent(plan.id):"")))}catch(e){message.error((e as Error).message)}};
 const create=()=>{if(!newName.trim())return message.error("请填写规则名称");
   if(!owner)return message.error("请选择所属用户");
   void change("/plans","POST",{name:newName.trim(),userId:owner},next=>{
     const created=next.plans.find(p=>!w.plans.some(s=>s.id===p.id));
     setShowNew(false);open(created?.id);message.success("已创建，节点组默认继承总规则");
   })};
 const q=query.trim().toLowerCase();
 const list=[{id:"master",name:"总规则",username:"管理员"},...w.plans].filter(item=>(filter==="all"||(filter==="master")===(item.id==="master"))&&[item.username,item.name].some(s=>s.toLowerCase().includes(q)));
 const title=plan?.name||"总规则";
 const policies=[...new Set(["DIRECT","REJECT",...(devices[0]?.policies||[]).filter(n=>devices.every(d=>d.policies.includes(n)))])];
 const previewLink=async(id:string)=>{
   setLoading(true);try{setPreview(await request<Preview>("/routing/preview/"+id))}catch(e){message.error((e as Error).message)}finally{setLoading(false)}
 };
 const matches=(g:Group)=>(filter==="all"||filter===g.state)&&(!q||g.name.toLowerCase().includes(q)||[...(g.base?.flows||[]),...(g.value.flows||[])].some(f=>f.domain.toLowerCase().includes(q)));
 const back=()=>{if(editing){if(dirty&&!window.confirm("放弃当前未保存的修改？"))return;setDirty(false);setEditing(undefined);setError("");window.scrollTo(0,0)}else open()};
 return <div className="rule-ui">
   {holder}
   <div className="rp-crumb"><button onClick={()=>open()}>规则管理</button>{selected&&<><RightOutlined/><button onClick={()=>open(selected)}>{title}</button></>}{editing&&<><RightOutlined/><strong>{editing.name}</strong></>}</div>
   <div className="rp-heading">
     <div className="rp-title">{selected&&<Button icon={<ArrowLeftOutlined/>} aria-label="返回上一级" onClick={back}/>}
       <div><h1>{editing?.name||(!selected?"规则管理":title)}</h1>
       <p>{!selected?"选择一套规则维护节点组，或查看对应客户端的订阅链接。":editing?title+" · "+(editing.base?"继承自总规则 / "+editing.base.name:master?"总规则":"自定义节点组"):master?"所有子规则的基础设置":plan?.username+" · 继承自总规则 · "+groups.length+" 个节点组"}</p></div>
     </div>
     <SpaceBox>
       {!selected&&<Button type="primary" icon={<PlusOutlined/>} onClick={()=>{setOwner(w.users.length===1?w.users[0].id:undefined);setNewName("");setShowNew(true)}}>新建规则</Button>}
       {selected&&!editing&&tab==="groups"&&!readOnly&&<Button type="primary" icon={<PlusOutlined/>} onClick={()=>launch()}>新建节点组</Button>}
       {editing?.base&&editing.state!=="继承"&&<Button icon={<ReloadOutlined/>} onClick={()=>{if(window.confirm("恢复这个节点组的总规则设置，放弃本组的个人修改？"))void reset(editing.id)}} disabled={saving}>恢复继承</Button>}
     </SpaceBox>
   </div>
   {error&&<Alert type="error" message={error} showIcon className="rp-alert" closable onClose={()=>setError("")}/>}
   {!selected?<section className="rp-panel">
    <div className="rp-tools"><h2>规则列表 <span>{list.length} 套</span></h2><SpaceBox><Input prefix={<SearchOutlined/>} placeholder="搜索规则名称或用户" allowClear value={query} onChange={e=>setQuery(e.target.value)}/><Select aria-label="筛选规则" value={filter} onChange={setFilter} options={[{value:"all",label:"全部规则"},{value:"master",label:"总规则"},{value:"child",label:"子规则"}]}/></SpaceBox></div>
    <div className="rp-scroll"><table className="rp-table rp-plans"><thead><tr><th>规则名称</th><th>所属用户</th><th>继承自</th><th>节点组</th><th>订阅链接</th><th>操作</th></tr></thead>
    <tbody>{list.map((p,index)=>{
      const root=p.id==="master",child=w.plans.find(x=>x.id===p.id),links=w.devices.filter(d=>d.planId===p.id);
      const count=child?rowsOf(w,child).length:w.common.length;
      return <tr key={p.id} className={root?"rp-primary":""} onClick={()=>open(p.id)} tabIndex={0} onKeyDown={rowKeyHandler(()=>open(p.id))}>
       <td><div className={'rp-entry '+(!root&&list[0]?.id==="master"?'rp-indent':'')}><Tile master={root} plan name={p.name}/><div><button>{p.name}</button>{root&&<Tag color="blue">基础</Tag>}<small>{root?"所有子规则的基础":child!.rules.length+" 个自定义节点组"}</small></div></div></td>
       <td><span className="rp-owner">{p.username.slice(0,1).toUpperCase()}</span>{p.username}</td><td>{root?"—":"总规则"}</td><td>{count} 个</td>
       <td>{root?"—":<button className="rp-link" onClick={e=>{e.stopPropagation();open(p.id,"links")}}><LinkOutlined/> {links.length} 条</button>}</td>
       <td><button className="rp-link" onClick={e=>{e.stopPropagation();open(p.id,root?"groups":"links")}}>{root?readOnly||!isAdmin?"查看":"管理":"订阅链接"}<RightOutlined/></button></td></tr>
    })}</tbody></table></div>{!list.length&&<Empty description="没有找到匹配的规则"/>}<div className="rp-caption">共 {list.length} 套规则</div>
   </section>:editing?
   <RuleEditor key={editing.id} open isMaster={master} readOnly={readOnly} busy={saving} value={editing.value} base={editing.base}
     peers={own.filter(r=>r.id!==editing.id).map(r=>({...r,name:r.name||w.common.find(c=>c.id===r.id)?.name}))} workspace={w} devices={devices} request={request} onDirty={setDirty} onClose={back} onSave={rule=>void updateGroup(rule)} />
   :<>
    <Tabs activeKey={tab} onChange={k=>{clear();setTab(k as Tab)}} items={[{key:"groups",label:"节点组"},...(!master?[{key:"links",label:"订阅链接"}]:[]),{key:"settings",label:"基础设置"}]}/>
    {tab==="groups"&&<>
     {readOnly&&<Alert className="rp-alert" showIcon type="info" message="总规则只读。请在自己的子规则中修改继承的节点组。"/>}
     <section className="rp-panel">
       <div className="rp-tools"><h2>节点组列表 <span>{groups.length}</span></h2><SpaceBox><Input value={query} allowClear prefix={<SearchOutlined/>} onChange={e=>setQuery(e.target.value)} placeholder="搜索节点组或域名"/>
       {!master&&<Select aria-label="节点组状态" value={filter} onChange={setFilter} options={["全部状态","继承","已修改","新增","已停用"].map((v,i)=>({value:i?v:"all",label:v}))}/>}</SpaceBox></div>
       <div className="rp-scroll"><table className="rp-table"><thead><tr>{["节点组名称","代理方式","匹配条目","节点","状态","启用","操作"].map(n=><th key={n}>{n}</th>)}</tr></thead>
       <tbody>{groups.filter(matches).map(g=>{
        const s=groupStats(g,devices),i=groups.indexOf(g);
        return <tr key={g.id} onClick={()=>launch(g)} tabIndex={0} onKeyDown={rowKeyHandler(()=>launch(g))}>
        <td><div className="rp-entry"><Tile name={g.name}/><button>{g.name}</button></div></td><td>{s.method}</td><td>{g.size}</td><td>{s.count}</td>
        <td><Tag color={g.state==="已修改"?"blue":g.state==="新增"?"green":undefined}>{g.state}</Tag></td>
        <td onClick={e=>e.stopPropagation()}><Switch size="small" aria-label={g.name+" 启用"} checked={g.enabled} disabled={readOnly||saving} onChange={v=>toggle(g,v)}/></td>
        <td onClick={e=>e.stopPropagation()}><SpaceBox><Button type="link" onClick={()=>launch(g)}>{readOnly?"查看":"编辑"}</Button>{!readOnly&&<Dropdown trigger={["click"]} menu={{onClick:({key})=>{
          if(key==="up")move(i,-1);if(key==="down")move(i,1);if(key==="restore")void reset(g.id);if(key==="delete")void remove(g);
        },items:[{key:"up",label:"上移",disabled:i===0||!!query||filter!=="all"},{key:"down",label:"下移",disabled:i===groups.length-1||!!query||filter!=="all"},g.base?{key:"restore",label:"恢复继承",disabled:g.state==="继承"}:{key:"delete",label:"删除节点组",danger:true}]}}><Button type="text" aria-label={g.name+" 更多操作"} icon={<MoreOutlined/>}/></Dropdown>}</SpaceBox></td></tr>
       })}</tbody></table></div>
       {!groups.some(matches)&&<Empty description="没有匹配的节点组"/>}
       <div className="rp-caption">默认兜底 · {plan?.fallback||w.fallback||devices[0]?.fallback||"沿用客户端设置"}　<button className="rp-link" onClick={()=>setTab("settings")}>基础设置</button></div>
     </section>
    </>}
    {tab==="links"&&plan&&<PlanLinks workspace={w} plan={plan} request={request} isAdmin={isAdmin} onUpdate={next=>{setW(next);onChanged()}} onSettings={setSettingsId}/>}
    {tab==="settings"&&<section className="rp-panel rp-settings">
      <h2>基础设置</h2>
      <label>规则名称<Input maxLength={80} disabled={master} value={name} onChange={e=>setName(e.target.value)}/></label>
      <label>默认兜底策略<Select allowClear disabled={readOnly} placeholder="沿用原有设置" value={fallback||undefined} onChange={v=>setFallback(v??null)} options={policies.map(n=>({value:n,label:n}))}/></label>
      <p>未命中的请求会继续匹配客户端原始规则，最后才使用兜底策略。</p>
      <SpaceBox>{!readOnly&&<Button type="primary" loading={saving} onClick={()=>void save(own,"基础设置已更新",{name,fallback})}>保存设置</Button>}
      {!readOnly&&<Button icon={<HistoryOutlined/>} onClick={showHistory}>版本记录</Button>}
      {master&&isAdmin&&<Button icon={<DatabaseOutlined/>} onClick={()=>setShowTools(true)}>外部规则库与兼容工具</Button>}
      </SpaceBox>
      {!master&&<><h2>最终规则预览</h2><SpaceBox>{assigned.map(d=><Button key={d.id} loading={loading} onClick={()=>previewLink(d.id)}>{d.name}</Button>)}</SpaceBox>
      {preview&&<><Input.Search placeholder="搜索域名或策略" value={lookup} onChange={e=>setLookup(e.target.value)}/><Table size="small" rowKey={(_,i)=>String(i)} pagination={{pageSize:15}} dataSource={preview.rows.filter(r=>(r.domain+' '+r.policy).toLowerCase().includes(lookup.toLowerCase()))} columns={[{title:"条件",render:(_,r)=>r.match+" · "+r.domain},{title:"策略",dataIndex:"policy"},{title:"来源",dataIndex:"origin"}]}/></>}</>}
    </section>}
   </>}
   {settingsId!==undefined&&renderSettings?.(settingsId,()=>{setSettingsId(undefined);void load();onChanged()})}
   <Modal title="新建规则" open={showNew} okText="创建规则" cancelText="取消" confirmLoading={saving} onOk={create} onCancel={()=>setShowNew(false)}>
     <div className="rp-settings"><label>规则名称<Input placeholder="例如 手机端" maxLength={80} value={newName} onChange={e=>setNewName(e.target.value)}/></label>
     <label>继承自<Input disabled value="总规则"/></label>
     <label>所属用户<Select disabled={!isAdmin} placeholder="选择所属用户" value={owner} onChange={setOwner} options={w.users.map(u=>({label:u.username,value:u.id}))}/></label>
     <p>新规则默认继承总规则。创建后可在「订阅链接」中生成各端地址。</p></div>
   </Modal>
   <Modal title="规则版本" open={!!history} footer={null} onCancel={()=>setHistory(undefined)}><List dataSource={history||[]} renderItem={v=><List.Item actions={[<Button key="restore" onClick={()=>void change("/restore","POST",{id:v.id,planId:plan?.id},()=>{setHistory(undefined);message.success("已恢复")})}>恢复</Button>]}>{date(v.createdAt)} · {v.count} 个节点组</List.Item>}/></Modal>
   <Modal title="外部规则库与兼容工具" open={showTools} onCancel={()=>setShowTools(false)} footer={null} width="90%" destroyOnHidden>{showTools&&legacy}</Modal>
 </div>
}
function SpaceBox({children}:{children:ReactNode}){return <div className="rp-actions">{children}</div>}
