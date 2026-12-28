import { useMemo, useState } from "react";
import { Alert, Button, Checkbox, Col, Divider, Input, InputNumber, Modal, Popconfirm, Radio, Row, Select, Space, Table, Tabs, Tag, Typography, message } from "antd";
import { ApartmentOutlined, CopyOutlined, DeleteOutlined, EditOutlined, EyeOutlined, PlusOutlined, ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import type { ManagedPolicy, PolicyProps } from "./managed-policy";
import type { ClientCatalog } from "./routing-types";
import "./policy-manager.css";

const { Text, Title } = Typography;
type Method = ManagedPolicy["type"];
const methods:Record<Method,{label:string;code:string;description:string;special?:string}>={
  select:{label:"手动选择",code:"select",description:"在客户端中手动选择一个成员。"},
  smart:{label:"智能优选",code:"smart",description:"根据真实连接质量与站点历史选择成员。",special:"Surge iOS 5.11+、Mac 5.7+ 与兼容版 Stash 可用。Mihomo 和小火箭改用自动测速。早期 Surge 请手动选择自动测速。"},
  "url-test":{label:"自动测速",code:"url-test",description:"定期测速并选择延迟较低的健康节点。"},
  fallback:{label:"故障转移",code:"fallback",description:"按顺序使用第一个可用成员。"},
  subnet:{label:"按网络切换",code:"subnet",description:"按 Wi-Fi 名称选择线路。",special:"Surge 专属；其他端使用默认线路。"},
  "load-balance":{label:"负载均衡",code:"load-balance",description:"将不同连接分配给多个健康成员。",special:"各端分配算法可能不同。"},
  random:{label:"随机选择",code:"random",description:"每次连接随机使用一个成员。",special:"Shadowrocket 使用 random，现有 YAML 导入需实机核实。其他端改用负载均衡。"},
};
const endpointNames=["OpenClash","Clash Verge Rev","Surge 新版","Surge 旧版","Stash","Shadowrocket"];
const ownerLabel=(g:ManagedPolicy,viewer?:string)=>g.ownerId===null?"公共组":viewer&&g.ownerId!==viewer?"个人组":"我的组";

const intersection=(devices:ClientCatalog[],key:"nodes"|"policies")=>devices.length?devices.slice(1).reduce((all,d)=>all.filter(x=>d[key].includes(x)),[...devices[0][key]]):[];
const delivery=(type:Method,index:number)=>type==="smart"?(index<=1||index===5?"降级为自动测速":"原生支持"):type==="subnet"?(index===2||index===3?"原生支持":"使用默认线路"):type==="random"?(index===5?"原生支持":"降级为负载均衡"):"原生支持";

export function policyChoices({workspace,plan,devices}:PolicyProps):ManagedPolicy[]{
  const ownerId=plan?.userId;
  const stored=(workspace.managed||[]).filter(g=>g.ownerId===null||Boolean(ownerId&&g.ownerId===ownerId));
  const storedNames=new Set(stored.map(g=>g.name));
  const names=intersection(devices,"policies").filter(name=>!["DIRECT","REJECT"].includes(name)&&!storedNames.has(name));
  const first=devices[0]?.groupInfo||{};
  const templates=names.map(name=>{
    const info=first[name];
    const members=devices.length===1?[...(info?.members||[])]:devices.slice(1).reduce((all,d)=>all.filter(x=>(d.groupInfo?.[name]?.members||[]).includes(x)),[...(info?.members||[])]);
    const type=Object.prototype.hasOwnProperty.call(methods,info?.type||"")?info!.type as Method:"select";
    const refs=members.filter(x=>Object.hasOwn(first,x));
    const usage=[...workspace.bases,...workspace.plans].filter(p=>p.rules.some(r=>r.action?.policy===name)||p.fallback===name).map(p=>p.name);
    return {id:`template:${name}`,ownerId:null,name,type,members:members.filter(x=>!refs.includes(x)),refs,airports:[],regions:[],interval:info?.interval||600,tolerance:info?.tolerance??100,template:true,usage};
  });
  return plan?[...stored,...templates]:[...stored.filter(g=>g.ownerId===null),...templates];
}

const deps=(g:ManagedPolicy)=>[...g.refs,g.via,g.backup,g.wifiRoute,g.defaultRoute].filter((value):value is string=>Boolean(value));
const reaches=(groups:ManagedPolicy[],from:ManagedPolicy,target:string,seen=new Set<string>()):boolean=>from.name===target||(!seen.has(from.name)&&(seen.add(from.name),deps(from).some(name=>{const next=groups.find(g=>g.name===name);return next?reaches(groups,next,target,seen):false})));

export function PolicyDialog(props:PolicyProps&{group:ManagedPolicy|null;onClose:()=>void;onSaved?:(g:ManagedPolicy)=>void}){
  const {workspace,plan,devices,isAdmin,savePolicy,group,onClose,onSaved}=props;
  const actorOwner=workspace.actorId;
  const [draft,setDraft]=useState<ManagedPolicy>(()=>group?{...group,members:[...group.members],refs:[...group.refs]}:{id:"",ownerId:isAdmin?null:actorOwner,name:"",type:"select",members:[],refs:[],airports:[],regions:[],interval:600,tolerance:100});
  const [tab,setTab]=useState("nodes"),[search,setSearch]=useState(""),[busy,setBusy]=useState(false);
  const groups=useMemo(()=>policyChoices(props),[workspace,devices,plan]),editable=draft.template?isAdmin:draft.ownerId===null?isAdmin:draft.ownerId===actorOwner;
  const nodes=intersection(devices,"nodes"),nodeMeta=new Map(devices.flatMap(d=>d.nodeInfo||[]).map(n=>[n.name,n]));
  const available=groups.filter(g=>g.id!==draft.id&&(g.ownerId===null||g.ownerId===actorOwner)&&!reaches(groups,g,draft.name));
  const patch=(value:Partial<ManagedPolicy>)=>setDraft(current=>({...current,...value}));
  const toggle=(key:"members"|"refs"|"airports"|"regions",value:string,on:boolean)=>patch({[key]:on?[...new Set([...draft[key],value])]:draft[key].filter(x=>x!==value)});
  const groupPaths=available.map(g=>({value:g.name,label:`${ownerLabel(g,workspace.actorId)} · ${g.name}`}));
  const paths=[...groupPaths,...nodes.map(name=>({value:name,label:`节点 · ${name}`}))];
  const subnetPaths=[...available.filter(g=>draft.refs.includes(g.name)).map(g=>({value:g.name,label:`策略组 · ${g.name}`})),...nodes.filter(name=>draft.members.includes(name)).map(name=>({value:name,label:`节点 · ${name}`}))];
  const compatibility=endpointNames.map((name,index)=>({name,result:delivery(draft.type,index)+(index===5?" · YAML 待实测":"")}));
  const save=async()=>{
    if(!editable)return;
    if(draft.template&&!window.confirm("保存将覆盖所有用户模板中同名的策略组，各端原有成员可能不同。确认统一使用当前设置？"))return;
    if(!draft.name.trim())return message.error("请填写策略组名称");
    if(!draft.members.length&&!draft.refs.length&&!draft.airports.length&&!draft.regions.length)return message.error("请至少添加一个节点、策略组或条件");
    if(draft.ownerId===null&&draft.refs.some(name=>groups.find(g=>g.name===name)?.ownerId!==null))return message.error("公共组只能引用公共组");
    if(draft.refs.some(name=>{const g=groups.find(x=>x.name===name);return g&&reaches(groups,g,draft.name)}))return message.error("策略组存在循环引用");
    if(draft.type==="subnet"&&(!draft.wifi||!draft.wifiRoute||!draft.defaultRoute||draft.wifiRoute===draft.defaultRoute))return message.error("请填写 Wi‑Fi，并选择不同的匹配线路与默认线路");
    if(draft.via!==undefined&&!draft.via)return message.error("请选择第一跳");
    if(draft.via&&draft.fail==="backup"&&(!draft.backup||draft.backup===draft.via))return message.error("请指定不同的备用策略组");
    try{setBusy(true);const next={...draft,id:draft.id.startsWith("template:")?"":draft.id};await savePolicy(next);onSaved?.(next);message.success("策略组已保存");onClose()}catch(e){message.error((e as Error).message)}finally{setBusy(false)}
  };
  const copy=()=>setDraft({...draft,id:"",ownerId:actorOwner,name:`${draft.name} · 副本`,template:false,usage:[]});
  return <Modal open title={<Space wrap><span>{draft.name||"新建策略组"}</span><Tag color={draft.ownerId===null?"blue":"purple"}>{ownerLabel(draft,workspace.actorId)}</Tag><Text type="secondary">{draft.ownerId===null?"管理员维护":editable?"本人维护":"仅所属用户可维护"}</Text></Space>} onCancel={onClose} footer={null} width={900} destroyOnHidden className="policy-manager-modal">
    <fieldset className="policy-manager-fieldset"><Row gutter={[12,12]}><Col xs={24} md={8}><label>策略组名称<Input disabled={!editable||Boolean(group&&draft.id)} value={draft.name} onChange={e=>patch({name:e.target.value})}/></label></Col><Col xs={24} md={8}><label>运行方式<Select disabled={!editable} value={draft.type} options={Object.entries(methods).map(([value,m])=>({value,label:`${m.label}${m.special?" · 特殊":""}`}))} onChange={type=>patch({type,wifi:undefined,wifiRoute:undefined,defaultRoute:undefined})}/></label></Col><Col xs={12} md={4}><label>测速间隔<InputNumber min={60} max={86400} disabled={!editable||!["url-test","fallback","load-balance","smart","random"].includes(draft.type)} value={draft.interval} onChange={v=>patch({interval:Number(v||600)})}/></label></Col><Col xs={12} md={4}><label>容差<InputNumber min={0} max={60000} disabled={!editable||draft.type!=="url-test"} value={draft.tolerance} onChange={v=>patch({tolerance:Number(v||0)})}/></label></Col></Row>
      <Alert showIcon type={methods[draft.type].special?"warning":"info"} message={<><Tag>{methods[draft.type].code}</Tag>{methods[draft.type].description}</>} description={methods[draft.type].special}/><details className="policy-compatibility" open={Boolean(methods[draft.type].special)}><summary>六端兼容与降级预览</summary>{compatibility.map(item=><div key={item.name}><span>{item.name}</span><Tag color={item.result.startsWith("降级")||item.result.startsWith("使用")?"orange":"green"}>{item.result}</Tag></div>)}</details>
      {draft.template&&<Alert showIcon type="info" message="客户端模板组" description={`各端原成员可能不同。当前编辑列表中有 ${draft.members.length} 个节点和 ${draft.refs.length} 个引用组。保存会影响所有同名模板组。`}/>}
      {draft.type==="subnet"&&<Row gutter={[12,12]} className="policy-subnet"><Col xs={24} md={8}><label>Wi‑Fi 名称<Input disabled={!editable} value={draft.wifi} onChange={e=>patch({wifi:e.target.value})}/></label></Col><Col xs={24} md={8}><label>匹配时使用<Select disabled={!editable} value={draft.wifiRoute} options={subnetPaths} onChange={wifiRoute=>patch({wifiRoute})}/></label></Col><Col xs={24} md={8}><label>默认线路<Select disabled={!editable} value={draft.defaultRoute} options={subnetPaths} onChange={defaultRoute=>patch({defaultRoute})}/></label></Col></Row>}
      <section className="policy-chain"><Checkbox disabled={!editable} checked={draft.via!==undefined} onChange={e=>patch(e.target.checked?{via:"",fail:"stop"}:{via:undefined,fail:undefined,backup:undefined})}>前置代理 · 多跳线路</Checkbox>{draft.via!==undefined&&<><Row gutter={[12,12]}><Col xs={24} md={12}><label>第一跳<Select disabled={!editable} showSearch optionFilterProp="label" value={draft.via||undefined} options={paths.filter(x=>!draft.members.includes(x.value)&&!draft.refs.includes(x.value))} onChange={via=>patch({via})}/></label></Col><Col xs={24} md={12}><label>无法保留代理链时<Select disabled={!editable} value={draft.fail||"stop"} options={[{value:"stop",label:"阻止生成该端链接（推荐）"},{value:"backup",label:"使用备用策略组"},{value:"single",label:"只用出口，取消前置"},{value:"reject",label:"拦截该组流量"}]} onChange={fail=>patch({fail,backup:fail==="backup"?draft.backup:undefined})}/></label></Col></Row>{draft.fail==="backup"&&<label>备用策略组<Select disabled={!editable} value={draft.backup} options={groupPaths} onChange={backup=>patch({backup})}/></label>}<Alert type="warning" showIcon message="多跳不会静默降级为单跳" description="Mihomo 和 Stash 使用 dialer-proxy，Surge 使用 underlying-proxy。小火箭可在设备设置「代理通过」，本平台无法确认自动写入，按所选降级方式处理。其他端若存在无效成员或与原有代理链冲突，将拒绝保存。"/></>}</section>
      <Divider>成员维护</Divider>
      <div className="policy-selection"><Text strong>已选 {draft.members.length} 个节点 · {draft.refs.length} 个组</Text>
       <Space wrap>{[...draft.members,...draft.refs,...draft.airports,...draft.regions].map((name,i)=><Tag key={i} color={draft.refs.includes(name)?"blue":undefined}>{name}</Tag>)}</Space></div><Tabs activeKey={tab} onChange={setTab} items={[
        {key:"nodes",label:"具体节点",children:<><Input prefix={<SearchOutlined/>} value={search} allowClear onChange={e=>setSearch(e.target.value)} placeholder="搜索节点、协议、机场或地区"/><div className="policy-choice-grid">{nodes.filter(name=>`${name} ${nodeMeta.get(name)?.protocol||""} ${nodeMeta.get(name)?.airport||""} ${nodeMeta.get(name)?.region||""}`.toLowerCase().includes(search.toLowerCase())).map(name=><Checkbox disabled={!editable} key={name} checked={draft.members.includes(name)} onChange={e=>toggle("members",name,e.target.checked)}><b>{name}</b><small>{[nodeMeta.get(name)?.protocol,nodeMeta.get(name)?.airport,nodeMeta.get(name)?.region].filter(Boolean).join(" · ")}</small></Checkbox>)}</div></>},
        {key:"groups",label:"引用策略组",children:<div className="policy-choice-grid">{available.map(g=><Checkbox disabled={!editable} key={g.id} checked={draft.refs.includes(g.name)} onChange={e=>toggle("refs",g.name,e.target.checked)}><Space wrap><b>{g.name}</b><Tag color={g.ownerId===null?"blue":"purple"}>{ownerLabel(g,workspace.actorId)}</Tag></Space><small>{methods[g.type]?.label||g.type}</small></Checkbox>)}</div>},
        {key:"filters",label:"按条件添加",children:<Row gutter={20}><Col xs={24} md={12}><Title level={5}>机场</Title>{workspace.airports.map(name=><Checkbox disabled={!editable} key={name} checked={draft.airports.includes(name)} onChange={e=>toggle("airports",name,e.target.checked)}>{name}</Checkbox>)}</Col><Col xs={24} md={12}><Title level={5}>地区</Title>{workspace.regions.map(name=><Checkbox disabled={!editable} key={name} checked={draft.regions.includes(name)} onChange={e=>toggle("regions",name,e.target.checked)}>{name}</Checkbox>)}</Col></Row>},
      ]}/></fieldset>
    {draft.usage?.length?<Alert showIcon type="info" message="正在使用此组" description={<Space wrap>{draft.usage.map(x=><Tag key={x}>{x}</Tag>)}</Space>}/>:null}<div className="policy-manager-footer"><Button onClick={onClose}>{editable?"取消":"关闭"}</Button>{!editable&&draft.ownerId===null&&!isAdmin&&<Button icon={<CopyOutlined/>} onClick={copy}>复制为我的组</Button>}{editable&&<Button type="primary" loading={busy} onClick={()=>void save()}>保存策略组</Button>}</div>
  </Modal>;
}

export function PolicyManager(props:PolicyProps & {affected:Set<string>}){
  const {affected}=props;
  const {workspace,plan,isAdmin,refresh,removePolicy}=props;const [query,setQuery]=useState(""),[scope,setScope]=useState("all"),[editing,setEditing]=useState<ManagedPolicy|null|undefined>();
  const groups=policyChoices(props),owner=workspace.actorId,visible=groups.filter(g=>scope==="affected"?affected.has(g.name):scope==="all"||(scope==="shared")===(g.ownerId===null)).filter(g=>`${g.name} ${methods[g.type]?.label||g.type}`.toLowerCase().includes(query.toLowerCase()));
  const editable=(g:ManagedPolicy)=>g.template?isAdmin:g.ownerId===null?isAdmin:g.ownerId===owner;
  return <section className="policy-manager"><div className="policy-manager-tools"><div><Title level={4}>策略组 <Tag>{visible.length}</Tag></Title><Text type="secondary">公共组由管理员维护。我的组仅本人可用，可以引用公共组。</Text></div><Space wrap><Button icon={<ReloadOutlined/>} onClick={()=>void refresh().catch(e=>message.error(e.message))}>刷新策略组</Button><Button type="primary" icon={<PlusOutlined/>} onClick={()=>setEditing(null)}>{isAdmin?"新建公共组":"新建我的组"}</Button></Space></div><Space wrap className="policy-manager-filters"><Radio.Group optionType="button" value={scope} onChange={e=>setScope(e.target.value)} options={[{value:"all",label:"全部"},{value:"affected",label:`受节点变化影响（${groups.filter(g=>affected.has(g.name)).length}）`},{value:"shared",label:"公共组"},...(!isAdmin?[{value:"mine",label:"我的组"}]:[])]}/><Input allowClear prefix={<SearchOutlined/>} value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索策略组"/></Space><Table rowKey="id" dataSource={visible} pagination={false} scroll={{x:760}} columns={[
    {title:"策略组名称",render:(_,g)=><Space wrap><ApartmentOutlined/><b>{g.name}</b>{affected.has(g.name)&&<Tag color="warning">！节点变化</Tag>}<Tag color={g.ownerId===null?"blue":"purple"}>{ownerLabel(g,workspace.actorId)}</Tag>{g.template&&<Tag>{g.id.startsWith("template:")?"客户端模板":"已统一覆盖"}</Tag>}</Space>},
    {title:"运行方式",render:(_,g)=><><b>{methods[g.type]?.label||g.type}</b><small>{methods[g.type]?.code||g.type}</small></>},
    {title:"成员",render:(_,g)=><Text>{g.members.length} 节点 · {g.refs.length} 引用组 · {g.airports.length+g.regions.length} 条件</Text>},
    {title:"使用",render:(_,g)=>g.usage?.length?<Tag>{g.usage.length} 处</Tag>:"—"},
    {title:"操作",fixed:"right",render:(_,g)=><Space><Button type="link" icon={editable(g)?<EditOutlined/>:<EyeOutlined/>} onClick={()=>setEditing(g)}>{editable(g)?"编辑":"查看"}</Button>{!editable(g)&&g.ownerId===null&&!isAdmin&&<Button type="link" icon={<CopyOutlined/>} onClick={()=>setEditing({...g,id:"",ownerId:owner,name:`${g.name} · 副本`,template:false,usage:[]})}>复制为我的组</Button>}{editable(g)&&!g.id.startsWith("template:")&&<Popconfirm title={g.template?"恢复各客户端原有模板成员？":`删除策略组「${g.name}」？`} disabled={!g.template&&Boolean(g.usage?.length)} onConfirm={()=>removePolicy(g).catch(e=>message.error(e.message))}><Button type="link" danger disabled={!g.template&&Boolean(g.usage?.length)} icon={<DeleteOutlined/>}>{g.template?"恢复模板":"删除"}</Button></Popconfirm>}</Space>},
  ]}/>{editing!==undefined&&<PolicyDialog {...props} group={editing} onClose={()=>setEditing(undefined)}/>}</section>;
}
