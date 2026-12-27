import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Col,
  Divider,
  Empty,
  Input,
  InputNumber,
  Modal,
  Pagination,
  Radio,
  Row,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
  message,
} from "antd";
import {
  DeleteOutlined,
  LinkOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import type {
  Action,
  Flow,
  Link,
  Override,
  Reference,
  RequestFn,
  Rule,
  Workspace,
} from "./routing-types";
import "./rule-editor.css";

const { Text, Title } = Typography;

type RuleEditorProps = {
  open: boolean;
  value: Override;
  base?: Rule;
  peers: Array<Rule | Override>;
  workspace: Workspace;
  devices: Link[];
  request: RequestFn;
  onClose: () => void;
  onSave: (rule: Override) => void;
  isMaster?: boolean;
  readOnly?: boolean;
  busy?: boolean;
  onRestore?: () => void;
  onDirty?: (dirty:boolean)=>void;
};

type NodeInfo = { name: string; region: string; airport: string; protocol: string };
type EnrichedLink = Link & {
  nodeInfo?: NodeInfo[];
  groupInfo?: Record<string, { type: string; members: string[]; interval?: number; tolerance?: number }>;
};
type ExtendedAction = Action & { excludedMembers?: string[] };

const matchOptions = [
  ["DOMAIN", "精确域名"],
  ["DOMAIN-SUFFIX", "根域及子域"],
  ["DOMAIN-KEYWORD", "域名关键词"],
  ["IP-CIDR", "IPv4 网段"],
  ["IP-CIDR6", "IPv6 网段"],
  ["GEOIP", "GeoIP"],
] as const;

const actionOptions = [
  ["policy", "使用已有策略"],
  ["fixed-node", "指定节点"],
  ["select", "手动选择"],
  ["url-test", "自动测速"],
  ["fallback", "故障转移"],
  ["load-balance", "负载均衡"],
  ["DIRECT", "直接连接"],
  ["REJECT", "拦截请求"],
] as const;

type ActionMode = Action["type"] | "fixed-node";

const fixedNodeAction = (action: Action, availableNodes: string[]) =>
  action.type === "select" &&
  action.members?.length === 1 &&
  availableNodes.includes(action.members[0]) &&
  !action.airports?.length &&
  !action.regions?.length &&
  !(action as ExtendedAction).excludedMembers?.length;

const normalize = (value: string) => value.trim().toLowerCase().replace(/\.$/, "");

const exclusionValue = (flow: Flow) => normalize(flow.domain);
const flowLabel = (flow: Flow) => `${flow.match},${flow.domain}${flow.noResolve ? ",no-resolve" : ""}`;
const referenceKey = (reference: Reference) => reference.id || `${reference.sourceId}:${reference.mode}`;

const defaultAction = (): Action => ({ type: "policy", policy: "Proxies" });

const newReference = (): Reference => ({
  sourceId: "",
  mode: "dynamic",
  excluded: [],
});

const intersects = (left: string[], right: string[]) => left.filter((item) => right.includes(item));

const commonValues = (devices: Link[], field: "policies" | "nodes") => {
  if (!devices.length) return [];
  return devices.slice(1).reduce(
    (current, device) => intersects(current, device[field]),
    [...devices[0][field]],
  );
};

const lowerBound = (values: string[], target: string) => {
  let low = 0, high = values.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (values[middle] < target) low = middle + 1;
    else high = middle;
  }
  return low;
};

const isDomainFlow = (flow: Flow) => ["DOMAIN", "DOMAIN-SUFFIX"].includes(flow.match);
const overlaps = (left: Flow, right: Flow) => {
  if (!isDomainFlow(left) || !isDomainFlow(right)) return false;
  const a = normalize(left.domain);
  const b = normalize(right.domain);
  if (a === b) return false;
  return a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
};

const sameAction = (left?: Action, right?: Action) =>
  JSON.stringify(left || null) === JSON.stringify(right || null);

export function RuleEditor({
  open,
  value,
  base,
  peers,
  workspace,
  devices,
  request,
  onClose,
  onSave,
  isMaster = false,
  readOnly = false,
  busy = false,
  onRestore,
  onDirty,
}: RuleEditorProps) {
  const [name, setName] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [localFlows, setLocalFlows] = useState<Flow[]>([]);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [references, setReferences] = useState<Reference[]>([]);
  const [action, setAction] = useState<Action>(defaultAction());
  const [actionMode, setActionMode] = useState<ActionMode>("policy");
  const [actionOverridden, setActionOverridden] = useState(false);
  const [sourceFlows, setSourceFlows] = useState<Record<string, Flow[]>>({});
  const [loadingSources, setLoadingSources] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [domainSearch, setDomainSearch] = useState("");
  const [localPage,setLocalPage]=useState(1);
  const [domainPage, setDomainPage] = useState(1);
  const [nodeSearch, setNodeSearch] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [addDomain, setAddDomain] = useState("");
  const [addMatch, setAddMatch] = useState<Flow["match"]>("DOMAIN-SUFFIX");
  const initialized = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!open) {
      initialized.current = undefined;
      return;
    }
    const identity = `${value.id}:${base?.id || "master"}`;
    if (initialized.current === identity) return;
    initialized.current = identity;
    setName(value.name ?? base?.name ?? "");
    setEnabled(value.enabled ?? base?.enabled ?? true);
    setLocalFlows(value.flows ? [...value.flows] : []);
    setExcluded(value.excluded ? [...value.excluded] : []);
    setReferences(value.refs ? value.refs.map((item) => ({ ...item, excluded: [...item.excluded] })) : []);
    const nextAction = value.action ? { ...value.action } : base?.action ? { ...base.action } : defaultAction();
    const availableNodes = commonValues(devices, "nodes");
    setAction(nextAction);
    setActionMode(fixedNodeAction(nextAction, availableNodes) ? "fixed-node" : nextAction.type);
    setActionOverridden(Boolean(value.action) || !base);
    setSourceFlows({});
    setLoadingSources([]);
    setDomainSearch("");
    setDomainPage(1);
    setNodeSearch("");
    setAddOpen(false);
  }, [base, devices, open, value]);

  useEffect(()=>{
    if(!open||readOnly||!initialized.current)return;
    const different=name!==(value.name??base?.name??"") || enabled!==(value.enabled??base?.enabled??true) ||
      JSON.stringify(localFlows)!==JSON.stringify(value.flows||[]) || JSON.stringify(excluded)!==JSON.stringify(value.excluded||[]) ||
      JSON.stringify(references)!==JSON.stringify(value.refs||[]) || !sameAction(action,value.action??base?.action??defaultAction());
    onDirty?.(different)
  },[name,enabled,localFlows,excluded,references,action,value,base,open,readOnly,onDirty]);
  const inheritedFlows = base?.flows || [];
  const inheritedReferences = base?.refs || [];
  const effectiveInherited = inheritedFlows.filter((flow) => !excluded.includes(exclusionValue(flow)) && !excluded.includes(flow.match+"|"+exclusionValue(flow)));
  const duplicateConflicts = useMemo(() => {
    const own = new Map<string, number>();
    for (const flow of localFlows) own.set(normalize(flow.domain), (own.get(normalize(flow.domain)) || 0) + 1);
    const peerIndex = new Map<string, string[]>();
    for (const peer of peers) {
      if (peer.enabled === false) continue;
      for (const flow of peer.flows || []) {
        const key = normalize(flow.domain);
        peerIndex.set(key, [...(peerIndex.get(key) || []), peer.name || "未命名规则"]);
      }
    }
    return localFlows.filter(f=>f.domain.trim()).flatMap((flow) => {
      const names = [...(peerIndex.get(normalize(flow.domain)) || [])];
      if ((own.get(normalize(flow.domain)) || 0) > 1) names.push("当前规则");
      return names.length ? [{ flow, names: [...new Set(names)] }] : [];
    });
  }, [localFlows, peers]);

  const overlapWarnings = useMemo(() => {
    const peerDomains = new Map<string, string>();
    for (const peer of peers) for (const flow of peer.flows || []) {
      if (isDomainFlow(flow)) peerDomains.set(normalize(flow.domain), peer.name || "未命名规则");
    }
    const sorted = [...peerDomains.keys()].sort();
    const warnings: string[] = [];
    for (const flow of localFlows) {
      if (!isDomainFlow(flow) || warnings.length >= 4) continue;
      const domain = normalize(flow.domain);
      const labels = domain.split(".");
      const parent = labels.slice(1).map((_, index) => labels.slice(index + 1).join("."))
        .find((candidate) => peerDomains.has(candidate));
      const childAt = lowerBound(sorted, `${domain}.`);
      const child = sorted[childAt]?.startsWith(`${domain}.`) ? sorted[childAt] : undefined;
      const related = parent || child;
      if (related) warnings.push(`${domain} 与「${peerDomains.get(related)}」中的 ${related} 存在包含关系，更精确的规则会优先。`);
    }
    return warnings;
  }, [localFlows, peers]);

  const policies = useMemo(() => commonValues(devices, "policies"), [devices]);
  const nodes = useMemo(() => commonValues(devices, "nodes"), [devices]);
  const actionMembers = useMemo(() => [...new Set([...policies, ...nodes])], [nodes, policies]);
  const enrichedDevices = devices as EnrichedLink[];
  const nodeInfo = useMemo(() => {
    const metadata = new Map<string, NodeInfo>();
    for (const device of enrichedDevices) for (const item of device.nodeInfo || []) {
      if (!metadata.has(item.name)) metadata.set(item.name, item);
    }
    return nodes.map((node) => metadata.get(node) || { name: node, region: "未分类", airport: "未分类", protocol: "" });
  }, [nodes, enrichedDevices]);
  const groupInfo = useMemo(() => {
    const first = enrichedDevices[0]?.groupInfo || {};
    return Object.fromEntries(policies.flatMap((policy) => first[policy] ? [[policy, first[policy]]] : []));
  }, [enrichedDevices, policies]);
  const filteredNodes = useMemo(() => {
    const query = nodeSearch.trim().toLowerCase();
    return nodeInfo.filter((node) => !query || `${node.name} ${node.region} ${node.airport} ${node.protocol}`.toLowerCase().includes(query));
  }, [nodeInfo, nodeSearch]);
  const regionCounts = useMemo(() => new Map(workspace.regions.map((region) => [region, nodeInfo.filter((node) => node.region === region).length])), [nodeInfo, workspace.regions]);
  const airportCounts = useMemo(() => new Map(workspace.airports.map((airport) => [airport, nodeInfo.filter((node) => node.airport === airport).length])), [nodeInfo, workspace.airports]);
  const inheritedFiltered = useMemo(() => {
    const query = domainSearch.trim().toLowerCase();
    return inheritedFlows.filter((flow) => !query || `${flow.match} ${flow.domain}`.toLowerCase().includes(query));
  }, [domainSearch, inheritedFlows]);
  const inheritedPage = inheritedFiltered.slice((domainPage - 1) * 8, domainPage * 8);
  const localFiltered=localFlows.map((flow,index)=>({flow,index})).filter(({flow})=>!domainSearch.trim()||`${flow.match} ${flow.domain}`.toLowerCase().includes(domainSearch.toLowerCase()));
  const localCurrent=Math.min(localPage,Math.max(1,Math.ceil(localFiltered.length/10)));
  const extendedAction = action as ExtendedAction;
  const excludedMembers = extendedAction.excludedMembers || [];
  const selectedPolicyMembers = (action.members || []).filter((member) => policies.includes(member));
  const selectedNodeMembers = (action.members || []).filter((member) => nodes.includes(member));
  const matchesDynamicFilter = (node: NodeInfo) => {
    const hasFilter = Boolean(action.regions?.length || action.airports?.length);
    if (!hasFilter) return false;
    const regionMatches = !action.regions?.length || action.regions.includes(node.region);
    const airportMatches = !action.airports?.length || action.airports.includes(node.airport);
    return regionMatches && airportMatches;
  };
  const toggleNode = (node: NodeInfo, checked: boolean) => {
    const dynamic = matchesDynamicFilter(node);
    if (dynamic) {
      const nextExcluded = checked
        ? excludedMembers.filter((name) => name !== node.name)
        : [...new Set([...excludedMembers, node.name])];
      setActionOverridden(true);
      setAction({ ...action, excludedMembers: nextExcluded } as ExtendedAction);
      return;
    }
    const nextNodes = checked
      ? [...new Set([...selectedNodeMembers, node.name])]
      : selectedNodeMembers.filter((name) => name !== node.name);
    setActionOverridden(true);
    setAction({ ...action, members: [...selectedPolicyMembers, ...nextNodes] });
  };

  const loadSource = async (sourceId: string) => {
    if (!sourceId || sourceFlows[sourceId] || loadingSources.includes(sourceId)) return;
    setLoadingSources((items) => [...items, sourceId]);
    try {
      const flows = await request<Flow[]>(`/routing/sources/${sourceId}`);
      setSourceFlows((items) => ({ ...items, [sourceId]: flows }));
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setLoadingSources((items) => items.filter((item) => item !== sourceId));
    }
  };

  const updateFlow = (index: number, patch: Partial<Flow>) => {
    setLocalFlows((items) => items.map((item, position) => position === index ? { ...item, ...patch } : item));
  };

  const updateReference = (index: number, patch: Partial<Reference>) => {
    setReferences((items) => items.map((item, position) => position === index ? { ...item, ...patch } : item));
  };

  const save = async () => {
    if (!name.trim()) return void message.error("请输入规则名称");
    if (!base && !localFlows.length && !references.length) return void message.error("请添加匹配条件或引用外部规则");
    if (action.type === "policy" && !action.policy) return void message.error("请选择已有策略");
    if (!["DIRECT","REJECT","policy"].includes(action.type) && !action.members?.length && !action.airports?.length && !action.regions?.length) return void message.error("请选择节点、分组或动态条件");
    if (enabled && duplicateConflicts.length) return void message.error("请先解决同级重复规则");
    if (localFlows.some((flow) => !flow.domain.trim())) return void message.error("规则内容不能为空");
    if (references.some((reference) => !reference.sourceId)) return void message.error("请选择外部规则源");
    const next: Override = { id: value.id };
    if (!base || name.trim() !== base.name) next.name = name.trim();
    if (!base || enabled !== base.enabled) next.enabled = enabled;
    if (localFlows.length) next.flows = localFlows.map((flow) => ({ ...flow, domain: flow.domain.trim() }));
    if (references.length) next.refs = references;
    if (excluded.length) next.excluded = excluded;
    if (!base || (actionOverridden && !sameAction(action, base.action))) next.action = action;
    setSaving(true);
    try {
      onSave(next);
    } finally {
      setSaving(false);
    }
  };

  const inheritedAction = base?.action;
  const selectedGroup=action.type==="policy"&&action.policy?groupInfo[action.policy]:undefined;
  const transferable=selectedGroup?.members.filter(n=>nodes.includes(n)||policies.includes(n))||[];
  const [viewMode,setViewMode]=useState<"dynamic"|"manual">("dynamic");
  const selectedCount=nodeInfo.filter(n=>(selectedNodeMembers.includes(n.name)||matchesDynamicFilter(n))&&!excludedMembers.includes(n.name)).length;
  const useMembers=(type:Action["type"],copy:boolean)=>{
    setActionOverridden(true);
    setActionMode(type);
    setAction({type,members:copy?transferable:[],interval:600,tolerance:100});
    setViewMode(copy?"manual":"dynamic");
  };
  const sourceName = (sourceId: string) => workspace.sources.find((item) => item.id === sourceId)?.name || "外部规则";
  const sourceExclusionOptions = (reference: Reference) => (sourceFlows[reference.sourceId] || [])
    .map((flow) => ({ label: flowLabel(flow), value: exclusionValue(flow) }));

  const normalizedAddDomain = normalize(addDomain);
  const sameLayerOwner = peers.find((peer) => peer.enabled !== false && (peer.flows || [])
    .some((flow) => normalize(flow.domain) === normalizedAddDomain));
  const alreadyLocal = localFlows.some((flow) => normalize(flow.domain) === normalizedAddDomain);
  const inheritedOwner = workspace.common.find((rule) => rule.flows.some((flow) => normalize(flow.domain) === normalizedAddDomain));
  const domainLooksValid = normalizedAddDomain.length > 0 && !/[\s,\0]/.test(normalizedAddDomain) && (addMatch.startsWith("IP-CIDR") ? /^[a-f0-9.:]+\/\d+$/.test(normalizedAddDomain) : !/[/:]/.test(normalizedAddDomain));
  const addError = !addDomain.trim()
    ? "请输入域名或匹配内容"
    : !domainLooksValid
      ? "请根据所选匹配类型填写域名或网段"
      : alreadyLocal
        ? "当前规则已经包含该内容"
        : sameLayerOwner
          ? `同级冲突：已存在于「${sameLayerOwner.name || "未命名规则"}」中`
          : "";

  const addFlow = () => {
    if (addError) return;
    setLocalFlows((items) => [{ match: addMatch, domain: normalizedAddDomain },...items]);setLocalPage(1);setDomainSearch("");
    setAddOpen(false);
    setAddDomain("");
    setAddMatch("DOMAIN-SUFFIX");
    setDomainPage(1);
  };

  if (!open) return null;

  return (
    <div className={`combined-rule-page ${readOnly ? "is-readonly" : ""}`}>
      <fieldset className="combined-rule-fields" disabled={readOnly || busy}>
      <div className="combined-rule-topbar">
        <div className="combined-rule-title-field">
          <Space><Text type="secondary">节点组名称</Text>{isMaster ? <Tag color="purple">基础规则</Tag> : base ? <Tag color="blue">继承基础规则</Tag> : <Tag>独立子规则</Tag>}</Space>
          <Input value={name} maxLength={80} placeholder="例如 YouTube" onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="combined-rule-top-field">
          <Text type="secondary">代理方式</Text>
          <Select
            value={actionMode}
            options={actionOptions.map(([option, label]) => ({ value: option, label, disabled: option === "load-balance" && devices.some((device) => device.client.startsWith("SURGE")) }))}
            onChange={(type: ActionMode) => {
              setActionOverridden(true);
              const inheritedMembers = action.type === "policy" && action.policy ? groupInfo[action.policy]?.members || [] : action.members || [];
              setActionMode(type);
              setNodeSearch("");
              if (type === "fixed-node") {
                const selected = inheritedMembers.find((member) => nodes.includes(member)) || nodes[0];
                setAction({ type: "select", members: selected ? [selected] : [] });
              } else {
                setAction(type === "policy" ? { type, policy: policies[0] } : type === "DIRECT" || type === "REJECT" ? { type } : { type, interval:action.interval||600, tolerance:action.tolerance??100, members: inheritedMembers.filter(n=>nodes.includes(n)||policies.includes(n)) });
              }
            }}
          />
        </div>
        <div className="combined-rule-top-field">
          <Text type="secondary">测速间隔</Text>
          <InputNumber disabled={!['url-test', 'fallback'].includes(action.type)} min={60} max={86400} value={action.interval} addonAfter="秒" onChange={(interval) => { setActionOverridden(true); setAction({ ...action, interval: interval || undefined }); }} />
        </div>
        <div className="combined-rule-top-field">
          <Text type="secondary">容差</Text>
          <InputNumber disabled={action.type !== "url-test"} min={0} max={5000} value={action.tolerance} addonAfter="ms" onChange={(tolerance) => { setActionOverridden(true); setAction({ ...action, tolerance: tolerance ?? undefined }); }} />
        </div>
        <div>
          <Text type="secondary">状态</Text>
          <div className="combined-rule-switch"><Switch checked={enabled} onChange={setEnabled} /> {enabled ? "启用" : "停用"}</div>
        </div>
        {base && actionOverridden && <Button className="combined-rule-restore-action" type="link" icon={<ReloadOutlined />} onClick={() => { const restored = { ...(inheritedAction || defaultAction()) }; setAction(restored); setActionMode(fixedNodeAction(restored, nodes) ? "fixed-node" : restored.type); setActionOverridden(false); }}>代理方式恢复继承</Button>}
      </div>

      {duplicateConflicts.length > 0 && (
        <Alert
          showIcon
          type="error"
          message="发现同级重复规则，暂时无法保存"
          description={duplicateConflicts.slice(0, 5).map(({ flow, names }) => `${flowLabel(flow)} 已存在于 ${names.join("、")}`).join("；")}
          style={{ marginBottom: 16 }}
        />
      )}
      {overlapWarnings.length > 0 && (
        <Alert showIcon type="warning" message="存在域名包含关系" description={overlapWarnings.slice(0, 4).join("；")} style={{ marginBottom: 16 }} />
      )}

      <div className="combined-rule-columns">
        <section className="combined-rule-panel">
          <div className="combined-rule-panel-head">
            <div><Title level={5}>域名规则</Title></div>
            <Button icon={<PlusOutlined />} onClick={() => { setAddDomain(""); setAddMatch("DOMAIN-SUFFIX"); setAddOpen(true); }}>添加域名</Button>
          </div>

          <Input
            allowClear
            prefix={<SearchOutlined />}
            value={domainSearch}
            placeholder="搜索继承和自定义规则"
            onChange={(event) => { setDomainSearch(event.target.value); setDomainPage(1);setLocalPage(1); }}
            className="combined-rule-search"
          />

          {inheritedFlows.length > 0 && (
            <div className="combined-rule-inherited-list">
              <Text strong>从基础规则继承 <Tag>{inheritedFiltered.length}</Tag></Text>
              {inheritedPage.map((flow) => {
                const key = exclusionValue(flow);
                const typed = flow.match+"|"+key;
                const removed = excluded.includes(key)||excluded.includes(typed);
                return (
                  <div className={`combined-rule-inherited-item ${removed ? "is-excluded" : ""}`} key={`${flow.match}:${key}`}>
                    <div><Tag>{flow.match}</Tag><Text delete={removed}>{flow.domain}</Text></div>
                    <Checkbox
                      checked={!removed}
                      onChange={(event) => setExcluded((items) => event.target.checked ? items.filter((item) => item !== key && item !== typed) : [...items, typed])}
                    >
                      {removed ? "已排除" : "继承"}
                    </Checkbox>
                  </div>
                );
              })}
              {inheritedFiltered.length > 8 && <Pagination size="small" current={domainPage} pageSize={8} total={inheritedFiltered.length} showSizeChanger={false} onChange={setDomainPage} />}
            </div>
          )}

          <div className="combined-rule-local-list">
            <Text strong>{base ? "自定义新增" : "自定义规则"}</Text>
            {localFiltered.length ? localFiltered.slice((localCurrent-1)*10,localCurrent*10).map(({ flow, index }) => (
              <Row gutter={8} align="middle" wrap={false} key={index}>
                <Col flex="142px">
                  <Select value={flow.match} options={matchOptions.map(([value, label]) => ({ value, label }))} onChange={(match) => updateFlow(index, { match })} />
                </Col>
                <Col flex="auto">
                  <Input status={duplicateConflicts.some(c=>c.flow===flow)?"error":undefined} value={flow.domain} placeholder="example.com" onChange={(event) => updateFlow(index, { domain: event.target.value })} />
                  {duplicateConflicts.filter(c=>c.flow===flow).map(c=><Text key="duplicate" type="danger" role="alert">已存在于「{c.names.join("、")}」</Text>)}
                  {!isMaster && !duplicateConflicts.some(c=>c.flow===flow) && workspace.common.some(row=>row.flows.some(item=>normalize(item.domain)===normalize(flow.domain))) && <Text type="secondary">优先于基础规则中的同名域名</Text>}
                </Col>
                <Col flex="38px"><Button danger type="text" icon={<DeleteOutlined />} aria-label="删除匹配规则" onClick={() => setLocalFlows((items) => items.filter((_, position) => position !== index))} /></Col>
              </Row>
            )) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={domainSearch?"没有匹配的条目":"暂无自定义域名"} />}
            {localFiltered.length>10 && <Pagination size="small" current={localCurrent} pageSize={10} total={localFiltered.length} showSizeChanger={false} onChange={setLocalPage}/>}
          </div>

          <Divider>外部规则引用</Divider>
          {inheritedReferences.map((reference) => (
            <div className="combined-rule-reference inherited" key={referenceKey(reference)}>
              <LinkOutlined /><span>{sourceName(reference.sourceId)}</span><Tag>{reference.mode === "dynamic" ? "动态继承" : "静态继承"}</Tag>
            </div>
          ))}
          {inheritedReferences.length > 0 && (
            <Select mode="tags" className="combined-rule-reference-excludes" placeholder="排除继承的域名（可直接输入）"
              value={excluded} onChange={setExcluded} onFocus={()=>inheritedReferences.forEach(ref=>void loadSource(ref.sourceId))}
              options={inheritedReferences.flatMap(sourceExclusionOptions)} />
          )}
          {references.map((reference, index) => (
            <div className="combined-rule-reference-edit" key={`${index}-${referenceKey(reference)}`}>
              <Select
                showSearch
                optionFilterProp="label" value={reference.sourceId || undefined}
                placeholder="选择 ACL4SSR / Tower 规则"
                options={workspace.sources.map((source) => ({ value: source.id, label: `${source.name} · ${source.count} 条` }))}
                onChange={(sourceId) => { updateReference(index, { sourceId, excluded: [] }); void loadSource(sourceId); }}
              />
              <Radio.Group value={reference.mode} optionType="button" buttonStyle="solid" options={[{ label: "动态", value: "dynamic" }, { label: "静态", value: "static" }]} onChange={(event) => updateReference(index, { mode: event.target.value })} />
              <Button danger type="text" icon={<DeleteOutlined />} onClick={() => setReferences((items) => items.filter((_, position) => position !== index))} />
              {reference.sourceId && (
                <Select
                  className="combined-rule-reference-excludes"
                  mode="tags"
                  loading={loadingSources.includes(reference.sourceId)}
                  value={reference.excluded}
                  placeholder="可选：排除外部规则中的条目"
                  options={sourceExclusionOptions(reference)}
                  onFocus={() => void loadSource(reference.sourceId)}
                  onChange={(values) => updateReference(index, { excluded: values })}
                />
              )}
            </div>
          ))}
          <Button type="dashed" block icon={<LinkOutlined />} onClick={() => setReferences((items) => [...items, newReference()])}>引用外部规则</Button>
        </section>

        <section className="combined-rule-panel node-panel">
          <div className="combined-rule-panel-head">
            <div><Title level={5}>节点选择</Title></div>
          </div>
          <div className="combined-rule-device-summary">

            <Space size={[6, 6]} wrap>
              {devices.length ? devices.map((device) => <Tag color="blue" key={device.id}>{device.name} · {device.client}</Tag>) : <Tag>生成订阅时选择</Tag>}
            </Space>
          </div>
          {["DIRECT", "REJECT"].includes(action.type) ? (
            <Alert
              showIcon
              type={action.type === "DIRECT" ? "success" : "warning"}
              message={action.type === "DIRECT" ? "匹配流量直接连接" : "匹配流量将被拦截"}
              description="当前处理方式不需要选择节点。"
            />
          ) : (
            <>
              <div className="combined-rule-route-fields">
                {actionMode === "fixed-node" ? (
                  <div>
                    <Text strong>固定节点 <Tag>{nodes.length}</Tag></Text>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      value={selectedNodeMembers[0]}
                      placeholder="搜索并选择一个节点"
                      options={nodeInfo.map((node) => ({
                        value: node.name,
                        label: [node.name, node.protocol, node.airport, node.region].filter(Boolean).join(" · "),
                      }))}
                      onChange={(member) => {
                        setActionOverridden(true);
                        setAction({ type: "select", members: [member] });
                      }}
                    />
                    <Alert
                      showIcon
                      type="warning"
                      message="固定节点不会自动切换"
                      description="节点下线、改名或某个客户端不兼容时，需要重新选择。这里只显示当前方案所有订阅链接都认识的节点。"
                      style={{ marginTop: 12 }}
                    />
                  </div>
                ) : action.type === "policy" ? (
                  <div>
                    <Text strong>已有策略组 <Tag>{policies.length}</Tag></Text>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      value={action.policy}
                      placeholder="搜索并选择策略组"
                      options={policies.map((policy) => ({ value: policy, label: policy }))}
                      onChange={(policy) => { setActionOverridden(true); setAction({ type: "policy", policy }); }}
                    />
                    {selectedGroup && <>
                      <div className="rule-policy-summary"><Text strong>当前成员 · {selectedGroup.members.length}</Text>
                      {!readOnly && <Space wrap><Button size="small" onClick={()=>useMembers("url-test",false)}>动态选择</Button><Button size="small" onClick={()=>useMembers("select",true)}>手动指定</Button></Space>}</div>
                      <Input allowClear prefix={<SearchOutlined/>} placeholder="搜索组内节点" value={nodeSearch} onChange={e=>setNodeSearch(e.target.value)}/>
                      <div className="combined-rule-node-list">
                      {selectedGroup.members.filter(n=>n.toLowerCase().includes(nodeSearch.toLowerCase())).map(n=><div className="combined-rule-node" key={n}><span>{n}</span><small>{nodeInfo.find(i=>i.name===n)?.protocol || "策略"}</small></div>)}
                      </div>
                      {devices.length>1&&<Text type="secondary">展示 {devices[0].name} 的成员，各客户端保留自己的兼容节点。</Text>}
                    </>}
                  </div>
                ) : (
                  <>
                    <div className="rule-policy-summary"><Text strong>已选 {selectedCount} 个节点</Text>
                      <Radio.Group size="small" optionType="button" value={viewMode} options={[{value:"dynamic",label:"动态选择"},{value:"manual",label:"手动指定"}]} onChange={e=>setViewMode(e.target.value)}/>
                    </div>
                    {viewMode==="dynamic" && <>
                    <div>
                      <Text strong>机场 <Tag>{workspace.airports.length}</Tag></Text>
                      <Checkbox.Group
                        className="combined-rule-choice-grid two-columns"
                        value={action.airports || []}
                        options={workspace.airports.map((airport) => ({ value: airport, label: <span><b>{airport}</b><small>{airportCounts.get(airport) || 0} 个节点</small></span> }))}
                        onChange={(airports) => { setActionOverridden(true); setAction({ ...action, airports: airports.map(String) }); }}
                      />
                    </div>
                    <div>
                      <Text strong>地区 <Tag>{workspace.regions.length}</Tag></Text>
                      <Checkbox.Group
                        className="combined-rule-choice-grid two-columns region-choices"
                        value={action.regions || []}
                        options={workspace.regions.map((region) => ({ value: region, label: <span><b>{region}</b><small>{regionCounts.get(region) || 0} 个节点</small></span> }))}
                        onChange={(regions) => { setActionOverridden(true); setAction({ ...action, regions: regions.map(String) }); }}
                      />
                    </div>
                    </>}
                    <div>
                      <Text strong>具体节点 <Tag>{filteredNodes.length}</Tag></Text>
                      <Input allowClear prefix={<SearchOutlined />} value={nodeSearch} placeholder="搜索节点、协议、机场或地区" onChange={(event) => setNodeSearch(event.target.value)} />
                      <div className="combined-rule-node-list">
                        {filteredNodes.slice(0, 150).map((node) => {
                          const dynamic = matchesDynamicFilter(node);
                          const checked = (selectedNodeMembers.includes(node.name) || dynamic) && !excludedMembers.includes(node.name);
                          return <label className={`combined-rule-node ${checked ? "is-checked" : ""}`} key={node.name}>
                            <Checkbox checked={checked} onChange={(event) => toggleNode(node, event.target.checked)} />
                            <span className="combined-rule-node-name">{node.name}<small>{[node.protocol, node.airport, node.region].filter(Boolean).join(" · ")}</small></span>
                            {dynamic && <Tag color={excludedMembers.includes(node.name) ? "default" : "blue"}>{excludedMembers.includes(node.name) ? "已排除" : "动态命中"}</Tag>}
                          </label>;
                        })}
                        {!filteredNodes.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配节点" />}
                        {filteredNodes.length > 150 && <Text type="secondary">仅显示前 150 个结果，请继续缩小搜索范围。</Text>}
                      </div>
                    </div>
                    <div><Text strong>追加已有策略组</Text>
                    <Select mode="multiple" showSearch placeholder="可选" value={selectedPolicyMembers} options={policies.map(p=>({value:p,label:p}))} onChange={members=>{setActionOverridden(true);setAction({...action,members:[...members,...selectedNodeMembers]})}}/></div>
                  </>
                )}
              </div>
              <Alert showIcon type="info" message="节点来源于当前方案关联的订阅链接" description={devices.length === 1 ? "可同时使用策略组、指定节点和动态筛选。" : "多链接方案按名称取交集，避免生成客户端不认识的策略。"} />
            </>
          )}
          <Divider />
          <div className="combined-rule-result-summary">
            <Title level={5}>规则优先级</Title>
            <ol>
              <li>当前子规则的新增、排除和节点设置</li>
              <li>基础规则中未被修改的内容</li>
              <li>客户端原始规则和最终兜底</li>
            </ol>
            <Text type="secondary">同一层内重复域名必须先处理；子规则与基础规则不同属于正常覆盖。</Text>
          </div>
        </section>
      </div>
      </fieldset>
      <Modal
        open={addOpen}
        title="添加域名或匹配规则"
        okText="添加"
        cancelText="取消"
        okButtonProps={{ disabled: Boolean(addError) }}
        onCancel={() => setAddOpen(false)}
        onOk={addFlow}
      >
        <div className="combined-rule-add-dialog">
          <Text type="secondary">匹配方式</Text>
          <Select value={addMatch} options={matchOptions.map(([value, label]) => ({ value, label }))} onChange={setAddMatch} />
          <Text type="secondary">域名或匹配内容</Text>
          <Input autoFocus status={addError ? "error" : undefined} value={addDomain} placeholder="例如 youtube.com" onChange={(event) => setAddDomain(event.target.value)} onPressEnter={addFlow} />
          {addError ? <Alert type="error" showIcon message={addError} /> : inheritedOwner ? <Alert type="info" showIcon message={`将覆盖基础规则「${inheritedOwner.name}」的处理方式`} description="这属于有效的子规则覆盖，只对当前规则方案生效。" /> : normalizedAddDomain ? <Alert type="success" showIcon message="可以添加" /> : null}
        </div>
      </Modal>
      <div className="combined-rule-footer">
        <div>
          <Text type="secondary">{readOnly?"基础规则仅供查看":"保存后，客户端下次更新订阅时生效。"}</Text>
          <div className="combined-rule-bottom-summary">
            <span>继承 {effectiveInherited.length} 条</span>
            <span>{base?"新增":"自定义"} {localFlows.length} 条</span>
            <span>排除 {excluded.length} 条</span>
            <span>外部引用 {inheritedReferences.length + references.length} 个</span>
          </div>
        </div>
        <Space>
          {onRestore && <Button icon={<ReloadOutlined />} disabled={readOnly || busy} onClick={onRestore}>恢复继承</Button>}
          <Button onClick={onClose}>{readOnly?"返回":"取消"}</Button>
          {!readOnly && <Button type="primary" loading={saving || busy} onClick={() => void save()}>保存修改</Button>}
        </Space>
      </div>
    </div>
  );
}
