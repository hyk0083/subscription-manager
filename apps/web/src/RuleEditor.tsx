import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Col,
  Divider,
  Drawer,
  Empty,
  Input,
  InputNumber,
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
};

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
  ["select", "手动选择"],
  ["url-test", "自动测速"],
  ["fallback", "故障转移"],
  ["load-balance", "负载均衡"],
  ["DIRECT", "直接连接"],
  ["REJECT", "拦截请求"],
] as const;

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
}: RuleEditorProps) {
  const [name, setName] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [localFlows, setLocalFlows] = useState<Flow[]>([]);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [references, setReferences] = useState<Reference[]>([]);
  const [action, setAction] = useState<Action>(defaultAction());
  const [actionOverridden, setActionOverridden] = useState(false);
  const [sourceFlows, setSourceFlows] = useState<Record<string, Flow[]>>({});
  const [loadingSources, setLoadingSources] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(value.name ?? base?.name ?? "");
    setEnabled(value.enabled ?? base?.enabled ?? true);
    setLocalFlows(value.flows ? [...value.flows] : []);
    setExcluded(value.excluded ? [...value.excluded] : []);
    setReferences(value.refs ? value.refs.map((item) => ({ ...item, excluded: [...item.excluded] })) : []);
    setAction(value.action ? { ...value.action } : base?.action ? { ...base.action } : defaultAction());
    setActionOverridden(Boolean(value.action) || !base);
    setSourceFlows({});
    setLoadingSources([]);
  }, [base, open, value]);

  const inheritedFlows = base?.flows || [];
  const inheritedReferences = base?.refs || [];
  const effectiveInherited = inheritedFlows.filter((flow) => !excluded.includes(exclusionValue(flow)));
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
    const pool = peers.flatMap((peer) => (peer.flows || []).map((flow) => ({ flow, name: peer.name })));
    return localFlows.flatMap((flow) => pool
      .filter((item) => overlaps(flow, item.flow))
      .map((item) => `${flow.domain} 与「${item.name || "未命名规则"}」中的 ${item.flow.domain} 存在包含关系，更精确的规则会优先。`));
  }, [localFlows, peers]);

  const policies = useMemo(() => commonValues(devices, "policies"), [devices]);
  const nodes = useMemo(() => commonValues(devices, "nodes"), [devices]);
  const actionMembers = useMemo(() => [...new Set([...policies, ...nodes])], [nodes, policies]);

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
  const sourceName = (sourceId: string) => workspace.sources.find((item) => item.id === sourceId)?.name || "外部规则";
  const sourceExclusionOptions = (reference: Reference) => (sourceFlows[reference.sourceId] || [])
    .map((flow) => ({ label: flowLabel(flow), value: exclusionValue(flow) }));

  return (
    <Drawer
      open={open}
      width="min(1180px, 96vw)"
      title={base || value.name ? `编辑规则 · ${value.name || base?.name}` : "新建规则"}
      onClose={onClose}
      destroyOnHidden
      className="combined-rule-drawer"
      footer={(
        <div className="combined-rule-footer">
          <Text type="secondary">应用后请保存方案。客户端下次更新订阅时生效。</Text>
          <Space>
            <Button onClick={onClose}>取消</Button>
            <Button type="primary" loading={saving} onClick={() => void save()}>应用修改</Button>
          </Space>
        </div>
      )}
    >
      <div className="combined-rule-topbar">
        <div className="combined-rule-title-field">
          <Text type="secondary">规则名称</Text>
          <Input value={name} maxLength={80} placeholder="例如 YouTube" onChange={(event) => setName(event.target.value)} />
        </div>
        <div>
          <Text type="secondary">状态</Text>
          <div className="combined-rule-switch"><Switch checked={enabled} onChange={setEnabled} /> {enabled ? "启用" : "停用"}</div>
        </div>
        <div className="combined-rule-inheritance">
          <Text type="secondary">继承状态</Text>
          <div>{isMaster ? <Tag color="purple">总规则</Tag> : base ? <Tag color="blue">继承总规则</Tag> : <Tag>独立子规则</Tag>}</div>
        </div>
      </div>

      {base && (
        <Alert
          showIcon
          type="info"
          message="只保存与总规则不同的内容"
          description="未修改的域名、外部规则和节点策略会继续跟随总规则更新。排除项仅从当前子规则中移除继承内容。"
          style={{ marginBottom: 16 }}
        />
      )}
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

      <div className="combined-rule-action-card">
        <div>
          <Text className="combined-rule-eyebrow">METHOD</Text>
          <Title level={5}>代理方式</Title>
        </div>
        <div className="combined-rule-method-grid">
          <div>
            <Text type="secondary">处理方式</Text>
            <Select
              value={action.type}
              options={actionOptions.map(([value, label]) => ({ value, label, disabled: value === "load-balance" && devices.some(d=>d.client.startsWith("SURGE")) }))}
              onChange={(type: Action["type"]) => {
                setActionOverridden(true);
                setAction(type === "policy" ? { type, policy: policies[0] } : type === "DIRECT" || type === "REJECT" ? { type } : { type, members: [] });
              }}
            />
          </div>
          {["url-test", "fallback"].includes(action.type) && (
            <div>
              <Text type="secondary">测速间隔</Text>
              <InputNumber min={60} max={86400} value={action.interval} addonAfter="秒" onChange={(interval) => { setActionOverridden(true); setAction({ ...action, interval: interval || undefined }); }} />
            </div>
          )}
          {action.type === "url-test" && (
            <div>
              <Text type="secondary">容差</Text>
              <InputNumber min={0} max={5000} value={action.tolerance} addonAfter="ms" onChange={(tolerance) => { setActionOverridden(true); setAction({ ...action, tolerance: tolerance ?? undefined }); }} />
            </div>
          )}
          {base && actionOverridden && (
            <Button
              icon={<ReloadOutlined />}
              onClick={() => { setAction({ ...(inheritedAction || defaultAction()) }); setActionOverridden(false); }}
            >
              恢复继承
            </Button>
          )}
        </div>
      </div>

      <div className="combined-rule-columns">
        <section className="combined-rule-panel">
          <div className="combined-rule-panel-head">
            <div><Text className="combined-rule-eyebrow">MATCH</Text><Title level={5}>域名及匹配规则</Title></div>
            <Button icon={<PlusOutlined />} onClick={() => setLocalFlows((items) => [...items, { match: "DOMAIN", domain: "" }])}>添加规则</Button>
          </div>

          {inheritedFlows.length > 0 && (
            <div className="combined-rule-inherited-list">
              <Text strong>从总规则继承</Text>
              {inheritedFlows.map((flow) => {
                const key = exclusionValue(flow);
                const removed = excluded.includes(key);
                return (
                  <div className={`combined-rule-inherited-item ${removed ? "is-excluded" : ""}`} key={key}>
                    <div><Tag>{flow.match}</Tag><Text delete={removed}>{flow.domain}</Text></div>
                    <Checkbox
                      checked={!removed}
                      onChange={(event) => setExcluded((items) => event.target.checked ? items.filter((item) => item !== key) : [...items, key])}
                    >
                      {removed ? "已排除" : "继承"}
                    </Checkbox>
                  </div>
                );
              })}
            </div>
          )}

          <div className="combined-rule-local-list">
            <Text strong>{base ? "当前规则新增" : "自定义规则"}</Text>
            {localFlows.length ? localFlows.map((flow, index) => (
              <Row gutter={8} align="middle" wrap={false} key={index}>
                <Col flex="142px">
                  <Select value={flow.match} options={matchOptions.map(([value, label]) => ({ value, label }))} onChange={(match) => updateFlow(index, { match })} />
                </Col>
                <Col flex="auto">
                  <Input status={duplicateConflicts.some(c=>c.flow===flow)?"error":undefined} value={flow.domain} placeholder="example.com" onChange={(event) => updateFlow(index, { domain: event.target.value })} />
                  {duplicateConflicts.filter(c=>c.flow===flow).map(c=><Text key="duplicate" type="danger" role="alert">已存在于「{c.names.join("、")}」</Text>)}
                  {!isMaster && !duplicateConflicts.some(c=>c.flow===flow) && workspace.common.some(row=>row.flows.some(item=>normalize(item.domain)===normalize(flow.domain))) && <Text type="secondary">优先于总规则中的同名域名</Text>}
                </Col>
                <Col flex="38px"><Button danger type="text" icon={<DeleteOutlined />} aria-label="删除匹配规则" onClick={() => setLocalFlows((items) => items.filter((_, position) => position !== index))} /></Col>
              </Row>
            )) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未添加本地匹配规则" />}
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
            <div><Text className="combined-rule-eyebrow">ROUTE</Text><Title level={5}>节点选择与生效范围</Title></div>
          </div>
          <div className="combined-rule-device-summary">
            <Text strong>该规则方案的订阅链接</Text>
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
                {action.type === "policy" ? (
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
                  </div>
                ) : (
                  <>
                    <div>
                      <Text strong>策略组与指定节点 <Tag>{actionMembers.length}</Tag></Text>
                      <Select
                        mode="multiple"
                        showSearch
                        optionFilterProp="label"
                        value={action.members || []}
                        placeholder={devices.length === 1 ? "搜索策略组或节点" : "搜索各链接共有的节点或策略组"}
                        options={actionMembers.map((member) => ({ value: member, label: nodes.includes(member) ? `${member} · 节点` : `${member} · 策略组` }))}
                        onChange={(members) => { setActionOverridden(true); setAction({ ...action, members }); }}
                      />
                      <Text type="secondary">{devices.length === 1 ? `${policies.length} 个策略组，${nodes.length} 个节点` : `${devices.length} 条链接共有 ${policies.length} 个策略组及 ${nodes.length} 个同名节点`}</Text>
                    </div>
                    <div>
                      <Text strong>按机场动态选择 <Tag>{workspace.airports.length}</Tag></Text>
                      <Select mode="multiple" showSearch optionFilterProp="label" value={action.airports || []} placeholder="搜索机场" options={workspace.airports.map((item) => ({ value: item, label: item }))} onChange={(airports) => { setActionOverridden(true); setAction({ ...action, airports }); }} />
                    </div>
                    <div>
                      <Text strong>按地区动态选择 <Tag>{workspace.regions.length}</Tag></Text>
                      <Select mode="multiple" showSearch optionFilterProp="label" value={action.regions || []} placeholder="搜索地区" options={workspace.regions.map((item) => ({ value: item, label: item }))} onChange={(regions) => { setActionOverridden(true); setAction({ ...action, regions }); }} />
                    </div>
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
              <li>总规则中未被修改的内容</li>
              <li>客户端原始规则和最终兜底</li>
            </ol>
            <Text type="secondary">同一层内重复域名必须先处理；子规则与总规则不同属于正常覆盖。</Text>
          </div>
        </section>
      </div>
      <div className="combined-rule-bottom-summary">
        <span>继承 {effectiveInherited.length} 条</span>
        <span>新增 {localFlows.length} 条</span>
        <span>排除 {excluded.length} 条</span>
        <span>外部引用 {inheritedReferences.length + references.length} 个</span>
        <span>{sameAction(action, inheritedAction) && base ? "节点设置继承" : "节点设置已覆盖"}</span>
      </div>
    </Drawer>
  );
}
